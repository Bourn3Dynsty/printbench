// Slicing from the app, the slicer next to the server, Klipper tools, and files that are on a printer already.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import yazl from 'yazl';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { Slicer, checkWant, look3mf, plain3mf, scaleItems, scaleShape, tidy } from '../lib/slice.js';
import { linkSidecar, SIDECAR } from '../lib/sidecar.js';
import { readZip } from '../lib/files.js';
import { Desktop } from '../desktop/desktop.js';
import { pickFilament } from '../public/match.js';
import { bambuSim, u1Sim, make3mf, makeGcode, FRAMES } from './sims.js';
import { hookStl } from './shape.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-slice-')), tmp = n => path.join(dir, n);
const until = async (fn, what) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail(`timed out waiting for ${what}`); };
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
const want = more => ({ model: 'x1c', nozzle: '0.4', quality: '0.20mm Standard @BBL X1C', support: 'none', brim: 'auto', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [{ name: 'Bambu PLA Basic @BBL X1C', color: '#1f6feb' }], ...more });
const zip = async (to, files) => { const z = new yazl.ZipFile(); for (const [n, v] of Object.entries(files)) z.addBuffer(Buffer.from(v), n); z.end(); await new Promise(r => z.outputStream.pipe(fs.createWriteStream(to)).on('close', r)); };

let x1, u1, m, app, base, X1, U1, slicer, seen;
const call = async (method, url, body, more = {}) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1', ...more }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };

before(async () => {
  // A made-up slicer: small profiles of the same kind, and a program that writes down what it was asked.
  const root = tmp('studio/resources/profiles'), base1 = { type: 'process', instantiation: 'false', layer_height: '0.2', post_process: ['evil.exe'] };
  put(path.join(root, 'BBL.json'), { machine_list: [{ name: 'Bambu Lab X1 Carbon 0.4 nozzle', sub_path: 'machine/x.json' }], process_list: [{ name: 'base', sub_path: 'process/base.json' }, { name: '0.20mm Standard @BBL X1C', sub_path: 'process/std.json' }], filament_list: [{ name: 'Bambu PLA Basic @BBL X1C', sub_path: 'filament/pla.json' }] });
  put(path.join(root, 'BBL/machine/x.json'), { name: 'Bambu Lab X1 Carbon 0.4 nozzle', default_print_profile: '0.20mm Standard @BBL X1C' });
  put(path.join(root, 'BBL/process/base.json'), base1); put(path.join(root, 'BBL/process/std.json'), { name: '0.20mm Standard @BBL X1C', inherits: 'base', instantiation: 'true', wall_loops: '3', compatible_printers: ['Bambu Lab X1 Carbon 0.4 nozzle'] });
  put(path.join(root, 'BBL/filament/pla.json'), { name: 'Bambu PLA Basic @BBL X1C', instantiation: 'true', filament_type: ['PLA'], filament_id: 'GFA00', compatible_printers: ['Bambu Lab X1 Carbon 0.4 nozzle'] });
  put(tmp('studio/bambu-studio.exe'), 'x'); await make3mf(tmp('result.gcode.3mf'), { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', grams: 6 }], objects: [[1, 'Hook']] }] });
  put(tmp('fake.mjs'), `import fs from 'node:fs'; const a = process.argv.slice(2), get = k => a[a.indexOf(k) + 1];
    fs.writeFileSync(${JSON.stringify(tmp('seen.json'))}, JSON.stringify({ args: a, process: JSON.parse(fs.readFileSync(get('--load-settings').split(';')[1])), filaments: get('--load-filaments').split(';').map(f => JSON.parse(fs.readFileSync(f))) }));
    if (fs.existsSync(${JSON.stringify(tmp('refuse'))})) { fs.writeFileSync(get('--outputdir') + '/result.json', JSON.stringify({ error_string: 'Some objects are outside the plate' })); process.exit(1); }
    fs.copyFileSync(${JSON.stringify(tmp('result.gcode.3mf'))}, get('--outputdir') + '/out.gcode.3mf');`);
  fs.mkdirSync(tmp('temp')); seen = () => JSON.parse(fs.readFileSync(tmp('seen.json'), 'utf8'));
  slicer = new Slicer({ launcher: { list: async () => [{ id: 'bambu', file: tmp('studio/bambu-studio.exe') }] }, temp: tmp('temp'), run: (f, args, o) => spawn(process.execPath, [tmp('fake.mjs'), ...args], o) });

  x1 = await bambuSim({ serial: 'X1S', secret: '12345678', frame: FRAMES.x1c, uploads: tmp('sd'), product: 'Bambu Lab X1 Carbon' }); u1 = await u1Sim();
  m = new Manager({ dataDir: tmp('data'), slicer, driverOptions: { bambu: { mqttPort: x1.mqttPort, ftpPort: x1.ftpPort, rtspPort: x1.rtspPort, ackMs: 1500 }, moonraker: { port: u1.port, pollMs: 50 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') }); await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`;
  X1 = m.savePrinter({ model: 'x1c', name: 'X1', host: '127.0.0.1', serial: 'X1S', secret: '12345678' }); U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' });
  for (const id of [X1, U1]) await until(() => m.drivers.get(id).status.online, 'the printers');
});
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); x1.close(); u1.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

test('only listed choices reach the slicer, and a 3MF loses what could run or be sent to a printer', async () => {
  for (const bad of [{ model: 'ender' }, { nozzle: '0.5' }, { support: '__proto__' }, { brim: 'x' }, { bed: 'Glass; rm' }, { infill: 101 }, { walls: 0 }, { copies: 51 }, { scale: 5 }, { filaments: [] }]) assert.throws(() => checkWant(want(bad)), undefined, JSON.stringify(bad));
  assert.deepEqual(checkWant(want({ extra: 'x', turn: 'yes', filaments: [{ name: 'a', color: 'red', side: 'up' }] })).filaments, [{ name: 'a', color: '#808080', side: 'left' }]);
  const own = { layer_height: '0.2', filament_colour: ['#FF0000', '#00FF00'], filament_type: ['PLA', 'PETG'], post_process: ['evil'], machine_start_gcode: 'M104 S999', print_host: 'x', printhost_apikey: 'k', deep: { a: 1 }, 'b/d': '1' };
  assert.deepEqual(Object.keys(tidy(JSON.stringify(own))), ['layer_height', 'filament_colour', 'filament_type']); assert.equal(tidy('[]'), null); assert.equal(tidy('{'), null);
  const model = '<model><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 10 20 0"/><item objectid="2"/></build></model>';
  await zip(tmp('p.3mf'), { '3D/3dmodel.model': model, 'Metadata/project_settings.config': JSON.stringify(own), 'Metadata/model_settings.config': '<config><plate><model_instance><metadata key="object_id" value="1"/><metadata key="instance_id" value="0"/></model_instance><model_instance><metadata key="object_id" value="2"/><metadata key="instance_id" value="0"/></model_instance></plate><plate></plate></config>', 'Metadata/plate_1.gcode': 'M104 S999', 'Auxiliaries/x.exe': 'x' });
  const l = await look3mf(tmp('p.3mf')); assert.deepEqual([l.colors, l.plates, l.list.map(p => p.parts)], [[{ color: '#FF0000', type: 'PLA' }, { color: '#00FF00', type: 'PETG' }], 2, [2, 0]]);
  await plain3mf(tmp('p.3mf'), tmp('q.3mf'), l.own, 2); const { names, data } = await readZip(tmp('q.3mf'), n => /model$|project/.test(n));
  assert.deepEqual([...names].sort(), ['3D/3dmodel.model', 'Metadata/model_settings.config', 'Metadata/project_settings.config']); assert.ok(!String(data.get('Metadata/project_settings.config')).includes('evil')); assert.match(String(data.get('3D/3dmodel.model')), /transform="2 0 0 0 2 0 0 0 2 20 40 0"/);
  assert.match(scaleItems('<item objectid="2"/>', 0.5), /transform="0.5 0 0 0 0.5 0 0 0 0.5 0 0 0"\/>/);
  const big = scaleShape(hookStl(), '.stl', 2), was = hookStl(); for (const i of [0, 4, 8]) assert.equal(big.readFloatLE(84 + 50 * 5 + 12 + i), was.readFloatLE(84 + 50 * 5 + 12 + i) * 2);
  assert.equal(String(scaleShape(Buffer.from('v 1 2 3\nvn 1 1 1\n'), '.obj', 3)), 'v 3 6 9\nvn 1 1 1\n');
});

test('a model is sliced from the page, joins the files and can be printed', async () => {
  await until(() => m.sliceHere, 'the slicers'); assert.deepEqual(m.snapshot().sliceModels, ['x1c']); await assert.rejects(slicer.choices('p3c'), /does not know the P3C yet/);
  fs.writeFileSync(tmp('in'), hookStl()); const id = await m.addShape(tmp('in'), 'Wall hook.stl', 'Home');
  const c = (await call('GET', '/api/slice?model=x1c')).body; assert.deepEqual([c.slicer, c.nozzles, c.qualities.map(q => [q.label, q.usual]), c.filaments.map(f => [f.label, f.type, f.code])], ['Bambu Studio', ['0.4'], [['0.20mm Standard', true]], [['Bambu PLA Basic', 'PLA', 'GFA00']]]);
  assert.match((await call('GET', '/api/slice?model=u1')).body.error, /needs Snapmaker Orca/); assert.equal((await call('GET', '/api/slice?model=__proto__')).status, 400);
  assert.deepEqual((await call('GET', `/api/shapes/${id}/slice`)).body, { colors: [], plates: 1 });
  const n = (await call('POST', `/api/shapes/${id}/slice`, { ...want({ walls: 4, support: 'tree', infill: 30 }), model: 'u1', printerId: X1 })).body.id, job = () => m.snapshot().slices.find(s => s.id === n);
  await until(() => job().state !== 'busy', 'the slicing'); assert.equal(job().error, ''); assert.deepEqual(Object.keys(job()).sort(), ['at', 'error', 'fileId', 'id', 'model', 'name', 'printerId', 'shapeId', 'state', 'where']);
  const f = m.snapshot().files.find(x => x.id === job().fileId); assert.deepEqual([f.name, f.folder, f.meta.plates[0].objects[0].name], ['Wall hook (X1 Carbon, 0.20mm).gcode.3mf', 'Home', 'Hook']);
  const s = seen(); assert.deepEqual([s.process.wall_loops, s.process.sparse_infill_density, s.process.support_type, s.process.layer_height, s.process.post_process], ['4', '30%', 'tree(auto)', '0.2', undefined]); assert.deepEqual(s.filaments[0].filament_colour, ['#1F6FEB']);
  assert.deepEqual(fs.readdirSync(tmp('temp')), []);
  // What can go wrong is said in words, and nothing is added.
  const before = m.snapshot().files.length, run = async more => { const r = await call('POST', `/api/shapes/${id}/slice`, { ...want(more), printerId: X1 }); if (!r.body.id) return r.body.error; await until(() => m.slices.get(r.body.id).state !== 'busy', 'the slicing'); return m.slices.get(r.body.id).error; };
  assert.match(await run({ copies: 5 }), /Only 1 fits/); assert.match(await run({ walls: 99 }), /walls/); fs.writeFileSync(tmp('refuse'), ''); assert.match(await run({}), /does not fit/); fs.rmSync(tmp('refuse'));
  assert.equal(m.snapshot().files.length, before); assert.deepEqual(fs.readdirSync(tmp('temp')), []);
  assert.equal((await call('DELETE', `/api/slices/${n}`)).status, 200); assert.equal(job(), undefined); assert.ok(m.logList().some(r => r.what === 'Sliced Wall hook.stl'));
  const step = await (async () => { fs.writeFileSync(tmp('in'), 'ISO'); return m.addShape(tmp('in'), 'Box.step'); })(); assert.match((await call('POST', `/api/shapes/${step}/slice`, { ...want(), printerId: X1 })).body.error, /Only STL/);
});

test('slicing on another machine: only what was asked for is taken back', async () => {
  await new Promise(r => app.web.listen(0, '127.0.0.1', r)); const port = app.web.address().port, link = tmp('link'); fs.mkdirSync(link);
  assert.equal(linkSidecar(m, '', port), false); assert.equal(linkSidecar(m, link, port), true); const one = JSON.parse(fs.readFileSync(path.join(link, 'connect.json'), 'utf8')); linkSidecar(m, link, port);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(link, 'connect.json'), 'utf8')), one); assert.equal(m.keyList().filter(k => k.name === SIDECAR).length, 1);
  m.slicer = null; m.sliceHere = [];
  const id = m.shapeList().find(s => /stl$/.test(s.name)).id; assert.match((await call('POST', `/api/shapes/${id}/slice`, { ...want(), printerId: X1 })).body.error, /connected desktop that is switched on/);
  const d = new Desktop({ home: tmp('side'), folder: tmp('sidefolder'), downloadsDir: null, launcher: { list: async () => [] }, slicer, service: true, say() {}, waitMs: 200, app: tmp('none') }); Object.assign(d.config, one); const ends = d.run();
  await until(() => m.sliceModels().includes('x1c'), 'the helper'); assert.deepEqual(m.snapshot().desktops, []); assert.equal(m.desktopList()[0].service, true);
  assert.deepEqual([(await call('GET', '/api/slice?model=x1c')).body.where, (await call('GET', '/api/slice?model=x1c')).body.qualities.length], [SIDECAR, 1]);
  const n = (await call('POST', `/api/shapes/${id}/slice`, { ...want(), printerId: X1 })).body.id; await until(() => m.slices.get(n).state !== 'busy', 'the slicing'); assert.equal(m.slices.get(n).error, ''); assert.equal(m.file(m.slices.get(n).fileId).meta.plates[0].objects[0].name, 'Hook');
  await assert.rejects(d.act({ do: 'open', with: 'bambu', name: 'a.stl', path: '/open/x/a.stl' }), /only slices/);
  const send = job => fetch(`http://127.0.0.1:${port}/desktop/file?from=slice&name=x.gcode.3mf&job=${job}`, { method: 'POST', headers: { Authorization: `Bearer ${one.key}` }, body: 'x' }); for (const j of [n, 999, 'x']) assert.equal((await send(j)).status, 400);
  d.close(); await ends; m.slicer = slicer; await m.findSlicers();
});

test('the filament settings follow what is in the slot', () => {
  const list = [['Bambu PLA Basic', 'PLA', 'GFA00', true], ['Bambu PLA Matte', 'PLA', 'GFA01'], ['Generic PLA', 'PLA', 'GFL99'], ['Generic PETG', 'PETG', ''], ['Snapmaker PETG HF', 'PETG', ''], ['Snapmaker PLA Basic', 'PLA', '']].map(([label, type, code, usual]) => ({ name: label, label, type, code, usual: !!usual })), got = s => pickFilament(s, list)?.label;
  assert.deepEqual([got({ type: 'PLA', code: 'GFA01' }), got({ type: 'PLA', name: 'PLA Matte' }), got({ type: 'PETG', name: '' }), got({ type: 'PETG', name: 'Snapmaker' }), got({ type: 'PLA', name: 'Snapmaker' }), got({ type: 'PETG-CF', name: '' }), got(null), got({ type: 'NOPE' })], ['Bambu PLA Matte', 'Bambu PLA Matte', 'Generic PETG', 'Snapmaker PETG HF', 'Snapmaker PLA Basic', 'Generic PETG', 'Generic PLA', undefined]); // an unknown material is left to the person
});

test('Klipper: macros, console, bed map, fine height, flow and the emergency stop', async () => {
  const at = `/api/printers/${U1}`, last = () => u1.scripts.at(-1), steer = (action, value) => call('POST', `${at}/control`, { action, value }), st = () => m.drivers.get(U1).status;
  const { macros } = (await call('GET', `${at}/macros`)).body; assert.deepEqual(macros, [{ name: 'CLEAN_NOZZLE', about: '', params: [] }, { name: 'LOAD_LIGHT', about: 'Turns the light on or off', params: [{ name: 'S', usual: '1' }] }]);
  const run = b => call('POST', `${at}/macro`, b); assert.equal((await run({ name: 'LOAD_LIGHT', values: { S: '0' } })).status, 409); assert.equal((await run({ name: 'LOAD_LIGHT', values: { S: '0' }, bed: 'clear' })).status, 200); assert.equal(last(), 'LOAD_LIGHT S=0');
  for (const b of [{ name: '_HIDDEN' }, { name: 'M112' }, { name: 'LOAD_LIGHT', values: { S: '1\nG28' } }, { name: 'LOAD_LIGHT', values: { X: '1' } }]) assert.equal((await run({ ...b, bed: 'clear' })).status, 400);
  assert.equal((await call('POST', `${at}/console`, { text: 'M117 Hi', bed: 'clear' })).status, 200); assert.equal(last(), 'M117 Hi'); assert.equal((await call('POST', `${at}/console`, { text: 'a\nb', bed: 'clear' })).status, 400); assert.equal((await steer('raw', { text: 'G28', bed: 'clear' })).status, 409);
  assert.ok((await call('GET', `${at}/console`)).body.lines.some(l => l.sent && l.text === 'M117 Hi'));
  const { mesh } = (await call('GET', `${at}/mesh`)).body; assert.equal(mesh.rows.length, 5); assert.equal((await call('GET', `${at}/facts`)).body.cpu, 48.2); assert.equal((await call('GET', `/api/printers/${X1}/mesh`)).status, 409);
  assert.equal((await steer('height', 0.01)).status, 409); u1.objects.toolhead.homed_axes = 'xyz'; await until(() => st().homed, 'homing');
  assert.equal((await steer('height', -0.05)).status, 200); assert.equal(last(), 'SET_GCODE_OFFSET Z_ADJUST=-0.05 MOVE=1'); await until(() => st().height === -0.05, 'the height'); assert.equal((await steer('height', 0.5)).status, 400);
  u1.objects.gcode_move.homing_origin[2] = -0.98; await until(() => st().height === -0.98, 'the height'); assert.equal((await steer('height', -0.05)).status, 409); u1.objects.gcode_move.homing_origin[2] = 0;
  assert.equal((await steer('flow', 105)).status, 200); await until(() => st().flow === 105, 'the flow'); assert.equal((await steer('flow', 300)).status, 400);
  u1.objects.print_stats.state = 'printing'; await until(() => st().state === 'printing', 'the print'); assert.equal((await run({ name: 'CLEAN_NOZZLE', bed: 'clear' })).status, 409); assert.equal((await steer('height', 0.01)).status, 200); u1.objects.print_stats.state = 'standby';
  assert.equal((await steer('halt')).status, 400); assert.ok(!u1.calls.includes('POST /printer/emergency_stop')); assert.equal((await steer('halt', 'halt')).status, 200); assert.ok(u1.calls.includes('POST /printer/emergency_stop')); u1.objects.webhooks.state = 'ready'; await until(() => st().state === 'idle', 'the printer again');
});

test('files that are on a printer already', async () => {
  await makeGcode(tmp('g')); u1.uploads['Gifts/Key ring.gcode'] = fs.readFileSync(tmp('g')); u1.uploads['notes.txt'] = Buffer.from('x');
  const at = `/api/printers/${U1}`; assert.deepEqual((await call('GET', `${at}/kept`)).body.files.map(f => f.name), ['Gifts/Key ring.gcode']);
  const { id } = (await call('POST', `${at}/fetch`, { name: 'Gifts/Key ring.gcode' })).body; assert.equal(m.file(id).name, 'Key ring.gcode'); assert.equal((await call('POST', `${at}/fetch`, { name: 'Gifts/Key ring.gcode' })).body.id, id); // not a second copy
  for (const name of ['../x.gcode', '/etc/x.gcode', 'a\\b.gcode', 'notes.txt', '']) assert.equal((await call('POST', `${at}/fetch`, { name })).status, 400, name); assert.equal((await call('POST', `${at}/fetch`, { name: 'gone.gcode' })).status, 502);
  fs.mkdirSync(tmp('sd/cache'), { recursive: true }); fs.copyFileSync(tmp('result.gcode.3mf'), tmp('sd/Old print.gcode.3mf')); fs.copyFileSync(tmp('result.gcode.3mf'), tmp('sd/cache/Newer.gcode.3mf'));
  const x = `/api/printers/${X1}`; assert.deepEqual((await call('GET', `${x}/kept`)).body.files.map(f => f.name).sort(), ['Old print.gcode.3mf', 'cache/Newer.gcode.3mf']);
  assert.equal(m.file((await call('POST', `${x}/fetch`, { name: 'cache/Newer.gcode.3mf' })).body.id).name, 'Newer.gcode.3mf'); assert.equal((await call('POST', `${x}/drop`, { name: 'Old print.gcode.3mf' })).status, 200); assert.ok(!fs.existsSync(tmp('sd/Old print.gcode.3mf')));
  assert.equal((await call('POST', `${at}/drop`, { name: 'Gifts/Key ring.gcode' })).status, 200); assert.equal(u1.uploads['Gifts/Key ring.gcode'], undefined);
});

test('your own profiles and recipes: only settings get in, and they reach the slicer', async () => {
  const raw = (name, body) => fetch(`${base}/api/profiles?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body }).then(async r => ({ status: r.status, body: await r.json() }));
  await zip(tmp('mine.zip'), { 'a/q.json': JSON.stringify({ type: 'process', name: 'Strong', inherits: '0.20mm Standard @BBL X1C', wall_loops: '6', sparse_infill_density: '40%', post_process: ['evil.exe'] }), 'a/f.json': JSON.stringify({ type: 'filament', name: 'My PLA', inherits: 'Bambu PLA Basic @BBL X1C', nozzle_temperature: ['231'], filament_start_gcode: ['M104 S999'] }), 'a/m.json': JSON.stringify({ type: 'machine', name: 'P' }) });
  const got = await raw('mine.zip', fs.readFileSync(tmp('mine.zip'))); assert.equal(got.status, 200, got.body.error); assert.deepEqual([got.body.added.sort(), got.body.printers], [['My PLA', 'Strong'], 1]);
  assert.equal((await raw('x.exe', 'x')).status, 400); assert.equal((await raw('x.json', '[]')).status, 400); assert.ok(!JSON.stringify(m.ownList()).match(/evil|S999/));
  const c = (await call('GET', '/api/slice?model=x1c')).body.own, q = c.qualities[0], f = c.filaments[0]; assert.deepEqual([q.label, q.set.walls, q.set.infill, f.label, f.type], ['Strong', 6, 40, 'My PLA', 'PLA']);
  fs.writeFileSync(tmp('in'), hookStl()); const id = await m.addShape(tmp('in'), 'Own hook.stl', ''), mine = { ...want({ walls: 6, infill: 40 }), quality: q.name, filaments: [{ name: f.name, color: '#1F6FEB' }] };
  const done = async n => { const job = () => m.snapshot().slices.find(s => s.id === n); await until(() => job().state !== 'busy', 'the slicing'); assert.equal(job().error, ''); return job(); };
  await done((await call('POST', `/api/shapes/${id}/slice`, { ...mine, own: { wall_loops: '99' }, printerId: X1 })).body.id);
  assert.equal(seen().process.wall_loops, '6'); assert.deepEqual([].concat(seen().filaments[0].nozzle_temperature), ['231']); assert.ok(!JSON.stringify(seen()).match(/evil|S999/));
  assert.equal((await call('POST', '/api/recipes', { name: 'Strong part', printerId: X1, then: 'queue', prints: 2, set: mine })).status, 200); const r = m.snapshot().recipes[0]; assert.deepEqual([r.name, r.set.quality, r.prints], ['Strong part', q.name, 2]);
  const before = m.snapshot().jobs.filter(j => j.printer_id === X1).length, ran = await call('POST', `/api/shapes/${id}/recipe`, { recipe: r.id }); assert.equal(ran.status, 200, ran.body.error); assert.equal((await done(ran.body.id)).recipe, 'Strong part');
  await until(() => m.snapshot().jobs.filter(j => j.printer_id === X1).length > before, 'the queue');
  assert.equal((await call('DELETE', `/api/profiles/${q.name.slice(4)}`)).status, 200); assert.match((await call('POST', `/api/shapes/${id}/recipe`, { recipe: r.id })).body.error, /no longer there/); assert.equal((await call('DELETE', `/api/recipes/${r.id}`)).status, 200); assert.equal(m.snapshot().recipes.length, 0);
});
