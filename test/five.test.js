// The guided printer check, updating the server, wasted filament and color order, drying in time, learning from failures.
import http from 'node:http';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { readStatus } from '../lib/updater.js';
import { readSwaps, leastWaste } from '../lib/waste.js';
import { readDryers } from '../lib/drivers/bambu-dry.js';
import { groupByColor, spoolChanges } from '../public/colorsort.js';
import { make3mf, makeGcode } from './sims.js';

const HOUR = 36e5, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-five-')), tmp = n => path.join(dir, n);
let m, app, base, U1, X1, alerts = [], told = [], wants = [];
const call = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const slots = (...types) => types.map((type, i) => ({ id: i, label: `Slot ${i + 1}`, type, color: ['#FF6A13', '#222222', '#FFFFFF', '#00AA00'][i], remain: null }));
const put = (id, st) => { Object.defineProperty(m.drivers.get(id), 'status', { get: () => st, set() {}, configurable: true }); return st; };
const idle = (...types) => ({ online: true, state: 'idle', slots: slots(...types), nozzles: [{ temp: 25, target: 0 }], nozzleDiameter: 0.4, bed: { temp: 24, target: 0 }, light: false, firmware: '1.0' });
const offer = { slicer: 'Fake', nozzles: ['0.4'], nozzle: '0.4', qualities: [{ name: 'std', label: '0.20mm Standard', usual: true }], filaments: ['PLA', 'PETG'].map(t => ({ name: `Generic ${t}`, label: `Generic ${t}`, type: t })) };
const STL = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 9 0 0\nvertex 0 9 0\nendloop\nendfacet\nendsolid a\n';
const model = name => { fs.writeFileSync(tmp('one.stl'), STL); return m.addShape(tmp('one.stl'), name); };
const SET = { nozzle_temperature: ['250'], textured_plate_temp: ['70'], curr_bed_type: 'Textured PEI Plate', initial_layer_speed: '50', outer_wall_speed: '200', travel_speed: '500', enable_support: '0' };

