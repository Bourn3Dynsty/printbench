import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { NotStarted, buildMapping, checkPlan, checkAnswer, nozzleRequest, hotends, sidesOf } from '../lib/drivers/bambu-start.js';
import { Firmware, newest, compare } from '../lib/firmware.js';
import { MakerWorld, words } from '../lib/makerworld.js';
import { startPlan } from '../lib/files.js';
import { readSlots, readStatus, merge, unpackTemp } from '../lib/drivers/bambu.js';
import { MoonrakerDriver } from '../lib/drivers/moonraker.js';
import { Access, Tailscale, Autostart } from '../lib/access.js';
import { Push, Watcher, isQuiet } from '../lib/alerts.js';
import { readDryers, dryKind } from '../lib/drivers/bambu-dry.js';
import { Hooks } from '../lib/hooks.js';
import { videoClip, jpegs } from './camsim.js';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import { BambuDriver } from '../lib/drivers/bambu.js';
import { findPrinters, homeAddresses, readAnnouncement } from '../lib/discover.js';
import { EventEmitter } from 'node:events';
import yazl from 'yazl';
import { pipeline } from 'node:stream/promises';
import { cleanReport } from '../lib/report.js';
import { Launcher } from '../lib/launch.js';
import { Meanings } from '../lib/meanings.js';
import { openWithRescue, backUp } from '../lib/backup.js';
import { DatabaseSync } from 'node:sqlite';
import { build } from '../tools/filaments.js';
import { matchSlot, byColor } from '../public/match.js';
import { bambuDoing, u1Doing } from '../lib/stages.js';
import { tally } from '../public/tally.js';
import { plan, CHANGE_MS } from '../public/plan.js';
import { costs, priced, quote } from '../public/cost.js';
import { readLayers } from '../lib/layers.js';
import { readForm } from '../lib/slicers.js';
import { parseFile } from '../lib/files.js';
import { Readable } from 'node:stream';
import { bambuSim, u1Sim, make3mf, makeGcode, paths, FRAMES } from './sims.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-'));
const until = async (fn, what) => {
  for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); }
  assert.fail(`timed out waiting for ${what}`);
};
let webBase, x1, u1, m, app, server, base, remote, X1, U1, x1File, u1File;
const alerts = [], sent = [], posts = [], shared = { on: false };

const api = async (method, url, body, headers = { 'X-Print-Bench': '1' }) => {
  const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const upload = (file, name) => api('POST', `/api/files?name=${encodeURIComponent(name)}`, fs.readFileSync(file));
const jobs = pid => m.snapshot().jobs.filter(j => j.printer_id === pid);
const online = id => until(() => m.drivers.get(id).status.online, 'printer online');

before(async () => {
  x1 = await bambuSim({ serial: 'X1TEST', secret: '12345678', frame: FRAMES.x1c, uploads: path.join(dir, 'sd'), clip: await videoClip(), product: 'Bambu Lab X1 Carbon' });
  u1 = await u1Sim({ pictures: await jpegs() });
  m = new Manager({ dataDir: path.join(dir, 'data'), driverOptions: { bambu: { mqttPort: x1.mqttPort, ftpPort: x1.ftpPort, rtspPort: x1.rtspPort, ackMs: 1500 }, moonraker: { port: u1.port, pollMs: 50 } }, alertOptions: { lostMs: 200 }, preheatMs: 400 });
  m.on('alert', (...a) => alerts.push(a));
  const tailscale = new Tailscale(8486, async args => {
    if (args[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'pc.tail1.ts.net.' } });
    if (args[1] === 'status') return shared.on ? JSON.stringify({ Web: { 'pc.tail1.ts.net:443': { Handlers: { '/': { Proxy: shared.on } } } } }) : '{}';
    shared.last = args; shared.on = args[1] === '--bg' ? 'http://127.0.0.1:8486' : false; return '';
  });
  app = createApp(m, { post: async (url, body) => { posts.push([url, JSON.parse(body)]); return { ok: !url.includes('broken'), status: 404 }; }, tailscale, autostart: new Autostart('C:/100% mine/app', dir), deliver: async (sub, text) => { if (sub.gone) throw Object.assign(new Error('gone'), { statusCode: 410 }); sent.push([sub.endpoint, JSON.parse(text)]); } });
  server = app.local;
  await new Promise(r => app.web.listen(0, '127.0.0.1', r));
  webBase = `http://127.0.0.1:${app.web.address().port}`;
  await new Promise(r => app.remote.listen(0, '127.0.0.1', r));
  remote = `http://127.0.0.1:${app.remote.address().port}`;
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await api('POST', '/api/printers', { model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1test', secret: '12345678' })).status, 200);
  assert.equal((await api('POST', '/api/printers', { model: 'u1', name: 'U1', host: '127.0.0.1' })).status, 200);
  [X1, U1] = m.snapshot().printers.map(p => p.id);
  await Promise.all([online(X1), online(U1)]);
});
after(() => { for (const s of [app.local, app.remote, app.web]) { s.closeAllConnections(); s.close(); } m.close(); x1.close(); u1.close(); fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(), 500).unref(); });

test('reads sliced files and turns away unsliced ones', async () => {
  const a = path.join(dir, 'a.3mf'), g = path.join(dir, 'a.gcode'), raw = path.join(dir, 'raw.3mf');
  await make3mf(a); makeGcode(g); await make3mf(raw, { sliced: false });
  x1File = (await upload(a, 'Benchy ü test.gcode.3mf')).body.id;
  u1File = (await upload(g, 'dragon.gcode')).body.id;
  const x = m.file(x1File).meta, u = m.file(u1File).meta;
  assert.equal(x.printerModel, 'Bambu Lab X1 Carbon');
  assert.equal(x.filamentCount, 4);
  assert.deepEqual(x.plates[0].filaments.map(f => [f.id, f.type, f.grams]), [[1, 'PLA', 20], [3, 'PETG', 10]]);
  assert.equal(u.printerModel, 'Snapmaker U1');
  assert.equal(u.plates[0].seconds, 4350);
  assert.deepEqual(u.plates[0].filaments.map(f => f.id), [1, 3]);
  assert.ok(fs.existsSync(m.thumbPath(u1File, 1)));
  const model = (await upload(raw, 'raw.3mf')).body; // not sliced, so it is kept as a model
  assert.equal(model.shape, true); assert.equal(m.snapshot().files.length, 2);
  assert.equal((await api('DELETE', `/api/shapes/${model.id}`)).status, 200);
  assert.equal((await upload(g, 'broken.3mf')).status, 400);
  assert.equal(fs.readdirSync(path.join(dir, 'data', 'files')).filter(f => f.startsWith('upload-')).length, 0);
});

test('refuses a file sliced for another printer', async () => {
  const h = path.join(dir, 'h.3mf');
  await make3mf(h, { model: 'Bambu Lab H2C' });
  const id = (await upload(h, 'h.gcode.3mf')).body.id;
  assert.match((await api('POST', '/api/jobs', { fileId: id, printerId: X1, plate: 1 })).body.error, /sliced for Bambu Lab H2C/);
  assert.match((await api('POST', '/api/jobs', { fileId: x1File, printerId: U1, plate: 1 })).body.error, /needs a \.gcode/);
});

test('X1C: checks, sends, starts, follows and records a print', async () => {
  for (const [name, slot] of [['Blue', 0], ['Orange', 2]]) {
    assert.equal((await api('POST', '/api/spools', { name, material: 'PLA', color: '#1F6FEB', total: 1000, remaining: 500, printerId: X1, slot })).status, 200);
  }
  await api('POST', '/api/jobs', { fileId: x1File, printerId: X1, plate: 1 });
  const [j] = jobs(X1), start = b => api('POST', `/api/jobs/${j.id}/start`, b);
  assert.equal((await start({ mapping: { 1: 0, 3: 2 } })).body.confirm, 'bed');
  assert.match((await start({ mapping: { 1: 0 }, confirm: ['bed'] })).body.error, /Choose where/);
  assert.match((await start({ mapping: { 1: 0, 3: 3 }, confirm: ['bed'] })).body.error, /empty/);
  assert.equal((await start({ mapping: { 1: 0, 3: 1 }, confirm: ['bed'] })).body.confirm, 'material');
  assert.equal(x1.commands.length, 0);

  // Reserved for someone else: asked first, and it ends by itself.
  assert.match((await api('POST', `/api/printers/${X1}/hold`, { who: 'Sam', until: Date.now() - 1 })).body.error, /two weeks/);
  assert.match((await api('POST', `/api/printers/${X1}/hold`, { who: '', until: Date.now() + 36e5 })).body.error, /who/);
  assert.equal((await api('POST', `/api/printers/${X1}/hold`, { who: 'Sam', until: Date.now() + 36e5, note: 'School project' })).status, 200);
  assert.deepEqual([m.snapshot().printers.find(p => p.id === X1).held.by, m.snapshot().printers.find(p => p.id === X1).held.note], ['Sam', 'School project']);
  assert.equal((await start({ mapping: { 1: 0, 3: 2 }, confirm: ['bed'] })).body.confirm, 'held');
  assert.equal(x1.commands.length, 0);
  assert.equal((await api('POST', `/api/printers/${X1}/hold`, { until: 0 })).status, 200);
  assert.equal(m.snapshot().printers.find(p => p.id === X1).held, null);
  assert.equal((await start({ mapping: { 1: 0, 3: 2 }, confirm: ['bed'] })).status, 200);
  await until(() => jobs(X1)[0]?.status === 'printing', 'print to start');
  const c = x1.commands.find(x => x.command === 'project_file');
  assert.deepEqual(c.ams_mapping, [0, -1, 2, -1]);
  assert.deepEqual(c.ams_mapping2, [{ ams_id: 0, slot_id: 0 }, { ams_id: 255, slot_id: 255 }, { ams_id: 0, slot_id: 2 }, { ams_id: 255, slot_id: 255 }]);
  assert.equal(c.use_ams, true);
  assert.equal(c.param, 'Metadata/plate_1.gcode');
  assert.match(c.file, /^[\x21-\x7e]+\.gcode\.3mf$/);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'sd', c.file)), fs.readFileSync(path.join(dir, 'a.3mf')));

  x1.push({ gcode_state: 'RUNNING', mc_percent: 50 });
  await until(() => jobs(X1)[0]?.progress === 50, 'progress');
  assert.equal((await api('POST', `/api/printers/${X1}/control`, { action: 'pause' })).status, 200);
  await until(() => m.drivers.get(X1).status.state === 'paused', 'pause');
  await api('POST', `/api/printers/${X1}/control`, { action: 'resume' });
  await until(() => m.drivers.get(X1).status.state === 'printing', 'resume');
  x1.push({ gcode_state: 'FINISH', mc_percent: 100 });
  await until(() => m.snapshot().history[0]?.status === 'done', 'finish');
  const left = Object.fromEntries(m.snapshot().spools.map(s => [s.name, s.remaining]));
  assert.deepEqual(left, { Blue: 480, Orange: 490 });
});

test('X1C: a refused start goes back to the queue with the reason', async () => {
  x1.refuse = 'mqtt message verify failed';
  await api('POST', '/api/jobs', { fileId: x1File, printerId: X1, plate: 1 });
  const [j] = jobs(X1);
  await api('POST', `/api/jobs/${j.id}/start`, { mapping: { 1: 0, 3: 2 }, confirm: ['bed'] });
  await until(() => /verify failed/.test(m.job(j.id).note), 'refusal');
  assert.equal(m.job(j.id).status, 'queued');
  x1.refuse = null;
  await api('DELETE', `/api/jobs/${j.id}`);
});

test('a stopped print is recorded as cancelled and only uses part of the spool', async () => {
  x1.push({ gcode_state: 'RUNNING', subtask_name: 'From the slicer', mc_percent: 10 });
  await until(() => jobs(X1)[0]?.name === 'From the slicer', 'outside print');
  await api('POST', `/api/printers/${X1}/control`, { action: 'stop' });
  await until(() => m.snapshot().history[0]?.name === 'From the slicer', 'stop');
  assert.equal(m.snapshot().history[0].status, 'cancelled');
});

test('U1: assigns print heads, checks them, then starts', async () => {
  await api('POST', '/api/jobs', { fileId: u1File, printerId: U1, plate: 1 });
  const [j] = jobs(U1);
  await api('POST', `/api/jobs/${j.id}/start`, { mapping: { 1: 1, 3: 0 }, confirm: ['bed'] });
  await until(() => jobs(U1)[0]?.status === 'printing', 'U1 print');
  assert.equal(u1.scripts[0], 'SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=0 MAP_EXTRUDER=1\nSET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=2 MAP_EXTRUDER=0\nSET_PRINT_USED_EXTRUDERS EXTRUDERS=1,0');
  assert.ok(Object.values(u1.uploads)[0].equals(fs.readFileSync(path.join(dir, 'a.gcode'))));
  assert.ok(u1.calls.indexOf('POST /printer/gcode/script') < u1.calls.indexOf('POST /printer/print/start'));
  await api('POST', `/api/printers/${U1}/control`, { action: 'stop' });
  await until(() => m.snapshot().history[0]?.name === 'dragon', 'U1 stop');
  assert.equal(m.snapshot().history[0].status, 'cancelled');
});

test('U1: never starts if the head assignment did not take', async () => {
  const bad = await u1Sim({ ignoreMap: true }), d = new MoonrakerDriver({ host: '127.0.0.1' }, { port: bad.port, pollMs: 50 });
  d.connect();
  await until(() => d.status.online, 'online');
  await assert.rejects(d.start({ remoteName: 'x.gcode', mapping: { 1: 0 } }), /not started/);
  assert.ok(!bad.calls.includes('POST /printer/print/start'));
  d.close(); bad.close();
});

test('H2C: can still only send the file, without a start command, and then follows the print', async () => {
  const h2 = await bambuSim({ serial: 'H2TEST', secret: 'abcd', frame: { ...FRAMES.h2c, gcode_state: 'IDLE', subtask_name: '' }, uploads: path.join(dir, 'h2') });
  const mm = new Manager({ dataDir: path.join(dir, 'data2'), driverOptions: { bambu: { mqttPort: h2.mqttPort, ftpPort: h2.ftpPort } } });
  const pid = mm.savePrinter({ model: 'h2c', name: 'H2C', host: '127.0.0.1', serial: 'H2TEST', secret: 'abcd' });
  await until(() => mm.drivers.get(pid).status.online, 'H2C online');
  fs.copyFileSync(path.join(dir, 'h.3mf'), path.join(dir, 'tmp'));
  const fid = await mm.addFile(path.join(dir, 'tmp'), 'h.gcode.3mf');
  mm.enqueue({ fileId: fid, printerId: pid, plate: 1 });
  await mm.startJob(mm.snapshot().jobs[0].id, { sendOnly: true });
  const j = mm.snapshot().jobs[0];
  assert.equal(j.status, 'sent');
  assert.equal(h2.commands.length, 0);
  assert.ok(fs.existsSync(path.join(dir, 'h2', j.remote_name)));
  h2.push({ gcode_state: 'RUNNING', subtask_name: j.remote_name.replace('.gcode.3mf', '') });
  await until(() => mm.snapshot().jobs[0].status === 'printing', 'H2C print');
  mm.close(); h2.close();
});

test('wrong access code is explained', async () => {
  const id = m.savePrinter({ model: 'x1c', name: 'Bad', host: '127.0.0.1', serial: 'X1TEST', secret: 'nope' });
  await until(() => /access code/.test(m.drivers.get(id).status.message), 'message');
  m.deletePrinter(id);
});

test('access codes stay on the server and outside sites are blocked', async () => {
  assert.ok(!JSON.stringify(m.snapshot()).includes('12345678'));
  assert.equal((await api('DELETE', `/api/printers/${X1}`, undefined, {})).status, 403);
});

test('reads model-specific reports', () => {
  assert.deepEqual(unpackTemp(220 * 65536 + 219), { temp: 219, target: 220 });
  const h2 = readStatus(FRAMES.h2c, 'h2c');
  assert.deepEqual(h2.nozzles, [{ label: 'Left', temp: 31, target: 0 }, { label: 'Right', temp: 219, target: 220 }]);
  assert.equal(h2.slots.find(s => s.loaded).label, 'B1');
  assert.equal(h2.controlLocked, false);
  assert.equal(readStatus({ ...FRAMES.x1c, fun: '3EC1AFFF9CFF' }, 'x1c').controlLocked, true);
  assert.deepEqual(readSlots(FRAMES.h3c, 'h3c').map(s => s.id), [28, 29, 30, 31, 32, 33, 34, 35, 36]);
  // Shapes taken from a real H2C in the middle of a print: the tray number alone says slot 3, but it is the second AMS.
  const spool = (id, type, more) => ({ id: String(id), tray_type: type, tray_color: 'F98C36FF', remain: -1, tag_uid: '0000000000000000', ...more });
  const real = readStatus({ gcode_state: 'RUNNING', mapping: [256, 1, 258, 65535], nozzle_diameter: '0.4', vir_slot: [spool(254, 'PLA', { remain: 0 }), { id: '255', tray_type: '' }],
    ams: { tray_now: '2', ams: [{ id: '0', humidity_raw: '24', tray: [{ id: '0' }, spool(1, 'PLA', { remain: 0, tag_uid: 'A1' }), { id: '2' }, { id: '3' }] }, { id: '1', humidity_raw: '39', tray: [0, 1, 2, 3].map(i => spool(i, 'PLA')) }] },
    device: { extruder: { state: 2, info: [{ id: 0, snow: 258, temp: 14418140 }, { id: 1, snow: 65279, temp: 1638439 }] }, nozzle: { info: [{ id: 21, diameter: 0.4, color_m: '161616FF', type: 'HS01' }, { id: 0, diameter: 0.4, color_m: 'F98C36FF', type: 'HS01' }, { id: 1, diameter: 0.4, color_m: '00000000', type: 'HH01' }] } } }, 'h2c');
  assert.deepEqual(real.slots.filter(s => s.loaded).map(s => s.label), ['B3']);
  assert.deepEqual(real.slots.filter(s => s.used).map(s => s.label), ['A2', 'B1', 'B3']);
  assert.deepEqual(real.slots.filter(s => /^Ext/.test(s.label)).map(s => [s.label, s.remain]), [['External left', null], ['External right', null]]);
  assert.equal(real.slots.find(s => s.label === 'A2').remain, 0);
  assert.deepEqual(real.hotends.map(n => [n.label, n.size, n.color, n.flow]), [['Right', 0.4, '#F98C36', ''], ['Left', 0.4, null, 'high'], ['Rack 6', 0.4, '#161616', '']]);
  assert.equal(real.nozzleDiameter, 0.4);
  // And from a real H3C at rest: nine holders counting down, and humidity per dry box.
  const rest = p => readStatus({ gcode_state: 'FINISH', vir_slot: [247, 248, 249, 250, 251, 252, 253, 254, 255].map(id => spool(id, id === 248 ? 'TPU' : '')), mapping: [8196, 63488],
    ams: { tray_now: '255', ams: [{ id: '32', tray: [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => spool(i, 'PLA')), zone_info: [{ humidity_raw: '34', dry_time: 0 }, { humidity_raw: '36', dry_time: 90 }] }] },
    device: { extruder: { state: 1, info: [{ id: 0, snow: 8196, temp: 27 }] }, nozzle: { info: [{ id: 16, diameter: 0.4, temp: 28 }, { id: 17, diameter: 0.6, temp: 27 }] } }, ...p }, 'h3c');
  assert.deepEqual([rest().humidity, rest().drying, rest().nozzleDiameter], [[34, 36], [90], null]);
  assert.equal(rest().slots.find(s => s.id === 248).label, 'External 8');
  assert.deepEqual(rest().slots.filter(s => s.loaded || s.used), []);
  assert.deepEqual(rest({ gcode_state: 'RUNNING' }).slots.filter(s => s.loaded || s.used).map(s => [s.label, s.loaded]), [['AMS 5', true], ['External 8', false]]);
  const hidden = cleanReport({ module: [{ name: 'ota', sn: '31B000000000001', product_name: 'Bambu Lab H2C', sw_ver: '01.03.00.00' }], print: { subtask_name: 'Secret gift', tray: [{ tag_uid: '00A1', tray_type: 'PLA' }], note: 'at 192.168.1.20', net: { info: [{ ip: 334758090 }] }, rtsp_url: 'rtsps://192.168.1.20/live' } }, ['31B000000000001']);
  assert.deepEqual(hidden, { module: [{ name: 'ota', sn: '(left out)', product_name: 'Bambu Lab H2C', sw_ver: '01.03.00.00' }], print: { subtask_name: '(left out)', tray: [{ tag_uid: '(left out)', tray_type: 'PLA' }], note: 'at (address)', net: { info: [{ ip: 0 }] }, rtsp_url: '(left out)' } });
  assert.deepEqual(buildMapping({ 1: 254 }, 1), { flat: [-1], detail: [{ ams_id: 255, slot_id: 0 }], useAms: false });
  const after = merge(FRAMES.x1c, { ams: { ams: [{ id: '0', tray: [{ id: '0' }] }] } });
  assert.deepEqual(readSlots(after, 'x1c').slice(0, 2).map(s => s.type), ['', 'PLA']);
});

const far = async (method, url, body, cookie) => {
  const r = await fetch(remote + url, { method, headers: { 'X-Print-Bench': '1', 'User-Agent': 'Mozilla/5.0 (iPhone) Safari/604', ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) });
  return { status: r.status, cookie: r.headers.get('set-cookie'), body: await r.json().catch(() => null) };
};
const size = b => { for (let i = 2; i < b.length;) { if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } };
async function watch(id, n) {
  let after = 0; const got = [];
  for (let i = 0; i < n; i++) {
    const r = await fetch(`${base}/api/printers/${id}/camera?after=${after}`);
    if (r.status === 204) { i--; continue; }
    assert.equal(r.status, 200, r.status === 200 ? '' : JSON.stringify(await r.json()));
    const next = Number(r.headers.get('x-frame')); assert.ok(next > after); after = next;
    got.push(Buffer.from(await r.arrayBuffer()));
  }
  return got;
}

