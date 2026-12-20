// Snapmaker U1 (Klipper) through its Moonraker HTTP interface.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Relay, pollSource, cameraStep } from '../camera.js';

import { u1Doing } from '../stages.js';

const STATES = { standby: 'idle', printing: 'printing', paused: 'paused', complete: 'finished', cancelled: 'cancelled', error: 'failed' };
const WANT = /^(webhooks|machine_state_manager|print_stats|virtual_sdcard|display_status|heater_bed|extruder\d*|print_task_config|exclude_object|gcode_move|toolhead|fan|fan_generic .*|filament_feed .*|led cavity_led|temperature_sensor .*(chamber|cavity).*)$/;

// The U1's own print settings: the name it reports, what to call it, the name it takes, its group, and whether a print blocks the change.
const AROUND = 'Before and after a print';
const OPTIONS = [
  ['auto_bed_leveling', 'Level the bed before each print', 'BED_LEVEL', AROUND, true],
  ['flow_calibrate', 'Calibrate filament flow before each print', 'FLOW_CALIBRATE', AROUND, true],
  ['shaper_calibrate', 'Calibrate vibration before each print', 'SHAPER_CALIBRATE', AROUND, true],
  ['end_led_turn_off', 'Turn the light off after a print', 'END_LED_TURN_OFF', AROUND],
  ['time_lapse_camera', 'Make a time-lapse of prints', 'TIME_LAPSE_CAMERA', 'Camera', true],
  ['filament_entangle_detect', 'Spot tangled filament', 'FILAMENT_ENTANGLE_DETECT', 'Filament'],
  ['auto_replenish_filament', 'Continue with a matching spool when one runs out', 'AUTO_REPLENISH_FILAMENT', 'Filament'],
  ['replenish_ignore_color', 'Allow a different color when continuing', 'REPLENISH_IGNORE_COLOR', 'Filament'],
];
const TYPES = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PC', 'PA', 'PVA'];
const fanName = k => { if (k === 'fan') return 'Part fan'; const w = k.slice(12).replace(/_/g, ' '); return w[0].toUpperCase() + w.slice(1); };
const headOf = k => Number(/^extruder(\d*)$/.exec(k)?.[1] || 0);
/** Which feeder and channel moves filament for a print head, as the printer lists them. */
function feeder(s, head) {
  for (const [k, v] of Object.entries(s)) {
    if (!k.startsWith('filament_feed ')) continue;
    const channel = Object.keys(v || {}).filter(x => /^extruder\d*$/.test(x)).findIndex(x => headOf(x) === head);
    if (channel >= 0) return { module: k.slice(14), channel };
  }
  return null;
}