before(async () => {
  m = new Manager({ dataDir: tmp('data'), driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`;
  U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' }); X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1five', secret: '12345678' });
  for (const id of [U1, X1]) m.drivers.get(id).close();
  put(U1, idle('PLA', 'PETG')); put(X1, idle('PETG', 'PLA'));
  m.slicer = { models: async () => ['x1c', 'u1'], choices: async () => offer, slice: async (file, name, w) => {
    wants.push(w); const f = tmp(`sliced-${wants.length}`), u1 = w.model === 'u1';
    if (u1) makeGcode(f); else await make3mf(f, { model: 'Bambu Lab X1 Carbon', plates: [{ filaments: [{ id: 1, type: w.filaments[0].name.split(' ')[1], color: w.filaments[0].color, g: 4 }], seconds: 600, objects: [[1, 'Left square'], [2, 'Right square']] }] });
    return { file: f, ext: u1 ? '.gcode' : '.gcode.3mf' };
  } };
  m.sliceHere = ['x1c', 'u1']; m.checkWait = 300;
  m.on('alert', (kind, title, body) => alerts.push({ kind, title, body }));
});
after(async () => { app.local.closeAllConnections(); app.local.close(); m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

// ---- the guided check
test('each step of the check is judged by what the printer does, not by what it was told', async () => {
  const d = m.drivers.get(X1), st = put(X1, idle('PETG', 'PLA')), run = async (step, b = {}) => { await call('POST', `/api/printers/${X1}/checks-run`, { step, ...b }); await m.checkRun; return m.checkOf(X1).done[step]; };
  let deaf = new Set();
  d.check = async () => [{ name: 'Address', level: 'ok', text: 'Yes.' }]; d.setLight = async v => { told.push(['light', v]); if (!deaf.has('light')) st.light = v; }; d.nextFrame = async () => ({ n: 1, buf: Buffer.alloc(5000) });
  d.upload = async () => { told.push(['upload']); }; d.start = async x => { told.push(['start']); if (deaf.has('start')) throw new Error('The printer refused.'); Object.assign(st, { state: 'printing', jobName: x.remoteName, layer: 1, progress: 1, skipped: [] }); m.track(X1, st); };
  d.pause = async () => { if (!deaf.has('pause')) st.state = 'paused'; }; d.resume = async () => { st.state = 'printing'; }; d.skip = async ids => { if (!deaf.has('skip')) st.skipped = ids; }; d.stop = async () => { st.state = 'cancelled'; m.track(X1, st); };
  assert.equal((await run('connect')).result, 'ok'); assert.equal((await run('camera')).result, 'ok');
  assert.equal((await run('light')).result, 'ok'); assert.deepEqual(told.splice(0), [['light', true], ['light', false]], 'and back to how it was');
  assert.equal((await call('POST', `/api/printers/${X1}/checks-run`, { step: 'pause' })).status, 409, 'needs the test print');
  assert.equal((await run('send')).result, 'ok'); assert.deepEqual(told.splice(0), [['upload']]); const made = m.fileList().filter(f => /^Printer check/.test(f.name)); assert.equal(made.length, 1); assert.equal(m.shapeList().length, 0, 'the model is not left behind');
  assert.equal((await call('POST', `/api/printers/${X1}/checks-run`, { step: 'start' })).status, 400, 'the bed first');
  assert.equal((await run('start', { bed: true })).result, 'ok'); assert.equal(m.fileList().filter(f => /^Printer check/.test(f.name)).length, 1, 'the same file');
  deaf.add('pause'); assert.equal((await run('pause')).result, 'bad', 'the command went through, but nothing happened'); assert.ok(m.checkOf(X1).done.pause.fix);
  deaf = new Set(); assert.equal((await run('pause')).result, 'ok'); assert.equal((await run('resume')).result, 'ok');
  deaf.add('skip'); assert.equal((await run('skip')).result, 'bad'); assert.equal(m.worksOn(X1, 'skip'), false); assert.deepEqual(m.snapshot().printers.find(p => p.id === X1).objects, [], 'leaving out is hidden');
  assert.equal(await m.rescue(m.printer(X1), m.checkJob(X1), [1], 'x'), false, 'and not used by itself');
  deaf = new Set(); assert.equal((await run('skip')).result, 'ok'); assert.equal(m.objects(X1).filter(o => o.skipped).length, 1);
  assert.equal((await run('stop')).result, 'ok'); assert.equal(m.checkJob(X1), null);
  deaf.add('start'); assert.equal((await run('start', { bed: true })).result, 'bad'); assert.match(m.nextFor(m.printer(X1)).why, /printer check/, 'the queue starts nothing there'); m.db.run('DELETE FROM jobs');
});
test('a person has the last word, and an update of the printer asks for a new check', async () => {
  assert.equal((await call('POST', `/api/printers/${X1}/checks`, { step: 'slots', result: 'ok' })).status, 200); assert.equal((await call('POST', `/api/printers/${X1}/checks`, { step: 'nope', result: 'ok' })).status, 400);
  await call('POST', `/api/printers/${X1}/checks`, { step: 'start', result: 'ok' }); assert.ok(m.worksOn(X1, 'start')); assert.equal(m.checkOf(X1).stale, false);
  put(X1, { ...idle('PETG', 'PLA'), firmware: '2.0' }); assert.equal(m.checkOf(X1).stale, true);
  await call('POST', `/api/printers/${X1}/checks`, { step: 'light', result: 'bad' }); assert.equal(m.snapshot().printers.find(p => p.id === X1).status.light, null); assert.equal(m.drivers.get(X1).status.light, false);
  put(X1, { ...idle(), online: false }); assert.equal((await call('POST', `/api/printers/${X1}/checks-run`, { step: 'light' })).status, 409); put(X1, idle('PETG', 'PLA'));
  await call('DELETE', `/api/printers/${X1}/checks`); assert.deepEqual(m.checkOf(X1).done, {}); assert.ok(m.worksOn(X1, 'light'));
});

// ---- updating the server
test('the app only leaves a note, and not at a bad moment', async () => {
  assert.equal(m.updateView(), null, 'not on a PC'); assert.notEqual((await call('POST', '/api/update', { what: 'update' })).status, 200);
  const says = t => { fs.mkdirSync(tmp('data/update'), { recursive: true }); fs.writeFileSync(tmp('data/update/status'), t); }, now = Math.floor(Date.now() / 1000);
  says(`seen=${now - 900}\nstate=idle\n`); assert.equal(m.updateView().helper, false); assert.equal((await call('POST', '/api/update', { what: 'update' })).status, 409, 'nobody would read it');
  says(`seen=${now}\nstate=idle\nbehind=2\nnext=9.9.9\nbranch=main\nnews=One <b>\nnews=Two\nodd=1\n`); const v = m.updateView(); assert.deepEqual([v.helper, v.behind, v.next, v.news], [true, 2, '9.9.9', ['One <b>', 'Two']]);
  m.db.run("INSERT INTO jobs (printer_id, name, plate, status, created) VALUES (?, 'Vase', 1, 'sending', 1)", X1); assert.match((await call('POST', '/api/update', { what: 'update' })).body.error, /Vase/); m.db.run('DELETE FROM jobs');
  assert.equal((await call('POST', '/api/update', { what: 'rm -rf' })).status, 400); assert.equal((await call('POST', '/api/update', { what: 'update' })).status, 200); assert.equal(fs.readFileSync(tmp('data/update/update'), 'utf8'), ''); assert.equal(m.updateView().asked, 'update');
  assert.equal(readStatus('state=evil\nsaid=' + 'x'.repeat(999)).state, 'idle'); fs.rmSync(tmp('data/update'), { recursive: true });
});
const SH = ['C:/Program Files/Git/bin/sh.exe', '/bin/sh'].find(f => fs.existsSync(f));
/** Docker for the script: "images" are files that hold a version, and the container answers with the one it was started from. */
const DOCKER = `#!/bin/sh
F="$FAKE"; echo "$*" >> "$F/log"
fix() { printf %s "$1" | sed "s#/data/#$F/data/#g; s#/app/package.json#$F/app.json#g"; }
case "$1 $2" in
  "compose exec") for a; do c="$a"; done; [ -f "$F/up" ] || exit 1; printf '{ "version": "%s" }' "$(cat "$F/up")" > "$F/app.json"; PORT=$(cat "$F/port") sh -c "$(fix "$c")" ;;
  "compose run") for a; do c="$a"; done; [ -f "$F/up" ] && exit 9; sh -c "$(fix "$c")" ;;
  "compose build") [ -f "$F/nobuild" ] && exit 1; sed -n 's/.*"version": "\\([^"]*\\)".*/\\1/p' package.json > "$F/img-print-bench" ;;
  "compose stop") rm -f "$F/up" ;;
  "compose up") v=$(cat "$F/img-print-bench"); if [ "$v" = "$(cat "$F/broken" 2>/dev/null)" ]; then echo spoiled > "$F/data/printbench.db"; : > "$F/up"; else echo "$v" > "$F/up"; fi ;;
  "image tag") cp "$F/img-$3" "$F/img-$4" ;;
  "image inspect") for a; do c="$a"; done; cat "$F/img-$c" 2>/dev/null ;;
  "inspect print-bench-slicer") exit 1 ;;