test('Bambu camera: shows moving pictures and shares one connection', async () => {
  const [a, b] = await Promise.all([watch(X1, 6), watch(X1, 6)]);
  assert.deepEqual(size(a[0]), [1280, 720]);
  assert.ok(!a[0].equals(a[5]));
  assert.ok(b[5].length > 1000);
  assert.equal(x1.cam.opened, 1);
  for (const id of [X1, U1]) { // phones get a small picture
    let r; do r = await fetch(`${base}/api/printers/${id}/camera?small=1`); while (r.status === 204);
    assert.equal(size(Buffer.from(await r.arrayBuffer()))[0], 640, `small picture from ${id}`);
  }
  m.drivers.get(U1).relay.halt();
  m.drivers.get(X1).relay.halt();
  await until(() => x1.cam.viewers === 0, 'camera to close');
});

test('Bambu camera: a wrong code or switched-off live view is explained, without leaking the code', async () => {
  const good = m.drivers.get(X1);
  const bad = new BambuDriver({ host: '127.0.0.1', serial: 'X', secret: 'wrongcode', model: 'x1c' }, { rtspPort: x1.rtspPort });
  await assert.rejects(bad.nextFrame(0), e => /refused the access code/.test(e.message) && !e.message.includes('wrongcode'));
  x1.push({ ipcam: { rtsp_url: 'disable' } });
  await until(() => good.status.cameraOff, 'camera off');
  const r = await api('GET', `/api/printers/${X1}/camera`);
  assert.equal(r.status, 503); assert.match(r.body.error, /LAN live view/);
  x1.push({ ipcam: { rtsp_url: 'rtsps://x' } });
});

test('U1 camera: is woken first and never shows the old picture', async () => {
  const pics = await jpegs(), got = await watch(U1, 3);
  assert.equal(u1.wakes[0].method, 'camera.start_monitor');
  assert.ok(!got[0].equals(pics[0]));
  assert.ok(!got[0].equals(got[1]));
  m.drivers.get(U1).relay.halt();
  const keyed = new MoonrakerDriver({ host: '127.0.0.1', secret: 'key' }, { port: u1.port });
  await keyed.nextFrame(0);
  assert.equal(u1.token, 'once');
  keyed.close();
});

test('heaters and fans: limited, sent to the right place, and switched off if forgotten', async () => {
  const c = (id, action, value) => api('POST', `/api/printers/${id}/control`, { action, value });
  assert.match((await c(X1, 'bed', 500)).body.error, /0 to 110/);
  assert.match((await c(X1, 'nozzle', { index: 3, temp: 200 })).body.error, /does not exist/);
  assert.equal((await c(X1, 'nozzle', { index: 0, temp: 200 })).status, 200);
  await until(() => m.drivers.get(X1).status.nozzles[0].target === 200, 'nozzle on');
  await until(() => m.drivers.get(X1).status.nozzles[0].target === 0, 'nozzle off by itself');
  assert.equal((await c(X1, 'fan', { id: 2, speed: 60 })).status, 200);
  await until(() => m.drivers.get(X1).status.fans[1].speed === 60, 'fan');
  await c(U1, 'nozzle', { index: 2, temp: 210 });
  assert.equal(u1.scripts.at(-1), 'SET_HEATER_TEMPERATURE HEATER=extruder2 TARGET=210');
  await c(U1, 'light', false);
  await until(() => m.drivers.get(U1).status.light === false, 'U1 light');
});

test('skips one object but never the last one', async () => {
  const f = path.join(dir, 'o.3mf');
  await make3mf(f, { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', g: 20 }], objects: [[101, 'Clip'], [102, 'Clip'], [103, 'Box']] }] });
  const id = (await upload(f, 'objects.gcode.3mf')).body.id;
  await api('POST', '/api/jobs', { fileId: id, printerId: X1, plate: 1 });
  await api('POST', `/api/jobs/${jobs(X1)[0].id}/start`, { mapping: { 1: 0 }, confirm: ['bed'] });
  await until(() => jobs(X1)[0]?.status === 'printing', 'start');
  const objects = () => m.snapshot().printers.find(p => p.id === X1).objects, skip = v => api('POST', `/api/printers/${X1}/control`, { action: 'skip', value: v });
  assert.deepEqual(objects().map(o => o.name), ['Clip (1)', 'Clip (2)', 'Box']);
  assert.equal((await skip([999])).status, 400);
  assert.equal((await skip([102])).status, 200);
  await until(() => objects()[1].skipped, 'skip');
  assert.match((await skip([101, 103])).body.error, /Stop the print/);
});

test('alerts: tells you about problems and finished prints, not about your own clicks', async () => {
  x1.push({ gcode_state: 'RUNNING' }); await until(() => m.drivers.get(X1).status.state === 'printing', 'running');
  alerts.length = 0;
  await api('POST', `/api/printers/${X1}/control`, { action: 'pause' }); await until(() => m.drivers.get(X1).status.state === 'paused', 'pause');
  await api('POST', `/api/printers/${X1}/control`, { action: 'resume' }); await until(() => m.drivers.get(X1).status.state === 'printing', 'resume');
  assert.equal(alerts.length, 0);
  x1.push({ hms: [{ attr: 0x07002000, code: 0x20001 }] }); await until(() => alerts.length === 1, 'error alert');
  assert.match(alerts[0][2], /0700_2000_0002_0001/);
  // The same warning flickering off and on is not news again.
  for (const hms of [[], [{ attr: 0x07002000, code: 0x20001 }]]) { x1.push({ hms }); await until(() => m.drivers.get(X1).status.errors.length === hms.length, 'warning to change'); }
  assert.equal(alerts.length, 1);
  x1.push({ gcode_state: 'FINISH' }); await until(() => alerts.length === 2, 'done alert');
  assert.deepEqual(alerts[1].slice(0, 2), ['done', 'X1C finished']);

  const out = [], w = new Watcher((...a) => out.push(a), { lostMs: 30 }), p = { id: 1, name: 'P' }, st = s => w.update(p, { online: true, state: s, jobName: 'a.gcode', errors: [] });
  st('printing'); st('paused'); st('printing');
  w.update(p, { online: false }); await until(() => out.length === 2, 'lost alert');
  st('finished');
  assert.deepEqual(out.map(o => o[1]), ['P paused and needs you', 'Lost contact with P', 'P finished']);
  w.close();

  const late = [], v = new Watcher((...a) => late.push(a)), say = (state, errors) => v.update(p, { online: true, state, errors });
  say('printing', []); v.expect(1); say('paused', []); assert.equal(late.length, 0);
  say('printing', []); say('paused', ['Filament ran out']); // a real problem just after a click still gets through
  assert.match(late[0][2], /ran out/);
  v.close();
});

test('live updates send only what changed, and nothing when nothing did', async () => {
  const stop = new AbortController(), r = await fetch(`${base}/api/events`, { signal: stop.signal }), got = [];
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  (async () => { let text = ''; const dec = new TextDecoder(); for await (const c of r.body) { text += dec.decode(c, { stream: true }); for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) if (text.startsWith('data: ')) got.push(JSON.parse(text.slice(6, i))); } })().catch(() => {});
  await until(() => got.length, 'first message');
  assert.equal(got[0].printers.length, 2); assert.ok(got[0].files.length);
  x1.push({ nozzle_temper: 99 }); await until(() => got.length > 1, 'the first update, which may repeat everything');
  await new Promise(r => setTimeout(r, 700)); got.length = 0;
  x1.push({ nozzle_temper: 101.2, wifi_signal: '-50dBm' }); await until(() => got.length, 'an update');
  assert.deepEqual(Object.keys(got[0]).sort(), ['order', 'printers']);
  assert.deepEqual(got[0].printers.map(p => p.id), [X1]); assert.deepEqual(got[0].order, [X1, U1]);
  got.length = 0;
  x1.push({ nozzle_temper: 101.3, wifi_signal: '-51dBm' }); await new Promise(r => setTimeout(r, 700));
  assert.equal(got.length, 0);
  const f = path.join(dir, 'extra.gcode'); makeGcode(f);
  const { id } = (await upload(f, 'extra.gcode')).body; await until(() => got.some(g => g.files?.some(x => x.id === id)), 'the new file');
  await api('DELETE', `/api/files/${id}`); await until(() => got.at(-1).files && !got.at(-1).files.some(x => x.id === id), 'the file to go');
  stop.abort();
});

test('the page is only downloaded again when it changed', async () => {
  const a = await fetch(`${base}/app.js`); await a.text();
  assert.equal((await fetch(`${base}/app.js`, { headers: { 'If-None-Match': a.headers.get('etag') } })).status, 304);
});

test('U1: one missed answer is not a lost printer, but several are', async () => {
  const d = new MoonrakerDriver({ host: '127.0.0.1' }, { port: u1.port, pollMs: 20 }), seen = []; d.on('status', s => seen.push(s.online));
  d.connect(); await until(() => d.status.online, 'online');
  const real = d.call.bind(d); let fail = 1;
  d.call = (...a) => (fail-- > 0 ? Promise.reject(new Error('slow')) : real(...a));
  await new Promise(r => setTimeout(r, 300)); assert.ok(!seen.includes(false));
  fail = 99; await until(() => d.status.online === false, 'offline');
  d.close();
});

const NOTE = (serial, code) => `NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nLocation: 10.0.0.9\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: ${serial}\r\nDevModel.bambu.com: ${code}\r\nDevName.bambu.com: Garage\r\n\r\n`;

test('finding printers: hears Bambu, recognizes a U1, and never guesses a model', async () => {
  const other = http.createServer((_q, r) => r.end('{"result":{"objects":["extruder"]}}')); // a Klipper printer that is not a U1
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const free = dgram.createSocket('udp4'); await new Promise(r => free.bind(0, r)); const port = free.address().port; await new Promise(r => free.close(r));
  const out = dgram.createSocket('udp4'), opts = { listenMs: 600, ports: [port], addresses: [], hosts: ['127.0.0.1'] };
  const look = findPrinters({ ...opts, u1Port: u1.port });
  await new Promise(r => setTimeout(r, 200));
  for (const s of [NOTE('X1TEST00', 'BL-P001'), NOTE('X1TEST00', 'BL-P001'), NOTE('99X000000001', 'O9Z'), 'NOTIFY * HTTP/1.1\r\nUSN: uuid:a-tv\r\n\r\n', 'junk']) out.send(s, port, '127.0.0.1');
  const got = await look; out.close();
  assert.deepEqual(got.map(f => [f.model, f.serial, f.host]), [['x1c', 'X1TEST00', '127.0.0.1'], [null, '99X000000001', '127.0.0.1'], ['u1', '', '127.0.0.1']]);
  assert.deepEqual(await findPrinters({ ...opts, listenMs: 10, u1Port: other.address().port }), []);
  other.close();
  // The address comes from where the message really came from, not from what it claims.
  assert.equal(readAnnouncement(NOTE('00M123456789', 'x'), '192.168.1.7').host, '192.168.1.7');
  const modelOf = (serial, code) => readAnnouncement(`NOTIFY * HTTP/1.1\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: ${serial}\r\nDevModel.bambu.com: ${code}\r\n\r\n`, '192.168.1.7').model;
  assert.deepEqual([modelOf('31B000000000001', 'O1C2'), modelOf('32X000000000001', 'N10'), modelOf('094000000000001', 'O1C2'), modelOf('32X000000000001', 'O1C2'), modelOf('031000000000001', 'N1')], ['h2c', 'h3c', null, null, null]);
  assert.deepEqual(homeAddresses({ a: [{ family: 'IPv4', address: '192.168.1.5' }], ts: [{ family: 'IPv4', address: '100.90.1.1' }], lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }), ['192.168.1.5']);

  m.findOptions = { ...opts, listenMs: 10, u1Port: u1.port };
  assert.equal((await api('POST', '/api/printers/find', {})).body.found[0].state, 'added');
  m.db.run("UPDATE printers SET host = '10.0.0.77', serial = 'X1TEST00' WHERE id = ?", X1);
  Object.assign(m.findOptions, { listenMs: 500, hosts: [] });
  const again = api('POST', '/api/printers/find', {}), say = dgram.createSocket('udp4');
  await new Promise(r => setTimeout(r, 200)); say.send(NOTE('X1TEST00', 'BL-P001'), port, '127.0.0.1');
  const [f] = (await again).body.found; say.close();
  assert.deepEqual([f.state, f.id, f.host], ['moved', X1, '127.0.0.1']);
  m.db.run("UPDATE printers SET host = '127.0.0.1', serial = 'X1TEST' WHERE id = ?", X1);
});

test('connection check: passes a good printer and explains each kind of problem', async () => {
  const look = async (cfg = {}, opts = {}) => {
    const d = new BambuDriver({ host: '127.0.0.1', serial: 'X1TEST', secret: '12345678', model: 'x1c', ...cfg }, { mqttPort: x1.mqttPort, ftpPort: x1.ftpPort, rtspPort: x1.rtspPort, ...opts });
    d.on('status', () => {}); d.connect();
    try { return Object.fromEntries((await d.check()).map(s => [s.name, s])); } finally { d.close(); }
  };
  x1.push({ gcode_state: 'IDLE' });
  const before = x1.commands.length, files = fs.readdirSync(path.join(dir, 'sd')).length;
  const [good, u] = await Promise.all([api('POST', `/api/printers/${X1}/check`, {}), api('POST', `/api/printers/${U1}/check`, {})]);
  assert.deepEqual(good.body.steps.map(s => s.level), Array(6).fill('ok'), JSON.stringify(good.body));
  assert.deepEqual(u.body.steps.map(s => s.level), Array(5).fill('ok'), JSON.stringify(u.body));
  assert.equal(x1.commands.length, before); // it only looks
  assert.equal(fs.readdirSync(path.join(dir, 'sd')).length, files);

  assert.match((await look({}, { mqttPort: 1 })).Address.text, /Nothing answered/);
  assert.match((await look({ secret: 'nope' }))['Access code'].text, /refused/);
  assert.equal((await look({ serial: 'WRONG1' }))['Serial number'].level, 'bad');
  const wrong = await look({ model: 'h2c' }, { ftpPort: 1, rtspPort: 1 });
  assert.match(wrong.Model.text, /says it is a Bambu Lab X1 Carbon/); assert.equal(wrong.Storage.level, 'bad'); assert.equal(wrong.Camera.level, 'warn');
  x1.push({ fun: '3EC1AFFF9CFF' }); await until(() => m.drivers.get(X1).status.controlLocked, 'lock');
  assert.match((await look()).Control.text, /Developer Mode is off/);
  x1.push({ fun: '3EC18FFF9CFF' }); await until(() => !m.drivers.get(X1).status.controlLocked, 'unlock');
});

test('will not start on the wrong model, and warns when a spool is too small', async () => {
  await api('POST', '/api/jobs', { fileId: x1File, printerId: X1, plate: 1 });
  const j = jobs(X1).find(x => x.status === 'queued'), start = confirm => api('POST', `/api/jobs/${j.id}/start`, { mapping: { 1: 0, 3: 2 }, confirm });
  const before = x1.commands.length, d = m.drivers.get(X1);
  d.product = 'Bambu Lab H2C';
  assert.match((await start(['bed', 'model', 'material', 'spool'])).body.error, /says it is a Bambu Lab H2C/);
  d.product = 'Bambu Lab X1 Carbon';
  const blue = m.snapshot().spools.find(s => s.name === 'Blue'), keep = blue.remaining;
  m.db.run('UPDATE spools SET remaining = 5 WHERE id = ?', blue.id);
  const r = await start(['bed']);
  assert.equal(r.body.confirm, 'spool'); assert.match(r.body.error, /Blue has about 5 g left, but this print needs 20 g/);
  assert.equal(x1.commands.length, before);
  m.db.run('UPDATE spools SET remaining = ? WHERE id = ?', keep, blue.id);
  await api('DELETE', `/api/jobs/${j.id}`);
});

test('backups: one a day for a week, and damaged data goes back to the newest', () => {
  const at = path.join(dir, 'rescue'), file = path.join(at, 'printbench.db'), bk = path.join(at, 'backups');
  fs.mkdirSync(at);
  let { db, notice } = openWithRescue(at); assert.equal(notice, '');
  db.run("INSERT INTO printers (name, model, host) VALUES ('Keep me', 'u1', '10.0.0.1')");
  for (let i = 1; i <= 9; i++) { backUp(db, at, new Date(2026, 0, i)); backUp(db, at, new Date(2026, 0, i)); }
  assert.deepEqual(fs.readdirSync(bk).sort(), [3, 4, 5, 6, 7, 8, 9].map(i => `printbench-2026-01-0${i}.db`));
  db.close();
  fs.writeFileSync(file, 'this is not a database, it is rubbish. '.repeat(50));
  fs.writeFileSync(path.join(bk, 'printbench-2026-01-09.db'), 'also broken '.repeat(100));
  ({ db, notice } = openWithRescue(at));
  assert.match(notice, /2026-01-08/); assert.equal(db.get('SELECT name FROM printers').name, 'Keep me');
  db.close();
  assert.ok(fs.readdirSync(at).some(f => f.startsWith('damaged-'))); // the broken file is kept, not deleted
  ({ db, notice } = openWithRescue(at)); assert.equal(notice, ''); db.close();
  assert.equal(fs.readdirSync(path.join(dir, 'data', 'backups')).length, 1);
});

test('filament list: drops bad entries and joins sizes of the same filament', () => {
  const f = { manufacturer: 'Acme', name: '(RFID) Poly™ Blue', material: 'PLA', weight: 1000, spool_weight: 150.4, diameter: 1.75, color_hex: '1f6feb', extruder_temp_range: [230, 190], bed_temp: 60 };
  const out = build([f, { ...f, name: 'Poly Blue', weight: 250, spool_weight: null }, { ...f, diameter: 2.85, weight: 3000 }, { ...f, name: 'Dual', color_hex: null, color_hexes: ['FF0000', 'x', '00FF00FF'] },
    { ...f, name: 'No color', color_hex: 'blue' }, { ...f, name: 'Heavy', weight: -5 }, { ...f, name: 'Hot', extruder_temp_range: [1, 9000] }, {}]);
  assert.deepEqual(out, { Acme: { PLA: [['Dual', 'FF0000 00FF00', [[1000, 150]], '190-230', '60'], ['Hot', '1F6FEB', [[1000, 150]], '', '60'], ['Poly Blue', '1F6FEB', [[250, 0], [1000, 150]], '190-230', '60']] } });
});

test('matches what a printer reports to the list, and leaves it open when unsure', async () => {
  const r = await fetch(`${base}/filaments.json`), list = await r.json();
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  for (const b of ['Bambu Lab', 'Snapmaker', 'Polymaker', 'eSun', 'Sunlu', 'Prusament', 'Overture', 'Hatchbox', 'ELEGOO', 'Creality']) assert.ok(list[b]?.PLA.length > 10, b);
  const m1 = matchSlot(list, { type: 'PLA', name: 'PLA Basic', color: '#0A2989' }, true); assert.deepEqual([m1.brand, m1.row[0]], ['Bambu Lab', 'Blue']);
  assert.deepEqual(matchSlot(list, { type: 'PLA', name: 'PLA Basic', color: '#123456' }, true), { brand: 'Bambu Lab', material: 'PLA', row: null });
  assert.deepEqual(matchSlot(list, { type: 'PLA', name: '', color: '#000000' }, true), { brand: '', material: '', row: null }); // another maker's spool
  assert.equal(byColor([['a', 'FF0000'], ['b', '0000F0 FFFFFF'], ['c', '00FF00']], '#0000FF')[0][0], 'b');
  assert.deepEqual([matchSlot(list, { type: 'TPU', name: 'Snapmaker', color: '#FFFFF0' }, false).brand, matchSlot(list, { type: 'PLA', name: 'Generic', color: '#000000' }, false).brand], ['Snapmaker', '']);
});

test('spools keep their brand details, and older data gains the new columns', async () => {
  const s = { name: 'Bambu Lab Blue', material: 'PLA', color: '#0A2989', total: 1000, remaining: 400, brand: 'Bambu Lab', empty: 250, nozzle: '220', bed: '35-60' };
  assert.equal((await api('POST', '/api/spools', s)).status, 200);
  const got = m.snapshot().spools.find(x => x.name === s.name);
  assert.deepEqual([got.brand, got.empty, got.nozzle, got.bed], ['Bambu Lab', 250, '220', '35-60']);
  await api('POST', `/api/spools/${got.id}`, { ...s, nozzle: '<b>hot', empty: undefined });
  assert.equal(m.snapshot().spools.find(x => x.id === got.id).nozzle, '');
  await api('DELETE', `/api/spools/${got.id}`);
  const at = path.join(dir, 'older'); fs.mkdirSync(at);
  const old = new DatabaseSync(path.join(at, 'printbench.db'));
  old.exec("CREATE TABLE spools (id INTEGER PRIMARY KEY, name TEXT NOT NULL, material TEXT NOT NULL, color TEXT NOT NULL, total REAL NOT NULL, remaining REAL NOT NULL, printer_id INTEGER, slot INTEGER); INSERT INTO spools (name, material, color, total, remaining) VALUES ('Mine', 'PLA', '#111111', 1000, 321)"); old.close();
  for (let i = 0; i < 2; i++) { const { db } = openWithRescue(at), row = db.get('SELECT * FROM spools'); assert.deepEqual([row.name, row.remaining, row.brand, row.empty], ['Mine', 321, '', 0]); db.close(); }
});

const tell = async (id, action, value) => api('POST', `/api/printers/${id}/control`, { action, value });
const idle = id => until(() => ['idle', 'finished', 'failed', 'cancelled'].includes(m.drivers.get(id).status.state), 'printer idle');

test('moving: only when idle, homed and in small steps, with the limits left on', async () => {
  x1.push({ gcode_state: 'IDLE' }); u1.objects.print_stats.state = 'standby';
  await Promise.all([idle(X1), idle(U1)]);
  const last = () => x1.commands.at(-1);
  assert.equal((await tell(X1, 'home')).body.confirm, 'bed'); // the bed must be confirmed clear
  assert.equal((await tell(X1, 'home', 'clear')).status, 200); assert.equal(last().command, 'back_to_center');
  assert.equal((await tell(X1, 'move', { axis: 'Z', mm: -10 })).status, 200);
  assert.deepEqual([last().command, last().axis, last().dir, last().mode], ['xyz_ctrl', 'Z', -1, 1]);
  for (const v of [{ axis: 'Z', mm: -50 }, { axis: 'X', mm: 0 }, { axis: 'E', mm: 10 }, { axis: 'X\nM104 S300', mm: 1 }, null]) assert.equal((await tell(X1, 'move', v)).status, 400);
  // Older firmware takes G-code instead, with its own travel limits switched on.
  const old = new BambuDriver({ model: 'x1c', host: 'x', serial: 'x', secret: 'x' }); old.gcode = l => l;
  assert.match(old.move('X', 10), /M211 X1 Y1 Z1\n[^]*G91\nG1 X10.0 F3000/); old.close();

  x1.push({ home_flag: x1.state.home_flag & ~4 }); await until(() => m.drivers.get(X1).status.homed === false, 'not homed');
  assert.match((await tell(X1, 'move', { axis: 'X', mm: 1 })).body.error, /Press Home first/);
  x1.push({ home_flag: x1.state.home_flag | 7 });

  assert.match((await tell(U1, 'tool', 2)).body.error, /Press Home first/);
  assert.equal((await tell(U1, 'home', 'clear')).status, 200); await until(() => m.drivers.get(U1).status.homed, 'U1 homed');
  assert.equal((await tell(U1, 'tool', 2)).status, 200); await until(() => m.drivers.get(U1).status.tool === 2, 'U1 head');
  assert.equal((await tell(U1, 'tool', 9)).status, 400);
  assert.match((await tell(U1, 'extrude', 10)).body.error, /at least 170/);
  u1.objects.extruder2.temperature = 210; await until(() => m.drivers.get(U1).status.nozzles[2].temp === 210, 'hot');
  assert.equal((await tell(U1, 'extrude', 10)).status, 200); assert.match(u1.scripts.at(-1), /M83\nG1 E10 F300/);
  u1.objects.extruder2.temperature = 25;

  x1.push({ gcode_state: 'RUNNING', subtask_name: 'moving test' }); await until(() => m.drivers.get(X1).status.state === 'printing', 'printing');
  const before = x1.commands.length;
  for (const [a, v] of [['home', 'clear'], ['move', { axis: 'X', mm: 1 }], ['extrude', 10], ['load', 1], ['unload'], ['calibrate', 'clear'], ['cool'], ['slot', { id: 1, type: 'PLA', color: '#112233' }]]) assert.equal((await tell(X1, a, v)).status, 409, a);
  assert.equal(x1.commands.length, before);
  x1.push({ gcode_state: 'FAILED' }); await idle(X1);
});

test('saved commands: go out as written, only to the model they are for, when idle and with the bed clear', async () => {
  const add = b => api('POST', '/api/buttons', b);
  assert.equal((await add({ name: 'Park', model: 'x1c', code: ' G28 X \r\n\nM104 S0 ' })).status, 200);
  for (const b of [{ name: '', model: 'x1c', code: 'G28' }, { name: 'A', model: 'constructor', code: 'G28' }, { name: 'A', model: 'x1c', code: ' \n ' }, { name: 'A', model: 'x1c', code: 'G28 \u2013' }]) assert.equal((await add(b)).status, 400);
  const b = m.snapshot().buttons[0]; assert.deepEqual(Object.keys(b), ['id', 'name', 'model'], 'the code is only for the owner');
  assert.equal((await tell(X1, 'button', { id: b.id })).body.confirm, 'bed');
  assert.equal((await tell(U1, 'button', { id: b.id, bed: 'clear' })).status, 400);
  assert.equal((await tell(X1, 'button', { id: 999, bed: 'clear' })).status, 404);
  assert.equal((await tell(X1, 'button', { id: b.id, bed: 'clear' })).status, 200);
  assert.deepEqual([x1.commands.at(-1).command, x1.commands.at(-1).param], ['gcode_line', 'G28 X\nM104 S0\n']);
  x1.push({ gcode_state: 'RUNNING', subtask_name: 'command test' }); await until(() => m.drivers.get(X1).status.state === 'printing', 'printing');
  assert.equal((await tell(X1, 'button', { id: b.id, bed: 'clear' })).status, 409);
  x1.push({ gcode_state: 'FAILED' }); await idle(X1);
  await add({ name: 'Lights', model: 'u1', code: 'SET_LED LED=cavity WHITE=1' });
  assert.equal((await tell(U1, 'button', { id: m.snapshot().buttons.find(x => x.model === 'u1').id, bed: 'clear' })).status, 200); assert.equal(u1.scripts.at(-1), 'SET_LED LED=cavity WHITE=1');
  for (const x of m.snapshot().buttons) assert.equal((await api('DELETE', `/api/buttons/${x.id}`)).status, 200);
});

test('spare parts: counted, taken off by a task, and one alert when they run low', async () => {
  assert.equal((await api('POST', '/api/stock', { name: 'Hotend', count: 3, low: 1, link: 'javascript:alert(1)' })).status, 400);
  assert.equal((await api('POST', '/api/stock', { name: 'Hotend', count: 3, low: 1, place: 'Drawer', link: 'https://shop.example/h' })).status, 200);
  const part = () => m.snapshot().stock[0], told = () => alerts.filter(a => /Hotend is running low/.test(a[1])).length;
  await api('POST', `/api/stock/${part().id}/move`, { by: -1 }); assert.deepEqual([part().count, told()], [2, 0]);
  await api('POST', '/api/care', { printerId: X1, name: 'Swap hotend', hours: 100 });
  const c = m.snapshot().care.find(x => x.name === 'Swap hotend'), log = m.snapshot().careLog.length;
  assert.equal((await api('POST', `/api/care/${c.id}/done`, { part: { id: part().id, count: 5 } })).status, 409);
  assert.equal((await api('POST', `/api/care/${c.id}/done`, { part: { id: part().id, count: -5 } })).status, 400);
  assert.deepEqual([part().count, m.snapshot().careLog.length], [2, log], 'not marked as done either');
  assert.equal((await api('POST', `/api/care/${c.id}/done`, { part: { id: part().id, count: 1 } })).status, 200); assert.deepEqual([part().count, told()], [1, 1]);
  await api('POST', `/api/stock/${part().id}/move`, { by: -1 }); assert.equal(told(), 1);
  assert.equal((await api('POST', `/api/stock/${part().id}/move`, { by: -1 })).status, 409);
  await api('DELETE', `/api/care/${c.id}`); await api('DELETE', `/api/stock/${part().id}`); assert.equal(m.snapshot().stock.length, 0);
});

test('spools remember their shelf, a note and when they were dried', async () => {
  const s = { name: 'Shelf test', material: 'PETG', color: '#0A2989', total: 1000, remaining: 400, place: ' Dry box 2 ', note: 'Stringy' };
  await api('POST', '/api/spools', s);
  const got = () => m.snapshot().spools.find(x => x.name === s.name); assert.deepEqual([got().place, got().note, got().dried], ['Dry box 2', 'Stringy', null]);
  await api('POST', `/api/spools/${got().id}/dried`, {}); assert.ok(Date.now() - got().dried < 5000);
  await api('POST', `/api/spools/${got().id}`, { ...s, place: '' }); assert.ok(got().dried && got().place === '', 'editing keeps the date');
  await api('POST', `/api/spools/${got().id}/dried`, { done: false }); assert.equal(got().dried, null);
  await api('DELETE', `/api/spools/${got().id}`);
});

test('a printer can have a photo, and only a photo', async () => {
  const put = buf => api('POST', `/api/printers/${X1}/photo`, buf), jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50)]);
  for (const bad of [Buffer.from('<svg onload=alert(1)>'), Buffer.concat([jpg, Buffer.alloc(5.5e6)])]) assert.equal((await put(bad)).status, 400);
  assert.equal((await api('GET', `/api/printers/${X1}/photo`)).status, 404);
  assert.equal((await put(jpg)).status, 200); assert.ok(m.snapshot().printers.find(p => p.id === X1).photo > 0);
  const r = await fetch(`${base}/api/printers/${X1}/photo`); assert.deepEqual([r.headers.get('content-type'), Buffer.from(await r.arrayBuffer()).equals(jpg)], ['image/jpeg', true]);
  assert.equal((await api('DELETE', `/api/printers/${X1}/photo`)).status, 200); assert.equal(m.snapshot().printers.find(p => p.id === X1).photo, 0);
});

