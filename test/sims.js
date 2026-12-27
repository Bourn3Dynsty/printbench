// Stand-ins for real printers. They speak the same protocols (MQTT over TLS, implicit FTPS,
// Moonraker HTTP) so the app can be tested without hardware.
import http from 'node:http';
import tls from 'node:tls';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { Aedes } from 'aedes';
import FtpSrv from 'ftp-srv';
import selfsigned from 'selfsigned';
import yazl from 'yazl';
import { WebSocketServer } from 'ws';
import { cameraSim, jpegSim } from './camsim.js';
import { merge } from '../lib/drivers/bambu.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const listen = (s, port = 0) => new Promise((ok, no) => s.once('error', no).listen(port, '127.0.0.1', () => ok(s.address().port)));

export const tray = (id, type, color, remain = 80) => ({ id: String(id), tray_type: type, tray_color: color + 'FF', tray_sub_brands: `${type} Basic`, remain });

export const FRAMES = {
  x1c: {
    gcode_state: 'IDLE', subtask_name: '', mc_percent: 0, mc_remaining_time: 0, layer_num: 0, total_layer_num: 0, nozzle_temper: 27, nozzle_target_temper: 0,
    bed_temper: 24, bed_target_temper: 0, chamber_temper: 26, cooling_fan_speed: '0', big_fan1_speed: '0', big_fan2_speed: '0', nozzle_diameter: '0.4', spd_lvl: 2, fun: '3EC1AFFF9CFF', hms: [], print_error: 0,
    lights_report: [{ node: 'chamber_light', mode: 'on' }], vt_tray: { id: '254', tray_type: '' },
    ams: { tray_now: '255', ams: [{ id: '0', humidity_raw: '24', tray: [tray(0, 'PLA', '1F6FEB'), tray(1, 'PLA', 'F2F2F2', 35), tray(2, 'PETG', 'E4572E'), { id: '3' }] }] },
  },
  h2c: {
    gcode_state: 'RUNNING', subtask_name: 'Gearbox housing', mc_percent: 42, mc_remaining_time: 133, layer_num: 88, total_layer_num: 210, bed_temper: 60, bed_target_temper: 60, spd_lvl: 2,
    fun: '3EC18FFF9CFF', hms: [], lights_report: [{ node: 'chamber_light', mode: 'on' }], vir_slot: [{ id: '254', tray_type: '' }, { id: '255', tray_type: '' }],
    device: { extruder: { info: [{ id: 0, temp: 220 * 65536 + 219, snow: 256 }, { id: 1, temp: 31, snow: 65535 }] }, ctc: { info: { temp: 38 } }, airduct: { parts: [{ id: 16, state: 80 }, { id: 32, state: 30 }, { id: 48, state: 0 }, { id: 96, state: 0 }] } },
    ams: { tray_now: '4', ams: [{ id: '0', info: '1', tray: [tray(0, 'ABS', '222222'), tray(1, 'ABS', 'C62828'), { id: '2' }, { id: '3' }] }, { id: '1', info: '101', tray: [tray(0, 'PLA', '7CB342', 61), tray(1, 'PLA', 'FDD835'), tray(2, 'PLA', '8E24AA'), { id: '3' }] }] },
  },
  h3c: {
    gcode_state: 'IDLE', subtask_name: '', mc_percent: 0, bed_temper: 23, bed_target_temper: 0, spd_lvl: 2, fun: '3EC18FFF9CFF', hms: [], lights_report: [{ node: 'chamber_light', mode: 'off' }],
    device: { extruder: { info: [{ id: 0, temp: 25, snow: 65535 }] }, ctc: { info: { temp: 24 } } },
    ams: { tray_now: '255', ams: [{ id: '32', tray: [...Array(9)].map((_, i) => (i < 7 ? tray(i, i < 5 ? 'PLA' : 'TPU', ['E53935', 'FB8C00', 'FDD835', '43A047', '1E88E5', '212121', 'FAFAFA'][i]) : { id: String(i) })) }] },
  },
};
FRAMES.x1c.fun = '3EC18FFF9CFF';
// Settings as each generation reports them: the X1C in named fields, the H2C packed into numbers.
Object.assign(FRAMES.x1c, { home_flag: 7 | 1 << 4 | 1 << 7 | 1 << 10 | 1 << 17 | 1 << 18, ipcam: { timelapse: 'disable', ipcam_record: 'enable' },
  xcam: { printing_monitor: true, halt_print_sensitivity: 'medium', first_layer_inspector: true, buildplate_marker_detector: false } });
