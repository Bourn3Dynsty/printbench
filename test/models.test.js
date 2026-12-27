// Every Bambu Lab model against a stand-in that reports and answers the way that model does.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { setMaxListeners } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { MODELS, BAMBUS, compareModel, isOther, modelOf, takes, forPage, shortName } from '../lib/models.js';
import { BambuDriver, readStatus, slotOf, slotNow } from '../lib/drivers/bambu.js';
import { place, OWN } from '../lib/drivers/bambu-settings.js';
import { buildMapping, checkPlan, nozzleRequest, hasRack } from '../lib/drivers/bambu-start.js';
import { startPlan } from '../lib/files.js';
import { readAnnouncement } from '../lib/discover.js';
import { Firmware } from '../lib/firmware.js';
import { Profiles } from '../lib/profiles.js';
import { ENGINE_MODELS } from '../lib/slice.js';
import { thingOf } from '../lib/everywhere.js';
import { BEDS } from '../public/plane.js';
import { PARTS } from '../public/parts.js';
import { bambuSim, make3mf, FRAMES } from './sims.js';
import { jpegs } from './camsim.js';

setMaxListeners(40, process); // many pretend printers at once
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-models-'));
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } assert.fail(`timed out waiting for ${what}`); };
after(async () => { await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
const pics = jpegs();
/** A printer of this model with one sliced file in its queue. */
async function bench(model, { plates, frame = {}, made = MODELS[model].name, product = MODELS[model].name, secret = 'abcd1234' } = {}) {
  const name = `${model}${Math.random().toString(36).slice(2, 7)}`, serial = `T${name.toUpperCase()}`, at = path.join(dir, name);
  const sim = await bambuSim({ serial, secret: 'abcd1234', frame: { ...FRAMES[model], ...frame }, uploads: at, product, ...(MODELS[model].cam === 'jpeg' && { pictures: await pics }) });
  const man = new Manager({ dataDir: `${at}-data`, driverOptions: { bambu: { mqttPort: sim.mqttPort, ftpPort: sim.ftpPort, camPort: sim.camPort, ackMs: 600 } } });
  const pid = man.savePrinter({ model, name, host: '127.0.0.1', serial, secret }), file = `${at}.up`, d = man.drivers.get(pid);
  await until(() => d.status.online && d.product, `${model} online`);
  await make3mf(file, { model: made, plates });
  const fid = await man.addFile(file, `${name}.gcode.3mf`);
  return { sim, man, pid, d, fid, at, add: () => man.enqueue({ fileId: fid, printerId: pid, plate: 1 }), job: () => man.db.get('SELECT * FROM jobs ORDER BY id LIMIT 1'),
    go: (mapping, confirm = ['bed']) => man.startJob(1, { mapping, confirm }), sent: () => sim.commands.find(c => c.command === 'project_file'), end: () => { man.close(); sim.close(); } };
}
const ONE = [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', g: 5 }] }];
const PAIR = [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', g: 20, groups: '1' }, { id: 2, type: 'PETG', color: '#E4572E', g: 5, groups: '0' }], nozzles: [[0, 'left'], [1, 'right']] }];

test('every model has all it needs, and the lists for the page say the same', () => {
  assert.equal(BAMBUS.length, 16);
  const codes = BAMBUS.flatMap(k => MODELS[k].code), serials = BAMBUS.map(k => MODELS[k].serial);
  assert.equal(new Set(codes).size, codes.length); assert.equal(new Set(serials).size, 16);
  for (const k of BAMBUS) {
    const m = MODELS[k];
    assert.ok(m.bed.length === 2 && m.height > 0 && m.max.nozzle >= 300 && m.max.bed >= 80 && /card|stick/.test(m.store) && FRAMES[k] && PARTS[k]?.length > 10, k);
    assert.deepEqual(BEDS[k], m.slings ? undefined : [0, 0, ...m.bed], k);
    assert.ok(new Firmware(path.join(dir, 'none')).of(k).notes.startsWith('https://wiki.bambulab.com/en/'), k);
    assert.equal(!!m.nozzles, !!(m.two || m.each), k);
    assert.equal(thingOf(`Bracket (${shortName(k)}, 0.2 mm).gcode.3mf`), 'bracket', k); assert.equal(thingOf(`Bracket ${shortName(k)}`), 'bracket', k);
  }
  assert.deepEqual([forPage().a1.store, forPage().h2d.store, forPage().a1.slings, forPage().p1s.noflow], ['memory card', 'USB stick', true, true]);
});

test('a model is only named when its code and its serial number agree', () => {
  for (const k of BAMBUS) for (const c of MODELS[k].code) assert.equal(modelOf(c, `${MODELS[k].serial}00A000000001`), k);
  for (const [code, serial] of [['N1', '03900A000000001'], ['O1D', '23900A000000001'], ['C11', '01P00A000000001'], ['N8', '35F00A000000001'], ['', '09400A000000001']]) assert.equal(modelOf(code, serial), null, code);
  const note = readAnnouncement('NOTIFY * HTTP/1.1\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: 01P00A123456789\r\nDevModel.bambu.com: C12\r\nDevName.bambu.com: Shed\r\n\r\n', '192.168.1.9');
  assert.deepEqual([note.model, note.name, note.host], ['p1s', 'Shed', '192.168.1.9']);
});

test('names that look alike are told apart, and files only go where Bambu Studio lets them', () => {
  for (const a of BAMBUS) for (const b of BAMBUS) if (!(a === 'x1c' && b === 'x1')) assert.equal(isOther(a, MODELS[b].name), a !== b, `${a} says ${b}`);
  assert.equal(isOther('x1c', 'Bambu Lab X1'), false); assert.equal(isOther('a1', ''), false); assert.equal(isOther('a1mini', 'A1 mini'), false);
  assert.deepEqual(takes('p1s').length, 5); assert.deepEqual(takes('h2d'), ['Bambu Lab H2D', 'Bambu Lab H2D Pro']); assert.deepEqual(takes('a1'), ['Bambu Lab A1']);
  assert.deepEqual([compareModel('p1s', 'Bambu Lab X1 Carbon'), compareModel('a1', 'Bambu Lab A1 mini'), compareModel('h2d', 'Bambu Lab H2C'), compareModel('p2s', 'Bambu Lab P1S'), compareModel('a1', '')], ['match', 'mismatch', 'mismatch', 'mismatch', 'unknown']);
});

test('what each one reports: fans, air, door, slots and what can be loaded', () => {
  const st = Object.fromEntries(BAMBUS.map(k => [k, readStatus(FRAMES[k], k)]));
  for (const k of ['a1mini', 'a1', 'a2l']) assert.deepEqual([st[k].fans.map(f => f.id), st[k].chamber, st[k].doorOpen], [[1], null, null], k);
  for (const k of ['p1p', 'p1s']) assert.deepEqual([st[k].fans.map(f => f.id), st[k].chamber, st[k].doorOpen], [[1, 2, 3], null, null], k);
  for (const k of ['p2s', 'h2s']) assert.deepEqual([st[k].fans.map(f => f.id), st[k].chamber.temp, st[k].doorOpen], [[1, 2, 3], 26, true], k);
  for (const k of BAMBUS) assert.equal(st[k].canLoad, !MODELS[k].nozzles, k);
  for (const k of BAMBUS) assert.equal(st[k].canCalibrate, !!MODELS[k].classic, k);
  const slots = k => st[k].slots.map(s => [s.id, s.label]);
  assert.deepEqual(slots('a1'), [[0, 'A1'], [1, 'A2'], [2, 'A3'], [3, 'A4'], [254, 'External']]);
  assert.deepEqual(slots('p2s'), slots('a1')); // it calls the outside spool 255
  assert.deepEqual(slots('a2l').slice(0, 2), [[24, 'Lite 1'], [25, 'Lite 2']]);
  assert.deepEqual(slots('p3c').map(s => s[0]), [37, 38, 39, 40, 41, 42, 43, 255, 254, 253, 252, 251, 250, 249]); assert.deepEqual(slots('p3c')[7], [255, 'External 1']);
  assert.deepEqual(slots('h2d').slice(-2), [[254, 'External left'], [255, 'External right']]);
  // Loaded: by nozzle, also when the older number says something else.
  const held = k => st[k].slots.filter(s => s.loaded).map(s => s.id);
  assert.deepEqual([held('p2s'), held('a2l'), held('h2s')], [[1], [25], []]); assert.deepEqual([st.p2s.canUnload, st.h2s.canUnload], [true, false]);
  const outside = structuredClone(FRAMES.h2s); outside.device.extruder.info[0].snow = 255 << 8;
  assert.equal(slotNow(outside, 'h2s'), 254); assert.deepEqual(readStatus(outside, 'h2s').slots.filter(s => s.loaded).map(s => s.label), ['External']);
  assert.deepEqual([slotOf(33 << 8 | 2, 'p3c'), slotOf(16 << 8 | 3, 'a2l'), slotOf(255 << 8, 'h2d'), slotOf(255 << 8, 'p2s'), slotOf(128 << 8, 'p2s')], [39, 27, 255, 254, 128]);
});

test('slots go out under the numbers the printer uses', () => {
  assert.deepEqual(OWN, { 16: 24, 32: 28, 33: 37 });
  assert.deepEqual(buildMapping({ 1: 26, 2: 254, 3: 5 }, 3, 'a2l'), { flat: [26, -1, 5], detail: [{ ams_id: 16, slot_id: 2 }, { ams_id: 255, slot_id: 0 }, { ams_id: 1, slot_id: 1 }], useAms: true });
  assert.deepEqual(buildMapping({ 1: 39, 2: 253 }, 2, 'p3c'), { flat: [39, -1], detail: [{ ams_id: 33, slot_id: 2 }, { ams_id: 253, slot_id: 0 }], useAms: true });
  assert.deepEqual(buildMapping({ 1: 254, 2: 255, 3: 128 }, 3, 'h2d').detail, [{ ams_id: 254, slot_id: 0 }, { ams_id: 255, slot_id: 0 }, { ams_id: 128, slot_id: 0 }]);
  assert.deepEqual([place(254, 'p1s'), place(254, 'h2d'), place(40, 'p3c'), place(25, 'a2l'), place(130, 'p2s')].map(Object.values), [[255, 0, 254], [254, 0, 254], [33, 3, 3], [16, 1, 1], [130, 0, 0]]);
});

test('one nozzle: each model takes a file, starts it, and is steered in its own way', async () => {
  await Promise.all(['a1mini', 'a1', 'a2l', 'p1p', 'p1s', 'p2s', 'x1', 'x1e', 'h2s'].map(async k => {
    const r = await bench(k, { plates: ONE }), { classic, slings, cali } = MODELS[k], slot = k === 'a2l' ? 24 : 0;
    try {
      r.add(); await r.go({ 1: slot });
      const c = await until(r.sent, `${k} start`);
      assert.deepEqual([c.ams_mapping.slice(0, 2), c.ams_mapping2.slice(0, 1), c.use_ams, c.nozzle_offset_cali, 'nozzle_mapping' in c], [[slot, -1], [{ ams_id: k === 'a2l' ? 16 : 0, slot_id: 0 }], true, 0, false], k);
      await until(() => r.job().status === 'printing', `${k} print`);
      assert.equal(r.sim.commands.filter(x => x.command === 'get_auto_nozzle_mapping').length, 0, k);
      const last = async go => { await go(); return r.sim.commands.at(-1); };
      let c2 = await last(() => r.d.setNozzle(0, 210)); assert.equal(c2.command, classic ? 'gcode_line' : 'set_nozzle_temp', k);
      for (const fun of ['3EC18FFF9CFF', '0']) { // with commands of its own for moving, and with G-code
        r.d.data.fun = fun; const way = c => (c.command === 'xyz_ctrl' ? [c.axis, c.dir] : [/G1 (.)(-?)10\.0 /.exec(c.param)].map(m => [m[1], m[2] ? -1 : 1])[0]);
        assert.deepEqual(way(await last(() => r.d.move('Y', 10))), ['Y', slings ? -1 : 1], k); // the bed goes the way the button says
        assert.deepEqual(way(await last(() => r.d.move('Z', 10))), ['Z', 1], k);
      }
      if (classic) { c2 = await last(() => r.d.calibrate()); assert.deepEqual([c2.command, c2.option], ['calibration', cali], k); }
      c2 = await last(() => r.d.load(slot + 1)); assert.deepEqual([c2.command, c2.ams_id, c2.slot_id, c2.target], ['ams_change_filament', k === 'a2l' ? 16 : 0, 1, k === 'a2l' ? 16 : 1], k);
      c2 = await last(() => r.d.setSlot(254, 'PLA', '#112233')); assert.deepEqual([c2.ams_id, c2.slot_id, c2.tray_id], [255, 0, 254], k);
    } finally { r.end(); }
  }));
});

test('two nozzles without a rack: the side is checked against the file, and nothing is asked', async () => {
  await Promise.all(['h2d', 'h2dpro', 'x2d'].map(async k => {
    const r = await bench(k, { plates: PAIR });
    try {
      r.add();
      await assert.rejects(r.man.checkNozzles(1, { mapping: { 1: 4, 2: 1 }, confirm: ['bed'] }), /prints with the right nozzle, but B1 only reaches the left one/, k);
      await assert.rejects(r.man.checkNozzles(1, { mapping: { 1: 254, 2: 5 }, confirm: ['bed', 'material', 'empty'] }), /right nozzle/, k);
      await r.go({ 1: 0, 2: 5 });
      const c = await until(r.sent, `${k} start`);
      assert.deepEqual([c.ams_mapping.slice(0, 2), c.nozzle_offset_cali, 'nozzle_mapping' in c, r.sim.commands.some(x => x.command === 'get_auto_nozzle_mapping')], [[0, 5], 2, false, false], k);
    } finally { r.end(); }
  }));
});

test('two nozzles: sizes, files that only say left or right, and a rack that was added', async () => {
  const data = structuredClone(FRAMES.h2d), f = path.join(dir, 'pair.3mf'); await make3mf(f, { model: 'Bambu Lab H2D', plates: PAIR });
  const plan = await startPlan(f, 1), map = { 1: 0, 2: 5 }; checkPlan(data, 'h2d', plan, map);
  data.device.nozzle.info[0].diameter = 0.6; assert.throws(() => checkPlan(data, 'h2d', plan, map), /needs a 0.4 mm nozzle on the right/);
  data.device.nozzle.info[0].diameter = 0.4;
  assert.throws(() => checkPlan(data, 'h2d', { ...plan, dynamic: true }, map), /rack of hotends/);
  // An older file: no list of nozzles, only which side.
  const old = { ...plan, nozzles: [], filaments: [{ id: 1, groups: [] }, { id: 2, groups: [] }], maps: [2, 1], sizes: [0.4, 0.4] };
  checkPlan(data, 'h2d', old, map); assert.throws(() => checkPlan(data, 'h2d', { ...old, maps: [1, 2] }, map), /only reaches/);
  assert.throws(() => checkPlan(data, 'h2d', { ...old, maps: [] }, map), /does not say which nozzle/);
  assert.throws(() => checkPlan(FRAMES.h2c, 'h2c', old, { 1: 0, 2: 4 }), /does not say which nozzle/);
  // With the rack fitted it is asked, like an H2C.
  const added = structuredClone(FRAMES.h2c); added.fun = '1000003EC18FFF9CFF'.slice(-16);
  assert.equal(hasRack(data, 'h2d'), false); assert.equal(hasRack(FRAMES.h2c, 'h2c'), true); assert.equal(nozzleRequest(data, 'h2d', plan, map), null);
  added.fun = (BigInt('0x3EC18FFF9CFF') | 1n << 60n).toString(16);
  assert.equal(hasRack(added, 'h2d'), true); assert.equal(nozzleRequest(added, 'h2d', plan, { 1: 0, 2: 4 }).command, 'get_auto_nozzle_mapping');
});

test('P3C: each spool feeds its own hotend, inside or outside the AMS', async () => {
  const r = await bench('p3c', { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#E53935', g: 5, groups: '0' }, { id: 2, type: 'PETG', color: '#E53935', g: 5, groups: '1' }], nozzles: [[0, 'right'], [1, 'right']] }] });
  try {
    r.add(); await r.go({ 1: 38, 2: 42 }); const c = await until(r.sent, 'the P3C');
    assert.deepEqual([c.ams_mapping.slice(0, 2), c.ams_mapping2.slice(0, 2), 'nozzle_mapping' in c], [[38, 42], [{ ams_id: 33, slot_id: 1 }, { ams_id: 33, slot_id: 5 }], false]);
    const data = structuredClone(FRAMES.p3c), plan = { dynamic: false, nozzles: [{ id: 0, side: 'right', size: 0.4, flow: 'Standard' }], filaments: [{ id: 1, groups: [0] }] };
    checkPlan(data, 'p3c', plan, { 1: 253 }); data.device.nozzle.info[2].diameter = 0.6;
    for (const slot of [39, 253]) assert.throws(() => checkPlan(data, 'p3c', plan, { 1: slot }), /feeds hotend 3, which is 0.6 mm/);
  } finally { r.end(); }
});

test('a file for a sister model starts, one for another model never does', async () => {
  const r = await bench('p1s', { plates: ONE, made: 'Bambu Lab X1 Carbon' });
  try { r.add(); await r.go({ 1: 0 }); await until(r.sent, 'the P1S'); } finally { r.end(); }
  const no = await bench('a1', { plates: ONE, made: 'Bambu Lab A1 mini' });
  try { assert.throws(no.add, /sliced for Bambu Lab A1 mini/); } finally { no.end(); }
  const wrong = await bench('h2d', { plates: PAIR, product: 'Bambu Lab H2D Pro' });
  try { wrong.add(); await assert.rejects(async () => wrong.go({ 1: 0, 2: 5 }), /says it is a Bambu Lab H2D Pro/); assert.equal(wrong.sent(), undefined); } finally { wrong.end(); }
});

test('the camera that sends single pictures: both sizes, one connection, and a wrong code is explained', async () => {
  const r = await bench('a1', { plates: ONE });
  try {
    const [big, small] = await Promise.all([r.d.nextFrame(0, 'large'), r.d.nextFrame(0, 'small')]);
    assert.equal(big.buf.readUInt16BE(0), 0xffd8); assert.equal(small.buf.readUInt16BE(0), 0xffd8); assert.ok(small.buf.length < big.buf.length);
    const next = await r.d.nextFrame(big.n, 'large'); assert.ok(next.n > big.n && !next.buf.equals(big.buf)); assert.deepEqual([r.sim.cam.opened, r.sim.cam.viewers], [1, 1]);
    const steps = await r.d.check(); assert.deepEqual(steps.map(s => [s.name, s.level]), ['Address', 'Access code and serial number', 'Model', 'Control', 'Storage', 'Camera'].map(n => [n, 'ok']));
    r.d.relay.halt(); await until(() => r.sim.cam.viewers === 0, 'the camera to close');
    const bad = new BambuDriver({ host: '127.0.0.1', serial: 'X', secret: 'wrong', model: 'a1' }, { camPort: r.sim.camPort });
    await assert.rejects(bad.nextFrame(0, 'large'), /access code/); bad.close();
    const off = new BambuDriver({ host: '127.0.0.1', serial: 'X', secret: 'x', model: 'p1s' }, { camPort: 1 }); await assert.rejects(off.nextFrame(0, 'large'), /Can't open the camera/); off.close();
  } finally { r.end(); }
});

test('slicing knows each printer by the name of its profile', () => {
  const root = path.join(dir, 'profiles'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'BBL.json'), JSON.stringify({ machine_list: ['A1 mini', 'P1S', 'H2D Pro', 'X1E'].map(n => ({ name: `Bambu Lab ${n} 0.4 nozzle`, sub_path: 'x.json' })) }));
  const p = new Profiles(root); assert.deepEqual(BAMBUS.filter(k => p.has(k)), ['a1mini', 'p1s', 'x1e', 'h2dpro']);
  assert.deepEqual(ENGINE_MODELS.bambu, BAMBUS);
});

test('update files are matched to the right printer, and a bed that slides has no corners to mark', async () => {
  const r = await bench('a1mini', { plates: ONE }), file = path.join(dir, 'up.zip'), body = Buffer.alloc(200000, 1); body.writeUInt32LE(0x04034b50, 0); fs.writeFileSync(file, body);
  try {
    for (const n of ['offline-ota-a1_v01.09.00.00.zip', 'offline-ota-p1s_v01.09.00.00.zip']) await assert.rejects(r.man.sendUpdate(r.pid, file, n), /another printer/, n);
    await r.man.sendUpdate(r.pid, file, 'offline-ota-a1-mini_v01.09.00.00.zip'); assert.ok(fs.existsSync(path.join(r.at, 'offline-ota-a1-mini_v01.09.00.00.zip')));
    assert.throws(() => r.man.setEyes({ view: { printerId: r.pid, corners: [[0.1, 0.9], [0.9, 0.9], [0.8, 0.3], [0.2, 0.3]] } }), /A1 mini moves back and forth/);
    r.sim.push({ sdcard: false }); await until(() => r.d.status.noStick, 'no card'); r.add(); assert.throws(() => r.man.checkStart(1, { mapping: { 1: 0 }, confirm: ['bed'] }), /no memory card/);
  } finally { r.end(); }
});