test('the activity log names who did what, only once it worked, and holds no secrets', async () => {
  await api('POST', '/api/projects', { name: 'Log test' }); const p = m.snapshot().projects.find(x => x.name === 'Log test');
  await api('DELETE', `/api/projects/${p.id}`); await tell(X1, 'light', true); await tell(X1, 'move', null); await tell(X1, 'constructor');
  const rows = (await api('GET', '/api/log')).body.rows, what = rows.slice(0, 3).map(r => r.what), name = m.snapshot().printers.find(x => x.id === X1).name;
  assert.deepEqual(what, [`Changed the light of ${name}`, 'Deleted project Log test', 'Added project Log test']); assert.equal(rows[0].who, 'This computer');
  assert.ok(!/12345678/.test(JSON.stringify(rows)));
});

test('filament: loads, unloads and describes slots, but leaves tagged spools and two-nozzle models alone', async () => {
  assert.equal((await tell(X1, 'load', 2)).status, 200);
  let c = x1.commands.at(-1); assert.deepEqual([c.command, c.ams_id, c.slot_id, c.target, c.tar_temp], ['ams_change_filament', 0, 2, 2, 245]);
  await until(() => m.drivers.get(X1).status.canUnload, 'loaded');
  assert.equal((await tell(X1, 'unload')).status, 200); c = x1.commands.at(-1); assert.deepEqual([c.target, c.slot_id, c.ams_id, c.curr_temp], [255, 255, 0, 245]);
  assert.match((await tell(X1, 'load', 3)).body.error, /empty/);
  assert.equal((await tell(X1, 'load', 254)).status, 409);

  assert.equal((await tell(X1, 'slot', { id: 3, type: 'PETG', color: '#a1b2c3' })).status, 200);
  c = x1.commands.at(-1); assert.deepEqual([c.tray_info_idx, c.tray_color, c.nozzle_temp_min, c.nozzle_temp_max, c.ams_id, c.slot_id], ['GFG99', 'A1B2C3FF', 220, 270, 0, 3]);
  await until(() => m.drivers.get(X1).status.slots[3].type === 'PETG', 'slot described');
  for (const v of [{ id: 3, type: 'WOOD', color: '#a1b2c3' }, { id: 3, type: 'PLA', color: 'red' }, { id: 77, type: 'PLA', color: '#a1b2c3' }]) assert.equal((await tell(X1, 'slot', v)).status, 400);
  x1.push({ ams: { ams: [{ id: '0', tray: [{ id: '0', tray_type: 'PLA', tray_color: '1F6FEBFF', tag_uid: '0123ABCD' }] }] } }); await until(() => m.drivers.get(X1).status.slots[0].tagged, 'tag');
  assert.match((await tell(X1, 'slot', { id: 0, type: 'PLA', color: '#a1b2c3' })).body.error, /tag/);

  assert.equal((await tell(U1, 'load', 3)).status, 409); // nothing there
  assert.equal((await tell(U1, 'load', 2)).status, 200); assert.equal(u1.scripts.at(-1), 'FEED_AUTO MODULE=right CHANNEL=0 LOAD=1');
  assert.equal((await tell(U1, 'slot', { id: 1, type: 'PETG', color: '#00ff00' })).status, 200); await until(() => m.drivers.get(U1).status.slots[1].color === '#00FF00', 'U1 slot');
  for (const k of ['h2c', 'h3c']) { const s = readStatus(FRAMES[k], k); assert.ok(!s.canLoad && !s.canUnload && !s.canCalibrate); }
  assert.deepEqual([readStatus(FRAMES.h2c, 'h2c').tool, readStatus({ ...FRAMES.h2c, device: { ...FRAMES.h2c.device, extruder: { ...FRAMES.h2c.device.extruder, state: 2 | 1 << 4 } } }, 'h2c').tool], [1, 0]);
});

test("printer settings: lists what each printer reports, and changes only that", async () => {
  const on = (id, o) => m.drivers.get(id).status.options.find(x => x.id === o)?.on;
  assert.deepEqual([on(X1, 'ai'), on(X1, 'plate'), on(X1, 'timelapse'), on(X1, 'record'), on(X1, 'sound'), on(X1, 'recovery'), on(X1, 'amsRemain'), on(X1, 'spaghetti')], [true, false, false, true, true, true, true, undefined]);
  for (const [o, v] of [['plate', true], ['timelapse', true], ['record', false], ['sound', false], ['amsRefill', false], ['amsStart', true], ['recovery', false]]) {
    assert.equal((await tell(X1, 'option', { id: o, on: v })).status, 200, o); await until(() => on(X1, o) === v, o);
  }
  const ams = x1.commands.find(c => c.command === 'ams_user_setting'); // the two it did not ask about stay as they were
  assert.deepEqual([ams.startup_read_option, ams.tray_read_option, ams.calibrate_remain_flag, ams.ams_id], [true, true, true, -1]);
  assert.equal((await tell(X1, 'option', { id: 'ai', on: true, level: 'high' })).status, 200); assert.equal(x1.commands.at(-1).halt_print_sensitivity, 'high');
  assert.equal((await tell(X1, 'option', { id: 'ai', on: true, level: 'x' })).status, 400);
  assert.equal((await tell(X1, 'option', { id: 'nope', on: true })).status, 400);
  const h = Object.fromEntries(readStatus(FRAMES.h2c, 'h2c').options.map(o => [o.id, [o.on, o.level]]));
  assert.deepEqual([h.spaghetti, h.pileup, h.clump, h.timelapse, h.recovery], [[true, 'medium'], [false, 'low'], [true, 'high'], [true, undefined], [true, undefined]]);

  assert.equal((await tell(U1, 'option', { id: 'end_led_turn_off', on: true })).status, 200); await until(() => on(U1, 'end_led_turn_off'), 'U1 option');
  assert.equal(u1.scripts.at(-1), 'SET_PRINT_PREFERENCES END_LED_TURN_OFF=1');
  assert.equal((await tell(U1, 'fan', { id: 'fan_generic cavity_fan', speed: 50 })).status, 200); assert.equal(u1.scripts.at(-1), 'SET_FAN_SPEED FAN=cavity_fan SPEED=0.5');
  x1.push({ print_error: 83902476 }); await until(() => m.drivers.get(X1).status.canClear, 'error');
  assert.equal((await tell(X1, 'clear')).status, 200); await until(() => !m.drivers.get(X1).status.canClear, 'cleared');
});

test('every printer at once: acts only where it makes sense', async () => {
  const all = (action, value) => api('POST', '/api/printers/all', { action, value });
  assert.deepEqual((await all('pause')).body, { done: [], failed: [] });
  await tell(X1, 'light', true); await tell(U1, 'light', true); await until(() => m.drivers.get(X1).status.light && m.drivers.get(U1).status.light, 'lights on');
  assert.deepEqual((await all('light', false)).body.done.sort(), ['U1', 'X1C']);
  await until(() => !m.drivers.get(X1).status.light && !m.drivers.get(U1).status.light, 'lights off');
  x1.refuse = 'busy';
  const r = (await all('light', true)).body; x1.refuse = null;
  assert.deepEqual([r.done, r.failed[0].name], [['U1'], 'X1C']); assert.match(r.failed[0].error, /busy/);
  for (const a of ['home', 'constructor', undefined]) assert.equal((await all(a)).status, 400);
});

test('statistics: counts prints, time and filament, also after a file is deleted', async () => {
  const { rows } = (await api('GET', '/api/stats')).body;
  const done = rows.find(r => r.s === 'done' && r.m.length === 2);
  assert.deepEqual(done.m, [['PLA', 20], ['PETG', 10]]); assert.equal(done.g, 30);
  assert.ok(m.db.all("SELECT materials FROM jobs WHERE status = 'done' AND file_id IS NOT NULL").every(j => j.materials));

  const at = (d, h = 12) => new Date(2026, 4, d, h).getTime(), row = (t, s, d, m2, p = 1) => ({ p, n: 'a', s, t, d, g: m2.reduce((a, x) => a + x[1], 0), m: m2 });
  const list = [row(at(1), 'done', 7200, [['PLA', 100]]), row(at(30), 'done', 3600, [['PLA', 50], ['PETG', 25]]), row(at(31), 'failed', 1800, [['PLA', 5]], 2), row(at(31, 1), 'cancelled', 60, []), { ...row(at(31), 'unknown', 60, []), g: null }];
  const t = tally(list, { days: 30, now: at(31, 18) });
  assert.deepEqual([t.prints, t.done, t.failed, t.cancelled, t.unknown], [4, 1, 1, 1, 1]);
  assert.equal(t.rate, 50); // finished out of finished and failed: stopping a print yourself is not a failure
  assert.equal(t.grams, 80); assert.equal(t.noGrams, 1); assert.equal(t.seconds, 5520);
  assert.deepEqual(t.materials, [['PLA', 55], ['PETG', 25]]);
  assert.equal(t.buckets.length, 30); assert.equal(t.buckets.at(-1).seconds, 1920); assert.equal(t.buckets.at(-2).seconds, 3600);
  assert.deepEqual([t.before.prints, t.before.grams], [1, 100]);
  assert.equal(tally(list, { days: 30, now: at(31, 18), printer: 2 }).prints, 1);
  assert.equal(tally(list, { days: 0, now: at(31, 18) }).prints, 5);
  assert.deepEqual(tally([], { days: 0, now: at(31) }).buckets.length > 0, true);
  // Clocks changing must not lose or repeat a day.
  const year = tally(list, { days: 365, now: at(31, 18) }); assert.ok(year.buckets.length >= 12); assert.equal(year.buckets.reduce((a, b) => a + b.prints, 0), 5);
});

test('shared queue: holds prints for any printer, hands out one copy at a time, and takes them back', async () => {
  const waiting = () => m.snapshot().waiting, post = (u, b = {}) => api('POST', u, b);
  assert.equal((await post('/api/jobs', { fileId: x1File, plate: 99, copies: 1 })).status, 400);
  assert.equal((await post('/api/jobs', { fileId: x1File, plate: 1, copies: 0 })).status, 400);
  assert.equal((await post('/api/jobs', { fileId: x1File, plate: 1, copies: 2, note: 'For Sam' })).status, 200);
  assert.equal((await post('/api/jobs', { fileId: u1File, plate: 1, copies: 1 })).status, 200);
  let [a, b] = waiting();
  assert.deepEqual([a.copies, a.note, waiting().length], [2, 'For Sam', 2]);
  assert.equal((await api('DELETE', `/api/files/${x1File}`)).status, 409); // a waiting file can't be deleted
  await post(`/api/queue/${b.id}/move`, { dir: -1 });
  assert.equal(waiting()[0].id, b.id);
  assert.equal((await post(`/api/queue/${a.id}/assign`, { printerId: U1 })).status, 400); // sliced for another printer
  assert.equal(waiting().find(w => w.id === a.id).copies, 2);

  await post(`/api/printers/${X1}/out`, { out: true, note: 'New nozzle' });
  assert.match((await post(`/api/queue/${a.id}/assign`, { printerId: X1 })).body.error, /out of service/);
  await post('/api/jobs', { fileId: x1File, printerId: X1, plate: 1, copies: 1 });
  const held = jobs(X1).at(-1);
  await assert.rejects(async () => m.startJob(held.id, { mapping: {}, confirm: ['bed'] }), /out of service/);
  assert.equal(m.snapshot().printers.find(p => p.id === X1).out_note, 'New nozzle');
  await post(`/api/printers/${X1}/out`, { out: false });

  await post(`/api/queue/${a.id}/move`, { dir: -1 });
  const { job } = (await post(`/api/queue/${a.id}/assign`, { printerId: X1 })).body;
  assert.equal(jobs(X1)[0].id, job); // first in line
  assert.equal(waiting().find(w => w.id === a.id).copies, 1);
  await post(`/api/jobs/${job}/release`);
  assert.ok(!jobs(X1).some(j => j.id === job)); assert.deepEqual([waiting().length, waiting()[0].copies, waiting()[0].note], [2, 2, 'For Sam']); // rejoins its other copy
  for (const w of waiting()) await api('DELETE', `/api/queue/${w.id}`);
  await api('DELETE', `/api/jobs/${held.id}`);
  assert.equal(waiting().length, 0);
});

test('maintenance: counts only hours printed since it was last done, and reminds once', async () => {
  for (const b of [{ name: '', hours: 5 }, { name: 'x' }, { name: 'x', hours: -4 }, { name: 'x', days: 1.5 }]) assert.equal((await api('POST', '/api/care', { printerId: X1, ...b })).status, 400);
  await api('POST', '/api/care', { printerId: X1, name: 'Clean the rails', hours: 10 });
  const mine = now => m.careList(now).find(c => c.name === 'Clean the rails'), id = mine().id, HOUR = 3600000, t0 = Date.now() + 1000 * HOUR;
  m.db.run('UPDATE care SET since = ? WHERE id = ?', t0, id);
  const add = (from, to, status = 'done') => m.db.run("INSERT INTO jobs (printer_id, name, status, created, started, ended) VALUES (?, 'care test', ?, 0, ?, ?)", X1, status, t0 + from * HOUR, to === null ? null : t0 + to * HOUR);
  add(-3, 2); // only the two hours after it count
  add(3, 9, 'failed');
  assert.deepEqual([mine(t0 + 20 * HOUR).used, mine(t0 + 20 * HOUR).due], [8, false]);
  add(10, 12);
  assert.deepEqual([mine(t0 + 20 * HOUR).used, mine(t0 + 20 * HOUR).due], [10, true]);
  const before = alerts.length; m.remindCare(); m.remindCare();
  assert.deepEqual(alerts.slice(before).map(x => x.slice(0, 3)), [['care', 'X1C is due for maintenance', 'Clean the rails']]);
  m.db.run("DELETE FROM jobs WHERE name = 'care test'");
  assert.equal((await api('POST', `/api/care/${id}/done`, { note: 'Lithium grease' })).status, 200);
  assert.equal(mine().due, false); assert.equal(m.snapshot().careLog[0].note, 'Lithium grease');
  await api('DELETE', `/api/care/${id}`);
  await api('POST', '/api/care', { printerId: X1, name: 'Filter', days: 2 });
  const f = m.careList().find(c => c.name === 'Filter');
  assert.equal(f.due, false); assert.equal(m.careList(Date.now() + 2 * 86400000 + 1000).find(c => c.id === f.id).due, true);
  await api('DELETE', `/api/care/${f.id}`);
});

