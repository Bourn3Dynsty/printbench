// Bambu Lab printers over the local network: MQTT (8883) for status and commands,
// implicit FTPS (990) for files, RTSPS (322) or single pictures (6000) for the camera.
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import mqtt from 'mqtt';
import { Client as Ftp } from 'basic-ftp';
import { Relay, rtspSource, jpegSource, cameraStep } from '../camera.js';
import { MODELS, ACTIVE, isOther } from '../models.js';
import { bambuDoing } from '../stages.js';
import { readDryers, dryCommand, dryStop } from './bambu-dry.js';
import { buildMapping, checkPlan, nozzleRequest, checkAnswer, NotStarted } from './bambu-start.js';
import { readOptions, optionCommand, GENERIC, OWN, place, slotTemp } from './bambu-settings.js';

const STATES = { IDLE: 'idle', PREPARE: 'preparing', SLICING: 'preparing', INIT: 'preparing', RUNNING: 'printing', PAUSE: 'paused', FINISH: 'finished', FAILED: 'failed' };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const tagged = t => /[1-9a-f]/i.test(t.tag_uid || '');
const hasIds = a => a.length > 0 && a.every(x => isObj(x) && 'id' in x);

/** Printers send changes, not full reports, so each frame is folded into what is already known. */
export function merge(old, inc, key = '') {
  if (Array.isArray(inc)) {
    if (key === 'hms' || !Array.isArray(old) || !hasIds(inc)) return inc;
    const out = [...old];
    for (const item of inc) {
      const i = out.findIndex(x => String(x?.id) === String(item.id));
      if (i < 0) out.push(item);
      else if (key === 'tray' && !('tray_type' in item)) out[i] = item; // spool taken out
      else out[i] = merge(out[i], item);
    }
    return out;
  }
  if (!isObj(inc)) return inc;
  const out = isObj(old) ? { ...old } : {};
  for (const [k, v] of Object.entries(inc)) out[k] = merge(out[k], v, k);
  return out;
}

/** Newer models pack a heater as target * 65536 + current; a plain number means the heater is off. */
export function unpackTemp(v) {
  v = Number(v);
  if (!Number.isFinite(v)) return null;
  return v > 500 ? { temp: v % 65536, target: Math.floor(v / 65536) } : { temp: Math.round(v), target: 0 };
}

/** Newer models name a spool as unit * 256 + tray. Returns the app's slot number, or null for none. A few units have numbers of their own. */
export function slotOf(v, model) {
  v = Number(v);
  if (!Number.isInteger(v) || v < 0 || v > 65535) return null;
  const unit = v >> 8, tray = v & 255;
  if (tray === 255) return null;
  if (unit >= 254 && !MODELS[model]?.nozzles) return 254; // with one nozzle there is one outside spool, whatever it is called
  return unit in OWN ? OWN[unit] + tray : unit >= 128 ? unit : tray < 4 ? unit * 4 + tray : null;
}