esac
`;
const run = (file, args, o) => new Promise((ok, no) => execFile(file, args, o, (e, out) => (e ? no(e) : ok(out.trim()))));
/** A server with version 1.0.0 running, and a place to release new versions from. */
async function server(name) {
  const root = tmp(name).replaceAll('\\', '/'), F = `${root}/fake`, here = `${root}/here`, dev = `${root}/dev`;
  for (const d of [`${F}/data`, `${root}/bin`, `${dev}/tools`]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(`${root}/bin/docker`, DOCKER, { mode: 0o755 }); fs.writeFileSync(`${dev}/tools/updater.sh`, fs.readFileSync('tools/updater.sh', 'utf8').replaceAll('\r', ''));
  const git = (cwd, ...a) => run('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { cwd });
  const release = async (v, text) => { fs.writeFileSync(`${dev}/package.json`, `{\n  "name": "x",\n  "version": "${v}"\n}\n`); await git(dev, 'add', '-A'); await git(dev, 'commit', '-qm', text); await git(dev, 'push', '-q', 'origin', 'main'); };
  await git(root, 'init', '-q', '--bare', '-b', 'main', 'hub'); await git(dev, 'init', '-q', '-b', 'main'); await git(dev, 'remote', 'add', 'origin', `${root}/hub`);
  await release('1.0.0', 'First'); await git(root, 'clone', '-q', 'hub', 'here'); fs.writeFileSync(`${F}/up`, '1.0.0\n'); fs.writeFileSync(`${F}/img-print-bench`, '1.0.0\n'); fs.writeFileSync(`${F}/data/printbench.db`, 'good data\n');
  // The app itself: it answers while a version that works is up. The script's own question goes through a real shell and over real HTTP.
  const web = http.createServer((q, r) => { r.statusCode = q.url === '/api/me' && fs.readFileSync(`${F}/up`, 'utf8').trim() ? 200 : 500; r.end('{}'); }); await new Promise(r => web.listen(0, '127.0.0.1', r)); web.unref(); fs.writeFileSync(`${F}/port`, String(web.address().port));
  const env = { ...process.env, FAKE: F, UPDATER_WAIT: '0', UPDATER_TRIES: '3', PATH: `${root}/bin${path.delimiter}${process.env.PATH}` };
  const minute = async want => { if (want) { fs.mkdirSync(`${F}/data/update`, { recursive: true }); fs.writeFileSync(`${F}/data/update/${want}`, ''); } await run(SH, [`${here}/tools/updater.sh`], { env, cwd: root }); return readStatus(fs.readFileSync(`${F}/data/update/status`, 'utf8')); };
  return { F, here, release, minute, version: () => JSON.parse(fs.readFileSync(`${here}/package.json`, 'utf8')).version, up: () => fs.readFileSync(`${F}/up`, 'utf8').trim(), data: n => fs.readFileSync(`${F}/data/${n}`, 'utf8') };
}
describe('the script on the server', { skip: !SH && 'needs sh', concurrency: true }, () => {
  test('looks once an hour, and updates when asked', async () => {
    const x = await server('srv1'); let s = await x.minute(); assert.deepEqual([s.behind, s.branch], [0, 'main']);
    await x.release('1.1.0', 'Cats & "dogs"'); assert.equal((await x.minute()).behind, 0); s = await x.minute('look'); assert.deepEqual([s.behind, s.next, s.news, x.version()], [1, '1.1.0', ['Cats & "dogs"'], '1.0.0'], 'only looked');
    s = await x.minute('update'); assert.deepEqual([s.state, s.from, s.to, s.behind, x.version(), x.up()], ['done', '1.0.0', '1.1.0', 0, '1.1.0', '1.1.0']); assert.equal(x.data('update/before/printbench.db'), 'good data\n'); assert.ok(!fs.existsSync(`${x.F}/data/update/update`));
    assert.equal((await x.minute()).state, 'done', 'the result stays to be read'); assert.ok(!fs.existsSync(`${x.here}/.git/print-bench-lock`));
  });
  test('what went wrong before is forgotten once the server was updated by hand', async () => {
    const x = await server('srv4'); await x.release('1.2.0', 'Broken one'); fs.writeFileSync(`${x.F}/broken`, '1.2.0\n'); assert.equal((await x.minute('update')).state, 'back'); assert.equal((await x.minute()).state, 'back', 'it stays to be read');
    await run('git', ['pull', '-q'], { cwd: x.here }); fs.writeFileSync(`${x.F}/up`, '1.2.0\n'); const s = await x.minute(); assert.deepEqual([s.state, s.said || ''], ['idle', '']); assert.equal((await x.minute()).state, 'idle');
  });
  test('goes back to the old version and data when the new one does not start', async () => {
    const x = await server('srv2'); await x.release('1.2.0', 'Broken one'); fs.writeFileSync(`${x.F}/broken`, '1.2.0\n'); const s = await x.minute('update');
    assert.deepEqual([s.state, x.version(), x.up(), x.data('printbench.db')], ['back', '1.0.0', '1.0.0', 'good data\n']); assert.match(s.said, /1\.2\.0 did not start/);
  });
  test('changes nothing when it can\'t be built, or when files were changed by hand', async () => {
    const x = await server('srv3'); await x.release('1.3.0', 'Next'); fs.writeFileSync(`${x.F}/nobuild`, ''); let s = await x.minute('update'); assert.deepEqual([s.state, x.version(), x.up()], ['failed', '1.0.0', '1.0.0']); fs.rmSync(`${x.F}/nobuild`);
    fs.writeFileSync(`${x.here}/package.json`, '{ "version": "mine" }\n'); s = await x.minute('update'); assert.equal(s.state, 'failed'); assert.match(s.said, /changed by hand/); assert.deepEqual([x.version(), x.up()], ['mine', '1.0.0'], 'nobody\'s changes are thrown away');
  });
});

// ---- colors
test('what is rinsed away depends on how many nozzles there are', async () => {
  const s = await readSwaps(Readable.from([Buffer.from('T0\nG1 X1\nT1\nT1000\nT0 ; again\nT1\nT2\n; flush_volumes_matrix = 0,100,200,300,0,50,10,20,0\n; flush_multiplier = 2\n')]));
  assert.deepEqual([s.seq, s.times, s.matrix.length], [[0, 1, 0, 1, 2], 2, 9]);
  const cost = (a, b) => s.matrix[a * 3 + b] * s.times;
  assert.deepEqual(leastWaste(s.seq, 1, cost), { volume: 200 + 600 + 200 + 100, swaps: 4 }); assert.deepEqual(leastWaste(s.seq, 2, cost), { volume: 100, swaps: 1 }, 'the third joins the second'); assert.deepEqual(leastWaste(s.seq, 3, cost), { volume: 0, swaps: 0 });
  const t = tmp('two'); await make3mf(t, { model: 'Bambu Lab X1 Carbon', plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#FF6A13', g: 20 }, { id: 2, type: 'PLA', color: '#222222', g: 20 }], seconds: 3600 }], gcode: 'T0\nG1 X1\nT1\nG1 X2\nT0\n; flush_volumes_matrix = 0,500,500,0\n' });
  const id = await m.addFile(t, 'Two colors.gcode.3mf'), r = (await call('GET', `/api/files/${id}/waste?plate=1`)).body, of = p => r.printers.find(x => x.id === p);
  assert.deepEqual([r.changes, of(X1).swaps, of(X1).grams, of(X1).guess, of(U1).grams], [2, 2, 1.2, false, 0]);
});
test('prints that share a spool come after each other, and dates stay first', async () => {
  const R = { type: 'PLA', color: '#FF0000' }, B = { type: 'PLA', color: '#0000FF' }, P = { type: 'PETG', color: '#FF0000' }, list = [[1, R], [2, B], [3, R], [4, B], [5, P], [6, R]].map(([id, ...need]) => ({ id, need }));
  assert.equal(spoolChanges(list, [R], 1), 5); const g = groupByColor(list, [R], 1); assert.deepEqual([g.order.map(x => x.id), g.after], [[1, 3, 6, 2, 4, 5], 2]);
  list[4].due = 99; assert.equal(groupByColor(list, [R], 1).order[0].id, 5); assert.equal(groupByColor(list, [R, B, P], 3).after, 0);
  const f = m.fileList()[0].id, ids = [1, 2, 3].map(() => { m.addWaiting({ fileId: f, plate: 1, copies: 1 }); return m.db.get('SELECT MAX(id) AS n FROM waiting').n; });
  assert.equal((await call('POST', '/api/queue/order', { ids: ids.slice(1) })).status, 409, 'one is missing'); await call('POST', '/api/queue/order', { ids: [ids[2], ids[0], ids[1]] });
  assert.deepEqual(m.db.all('SELECT id FROM waiting ORDER BY position, id').map(w => w.id), [ids[2], ids[0], ids[1]]); m.db.run('DELETE FROM waiting');
});

// ---- drying
test('a spool ages by the air it is in, and the AMS starts in time for a planned print', async () => {
  const now = Date.now(), spool = (material, printer, slot, place = '') => Number(m.db.run("INSERT INTO spools (name, material, color, total, remaining, printer_id, slot, place, dried, air_at) VALUES (?, ?, '#FF6A13', 1000, 900, ?, ?, ?, ?, ?)", `My ${material}`, material, printer, slot, place, now - 99 * HOUR, now - 10 * HOUR).lastInsertRowid);
  const dryer = { unit: 0, zone: 0, left: 0, name: 'AMS A', empty: false, kinds: ['PLA', 'PETG'], best: 'PETG', cant: [], slots: [0, 1, 2, 3] }, st = put(X1, { ...idle('PETG', 'PLA'), damp: { 0: 25 }, dryers: [dryer] });
  const a = spool('PETG', X1, 0), b = spool('PLA', null, null), c = spool('PLA', null, null, 'Dry box 2'), air = id => Math.round(m.db.get('SELECT air FROM spools WHERE id = ?', id).air);
  await m.dryTick(now); assert.deepEqual([air(a), air(b), air(c)], [5, 10, 1], 'half as fast at half the humidity, hardly in a box');
  m.db.run('UPDATE spools SET air = 400 WHERE id = ?', a); assert.equal(m.dryView().spools[a].pct, 115); assert.equal(m.snapshot().spools[0].air, undefined);
  const f = tmp('petg'); await make3mf(f, { model: 'Bambu Lab X1 Carbon', plates: [{ filaments: [{ id: 1, type: 'PETG', color: '#FF6A13', g: 30 }], seconds: 3600 }] }); const id = await m.addFile(f, 'Outdoor.gcode.3mf'), j = m.enqueue({ fileId: id, printerId: X1, plate: 1 }), at = now + 20 * HOUR;
  m.db.run('UPDATE jobs SET start_at = ?, start_with = ? WHERE id = ?', at, '{"mapping":{"1":0}}', j);
  const sent = []; m.drivers.get(X1).dry = async (d, kind, hours) => { sent.push([kind, hours]); dryer.left = hours * 60; };
  assert.equal((await call('POST', '/api/drying', { mode: 'auto' })).status, 400, 'not without saying so'); await call('POST', '/api/drying', { mode: 'auto', sure: true });
  const [p] = m.dryView().plan; assert.deepEqual([p.spool, p.hours, p.can, p.from], [a, 12, true, at - 12.5 * HOUR]);
  await m.dryTick(now + HOUR); assert.deepEqual(sent, [], 'too early'); st.state = 'printing'; await m.dryTick(now + 8 * HOUR); assert.deepEqual(sent, [], 'not while it prints'); st.state = 'idle';
  await m.dryTick(now + 9 * HOUR); assert.deepEqual(sent, [['PETG', 8]], 'as long as there is still time for'); assert.match(alerts.at(-1).title, /X1C is drying My PETG/);
  dryer.left = 5; await m.dryTick(now + 17 * HOUR); dryer.left = 0; await m.dryTick(now + 17.1 * HOUR); assert.equal(air(a), 0); assert.equal(m.dryView().plan.length, 0); assert.match(alerts.at(-1).title, /done drying/);
  m.db.run('UPDATE spools SET air = 400 WHERE id = ?', a); dryer.left = 600; await m.dryTick(now + 17.2 * HOUR); dryer.left = 0; await m.dryTick(now + 17.3 * HOUR); assert.equal(air(a), 400, 'stopped early changes nothing');
  st.dryers = []; m.setDrying({ mode: 'remind' }); const n = alerts.length; m.dryTold.clear(); await m.dryTick(now + 17.4 * HOUR); await m.dryTick(now + 17.5 * HOUR); assert.equal(alerts.length, n + 1, 'told once'); assert.match(alerts.at(-1).body, /can't dry filament by itself/);
  m.setDrying({ mode: 'off' }); assert.deepEqual(m.dryView().plan, []); await call('POST', `/api/spools/${a}/dried`, {}); assert.equal(air(a), 0);
  assert.deepEqual(readDryers({ fun2: '20', ams: { ams: [{ id: '1', info: '3', tray: [{ id: '0' }, { id: '3' }] }] } })[0].slots, [4, 7]);
  m.db.run('DELETE FROM jobs'); m.db.run('DELETE FROM spools'); put(X1, idle('PETG', 'PLA'));
});

// ---- learning
test('one change at a time is tried after failures, kept when it helps, and dropped when it fails again', async () => {
  const shape = await model('Hook.stl'), ask = { printerId: X1, nozzle: '0.4', quality: 'std', support: 'none', brim: 'auto', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [{ name: 'Generic PETG', color: '#FF6A13', slot: 0 }] };
  const slice = async b => { const n = await m.startSlice(shape, b || ask); await m.slices.get(n).ready; const f = m.slices.get(n).fileId; m.db.run('UPDATE files SET meta = ? WHERE id = ?', JSON.stringify({ ...m.file(f).meta, settings: SET }), f); m.files = null; return f; };
  let t = Date.now() - 9 * HOUR; const ended = (file, status, reason = '') => m.db.run("INSERT INTO jobs (printer_id, file_id, name, plate, status, reason, created, started, ended, progress, grams) VALUES (?, ?, 'Hook (X1 Carbon, std)', 1, ?, ?, 1, ?, ?, 50, 4)", X1, file, status, reason, t, t += HOUR);
  const f1 = await slice(); assert.equal(m.madeOf(f1).b.brim, 'auto'); assert.equal(m.fileList().find(f => f.id === f1).made, undefined, 'not sent to the page');
  ended(f1, 'failed', 'Came off the bed'); await m.learnTick(); assert.equal(m.learned.length, 0, 'once is nothing');
  ended(f1, 'failed', 'Came off the bed'); await m.learnTick(); assert.deepEqual(m.learned.map(x => [x.change, x.n, x.can]), [['brim', 2, true]]);
  wants = []; const r = (await call('POST', '/api/trials', { key: m.learned[0].key })).body; await m.slices.get(r.slice).ready; assert.deepEqual([wants.length, wants[0].brim, wants[0].support], [1, 'wide', 'none']);
  const own = m.db.get('SELECT * FROM trials'); assert.ok(m.db.get("SELECT 1 FROM jobs WHERE file_id = ? AND status = 'queued'", own.file_id), 'queued'); assert.equal(m.learned.length, 0, 'nothing else meanwhile');
  m.db.run("DELETE FROM jobs WHERE status = 'queued'"); m.db.run('UPDATE files SET meta = ? WHERE id = ?', JSON.stringify({ ...m.file(own.file_id).meta, settings: SET }), own.file_id); m.files = null;
  ended(own.file_id, 'failed', 'Came off the bed'); await m.learnTick(); assert.equal(m.db.get('SELECT state FROM trials').state, 'dropped'); assert.match(alerts.at(-1).title, /didn't help/); assert.equal(m.learned[0].change, 'bed'); assert.equal(m.learned[0].title, 'Bed at 75° instead of 70°');
  wants = []; const r2 = await m.startTrial(m.learned[0].key); await m.slices.get(r2.slice).ready; assert.equal(wants[0].brim, 'auto', 'the one that did not help is gone'); assert.deepEqual(wants[0].filaments[0].own.textured_plate_temp, ['75']); m.db.run("DELETE FROM jobs WHERE status = 'queued'");
  const two = m.db.get('SELECT * FROM trials ORDER BY id DESC'); ended(two.file_id, 'failed', 'Ran out of filament'); await m.learnTick(); assert.equal(m.db.get('SELECT state FROM trials WHERE id = ?', two.id).state, 'trying', 'that says nothing about the change');
  ended(two.file_id, 'done'); await m.learnTick(); assert.equal(m.db.get('SELECT state FROM trials WHERE id = ?', two.id).state, 'kept'); assert.deepEqual(m.learned, []);
  wants = []; const f3 = await slice(); assert.deepEqual(wants[0].filaments[0].own.textured_plate_temp, ['75'], 'used from now on'); assert.deepEqual(m.madeOf(f3).lessons, [two.id]);
  wants = []; await slice({ ...ask, printerId: U1 }); assert.equal(wants[0].filaments[0].own, undefined, 'only on that printer');
  t = Date.now() + 1000; ended(f3, 'failed', 'Came off the bed'); await m.learnTick(); assert.equal(m.db.get('SELECT state FROM trials WHERE id = ?', two.id).state, 'dropped', 'until it fails with it');
});
test('a suggestion can be passed over, and one without the model is only advice', async () => {
  const f = tmp('far'); await make3mf(f, { model: 'Bambu Lab X1 Carbon', plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#222222', g: 30 }], seconds: 3600 }] }); const id = await m.addFile(f, 'Elsewhere.gcode.3mf');
  for (const i of [1, 2]) m.db.run("INSERT INTO jobs (printer_id, file_id, name, plate, status, created, started, ended, progress, grams) VALUES (?, ?, 'Elsewhere', 1, 'failed', 1, ?, ?, 50, 4)", X1, id, Date.now() - i * HOUR, Date.now() - i * HOUR + 1000);
  await m.learnTick(); const x = m.learned.find(i => i.name === 'Elsewhere'); assert.deepEqual([x.change, x.can, x.shape], ['brim', false, null]); assert.equal((await call('POST', '/api/trials', { key: x.key })).status, 409);
  assert.equal((await call('POST', '/api/trials/skip', { key: x.key })).status, 200); assert.equal(m.learned.find(i => i.name === 'Elsewhere').change, 'support'); assert.ok(!m.trialView().list.some(t => t.name === 'elsewhere'));
});