test('history can be corrected and explained, files sorted into folders, temperatures remembered', async () => {
  const j = m.db.get("SELECT * FROM jobs WHERE ended IS NOT NULL AND status = 'done' LIMIT 1"), judge = b => api('POST', `/api/jobs/${j.id}/judge`, b);
  assert.equal((await judge({ status: 'printing' })).status, 400);
  assert.equal((await judge({ status: 'failed', reason: 'Made up' })).status, 400);
  assert.equal((await judge({ status: 'failed', reason: 'Spaghetti', remark: 'Fell over' })).status, 200);
  const rows = m.stats(); assert.ok(rows.some(r => r.s === 'failed' && r.r === 'Spaghetti'));
  assert.ok(tally(rows, { days: 30 }).reasons.some(([n]) => n === 'Spaghetti'));
  await judge({ status: 'done', reason: 'Spaghetti' });
  assert.equal(m.job(j.id).reason, ''); // a good print has no reason for failing

  await api('POST', `/api/files/${x1File}`, { folder: ' Gifts ' });
  assert.equal(m.snapshot().files.find(f => f.id === x1File).folder, 'Gifts');

  m.temps.clear(); for (let i = 0; i < 365; i++) m.sample(i);
  const list = (await api('GET', `/api/printers/${X1}/temps`)).body.rows;
  assert.equal(list.length, 360); assert.equal(list.at(-1)[0], 364); assert.equal(typeof list.at(-1)[1], 'number');
  assert.match((await api('GET', '/api/qr?text=http://x/%23spool/1')).body.qr, /^data:image\/svg/);
});

test('exact states: what a printer is doing, in the words of its maker\'s own codes', () => {
  const b = x => bambuDoing(x, x.s), run = 'printing';
  assert.deepEqual(b({ s: 'preparing', stg_cur: 1 }), { doing: 'Leveling the bed', working: false });
  assert.equal(b({ s: run, stg_cur: 0 }).doing, ''); assert.equal(b({ s: run, stg_cur: 255 }).doing, ''); assert.equal(b({ s: run, stg_cur: 999 }).doing, '');
  assert.equal(b({ s: run, stg_cur: 4, ams_status: 0x0107 }).doing, 'Changing filament: purging old filament');
  assert.equal(b({ s: run, stg_cur: 6 }).doing, ''); // an old pause reason is not shown while printing
  assert.equal(b({ s: 'paused', stg_cur: 6 }).doing, 'Filament ran out'); assert.equal(b({ s: 'paused', stg_cur: 14 }).doing, '');
  assert.deepEqual(b({ s: 'idle', stg_cur: 14 }), { doing: '', working: false }); // left over from the last print
  assert.deepEqual(b({ s: 'idle', ams_status: 0x0102 }), { doing: 'Changing filament: heating the nozzle', working: true });
  assert.equal(b({ s: 'idle', ams_status: 0x0300 }).working, false); // filament loaded, nothing happening
  assert.deepEqual(u1Doing({ main_state: 9, action_code: 576 }, 'idle'), { doing: 'Loading filament', working: true });
  assert.deepEqual(u1Doing({ main_state: 0, action_code: 1 }, 'idle'), { doing: 'Homing', working: true });
  assert.deepEqual(u1Doing({ main_state: 1, action_code: 136 }, run), { doing: 'Checking the bed', working: false });
  assert.deepEqual(u1Doing({ main_state: 1, action_code: 0 }, 'finished'), { doing: '', working: false });
  assert.deepEqual(u1Doing(undefined, 'idle'), { doing: '', working: false });
  assert.equal(readStatus({ gcode_state: 'IDLE', home_flag: -1058546177 }, 'x1c').doorOpen, true); assert.equal(readStatus({ gcode_state: 'IDLE', home_flag: -1066934785 }, 'x1c').doorOpen, false);
  assert.equal(readStatus({ gcode_state: 'IDLE', stat: '46A58008' }, 'h2c').doorOpen, true); assert.equal(readStatus({ gcode_state: 'IDLE', stat: '46258008' }, 'h2c').doorOpen, false);
  assert.equal(readStatus({ gcode_state: 'IDLE' }, 'h2c').doorOpen, null);
});

test('a printer that is busy without printing is not treated as ready, and it shows in its activity', async () => {
  const st = () => m.drivers.get(X1).status;
  x1.push({ ams_status: 0x0105 }); await until(() => st().working, 'the filament change');
  assert.match((await api('POST', `/api/printers/${X1}/control`, { action: 'home', value: 'clear' })).body.error, /changing filament/);
  assert.throws(() => m.checkReady(m.printer(X1), st()), /busy/);
  x1.push({ ams_status: 0 }); await until(() => !st().working, 'the end of it');
  const { rows } = (await api('GET', `/api/printers/${X1}/activity`)).body;
  assert.equal(rows[1].state, 'working'); assert.equal(rows[1].why, 'Changing filament: pushing new filament'); assert.notEqual(rows[0].state, 'working');
  assert.equal(m.snapshot().printers.find(p => p.id === X1).since, rows[0].at);
  const n = m.db.get('SELECT COUNT(*) AS n FROM events').n; x1.push({ nozzle_temper: 33 }); await until(() => st().nozzles[0].temp === 33, 'a report');
  assert.equal(m.db.get('SELECT COUNT(*) AS n FROM events').n, n); // only changes of state are written
});

test('heat, home and speed for a group: each printer in its own terms, the bed always confirmed', async () => {
  const all = (action, value, ids) => api('POST', '/api/printers/all', { action, value, ids });
  const heat = (await all('preheat', { nozzle: 220, bed: 60 }, [X1, U1])).body;
  assert.deepEqual([heat.done.length, heat.failed], [2, []]);
  await until(() => [X1, U1].every(i => m.drivers.get(i).status.bed.target === 60), 'both beds');
  assert.ok(m.preheats.has(X1) && m.preheats.has(U1)); // forgotten heat still goes off by itself
  const hot = (await all('preheat', { nozzle: 220, bed: 105 }, [X1, U1])).body; // the U1 bed stops at 100
  assert.deepEqual([hot.done, hot.failed.map(f => f.name)], [['X1C'], ['U1']]);
  await all('cool', true, [X1, U1]); await until(() => [X1, U1].every(i => m.drivers.get(i).status.bed.target === 0), 'heat off');
  assert.equal((await all('home', 'clear')).status, 400); // never everything at once without saying which beds were checked
  assert.equal((await all('home', undefined, [X1])).body.failed.length, 1);
  assert.deepEqual((await all('home', 'clear', [X1])).body.done, ['X1C']);
  assert.deepEqual((await all('speed', 'fast', [X1, U1])).body, { done: [], failed: [] }); // nothing is printing
  const was = u1.objects.print_stats.state;
  u1.objects.print_stats.state = 'printing'; u1.objects.print_stats.filename = 'x.gcode'; x1.push({ gcode_state: 'RUNNING', subtask_name: 'Speed test' });
  await until(() => [X1, U1].every(i => m.drivers.get(i).status.state === 'printing'), 'both printing');
  assert.equal((await all('speed', 'fast', [X1, U1])).body.done.length, 2);
  await until(() => m.drivers.get(X1).status.speed === 3 && m.drivers.get(U1).status.speed === 125, 'both faster');
  assert.deepEqual((await all('speed', 'constructor', [X1, U1])).body.done, []);
  await all('speed', 'normal', [X1, U1]);
  u1.objects.print_stats.state = was === 'printing' ? 'standby' : was; x1.push({ gcode_state: 'IDLE' });
  await until(() => [X1, U1].every(i => m.drivers.get(i).status.state !== 'printing'), 'both done');
});

test('actions on picked printers leave the others alone', async () => {
  const r = (await api('POST', '/api/printers/all', { action: 'light', value: !m.drivers.get(U1).status.light, ids: [U1] })).body;
  assert.deepEqual(r.done, ['U1']);
});

test('chat messages: only the chosen kinds are sent, and the address is never shown again', async () => {
  const add = b => api('POST', '/api/hooks', { name: 'Shop', style: 'discord', kinds: ['problem'], url: 'https://discord.example/api/webhooks/1/verysecret', ...b });
  for (const b of [{ url: 'file:///etc/passwd' }, { url: 'http://discord.example/x' }, { style: 'other' }, { kinds: ['nope'] }, { name: '' }]) assert.equal((await add(b)).status, 400, JSON.stringify(b));
  assert.equal((await add()).status, 200);
  const { hooks } = (await api('GET', '/api/hooks')).body;
  assert.deepEqual([hooks[0].host, hooks[0].kinds], ['discord.example', ['problem']]);
  assert.ok(!JSON.stringify([hooks, m.snapshot()]).includes('verysecret'));
  posts.length = 0;
  m.emit('alert', 'done', 'X1C finished', 'Cube', X1); m.emit('alert', 'problem', 'X1C stopped', '@everyone', X1);
  await until(() => posts.length, 'a message');
  assert.equal(posts.length, 1); assert.deepEqual(posts[0][1], { content: 'X1C stopped\n@everyone', allowed_mentions: { parse: [] } });
  assert.equal((await api('POST', `/api/hooks/${hooks[0].id}/test`, {})).status, 200);
  await add({ url: 'https://broken.example/verysecret', name: 'Broken' });
  const bad = (await api('GET', '/api/hooks')).body.hooks.at(-1), answer = (await api('POST', `/api/hooks/${bad.id}/test`, {})).body.error;
  assert.match(answer, /refused/); assert.ok(!answer.includes('verysecret'));
  for (const x of [hooks[0], bad]) await api('DELETE', `/api/hooks/${x.id}`);
  assert.equal((await api('GET', '/api/hooks')).body.hooks.length, 0);
});

test('projects: count good prints, queue what is missing, and print failed ones again', async () => {
  const post = (u, b = {}) => api('POST', u, b), due = Date.now() + 86400000;
  assert.equal((await post('/api/projects', { name: '' })).status, 400);
  assert.equal((await post('/api/projects', { name: 'x', due: 5 })).status, 400);
  const { id } = (await post('/api/projects', { name: 'Desk', customer: 'Sam', due, minutes: 30, extra: 2 })).body, look = () => m.snapshot().projects.find(p => p.id === id);
  assert.equal((await post(`/api/projects/${id}/part`, { fileId: x1File, plate: 9, need: 1 })).status, 400);
  assert.equal((await post(`/api/projects/${id}/part`, { fileId: x1File, plate: 1, need: 3 })).status, 200);
  assert.match((await post(`/api/projects/${id}/part`, { fileId: x1File, plate: 1, need: 1 })).body.error, /already/);
  assert.match((await api('DELETE', `/api/files/${x1File}`)).body.error, /queue|project Desk/);
  assert.equal((await post(`/api/projects/${id}/queue`)).body.added, 3);
  assert.equal((await post(`/api/projects/${id}/queue`)).body.added, 0); // never twice
  const w = m.snapshot().waiting.find(x => x.part_id === look().parts[0].id);
  assert.deepEqual([w.copies, w.due, w.note], [3, due, 'Desk']);

  const { job } = (await post(`/api/queue/${w.id}/assign`, { printerId: X1 })).body;
  assert.deepEqual([m.job(job).part_id, m.job(job).due], [w.part_id, due]);
  assert.deepEqual([look().parts[0].going, look().parts[0].left], [3, 0]);
  await post(`/api/jobs/${job}/release`); // keeps its place in the project
  assert.deepEqual([look().parts[0].going, m.snapshot().waiting.find(x => x.id === w.id).copies], [3, 3]);
  const again = (await post(`/api/queue/${w.id}/assign`, { printerId: X1 })).body.job;
  m.db.run("UPDATE jobs SET started = ?, progress = 50 WHERE id = ?", Date.now() - 3600000, again);
  m.finish(m.job(again), 'failed', 50);
  assert.deepEqual([look().parts[0].failed, look().parts[0].left], [1, 1]);
  await post(`/api/jobs/${again}/judge`, { status: 'done' });
  assert.deepEqual([look().parts[0].done, look().parts[0].left], [1, 0]);

  await post(`/api/projects/${id}/close`, { closed: true });
  assert.ok(!m.snapshot().waiting.some(x => x.part_id)); assert.equal((await post(`/api/projects/${id}/queue`)).status, 409);
  await api('DELETE', `/api/projects/${id}`);
  assert.equal(m.job(again).part_id, null); // the print itself stays in the history
});

test('costs: filament, power and wear, from the spool where its price is known, kept as they were', async () => {
  const was = m.prefs, spool = m.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = 0', X1);
  const c = costs({ price: 20, kwh: 0.5, machines: { 7: [200, 1] } }, { grams: 100, seconds: 7200, printer: 7 });
  assert.deepEqual([c.filament, c.power, c.machine, c.total].map(v => +v.toFixed(3)), [2, 0.2, 2, 4.2]);
  assert.equal(quote({ labor: 30, markup: 50 }, 10, { minutes: 20, extra: 5 }), 37.5);
  assert.equal(priced({ price: 0, kwh: 1, machines: {} }), false);
  m.savePrefs({ price: 10, kwh: 0, machines: { [X1]: [0, 1] } });
  if (spool) m.db.run('UPDATE spools SET price = 40, total = 1000 WHERE id = ?', spool.id);
  const id = m.enqueue({ fileId: x1File, printerId: X1, plate: 1 });
  m.db.run("UPDATE jobs SET mapping = '{\"1\":0,\"3\":3}', started = ? WHERE id = ?", Date.now() - 2 * 3600000, id);
  m.finish(m.job(id), 'done', 100);
  const want = 2 + 10 * 0.01 + 20 * (spool ? 0.04 : 0.01); // two hours of wear, 10 g at the usual price, 20 g from the spool
  assert.ok(Math.abs(m.job(id).cost - want) < 0.01, `${m.job(id).cost} should be ${want}`);
  m.savePrefs({ price: 999 });
  assert.ok(Math.abs(m.snapshot().history.find(j => j.id === id).cost - want) < 0.01); // later prices don't rewrite the past
  m.prefs = was; m.db.run('DELETE FROM jobs WHERE id = ?', id);
});