export function readSlots(p, model) {
  const slots = [], active = ACTIVE.has(STATES[p.gcode_state]), { classic, nozzles, each } = MODELS[model];
  const held = (p.device?.extruder?.info || []).filter(e => e?.snow !== undefined), says = !classic && held.length > 0;
  // With a hotend for each spool it keeps naming the last one after a print, so there it only counts during one.
  const inNozzle = new Set(each && !active ? [] : held.map(e => slotOf(e.snow, model)));
  const used = new Set(active && !classic ? (p.mapping || []).map(v => slotOf(v, model)).filter(v => v !== null) : []);
  const add = (id, label, t, loaded) => slots.push({
    id, label, type: t.tray_type || '', color: t.tray_type && t.tray_color ? '#' + t.tray_color.slice(0, 6).toUpperCase() : null,
    // Without a tag the printer can't know how full a spool is, and some models then say 0.
    name: t.tray_sub_brands || '', remain: t.tray_type && (Number(t.remain) > 0 || (Number(t.remain) === 0 && tagged(t))) ? Number(t.remain) : null, loaded: says ? inNozzle.has(id) : loaded,
    ...(used.has(id) && { used: true }),
    ...(t.tray_type && /^\w{3,12}$/.test(t.tray_info_idx || '') && { code: t.tray_info_idx }), // what the slicer calls this product
    ...(t.tray_type && Number(t.cali_idx) >= 0 && { cali: Number(t.cali_idx) }), // the flow calibration it uses
    ...(tagged(t) && { tagged: true }), // a Bambu spool describes itself
    // Its own number, the same on both of its chips, and how much a full one holds: Spoolman finds the spool by it.
    ...(tagged(t) && /^[0-9a-f]{32}$/i.test(t.tray_uuid || '') && /[1-9a-f]/i.test(t.tray_uuid) && { uuid: t.tray_uuid.toUpperCase(), ...(Number(t.tray_weight) > 0 && { size: Number(t.tray_weight) }) }),
  });
  const now = Number(p.ams?.tray_now ?? 255);
  for (const unit of p.ams?.ams || []) {
    const u = Number(unit.id);
    for (const t of unit.tray || []) {
      const s = Number(t.id);
      if (u >= 128) add(u, `HT ${u - 127}`, t, now === u);
      else if (u in OWN) add(OWN[u] + s, `${each ? 'AMS' : 'Lite'} ${s + 1}`, t, now === s);
      else add(u * 4 + s, `${String.fromCharCode(65 + u)}${s + 1}`, t, !each && now === u * 4 + s);
    }
  }
  const ext = Array.isArray(p.vir_slot) && p.vir_slot.length ? p.vir_slot : p.vt_tray ? [p.vt_tray] : [];
  // With one holder per hotend they count down from 255, so 255 feeds hotend 1. With two nozzles 254 is the left one.
  const holder = id => (ext.length > 2 ? `External ${256 - id}` : ext.length === 2 ? `External ${id === 254 ? 'left' : 'right'}` : 'External');
  [...ext].sort((a, b) => (ext.length > 2 ? b.id - a.id : a.id - b.id)).forEach(t => {
    const id = nozzles ? Number(t.id) : 254;
    add(id, holder(id), t, !nozzles && now === 254);
  });
  return slots;
}

/** Every hotend the printer carries, on the print head or parked in its rack. Null when it doesn't list them. */
export function readHotends(p) {
  const info = p.device?.nozzle?.info, two = (p.device?.extruder?.info || []).length > 1;
  if (!Array.isArray(info) || !info.length) return null;
  return [...info].filter(n => Number(n.diameter) > 0).sort((a, b) => a.id - b.id).map(n => {
    const id = Number(n.id), color = /^[0-9a-f]{6}/i.test(n.color_m || '') && !/^0{8}$/.test(n.color_m) ? '#' + n.color_m.slice(0, 6).toUpperCase() : null;
    return { id, label: id >= 16 ? `Rack ${id - 15}` : two ? ['Right', 'Left'][id] || `Nozzle ${id}` : 'On the print head', size: Math.round(n.diameter * 100) / 100, color, temp: Number.isFinite(n.temp) ? unpackTemp(n.temp).temp : null, flow: /^.H/i.test(n.type || '') ? 'high' : '', ...(metalOf(n.type) && { kind: metalOf(n.type) }) };
  });
}

// The last two signs of a nozzle's type say what it is made of.
const METAL = { '00': 'steel', '01': 'hardened', '05': 'carbide' }, WORDS = { stainless_steel: 'steel', hardened_steel: 'hardened', tungsten_carbide: 'carbide', brass: 'brass' };
const metalOf = t => METAL[/^[A-Z]{2}(\d\d)/i.exec(t || '')?.[1]] || '';

