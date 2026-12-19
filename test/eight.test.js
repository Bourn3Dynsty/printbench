// Slicing for every printer, the first-layer check and rescue, filament tuning, described parts, shop orders, bed clearing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { ffmpeg } from '../lib/camera.js';
import { Slicer } from '../lib/slice.js';
import { readZip } from '../lib/files.js';
import { stepText } from '../lib/steps.js';
import { fitFrom, testDesign } from '../lib/tunes.js';
import { readOrders } from '../lib/orders.js';
import { thingOf } from '../lib/everywhere.js';
import { firstLayer, objectUnder } from '../lib/firstlayer.js';
import { BEDS, toPicture, through, back, goodCorners } from '../public/plane.js';
import { STARTERS, build, carve, volume, calc, cleanDesign, DesignError } from '../public/partkit.js';
import { make3mf, makeGcode } from './sims.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-eight-')), tmp = n => path.join(dir, n);
let m, app, base, U1, X1, H2, reply = null, asked = [], alerts = [], told = [], wants = [], shop = null;
const call = async (method, url, body, raw) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1' }, body: raw ?? (body && JSON.stringify(body)) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail(`Waited too long for ${what}`); };
const slots = (...types) => types.map((type, i) => ({ id: i, label: `Slot ${i + 1}`, type, color: ['#FF6A13', '#222222', '#FFFFFF'][i], remain: null }));
const put = (id, st) => { Object.defineProperty(m.drivers.get(id), 'status', { get: () => st, set() {}, configurable: true }); return st; };
const idle = (...types) => ({ online: true, state: 'idle', slots: slots(...types), nozzles: [], nozzleDiameter: 0.4, bed: { temp: 24, target: 0 } });
const offer = { slicer: 'Fake', nozzles: ['0.4'], nozzle: '0.4', qualities: [{ name: 'fine', label: '0.12mm Fine' }, { name: 'std', label: '0.20mm Standard', usual: true }], filaments: ['PLA', 'PETG', 'ASA'].map(t => ({ name: `Generic ${t}`, label: `Generic ${t}`, type: t })), area: null };
const printerName = { u1: 'Snapmaker U1', x1c: 'Bambu Lab X1 Carbon', h2c: 'Bambu Lab H2C' };
const STL = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 9 0 0\nvertex 0 9 0\nendloop\nendfacet\nendsolid a\n';
const model = name => { fs.writeFileSync(tmp('one.stl'), STL); return m.addShape(tmp('one.stl'), name); };