test('a planned start: checked when set, and cancelled if anything happened to the printer since', async () => {
  const id = m.enqueue({ fileId: x1File, printerId: X1, plate: 1 }), soon = Date.now() + 3600000, set = b => api('POST', `/api/jobs/${id}/plan`, { at: soon, mapping: { 1: 0, 3: 2 }, confirm: ['bed', 'material', 'spool'], ...b });
  assert.equal((await set({ at: Date.now() - 5000 })).status, 400);
  assert.equal((await set({ at: Date.now() + 9 * 86400000 })).status, 400);
  assert.equal((await set({ confirm: [] })).body.confirm, 'bed');
  assert.equal((await set()).status, 200);
  assert.equal(jobs(X1).find(j => j.id === id).start_at, soon);
  assert.equal(JSON.stringify(m.snapshot()).includes('start_with'), false);
  const other = m.enqueue({ fileId: x1File, printerId: X1, plate: 1 });
  assert.equal((await api('POST', `/api/jobs/${other}/plan`, { at: soon, mapping: { 1: 0, 3: 2 }, confirm: ['bed', 'material', 'spool'] })).status, 409);
  await api('DELETE', `/api/jobs/${other}`);

  const starts = () => x1.commands.filter(c => c.command === 'project_file').length, n = starts();
  await m.runPlanned(); assert.equal(starts(), n); // not yet
  await m.runPlanned(soon + 3600000); // the app was off at the time
  assert.equal(starts(), n); assert.match(m.job(id).note, /not running/); assert.equal(m.job(id).start_at, null); assert.match(alerts.at(-1)[1], /did not start/);

  await set(); m.db.run("INSERT INTO events (printer_id, at, state) VALUES (?, ?, 'printing')", X1, Date.now() + 1000);
  await m.runPlanned(soon);
  assert.equal(starts(), n); assert.match(m.job(id).note, /was used/);
  m.db.run("DELETE FROM events WHERE printer_id = ? AND at > ?", X1, Date.now() - 1000);

  await api('POST', `/api/jobs/${id}/plan`, { at: soon, mapping: { 1: 0, 3: 2 }, confirm: ['bed', 'material', 'spool'] });
  await api('POST', `/api/jobs/${id}/unplan`, {}); await m.runPlanned(soon); assert.equal(starts(), n);
  await set(); await m.runPlanned(soon);
  assert.equal(starts(), n + 1);
  await until(() => m.job(id).status === 'printing', 'the planned print');

  // While it runs: pictures for its timelapse, then one small film at the end.
  x1.push({ gcode_state: 'RUNNING', mc_percent: 5 }); await until(() => m.drivers.get(X1).status.state === 'printing', 'printing');
  for (let i = 0; i < 8; i++) { await m.filmTick(Date.now() + i * 31000); }
  assert.equal(fs.readdirSync(m.filmDir(id)).length, 8);
  x1.push({ gcode_state: 'FINISH', mc_percent: 100 });
  await until(() => m.job(id).film === 2, 'the film');
  assert.deepEqual(fs.readdirSync(m.filmDir(id)).sort(), ['film.mp4', 'photo.jpg']);
  const part = await fetch(`${base}/api/jobs/${id}/film`, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([part.status, await part.text(), part.headers.get('content-type')], [206, 'ftyp', 'video/mp4']);
  assert.equal((await fetch(`${base}/api/jobs/${id}/photo`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${webBase}/api/jobs/${id}/film`)).status, 401);
  await api('DELETE', `/api/jobs/${id}/film`);
  assert.ok(!fs.existsSync(m.filmDir(id))); assert.equal((await api('GET', `/api/jobs/${id}/photo`)).status, 404);
});

test('a long timelapse is thinned out instead of growing', async () => {
  const dir2 = m.filmDir(424242); fs.mkdirSync(dir2, { recursive: true });
  for (let i = 0; i < 239; i++) fs.writeFileSync(path.join(dir2, `f${String(i).padStart(5, '0')}.jpg`), String(i));
  const r = { gap: 30000 }; await m.shoot({ id: 424242, printer_id: X1 }, r);
  const left = fs.readdirSync(dir2).sort();
  assert.deepEqual([left.length, left[0], left.at(-1), r.gap], [120, 'f00000.jpg', 'f00119.jpg', 60000]);
  assert.equal(fs.readFileSync(path.join(dir2, 'f00050.jpg'), 'utf8'), '100');
  m.sweepFilms(); assert.ok(!fs.existsSync(dir2)); // belongs to no print
});

test('layers: reads paths, arcs, filaments and line types, and leaves out the preparation', async () => {
  const read = async text => { const parts = []; const r = await readLayers(Readable.from([Buffer.from(text)]), b => { if (b === null) parts.length = 0; else parts.push(b); }); return { ...r, points: parts.map(b => new Int16Array(b.buffer, b.byteOffset, b.length / 2)) }; };
  const a = await read('M83\nG1 X300 Y300 E5\n; CHANGE_LAYER\n; Z_HEIGHT: 0.2\nG1 X10 Y10\n; FEATURE: Outer wall\nT2\nG1 X20 Y10 E1\nG1 X20 Y20 E1\nG1 X50 Y50\nG1 X60 Y50 E-1\n; CHANGE_LAYER\n; Z_HEIGHT: 0.4\nT1000\n; FEATURE: Sparse infill\nG1 X10 Y10\nG3 X10 Y10 I5 J0 E1\n');
  assert.deepEqual(a.layers.map(l => l.z), [0.2, 0.4]); assert.deepEqual(a.tools, [2]);
  assert.deepEqual([...a.points[0]], [-32768, 64 + 2, 500, 500, 1000, 500, 1000, 1000]); // one line, no travel, no pulling back
  const xs = [...a.points[1]].slice(2).filter((_, i) => i % 2 === 0); assert.ok(Math.max(...xs) > 995 && xs.length > 20); // a whole circle
  assert.deepEqual(a.box, [10, 5, 20, 20]);
  const b = await read('M82\nG1 X0 Y0 Z0.2\nG1 X10 Y0 E1\nG1 X10 Y10 E2\nG92 E0\nG1 X10 Y0 Z0.4\nG1 X0 Y0 E1\nG91\nM83\nG1 X5 Y0 E1\n'); // no layer marks, filament counted up
  assert.equal(b.layers.length, 2); assert.equal(b.points[1].at(-2), 250);

  const t = path.join(dir, 'vase.3mf'); await make3mf(t, { gcode: paths({ layers: 12, tools: [0, 2] }) });
  const id = (await upload(t, 'vase.gcode.3mf')).body.id, ix = (await api('GET', `/api/files/${id}/layers?plate=1`)).body;
  assert.equal(ix.layers.length, 12);
  const raw = await fetch(`${base}/api/files/${id}/layer?plate=1&n=3`); assert.equal((await raw.arrayBuffer()).byteLength, ix.layers[3].size);
  assert.equal((await api('GET', `/api/files/${id}/layer?plate=1&n=99`)).status, 404);
  assert.equal((await api('GET', `/api/files/${id}/layers?plate=5`)).status, 404);
  // The whole print at once, for the 3D view: all of it when it is small, the outside only when it is large.
  const solid = async most => { const b = Buffer.from(await (await fetch(`${base}/api/files/${id}/solid?plate=1&most=${most}`)).arrayBuffer()), k = b.readUInt32LE(0), head = JSON.parse(b.subarray(4, 4 + k).toString()), pts = new Int16Array(b.buffer.slice(b.byteOffset + 4 + k, b.byteOffset + b.length)), kinds = new Set(); pts.forEach((v, i) => { if (v === -32768) kinds.add(pts[i + 1] >> 6); }); return { ...head, pts, kinds }; };
  const all = await solid(1e6); assert.equal(all.whole, true); assert.equal(all.layers.length, 12); assert.equal(all.pts.length * 2, ix.layers.reduce((s, l) => s + l.size, 0)); assert.ok(all.kinds.has(2));
  assert.deepEqual(all.layers[1].slice(0, 3), [1, 0.4, 0.2]);
  const big = path.join(dir, 'big.3mf'); await make3mf(big, { gcode: paths({ layers: 150 }) });
  const was = id, other = (await upload(big, 'big.gcode.3mf')).body.id, part = await m.layerSolid(other, 1, 20000), k = part.readUInt32LE(0), head = JSON.parse(part.subarray(4, 4 + k).toString());
  assert.equal(head.whole, false); assert.ok(head.layers.length < 150 && head.layers.at(-1)[0] === 149, 'the last layer is always there'); assert.ok((part.length - 4 - k) / 4 < 26000);
  await api('DELETE', `/api/files/${other}`); await api('DELETE', `/api/files/${was}`);
  assert.equal(fs.readdirSync(path.join(dir, 'data', 'layers')).length, 0);
});

test('the timeline: one after another, on the printer free first, with late ones marked', () => {
  const H = 3600000, now = 1e12, file = { id: 1, meta: { plates: [{ index: 1, seconds: 7200 }] } };
  const printers = [{ id: 1, status: { online: true, state: 'printing', remaining: 3600, progress: 50 } }, { id: 2, status: { online: true, state: 'idle' } }, { id: 3, status: { online: false, state: 'offline' } }];
  const jobs = [{ printer_id: 1, status: 'printing', file_id: 1, plate: 1, name: 'A' }, { printer_id: 2, status: 'queued', file_id: 1, plate: 1, name: 'B', start_at: now + 5 * H }];
  const waiting = [{ file_id: 1, plate: 1, copies: 2, name: 'C', due: now + 4 * H }, { file_id: 8, plate: 1, copies: 1, name: 'gone' }];
  const t = plan({ printers, jobs, waiting, files: [file] }, () => true, now);
  assert.deepEqual(t.lanes[0].bars.map(b => [b.name, b.kind, b.from - now, b.late]), [['A', 'now', 0, false], ['C', 'shared', H + CHANGE_MS, false], ['C', 'shared', 3 * H + 2 * CHANGE_MS, true]]);
  assert.deepEqual(t.lanes[1].bars.map(b => [b.kind, b.from - now]), [['set', 5 * H]]);
  assert.deepEqual([t.lanes[2].bars.length, t.lost.length, t.late.length], [0, 1, 1]);
});

test('the shared queue sorts by deadline, and those without one stay behind in their order', async () => {
  for (const [note, days] of [['none 1', 0], ['late', 5], ['none 2', 0], ['soon', 1]]) m.addWaiting({ fileId: x1File, plate: 1, note, due: days ? Date.now() + days * 86400000 : null });
  await api('POST', '/api/queue/sort', {});
  assert.deepEqual(m.snapshot().waiting.map(w => w.note), ['soon', 'late', 'none 1', 'none 2']);
  for (const w of m.snapshot().waiting) await api('DELETE', `/api/queue/${w.id}`);
});

// What OrcaSlicer, PrusaSlicer and the Cura add-on send, taken from their own source code.
const form = (fields, file, name, edge = '------------------------abc123') => Buffer.concat([...Object.entries(fields).map(([k, v]) => Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)),
  Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), file, Buffer.from(`\r\n--${edge}--\r\n`)]);
const program = async (key, method, url, body, headers = {}) => { const r = await fetch(webBase + url, { method, headers: { ...(key && { 'X-Api-Key': key }), ...headers }, body }); return { status: r.status, text: await r.text(), headers: r.headers }; };
const sendForm = (key, url, body) => program(key, 'POST', url, body, { 'Content-Type': 'multipart/form-data; boundary=------------------------abc123' });

test('slicers: connect with a key, send files and queue them, and never start a printer', async () => {
  const add = async b => (await api('POST', '/api/keys', b)).body.key;
  const any = await add({ name: 'OrcaSlicer', kind: 'slicer' }), own = await add({ name: 'For the U1', kind: 'slicer', printerId: U1 }), read = await add({ name: 'Home Assistant', kind: 'read' });
  assert.match(any, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify((await api('GET', '/api/keys')).body).includes(any)); assert.ok(!JSON.stringify(m.snapshot()).includes('Home Assistant'));
  for (const k of [null, 'wrong', any.slice(1)]) for (const u of ['/api/version', '/server/info', '/api/status']) assert.equal((await program(k, 'GET', u)).status, 403);
  assert.equal((await program(null, 'GET', '/api/keys')).status, 401);
  const v = JSON.parse((await program(any, 'GET', '/api/version')).text); assert.ok(v.api && v.text.startsWith('OctoPrint'));
  const info = JSON.parse((await program(any, 'GET', '/server/info')).text); assert.deepEqual(Object.keys(info)[0], 'result'); assert.ok(info.result.moonraker_version);
  for (const u of ['/api/settings', '/api/printerprofiles', '/api/printer', '/api/job']) assert.equal((await program(any, 'GET', u)).status, 200);
  assert.equal((await fetch(`${base}/api/version`, { headers: { 'X-Api-Key': any } })).status, 200); // also on the Windows version

  const starts = () => x1.commands.filter(c => c.command === 'project_file').length + jobs(U1).filter(j => j.status !== 'queued').length, n = starts(), sliced = fs.readFileSync(path.join(dir, 'a.3mf')), g = fs.readFileSync(path.join(dir, 'a.gcode'));
  const count = () => m.snapshot().files.length, had = count();
  const only = await sendForm(any, '/api/files/local', form({ print: 'false', path: 'Gifts' }, sliced, 'Vase ü.gcode.3mf'));
  assert.equal(only.status, 201); assert.match(only.headers.get('location'), /\/api\/files\/local\/\d+-Vase_/); assert.equal(JSON.parse(only.text).done, true);
  const f = m.snapshot().files[0]; assert.deepEqual([f.name, f.folder, count() - had], ['Vase ü.gcode.3mf', 'Gifts', 1]);
  assert.deepEqual(fs.readFileSync(m.filePath(f.id)), sliced); // every byte arrived
  assert.equal(m.snapshot().waiting.length, 0);
  // Cura asks for the print in a second step.
  const slug = only.headers.get('location').split('/api/')[1];
  assert.equal((await program(any, 'POST', `/api/files/local/other.gcode`, JSON.stringify({ command: 'select', print: true }))).status, 404);
  assert.equal((await program(any, 'POST', `/api/${slug}`, JSON.stringify({ command: 'select', print: true }))).status, 204);
  assert.deepEqual(m.snapshot().waiting.map(w => [w.file_id, w.plate, w.note]), [[f.id, 1, 'From OrcaSlicer']]);

  const moon = await sendForm(own, '/server/files/upload', form({ root: 'gcodes', print: 'true' }, g, 'part.gcode'));
  assert.equal(moon.status, 201); assert.equal(JSON.parse(moon.text).print_started, false);
  const j = jobs(U1).at(-1); assert.deepEqual([j.name, j.status], ['part', 'queued']);
  const wrong = await sendForm(own, '/api/files/local', form({ print: 'true' }, sliced, 'x.gcode.3mf'));
  assert.equal(wrong.status, 422); assert.match(wrong.headers.get('content-type'), /text\/plain/); assert.match(wrong.text, /Saved under Files, but not queued.*needs a \.gcode/);
  assert.match((await sendForm(any, '/api/files/local', form({}, Buffer.from('GCDE....'), 'x.bgcode'))).text, /Binary G-code/);
  assert.equal((await sendForm(any, '/api/files/local', form({}, g, 'cut.gcode').subarray(0, 900))).status, 400);
  assert.equal((await sendForm(any, '/api/files/local', form({}, g, '../../../evil.gcode'))).status, 201); assert.equal(m.snapshot().files[0].name, 'evil.gcode');
  assert.equal((await sendForm('nope', '/api/files/local', form({}, g, 'x.gcode'))).status, 403);
  assert.equal((await sendForm(read, '/api/files/local', form({}, g, 'x.gcode'))).status, 403);
  assert.equal(starts(), n); assert.equal(fs.readdirSync(path.join(dir, 'data', 'files')).filter(x => x.startsWith('upload-')).length, 0);

  const st = JSON.parse((await program(read, 'GET', '/api/status')).text);
  assert.equal(st.printers.length, m.snapshot().printers.length); assert.equal(st.waiting, 1); assert.ok(!JSON.stringify(st).includes('12345678'));
  assert.equal((await program(any, 'GET', '/api/status')).status, 403); assert.equal((await program(read, 'POST', '/api/status', '{}')).status, 405);
  for (const k of (await api('GET', '/api/keys')).body.keys) await api('DELETE', `/api/keys/${k.id}`);
  assert.equal((await program(any, 'GET', '/api/version')).status, 403);
  for (const w of m.snapshot().waiting) await api('DELETE', `/api/queue/${w.id}`);
  await api('DELETE', `/api/jobs/${j.id}`);
});

test('uploads arrive whole, however the network cuts them up', async () => {
  const body = Buffer.concat([Buffer.from('G1 X1\r\n--'), Buffer.from([0, 255, 13, 10, 45, 45]), Buffer.from('------------------------abc12\r\n')]), all = form({ print: 'true' }, body, 'a "b".gcode'.replace(/"/g, '\\"'));
  for (const step of [1, 2, 7, 31, 4096]) {
    const cuts = []; for (let i = 0; i < all.length; i += step) cuts.push(all.subarray(i, i + step));
    const req = Object.assign(Readable.from(cuts), { headers: { 'content-type': 'multipart/form-data; boundary="------------------------abc123"' } }), out = path.join(dir, 'form');
    const r = await readForm(req, out, 1e6);
    assert.deepEqual([r.fields.print, r.name, r.size], ['true', 'a "b".gcode', body.length]); assert.deepEqual(fs.readFileSync(out), body);
  }
  await assert.rejects(readForm(Object.assign(Readable.from([all]), { headers: { 'content-type': 'multipart/form-data; boundary=------------------------abc123' } }), path.join(dir, 'form'), 10), /over 2 GB/);
});

test('reads G-code from Cura, PrusaSlicer, Simplify3D and ideaMaker', async () => {
  const read = async (t, name = 's.gcode') => { const f = path.join(dir, 'slice'); fs.writeFileSync(f, t); return (await parseFile(f, name)).meta; };
  const cura = await read(';FLAVOR:Marlin\n;TIME:4350\n;Filament used: 4.0m, 1.5m\n;Layer height: 0.2\n;TARGET_MACHINE.NAME:Creality Ender-3\n;Generated with Cura_SteamEngine 5.8.0\nG28\n');
  assert.deepEqual([cura.slicer, cura.machine, cura.printerModel, cura.plates[0].seconds], ['Cura', 'Creality Ender-3', '', 4350]);
  assert.deepEqual(cura.plates[0].filaments.map(f => [f.id, Math.round(f.grams)]), [[1, 12], [2, 4]]);
  const prusa = await read('; generated by PrusaSlicer 2.9.2 on 2026-01-01\nG1 X1\n; filament used [g] = 12.50\n; estimated printing time (normal mode) = 1h 2m 5s\n; filament_type = PETG\n; printer_model = MK4S\n; nozzle_diameter = 0.4\n');
  assert.deepEqual([prusa.slicer, prusa.printerModel, prusa.plates[0].seconds, prusa.plates[0].filaments[0].type], ['PrusaSlicer', 'MK4S', 3725, 'PETG']);
  const s3d = await read('; G-Code generated by Simplify3D(R) Version 5.1.2\n;   Build time: 1 hour 23 minutes\n;   Plastic weight: 11.93 g (0.03 lb)\nG28\n');
  assert.deepEqual([s3d.slicer, s3d.plates[0].seconds, s3d.plates[0].grams], ['Simplify3D', 4980, 11.93]);
  const idea = await read(';Sliced by ideaMaker 5\n;Print Time: 600\n;Material#1 Used: 1000.0\nG28\n');
  assert.deepEqual([idea.slicer, idea.plates[0].seconds, Math.round(idea.plates[0].grams)], ['ideaMaker', 600, 3]);
  await assert.rejects(read('GCDE\x01\x00'), /binary G-code/i);

  const layers = async t => readLayers(Readable.from([Buffer.from(t)]), () => {});
  const c = await layers('M82\nG1 X300 Y300 E9\n;LAYER_COUNT:2\n;LAYER:0\n;TYPE:WALL-OUTER\nG0 X0 Y0 Z0.2\nG1 X10 Y0 E10\n;TYPE:FILL\nG1 X10 Y10 E11\n;LAYER:1\n;TYPE:SKIN\nG0 X0 Y0 Z0.4\nG1 X10 Y0 E12\n');
  assert.deepEqual([c.layers.map(l => l.z), c.box], [[0.2, 0.4], [10, 0, 10, 10]]);
});

test('a file from a slicer that only names the machine asks before printing', async () => {
  const f = path.join(dir, 'cura.gcode'); fs.writeFileSync(f, ';FLAVOR:Marlin\n;TIME:60\n;TARGET_MACHINE.NAME:My U1\n;Generated with Cura_SteamEngine 5.8.0\nG28\n');
  const id = (await upload(f, 'cura.gcode')).body.id, job = m.enqueue({ fileId: id, printerId: U1, plate: 1 }), r = await api('POST', `/api/jobs/${job}/start`, { mapping: {}, confirm: [] });
  assert.equal(r.body.confirm, 'model'); assert.match(r.body.error, /printer called "My U1"/);
  await api('DELETE', `/api/jobs/${job}`); await api('DELETE', `/api/files/${id}`);
});

test('models: opened in a slicer on this PC, and only from this PC', async () => {
  const exe = path.join(dir, 'orca-slicer.exe'), other = path.join(dir, 'evil.exe'), source = path.join(dir, 'model-1'), temp = path.join(dir, 'open'), ran = [];
  for (const f of [exe, other, source]) fs.writeFileSync(f, 'x');
  const run = (file, args, opts) => { ran.push([file, args, opts.shell]); const c = new EventEmitter(); c.unref = () => {}; setImmediate(() => c.emit('spawn')); return c; };
  const l = new Launcher({ platform: 'win32', temp, run, look: async link => ({ orcaslicer: exe, bambustudio: other }[link] || null) });
  assert.ok((await l.list()).some(s => s.file === exe)); assert.ok(!(await l.list()).some(s => s.file === other)); // only the real program names
  assert.equal(await l.open('orca', source, '../a: "b" (2).3mf'), 'OrcaSlicer');
  assert.equal(path.basename(ran[0][1][0]), '_a_ _b_ (2).3mf'); assert.ok(path.resolve(ran[0][1][0]).startsWith(path.resolve(temp))); assert.equal(ran[0][2], undefined);
  await assert.rejects(l.open('evil', source, 'a.stl'), /not found/);
  assert.deepEqual(await new Launcher({ platform: 'linux' }).list(), []);
  assert.notEqual((await fetch(`${webBase}/api/shapes/1/open`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: '{"with":"orca"}' })).status, 200);
});

test('alert codes are explained in words, also offline', async () => {
  const file = path.join(dir, 'codes.json'), list = { data: { device_hms: { en: [{ ecode: '0701230000020025', intro: 'Slot 4 pulls\nhard.' }, { ecode: '0500020000030012', intro: '' }] }, device_error: { en: [{ ecode: '07038012', intro: 'No mapping.' }] } } };
  let asked = 0; const get = async url => { asked++; assert.equal(url, 'https://e.bambulab.com/query.php?lang=en'); return { ok: true, json: async () => list }; };
  const w = new Meanings(file, { get });
  assert.equal(w.explain('Printer alert 0701_2300_0002_0025'), 'AMS B, slot 4: printer alert 0701_2300_0002_0025');
  await w.refresh(); await w.refresh(); assert.equal(asked, 1);
  const again = new Meanings(file, { get: async () => { throw new Error('offline'); } }); await again.refresh();
  assert.equal(again.explain('Printer alert 0701_2300_0002_0025'), 'Slot 4 pulls hard. (0701_2300_0002_0025)');
  assert.equal(again.explain(again.explain('Print error 0703_8012')), 'No mapping. (0703_8012)');
  assert.equal(again.explain('Printer alert 0500_0200_0003_0012'), 'Printer alert 0500_0200_0003_0012');
});

test('models: kept, opened in a slicer through a short-lived link, and deleted', async () => {
  const stl = Buffer.from('solid x\nendsolid x\n'), id = (await api('POST', `/api/files?name=${encodeURIComponent('Haken für "Tür".stl')}&folder=Home`, stl)).body.id;
  assert.deepEqual(m.snapshot().shapes.map(s => [s.name, s.folder, s.size]), [['Haken für "Tür".stl', 'Home', stl.length]]);
  const { path: link } = (await api('POST', `/api/shapes/${id}/link`, {})).body; assert.match(link, /^\/open\/[\w-]{24}\/Haken_fu_r_Tu_r\.stl$/);
  const got = await fetch(webBase + link); assert.deepEqual([got.status, await got.text()], [200, String(stl)]); // no sign-in needed
  assert.match(got.headers.get('content-disposition'), /^attachment; filename="Haken_/);
  assert.equal((await fetch(`${webBase}/open/${'x'.repeat(24)}/a.stl`)).status, 404);
  for (const l of m.links.values()) l.until = Date.now() - 1;
  assert.equal((await fetch(webBase + link)).status, 404);
  assert.equal((await fetch(`${webBase}/api/shapes/${id}/get`)).status, 401);
  assert.equal((await fetch(`${base}/api/shapes/${id}/get`)).headers.get('content-disposition').includes("filename*=UTF-8''Haken%20f"), true);
  assert.match((await api('POST', '/api/files?name=run.exe', stl)).body.error, /Add a sliced file/);
  await api('POST', `/api/shapes/${id}`, { folder: '', note: 'PETG' }); assert.equal(m.snapshot().shapes[0].note, 'PETG');
  // The page draws a picture for a model without one. Only a small PNG, and only once.
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 1, 224, 0, 0, 1, 104]), Buffer.alloc(100)]);
  assert.equal((await api('POST', `/api/shapes/${id}/thumb`, Buffer.alloc(200))).status, 400); assert.equal((await fetch(`${webBase}/api/shapes/${id}/thumb`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: png })).status, 401);
  assert.equal((await api('POST', `/api/shapes/${id}/thumb`, png)).status, 200); assert.equal(m.snapshot().shapes[0].thumb, 1);
  await api('POST', `/api/shapes/${id}/thumb`, Buffer.concat([png, Buffer.alloc(9)])); assert.equal(fs.statSync(`${m.shapePath(id)}.png`).size, png.length);
  await api('DELETE', `/api/shapes/${id}`); assert.ok(!fs.existsSync(m.shapePath(id))); assert.ok(!fs.existsSync(`${m.shapePath(id)}.png`));
});

test('downloads: new models come in by themselves, once, and the folder is left alone', async () => {
  const box = path.join(dir, 'Downloads'), stl = n => `solid ${n}\nendsolid ${n}\n`; fs.mkdirSync(box); fs.writeFileSync(path.join(box, 'old.stl'), stl('old'));
  assert.equal(m.snapshot().downloads, null); await assert.rejects(async () => m.watchDownloads(true), /only works on the PC/);
  m.downloadsDir = box; const had = m.snapshot().shapes.length, names = () => m.snapshot().shapes.map(s => `${s.folder}/${s.name}`).sort();
  await m.sweepDownloads(); assert.equal(m.snapshot().shapes.length, had); // off until asked for
  await new Promise(r => setTimeout(r, 30));
  assert.equal((await fetch(`${webBase}/api/downloads`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: '{"on":true}' })).status, 401);
  assert.equal((await api('POST', '/api/downloads', { on: true })).status, 200); assert.ok(m.snapshot().downloads.since > 0);
  await new Promise(r => setTimeout(r, 30));
  fs.writeFileSync(path.join(box, 'new.stl'), stl('new')); fs.writeFileSync(path.join(box, 'half.stl.crdownload'), 'x'); fs.writeFileSync(path.join(box, 'bad.zip'), 'not a zip'); fs.writeFileSync(path.join(box, 'invoice.pdf'), 'x');
  const zip = new yazl.ZipFile(); for (const [n, v] of [['files/wing.stl', stl('wing')], ['../../evil.stl', stl('evil')], ['readme.txt', 'x'], ['__MACOSX/._wing.stl', 'x']]) zip.addBuffer(Buffer.from(v), n.replace('../../', 'up/'));
  zip.end(); await pipeline(zip.outputStream, fs.createWriteStream(path.join(box, 'Toy dragon (1).zip')));
  const before = fs.readdirSync(box).sort(), t = Date.now(), step = async n => { await m.sweepDownloads(t + n); };
  await step(0); assert.equal(m.snapshot().shapes.length, had); await step(4000);
  assert.deepEqual(names(), ['/new.stl', 'Toy dragon/evil.stl', 'Toy dragon/wing.stl']);
  fs.writeFileSync(path.join(box, 'new (1).stl'), stl('new')); await step(8000); await step(12000); assert.equal(names().length, 3); // the same one again
  m.dlState = null; m.dlSeen = null; await step(16000); await step(20000); assert.equal(names().length, 3); // after a restart
  assert.deepEqual(fs.readdirSync(box).sort(), [...before, 'new (1).stl'].sort());
  await api('POST', '/api/downloads', { on: false }); fs.writeFileSync(path.join(box, 'later.stl'), stl('later')); await step(24000); await step(28000); assert.equal(names().length, 3);
  for (const s of m.snapshot().shapes) m.deleteShape(s.id); m.downloadsDir = null;
});

test('downloads: older ones on request, and moved out of Downloads once added', async () => {
  const box = path.join(dir, 'Downloads2'), kept = path.join(dir, 'PB', 'From Downloads'), stl = n => `solid ${n}\nendsolid ${n}\n`;
  fs.mkdirSync(box); fs.writeFileSync(path.join(box, 'older.stl'), stl('older')); fs.utimesSync(path.join(box, 'older.stl'), new Date(Date.now() - 60000), new Date(Date.now() - 60000)); fs.writeFileSync(path.join(box, 'notes.pdf'), 'x');
  m.downloadsDir = box; m.sendDir = path.join(dir, 'PB'); m.dlState = null; m.dlSeen = null;
  const had = m.snapshot().shapes.length, t = Date.now() + 1000, step = async n => { await m.sweepDownloads(t + n); };
  await new Promise(ok => setTimeout(ok, 30)); // a file made in the same millisecond would count as new
  assert.equal((await api('POST', '/api/downloads', { on: true, move: true })).status, 200);
  assert.equal(m.snapshot().downloads.move, true);
  await step(0); await step(4000); assert.equal(m.snapshot().shapes.length, had); // older files wait to be asked for
  assert.equal((await api('POST', '/api/downloads', { on: true, all: true })).status, 200);
  assert.equal(m.snapshot().downloads.move, true); // still moving
  await step(8000); await step(12000);
  assert.ok(m.snapshot().shapes.some(s => s.name === 'older.stl'));
  assert.deepEqual(fs.readdirSync(box), ['notes.pdf']); // the model left Downloads, the rest stays
  fs.writeFileSync(path.join(kept, 'hook.stl'), 'kept from before'); fs.writeFileSync(path.join(box, 'hook.stl'), stl('hook')); // a name already taken there
  await step(16000); await step(20000);
  assert.deepEqual(fs.readdirSync(kept).sort(), ['hook (2).stl', 'hook.stl', 'older.stl']);
  assert.equal(fs.readFileSync(path.join(kept, 'hook.stl'), 'utf8'), 'kept from before'); // nothing overwritten
  await api('POST', '/api/downloads', { on: false }); for (const s of m.snapshot().shapes) m.deleteShape(s.id); m.downloadsDir = null; m.sendDir = undefined;
});

test('the watched folder: waits until a file is whole, takes it in, and leaves bad ones alone', async () => {
  const t = Date.now(), box = m.inboxDir, had = m.snapshot().files.length; fs.mkdirSync(path.join(box, 'Gifts'), { recursive: true });
  const a = path.join(box, 'Gifts', 'in.gcode'); fs.copyFileSync(path.join(dir, 'a.gcode'), a); fs.writeFileSync(path.join(box, 'bad.gcode.3mf'), 'nothing'); fs.writeFileSync(path.join(box, '.part.gcode'), 'G28'); fs.writeFileSync(path.join(box, 'notes.txt'), 'x');
  await m.sweepInbox(t); await m.sweepInbox(t + 1000); assert.equal(m.snapshot().files.length, had);
  fs.appendFileSync(a, '\nG28\n'); await m.sweepInbox(t + 5000); // still growing
  assert.ok(!m.snapshot().files.some(f => f.name === 'in.gcode'));
  m.savePrefs({ inbox: 'shared' }); await m.sweepInbox(t + 9000);
  const f = m.snapshot().files.find(x => x.name === 'in.gcode'); assert.equal(f.folder, 'Gifts'); assert.ok(!fs.existsSync(a)); assert.deepEqual(m.snapshot().waiting.map(w => w.file_id), [f.id]);
  assert.ok(fs.existsSync(path.join(box, 'bad.gcode.3mf'))); assert.ok(fs.existsSync(path.join(box, 'notes.txt'))); assert.deepEqual(m.snapshot().inbox.bad.map(b => b.name), ['bad.gcode.3mf']);
  await m.sweepInbox(t + 20000); assert.equal(m.snapshot().files.length, had + 1); // not tried again and again
  fs.rmSync(path.join(box, 'bad.gcode.3mf')); await m.sweepInbox(t + 30000); assert.equal(m.snapshot().inbox.bad.length, 0);
  m.savePrefs({ inbox: 'files' }); await api('DELETE', `/api/queue/${m.snapshot().waiting[0].id}`);
});

test('people: everyone signs in by name and can do what the owner allowed', async () => {
  await app.access.setPassword('owner password');
  const call = async (cookie, method, url, body) => { const r = await fetch(webBase + url, { method, headers: { 'X-Print-Bench': '1', ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) }); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], body: await r.json().catch(() => null) }; };
  const enter = async (person, password) => call(null, 'POST', '/api/signin', { person, password });
  const owner = (await enter('', 'owner password')).cookie;
  for (const [name, role] of [['Sam', 'operator'], ['Kim', 'viewer']]) assert.equal((await call(owner, 'POST', '/api/people', { name, role, password: `${name} password` })).status, 200);
  assert.equal((await call(owner, 'POST', '/api/people', { name: 'sam', role: 'viewer', password: 'long enough' })).status, 409);
  assert.equal((await call(owner, 'POST', '/api/people', { name: 'X', role: 'owner', password: 'long enough' })).status, 400);
  const bad = [await enter('Sam', 'nope nope nope'), await enter('Nobody', 'nope nope nope')]; assert.deepEqual(bad.map(b => [b.status, b.body.error]), Array(2).fill([401, 'That name or password is not right.']));
  const sam = (await enter('SAM', 'Sam password')).cookie, kim = (await enter('Kim', 'Kim password')).cookie;
  const me = (await call(sam, 'GET', '/api/me')).body; assert.deepEqual([me.role, me.person, me.admin], ['operator', 'Sam', false]);
  for (const c of [sam, kim]) {
    for (const [a, u] of [['GET', '/api/log'], ['GET', '/api/buttons'], ['POST', '/api/buttons'], ['GET', '/api/people'], ['GET', '/api/keys'], ['GET', '/api/hooks'], ['POST', '/api/people'], ['POST', '/api/keys'], ['POST', '/api/prefs'], ['POST', '/api/printers'], ['POST', '/api/setup/password'], ['DELETE', `/api/printers/${X1}`], ['DELETE', '/api/sessions/1']]) assert.equal((await call(c, a, u, a === 'POST' ? {} : undefined)).status, 403, `${a} ${u}`);
    assert.equal((await call(c, 'GET', '/api/setup')).body.sessions.length, 1); // only their own device
  }
  assert.equal((await call(sam, 'POST', '/api/spools', { name: 'Sam spool', material: 'PLA', color: '#000000', total: 1000, remaining: 1000 })).status, 200);
  for (const [a, u] of [['POST', '/api/spools'], ['POST', `/api/printers/${X1}/control`], ['POST', '/api/jobs'], ['POST', '/api/files?name=a.gcode'], ['DELETE', `/api/files/${x1File}`], ['POST', '/api/projects']]) assert.equal((await call(kim, a, u, a === 'POST' ? {} : undefined)).status, 403, u);
  assert.equal((await call(kim, 'GET', '/api/stats')).status, 200);
  const kid = m.db.get("SELECT id FROM users WHERE name = 'Kim'").id, sid = m.db.get("SELECT id FROM users WHERE name = 'Sam'").id;
  await call(owner, 'POST', `/api/people/${sid}`, { name: 'Sam', role: 'viewer', password: '' }); // signs them out, keeps the password
  assert.equal((await call(sam, 'GET', '/api/stats')).status, 401); assert.equal((await call((await enter('Sam', 'Sam password')).cookie, 'POST', '/api/spools', {})).status, 403);
  assert.equal((await call(kim, 'POST', '/api/password', { current: 'wrong wrong', password: 'a new password' })).status, 401);
  assert.equal((await call(kim, 'POST', '/api/password', { current: 'Kim password', password: 'a new password' })).status, 200);
  const again = (await enter('Kim', 'a new password')).cookie; assert.ok(again);
  await call(owner, 'DELETE', `/api/people/${kid}`); assert.equal((await call(again, 'GET', '/api/stats')).status, 401);
  assert.equal((await call(owner, 'GET', '/api/me')).body.role, 'owner');
  await call(owner, 'DELETE', `/api/people/${sid}`); m.db.run("DELETE FROM spools WHERE name = 'Sam spool'");
  app.access.forgetPassword();
});

test('app settings are checked, saved and shared with every screen', async () => {
  assert.equal((await api('POST', '/api/prefs', { heatOff: 60, price: 22.5, currency: '€' })).status, 200);
  const p = m.snapshot().prefs;
  assert.deepEqual([p.heatOff, p.price, p.currency], [60, 22.5, '€']);
  assert.equal((await api('POST', '/api/prefs', { kwh: 0.3, machines: { [X1]: [100, 0.5], 9999: [1, 1] } })).status, 200);
  assert.deepEqual([m.prefs.heatOff, m.prefs.kwh, m.prefs.machines], [60, 0.3, { [X1]: [100, 0.5] }]); // the rest is kept, unknown printers are not
  for (const b of [{ kwh: -1 }, { markup: 'x' }, { machines: { [X1]: [-5, 0] } }]) assert.equal((await api('POST', '/api/prefs', b)).status, 400);
  for (const b of [{ heatOff: 9999, price: 1 }, { heatOff: 30, price: -1 }, { heatOff: 30, price: 'x' }]) assert.equal((await api('POST', '/api/prefs', b)).status, 400);
});

test('server mode: nothing works without signing in, and only the log gives the first password away', async () => {
  const log = [], real = console.log;
  const web = async (method, url, body, headers) => {
    const r = await fetch(webBase + url, { method, headers: { 'X-Print-Bench': '1', ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, cookie: r.headers.get('set-cookie'), body: await r.json().catch(() => null) };
  };
  console.log = x => log.push(x);
  let me; try { me = (await web('GET', '/api/me')).body; await web('GET', '/api/me'); } finally { console.log = real; }
  assert.deepEqual(me, { local: false, web: true, admin: false, signedIn: false, setup: true });
  assert.equal(log.length, 1); const code = /code: (\S+)/.exec(log[0])[1];
  assert.ok(!JSON.stringify(me).includes(code));
  for (const [a, b] of [['GET', '/api/events'], ['GET', '/api/setup'], ['GET', `/api/printers/${X1}/camera`], ['POST', '/api/printers'], ['POST', '/api/printers/find'], ['POST', '/api/setup/password'], ['DELETE', `/api/printers/${X1}`]]) assert.equal((await web(a, b, a === 'POST' ? {} : undefined)).status, 401, b);

  assert.equal((await web('POST', '/api/first', { code: 'WRONG-CODES', password: 'correct horse' })).status, 401);
  assert.equal(app.access.hasPassword, false);
  assert.equal((await far('POST', '/api/first', { code, password: 'correct horse' })).status, 401); // only on the server's own address
  assert.equal((await web('POST', '/api/first', { code, password: 'short' })).status, 400);
  const one = await web('POST', '/api/first', { code: code.toLowerCase(), password: 'correct horse' });
  assert.equal(one.status, 200); assert.match(one.cookie, /^print-bench=/); assert.ok(!/Secure/.test(one.cookie)); assert.match(one.cookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await web('POST', '/api/first', { code, password: 'another one!' })).status, 409);

  const as = { Cookie: one.cookie.split(';')[0] };
  assert.equal((await web('GET', '/api/me', undefined, as)).body.admin, true);
  assert.equal((await web('POST', `/api/printers/${U1}`, { name: 'U1', host: '127.0.0.1' }, as)).status, 200); await online(U1);
  assert.equal((await web('POST', `/api/printers/${U1}`, { name: 'U1', host: '127.0.0.1' }, { ...as, 'X-Print-Bench': '' })).status, 403);
  // A saved access code never goes to an address someone typed in without it.
  assert.match((await web('POST', `/api/printers/${X1}`, { name: 'X1C', host: '10.9.9.9', serial: 'X1TEST' }, as)).body.error, /access code again/);
  assert.equal(m.printer(X1).host, '127.0.0.1');
  for (const u of ['/api/setup/phone', '/api/setup/autostart']) assert.equal((await web('POST', u, { on: true }, as)).status, 404);

  const tls = await web('POST', '/api/signin', { password: 'correct horse' }, { 'X-Forwarded-Proto': 'https' });
  assert.match(tls.cookie, /^__Host-print-bench=.*Secure/);
  const setup = (await web('GET', '/api/setup', undefined, as)).body;
  assert.equal(setup.https, false); assert.equal(setup.url, webBase); assert.equal(setup.sessions.filter(s => s.me).length, 1);

  assert.equal((await web('POST', '/api/setup/password', { password: 'brand new pass' }, as)).status, 401);
  assert.equal((await web('POST', '/api/setup/password', { current: 'correct horse', password: 'brand new pass' }, as)).status, 200);
  assert.equal((await web('GET', '/api/me', undefined, as)).body.signedIn, false);
  app.access.forgetPassword();
});

test('finding printers: skips Docker networks and can be told the home network', async () => {
  const at = address => [{ family: 'IPv4', address }];
  assert.deepEqual(homeAddresses({ docker0: at('172.17.0.1'), 'br-12ab': at('172.18.0.1'), eth0: at('192.168.1.5') }), ['192.168.1.5']);
  const seen = [], real = net.connect; net.connect = o => { seen.push(o.host); return real.call(net, { host: '127.0.0.1', port: 1 }); };
  try { await findPrinters({ listenMs: 1, ports: [], addresses: ['172.20.0.2'], network: '192.168.7.0/24' }); } finally { net.connect = real; }
  assert.equal(seen.length, 254); assert.ok(seen.every(h => h.startsWith('192.168.7.')));
});

test('phone access: needs the password, can be revoked, and cannot change setup', async () => {
  assert.equal((await far('GET', '/api/events')).status, 401);
  assert.equal((await far('GET', `/api/printers/${X1}/camera`)).status, 401);
  assert.equal((await far('POST', `/api/printers/${X1}/control`, { action: 'stop' })).status, 401);
  assert.match((await api('POST', '/api/setup/phone', { on: true })).body.error, /password first/);
  assert.equal((await api('POST', '/api/setup/password', { password: 'short' })).status, 400);
  assert.equal((await api('POST', '/api/setup/password', { password: 'correct horse' })).status, 200);
  assert.ok(!JSON.stringify(m.db.all('SELECT * FROM settings')).includes('correct horse'));
  assert.equal((await api('POST', '/api/setup/phone', { on: true })).status, 200);
  assert.deepEqual(shared.last, ['serve', '--bg', '8486']);
  const setup = (await api('GET', '/api/setup')).body;
  assert.equal(setup.phone.url, 'https://pc.tail1.ts.net'); assert.match(setup.qr, /^data:image\/svg/);

  assert.equal((await far('POST', '/api/signin', { password: 'nope' })).status, 401);
  const { cookie: raw } = await far('POST', '/api/signin', { password: 'correct horse' });
  assert.match(raw, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = raw.split(';')[0];
  assert.equal((await far('GET', '/api/me', undefined, cookie)).body.signedIn, true);
  assert.equal((await far('POST', `/api/printers/${X1}/control`, { action: 'light', value: false }, cookie)).status, 200);
  for (const [meth, u, b] of [['POST', '/api/printers/' + X1, { host: 'evil' }], ['DELETE', '/api/printers/' + X1], ['POST', '/api/setup/password', { password: 'another one' }], ['POST', '/api/setup/phone', { on: false }], ['POST', '/api/setup/autostart', { on: true }], ['POST', '/api/printers/find', {}], ['POST', `/api/printers/${X1}/check`, {}], ['GET', '/api/hooks'], ['POST', '/api/hooks', { url: 'https://evil.example' }]]) {
    assert.equal((await far(meth, u, b, cookie)).status, 403, u);
  }
  assert.equal((await far('GET', '/api/setup', undefined, cookie)).body.sessions, undefined);
  const [s] = (await api('GET', '/api/setup')).body.sessions;
  assert.equal(s.name, 'iPhone, Safari');
  await api('DELETE', `/api/sessions/${s.id}`);
  assert.equal((await far('GET', '/api/me', undefined, cookie)).body.signedIn, false);
});

test('repeated wrong passwords are locked out, even sent all at once', async () => {
  const tries = await Promise.all([...Array(12)].map(() => far('POST', '/api/signin', { password: 'guess' })));
  assert.ok(tries.filter(t => t.status === 401).length <= 5);
  assert.equal((await far('POST', '/api/signin', { password: 'correct horse' })).status, 429);
});

test('alert delivery: only to real services, by choice, and gone devices are dropped', async () => {
  const keys = { p256dh: 'a', auth: 'b' }, url = n => `https://web.push.apple.com/${n}`;
  assert.equal((await api('POST', '/api/alerts', { sub: { endpoint: 'https://192.168.1.1/x', keys }, kinds: ['done'] })).status, 400);
  assert.equal((await api('POST', '/api/alerts', { sub: { endpoint: url(1), keys }, kinds: ['done', 'problem'] })).status, 200);
  await api('POST', '/api/alerts', { sub: { endpoint: url(2), keys }, kinds: ['problem'] });
  sent.length = 0;
  await app.push.send('done', 'T', 'B', X1);
  assert.deepEqual(sent.map(x => x[0]), [url(1)]);
  assert.equal((await api('POST', '/api/alerts/test', { endpoint: url(2) })).status, 200);
  const gone = new Push(m.db, app.access, async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); });
  await gone.send('problem', 'T', 'B');
  assert.equal(m.db.all('SELECT * FROM pushes').length, 0);
});

test('real alert encryption works', async () => {
  const { createECDH, randomBytes } = await import('node:crypto'), webpush = await import('web-push');
  const e = createECDH('prime256v1'); e.generateKeys();
  const d = webpush.generateRequestDetails({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }, 'secret words',
    { vapidDetails: { subject: 'mailto:alerts@example.com', ...app.push.keys } });
  assert.match(d.headers.Authorization, /^vapid/); assert.ok(!d.body.includes('secret words'));
});

test('Tailscale: leaves other shared things alone and passes on its instructions', async () => {
  const t = (serve, fail) => new Tailscale(8486, async a => {
    if (a[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'pc.ts.net.' } });
    if (a[1] === 'status') return JSON.stringify(serve);
    throw Object.assign(new Error('x'), { stderr: fail });
  });
  const web = proxy => ({ Web: { 'pc.ts.net:443': { Handlers: { '/': { Proxy: proxy } } } } });
  await assert.rejects(t(web('http://127.0.0.1:3000')).turnOn(), /left alone/);
  await assert.rejects(t({}, 'visit https://login.tailscale.com/f/serve?node=1 to').turnOn(), e => e.link === 'https://login.tailscale.com/f/serve?node=1');
  await assert.rejects(t({}, 'access denied').turnOn(), e => e.command === 'tailscale serve --bg 8486');
  assert.equal((await t({ ...web('http://127.0.0.1:8486'), AllowFunnel: { 'pc.ts.net:443': true } }).status()).public, true);
  assert.deepEqual(await new Tailscale(1, async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }).status(), { installed: false, running: false });
});