Object.assign(FRAMES.x1c.ams, { insert_flag: true, power_on_flag: false });
for (const t of FRAMES.x1c.ams.ams[0].tray) if (t.tray_type) Object.assign(t, { nozzle_temp_min: t.tray_type === 'PLA' ? '190' : '220', nozzle_temp_max: t.tray_type === 'PLA' ? '240' : '270' });
for (const k of ['h2c', 'h3c']) Object.assign(FRAMES[k], { home_flag: 7, cfg: (1 << 16 | 1 << 22 | 1 << 18 | 1 << 5 | 1).toString(16), xcam: { cfg: 1 << 7 | 1 << 8 | 1 << 13 | 2 << 14 } });
FRAMES.h2c.device.extruder.state = 2;
FRAMES.h2c.mapping = [256, 1];
FRAMES.h2c.device.nozzle = { tar_id: 16, info: [{ id: 0, diameter: 0.4, color_m: '7CB342FF', type: 'HS01' }, { id: 1, diameter: 0.4, color_m: '00000000', type: 'HS01' }, ...[17, 18, 19, 20, 21].map((id, i) => ({ id, diameter: 0.4, color_m: ['1E88E5FF', 'FDD835FF', '8E24AAFF', '212121FF', 'E53935FF'][i], type: 'HS01' }))] };
FRAMES.h3c.device.nozzle = { info: [...Array(9)].map((_, i) => ({ id: 16 + i, diameter: 0.4, temp: 25, color_m: ['E53935FF', 'FB8C00FF', 'FDD835FF', '43A047FF', '1E88E5FF', '212121FF', 'FAFAFAFF', '00000000', '00000000'][i], type: 'HS01' })) };
Object.assign(FRAMES.h2c, { stat: '46258008' });

/** What the other models report. Those of the first generation speak like the X1C, the newer ones like the H2 series with what they have. */
const clone = (from, more) => ({ ...structuredClone(from), gcode_state: 'IDLE', subtask_name: '', mc_percent: 0, mc_remaining_time: 0, layer_num: 0, mapping: [], ...more });
const spools = (ids, info) => ids.map(id => ({ id: String(id), info, tray: [tray(0, 'PLA', '1F6FEB'), tray(1, 'PETG', 'E4572E'), tray(2, 'PLA', 'FDD835'), { id: '3' }] }));
FRAMES.x1 = clone(FRAMES.x1c); FRAMES.x1e = clone(FRAMES.x1c);
for (const k of ['p1p', 'p1s', 'a1', 'a1mini']) FRAMES[k] = clone(FRAMES.x1c, { chamber_temper: 5, xcam: { buildplate_marker_detector: true }, home_flag: FRAMES.x1c.home_flag | 1 << 23, wifi_signal: '-55dBm' });
const one = (snow, more) => clone(FRAMES.h2c, { vir_slot: [{ id: '255', tray_type: 'PLA', tray_color: '7CB342FF' }], stat: '46A58008', ams: { tray_now: '0', ams: spools([0], '1003') },
  device: { extruder: { info: [{ id: 0, temp: 27, snow }], state: 1 }, nozzle: { info: [{ id: 0, diameter: 0.4, type: 'HS01', color_m: '00000000' }] }, ctc: { info: { temp: 26 } }, airduct: { parts: [{ id: 16, state: 0 }, { id: 32, state: 0 }, { id: 48, state: 0 }, { id: 160, state: 0 }] } }, ...more });