export function readStatus(s, estimate) {
  const ps = s.print_stats || {}, vs = s.virtual_sdcard || {};
  const st = { online: true, state: STATES[ps.state] || 'unknown', jobName: ps.filename || '', errors: [], controlLocked: false, light: null, speed: null };
  if (s.webhooks && s.webhooks.state !== 'ready') {
    st.state = 'error';
    st.errors.push(s.webhooks.state_message || 'The printer firmware is not ready.');
  } else if (ps.state === 'error' && ps.message) st.errors.push(ps.message);
  Object.assign(st, u1Doing(s.machine_state_manager, st.state));
  const frac = Number(s.display_status?.progress || vs.progress) || 0;
  st.progress = Math.round(frac * 100);
  const spent = Number(ps.print_duration) || 0;
  st.remaining = estimate ? Math.max(0, estimate * (1 - frac)) : frac > 0.02 ? Math.max(0, spent / frac - spent) : 0;
  st.layer = ps.info?.current_layer || 0;
  st.layers = ps.info?.total_layer || 0;
  st.nozzles = Object.keys(s).filter(k => /^extruder\d*$/.test(k)).sort()
    .map((k, i) => ({ label: `Head ${i + 1}`, temp: Math.round(s[k].temperature) || 0, target: s[k].target || 0 }));
  st.homed = s.toolhead ? ['x', 'y', 'z'].every(a => s.toolhead.homed_axes?.includes(a)) : null;
  st.tool = s.toolhead?.extruder === undefined ? null : headOf(s.toolhead.extruder);
  st.canPickTool = st.tool !== null && st.nozzles.length > 1;
  st.fans = Object.keys(s).filter(k => k === 'fan' || k.startsWith('fan_generic ')).map(k => ({ id: k, label: fanName(k), speed: Math.round((s[k]?.speed || 0) * 100) }));
  st.canRestart = st.state === 'error';
  st.bed = { temp: Math.round(s.heater_bed?.temperature) || 0, target: s.heater_bed?.target || 0 };
  const ch = Object.keys(s).find(k => k.startsWith('temperature_sensor'));
  st.chamber = ch ? { temp: Math.round(s[ch].temperature) || 0, target: 0 } : null;
  const led = s['led cavity_led']?.color_data?.[0];
  if (led) st.light = led.some(v => v > 0);
  if (s.gcode_move) {
    st.speed = Math.round((s.gcode_move.speed_factor ?? 1) * 100);
    st.speeds = [...new Set([50, 75, 100, 125, 150, st.speed])].sort((a, b) => a - b).map(v => [v, `${v}% speed`]);
  }
  // How far the nozzle was nudged from where the printer found the bed, and how much filament it pushes.
  if (Array.isArray(s.gcode_move?.homing_origin)) st.height = Math.round((Number(s.gcode_move.homing_origin[2]) || 0) * 1000) / 1000;
  if (Number(s.gcode_move?.extrude_factor) > 0) st.flow = Math.round(s.gcode_move.extrude_factor * 100);
  const gone = new Set(s.exclude_object?.excluded_objects);
  st.objects = (s.exclude_object?.objects || []).map(o => ({ id: o.name, name: o.name, skipped: gone.has(o.name) }));
  const c = s.print_task_config;
  st.slots = st.nozzles.map((n, i) => {
    const type = c?.filament_type?.[i], has = type && type !== 'NONE' && c.filament_exist?.[i] !== false;
    return { id: i, label: n.label, type: has ? type : '', color: has && c.filament_color_rgba?.[i] ? '#' + c.filament_color_rgba[i].slice(0, 6).toUpperCase() : null,
      name: has && c.filament_vendor?.[i] !== 'NONE' ? c.filament_vendor?.[i] || '' : '', remain: null, loaded: false, unknown: !c };
  });
  st.options = OPTIONS.filter(([k]) => typeof c?.[k] === 'boolean').map(([id, label, , group, idle]) => ({ id, label, group, on: c[id], ...(idle && { idle }) }));
  st.setSlot = c ? TYPES : [];
  for (const x of st.slots) if (c?.filament_official?.[x.id]) x.tagged = true;
  st.canLoad = st.canUnload = st.nozzles.some((_, i) => feeder(s, i));
  return st;
}

export class MoonrakerDriver extends EventEmitter {
  constructor(cfg, opts = {}) {
    super();
    this.cfg = cfg;
    this.opts = { port: 7125, pollMs: 2000, frameMs: 250, ...opts };
    this.status = { online: false, state: 'offline', message: 'Connecting…' };
    this.relay = new Relay((emit, fail) => pollSource({ wake: () => this.wakeCamera(), get: () => this.picture(), everyMs: this.opts.frameMs })(emit, fail));
  }

  get base() { return `http://${this.cfg.host}:${this.opts.port}`; }