test('start with Windows writes and removes its own file only', async () => {
  await api('POST', '/api/setup/autostart', { on: true });
  const f = path.join(dir, 'Print Bench.cmd');
  assert.match(fs.readFileSync(f, 'utf8'), /100%% mine.*Start Print Bench\.cmd" quiet/);
  assert.equal((await api('GET', '/api/setup')).body.autostart, true);
  await api('POST', '/api/setup/autostart', { on: false });
  assert.ok(!fs.existsSync(f));
});

test('tags: kept tidy, and a print for a tag only goes to printers with it', async () => {
  const post = (u, b = {}) => api('POST', u, b), tags = id => m.snapshot().printers.find(p => p.id === id).tags;
  assert.equal((await post(`/api/printers/${X1}/tags`, { tags: [' Garage ', 'garage', '', '0.6, mm'] })).status, 200);
  assert.deepEqual(tags(X1), ['Garage', '0.6 mm']); assert.deepEqual(tags(U1), []);
  assert.equal((await post(`/api/printers/${X1}/tags`, { tags: [...Array(11)].map((_, i) => `t${i}`) })).status, 400);
  await post('/api/jobs', { fileId: x1File, plate: 1, tag: 'Office' });
  const w = m.snapshot().waiting.at(-1); assert.equal(w.tag, 'Office');
  assert.match((await post(`/api/queue/${w.id}/assign`, { printerId: X1 })).body.error, /tagged Office/);
  await post(`/api/queue/${w.id}`, { copies: 1, tag: 'garage' });
  const { status, body } = await post(`/api/queue/${w.id}/assign`, { printerId: X1 }); assert.equal(status, 200);
  await api('DELETE', `/api/jobs/${body.job}`); await post(`/api/printers/${X1}/tags`, { tags: [] });
});

test('one file on several printers: each bed counts by itself, and a refusal leaves nothing behind', async () => {
  const post = b => api('POST', '/api/jobs/many', { fileId: x1File, plate: 1, ...b }), n = () => m.db.get('SELECT COUNT(*) AS n FROM jobs').n, before = n(), commands = x1.commands.length;
  for (const printers of [undefined, [], [{ id: X1 }, { id: X1 }]]) assert.equal((await post({ printers })).status, 400);
  assert.equal((await post({ printers: [{ id: 999 }] })).status, 404);
  const no = (await post({ printers: [{ id: X1, mapping: {} }, { id: U1, mapping: {}, bed: true }] })).body;
  assert.deepEqual(no.started, []); assert.equal(no.failed.length, 2); assert.match(no.failed[1].error, /needs a \.gcode file/);
  assert.equal(n(), before); assert.equal(x1.commands.length, commands);
  const asked = [], real = m.startJob; m.startJob = (id, c) => { asked.push([m.job(id).printer_id, c]); return Promise.resolve(); };
  try { assert.deepEqual((await post({ printers: [{ id: X1, mapping: { 1: 0 }, bed: true }] })).body, { started: ['X1C'], failed: [] }); } finally { m.startJob = real; }
  assert.deepEqual(asked, [[X1, { mapping: { 1: 0 }, confirm: ['bed'] }]]);
  m.db.run('DELETE FROM jobs WHERE id = (SELECT MAX(id) FROM jobs)');
});

test('requests: someone who may only ask waits for a yes, and can do nothing else', async () => {
  await app.access.setPassword('owner password');
  const call = async (cookie, method, url, body) => { const r = await fetch(webBase + url, { method, headers: { 'X-Print-Bench': '1', ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) }); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], body: await r.json().catch(() => null) }; };
  const enter = async (person, password) => (await call(null, 'POST', '/api/signin', { person, password })).cookie;
  Object.assign(app.access, { fails: 0, lockedUntil: 0 }); // left over from the test before
  for (const [name, role] of [['Ada', 'member'], ['Ben', 'member'], ['Cy', 'operator']]) await app.access.savePerson({ name, role, password: `${name} password` });
  const [ada, ben, cy] = await Promise.all(['Ada', 'Ben', 'Cy'].map(n => enter(n, `${n} password`)));
  alerts.length = 0;
  assert.equal((await call(ada, 'POST', '/api/jobs', { fileId: x1File, plate: 1, copies: 2, printerId: X1, note: 'Blue please', tag: 'x' })).status, 200);
  const [ask] = m.snapshot().asks; assert.deepEqual([ask.asked, ask.copies, ask.approved, ask.tag], ['Ada', 2, 0, '']);
  assert.ok(!m.snapshot().waiting.some(w => w.id === ask.id)); assert.ok(!m.snapshot().jobs.some(j => j.file_id === x1File && j.status === 'queued')); // the printer she named is ignored
  assert.deepEqual(alerts.map(a => a.slice(0, 2)), [['ask', 'Ada asks for a print']]);

  // Every way around it is closed, including anything that does not exist yet.
  for (const [a, u] of [['POST', `/api/asks/${ask.id}`], ['POST', `/api/queue/${ask.id}`], ['POST', `/api/queue/${ask.id}/assign`], ['DELETE', `/api/queue/${ask.id}`], ['POST', '/api/jobs/many'], ['POST', '/api/jobs/1/start'], ['POST', `/api/printers/${X1}/control`], ['POST', '/api/printers/all'], ['POST', `/api/printers/${X1}/tags`], ['DELETE', `/api/files/${x1File}`], ['POST', `/api/files/${x1File}`], ['POST', '/api/spools'], ['POST', '/api/projects'], ['POST', '/api/prefs'], ['POST', '/api/something/new'], ['GET', '/api/people']])
    assert.equal((await call(ada, a, u, a === 'POST' ? { yes: true } : undefined)).status, 403, `${a} ${u}`);
  assert.equal((await call(ben, 'DELETE', `/api/asks/${ask.id}`)).status, 403); // not his
  assert.equal((await api('POST', `/api/queue/${ask.id}/assign`, { printerId: X1 })).status, 409); // not approved, whoever tries

  assert.equal((await call(cy, 'POST', `/api/asks/${ask.id}`, { yes: false, answer: 'Out of blue' })).status, 200);
  assert.deepEqual([m.snapshot().asks[0].approved, m.snapshot().asks[0].answer], [-1, 'Out of blue']);
  assert.equal((await call(cy, 'POST', `/api/asks/${ask.id}`, { yes: true })).status, 200); // changed their mind
  const w = m.snapshot().waiting.find(x => x.id === ask.id); assert.ok(w); assert.equal(m.snapshot().asks.length, 0);
  assert.equal((await call(ada, 'DELETE', `/api/asks/${ask.id}`)).status, 403); // it is in the queue now
  const { job } = (await api('POST', `/api/queue/${w.id}/assign`, { printerId: X1 })).body; assert.equal(m.job(job).asked, 'Ada');
  await api('POST', `/api/jobs/${job}/release`); const back = m.snapshot().waiting.find(x => x.asked === 'Ada'); assert.equal(back.copies, 2);
  await api('DELETE', `/api/queue/${back.id}`);
  await call(ben, 'POST', '/api/jobs', { fileId: x1File, plate: 1 });
  assert.equal((await call(ben, 'DELETE', `/api/asks/${m.snapshot().asks[0].id}`)).status, 200); assert.equal(m.snapshot().asks.length, 0);
  for (const p of app.access.people()) app.access.removePerson(p.id);
  app.access.forgetPassword();
});