const code = n => { const h = (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0'); return `${h.slice(0, 4)}_${h.slice(4)}`; };

/** Newer models list their fans by id with a percentage; older ones report each on a 0-15 scale. */
export function readFans(p, model) {
  const names = MODELS[model]?.bare ? { 1: 'Part fan' } : { 1: 'Part fan', 2: 'Aux fan', 3: 'Chamber fan' }, parts = p.device?.airduct?.parts;
  if (Array.isArray(parts)) {
    return parts.map(x => ({ id: (Number(x.id) >> 4) & 0xff, speed: Math.min(100, Number(x.state) & 0xff) }))
      .filter(f => names[f.id]).sort((a, b) => a.id - b.id).map(f => ({ ...f, label: names[f.id] }));
  }
  return [[1, p.cooling_fan_speed], [2, p.big_fan1_speed], [3, p.big_fan2_speed]].filter(([id, v]) => names[id] && v !== undefined)
    .map(([id, v]) => ({ id, label: names[id], speed: Math.round(Number(v) / 15 * 100) }));
}

/** What a printer with one nozzle has loaded, 255 for nothing. Newer ones say it by nozzle: their other number is not always right. */
export function slotNow(p, model) {
  const snow = MODELS[model].classic ? undefined : p.device?.extruder?.info?.[0]?.snow;
  return snow === undefined ? Number(p.ams?.tray_now ?? 255) : slotOf(snow, model) ?? 255;
}

export function readStatus(p, model) {
  const { classic, nozzles, open, door, cali } = MODELS[model];
  const st = { online: true, state: STATES[p.gcode_state] || 'unknown', jobName: p.subtask_name || p.gcode_file || '' };
  Object.assign(st, bambuDoing(p, st.state));
  st.progress = Number(p.mc_percent) || 0;
  st.remaining = (Number(p.mc_remaining_time) || 0) * 60;
  st.layer = Number(p.layer_num) || 0;
  st.layers = Number(p.total_layer_num) || 0;
  const ext = p.device?.extruder?.info;
  if (Array.isArray(ext) && ext.length >= 2) {
    const names = { 0: 'Right', 1: 'Left' };
    st.nozzles = [...ext].sort((a, b) => b.id - a.id).map(e => ({ label: names[e.id] || `Nozzle ${e.id}`, ...unpackTemp(e.temp) }));
  } else {
    const packed = Array.isArray(ext) && ext[0] && 'temp' in ext[0] ? unpackTemp(ext[0].temp) : null;
    st.nozzles = [{ label: 'Nozzle', ...(packed || { temp: Math.round(p.nozzle_temper) || 0, target: Number(p.nozzle_target_temper) || 0 }) }];
  }
  st.bed = { temp: Math.round(p.bed_temper) || 0, target: Number(p.bed_target_temper) || 0 };
  const ch = p.device?.ctc?.info?.temp ?? p.chamber_temper;
  st.chamber = ch === undefined || open ? null : unpackTemp(ch); // without a sensor some send a made-up number
  st.slots = readSlots(p, model);
  st.hotends = readHotends(p);
  const sizes = new Set((st.hotends || []).map(n => n.size));
  st.nozzleDiameter = classic ? Number(p.nozzle_diameter) || null : sizes.size === 1 ? [...sizes][0] : null; // only when they are all the same
  if (classic && Object.hasOwn(WORDS, p.nozzle_type || '')) st.nozzleKind = WORDS[p.nozzle_type];
  const light = (p.lights_report || []).find(l => l.node === 'chamber_light');
  st.light = light ? light.mode === 'on' : null;
  st.speed = Number(p.spd_lvl) || null;
  st.speeds = [[1, 'Silent'], [2, 'Standard'], [3, 'Sport'], [4, 'Ludicrous']];
  st.fans = readFans(p, model);
  st.skipped = (p.s_obj || []).map(Number);
  st.cameraOff = p.ipcam?.rtsp_url === 'disable';
  st.timelapse = p.ipcam?.timelapse === 'enable';
  const zones = (p.ams?.ams || []).flatMap(u => (Array.isArray(u.zone_info) && u.zone_info.length ? u.zone_info : [u])); // one unit can have separate dry boxes
  st.humidity = zones.filter(u => Number(u.humidity_raw) > 0).map(u => Number(u.humidity_raw));
  st.damp = Object.fromEntries((p.ams?.ams || []).map(u => [Number(u.id), Number((u.zone_info?.[0] || u).humidity_raw) || 0])); // by AMS
  // The X1 series reports its door in one number, newer models in another, and some have no sensor for it.
  const bits = !door ? undefined : door === 'home' ? p.home_flag : /^[0-9a-f]+$/i.test(p.stat || '') ? Number(BigInt('0x' + p.stat) & 0xffffffffn) : undefined;
  st.doorOpen = bits === undefined ? null : (bits & 0x800000) !== 0;
  const wifi = parseInt(p.wifi_signal); st.wifi = !(wifi < 0) ? null : wifi > -60 ? 'Strong' : wifi > -72 ? 'Fair' : 'Weak'; // the exact number never sits still
  st.drying = zones.map(u => Number(u.dry_time)).filter(v => v > 0); // minutes left
  st.dryers = readDryers(p);
  const up = p.upgrade_state || {};
  st.updateReady = Number(up.new_version_state) === 1;
  st.updateTo = String(up.ota_new_version_number || (up.new_ver_list || []).find(v => v.name === 'ota')?.new_ver || '').slice(0, 20);
  st.updateError = Number(up.err_code) ? `The last update did not work (code ${Number(up.err_code)}). Check the printer's screen.` : '';
  if (Number(up.dis_state) === 2 || /DOWNLOADING|FLASHING|UPGRADING|UPGRADE_REQUEST|PRE_FLASH/.test(up.status || '')) {
    const pc = Math.round(Number(up.progress)) || 0;
    Object.assign(st, { updating: true, updateReady: false, updateError: '', working: true, doing: `${/DOWNLOADING/.test(up.status || '') ? 'Downloading its update' : 'Updating its firmware'}${pc > 0 && pc <= 100 ? ` (${pc}%)` : ''}` });
  }
  st.errors = [];
  if (Number(p.print_error)) st.errors.push(`Print error ${code(p.print_error)}`);
  for (const h of p.hms || []) st.errors.push(`Printer alert ${code(h.attr)}_${code(h.code)}`);
  // Without one, files can't be sent over the network: the storage inside the newer models is closed to that.
  st.noStick = p.sdcard === false || /^NO_/i.test(p.sdcard || '');
  st.homed = Number.isInteger(p.home_flag) && p.home_flag !== 0 ? (p.home_flag & 7) === 7 : null;
  // With two nozzles the printer says which one is in use. The list above is in the opposite order.
  const inUse = p.device?.extruder?.state;
  st.tool = st.nozzles.length < 2 ? 0 : inUse === undefined ? null : [...ext].sort((a, b) => b.id - a.id).findIndex(e => Number(e.id) === (Number(inUse) >> 4 & 15));
  st.options = readOptions(p);
  st.setSlot = Object.keys(GENERIC);
  // Loading on the two-nozzle and rack models also means choosing a nozzle, so that stays on their screens.
  st.canRetag = !!p.ams?.ams?.length;
  st.canLoad = !nozzles && !!p.ams?.ams?.length;
  st.canUnload = st.canLoad && slotNow(p, model) < 254;
  st.canCalibrate = !!cali;
  st.canClear = !!Number(p.print_error);
  // "fun" is a hex bit field; this bit is set when commands from other software are refused.
  st.controlLocked = /^[0-9a-f]+$/i.test(p.fun || '') ? (BigInt('0x' + p.fun) & 0x20000000n) !== 0n : false;
  return st;
}

export class BambuDriver extends EventEmitter {
  constructor(cfg, opts = {}) {
    super();
    this.cfg = cfg;
    this.opts = { mqttPort: 8883, ftpPort: 990, rtspPort: 322, camPort: 6000, ackMs: 10000, ...opts };
    this.data = {}; this.seq = 1; this.waiting = new Map();
    this.status = { online: false, state: 'offline', message: 'Connecting…' };
    this.kind = MODELS[cfg.model]; this.tls = this.kind.tls12 ? { maxVersion: 'TLSv1.2' } : {};
    this.relay = new Relay(this.kind.cam === 'jpeg' ? jpegSource({ host: cfg.host, port: this.opts.camPort, secret: cfg.secret }) : rtspSource(`rtsps://bblp:${encodeURIComponent(cfg.secret)}@${cfg.host}:${this.opts.rtspPort}/streaming/live/1`));
  }

  connect() {
    const topic = `device/${this.cfg.serial}/report`;
    this.client = mqtt.connect({
      host: this.cfg.host, port: this.opts.mqttPort, protocol: 'mqtts', username: 'bblp', password: this.cfg.secret,
      rejectUnauthorized: false, // printers use their own certificate, which no PC trusts
      ...this.tls,
      reconnectPeriod: 5000, connectTimeout: 10000, keepalive: 30, queueQoSZero: false, resubscribe: false,
    });
    this.client.on('connect', () => {
      this.homeSent = false;
      this.data = {};
      this.offline('Connected, waiting for the printer to report. If this stays, check the serial number.');
      this.client.subscribe(topic, () => this.refresh());
    });
    // A full report now and then puts right anything missed in between.
    this.resync = setInterval(() => { if (this.client.connected) this.refresh(); }, 10 * 60000);
    this.client.on('message', (_t, buf) => this.onMessage(buf));
    this.client.on('error', e => this.offline(/not authorized|bad user/i.test(e.message)
      ? 'The printer refused the access code.' : `Can't reach the printer (${e.code || e.message}).`));
    this.client.on('close', () => { if (this.status.online) this.offline('Lost connection to the printer.'); });
  }

  offline(message) {
    this.status = { online: false, state: 'offline', message };
    this.emit('status', this.status);
  }

  onMessage(buf) {
    let msg; try { msg = JSON.parse(buf); } catch { return; }
    if (msg.info?.command === 'get_version') {
      this.modules = msg.info.module;
      this.product = String((msg.info.module || []).find(x => x.product_name)?.product_name || '').slice(0, 60);
      this.firmware = String((msg.info.module || []).find(x => x.name === 'ota' && x.sw_ver)?.sw_ver || '').slice(0, 30);
      return;
    }
    const p = msg.print ?? msg.system ?? msg.xcam ?? msg.camera ?? msg.upgrade;
    if (!isObj(p)) return;
    if (p.command && p.command !== 'push_status') {
      const w = this.waiting.get(String(p.sequence_id));
      if (w && w.command === p.command && (p.result !== undefined || Array.isArray(p.filaments))) w.done(p);
      return;
    }
    if (!msg.print) return;
    if (p.msg === 0 && Array.isArray(p.ams?.ams) && this.data.ams) this.data.ams = undefined; // a full report replaces the spool list
    this.data = merge(this.data, p);
    if (!this.data.gcode_state) return;
    this.status = readStatus(this.data, this.cfg.model);
    if (this.firmware) this.status.firmware = this.firmware;
    this.status.homed ??= this.homeSent || null; // some never say, so a Home from here counts
    this.emit('status', this.status);
  }

  /** Resolves with the printer's reply, or null if it sent none. Rejects if it refused. */
  send(type, body) {
    if (!this.client?.connected) return Promise.reject(new Error('The printer is offline.'));
    const id = String(this.seq++ % 1e6 + 40000);
    return new Promise((resolve, reject) => {
      const end = fn => v => { clearTimeout(timer); this.waiting.delete(id); fn(v); };
      const timer = setTimeout(() => end(resolve)(null), this.opts.ackMs);
      this.waiting.set(id, { command: body.command, done: p => {
        if (/^fail/i.test(p.result)) {
          end(reject)(new Error(`The printer refused: ${p.reason || p.err_code || 'no reason given'}. Check that Developer Mode is on.`));
        } else end(resolve)(p);
      } });
      this.client.publish(`device/${this.cfg.serial}/request`, JSON.stringify({ [type]: { sequence_id: id, ...body } }), { qos: 1 },
        e => { if (e) end(reject)(e); });
    });
  }

  refresh() {
    this.client.publish(`device/${this.cfg.serial}/request`,
      JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }), { qos: 1 });
    this.client.publish(`device/${this.cfg.serial}/request`, JSON.stringify({ info: { sequence_id: '0', command: 'get_version' } }), { qos: 1 });
  }

  pause() { return this.send('print', { command: 'pause', param: '' }); }
  resume() { return this.send('print', { command: 'resume', param: '' }); }
  stop() { return this.send('print', { command: 'stop', param: '' }); }
  setSpeed(level) { return this.send('print', { command: 'print_speed', param: String(level) }); }
  async setLight(on) {
    const set = node => this.send('system', { command: 'ledctrl', led_node: node, led_mode: on ? 'on' : 'off', led_on_time: 500, led_off_time: 500, loop_times: 1, interval_time: 1000 });
    await set('chamber_light');
    if ((this.data.lights_report || []).some(l => l.node === 'chamber_light2')) await set('chamber_light2').catch(() => {}); // the H2 models have two
  }

  gcode(line) { return this.send('print', { command: 'gcode_line', param: line + '\n' }); }
  setNozzle(index, temp) {
    if (this.kind.classic) return this.gcode(`M104 S${temp}`);
    return this.send('print', { command: 'set_nozzle_temp', extruder_index: this.nozzleId(index), target_temp: temp });
  }
  nozzleId(index) { // same order as the nozzles in the status
    return Number([...(this.data.device?.extruder?.info || [])].sort((a, b) => b.id - a.id)[index]?.id ?? 0);
  }
  setBed(temp) { return this.gcode(`M140 S${temp}`); }
  setFan(id, percent) { return this.gcode(`M106 P${id} S${Math.round(percent * 2.55)}`); }
  skip(ids) { return this.send('print', { command: 'skip_objects', obj_list: ids }); }

  // ---- moving. Newer models have their own commands for this and say so; older ones take G-code.
  able(n) { return /^[0-9a-f]+$/i.test(this.data.fun || '') && (BigInt('0x' + this.data.fun) >> BigInt(n) & 1n) === 1n; }
  async home() {
    await (this.able(32) ? this.send('print', { command: 'back_to_center' }) : this.gcode('G28'));
    this.homeSent = true;
  }
  move(axis, mm) {
    if (axis === 'Y' && this.kind.slings) mm = -mm; // here the bed moves instead of the head, so back is the other way round
    if (this.able(38)) return this.send('print', { command: 'xyz_ctrl', axis, dir: mm > 0 ? 1 : -1, mode: Math.abs(mm) >= 10 ? 1 : 0 });
    // Keeps the printer's own travel limits on, whatever was set before.
    return this.gcode(`M211 S\nM211 X1 Y1 Z1\nM1002 push_ref_mode\nG91\nG1 ${axis}${mm.toFixed(1)} F${axis === 'Z' ? 900 : 3000}\nM1002 pop_ref_mode\nM211 R`);
  }
  extrude(index, mm) {
    if (this.kind.classic) return this.gcode(`M83\nG0 E${mm.toFixed(1)} F900`);
    return this.send('print', { command: 'set_extrusion_length', extruder_index: this.nozzleId(index), length: mm });
  }
  calibrate() { return this.send('print', { command: 'calibration', option: this.kind.cali }); } // 1 camera sensor, 2 bed leveling, 4 vibration

  // ---- filament and settings
  load(slot) {
    const { ams_id, slot_id } = place(slot, this.cfg.model), now = slotNow(this.data, this.cfg.model), next = slotTemp(this.data, slot, this.cfg.model);
    return this.send('print', { command: 'ams_change_filament', ams_id, slot_id, target: ams_id < 16 || slot === 254 ? slot : ams_id, curr_temp: now < 254 ? slotTemp(this.data, now, this.cfg.model) : next, tar_temp: next });
  }
  unload() {
    const now = slotNow(this.data, this.cfg.model), temp = slotTemp(this.data, now, this.cfg.model);
    return this.send('print', { command: 'ams_change_filament', ams_id: place(now, this.cfg.model).ams_id, slot_id: 255, target: 255, curr_temp: temp, tar_temp: temp });
  }
  /** Reads the tag of the spool in a slot again. The AMS turns the spool for it. */
  async retag(slot) { await this.send('print', { command: 'ams_get_rfid', ...place(slot, this.cfg.model) }); this.refresh(); }
  /** The flow calibrations the printer keeps (its K values), for each nozzle size it has. Only read, never changed. */
  async calibrations() {
    const sizes = [...new Set([...(this.status.hotends || []).map(h => h.size), Number(this.status.nozzleDiameter) || null].filter(Boolean))].slice(0, 4), out = []; let said = false;
    for (const size of sizes.length ? sizes : [0.4]) {
      const r = await this.send('print', { command: 'extrusion_cali_get', filament_id: '', nozzle_diameter: String(size) });
      if (!r) continue;
      said = true;
      for (const f of Array.isArray(r.filaments) ? r.filaments.slice(0, 200) : []) if (Number(f?.k_value) > 0) out.push({ id: Number(f.cali_idx), code: String(f.filament_id || '').slice(0, 20), name: String(f.name || '').slice(0, 80), k: Number(f.k_value), size: Number(f.nozzle_diameter) || size, nozzle: Number.isInteger(f.extruder_id) ? f.extruder_id : null });
    }
    return { said, list: out, slots: this.status.slots.filter(s => s.cali !== undefined).map(s => ({ label: s.label, cali: s.cali })) };
  }
  async setSlot(slot, type, color) {
    const [code, low, high] = GENERIC[type];
    await this.send('print', { command: 'ams_filament_setting', ...place(slot, this.cfg.model), tray_info_idx: code, setting_id: '', tray_color: color.slice(1).toUpperCase() + 'FF', nozzle_temp_min: low, nozzle_temp_max: high, tray_type: type });
    this.refresh();
  }
  async dry(d, kind, hours) { await this.send('print', kind ? dryCommand(d, kind, hours) : dryStop(d)); this.refresh(); }
  async setOption(id, on, level) {
    const [type, body] = optionCommand(this.data, id, on, level);
    await this.send(type, body);
    this.refresh();
  }
  async clearError() {
    await this.send('print', { command: 'clean_print_error', subtask_id: String(this.data.subtask_id || '0'), print_error: Number(this.data.print_error) });
    this.refresh();
  }

  signInToFiles(ftp) {
    return ftp.access({ host: this.cfg.host, port: this.opts.ftpPort, user: 'bblp', password: this.cfg.secret, secure: 'implicit',
      secureOptions: { rejectUnauthorized: false, maxVersion: 'TLSv1.2' } });
  }

  async upload(path, remoteName, size, onProgress) {
    const ftp = new Ftp(120000); // some models take over 30 s to confirm a finished upload
    try {
      await this.signInToFiles(ftp);
      ftp.trackProgress(i => onProgress?.(i.bytes / size));
      await ftp.uploadFrom(path, remoteName);
      ftp.trackProgress();
      const got = await ftp.size(remoteName).catch(() => null);
      if (got !== null && got !== size) throw new Error('the copy on the printer is incomplete');
    } catch (e) {
      throw new Error(`Sending the file failed: ${e.message}. Check that the printer has a ${this.kind.store} with free space.`);
    } finally { ftp.close(); }
  }

  /** The printer fetches and installs the update it is offering. Often it restarts without answering. */
  async install() { await this.send('upgrade', { command: 'upgrade_confirm', src_id: 1 }); this.refresh(); }

  // ---- print files already on its USB stick or memory card
  async kept() {
    const ftp = new Ftp(20000), out = [];
    try {
      await this.signInToFiles(ftp);
      for (const dir of ['/', '/cache', '/model']) {
        let list; try { list = await ftp.list(dir); } catch (e) { if (dir === '/' || !e.code) throw e; continue; } // not every model has those folders
        for (const f of list) if (f.isFile && f.size > 0) out.push({ name: `${dir === '/' ? '' : `${dir.slice(1)}/`}${f.name}`, size: f.size, at: f.modifiedAt?.getTime() || 0, day: f.rawModifiedAt || '' });
      }
      return out;
    } finally { ftp.close(); }
  }
  async fetchKept(name, to, max) {
    const ftp = new Ftp(60000);
    try {
      await this.signInToFiles(ftp);
      if (await ftp.size(`/${name}`) > max) throw new Error('the file is over 2 GB');
      await ftp.downloadTo(to, `/${name}`);
    } finally { ftp.close(); }
  }
  async dropKept(name) { const ftp = new Ftp(20000); try { await this.signInToFiles(ftp); await ftp.remove(`/${name}`); } finally { ftp.close(); } }

  // ---- the timelapses it recorded itself
  async tapes() {
    const ftp = new Ftp(20000);
    try {
      await this.signInToFiles(ftp);
      const list = await ftp.list('/timelapse').catch(async e => { if (e.code && !(await ftp.list('/')).some(x => x.name === 'timelapse')) return []; throw e; }); // no folder before the first one
      return list.filter(f => f.isFile && f.size > 0).map(f => ({ name: f.name, size: f.size, at: f.modifiedAt?.getTime() || 0, day: f.rawModifiedAt || '' }));
    } finally { ftp.close(); }
  }
  async tape(name, to, begin) {
    const ftp = new Ftp(60000), stop = () => ftp.close();
    to.on('close', stop); // the browser gave up
    try {
      await this.signInToFiles(ftp);
      begin(await ftp.size(`/timelapse/${name}`));
      await ftp.downloadTo(to, `/timelapse/${name}`);
    } finally { to.off('close', stop); ftp.close(); }
  }

  /** What the file asks for against what the printer has, before anything is sent. */
  checkPlan(plan, mapping) { checkPlan(this.data, this.cfg.model, plan, mapping, this.status.slots); }
  /** The printer's own choice of hotends for this print. Null when there is nothing to choose. */
  async askNozzles(plan, mapping) {
    const body = nozzleRequest(this.data, this.cfg.model, plan, mapping);
    if (!body) return null;
    const reply = await this.send('print', body).catch(e => { throw new NotStarted(`The printer did not say which nozzles to use: ${e.message} The file is on the printer, so you can start it on its screen.`); });
    return checkAnswer(this.data, this.cfg.model, plan, mapping, reply);
  }

  async start({ remoteName, plate, mapping, filamentCount, plan, options = {} }) {
    const level = options.level ?? true, flow = options.flow ?? false;
    const { flat, detail, useAms } = buildMapping(mapping, filamentCount, this.cfg.model);
    const nozzles = plan ? await this.askNozzles(plan, mapping) : null;
    const id = String(Date.now() % 2147483647 || 1);
    await this.send('print', {
      command: 'project_file', param: `Metadata/plate_${plate}.gcode`, url: `ftp://${remoteName}`, file: remoteName, md5: '',
      subtask_name: remoteName.replace(/\.gcode\.3mf$/i, ''), project_id: id, profile_id: '0', task_id: id, subtask_id: id,
      bed_type: 'auto', timelapse: options.timelapse ?? this.data.ipcam?.timelapse === 'enable', bed_leveling: level, auto_bed_leveling: level ? 1 : 0, flow_cali: flow, extrude_cali_flag: flow ? 1 : 2,
      extrude_cali_manual_mode: 0, nozzle_offset_cali: plan ? 2 : 0, vibration_cali: true, layer_inspect: false,
      use_ams: useAms, ams_mapping: flat, ams_mapping2: detail, ...(nozzles && { nozzle_mapping: nozzles }),
    });
  }

  /** Goes through the connection one part at a time and says what to fix. Never starts or changes a print. */
  async check() {
    const steps = [], add = (name, level, text) => steps.push({ name, level, text }), { host, serial, model } = this.cfg;
    const seen = await new Promise(done => {
      const s = tls.connect({ host, port: this.opts.mqttPort, rejectUnauthorized: false, ...this.tls }), end = v => { s.destroy(); done(v); };
      s.setTimeout(6000, () => end(null));
      s.on('secureConnect', () => end({ cert: String(s.getPeerCertificate()?.subject?.CN || '') }));
      s.on('error', () => end(null));
    });
    if (!seen) {
      add('Address', 'bad', `Nothing answered at ${host}. Check that the printer is on, on the same network as Print Bench, and that the address still matches the one on its screen.`);
      return steps;
    }
    add('Address', 'ok', `The printer answered at ${host}.`);

    const refused = () => /refused the access code/.test(this.status.message || '');
    for (let i = 0; i < 60 && !this.status.online && !refused(); i++) await new Promise(r => setTimeout(r, 200));
    if (!this.status.online) {
      if (refused()) add('Access code', 'bad', "The printer refused the access code. Read it again on the printer's screen: it changes when you refresh it or switch LAN Only mode.");
      else if (this.client?.connected) {
        add('Access code', 'ok', 'The printer accepted it.');
        // Printers usually carry their serial number in their certificate.
        const other = /^[0-9A-Z]{12,20}$/.test(seen.cert) && seen.cert !== serial;
        add('Serial number', 'bad', `The printer is not reporting as ${serial}. ${other ? `It looks like the serial number is ${seen.cert}.` : "Compare it with the one on the printer's screen."}`);
      } else add('Sign-in', 'bad', `The printer answered but did not let Print Bench sign in. ${this.status.message || ''}`.trim());
      return steps;
    }
    add('Access code and serial number', 'ok', 'Both are right, and the printer is reporting.');

    if (isOther(model, this.product)) add('Model', 'bad', `This was added as a ${MODELS[model].name}, but the printer says it is a ${this.product}. Remove it and add it again with the right model.`);
    else if (this.product) add('Model', 'ok', `The printer says it is a ${this.product}.`);
    else add('Model', 'warn', `The printer did not say what it is. Make sure it really is a ${MODELS[model].name}.`);

    if (this.status.controlLocked) add('Control', 'bad', 'Developer Mode is off, so you can watch but not pause, stop or start. Turn it on in the network settings on the printer, below LAN Only mode.');
    else add('Control', 'ok', 'The printer does not report that control is blocked.');

    if (ACTIVE.has(this.status.state)) add('Storage', 'warn', 'Not checked while a print is running.');
    else {
      const ftp = new Ftp(15000), name = 'print-bench-check.txt';
      try {
        await this.signInToFiles(ftp);
        await ftp.uploadFrom(Readable.from(['Print Bench storage check']), name);
        await ftp.remove(name).catch(() => {});
        add('Storage', 'ok', 'A small test file was saved and removed again.');
      } catch { add('Storage', 'bad', `A test file could not be saved. Put in a ${this.kind.store} with free space, or format it on the printer.`); }
      finally { ftp.close(); }
    }
    steps.push(await cameraStep(this));
    return steps;
  }

  report() { return { module: this.modules, print: this.data }; }

  nextFrame(after, size) {
    if (this.status.cameraOff) return Promise.reject(new Error("Live view is off. On the printer, turn on LAN live view in the camera or network settings."));
    return this.relay.next(after, size);
  }

  close() { clearInterval(this.resync); this.relay.close(); this.client?.end(true); for (const w of this.waiting.values()) w.done({ result: 'fail', reason: 'connection closed' }); }
}