FRAMES.p2s = one(1); FRAMES.h2s = one(65535); FRAMES.a2l = one(16 << 8 | 1, { ams: { tray_now: '1', ams: spools([16], '5') } });
const pair = (more, extra = {}) => clone(FRAMES.h2c, { ams: { tray_now: '255', ams: [...spools([0], '3'), ...spools([1], '103')] }, device: { ...structuredClone(FRAMES.h2c.device), extruder: { info: [{ id: 0, temp: 27, snow: 65535 }, { id: 1, temp: 26, snow: 65535 }], state: 2 }, nozzle: { info: [{ id: 0, diameter: 0.4, type: 'HS01' }, { id: 1, diameter: 0.4, type: 'HS01' }], ...more } }, ...extra });
for (const k of ['h2d', 'h2dpro', 'x2d']) FRAMES[k] = pair();
FRAMES.p3c = clone(FRAMES.h3c, { vir_slot: [...Array(7)].map((_, i) => ({ id: String(255 - i), tray_type: '' })), device: { ...structuredClone(FRAMES.h3c.device), nozzle: { info: structuredClone(FRAMES.h3c.device.nozzle.info.slice(0, 7)) } },
  ams: { tray_now: '255', ams: [{ id: '33', info: '7', tray: [...Array(7)].map((_, i) => tray(i, i < 5 ? 'PLA' : 'PETG', 'E53935')) }] } });

/** Picks hotends the way an H2C does: one that fits for each filament on the right, 1 for the left. */
function chooseNozzles(state, c) {
  const { info, tar_id: home } = state.device.nozzle, rack = info.map(n => (n.id === 0 ? home : n.id)).filter(n => n >= 16);
  if (c.version === 1) return { version: 1, mapping: Object.assign(Array(Math.max(...c.group_info.map(g => g.id)) + 1).fill(-1), Object.fromEntries(c.group_info.map((g, i) => [g.id, g.ext === 1 ? 1 : rack[i]]))) };
  const mapping = Array(Math.max(...c.fila_info.map(f => f.id))).fill(-1);
  c.fila_info.forEach((f, i) => { mapping[f.id - 1] = f.direction === 1 ? 1 : rack[i]; });
  return { mapping };
}