test('heat presets are checked and saved, and a box of spools is added at once', async () => {
  const set = presets => api('POST', '/api/prefs', { presets }), kept = m.prefs.presets;
  assert.equal((await set([['TPU', 230, 45]])).status, 200); assert.deepEqual(m.snapshot().prefs.presets, [['TPU', 230, 45]]);
  for (const bad of ['x', [null], [['', 200, 60]], [['A', 900, 60]], [['A', 200, 300]], [['A', '200', 60]], [...Array(11)].map(() => ['A', 200, 60])]) assert.equal((await set(bad)).status, 400);
  await set(kept);
  const box = { name: 'Box of red', material: 'PLA', color: '#FF0000', total: 1000, remaining: 1000, printerId: U1, slot: 3 }, mine = () => m.snapshot().spools.filter(s => s.name === 'Box of red');
  for (const count of [0, 21, 1.5]) assert.equal((await api('POST', '/api/spools', { ...box, count })).status, 400);
  assert.equal(mine().length, 0);
  assert.equal((await api('POST', '/api/spools', { ...box, count: 4 })).status, 200);
  assert.deepEqual(mine().map(s => s.slot).sort(), [3, null, null, null]);
  for (const s of mine()) await api('DELETE', `/api/spools/${s.id}`);
});

test('alerts follow a print from its start, once each, and say when drying ends', () => {
  const out = [], w = new Watcher((...a) => out.push(a)), p = { id: 1, name: 'P' }, st = (state, o) => { out.length = 0; w.update(p, { online: true, state, jobName: 'a.gcode', errors: [], ...o }); return out.map(x => x[0]); };
  assert.deepEqual(st('idle', { layer: 200, progress: 100 }), []);
  assert.deepEqual(st('preparing', { layer: 200, progress: 100 }), ['start']);
  assert.deepEqual(st('printing', { layer: 200, progress: 100 }), []); // still the last print's numbers
  assert.deepEqual(st('printing', { layer: 1, progress: 0 }), []);
  assert.deepEqual(st('printing', { layer: 2, progress: 1 }), ['layer']);
  assert.deepEqual(st('printing', { layer: 60, progress: 52, remaining: 5400 }), ['progress']); assert.match(out[0][1], /52%/); assert.match(out[0][2], /1 h 30 min/);
  st('paused', { layer: 60, progress: 52 });
  assert.deepEqual(st('printing', { layer: 61, progress: 53 }), []); // carrying on is not a new print
  assert.deepEqual(st('finished', { layer: 100, progress: 100 }), ['done']);
  const dry = left => ({ dryers: [{ name: 'AMS B', left }] });
  st('idle', dry(700)); assert.deepEqual(st('idle', dry(0)), ['done']); assert.match(out[0][1], /stopped early/);
  st('idle', dry(2)); st('idle', dry(0)); assert.match(out[0][1], /drying is done/);
  w.close();
  // Started while a print is already running: no news about what came before.
  const later = [], v = new Watcher((...a) => later.push(a)); v.update(p, { online: true, state: 'printing', layer: 80, progress: 60, errors: [] }); v.update(p, { online: true, state: 'printing', layer: 81, progress: 61, errors: [] });
  assert.equal(later.length, 0); v.close();
});

test('each device chooses its printers and quiet hours, and problems always get through', async () => {
  const at = h => new Date(Date.UTC(2026, 0, 5, h)), night = { from: 22, to: 7, tz: 'UTC' };
  assert.deepEqual([21, 22, 3, 7].map(h => isQuiet(night, at(h))), [false, true, true, false]);
  assert.equal(isQuiet({ from: 22, to: 7, tz: 'America/Chicago' }, at(5)), true); assert.equal(isQuiet(null), false);
  const keys = { p256dh: 'a', auth: 'b' }, sub = { endpoint: 'https://web.push.apple.com/opt', keys }, set = options => api('POST', '/api/alerts', { sub, kinds: ['done', 'problem', 'progress'], options });
  for (const quiet of [{ from: 1, to: 1, tz: 'UTC' }, { from: 1, to: 25, tz: 'UTC' }, { from: 1, to: 2, tz: 'Mars/Base' }]) assert.equal((await set({ quiet })).status, 400);
  const h = new Date().getUTCHours(), quiet = { from: h, to: (h + 2) % 24, tz: 'UTC' };
  assert.equal((await set({ printers: [X1], quiet })).status, 200);
  assert.deepEqual((await api('GET', `/api/setup?endpoint=${encodeURIComponent(sub.endpoint)}`)).body.alerts.options, { printers: [X1], quiet });
  const got = async (...a) => { sent.length = 0; await app.push.send(...a); return sent.map(x => x[1]); };
  assert.equal((await got('done', 'T', 'B', U1)).length, 0);
  assert.equal((await got('done', 'T', 'B', X1))[0].silent, true);
  assert.equal((await got('problem', 'T', 'B', X1))[0].silent, false);
  await set({}); assert.equal((await got('done', 'T', 'B', U1))[0].silent, false); assert.equal((await got('progress', 'T', 'B', U1))[0].silent, true);

  // A real alert brings a picture that a phone can open without signing in, but nobody can guess.
  sent.length = 0; m.emit('alert', 'problem', 'X1C needs you', 'Test', X1);
  await until(() => sent.length, 'the alert with a picture');
  const { image } = sent[0][1]; assert.match(image, /^\/shot\/[0-9a-f-]{36}\.jpg$/);
  const pic = await fetch(webBase + image); assert.equal(pic.status, 200); assert.equal(pic.headers.get('content-type'), 'image/jpeg'); assert.equal(Buffer.from(await pic.arrayBuffer()).readUInt16BE(0), 0xFFD8);
  assert.equal((await fetch(webBase + '/shot/00000000-0000-0000-0000-000000000000.jpg')).status, 404);
  await api('POST', '/api/alerts/off', { endpoint: sub.endpoint });
});

test('ntfy messages go to the server with the topic inside, and open the right printer', async () => {
  const out = [], hooks = new Hooks(m.db, async (url, body) => { out.push([url, JSON.parse(body)]); return { ok: true }; }, () => 'https://print-bench.x.ts.net');
  assert.throws(() => hooks.add({ name: 'N', style: 'ntfy', url: 'https://ntfy.sh/', kinds: ['done'] }), /ntfy address/);
  hooks.add({ name: 'N', style: 'ntfy', url: 'https://ntfy.sh/my-topic', kinds: ['problem'] });
  await hooks.send('problem', 'H2C stopped', 'Why', 2);
  const mine = out.find(x => x[0] === 'https://ntfy.sh/');
  assert.deepEqual(mine[1], { topic: 'my-topic', title: 'H2C stopped', message: 'Why', priority: 5, tags: ['warning'], click: 'https://print-bench.x.ts.net/#printer/2' });
  hooks.remove(hooks.list().find(h => h.style === 'ntfy').id);
});

test('drying: only where the AMS can, only at a temperature the loaded filament stands, never during a print', async () => {
  assert.deepEqual(['PLA Matte', 'PLA-CF', 'PA6-CF', 'PETG HF', 'PET-CF', 'Odd', ''].map(dryKind), ['PLA', 'PLA', 'PA', 'PETG', 'PETG', 'PLA', 'PLA']);
  const unit = (o, fun2 = '20') => readDryers({ fun2, ams: { ams: [{ id: '1', info: '3', dry_time: 0, dry_sf_reason: [], tray: [{ id: '0', tray_type: 'ABS' }, { id: '1' }], ...o }] } });
  assert.equal(unit({}, '0').length, 0); assert.equal(unit({ info: '1001' }).length, 0); // a plain AMS
  assert.equal(unit({})[0].name, 'AMS B'); assert.ok(unit({})[0].kinds.includes('PC')); assert.equal(unit({})[0].best, 'ABS');
  assert.deepEqual(unit({ tray: [{ id: '0', tray_type: 'ABS' }, { id: '1', tray_type: 'PLA Silk' }] })[0].kinds, ['PLA', 'TPU']);
  assert.deepEqual(unit({ tray: [{ id: '0', tray_type: 'ABS' }, { id: '1', state: 11 }] })[0].kinds, ['PLA', 'TPU']); // something is there, but the printer can't say what
  assert.equal(unit({ tray: [{ id: '0', state: 0 }] })[0].empty, true);
  assert.match(unit({ dry_sf_reason: [8] })[0].cant[0], /power adapter/);
  const zones = unit({ id: '32', info: '6', zone_info: [{ zone_id: 0, zone_slots: [5, 7], dry_time: 90 }, { zone_id: 1, zone_slots: [0, 1, 2], dry_time: 0 }] });
  assert.deepEqual(zones.map(z => [z.name, z.left, z.zone]), [['AMS slots 6 and 8', 90, 0]]);

  x1.push({ gcode_state: 'IDLE', hms: [], print_error: 0, fun2: '20', ams: { ams: [{ id: '0', info: '3', dry_time: 0, dry_sf_reason: [] }] } });
  const d = () => m.drivers.get(X1).status, go = value => api('POST', `/api/printers/${X1}/control`, { action: 'dry', value }), last = () => x1.commands.filter(c => c.command === 'ams_filament_drying').at(-1);
  await until(() => d().state === 'idle' && d().dryers.length === 1, 'the dryer');
  assert.equal((await go({ unit: 0, zone: 0, kind: 'ABS', hours: 8 })).status, 400); // PLA is loaded
  assert.equal((await go({ unit: 0, zone: 0, kind: 'PLA', hours: 500 })).status, 400);
  assert.equal((await go({ unit: 4, zone: 0, kind: 'PLA', hours: 8 })).status, 409);
  assert.equal(last(), undefined);
  assert.equal((await go({ unit: 0, zone: 0, kind: 'PLA', hours: 8 })).status, 200);
  const { sequence_id: n, ...sentOut } = last();
  assert.deepEqual(sentOut, { command: 'ams_filament_drying', ams_id: 0, zone_id: 0, mode: 1, filament: 'PLA', temp: 45, duration: 8, humidity: 0, rotate_tray: false, cooling_temp: 50, close_power_conflict: false });
  x1.push({ ams: { ams: [{ id: '0', dry_time: 480 }] } }); await until(() => d().dryers[0].left === 480, 'drying');
  assert.equal((await go({ unit: 0, zone: 0, kind: 'PLA', hours: 8 })).status, 409);
  assert.equal((await go({ unit: 0, zone: 0 })).status, 200); assert.equal(last().mode, 0);
  x1.push({ gcode_state: 'RUNNING', ams: { ams: [{ id: '0', dry_time: 0 }] } }); await until(() => d().state === 'printing', 'printing');
  const before = x1.commands.length; assert.equal((await go({ unit: 0, zone: 0, kind: 'PLA', hours: 8 })).status, 409); assert.equal(x1.commands.length, before);
  x1.push({ gcode_state: 'IDLE', fun2: '0' });
});

test('an alert on the phone: picture, sound, where a tap leads, and the Pause button', async () => {
  const on = {}, shown = [], opened = [], calls = []; let windows = [], reply = { ok: true };
  const self = { addEventListener: (k, fn) => { on[k] = fn; }, skipWaiting() {}, location: { origin: 'https://x' }, registration: { showNotification: async (title, o) => { shown.push({ title, ...o }); } }, clients: { matchAll: async () => windows, openWindow: async u => opened.push(u), claim() {} } };
  const { runInNewContext } = await import('node:vm');
  runInNewContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, caches: {}, URL, Response, addEventListener: self.addEventListener, clients: self.clients, registration: self.registration, fetch: async (u, o) => { calls.push([u, o]); if (!reply) throw new Error('offline'); return reply; } });
  const fire = async (kind, e) => { let p; on[kind]({ ...e, waitUntil: x => { p = x; } }); await p; }, push = m => fire('push', { data: { json: () => m } });
  await push({ kind: 'problem', title: 'H2C paused', body: 'Why', printerId: 2, image: '/shot/a.jpg', pause: true, silent: false });
  assert.deepEqual([shown[0].tag, shown[0].image, shown[0].silent, shown[0].renotify, shown[0].actions[0].action], ['problem-2', '/shot/a.jpg', false, true, 'pause']);
  await push({ kind: 'progress', title: 'H2C is at 50%', body: '', printerId: 2, pause: true, silent: true });
  assert.deepEqual([shown[1].tag, shown[1].silent, shown[1].renotify, shown[1].actions.length], ['printer-2', true, false, 0]);
  const tap = action => fire('notificationclick', { action, notification: { data: shown[0].data, close() {} } });
  await tap(''); assert.deepEqual(opened, ['/#printer/2']);
  const told = []; windows = [{ postMessage: x => told.push(x.go), focus: async () => {} }]; await tap('look'); assert.deepEqual(told, ['printer/2']); assert.equal(calls.length, 0);
  await tap('pause'); assert.equal(calls[0][0], '/api/printers/2/control'); assert.deepEqual(JSON.parse(calls[0][1].body), { action: 'pause' }); assert.match(shown.at(-1).body, /is paused/);
  reply = { ok: false, json: async () => ({ error: 'Nothing is printing.' }) }; await tap('pause'); assert.equal(shown.at(-1).body, 'Nothing is printing.');
  reply = null; await tap('pause'); assert.match(shown.at(-1).body, /nothing was paused/);
});

// ---- starting on printers with a rack of hotends, and what else their own app could do
const H2 = [{ filaments: [{ id: 1, type: 'ABS', color: '#222222', g: 20, groups: '1' }, { id: 2, type: 'PLA', color: '#7CB342', g: 5, groups: '0' }], nozzles: [[0, 'left'], [1, 'right']] }];
async function rack(model, name, plates, frame = {}) {
  const at = path.join(dir, name), sim = await bambuSim({ serial: 'R' + name.toUpperCase(), secret: 'abcd', frame: { ...FRAMES[model], gcode_state: 'IDLE', subtask_name: '', ...frame }, uploads: at });
  const man = new Manager({ dataDir: path.join(dir, name + '-data'), driverOptions: { bambu: { mqttPort: sim.mqttPort, ftpPort: sim.ftpPort, ackMs: 400 } } });
  const pid = man.savePrinter({ model, name, host: '127.0.0.1', serial: 'R' + name.toUpperCase(), secret: 'abcd' }), file = path.join(dir, name + '.up');
  await until(() => man.drivers.get(pid).status.online, 'online');
  await make3mf(file, { model: model === 'h3c' ? 'Bambu Lab H3C' : 'Bambu Lab H2C', plates });
  const fid = await man.addFile(file, name + '.gcode.3mf');
  man.enqueue({ fileId: fid, printerId: pid, plate: 1 });
  return { sim, man, pid, at, job: () => man.db.get('SELECT * FROM jobs ORDER BY id LIMIT 1'), go: (mapping, more) => man.startJob(1, { mapping, confirm: ['bed'], ...more }), end: () => { man.close(); sim.close(); } };
}

test('H2C: asks the printer for its nozzles and starts with exactly that answer', async () => {
  const r = await rack('h2c', 'h2go', H2);
  await r.go({ 1: 0, 2: 4 });
  const [ask, start] = r.sim.commands;
  assert.equal(ask.command, 'get_auto_nozzle_mapping');
  assert.deepEqual(ask.fila_info.map(f => [f.id, f.direction, f.group, f.nozzle_d, f.nozzle_v]), [[1, 2, 1, '0.40', 'Standard'], [2, 1, 0, '0.40', 'Standard']]);
  assert.deepEqual([ask.ams_mapping.length, ask.ams_mapping[1], ask.ams_mapping[2], ask.ams_mapping[0]], [33, 0, 256, 65535]);
  assert.ok(ask.nozzle_info.some(n => n.pos === 16) && !ask.nozzle_info.some(n => n.pos === 0), 'the one on the head is named by its place in the rack');
  assert.equal(start.command, 'project_file');
  assert.deepEqual([start.nozzle_mapping, start.ams_mapping.slice(0, 2), start.ams_mapping2.slice(0, 2), start.nozzle_offset_cali], [[16, 1], [0, 4], [{ ams_id: 0, slot_id: 0 }, { ams_id: 1, slot_id: 0 }], 2]);
  await until(() => r.job().status === 'printing', 'H2C print');
  r.end();
});

test('H2C: never starts when the printer gives no answer, a refusal or a wrong one', async () => {
  for (const [name, set] of [['h2mute', s => { s.nozzles = () => null; }], ['h2bad', s => { s.nozzles = () => ({ mapping: [1, 1] }); }], ['h2gone', s => { s.nozzles = () => ({ mapping: [30, 1] }); }], ['h2other', s => { s.nozzles = () => ({ version: 1, mapping: [16, 1] }); }], ['h2no', s => { s.refuse = 'busy'; }]]) {
    const r = await rack('h2c', name, H2); set(r.sim);
    await r.go({ 1: 0, 2: 4 });
    assert.equal(r.job().status, 'sent', name);
    assert.match(r.job().note, /nozzle/i);
    assert.ok(!r.sim.commands.some(c => c.command === 'project_file'), name);
    r.end();
  }
});

test('H2C and H3C: a spool on the wrong side, a wrong nozzle size and a missing stick are refused before sending', async () => {
  const r = await rack('h2c', 'h2side', H2);
  await assert.rejects(r.man.checkNozzles(1, { mapping: { 1: 4, 2: 0 }, confirm: ['bed', 'material'] }), /right nozzle, but B1 only reaches the left one/);
  await r.go({ 1: 4, 2: 0 }, { confirm: ['bed', 'material'] });
  assert.equal(r.job().status, 'queued'); assert.equal(r.sim.commands.length, 0); assert.ok(!fs.readdirSync(r.at).length);
  r.sim.push({ sdcard: false });
  await until(() => r.man.drivers.get(r.pid).status.noStick, 'no stick');
  assert.throws(() => r.man.checkStart(1, { mapping: { 1: 0, 2: 4 }, confirm: ['bed'] }), /no USB stick/);
  r.end();
  const big = await rack('h3c', 'h3size', [{ filaments: [{ id: 1, type: 'PLA', color: '#E53935', g: 5, groups: '0' }], nozzles: [[0, 'right', '0.6']] }]);
  await assert.rejects(big.man.checkNozzles(1, { mapping: { 1: 28 }, confirm: ['bed'] }), /0.6 mm nozzle, but AMS 1 feeds hotend 1, which is 0.4 mm/);
  big.end();
});

test('H3C: each spool has its own hotend, so nothing is asked', async () => {
  const r = await rack('h3c', 'h3go', [{ filaments: [{ id: 1, type: 'PLA', color: '#E53935', g: 5, groups: '0' }, { id: 2, type: 'TPU', color: '#212121', g: 5, groups: '1' }], nozzles: [[0, 'right'], [1, 'right']] }]);
  await r.go({ 1: 28, 2: 33 });
  assert.deepEqual(r.sim.commands.map(c => c.command), ['project_file']);
  const [c] = r.sim.commands;
  assert.deepEqual([c.ams_mapping.slice(0, 2), c.ams_mapping2.slice(0, 2), c.use_ams, 'nozzle_mapping' in c], [[28, 33], [{ ams_id: 32, slot_id: 0 }, { ams_id: 32, slot_id: 5 }], true, false]);
  r.end();
});

