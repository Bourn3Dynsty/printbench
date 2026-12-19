// Scanned codes, nozzle wear, cheap power, cleaning up files, the filament forecast, failure patterns, quotes, and the
// watch for a server that went quiet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { isRough, wornOf } from '../lib/nozzles.js';
import { isCheap, nextTurn } from '../lib/power.js';
import { stem } from '../lib/cleanup.js';
import { sums, share } from '../public/sums.js';
import { failurePatterns, chance } from '../public/patterns.js';
import { readGray, readRuns, checks } from '../public/barcode.js';
import { make3mf, makeGcode } from './sims.js';

const DAY = 864e5, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-nine-')), tmp = n => path.join(dir, n);
let m, app, base, web, U1, X1, alerts = [];
const call = async (method, url, body, at = base) => { const r = await fetch(at + url, { method, headers: { 'X-Print-Bench': '1' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const slots = (...types) => types.map((type, i) => ({ id: i, label: `Head ${i + 1}`, type, color: '#222222', remain: null, loaded: false }));
const heads = ['Head 1', 'Head 2', 'Head 3', 'Head 4'].map(label => ({ label, temp: 25, target: 0 }));
const u1 = (state, progress, tool, more = {}) => ({ online: true, state, jobName: 'outside.gcode', progress, tool, canPickTool: true, nozzles: heads, slots: slots('PLA', 'PETG-CF', 'PLA', 'PLA'), fileUse: { grams: 100, type: 'PLA' }, ...more });
const put = (id, st) => { Object.defineProperty(m.drivers.get(id), 'status', { get: () => st, set() {}, configurable: true }); return st; };
before(async () => {
  // The printers are never reached here: their status is handed in by the tests.
  m = new Manager({ dataDir: tmp('data'), driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  for (const s of [app.local, app.web]) await new Promise(r => s.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.local.address().port}`; web = `http://127.0.0.1:${app.web.address().port}`;
  U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' }); X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1nine', secret: '12345678' });
  for (const id of [U1, X1]) m.drivers.get(id).close(); // no more tries to connect, which would replace the status
  m.on('alert', (kind, title, body, id) => alerts.push({ kind, title, body, id }));
});
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

// ---- barcodes
const WIDTHS = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'], FIRST = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010'];
function bars(code) {
  const each = code.length === 13 ? 6 : 4, d = [...code].map(Number), odd = each === 6 ? FIRST[d[0]] : '0000', body = each === 6 ? d.slice(1) : d, w = (n, flip) => { const x = [...WIDTHS[n]].map(Number); return flip ? x.reverse() : x; };
  return [1, 1, 1, ...body.slice(0, each).flatMap((n, i) => w(n, odd[i] === '1')), 1, 1, 1, 1, 1, ...body.slice(each).flatMap(n => w(n, false)), 1, 1, 1];
}
/** A picture of it: scale points per bar, a shadow over one side, noise, and smeared like a photo that is not quite sharp. */
function photo(code, { scale = 3, w = 480, h = 120, blur = 1, noise = 14, turn = 0 } = {}) {
  const line = new Float32Array(w).fill(225); let x = Math.round((w - bars(code).reduce((a, b) => a + b, 0) * scale) / 2), dark = true, seed = 5;
  for (const b of bars(code)) { for (let i = 0; i < b * scale; i++) if (dark) line[Math.round(x + i)] = 35; x += b * scale; dark = !dark; }
  const soft = line.map((_, i) => { let s = 0, n = 0; for (let k = -blur; k <= blur; k++) if (line[i + k] !== undefined) { s += line[i + k]; n++; } return s / n; });
  const g = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { seed = (seed * 16807) % 2147483647; g[y * w + i] = Math.max(0, Math.min(255, soft[i] * (1 - 0.45 * i / w) + seed % noise - noise / 2)); }
  if (turn === 180) return [g.reverse(), w, h];
  if (turn === 90) { const t = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) t[i * h + y] = g[y * w + i]; return [t, h, w]; }
  return [g, w, h];
}
test('reads a barcode from a photo: in shade, a little blurred, on its side and upside down', () => {
  for (const code of ['6975337031234', '4006381333931', '0012345678905', '9780201379624', '96385074']) {
    const c = checks(code) ? code : [...Array(10).keys()].map(d => code.slice(0, -1) + d).find(checks);
    for (const turn of [0, 90, 180]) assert.equal(readGray(...photo(c, { turn })), c, `${c} turned ${turn}`);
    assert.equal(readGray(...photo(c, { scale: 2, blur: 1, noise: 8 })), c, 'small'); assert.equal(readGray(...photo(c, { scale: 4.3, w: 560, blur: 2 })), c, 'between points');
  }
  let seed = 9; const mess = new Uint8Array(400 * 90).map(() => (seed = (seed * 16807) % 2147483647) % 255); assert.equal(readGray(mess, 400, 90), '', 'nothing is made up'); assert.equal(readRuns([]), '');
  assert.ok(checks('4006381333931')); assert.ok(!checks('4006381333932'));
});

test('a code is remembered: a filament, a spool or a slot, and goes when its spool goes', async () => {
  put(X1, { online: true, state: 'idle', slots: slots('PLA', 'PETG') });
  const f = { name: 'PolyTerra Black', brand: 'Polymaker', material: 'PLA', color: '#111111', total: 1000, empty: 140, price: 19.99, extra: 'left out' };
  let r = await call('POST', '/api/codes', { code: '012345 678905', what: 'filament', filament: f }); assert.deepEqual(r, { status: 200, body: { code: '0012345678905' } });
  assert.equal(m.codeList()[0].filament.price, 19.99); assert.equal(m.codeList()[0].filament.extra, undefined);
  m.saveSpool({ name: 'One', material: 'PLA', color: '#111111', total: 1000, remaining: 900 }); const s = m.db.get("SELECT id FROM spools WHERE name = 'One'").id;
  assert.equal((await call('POST', '/api/codes', { code: 'NFC04:a2:2b:9c', what: 'spool', spool: s })).body.code, 'NFC04A22B9C');
  assert.equal((await call('POST', '/api/codes', { code: 'NFC04A22B9D', what: 'slot', printer: X1, slot: 1 })).status, 200);
  for (const bad of [{ code: 'NFC1', what: 'slot', printer: X1, slot: 9 }, { code: '', what: 'spool', spool: s }, { code: 'ABCD', what: 'else' }, { code: 'ABCD', what: 'filament', filament: {} }]) assert.ok((await call('POST', '/api/codes', bad)).status >= 400);
  assert.equal(m.snapshot().codes.length, 3); m.db.run('DELETE FROM spools WHERE id = ?', s); assert.deepEqual(m.codeList().map(c => c.what).sort(), ['filament', 'slot']);
  await call('POST', '/api/codes', { code: '0012345678905', forget: true }); assert.equal(m.codeList().length, 1); assert.equal((await call('POST', '/api/codes', {}, web)).status, 401);
});

test('nozzles: rough filament counts more, on the head it went through, and one alert when due', async () => {
  for (const w of ['PLA-CF', 'PAHT-CF', 'PA6-GF', 'PPA-CF20', 'PET-rCF', 'Glow PLA', 'Carbon Fiber PETG']) assert.ok(isRough(w), w);
  for (const w of ['PLA', 'PETG HF', 'TPU for AMS', 'Silk', 'Coffee PLA', '', null]) assert.ok(!isRough(w), String(w));
  assert.equal(wornOf({ kind: 'brass', grams: 7500, rough: 250 }), 100); assert.ok(wornOf({ kind: 'hardened', grams: 7500, rough: 250 }) < 10);
  put(U1, u1('idle', 0, 0)); assert.equal(m.nozzleList().filter(n => n.printer_id === U1).length, 4);
  assert.equal((await call('POST', `/api/printers/${U1}/nozzle`, { tool: 1, kind: 'brass', size: 0.4, used: 14 })).status, 200);
  const run = () => { m.track(U1, put(U1, u1('printing', 0, 1))); for (let p = 1; p <= 100; p++) m.track(U1, put(U1, u1('printing', p, 1))); m.track(U1, put(U1, u1('finished', 100, 1))); return new Promise(r => setTimeout(r, 30)); };
  alerts = []; await run(); const n = m.nozzleList().find(x => x.printer_id === U1 && x.tool === 1);
  assert.equal(n.rough, 100); assert.equal(n.grams, 14000); assert.ok(n.due); assert.equal(m.nozzleList().find(x => x.printer_id === U1 && x.tool === 0).rough, 0);
  await run(); assert.equal(alerts.filter(a => a.kind === 'care' && /nozzle/.test(a.title)).length, 1, 'told once');
  assert.equal((await call('POST', `/api/printers/${U1}/nozzle`, { tool: 1, kind: 'hardened', size: 0.4, fresh: true, note: 'E3D' })).status, 200);
  const now = m.nozzleList().find(x => x.printer_id === U1 && x.tool === 1); assert.deepEqual([now.grams, now.rough, now.due, now.kind], [0, 0, false, 'hardened']); assert.match(m.db.get('SELECT name FROM care_log ORDER BY id DESC').name, /New nozzle, head 2/);
  for (const bad of [{ tool: 9 }, { tool: 1, kind: 'wood' }, { tool: 1, size: 9 }, { tool: 1, used: -1 }]) assert.ok((await call('POST', `/api/printers/${U1}/nozzle`, bad)).status >= 400);
});

test('asks before fibers go through a soft nozzle, and not through a hardened one', () => {
  put(U1, u1('idle', 0, 0)); const p = m.printer(U1), cf = { filaments: [{ id: 1, type: 'PETG-CF' }] }, plain = { filaments: [{ id: 1, type: 'PLA' }] };
  assert.equal(m.softNozzle(p, cf, { 1: 1 }), '', 'head 2 is hardened'); assert.match(m.softNozzle(p, cf, { 1: 2 }), /not hardened.*Head 3/);
  m.saveNozzle(U1, 2, { kind: 'brass' }); assert.match(m.softNozzle(p, cf, { 1: 2 }), /Head 3 has one of brass/); assert.equal(m.softNozzle(p, plain, { 1: 2 }), '');
  assert.match(m.softNozzle(p, plain, { 1: 1 }) + m.softNozzle(p, { filaments: [{ id: 1, type: 'PETG' }] }, { 1: 1 }), /^$/);
  put(X1, { online: true, state: 'idle', nozzleKind: 'hardened', nozzleDiameter: 0.4, nozzles: [{ label: 'Nozzle', temp: 25, target: 0 }], slots: slots('PLA-CF') }); assert.equal(m.softNozzle(m.printer(X1), cf, { 1: 0 }), '', 'the printer says so itself');
});

test('cheap hours: over midnight, at weekends, and when the clock changes', async () => {
  const c = { from: '22:00', to: '06:00', weekend: true, tz: 'America/New_York' }, at = t => Date.parse(t);
  assert.ok(isCheap(c, at('2026-12-16T04:00:00Z'))); assert.ok(!isCheap(c, at('2026-12-16T17:00:00Z'))); assert.ok(isCheap(c, at('2026-12-19T17:00:00Z')), 'Saturday');
  assert.equal(nextTurn(c, at('2026-12-16T17:00:00Z'), true), at('2026-12-17T03:00:00Z')); assert.equal(nextTurn({ ...c, weekend: false }, at('2026-03-08T04:00:00Z'), false), at('2026-03-08T10:00:00Z'), 'an hour less that night');
  assert.equal(nextTurn({ ...c, from: '00:00', to: '23:59' }, at('2026-12-16T17:00:00Z'), false), at('2026-12-17T04:59:00Z'));
  m.savePrefs({ kwh: 0.4 }); assert.equal((await call('POST', '/api/cheap', { on: true, from: '22:00', to: '06:00', price: 0.1, tz: 'UTC' })).status, 200);
  assert.equal(m.pricesFor(at('2026-12-16T21:00:00Z'), at('2026-12-16T23:00:00Z')).kwh.toFixed(2), '0.25'); assert.equal(m.pricesFor(at('2026-12-16T10:00:00Z'), at('2026-12-16T12:00:00Z')).kwh.toFixed(2), '0.40');
  const v = m.cheapView(at('2026-12-16T12:00:00Z')); assert.deepEqual([v.now, v.starts, v.ends], [false, at('2026-12-16T22:00:00Z'), at('2026-12-17T06:00:00Z')]);
  for (const bad of [{ from: '25:00' }, { from: '06:00' }, { tz: 'Mars/Base' }, { price: 1000 }]) assert.equal((await call('POST', '/api/cheap', bad)).status, 400);
});

test('holds the next prints until the cheap hours, and not when power is cheap already', async () => {
  const hour = n => `${String((new Date().getUTCHours() + n + 24) % 24).padStart(2, '0')}:00`;
  put(X1, { online: true, state: 'idle', nozzleDiameter: 0.4, slots: [{ ...slots('PLA')[0], color: '#1F6FEB' }, { ...slots('PLA', 'PETG')[1], color: '#E4572E' }] });
  const t = tmp('t.3mf'); await make3mf(t); const id = await m.addFile(t, 'Night.gcode.3mf'); m.addWaiting({ fileId: id, plate: 1 });
  await call('POST', '/api/cheap', { on: true, from: hour(3), to: hour(6), tz: 'UTC' });
  const r = await call('POST', '/api/queue/start', { printers: [X1], cheap: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.failed, []); assert.equal(r.body.started.length, 1);
  const j = m.db.get("SELECT * FROM jobs WHERE printer_id = ? AND status = 'queued'", X1); assert.equal(m.snapshot().jobs.find(x => x.id === j.id).start_at, m.cheapView().starts);
  await call('POST', '/api/cheap', { from: hour(-1), to: hour(2) }); assert.match((await call('POST', '/api/queue/start', { printers: [X1], cheap: true })).body.error, /cheap now/);
  m.db.run('DELETE FROM jobs WHERE id = ?', j.id); m.setCheap({ on: false });
});

test('cleaning up: copies go and their history stays, versions and old files are only pointed out', async () => {
  assert.equal(stem('Bracket v2 (1).stl'), 'bracket'); assert.equal(stem('Bracket_final.gcode.3mf'), 'bracket'); assert.notEqual(stem('Bracket left.stl'), stem('Bracket right.stl'));
  const add = async (name, g) => { const t = tmp('t.gcode'); makeGcode(t, { gcode: g }); return m.addFile(t, name); };
  const one = await add('Hook.gcode'), two = await add('Hook (1).gcode'), other = await add('Hook v2.gcode', 'G1 X9 Y9 E0.2\n'.repeat(9000));
  m.db.run("INSERT INTO jobs (printer_id, file_id, plate, name, status, created, started, ended, progress) VALUES (?, ?, 1, 'Hook', 'done', 1, 1, 2, 100)", U1, two);
  let { body } = await call('GET', '/api/cleanup'); assert.deepEqual(body.same.map(g => g.map(x => x.id)), [[two, one]], 'the one that was printed stays'); assert.equal(body.versions.length, 1); assert.ok(body.versions[0].some(x => x.id === other));
  assert.equal((await call('POST', `/api/files/${other}/merge`, { into: two })).status, 409); assert.equal((await call('POST', `/api/files/${two}/merge`, { into: one })).status, 200);
  assert.equal(m.db.get("SELECT file_id FROM jobs WHERE name = 'Hook'").file_id, one); assert.ok(!m.fileList().some(f => f.id === two));
  m.db.run('UPDATE files SET added = ? WHERE id = ?', Date.now() - 400 * DAY, other); m.files = null; m.db.run('DELETE FROM files WHERE id = ?', one); ({ body } = await call('GET', '/api/cleanup')); assert.deepEqual(body.old.map(x => x.id), [other]);
});

test('forecast: from the last month and the queue, told once', async () => {
  m.db.run('DELETE FROM uses'); m.db.run('DELETE FROM spools'); m.db.run('DELETE FROM waiting'); alerts = [];
  for (const [name, material, color, remaining] of [['A', 'PETG', '#111111', 180], ['B', 'PETG', '#1a1a1a', 120], ['C', 'PLA', '#ffffff', 5000], ['D', 'ASA', '#cc0000', 50]]) m.saveSpool({ name, material, color, total: 5000, remaining });
  const use = (material, color, grams, ago) => m.db.run("INSERT INTO uses (at, brand, name, material, color, grams) VALUES (?, '', '', ?, ?, ?)", Date.now() - ago * DAY, material, color, grams);
  use('PETG', '#111111', 900, 29.9); use('PLA', '#ffffff', 300, 29.9);
  const f = m.forecastList(), petg = f[0]; assert.deepEqual([petg.material, petg.color, petg.left, petg.days], ['PETG', 'Black', 300, 10]); assert.ok(f.find(x => x.material === 'PLA').days > 400); assert.ok(!f.some(x => x.material === 'ASA'), 'never used');
  assert.equal(m.forecastWatch().length, 1); assert.equal(m.forecastWatch().length, 0); assert.match(alerts[0].title, /Black PETG runs out soon/);
  m.saveSpool({ name: 'E', material: 'PETG', color: '#111111', total: 3000, remaining: 3000 }); assert.equal(m.forecastWatch().length, 0); m.db.run("DELETE FROM spools WHERE name = 'E'"); assert.equal(m.forecastWatch().length, 1, 'again after a refill was used up');
});

test('failure patterns: names what stands out, not chance, and each cause once', () => {
  const names = new Map([[1, 'Snap'], [2, 'X1C']]), rows = [], add = (n, o) => { for (let i = 0; i < n; i++) rows.push({ t: Date.now() - DAY, d: 3600, s: 'done', p: 1, m: [['PLA', 20]], n: `Thing ${rows.length}`, ...o }); };
  add(60, {}); add(50, { p: 2 }); add(3, { s: 'failed' }); add(12, { p: 2, m: [['ABS', 30]] }); add(8, { p: 2, m: [['ABS', 30]], s: 'failed', r: 'Came off the bed' }); add(5, { s: 'cancelled' });
  const r = failurePatterns(rows, {}, names); assert.equal(r.judged, 133); assert.equal(r.failed, 11); assert.equal(r.list.length, 1, JSON.stringify(r.list.map(x => x.name)));
  assert.match(r.list[0].name, /^ABS/); assert.deepEqual([r.list[0].f, r.list[0].n, r.list[0].rate, r.list[0].reason], [8, 20, 40, 'Came off the bed']); assert.match(r.list[0].advice, /dish soap/);
  assert.deepEqual(failurePatterns(rows.filter(x => !x.m.some(y => y[0] === 'ABS')), {}, names).list, [], 'three in a hundred is nobody\'s fault'); assert.deepEqual(failurePatterns([], {}, names).list, []);
  assert.ok(Math.abs(chance(2, 2, 2, 4) - 1 / 6) < 1e-9); assert.equal(chance(0, 5, 3, 20).toFixed(6), '1.000000');
});

test('quotes: add up to the cent, are numbered, and stay with the project', async () => {
  assert.deepEqual(sums({ lines: [{ count: 3, each: 1.15 }, { count: 2, each: 4.35 }], off: 10, tax: 8.25 }), { net: 12.15, off: 1.22, tax: 0.9, total: 11.83 });
  const parts = share(100, [1, 1, 1]); assert.equal(parts.reduce((a, b) => a + b, 0).toFixed(2), '100.00'); assert.deepEqual(share(10, [0, 0]), [5, 5]);
  const id = m.saveProject({ name: 'Signs', customer: 'Sam' }), year = new Date().getFullYear(), body = { to: 'Sam', tax: 8, until: Date.now() + 14 * DAY, lines: [{ text: 'Sign', count: 4, each: 12.5 }], from: { name: 'My shop', days: 14, taxName: 'VAT' } };
  let r = await call('POST', `/api/projects/${id}/quote`, body); assert.equal(r.status, 200, JSON.stringify(r.body)); let q = m.snapshot().projects.find(p => p.id === id).quote; assert.deepEqual([q.no, q.state, q.lines.length], [`${year}-001`, 'draft', 1]);
  r = await call('POST', `/api/projects/${id}/quote`, { mark: 'sent' }); assert.equal(r.status, 200); await call('POST', `/api/projects/${id}/quote`, { ...body, tax: 0 }); q = m.snapshot().projects.find(p => p.id === id).quote; assert.deepEqual([q.no, q.state, q.tax], [`${year}-001`, 'sent', 0], 'changing it keeps its number');
  assert.equal((await call('GET', '/api/business')).body.taxName, 'VAT');
  for (const bad of [{ lines: [] }, { lines: [{ text: '', count: 1, each: 1 }] }, { lines: [{ text: 'x', count: 0, each: 1 }] }, { lines: [{ text: 'x', count: 1, each: -1 }] }, { mark: 'paid' }]) assert.equal((await call('POST', `/api/projects/${id}/quote`, bad)).status, 400);
  assert.equal((await call('DELETE', `/api/projects/${id}/quote`)).status, 200); assert.ok(m.db.get('SELECT 1 FROM projects WHERE id = ?', id), 'the project stays'); assert.ok(!m.snapshot().projects.find(p => p.id === id).quote);
  const next = m.saveProject({ name: 'More' }); assert.equal((await call('POST', `/api/projects/${next}/quote`, body)).body.no ?? m.snapshot().projects.find(p => p.id === next).quote.no, `${year}-002`);
});

test('the apps hear what the printers do, and speak up when the server went quiet during a print', async () => {
  put(X1, { online: true, state: 'printing', jobName: 'Boat.gcode.3mf', progress: 41.6, remaining: 5400, slots: [] }); put(U1, { online: true, state: 'paused', progress: 10, slots: [] });
  const { body } = await call('GET', '/api/brief'); assert.deepEqual(body.now.find(p => p.id === X1), { id: X1, name: 'X1C', state: 'printing', job: 'Boat', percent: 42, left: 90 }); assert.equal(body.now.find(p => p.id === U1).needs, true); assert.equal((await call('GET', '/api/brief', null, web)).status, 401);
  Object.assign(globalThis, { window: {}, addEventListener() {} }); const { silenceWatch } = await import('../public/native.js'); const said = [], w = silenceWatch(a => said.push(a.title)); let t = 0;
  const gone = (min, online) => { for (let i = 0; i < min * 60; i += 15) w.failed(t += 15000, online); };
  w.heard([{ name: 'X1C', state: 'idle' }]); gone(30); assert.deepEqual(said, [], 'nothing was printing');
  w.heard(body.now); gone(3); assert.deepEqual(said, []); gone(2); gone(60); assert.deepEqual(said, ["Print Bench doesn't answer"], 'once');
  w.heard(); w.heard(body.now); assert.equal(said[1], 'Print Bench answers again'); gone(3); w.heard(); gone(3); gone(30, false); assert.equal(said.length, 2, 'not while this computer itself is offline');
  t += 9 * 3600000; w.failed(t); assert.equal(said.length, 2, 'nor right after sleeping');
});