  async call(path, init = {}, ms = 10000) {
    const headers = { ...init.headers };
    if (this.cfg.secret) headers['X-Api-Key'] = this.cfg.secret;
    const r = await fetch(this.base + path, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(ms) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.error?.message || `the printer answered with error ${r.status}`), { status: r.status });
    return body.result;
  }

  connect() { this.closed = false; this.poll(); }

  async poll() {
    try {
      if (!this.objects) {
        const { objects } = await this.call('/printer/objects/list');
        this.objects = Object.fromEntries(objects.filter(o => WANT.test(o)).map(o => [o, null]));
      }
      await this.read();
      this.misses = 0;
    } catch (e) {
      // One slow answer on Wi-Fi is not a lost printer.
      if (this.status.online && (this.misses = (this.misses || 0) + 1) < 3) {
        if (!this.closed) this.timer = setTimeout(() => this.poll(), this.opts.pollMs);
        return;
      }
      this.objects = null;
      this.status = { online: false, state: 'offline', message: e.status === 401 ? 'The printer wants an API key.'
        : e.status ? `Printer error: ${e.message}` : "Can't reach the printer. Check the address and that it is switched on." };
      if (!this.closed) this.emit('status', this.status);
    }
    if (!this.closed) this.timer = setTimeout(() => this.poll(), this.status.online ? this.opts.pollMs : 5000);
  }

  async read() {
    const { status } = await this.call('/printer/objects/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ objects: this.objects }) }, 6000);
    const name = status.print_stats?.filename;
    if (name && name !== this.metaFor) {
      this.metaFor = name;
      const meta = await this.call(`/server/files/metadata?filename=${encodeURIComponent(name)}`).catch(() => null), grams = Number(meta?.filament_weight_total);
      this.estimate = meta?.estimated_time || 0;
      const types = [...new Set(String(meta?.filament_type || '').split(/[;,]/).map(x => x.replace(/[^\w +-]/g, '').trim().toUpperCase()).filter(Boolean))];
      this.use = grams > 0 ? { grams, type: types.length === 1 ? types[0] : '' } : null;
    }
    this.raw = status;
    this.outlines = status.exclude_object?.objects || []; // not part of the status, which goes to every screen all the time
    this.status = readStatus(status, this.estimate);
    this.status.fileUse = (name && this.use) || null;
    if (!this.closed) this.emit('status', this.status);
  }

  /** Goes through the connection one part at a time and says what to fix. Never starts or changes a print. */
  async check() {
    const steps = [], add = (name, level, text) => steps.push({ name, level, text });
    let objects;
    try { ({ objects } = await this.call('/printer/objects/list', {}, 6000)); }
    catch (e) {
      if (e.status === 401) { add('Address', 'ok', `A printer answered at ${this.cfg.host}.`); add('API key', 'bad', 'The printer wants an API key. Enter it in the printer settings here.'); }
      else if (e.status) add('Address', 'bad', `Something answered at ${this.cfg.host}, but the printer software is not ready: ${e.message}. Wait a minute after switching the printer on.`);
      else add('Address', 'bad', `Nothing answered at ${this.cfg.host}. Check that the printer is on, on the same network as Print Bench, and that the address still matches the one on its screen.`);
      return steps;
    }
    add('Address', 'ok', `The printer answered at ${this.cfg.host}.`);
    if (objects.includes('print_task_config')) add('Model', 'ok', 'It is a Snapmaker U1.');
    else add('Model', 'bad', 'This does not look like a Snapmaker U1, or its firmware is too old to choose print heads from here. Update the printer, then check again.');
    for (let i = 0; i < 40 && !this.status.online; i++) await new Promise(r => setTimeout(r, 200));
    if (this.status.state === 'error') add('Printer', 'bad', this.status.errors[0] || 'The printer reports a problem. Look at its screen.');
    else add('Printer', this.status.online ? 'ok' : 'warn', this.status.online ? 'It is reporting its status.' : 'It has not reported its status yet. Check again in a moment.');
    try {
      const free = (await this.call('/server/files/directory?path=gcodes', {}, 8000)).disk_usage?.free;
      if (!Number.isFinite(free)) throw new Error();
      const gb = (free / 1e9).toFixed(1);
      add('Storage', free > 5e8 ? 'ok' : 'warn', free > 5e8 ? `${gb} GB free.` : `Only ${gb} GB free. Delete some files on the printer.`);
    } catch { add('Storage', 'warn', 'The printer did not say how much space is free.'); }
    steps.push(await cameraStep(this));
    return steps;
  }

  post(path, ms) { return this.call(path, { method: 'POST' }, ms); }
  pause() { return this.post('/printer/print/pause', 60000); }
  resume() { return this.post('/printer/print/resume', 60000); }
  stop() { return this.post('/printer/print/cancel', 60000); }

  script(text, ms = 30000) { return this.post(`/printer/gcode/script?script=${encodeURIComponent(text)}`, ms); }
  setNozzle(index, temp) { return this.script(`SET_HEATER_TEMPERATURE HEATER=extruder${index || ''} TARGET=${temp}`); }
  setBed(temp) { return this.script(`SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=${temp}`); }
  setSpeed(percent) { return this.script(`M220 S${percent}`); }
  setHeight(by) { return this.script(`SET_GCODE_OFFSET Z_ADJUST=${by} MOVE=1`); }
  setFlow(percent) { return this.script(`M221 S${percent}`); }
  /** Cuts all heat and motors at once. The firmware has to be restarted afterwards. */
  halt() { return this.post('/printer/emergency_stop', 10000); }

  // ---- what Klipper knows
  query(objects, ms) { return this.call('/printer/objects/query', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ objects }) }, ms).then(r => r.status); }
  /** Macros a person may want: [{ name, about, params: [{ name, usual }] }]. Those starting with _ are for other macros. */
  async macros() {
    if (this.macroList && Date.now() - this.macroAt < 60000) return this.macroList;
    const { objects } = await this.call('/printer/objects/list'), names = objects.filter(o => /^gcode_macro [^_]\S*$/.test(o)).map(o => o.slice(12));
    const about = await this.call('/printer/gcode/help').catch(() => ({})), set = (await this.query({ configfile: ['settings'] }, 20000).catch(() => ({}))).configfile?.settings || {};
    this.macroList = names.map(n => {
      const c = set[`gcode_macro ${n.toLowerCase()}`] || {}, found = new Map(), said = String(c.description || about[n.toUpperCase()] || '');
      for (const m of String(c.gcode || '').matchAll(/params\.([A-Z_][A-Z0-9_]*)(?:\s*\|\s*default\(\s*['"]?([\w.+-]*))?/gi)) if (!found.get(m[1].toUpperCase())) found.set(m[1].toUpperCase(), m[2] || '');
      return { name: n.toUpperCase(), about: /^g-code macro$/i.test(said) ? '' : said.slice(0, 200), params: [...found].slice(0, 12).map(([name, usual]) => ({ name, usual })) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    this.macroAt = Date.now();
    return this.macroList;
  }
  async console() {
    const { gcode_store: list = [] } = await this.call('/server/gcode_store?count=150');
    return list.map(l => ({ at: Math.round(l.time * 1000), sent: l.type === 'command', text: String(l.message).slice(0, 2000) }));
  }
  /** The bed as it was last measured, in mm above or below its middle height. Null when there is none. */
  async mesh() {
    const { bed_mesh: m } = await this.query({ bed_mesh: ['profile_name', 'mesh_min', 'mesh_max', 'probed_matrix'] }), rows = m?.probed_matrix;
    if (!Array.isArray(rows) || !rows.length || !rows[0]?.length) return null;
    return { name: String(m.profile_name || ''), from: m.mesh_min, to: m.mesh_max, rows: rows.slice(0, 40).map(r => r.slice(0, 40).map(Number)) };
  }
  async facts() {
    const [info, sys, dir] = await Promise.all([this.call('/printer/info'), this.call('/machine/proc_stats').catch(() => null), this.call('/server/files/directory?path=gcodes').catch(() => null)]);
    return { klipper: String(info?.software_version || ''), host: String(info?.hostname || ''), cpu: Number(sys?.cpu_temp) || null, up: Number(sys?.system_uptime) || null, free: dir?.disk_usage?.free ?? null, total: dir?.disk_usage?.total ?? null };
  }

  // ---- files already on it
  async kept() { return (await this.call('/server/files/list?root=gcodes', {}, 20000)).map(f => ({ name: f.path, size: f.size, at: Math.round(f.modified * 1000) })); }
  fileUrl(name) { return `/server/files/gcodes/${name.split('/').map(encodeURIComponent).join('/')}`; }
  async fetchKept(name, to, max) {
    const r = await fetch(this.base + this.fileUrl(name), { headers: this.cfg.secret ? { 'X-Api-Key': this.cfg.secret } : {}, redirect: 'error', signal: AbortSignal.timeout(10 * 60000) });
    if (!r.ok) throw new Error(r.status === 404 ? 'the file is gone' : `it answered with error ${r.status}`);
    let n = 0;
    await pipeline(Readable.fromWeb(r.body), new Transform({ transform(c, _e, cb) { cb((n += c.length) > max ? new Error('the file is over 2 GB') : null, c); } }), fs.createWriteStream(to));
  }
  dropKept(name) { return this.call(this.fileUrl(name), { method: 'DELETE' }, 20000); }

  setFan(id, percent) { return this.script(id === 'fan' ? `M106 S${Math.round(percent * 2.55)}` : `SET_FAN_SPEED FAN=${id.slice(12)} SPEED=${percent / 100}`); }
  home() { return this.script('G28', 180000); }
  /** The printer itself refuses anything outside its travel, or before it has found its position. */
  move(axis, mm) { return this.script(`SAVE_GCODE_STATE NAME=print_bench\nG91\nG1 ${axis}${mm} F${axis === 'Z' ? 600 : 3000}\nRESTORE_GCODE_STATE NAME=print_bench`, 60000); }
  pickTool(index) { return this.script(`T${index}`, 120000); }
  extrude(_index, mm) { return this.script(`SAVE_GCODE_STATE NAME=print_bench\nM83\nG1 E${mm} F300\nRESTORE_GCODE_STATE NAME=print_bench`, 60000); }
  feed(slot, what) {
    const f = feeder(this.raw || {}, slot);
    if (!f) return Promise.reject(new Error('That print head has no automatic feeder.'));
    return this.script(`FEED_AUTO MODULE=${f.module} CHANNEL=${f.channel} ${what}=1`, 10 * 60000);
  }
  load(slot) { return this.feed(slot, 'LOAD'); }
  unload(slot) { return this.feed(slot, 'UNLOAD'); }
  setSlot(slot, type, color) { return this.script(`SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER=${slot} VENDOR=Generic FILAMENT_TYPE=${type} FILAMENT_SUBTYPE=Basic FILAMENT_COLOR_RGBA=${color.slice(1).toUpperCase()}FF`); }
  setOption(id, on) { return this.script(`SET_PRINT_PREFERENCES ${OPTIONS.find(o => o[0] === id)[2]}=${on ? 1 : 0}`); }
  restart() { return this.post('/printer/firmware_restart', 60000); }
  skip(names) { return this.script(names.map(n => `EXCLUDE_OBJECT NAME=${n}`).join('\n')); }
  setLight(on) {
    if (!this.raw?.['led cavity_led']) return Promise.reject(new Error('This printer does not report a light.'));
    return this.script(`SET_LED LED=cavity_led WHITE=${on ? 1 : 0}`);
  }

  async upload(path, remoteName, size) {
    const form = new FormData();
    form.append('root', 'gcodes');
    form.append('file', await fs.openAsBlob(path), remoteName);
    try { await this.call('/server/files/upload', { method: 'POST', body: form }, 30 * 60000); }
    catch (e) { throw new Error(`Sending the file failed: ${e.message}.`); }
  }

  async start({ remoteName, mapping }) {
    const used = Object.entries(mapping).map(([id, head]) => [id - 1, head]);
    if (this.raw?.print_task_config) {
      // The printer remembers tool assignments between prints, so always set them, then check they took.
      const heads = [...new Set(used.map(u => u[1]))];
      const script = [...used.map(([t, h]) => `SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=${t} MAP_EXTRUDER=${h}`), `SET_PRINT_USED_EXTRUDERS EXTRUDERS=${heads.join(',')}`].join('\n');
      await this.script(script);
      await this.read();
      const table = this.raw.print_task_config.extruder_map_table || [];
      if (used.some(([t, h]) => table[t] !== h)) throw new Error('The printer did not accept the print head assignment, so the print was not started.');
    } else if (used.some(([t, h]) => t !== h)) {
      throw new Error('This printer does not support reassigning print heads. Slice the file for the heads you want to use.');
    }
    await this.post(`/printer/print/start?filename=${encodeURIComponent(remoteName)}`, 60000);
  }

  /** The U1 only takes pictures for a few minutes after being asked, and only listens for that on its websocket. */
  wakeCamera() {
    let ws, done = false;
    (async () => {
      const token = this.cfg.secret ? `?token=${await this.call('/access/oneshot_token')}` : '';
      if (done) return;
      ws = new WebSocket(`ws://${this.cfg.host}:${this.opts.port}/websocket${token}`);
      ws.addEventListener('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'camera.start_monitor', params: { domain: 'lan', interval: 0 }, id: 1 })));
      ws.addEventListener('error', () => {});
    })().catch(() => {});
    return () => { done = true; ws?.close(); };
  }

  async picture() {
    const headers = this.cfg.secret ? { 'X-Api-Key': this.cfg.secret } : {};
    const r = await fetch(`${this.base}/server/files/camera/monitor.jpg?t=${Date.now()}`, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    const buf = Buffer.from(await r.arrayBuffer());
    if (!r.ok || buf[0] !== 0xff || buf[1] !== 0xd8 || buf.at(-2) !== 0xff || buf.at(-1) !== 0xd9) throw new Error('No picture from the camera.');
    return buf;
  }
  nextFrame(after, size) { return this.relay.next(after, size); }

  close() { this.closed = true; this.relay.close(); clearTimeout(this.timer); }
}