test('files that let the printer arrange filaments ask by group', async () => {
  const f = path.join(dir, 'dyn.3mf');
  await make3mf(f, { plates: [{ dynamic: true, nozzles: [[0, 'left'], [1, 'right'], [2, 'right', '0.4', 'TPU High Flow']], filaments: [{ id: 1, type: 'PLA', color: '#222222', g: 1, groups: '0,1' }, { id: 2, type: 'TPU', color: '#222222', g: 1, groups: '2' }] }] });
  const plan = await startPlan(f, 1), data = structuredClone(FRAMES.h2c);
  data.device.nozzle.info.find(n => n.id === 18).type = 'HU01';
  assert.deepEqual([plan.dynamic, plan.order, plan.filaments[0].groups], [true, [1, 2], [0, 1]]);
  assert.deepEqual(nozzleRequest(data, 'h2c', plan, { 1: 0, 2: 1 }).group_info, [{ id: 0, ext: 1, dia: 0.4, vol: 'Standard' }, { id: 1, ext: 2, dia: 0.4, vol: 'Standard' }, { id: 2, ext: 2, dia: 0.4, vol: 'TPU Flow' }]);
  assert.deepEqual(checkAnswer(data, 'h2c', plan, {}, { version: 1, mapping: [1, 17, 18] }), [1, 17, 18]);
  assert.throws(() => checkAnswer(data, 'h2c', plan, {}, { version: 1, mapping: [1, 18, 18] }), NotStarted);
  assert.throws(() => checkAnswer(data, 'h2c', plan, {}, { mapping: [1, 17, 18] }), NotStarted);
  assert.deepEqual(sidesOf({ aux: '22000004', ams: { ams: [{ id: '0', info: '11001E01' }] } }, 2), ['left', 'right']);
  assert.deepEqual(sidesOf({ aux: '2000004', ams: { ams: [{ id: '0', info: '11001E01' }] } }, 2), []);
});

test("the printer's own timelapses are listed and passed on unchanged", async () => {
  const r = await rack('h2c', 'h2film', H2), clip2 = Buffer.alloc(300000, 7);
  const a = createApp(r.man, { tailscale: new Tailscale(1, async () => '{}') }); await new Promise(ok => a.local.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${a.local.address().port}/api/printers/${r.pid}`;
  assert.deepEqual((await (await fetch(base + '/tapes')).json()).tapes, []);
  fs.mkdirSync(path.join(r.at, 'timelapse')); fs.writeFileSync(path.join(r.at, 'timelapse', 'video 1.mp4'), clip2); fs.writeFileSync(path.join(r.at, 'timelapse', 'notes.txt'), 'x'); fs.writeFileSync(path.join(r.at, 'secret.mp4'), 'x');
  const { tapes } = await (await fetch(base + '/tapes')).json();
  assert.deepEqual(tapes.map(t => [t.name, t.size]), [['video 1.mp4', 300000]]);
  const got = await fetch(base + '/tape?name=video%201.mp4');
  assert.equal(got.headers.get('content-length'), '300000'); assert.ok(Buffer.from(await got.arrayBuffer()).equals(clip2));
  assert.equal((await fetch(base + '/tape?name=..%2Fsecret.mp4')).status, 400);
  assert.equal((await fetch(base + '/tape?name=gone.mp4')).status, 502);
  assert.equal((await fetch(base + '/tapes')).status, 200, 'a failed one does not block the next');
  a.local.close(); r.end();
});

test('firmware: only what the printer offers is installed, only when free, and prints wait for it', async () => {
  const r = await rack('h2c', 'h2fw', H2), st = () => r.man.drivers.get(r.pid).status;
  await assert.rejects(r.man.installUpdate(r.pid, 'update'), /not offering an update/);
  r.sim.push({ upgrade_state: { new_version_state: 1, ota_new_version_number: '01.04.00.00', status: 'IDLE' } });
  await until(() => st().updateReady, 'offer');
  assert.equal(st().updateTo, '01.04.00.00');
  await assert.rejects(r.man.installUpdate(r.pid), /Confirm/);
  assert.equal(r.sim.commands.length, 0);
  await r.man.installUpdate(r.pid, 'update');
  assert.equal(r.sim.commands[0].command, 'upgrade_confirm');
  await until(() => st().updating, 'updating');
  assert.equal(st().doing, 'Downloading its update (12%)');
  assert.throws(() => r.man.checkStart(1, { mapping: { 1: 0, 2: 4 }, confirm: ['bed'] }), /busy: downloading/);
  await assert.rejects(r.man.installUpdate(r.pid, 'update'), /busy/);
  r.sim.push({ upgrade_state: { status: 'IDLE', dis_state: 3, new_version_state: 2 } });
  await until(() => !st().updating, 'done');
  // Bambu's own file, passed on as it is
  const f = path.join(dir, 'fw.zip'), body = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(200000, 1)]); fs.writeFileSync(f, body);
  await assert.rejects(r.man.sendUpdate(r.pid, f, 'offline-ota-h2d_v01.04.00.00.zip'), /another printer \(H2D\)/);
  await assert.rejects(r.man.sendUpdate(r.pid, f, 'update.zip'), /does not say/);
  await assert.rejects(r.man.sendUpdate(r.pid, f, '../h2c.zip'), /as you downloaded it/);
  await r.man.sendUpdate(r.pid, f, 'offline-ota-h2c_v01.04.00.00.zip');
  assert.ok(fs.readFileSync(path.join(r.at, 'offline-ota-h2c_v01.04.00.00.zip')).equals(body));
  r.sim.push({ gcode_state: 'RUNNING', subtask_name: 'x' });
  await until(() => st().state === 'printing', 'printing');
  await assert.rejects(r.man.sendUpdate(r.pid, f, 'offline-ota-h2c_v01.04.00.00.zip'), /nothing is printing/);
  r.end();
});

test('firmware: the newest version is read from the release notes once a day', async () => {
  assert.equal(newest('<h2 id="a">01.02.00.00 (20260101)</h2><p>02.00.00.00</p><h2>OTA <b>01.03.10.00</b></h2><h2>01.09.00.00 Beta</h2><h3>AMS 2 Pro 03.00.00.00</h3>'), '01.03.10.00');
  assert.equal(compare('01.10.00.00', '01.09.00.00'), 1);
  let now = 1e12, asked = 0; const f = path.join(dir, 'fw.json'), get = async () => { asked++; return new Response('<h2>01.02.00.00</h2>'); };
  const w = new Firmware(f, { get, now: () => now });
  assert.equal(await w.refresh(['h2c', 'h2c', 'u1']), true); await w.refresh(['h2c']); assert.equal(asked, 1);
  assert.equal(new Firmware(f).of('h2c').latest, '01.02.00.00'); assert.equal(w.of('u1'), null);
  now += 90000000; await w.refresh(['h2c']); assert.equal(asked, 2);
});

test('MakerWorld: only plain words and their own pictures come through', async () => {
  const asked = [], get = async (u, o) => { asked.push([u, o]); return Response.json(u.includes('/design/') ? { id: 5, title: 'A', summary: '<p>Hi &amp; bye</p><script>bad()</script><li>one</li>', coverUrl: 'https://evil.example/x.png', designExtension: { design_pictures: [{ url: 'https://makerworld.bblmw.com/a/b.png?x=1' }] }, instances: [{ title: 'P', prediction: 60, weight: 3, extention: { modelInfo: { compatibility: { devProductName: 'H2C' }, plates: [{}] } } }] }
    : { total: 30, hits: [{ id: 5, title: ' A  b ', cover: 'https://makerworld.bblmw.com/a.png', designCreator: { name: 'Z' } }, { id: 6, nsfw: true }, { id: 'x' }] }); };
  const w = new MakerWorld({ get }), r = await w.search({ q: 'clip & co', order: 'newest' });
  assert.deepEqual([r.more, r.models.map(x => [x.id, x.title, x.by])], [true, [[5, 'A b', 'Z']]]);
  assert.match(asked[0][0], /keyword=clip\+%26\+co&orderBy=newUploads/);
  await w.search({ q: 'clip & co', order: 'newest' }); assert.equal(asked.length, 1, 'kept for a while');
  const d = await w.model(5);
  assert.deepEqual([d.text, d.pictures, d.profiles[0].printers], ['Hi & bye\none', ['https://makerworld.bblmw.com/a/b.png?x-oss-process=image/resize,w_900/format,webp'], ['H2C']]);
  await assert.rejects(w.search({ page: -1 }), /no such page/);
  await assert.rejects(new MakerWorld({ get: async () => { throw new Error('x'); } }).search({}), /can't be reached/);
  assert.equal(words('a&#60;b&lt;i&gt;'), 'a<b<i>');
});

test('the same file added twice is pointed out, and Settings says what Print Bench runs on', async () => {
  const g = path.join(dir, 'twice.gcode'); makeGcode(g);
  const one = (await upload(g, 'twice.gcode')).body, two = (await upload(g, 'twice again.gcode')).body;
  assert.ok(two.same, 'the copy is pointed out');
  assert.equal(m.file(one.id).hash, m.file(two.id).hash); assert.match(m.file(one.id).hash, /^[0-9a-f]{64}$/);
  for (const f of [one, two]) assert.equal((await api('DELETE', `/api/files/${f.id}`)).status, 200);
  const s = (await api('GET', '/api/system')).body;
  assert.equal(s.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version);
  assert.ok(s.counts.printers >= 2 && s.disk.database > 0 && s.memory > 0);
  assert.equal(JSON.stringify(s).includes(dir), false, 'no folders in it');
});

test('AI assistants: a key for them reads over MCP, and only a control key may pause or queue', async () => {
  const read = m.addKey({ name: 'Claude', kind: 'assistant' }), boss = m.addKey({ name: 'Claude at home', kind: 'assistant-control' });
  const rpc = async (key, body) => { const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(key && { Authorization: `Bearer ${key}` }) }, body: JSON.stringify(body) }); return { status: r.status, body: r.status === 202 ? null : await r.json() }; };
  assert.equal((await rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status, 401);
  assert.equal((await rpc(m.addKey({ name: 'Dash', kind: 'read' }), { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401, 'a dashboard key is not for this');
  const init = (await rpc(read, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).body;
  assert.equal(init.result.protocolVersion, '2025-06-18'); assert.equal(init.result.serverInfo.name, 'print-bench');
  assert.equal((await rpc(read, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const names = k => rpc(k, { jsonrpc: '2.0', id: 2, method: 'tools/list' }).then(r => r.body.result.tools.map(t => t.name));
  assert.ok(!(await names(read)).includes('pause_print')); assert.ok((await names(boss)).includes('stop_print'));
  const call = (k, name, args = {}) => rpc(k, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }).then(r => r.body.result);
  const list = await call(read, 'list_printers');
  assert.equal(list.structuredContent.printers.length, m.snapshot().printers.length);
  const x1name = list.structuredContent.printers.find(p => p.id === X1).name;
  assert.equal((await call(read, 'get_printer', { printer: x1name.toLowerCase() })).structuredContent.id, X1, 'found by name');
  assert.match((await call(read, 'get_printer', { printer: 'nope' })).content[0].text, /No printer is called/);
  const refused = await call(read, 'pause_print', { printer: X1 });
  assert.equal(refused.isError, true); assert.match(refused.content[0].text, /only read/);
  assert.match((await call(boss, 'stop_print', { printer: X1, confirm: false })).content[0].text, /Ask the person first/);
  const g = path.join(dir, 'for-ai.gcode'); makeGcode(g);
  const f = (await upload(g, 'for-ai.gcode')).body, before = m.snapshot().waiting.length;
  const q = await call(boss, 'queue_file', { file_id: f.id });
  assert.equal(q.structuredContent.queued, true); assert.equal(m.snapshot().waiting.length, before + 1);
  for (const w of m.snapshot().waiting.slice(before)) m.db.run('DELETE FROM waiting WHERE id = ?', w.id);
  m.changed(); assert.equal((await api('DELETE', `/api/files/${f.id}`)).status, 200);
  assert.ok(m.logList().some(l => /Queued/.test(l.what) && /AI assistant/.test(l.who)));
  assert.equal((await rpc(read, { jsonrpc: '2.0', id: 9, method: 'nope' })).body.error.code, -32601);
});

test('failure detection: Obico looks at camera pictures, several bad looks alert once, and the picture link works once', async () => {
  assert.throws(() => m.setDetect({ on: true, url: '', sees: '' }), /both addresses/);
  const asked = [], fetched = [];
  let bad = 0.9;
  m.detectGet = async u => {
    if (u.endsWith('/hc/')) return new Response('ok');
    const img = new URL(u).searchParams.get('img'); asked.push(img);
    const pic = await fetch(img.replace('http://bench.local:8484', base)); fetched.push(pic.status);
    assert.equal((await fetch(img.replace('http://bench.local:8484', base))).status, 404, 'only once');
    return Response.json({ detections: bad ? [['failure', bad, [1, 2, 3, 4]]] : [] });
  };
  assert.deepEqual(await m.testDetect({ url: 'http://obico.local:3333' }), { ok: true });
  m.setDetect({ on: true, url: 'http://obico.local:3333/', sees: 'http://bench.local:8484', level: 'medium', pause: false, printers: [X1] });
  const d = m.drivers.get(X1), was = d.status.state, frame = d.nextFrame;
  d.status.state = 'printing'; d.nextFrame = async () => ({ buf: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  const before = alerts.length, look = async () => { const w = m.detState?.get(X1); if (w) w.next = 0; await m.detectTick(); await until(() => !m.detState.get(X1).busy, 'look done'); };
  try {
    for (let i = 0; i < 4; i++) await look();
    assert.equal(fetched[0], 200); assert.match(asked[0], /^http:\/\/bench\.local:8484\/detect\/[\w-]+\.jpg$/);
    assert.equal(alerts.filter(a => /may be failing/.test(JSON.stringify(a))).length - alerts.slice(0, before).filter(a => /may be failing/.test(JSON.stringify(a))).length, 1, 'one alert, not one per look');
    assert.equal(m.snapshot().printers.find(p => p.id === X1).watch.flagged, true);
    bad = 0; for (let i = 0; i < 4; i++) await look();
    assert.equal(m.snapshot().printers.find(p => p.id === X1).watch.flagged, false, 'cleared once it looks fine');
  } finally { d.status.state = was; d.nextFrame = frame; m.setDetect({ on: false }); delete m.detectGet; }
});

test('your desktop: alerts show there, and it keeps the newest daily copy of the data', async () => {
  const { Desktop } = await import('../desktop/desktop.js');
  const key = m.addKey({ name: 'Slicing PC', kind: 'desktop' }), home = fs.mkdtempSync(path.join(dir, 'desk-')), shown = [];
  const d = new Desktop({ home: path.join(home, 'h'), folder: path.join(home, 'Print Bench'), downloadsDir: null, launcher: { list: async () => [] }, slicer: { models: async () => [] }, say() {}, waitMs: 200, app: path.join(home, 'none') });
  Object.assign(d.config, { url: base, key }); d.notifier = (t, b) => shown.push([t, b]);
  const ends = d.run();
  try {
    await until(() => m.desktopView().some(v => v.name === 'Slicing PC' && v.online && v.alerts && v.backups), 'the desktop with alerts and backups on');
    m.emit('alert', 'done', 'X1 Carbon finished', 'Benchy, 42 min'); m.emit('alert', 'progress', 'Half way', '50%');
    await until(() => shown.length, 'the alert on the desktop');
    assert.deepEqual(shown, [['X1 Carbon finished', 'Benchy, 42 min']], 'only alerts worth a notification');
    await d.keepBackup(0);
    const kept = fs.readdirSync(path.join(home, 'Print Bench', 'Backups'));
    assert.equal(kept.length, 1); assert.match(kept[0], /^printbench-\d{4}-\d\d-\d\d\.db$/);
    assert.equal(fs.statSync(path.join(home, 'Print Bench', 'Backups', kept[0])).size, fs.statSync(path.join(m.dir, 'backups', kept[0])).size);
    d.nextBackup = 0; await d.keepBackup(1); assert.equal(fs.readdirSync(path.join(home, 'Print Bench', 'Backups')).length, 1, 'not fetched twice');
    const id = m.keyList().find(k => k.name === 'Slicing PC').id;
    assert.equal((await api('POST', `/api/desktops/${id}`, { do: 'alerts', on: false })).status, 200);
    await until(() => m.desktopView().find(v => v.id === id).alerts === false, 'alerts off');
    m.emit('alert', 'problem', 'H2C failed', 'Spaghetti'); await new Promise(r => setTimeout(r, 300)); assert.equal(shown.length, 1);
  } finally { d.close(); await ends; m.removeKey(m.keyList().find(k => k.name === 'Slicing PC').id); }
});

test('each printer learns how long prints really take, against the slicer', async () => {
  const g = path.join(dir, 'pace.gcode'); makeGcode(g);
  const f = (await upload(g, 'pace.gcode')).body.id, est = m.file(f).meta.plates[0].seconds, now = Date.now();
  assert.equal(m.paceOf(U1), null);
  const ids = [1.1, 1.2, 1.3, 2.9].map((k, i) => Number(m.db.run(`INSERT INTO jobs (printer_id, file_id, name, status, created, started, ended, progress) VALUES (?, ?, 'pace', 'done', ?, ?, ?, 100)`, U1, f, now, now - 9e6 - i, now - 9e6 - i + est * 1000 * k).lastInsertRowid));
  m.changed();
  assert.deepEqual(m.snapshot().printers.find(p => p.id === U1).pace, { pace: 1.3, prints: 4 });
  for (const id of ids) m.db.run('DELETE FROM jobs WHERE id = ?', id);
  assert.equal((await api('DELETE', `/api/files/${f}`)).status, 200);
});

test('the plate editor gets a model\'s parts, and a laid-out plate goes to the slicer as laid out', async () => {
  const f = path.join(dir, 'Tower.stl'); fs.writeFileSync(f, 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0 10 0\nvertex 0 0 30\nendloop\nendfacet\nendsolid t\n');
  const id = (await upload(f, 'Tower.stl')).body.id;
  const r = await fetch(`${base}/api/shapes/${id}/parts`, { headers: { 'Accept-Encoding': 'identity' } }), buf = Buffer.from(await r.arrayBuffer()), n = buf.readUInt32LE(0);
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(buf.subarray(4, 4 + n)).parts.map(p => [p.name, p.verts, p.tris]), [['Tower', 4, 2]]);
  assert.equal(new Float32Array(buf.buffer.slice(buf.byteOffset + 4 + n, buf.byteOffset + 4 + n + 48))[11], 30);
  const was = m.slicer, place = m.placeFor, { UserError } = await import('../lib/errors.js'); let got = null;
  m.slicer = { slice: async (file, name, want) => { got = want; throw new UserError('stand-in'); } }; m.placeFor = () => ({ here: true, name: 'this PC' });
  try {
    const layout = [{ part: 0, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 40, 40, 0] }, { part: 0, m: [0, 1, 0, -1, 0, 0, 0, 0, 1, 120, 40, 0] }];
    const s = await api('POST', `/api/shapes/${id}/slice`, { printerId: U1, nozzle: '0.4', quality: 'q', support: 'none', infill: 15, copies: 1, scale: 100, walls: 2, brim: 'auto', bed: 'Textured PEI Plate', filaments: [{ name: 'PLA' }], layout });
    assert.equal(s.status, 200);
    await until(() => got, 'the slicer to be asked');
    assert.deepEqual(got.layout, layout);
    assert.equal((await api('POST', `/api/shapes/${id}/slice`, { printerId: U1, nozzle: '0.4', quality: 'q', support: 'none', infill: 15, copies: 1, scale: 100, walls: 2, brim: 'auto', bed: 'Textured PEI Plate', filaments: [{ name: 'PLA' }], layout: [{ part: 0, m: [1] }] })).status, 400);
  } finally { m.slicer = was; m.placeFor = place; }
  assert.equal((await api('DELETE', `/api/shapes/${id}`)).status, 200);
});

test('start next prints: each free printer gets its next print, only once its bed is ticked', async () => {
  const before = m.db.get('SELECT COUNT(*) AS n FROM jobs').n;
  await api('POST', '/api/jobs', { fileId: x1File, plate: 1, copies: 1 });
  const w = m.snapshot().waiting.at(-1);
  const plan = (await api('GET', '/api/queue/next')).body.printers, x = plan.find(p => p.id === X1), u = plan.find(p => p.id === U1);
  if (x.why) assert.fail(`X1 left out: ${x.why}`);
  assert.equal(x.waiting, w.id); assert.ok(Object.keys(x.mapping).length >= 1);
  assert.ok(u.why, 'a U1 gets no Bambu file');
  for (const printers of [undefined, []]) assert.equal((await api('POST', '/api/queue/start', { printers })).status, 400);
  const asked = [], real = m.startJob; m.startJob = (id, c) => { asked.push([m.job(id).printer_id, c]); return Promise.resolve(); };
  let r; try { r = (await api('POST', '/api/queue/start', { printers: [X1, U1] })).body; } finally { m.startJob = real; }
  assert.equal(r.started.length, 1); assert.match(r.started[0], /^X1C: /); assert.equal(r.failed[0].name, 'U1');
  assert.deepEqual(asked, [[X1, { mapping: x.mapping, confirm: ['bed'] }]]);
  assert.ok(!m.snapshot().waiting.some(v => v.id === w.id), 'it left the shared queue');
  m.db.run('DELETE FROM jobs WHERE id > (SELECT MAX(id) FROM jobs) - ?', m.db.get('SELECT COUNT(*) AS n FROM jobs').n - before);
});

test('staggered starts: a print waits until the printer before it has had time to heat', async () => {
  assert.equal((await api('POST', '/api/stagger', { minutes: 0 })).status, 400);
  assert.equal((await api('POST', '/api/stagger', { on: true, minutes: 1 })).status, 200);
  assert.deepEqual(m.snapshot().stagger, { on: true, minutes: 1 });
  const id = Number(m.db.run(`INSERT INTO jobs (printer_id, name, status, created) VALUES (?, 'wait', 'sending', ?)`, X1, Date.now()).lastInsertRowid);
  try {
    m.lastStart = Date.now() - 59700;
    const t = Date.now(), going = m.waitTurn(id);
    await new Promise(r => setTimeout(r, 50));
    assert.match(m.job(id).note, /^Waits 1 min/);
    await going;
    assert.ok(Date.now() - t >= 200); assert.equal(m.job(id).note, '');
    const t2 = Date.now(); m.lastStart = 0; await m.waitTurn(id); assert.ok(Date.now() - t2 < 100, 'nothing started lately: no wait');
  } finally { m.db.run('DELETE FROM jobs WHERE id = ?', id); await api('POST', '/api/stagger', { on: false }); m.lastStart = 0; }
});