/** A Bambu printer. `sim.push(fields)` reports a change; `sim.commands` holds what it was told. */
export async function bambuSim({ serial, secret, frame, uploads, mqttPort = 0, ftpPort = 0, clip, pictures, product }) {
  const { private: key, cert } = await selfsigned.generate([{ name: 'commonName', value: serial }], { keySize: 2048 });
  const sim = { product, state: structuredClone(frame), commands: [], refuse: null, autoStart: true };
  const broker = await Aedes.createBroker();
  broker.authenticate = (_c, user, pass, cb) => cb(null, user === 'bblp' && String(pass) === secret);
  const server = tls.createServer({ key, cert }, broker.handle);
  sim.mqttPort = await listen(server, mqttPort);
  const report = print => broker.publish({ topic: `device/${serial}/report`, payload: JSON.stringify({ print }), qos: 0 }, () => {});
  sim.push = fields => { sim.state = merge(sim.state, fields); report({ command: 'push_status', msg: 1, ...fields }); };
  broker.on('publish', (packet, client) => {
    if (!client || packet.topic !== `device/${serial}/request`) return;
    const msg = JSON.parse(packet.payload);
    if (msg.info) return broker.publish({ topic: `device/${serial}/report`, payload: JSON.stringify({ info: { command: 'get_version', module: [{ name: 'ota', sw_ver: '01.09.00.00' }, { name: 'ota', product_name: sim.product }] } }), qos: 0 }, () => {});
    if (msg.pushing) return report({ command: 'push_status', msg: 0, ...sim.state });
    const [type, c] = Object.entries(msg)[0];
    sim.commands.push(c);
    const extra = c.command === 'get_auto_nozzle_mapping' ? (sim.nozzles || (x => chooseNozzles(sim.state, x)))(c) : {};
    if (c.command === 'extrusion_cali_get') return report({ command: c.command, sequence_id: c.sequence_id, nozzle_diameter: c.nozzle_diameter, filaments: sim.cali || [] }); // like the real one: no result
    if (extra === null) return; // a printer that never answers
    const reply = { ...c, ...extra, ...(sim.refuse ? { result: 'failed', reason: sim.refuse } : { result: 'success' }) };
    broker.publish({ topic: `device/${serial}/report`, payload: JSON.stringify({ [type]: reply }), qos: 0 }, () => {});
    if (sim.refuse) return;
    if (c.command === 'project_file' && sim.autoStart) sim.push({ gcode_state: 'PREPARE', subtask_name: c.subtask_name, mc_percent: 0 });
    if (c.command === 'upgrade_confirm') sim.push({ upgrade_state: { status: 'DOWNLOADING', progress: '12', dis_state: 2 } });
    if (c.command === 'pause') sim.push({ gcode_state: 'PAUSE' });
    if (c.command === 'resume') sim.push({ gcode_state: 'RUNNING' });
    if (c.command === 'stop') sim.push({ gcode_state: 'FAILED' });
    const g = /^(M104|M140|M106)(?: P(\d))? S(\d+)\n$/.exec(c.command === 'gcode_line' ? c.param : '');
    if (g?.[1] === 'M104') sim.push({ nozzle_target_temper: +g[3] });
    if (g?.[1] === 'M140') sim.push({ bed_target_temper: +g[3] });
    if (g?.[1] === 'M106') sim.push({ [{ 1: 'cooling_fan_speed', 2: 'big_fan1_speed', 3: 'big_fan2_speed' }[g[2]]]: String(Math.round(g[3] / 17)) });
    if (c.command === 'set_nozzle_temp') sim.push({ device: { extruder: { info: [{ id: c.extruder_index, temp: c.target_temp ? c.target_temp * 65536 + 30 : 30 }] } } });
    if (c.command === 'skip_objects') sim.push({ s_obj: [...(sim.state.s_obj || []), ...c.obj_list] });
    if (c.command === 'ams_filament_drying') { // as a real unit does: the time shows up in the unit, or in its zone
      const u = sim.state.ams.ams.find(x => Number(x.id) === c.ams_id), left = c.mode ? c.duration * 60 : 0;
      sim.push({ ams: { ams: [u.zone_info ? { id: u.id, zone_info: u.zone_info.map(z => ({ ...z, dry_time: z.zone_slots.length === 2 ? left : 0 })) } : { id: u.id, dry_time: left }] } });
    }
    if (c.command === 'ledctrl') sim.push({ lights_report: [{ node: c.led_node, mode: c.led_mode }] });
    if (c.command === 'back_to_center') sim.push({ home_flag: sim.state.home_flag | 7 });
    if (c.command === 'clean_print_error') sim.push({ print_error: 0 });
    if (c.command === 'xcam_control_set') {
      const at = { spaghetti_detector: 7, pileup_detector: 10, clump_detector: 13, airprint_detector: 16 }[c.module_name], cfg = sim.state.xcam.cfg;
      sim.push({ xcam: cfg === undefined ? { [c.module_name]: c.control, ...(c.halt_print_sensitivity && { halt_print_sensitivity: c.halt_print_sensitivity }) }
        : { cfg: (cfg & ~(7 << at)) | (c.control ? 1 << at : 0) | ['low', 'medium', 'high'].indexOf(c.halt_print_sensitivity) << at + 1 } });
    }
    if (c.command === 'ipcam_timelapse') sim.push({ ipcam: { timelapse: c.control } });
    if (c.command === 'ipcam_record_set') sim.push({ ipcam: { ipcam_record: c.control } });
    const flag = { auto_recovery: 4, sound_enable: 17, auto_switch_filament: 10 }, named = c.command === 'print_option' && Object.keys(flag).find(k => k in c);
    if (named) sim.push({ home_flag: (sim.state.home_flag & ~(1 << flag[named])) | (c[named] ? 1 << flag[named] : 0) });
    if (c.command === 'ams_user_setting') sim.push({ ams: { insert_flag: c.tray_read_option, power_on_flag: c.startup_read_option }, home_flag: (sim.state.home_flag & ~128) | (c.calibrate_remain_flag ? 128 : 0) });
    if (c.command === 'ams_change_filament') sim.push({ ams: { tray_now: String(c.target) } });
    if (c.command === 'ams_filament_setting') sim.push({ ams: { ams: [{ id: String(c.ams_id), tray: [{ id: String(c.slot_id), tray_type: c.tray_type, tray_color: c.tray_color, tray_sub_brands: '', remain: -1, nozzle_temp_min: String(c.nozzle_temp_min), nozzle_temp_max: String(c.nozzle_temp_max) }] }] } });
    if (c.command === 'print_speed') sim.push({ spd_lvl: Number(c.param) });
  });

  fs.mkdirSync(uploads, { recursive: true });
  if (!ftpPort) { const probe = http.createServer(); ftpPort = await listen(probe); await new Promise(r => probe.close(r)); }
  const quiet = { info() {}, debug() {}, trace() {}, warn() {}, error() {}, child() { return quiet; } };
  const ftp = new FtpSrv({ url: `ftps://127.0.0.1:${ftpPort}`, pasv_url: '127.0.0.1', tls: { key, cert }, log: quiet });
  ftp.on('login', ({ username, password }, ok, no) => (username === 'bblp' && password === secret ? ok({ root: uploads }) : no(new Error('bad login'))));
  await ftp.listen();
  sim.ftpPort = ftpPort;
  if (clip) { sim.cam = await cameraSim({ key, cert, secret, clip }); sim.rtspPort = sim.cam.port; }
  if (pictures) { sim.cam = await jpegSim({ key, cert, secret, pictures }); sim.camPort = sim.cam.port; }
  sim.close = () => { sim.cam?.close(); ftp.close(); broker.close(); server.close(); };
  return sim;
}