// ---- a made-up bed in front of a made-up camera
const CORNERS = [[0.12, 0.9], [0.9, 0.86], [0.74, 0.3], [0.27, 0.32]], A = [40, 40, 80, 80], B = [150, 40, 190, 80], C = [100, 160, 160, 200];
const square = (id, [x0, y0, x1, y1]) => { const l = [`; start printing object, unique label id: ${id}`]; for (let y = y0; y <= y1; y += 0.8) l.push(`G1 X${x0} Y${y.toFixed(1)} F9000`, `G1 X${x1} Y${y.toFixed(1)} E1`); return [...l, `; stop printing object, unique label id: ${id}`]; };
const CODE = ['M83', '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', 'G1 X5 Y5 E3', ...square(1, A), ...square(2, B), ...square(3, C), '; CHANGE_LAYER', '; Z_HEIGHT: 0.4', ...square(9, [1, 1, 99, 99])].join('\n');
const scene = (shown, light = 0, color = [240, 110, 30]) => new Promise((ok, no) => {
  const w = 960, hh = 540, px = Buffer.alloc(w * hh * 3), to = back(toPicture(BEDS.x1c, CORNERS));
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const [a, b] = through(to, (x + 0.5) / w, (y + 0.5) / hh), on = a >= 0 && b >= 0 && a <= 256 && b <= 256, hit = on && shown.some(([x0, y0, x1, y1]) => a >= x0 && a <= x1 && b >= y0 && b <= y1), under = hit ? color : on ? [70, 68, 60] : [20, 20, 24];
    for (let k = 0; k < 3; k++) px[(y * w + x) * 3 + k] = Math.max(0, Math.min(255, under[k] + light + ((x * 7 + y * 13) % 9) - 4));
  }
  const p = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${hh}`, '-i', 'pipe:0', '-frames:v', '1', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'], ['pipe', 'pipe', 'ignore']), out = [];
  p.stdout.on('data', d => out.push(d)); p.on('error', no); p.on('close', () => ok(Buffer.concat(out))); p.stdin.on('error', () => {}); p.stdin.end(px);
});
const camera = (id, buf) => { let n = 0; m.drivers.get(id).nextFrame = async () => ({ n: ++n, buf }); };

before(async () => {
  const create = async r => { asked.push(r); return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(typeof reply === 'function' ? reply() : reply) }] }; };
  const ai = { env: { ANTHROPIC_API_KEY: 'x' }, sdk: async () => ({ default: class { constructor() { this.beta = { messages: { create } }; } } }) };
  m = new Manager({ dataDir: tmp('data'), ai, driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`;
  U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' }); X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1eight', secret: '12345678' }); H2 = m.savePrinter({ model: 'h2c', name: 'H2C', host: '127.0.0.1', serial: 'h2eight', secret: '12345678' });
  for (const id of [U1, X1, H2]) {
    const d = m.drivers.get(id); d.close();
    d.skip = async ids => { told.push([id, 'skip', ids]); d.status.skipped = [...(d.status.skipped || []), ...ids]; };
    d.pause = async () => { told.push([id, 'pause']); d.status.state = 'paused'; };
    d.gcode = async c => { told.push([id, 'gcode', c]); };
  }
  put(U1, idle('PLA', 'PETG')); put(X1, idle('PETG', 'PLA')); put(H2, idle('PLA'));
  const gcode = [0.2, 1, 11, 20, 29, 38].map(z => `; CHANGE_LAYER\n; Z_HEIGHT: ${z}\nG1 X1\n`).join('');
  m.slicer = { models: async () => ['x1c', 'h2c', 'u1'], choices: async () => offer, slice: async (file, name, w) => {
    wants.push(w); const f = tmp(`sliced-${wants.length}`), u1 = w.model === 'u1';
    if (u1) makeGcode(f, { gcode }); else await make3mf(f, { model: printerName[w.model], plates: [{ filaments: [{ id: 1, type: w.filaments[0].name.split(' ')[1], color: '#FF6A13', g: 12 }], seconds: 3600 }], gcode });
    return { file: f, ext: u1 ? '.gcode' : '.gcode.3mf' };
  } };
  m.sliceHere = ['x1c', 'h2c', 'u1']; m.eyeGap = 0; m.eyeAgain = 0; m.clearWait = 1;
  m.on('alert', (kind, title, body) => alerts.push({ kind, title, body }));
});
after(async () => { app.local.closeAllConnections(); app.local.close(); m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

// ---- one model for every printer
test('a model is sliced once for each kind of printer, with what is loaded there, and not twice', async () => {
  const shape = await model('Lamp foot.stl'), r = (await call('POST', `/api/shapes/${shape}/everywhere`, {})).body;
  assert.deepEqual(r.started.sort(), ['Bambu Lab H2C', 'Bambu Lab X1 Carbon', 'Snapmaker U1']); await m.everyRun; assert.equal(m.everyNote, '');
  // PLA is loaded in most, so it is used everywhere, in the color of its slot.
  assert.deepEqual(wants.map(w => [w.model, w.filaments[0].name, w.filaments[0].color, w.quality]).sort(), [['h2c', 'Generic PLA', '#FF6A13', 'std'], ['u1', 'Generic PLA', '#FF6A13', 'std'], ['x1c', 'Generic PLA', '#222222', 'std']]);
  assert.equal(m.everyLeft, 0); assert.equal(m.versionsOf(m.fileList().find(f => /H2C/.test(f.name))).length, 3, 'the three belong together');
  const again = m.sliceEvery(shape); assert.equal(again.started.length, 0); assert.ok(again.not.every(n => n.why === 'already sliced'));
  assert.equal(thingOf('Bracket (X1 Carbon, 0.2 mm).gcode.3mf'), thingOf('Bracket H2C.gcode.3mf'));
  await call('POST', '/api/everywhere', { auto: true }); fs.writeFileSync(tmp('b.stl'), STL);
  await m.addAny(tmp('b.stl'), 'Knob.stl', ''); await m.everyRun; assert.equal(m.fileList().filter(f => /^Knob/.test(f.name)).length, 3, 'by itself when switched on'); m.setEvery({ auto: false });
  m.sliceHere = ['u1']; const part = m.sliceEvery(await model('Other.stl')); await m.everyRun; m.sliceHere = ['x1c', 'h2c', 'u1'];
  assert.deepEqual([part.started, part.not.length, /Bambu Studio/.test(part.not[0].why)], [['Snapmaker U1'], 2, true]);
});

// ---- what the camera sees
test('the corners of the bed tie the picture to the plate', () => {
  const h = toPicture(BEDS.x1c, CORNERS), p = through(h, 100, 180), q = through(back(h), ...p);
  assert.ok(Math.abs(q[0] - 100) < 1e-6 && Math.abs(q[1] - 180) < 1e-6); assert.deepEqual(through(h, 0, 0).map(v => +v.toFixed(6)), CORNERS[0]);
  assert.ok(goodCorners(CORNERS)); assert.ok(!goodCorners([CORNERS[0], CORNERS[2], CORNERS[1], CORNERS[3]]), 'crossed over');
});
let plate3, job;
const start = async (only = '') => {
  m.db.run("UPDATE jobs SET status = 'done', ended = 1 WHERE printer_id = ? AND ended IS NULL", X1);
  job = m.enqueue({ fileId: plate3, printerId: X1, plate: 1, only }); m.db.run("UPDATE jobs SET status = 'printing', started = ?, progress = 50, mapping = '{\"1\":0}' WHERE id = ?", Date.now(), job);
  return put(X1, { ...idle('PETG', 'PLA'), state: 'printing', layer: 2, skipped: [], progress: 50 });
};
const look = async () => { await m.eyeTick(); await until(() => m.eyeOf(X1)?.verdict !== 'looking', 'the look'); return m.eyeOf(X1); };
test('a missing object is seen after the first layer, left out, and only that one is queued again', async () => {
  const t = tmp('three'); await make3mf(t, { plates: [{ filaments: [{ id: 1, type: 'PETG', color: '#FF6A13', g: 30 }], seconds: 3600, objects: [[1, 'Hook'], [2, 'Hook'], [3, 'Plate']] }], gcode: CODE }); plate3 = await m.addFile(t, 'Three things.gcode.3mf');
  fs.writeFileSync(tmp('x.gcode'), CODE); assert.deepEqual((await firstLayer(fs.createReadStream(tmp('x.gcode')))).map(c => c.id), [1, 2, 3], 'only the first layer, without the start line');
  assert.equal((await call('POST', '/api/eyes', { first: 'skip', view: { printerId: X1, corners: CORNERS } })).status, 200);
  assert.equal((await call('POST', '/api/eyes', { view: { printerId: X1, corners: [[0, 0], [1, 1], [1, 0], [0, 1]] } })).status, 400);
  await start(); camera(X1, await scene([A, B, C])); assert.equal((await look()).verdict, 'ok'); assert.deepEqual(told, []);
  await start(); camera(X1, await scene([A, C])); const e = await look(); assert.equal(e.verdict, 'missing'); assert.match(e.text, /^Hook \(2\) is missing/);
  await until(() => m.db.get('SELECT 1 FROM waiting'), 'the queue');
  assert.deepEqual(told.splice(0), [[X1, 'skip', [2]]]); const w = m.db.get('SELECT * FROM waiting'); assert.deepEqual([w.only, w.rescued, w.copies], ['[2]', job, 1]); assert.match(alerts.at(-1).title, /one part left out/);
  await m.eyeTick(); assert.deepEqual(told, [], 'one look for each print');
});
test('when the filament looks like the bed it says so instead of guessing, and pausing is a choice', async () => {
  const alike = await scene([A, B, C], 0, [72, 70, 62]);
  m.setEyes({ first: 'pause' }); await start(); camera(X1, alike); assert.equal((await look()).verdict, 'unsure'); assert.deepEqual(told, []);
  await start(); camera(X1, await scene([A])); await look(); await until(() => told.length, 'the pause'); assert.deepEqual(told.splice(0), [[X1, 'pause']]);
  m.setEyes({ ai: true, first: 'skip' }); reply = { verdict: 'problem', what: 'A strand hangs from the second shape.' }; asked = [];
  await start(); camera(X1, alike); assert.equal((await look()).verdict, 'missing'); await until(() => told.length, 'the pause'); assert.deepEqual(told.splice(0), [[X1, 'pause']], 'the AI alone never leaves a part out'); assert.equal(asked.length, 1);
  m.setEyes({ ai: false, first: 'off' });
});
test('a print of one lost piece leaves the rest out, and counts only its share of the filament', async () => {
  const w = m.db.get('SELECT * FROM waiting'); m.db.run("UPDATE jobs SET status = 'done', ended = 1 WHERE ended IS NULL"); put(X1, idle('PETG', 'PLA'));
  const j = m.job(m.assignWaiting(w.id, X1)); assert.deepEqual([j.only, j.grams], ['[2]', 10]);
  m.releaseJob(j.id); assert.equal(m.db.get('SELECT only FROM waiting').only, '[2]', 'it stays a single piece'); m.db.run('DELETE FROM waiting');
  await start('[2]'); await m.eyeTick(); assert.deepEqual(told.splice(0), [[X1, 'skip', [1, 3]]]); await m.eyeTick(); assert.deepEqual(told, [], 'done once');
  assert.equal(Math.round(m.liveUse()[`${X1}:0`]), 5);
  m.finish(m.job(job), 'failed', 50); assert.equal(m.db.get('SELECT only FROM waiting').only, '[2]', 'a failed piece is queued again'); assert.deepEqual(JSON.parse(m.job(job).materials), [['PETG', 5]]); m.db.run('DELETE FROM waiting');
});
test('failure detection leaves out the object that failed, and stops looking at it', async () => {
  m.setEyes({ rescue: true }); m.setDetect({ url: 'http://ml:3333', sees: 'http://pb:8484', on: true, level: 'medium', pause: true });
  await start(); const h = toPicture(BEDS.x1c, CORNERS), [u, v] = through(h, 60, 60), box = ['failure', 0.9, [u * 960, v * 540, 90, 60]], w = { ema: 0, hits: 0 }, see = async n => { for (let i = 0; i < n; i++) await m.detectLook(X1, 'X1C', w, m.detConf()); };
  m.detLinks = new Map(); camera(X1, await scene([A, B, C])); m.detectGet = async () => ({ ok: true, json: async () => ({ detections: [box] }) });
  await see(4); assert.deepEqual(told.splice(0), [[X1, 'skip', [1]]], 'left out, and not paused'); assert.equal(m.db.get('SELECT only FROM waiting').only, '[1]');
  await see(5); assert.deepEqual(told, [], 'the failed piece still lies there');
  box[2] = [0.5 * 960, 0.55 * 540, 700, 400]; await see(5); assert.deepEqual(told.splice(0), [[X1, 'pause']], 'when it is not clear which one, it pauses');
  assert.equal(objectUnder(h, [{ id: 'a', cells: new Set() }], { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }), null);
  m.setDetect({ on: false }); m.setEyes({ rescue: false }); m.db.run('DELETE FROM waiting'); m.db.run("UPDATE jobs SET status = 'done', ended = 1 WHERE ended IS NULL"); put(X1, idle('PETG', 'PLA'));
});

// ---- tuning
test('steps go into the file at their heights', () => {
  const g = [0.2, 0.4, 5, 9.2, 18.4].map(z => `; CHANGE_LAYER\n; Z_HEIGHT: ${z}\nG1 X1`).join('\n'), out = stepText(`M109 S220\n${g}`, [{ z: 0.1, line: 'ONE' }, { z: 9, line: 'TWO' }, { z: 18, line: 'THREE' }]).split('\n');
  assert.deepEqual(out.filter(l => /^[A-Z]+$/.test(l) || /HEIGHT/.test(l)), ['; Z_HEIGHT: 0.2', 'ONE', '; Z_HEIGHT: 0.4', '; Z_HEIGHT: 5', '; Z_HEIGHT: 9.2', 'TWO', '; Z_HEIGHT: 18.4', 'THREE']);
  assert.throws(() => stepText(g, [{ z: 99, line: 'X' }]), /can't be stepped/);
});
test('three measures become shrink, wall and hole corrections', () => {
  const s = 0.994, wall = 0.06, f = fitFrom({ long: (100 * s + 2 * wall).toFixed(3), wide: (40 * s + 2 * wall).toFixed(3), hole: (20 * s - 2 * 0.11).toFixed(3) });
  assert.deepEqual(f, { shrink: 99.4, wall: -0.06, hole: 0.11 });
  for (const bad of [{ long: 90, wide: 40, hole: 20 }, { long: 100, wide: 38.6, hole: 20 }, { long: 100, wide: 40, hole: '' }]) assert.throws(() => fitFrom(bad));
});
test('a test is sliced, its best step is kept, and every later slice uses it', async () => {
  m.db.run("INSERT INTO spools (name, material, color, total, remaining, printer_id, slot, brand) VALUES ('Orange', 'PETG', '#FF6A13', 1000, 800, ?, 0, 'Polymaker')", X1); wants = [];
  const r = await call('POST', '/api/tests', { kind: 'flow', printerId: X1, slot: 0, queue: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); await m.slices.get(r.body.slice).ready; await new Promise(s => setTimeout(s, 20));
  assert.equal(m.slices.get(r.body.slice).error, ''); const t = m.snapshot().tunes.tests[0]; assert.deepEqual([t.label, t.levels.length, !!t.file_id], ['Polymaker PETG', 7, true]);
  assert.equal(m.db.get('SELECT status FROM jobs WHERE file_id = ?', t.file_id).status, 'queued'); assert.ok(!m.shapeList().some(s => /Flow test/.test(s.name)), 'the model itself is not kept');
  assert.equal((await call('POST', `/api/tests/${t.id}`, { best: 9 })).status, 400); await call('POST', `/api/tests/${t.id}`, { best: 3 });
  const heat = await m.startTest({ kind: 'heat', printerId: X1, slot: 0 }); await m.slices.get(heat.slice).ready; assert.match(m.slices.get(heat.slice).error, /^$/); assert.equal(wants.at(-1).filaments[0].flow, 0.97, 'a temperature test uses the flow found before');
  const code = (await readZip(m.filePath(m.slices.get(heat.slice).fileId), n => /plate_1\.gcode$/.test(n))).data.get('Metadata/plate_1.gcode').toString(); assert.match(code, /Z_HEIGHT: 38\nM104 S220 ; Print Bench: step 5/);
  assert.match(m.endTest(heat.id, { best: 2 }).note, /flow test once more/); const size = await m.startTest({ kind: 'size', printerId: X1, slot: 0 }); m.endTest(size.id, { long: 99.5, wide: 39.8, hole: 19.7 });
  const shape = m.shapeList().find(s => s.name === 'Lamp foot.stl').id, b = { printerId: X1, nozzle: '0.4', quality: 'std', support: 'none', brim: 'auto', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [{ name: 'Generic PETG', color: '#FF6A13', slot: 0 }] };
  await m.slices.get(await m.startSlice(shape, b)).ready; const w = wants.at(-1), own = w.filaments[0].own; assert.deepEqual([w.filaments[0].flow, own.nozzle_temperature, own.filament_shrink], [0.97, ['250'], ['99.5%']]); assert.equal(w.own.xy_hole_compensation, '0.1');
  await m.slices.get(await m.startSlice(shape, { ...b, tuned: false })).ready; assert.equal(wants.at(-1).filaments[0].flow, undefined, 'it can be switched off');
  const book = { process: () => ({}), machine: () => ({}), filament: () => ({ filament_flow_ratio: ['0.95', '0.95'], nozzle_temperature: ['240', '240'] }) }, s = Slicer.prototype.settings.call(null, book, w, 1).filaments[0]; assert.deepEqual([s.filament_flow_ratio, s.nozzle_temperature], [['0.9215', '0.9215'], ['250', '250']]);
  assert.match((await call('POST', '/api/tests', { kind: 'pressure', printerId: X1, slot: 0 })).body.error, /measure this themselves/);
  for (const k of ['heat', 'flow', 'pressure', 'size']) assert.ok(testDesign(k, [1, 0.9, 1.1]).every(x => x.solids.length));
});
test('a photo of a test is judged by Claude, but only a person saves the result', async () => {
  const t = await m.startTest({ kind: 'heat', printerId: U1, slot: 1 }), photo = await scene([A]); reply = { best: 4, sure: 'high', why: 'Clean bridges.', seen: 'Step 1 strings.' };
  assert.equal((await call('POST', `/api/tests/${t.id}/photo`, null, photo)).body.best, 4); assert.equal(m.tuneOf(U1, 1), null); reply = { best: 12, sure: 'high', why: '', seen: '' }; assert.equal((await m.readTest(t.id, photo)).best, 0);
  await assert.rejects(m.readTest(t.id, Buffer.alloc(500)), /JPEG/); m.dropTest(t.id);
});

// ---- parts made here
test('every ready-made part is closed, follows its sizes, and refuses nonsense', () => {
  for (const d of STARTERS) {
    const b = build(d); assert.ok(volume(carve(b.solids)) > 100, d.name); assert.ok(b.size.every(s => s > 1 && s < 300));
    for (const s of d.sizes) for (const v of [s.min, s.max]) { try { build(d, { [s.id]: v }); } catch (e) { assert.ok(e instanceof DesignError, `${d.name} ${s.id}=${v}: ${e.message}`); } }
  }
  const tube = build({ pieces: [{ op: 'add', shape: 'cylinder', d: 20, h: 10 }, { op: 'cut', shape: 'cylinder', d: 10, h: 12, at: [0, 0, -1] }] }); assert.ok(Math.abs(volume(carve(tube.solids)) - Math.PI * 75 * 10) < 40);
  assert.equal(calc('max(2, a/2) + 1', { a: 10 }), 6); for (const bad of ['process.exit()', '1/0', 'b+1', '(1', '2 3', 'constructor']) assert.throws(() => calc(bad, { a: 1 }), DesignError);
  assert.throws(() => cleanDesign({ name: 'x', sizes: [], pieces: [{ op: 'add', shape: 'blob' }] }), DesignError);
});
test('a described part is made, saved as a model, and can be changed later', async () => {
  const none = { turn: ['0', '0', '0'], repeat: { count: '1', step: ['0', '0', '0'] }, r: '', d2: '', sides: '' };
  const plate = { op: 'add', shape: 'box', name: 'Plate', x: 'pipe + 10', y: '20', z: '4', d: '', h: '', at: ['0', '0', '0'], ...none }, screw = { op: 'cut', shape: 'cylinder', name: 'Screw', x: '', y: '', z: '', d: '4.5', h: '6', at: ['0', '0', '-1'], ...none };
  const good = { ok: true, note: 'Lay it flat.', name: 'Pipe hook', sizes: [{ id: 'pipe', label: 'Pipe', value: 32, min: 10, max: 80 }], pieces: [plate, screw] };
  let go = 0; asked = []; reply = () => (go++ ? good : { ...good, pieces: [{ ...plate, x: 'pip + 10' }] });
  const r = await call('POST', '/api/designs/describe', { text: 'A wall hook for a 32 mm pipe with two screw holes' }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(asked.length, 2, 'a design that does not work goes back once'); assert.match(JSON.stringify(asked[1].messages), /could not be built/);
  const saved = (await call('POST', '/api/designs', { design: r.body.design, values: { pipe: 40 } })).body, shape = m.shape(saved.shape); assert.equal(shape.name, 'Pipe hook.3mf'); assert.deepEqual(m.snapshot().designs, { [saved.shape]: saved.id });
  const { data } = await readZip(m.shapePath(saved.shape), () => true); assert.match(data.get('Metadata/model_settings.config').toString(), /subtype="negative_part"/); assert.match(data.get('3D/3dmodel.model').toString(), /x="25"/);
  const seen = await m.shapeParts(saved.shape), head = JSON.parse(seen.subarray(4, 4 + seen.readUInt32LE(0)).toString()); assert.equal(head.parts.length, 1); assert.ok(head.parts[0].tris > 12, 'shown with its hole');
  const again = (await call('POST', '/api/designs', { design: r.body.design, values: { pipe: 20 }, id: saved.id })).body; assert.equal(again.id, saved.id); assert.throws(() => m.shape(saved.shape), 'the old one is replaced'); assert.equal((await call('GET', `/api/designs/${saved.id}`)).body.values.pipe, 20);
  reply = { ...good, ok: false, note: 'Threads can\'t be made this way.' }; const no = await call('POST', '/api/designs/describe', { text: 'An M8 bolt please' }); assert.equal(no.status, 422); assert.match(no.body.error, /Threads/);
  assert.equal((await call('POST', '/api/designs', null, '{bad')).status, 400);
});

// ---- orders
const ETSY = 'Sale Date,Item Name,Quantity,Price,Order Shipping,Date Shipped,SKU,Variations,Order ID,Listing ID,Currency\n12/10/26,Pipe hook,3,8.50,4.00,,HOOK,Color:Black,9001,77,USD\n12/10/26,Sticker,1,1.00,0,,,,9001,78,USD\n12/01/26,Pipe hook,1,8.50,4.00,12/03/26,HOOK,,9000,77,USD\n';
test('order lists of Etsy and Shopify are read, without what was sent already', () => {
  const e = readOrders(ETSY); assert.equal(e.sent, 1); assert.equal(e.orders.length, 1); const [o] = e.orders; assert.deepEqual([o.source, o.ref, o.total, o.shipping, o.lines.length, o.lines[0].qty], ['etsy', '9001', 30.5, 4, 2, 3]);
  const s = readOrders('Name,Email,Fulfillment Status,Currency,Shipping,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Lineitem sku\n#1,secret@example.com,unfulfilled,EUR,5.00,"1,025.00",2026-12-10,2,Vase,510.00,V1\n#1,secret@example.com,,,,,,1,Card,0,\n#2,x@example.com,fulfilled,EUR,5,9,2026-12-10,1,Vase,4,V1\n#2,x@example.com,,,,,,1,Card,0,\n');
  assert.deepEqual([s.orders.length, s.sent, s.orders[0].total, s.orders[0].lines.length], [1, 1, 1025, 2]); assert.doesNotMatch(JSON.stringify(s), /secret/, 'no addresses'); assert.throws(() => readOrders('a,b\n1,2'), /not an order list/);
});
test('an order fills the queue, follows its prints, and shows what it earned', async () => {
  alerts = []; assert.deepEqual((await call('POST', '/api/orders/import', null, ETSY)).body, { added: 1, seen: 1, sent: 1 }); assert.equal((await call('POST', '/api/orders/import', null, ETSY)).body.added, 0, 'never twice');
  await call('POST', '/api/orders', { fees: 10 }); const view = async () => (await call('GET', '/api/orders')).body.list[0]; let o = await view(); const file = m.fileList().find(f => /^Lamp foot.*X1/.test(f.name)).id;
  assert.equal((await call('POST', `/api/lines/${o.lines[0].id}`, { fileId: file, plate: 1, each: 2 })).status, 200); await call('POST', `/api/lines/${o.lines[1].id}`, { none: true });
  o = await view(); assert.deepEqual([o.lines[0].prints, o.lines[0].missing, o.lines[1].none, o.ready], [2, 2, true, false], 'three hooks, two on a plate');
  assert.equal((await call('POST', '/api/orders/queue', { ids: [o.id] })).body.added, 2); assert.equal((await call('POST', '/api/orders/queue', { ids: [o.id] })).body.added, 0); const w = m.db.get('SELECT * FROM waiting WHERE order_line = ?', o.lines[0].id); assert.deepEqual([w.copies, w.note, !!w.due], [2, 'Order 9001', true]);
  for (let i = 0; i < 2; i++) { const j = m.assignWaiting(w.id, X1); m.db.run("UPDATE jobs SET status = 'printing', started = 1 WHERE id = ?", j); m.finish(m.job(j), 'done', 100); m.db.run('UPDATE jobs SET cost = 1.25 WHERE id = ?', j); }
  o = await view(); assert.deepEqual([o.ready, o.cost, o.profit], [true, 2.5, 20.95], '30.50 less 10% fees, 4 shipping and 2.50 printing'); assert.equal(alerts.filter(a => /is printed/.test(a.title)).length, 1); assert.equal(m.snapshot().orders.ready, 1);
  await call('POST', `/api/orders/${o.id}`, { state: 'sent' }); assert.equal(m.snapshot().orders.open, 0);
});
test('Shopify is asked with your token, which never leaves the server again', async () => {
  const cash = amount => ({ shopMoney: { amount, currencyCode: 'USD' } }); let got;
  shop = { status: 200, body: { data: { orders: { nodes: [{ name: '#1001', createdAt: '2026-12-16T10:00:00Z', currentTotalPriceSet: cash('24.00'), totalShippingPriceSet: cash('5.0'), lineItems: { nodes: [{ title: 'Pipe hook', variantTitle: 'Black', sku: 'HOOK', currentQuantity: 2, originalUnitPriceSet: cash('9.50') }, { title: 'Gone', currentQuantity: 0 }] } }] } } } };
  m.orderGet = async (url, o) => { got = { url, ...o }; return { status: shop.status, ok: shop.status === 200, json: async () => shop.body }; };
  assert.equal((await call('POST', '/api/orders', { shop: 'evil com/x?', token: 't' })).status, 400); assert.equal(got, undefined); await call('POST', '/api/orders', { auto: true });
  assert.equal((await call('POST', '/api/orders', { shop: 'https://my-prints.myshopify.com/admin', token: 'shpat_secret' })).status, 200); assert.match(got.url, /^https:\/\/my-prints\.myshopify\.com\/admin\/api\//); assert.equal(got.headers['X-Shopify-Access-Token'], 'shpat_secret'); assert.doesNotMatch(got.body, /email|address|customer/i);
  const v = (await call('GET', '/api/orders')).body, o = v.list.find(x => x.ref === '#1001'); assert.equal(o.lines.length, 1); assert.equal(o.lines[0].going, 1, 'the product was linked before, so it went into the queue'); assert.doesNotMatch(JSON.stringify(v) + JSON.stringify(m.snapshot()), /shpat_/);
  shop = { status: 401 }; const bad = await call('POST', '/api/orders/fetch', {}); assert.equal(bad.status, 502); assert.match(m.orderView().note, /read_orders/); await call('POST', '/api/orders', { forget: true, auto: false }); assert.equal(m.orderConf().token, ''); m.db.run('DELETE FROM waiting');
});

// ---- clearing the bed
test('the next print only starts by itself after a cleared bed that looks empty', async () => {
  const set = b => call('POST', `/api/printers/${X1}/clearbed`, b), empty = await scene([]), full = await scene([A]), brighter = await scene([], 25), file = m.fileList().find(f => /^Lamp foot.*X1/.test(f.name)).id;
  m.db.run("DELETE FROM jobs WHERE status = 'queued'"); m.drivers.get(X1).upload = async () => { throw new Error('far enough'); };
  const finished = more => { m.db.run("UPDATE jobs SET status = 'done', ended = ? WHERE ended IS NULL", Date.now() - 10); m.db.run("INSERT INTO jobs (printer_id, name, status, created, started, ended, progress) VALUES (?, 'Last', 'done', 1, 1, ?, 100)", X1, Date.now()); return put(X1, { ...idle('PETG', 'PLA'), state: 'finished', bed: { temp: 30, target: 0 }, ...more }); };
  assert.equal((await set({ on: true, sure: true })).status, 400); await set({ code: 'G28\nCHANGE_PLATE', cool: 35, most: 1 });
  assert.match((await set({ on: true, sure: true })).body.error, /picture/); camera(X1, empty); await call('POST', `/api/printers/${X1}/clearbed-photo`, {});
  assert.match((await set({ on: true })).body.error, /Confirm/); assert.equal((await set({ on: true, sure: true })).status, 200);
  told = []; alerts = []; const st = finished({ bed: { temp: 50, target: 0 } }); await m.clearTick(); assert.deepEqual(told, [], 'nothing waits, so the part can stay'); m.addWaiting({ fileId: file, plate: 1, copies: 3 });
  await m.clearTick(); assert.equal(m.clearOf(X1).doing, 'Waits until the bed is 35°'); assert.deepEqual(told, []); st.bed.temp = 30; camera(X1, brighter); await m.clearTick();
  await until(() => m.clearOf(X1).done === 1, 'the next print'); assert.deepEqual(told, [[X1, 'gcode', 'G28\nCHANGE_PLATE']]); assert.equal(m.db.get('SELECT copies FROM waiting').copies, 2); assert.equal(m.clearOf(X1).on, true, 'a little more light is fine');
  await until(() => !m.busy.has(X1), 'the start'); m.db.run("DELETE FROM jobs WHERE status IN ('queued', 'sending')"); finished(); await m.clearTick(); assert.equal(m.clearOf(X1).on, false); assert.match(alerts.at(-1).body, /as many as you allowed/); assert.equal(told.length, 1);
  m.setClear(X1, { on: true, sure: true, most: 5 }); camera(X1, full); await m.clearTick(); await until(() => !m.clearOf(X1).on, 'the stop'); assert.match(m.clearOf(X1).note, /does not see an empty bed/); assert.equal(m.db.get('SELECT copies FROM waiting').copies, 2, 'nothing started');
  m.setClear(X1, { on: true, sure: true }); finished({ state: 'failed' }); m.db.run("UPDATE jobs SET status = 'failed' WHERE id = (SELECT MAX(id) FROM jobs)"); await m.clearTick(); assert.equal(m.clearOf(X1).on, false, 'a failed print stops it');
  m.setClear(X1, { code: 'OTHER' }); assert.equal(m.clearOf(X1).photo, false, 'another command needs another picture');
});