/** A Snapmaker U1. */
export async function u1Sim({ port = 0, ignoreMap = false, pictures = [] } = {}) {
  const sim = { scripts: [], uploads: {}, calls: [], wakes: [] };
  const s = sim.objects = {
    webhooks: { state: 'ready', state_message: '' }, machine_state_manager: { main_state: 0, action_code: 0 },
    print_stats: { state: 'standby', filename: '', print_duration: 0, info: {}, message: '' },
    virtual_sdcard: { progress: 0 }, display_status: { progress: 0 },
    heater_bed: { temperature: 22, target: 0 }, 'led cavity_led': { color_data: [[0, 0, 0, 1]] }, gcode_move: { speed_factor: 1, extrude_factor: 1, homing_origin: [0, 0, 0, 0] }, exclude_object: { objects: [], excluded_objects: [] },
    toolhead: { homed_axes: '', extruder: 'extruder' }, fan: { speed: 0 }, 'fan_generic cavity_fan': { speed: 0 },
    'filament_feed left': { extruder0: {}, extruder1: {} }, 'filament_feed right': { extruder2: {}, extruder3: {} },
    bed_mesh: { profile_name: 'default', mesh_min: [10, 10], mesh_max: [260, 260], probed_matrix: [...Array(5)].map((_, y) => [...Array(5)].map((_, x) => +(Math.sin(x / 1.7) * 0.06 - y * 0.022 + 0.03).toFixed(4))) },
    configfile: { settings: { 'gcode_macro load_light': { gcode: '{% set s = params.S|default(1)|int %}\nSET_LED LED=cavity_led WHITE={s}', description: 'Turns the light on or off' }, 'gcode_macro clean_nozzle': { gcode: 'G28', description: '' } } },
    'gcode_macro LOAD_LIGHT': {}, 'gcode_macro CLEAN_NOZZLE': {}, 'gcode_macro _HIDDEN': {},
    extruder: { temperature: 24, target: 0 }, extruder1: { temperature: 24, target: 0 }, extruder2: { temperature: 25, target: 0 }, extruder3: { temperature: 24, target: 0 },
    print_task_config: {
      filament_type: ['PLA', 'PLA', 'PETG', 'NONE'], filament_vendor: ['Snapmaker', 'Generic', 'Generic', 'NONE'], filament_color_rgba: ['F57C00FF', '263238FF', '00897BFF', 'FFFFFFFF'],
      filament_official: [true, false, false, false], auto_bed_leveling: true, flow_calibrate: false, time_lapse_camera: false, end_led_turn_off: false, auto_replenish_filament: true, filament_entangle_detect: true,
      filament_exist: [true, true, true, false], extruder_map_table: [...Array(32)].map((_, i) => (i < 4 ? 3 - i : 0)),
    },
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), body = [];
    for await (const c of req) body.push(c);
    const buf = Buffer.concat(body), done = result => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ result })); };
    sim.calls.push(`${req.method} ${url.pathname}`);
    if (url.pathname.startsWith('/server/files/gcodes/')) {
      const n = decodeURIComponent(url.pathname.slice(21));
      if (sim.uploads[n]) { if (req.method !== 'DELETE') return res.end(sim.uploads[n]); delete sim.uploads[n]; return done({}); }
    }
    switch (url.pathname) {
      case '/printer/objects/list': return done({ objects: [...Object.keys(s), 'gcode', 'mcu'] });
      case '/printer/objects/query': return done({ status: Object.fromEntries(Object.keys(JSON.parse(buf).objects).map(k => [k, s[k]])) });
      case '/printer/gcode/help': return done({ LOAD_LIGHT: 'Turns the light on or off', CLEAN_NOZZLE: 'G-Code macro' });
      case '/server/gcode_store': return done({ gcode_store: [{ message: '// Klipper is ready', time: Date.now() / 1000 - 60, type: 'response' }, ...sim.scripts.slice(-20).map(m => ({ message: m, time: Date.now() / 1000, type: 'command' }))] });
      case '/printer/info': return done({ software_version: 'v0.12.0-demo', hostname: 'snapmaker-u1', state: 'ready' });
      case '/machine/proc_stats': return done({ cpu_temp: 48.2, system_uptime: 190000 });
      case '/server/files/list': return done(Object.entries(sim.uploads).map(([p, b]) => ({ path: p, size: b.length, modified: Date.now() / 1000 - 3600, permissions: 'rw' })));
      case '/printer/emergency_stop': Object.assign(s.webhooks, { state: 'shutdown', state_message: 'Shutdown due to the emergency stop.' }); return done('ok');
      case '/server/files/directory': return done({ disk_usage: { total: 8e9, used: 2e9, free: 6e9 } });
      case '/access/oneshot_token': return done('once');
      case '/server/files/metadata': return done({ estimated_time: 3600, filament_weight_total: 40, filament_type: 'PLA;PLA' });
      case '/server/files/camera/monitor.jpg': // like the real one: an old picture until it is woken
        if (!pictures.length) break;
        return res.end(pictures[sim.wokenAt ? Math.floor((Date.now() - sim.wokenAt) / 200) % pictures.length : 0]);
      case '/server/files/upload': {
        const form = await new Response(buf, { headers: { 'content-type': req.headers['content-type'] } }).formData();
        sim.uploads[form.get('file').name] = Buffer.from(await form.get('file').arrayBuffer());
        return done({});
      }
      case '/printer/gcode/script': {
        const script = url.searchParams.get('script');
        sim.scripts.push(script);
        for (const m of script.matchAll(/CONFIG_EXTRUDER=(\d+) MAP_EXTRUDER=(\d+)/g)) if (!ignoreMap) s.print_task_config.extruder_map_table[+m[1]] = +m[2];
        for (const m of script.matchAll(/SET_HEATER_TEMPERATURE HEATER=(\w+) TARGET=(\d+)/g)) s[m[1]].target = +m[2];
        for (const m of script.matchAll(/EXCLUDE_OBJECT NAME=(\S+)/g)) s.exclude_object.excluded_objects.push(m[1]);
        for (const m of script.matchAll(/WHITE=(\d)/g)) s['led cavity_led'].color_data = [[0, 0, 0, +m[1]]];
        for (const m of script.matchAll(/Z_ADJUST=(-?[\d.]+) MOVE=1/g)) s.gcode_move.homing_origin[2] += +m[1];
        for (const m of script.matchAll(/M221 S(\d+)/g)) s.gcode_move.extrude_factor = m[1] / 100;
        for (const m of script.matchAll(/M220 S(\d+)/g)) s.gcode_move.speed_factor = m[1] / 100;
        if (script === 'G28') s.toolhead.homed_axes = 'xyz';
        if (/^T\d$/.test(script)) s.toolhead.extruder = script === 'T0' ? 'extruder' : 'extruder' + script[1];
        for (const m of script.matchAll(/^M106 S(\d+)/gm)) s.fan.speed = m[1] / 255;
        for (const m of script.matchAll(/SET_FAN_SPEED FAN=(\w+) SPEED=([\d.]+)/g)) s['fan_generic ' + m[1]].speed = +m[2];
        for (const [word, key] of [['BED_LEVEL', 'auto_bed_leveling'], ['FLOW_CALIBRATE', 'flow_calibrate'], ['TIME_LAPSE_CAMERA', 'time_lapse_camera'], ['END_LED_TURN_OFF', 'end_led_turn_off'], ['AUTO_REPLENISH_FILAMENT', 'auto_replenish_filament'], ['FILAMENT_ENTANGLE_DETECT', 'filament_entangle_detect']]) {
          const m = new RegExp(`SET_PRINT_PREFERENCES ${word}=(\\d)`).exec(script); if (m) s.print_task_config[key] = m[1] === '1';
        }
        const f = /SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER=(\d) VENDOR=(\w+) FILAMENT_TYPE=(\S+) .*RGBA=(\w+)/.exec(script), c = s.print_task_config;
        if (f) { c.filament_vendor[f[1]] = f[2]; c.filament_type[f[1]] = f[3]; c.filament_color_rgba[f[1]] = f[4]; c.filament_exist[f[1]] = true; }
        return done('ok');
      }
      case '/printer/firmware_restart': s.webhooks.state = 'ready'; return done('ok');
      case '/printer/print/start': Object.assign(s.print_stats, { state: 'printing', filename: url.searchParams.get('filename') }); return done('ok');
      case '/printer/print/pause': s.print_stats.state = 'paused'; return done('ok');
      case '/printer/print/resume': s.print_stats.state = 'printing'; return done('ok');
      case '/printer/print/cancel': s.print_stats.state = 'cancelled'; return done('ok');
    }
    res.statusCode = 404; res.end('{}');
  });
  new WebSocketServer({ server, path: '/websocket' }).on('connection', (ws, req) => ws.on('message', d => {
    const m = JSON.parse(d); sim.wakes.push(m); sim.token = new URL(req.url, 'http://x').searchParams.get('token');
    if (m.method === 'camera.start_monitor' && m.params.domain === 'lan') sim.wokenAt ??= Date.now();
  }));
  sim.port = await listen(server, port);
  sim.close = () => { server.closeAllConnections(); server.close(); };
  return sim;
}

/** Real-looking paths: a twisted vase with two walls, infill and, if asked, a second filament. Arcs included. */
export function paths({ layers = 60, cx = 128, cy = 128, r = 32, tools = [0], turns = 0.6 } = {}) {
  const out = ['M83', 'G90', 'G1 X5 Y5 Z0.3 F9000', 'G1 X90 Y5 E8 ; getting ready'], f = v => v.toFixed(3);
  for (let l = 0; l < layers; l++) {
    const z = 0.2 * (l + 1), t = l / layers, size = r * (0.75 + 0.3 * Math.sin(t * 5)), at = (a, k) => { const q = size * k * (1 + 0.12 * Math.sin(a * 6 + t * turns * 6.28)); return [cx + q * Math.cos(a), cy + q * Math.sin(a)]; };
    out.push('; CHANGE_LAYER', `; Z_HEIGHT: ${f(z)}`, `G1 Z${f(z)} F600`);
    if (tools.length > 1) out.push(`T${tools[Math.floor(l / 6) % tools.length]}`);
    for (const [name, k] of [['Inner wall', 0.97], ['Outer wall', 1]]) {
      out.push(`; FEATURE: ${name}`, `G1 X${f(at(0, k)[0])} Y${f(at(0, k)[1])} F12000`);
      for (let i = 1; i <= 120; i++) { const [x, y] = at(i / 120 * 6.2832, k); out.push(`G1 X${f(x)} Y${f(y)} E.04`); }
    }
    out.push(l < 3 || l > layers - 4 ? '; FEATURE: Bottom surface' : '; FEATURE: Sparse infill');
    const gap = l < 3 || l > layers - 4 ? 1.2 : 7, half = size * 0.8;
    for (let d = -half + 1, s = 1; d < half; d += gap, s = -s) { const w = Math.sqrt(half * half - d * d) * s, p = l % 2 ? [[cx + d, cy - w], [cx + d, cy + w]] : [[cx - w, cy + d], [cx + w, cy + d]]; out.push(`G1 X${f(p[0][0])} Y${f(p[0][1])} F12000`, `G1 X${f(p[1][0])} Y${f(p[1][1])} E.5`); }
    out.push('; FEATURE: Prime tower', `G1 X${f(cx + 60)} Y${f(cy)} F12000`, `G3 X${f(cx + 60)} Y${f(cy)} I6 J0 E1`);
  }
  return out.join('\n') + '\n';
}

// ---- sample files, laid out the way the slicers write them
/** A square PNG. at(x, y) gives [r, g, b], or null where it is see-through. */
export function drawPng(n, at) {
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const c = at(x, y); if (c) raw.set([...c, 255], y * (n * 4 + 1) + 1 + x * 4); }
  const chunk = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), k = Buffer.alloc(4); l.writeUInt32BE(d.length); k.writeUInt32BE(zlib.crc32(c)); return Buffer.concat([l, c, k]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(n); head.writeUInt32BE(n, 4); head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export function make3mf(path, { model = 'Bambu Lab X1 Carbon', sliced = true, plates, thumb = PNG, gcode, shape } = {}) { // an unsliced one only has a picture
  plates ??= [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', g: 20 }, { id: 3, type: 'PETG', color: '#E4572E', g: 10 }] }];
  const zip = new yazl.ZipFile(), add = (n, v) => zip.addBuffer(Buffer.from(v), n);
  add('3D/3dmodel.model', shape?.model || '<model/>'); if (shape) {
    add('Metadata/model_settings.config', shape.settings);
    add('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
    add('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  }
  add('Metadata/project_settings.config', JSON.stringify({ printer_model: model, filament_colour: ['#1F6FEB', '#FFFFFF', '#E4572E', '#000000'] }));
  if (sliced) {
    add('Metadata/slice_info.config', `<?xml version="1.0"?>\n<config>${plates.map((p, i) => `<plate>
      <metadata key="index" value="${i + 1}"/><metadata key="nozzle_diameters" value="${p.nozzle || '0.4'}"/><metadata key="prediction" value="${p.seconds || 5400}"/>
      <metadata key="weight" value="${p.filaments.reduce((a, f) => a + f.g, 0)}"/>
      ${p.dynamic ? '<metadata key="enable_filament_dynamic_map" value="true"/>' : ''}${(p.nozzles || []).map(([id, side, size = '0.4', flow = 'Standard']) => `<nozzle id="${id}" extruder_id="${side === 'left' ? 1 : 2}" nozzle_diameter="${size}" volume_type="${flow}"/>`).join('')}
      ${(p.objects || []).map(([id, name]) => `<object identify_id="${id}" name="${name}" skipped="false"/>`).join('')}
      ${p.filaments.map(f => `<filament id="${f.id}" tray_info_idx="GFA00" type="${f.type}" color="${f.color}" used_m="1" used_g="${f.g}"${f.groups ? ` group_id="${f.groups}"` : ''}/>`).join('')}</plate>`).join('')}</config>`);
    plates.forEach((_, i) => { add(`Metadata/plate_${i + 1}.gcode`, gcode || 'G28\n'.repeat(50000)); add(`Metadata/plate_${i + 1}.png`, thumb); for (const k of ['top', 'pick']) if (_[k]) add(`Metadata/${k}_${i + 1}.png`, _[k]); });
  }
  else if (thumb) add('Metadata/plate_1.png', thumb);
  zip.end();
  return new Promise((ok, no) => zip.outputStream.pipe(fs.createWriteStream(path)).on('close', ok).on('error', no));
}

export function makeGcode(path, { model = 'Snapmaker U1', thumb = PNG, gcode } = {}) {
  const b64 = thumb.toString('base64').replace(/.{1,78}/g, '; $&\n');
  fs.writeFileSync(path, `; HEADER_BLOCK_START\n; HEADER_BLOCK_END\n; THUMBNAIL_BLOCK_START\n; thumbnail begin 300x300 ${b64.length}\n${b64}; thumbnail end\n; THUMBNAIL_BLOCK_END\nG28\nT0\n${gcode || 'G1 X1 Y1 E0.1\n'.repeat(200000)}
; filament used [g] = 12.50, 0.00, 4.50\n; total filament used [g] = 17.00\n; estimated printing time (normal mode) = 1h 12m 30s\n
; CONFIG_BLOCK_START\n; filament_colour = #F57C00;#FFFFFF;#263238\n; filament_type = PLA;PLA;PLA\n; nozzle_diameter = 0.4,0.4,0.4,0.4\n; printer_model = ${model}\n; CONFIG_BLOCK_END\n`);
}
