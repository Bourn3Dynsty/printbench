import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { applyFixes, cleanFixes, fitOf } from '../lib/slicefix.js';
import { GUIDES, printerGuide, sliceGuide } from '../public/guides.js';
import { UserError } from '../lib/errors.js';
import { make3mf } from './sims.js';
import { hookStl } from './shape.js';

const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`Waited too long for ${what}`); };

const offer = { slicer: 'Fake', nozzles: ['0.4'], nozzle: '0.4', qualities: [{ name: 'fine', label: '0.12mm Fine' }, { name: 'std', label: '0.20mm Standard', usual: true }], filaments: [{ name: 'PLA', label: 'PLA', type: 'PLA' }], area: { x0: 0, y0: 0, x1: 256, y1: 256, height: 256 } };
const want = { nozzle: '0.4', quality: 'std', support: 'none', brim: 'auto', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [{ name: 'PLA', color: '#112233' }] };
const no = (t, detail) => Object.assign(new UserError(t, { status: 422 }), { detail });
/** A bench with a slicer that says no as often as told, and a Claude that gives the answers in line. */
async function bench(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-fix-')), asked = [], sliced = [], refuse = [], answers = [];
  const slicer = { models: async () => ['x1c'], choices: async () => offer, slice: async (_f, _n, w) => { sliced.push(w); const e = refuse.shift(); if (e) throw e; const file = path.join(dir, `out-${sliced.length}`); await make3mf(file, { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#112233', grams: 6 }], objects: [[1, 'Hook']] }] }); return { file, ext: '.gcode.3mf' }; } };
  const m = new Manager({ dataDir: path.join(dir, 'data'), slicer, ai: { env: {}, sdk: async () => ({ default: class {} }) } });
  t.after(async () => { m.close(); await new Promise(r => setTimeout(r, 100)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
  m.askAi = async q => { asked.push(q.content); const a = answers.shift(); if (a instanceof Error) throw a; return { data: { why: 'Because.', can_fix: true, changes: [], offer: 'none', offer_value: 0, advice: '', ...a }, cost: 0.02 }; };
  m.scout.keep({ key: `sk-ant-api03-${'x'.repeat(40)}` });
  const id = m.savePrinter({ model: 'x1c', name: 'X1', host: '127.0.0.1', serial: 'S1', secret: '12345678' }); await until(() => m.sliceHere, 'the slicers');
  fs.writeFileSync(path.join(dir, 'in'), hookStl()); const shape = await m.addShape(path.join(dir, 'in'), 'Wall hook.stl', '');
  const run = async (b = {}, ...more) => { const n = await m.startSlice(shape, { ...want, printerId: id, ...b }, ...more); await m.slices.get(n).ready; return m.sliceView().find(x => x.id === n); };
  return { m, id, shape, run, asked, sliced, refuse, answers };
}

test('only listed settings with plain values get through', () => {
  assert.deepEqual(cleanFixes({ wall_generator: 'arachne', post_process: 'evil.exe', machine_start_gcode: 'M104 S999', nozzle_temperature: '400', line_width: '0.42\nM112', raft_layers: 2, support_type: 'tree(auto)' }), { wall_generator: 'arachne', support_type: 'tree(auto)' });
  const r = applyFixes(want, [['walls', '3'], ['walls', '99'], ['infill', ''], ['support', 'tree'], ['brim', 'auto'], ['quality', 'made up'], ['quality', 'fine'], ['turn', 'true'], ['raft_layers', '2'], ['post_process', 'x']].map(([setting, value]) => ({ setting, value })), offer.qualities);
  assert.deepEqual([r.b.walls, r.b.support, r.b.quality, r.b.turn, r.b.infill, r.b.fixes], [3, 'tree', 'fine', true, 15, { raft_layers: '2' }]);
  assert.deepEqual(r.did, ['Walls: 3', 'Supports: tree', 'Quality: 0.12mm Fine', 'Turned on the plate', 'Raft layers: 2']);
  assert.equal(applyFixes({ ...want, layout: [1] }, [{ setting: 'turn', value: 'true' }]).did.length, 0, 'a plate arranged by hand stays so');
});
test('Claude changes settings until it slices, and the file remembers them', async t => {
  const { m, run, asked, sliced, refuse, answers } = await bench(t);
  refuse.push(no('The slicer says: bad line width', 'line width too small'), no('Bambu Studio could not slice this model. Open it'));
  answers.push({ changes: [{ setting: 'line_width', value: '0.42' }] }, { changes: [{ setting: 'wall_generator', value: 'arachne' }] });
  const j = await run(); assert.equal(j.state, 'done'); assert.deepEqual(j.fixed, ['Line width: 0.42', 'Wall generator: arachne']); assert.equal(j.why, 'Because.'); assert.equal(j.asked, undefined); assert.equal(j.fixing, undefined);
  assert.deepEqual(sliced.map(w => w.own), [undefined, { line_width: '0.42' }, { line_width: '0.42', wall_generator: 'arachne' }]);
  assert.match(asked[0], /Wall hook\.stl/); assert.match(asked[0], /256 x 256 x 256 mm/); assert.match(asked[0], /line width too small/); assert.match(asked[0], /Size as it would be printed.*mm, \d+ triangles/); assert.match(asked[1], /Try 1 changed Line width: 0\.42 and ended with: Bambu Studio could not/);
  assert.deepEqual(m.madeOf(j.fileId).b.fixes, { line_width: '0.42', wall_generator: 'arachne' });
});
test('a smaller size or fewer copies is only offered, and it stops after three tries', async t => {
  const { m, run, asked, sliced, refuse, answers } = await bench(t);
  refuse.push(no('The model does not fit on this printer. Make it smaller.')); answers.push({ can_fix: false, offer: 'scale', offer_value: 84, advice: 'Make it smaller.' });
  let j = await run(); assert.equal(j.state, 'failed'); assert.match(j.error, /does not fit/); assert.deepEqual(j.offer, { scale: 84, text: 'Slice it at 84% size' }); assert.equal(sliced.length, 1, 'nothing was made smaller by itself');
  const n = await m.againSlice(j.id, 'offer'); await m.slices.get(n).ready; assert.equal(sliced.at(-1).scale, 84); assert.equal(m.slices.get(n).state, 'done'); assert.equal(m.slices.has(j.id), false);
  asked.length = 0; for (let i = 0; i < 4; i++) { refuse.push(no('The slicer says: no')); answers.push({ changes: [{ setting: 'raft_layers', value: String(i + 1) }] }); }
  j = await run(); assert.equal(j.state, 'failed'); assert.equal(asked.length, 3); assert.equal(j.tried.length, 3); refuse.length = answers.length = 0;
  refuse.push(no('The slicer says: no')); answers.push(new UserError('The key is wrong.')); j = await run(); assert.match(j.error, /slicer says/); assert.match(j.advice, /could not help: The key is wrong/);
});
test('it stays out of tests, tries and other trouble, and can be turned off', async t => {
  const { m, run, asked, refuse, answers } = await bench(t);
  refuse.push(no('Slicing took over 15 minutes, so it was stopped.')); assert.equal((await run()).state, 'failed');
  refuse.push(no('The slicer says: no')); assert.equal((await run({ tuned: false })).state, 'failed');
  refuse.push(no('The slicer says: no')); assert.equal((await run({}, { name: 'One change' })).state, 'failed');
  m.scout.keep({ slicefix: false }); assert.equal(m.scout.view().slicefix, false); refuse.push(no('The slicer says: no')); const j = await run(); assert.equal(j.state, 'failed'); assert.equal(asked.length, 0);
  refuse.push(no('The slicer says: no')); answers.push({ changes: [{ setting: 'raft_layers', value: '2' }] }); const n = await m.againSlice(j.id, 'fix'); await m.slices.get(n).ready; assert.equal(m.slices.get(n).state, 'done', 'asked for by hand it still helps');
  await assert.rejects(m.againSlice(j.id, 'fix'), /no longer there/);
});
test('a dismissed printer error is gone until the printer raises it again later', async t => {
  const { m, id } = await bench(t), d = m.drivers.get(id), seen = () => m.snapshot().printers[0].status, say = (errors, more) => { d.status = { online: true, state: 'printing', canClear: false, errors, ...more }; d.emit('status', d.status); };
  let cleared = 0; d.clearError = async () => { cleared++; };
  const hms = 'AMS slot 4: too much force (0701_2300_0002_0025)', stop = 'It stopped (0500_4003)';
  say([hms, stop], { canClear: true }); assert.equal(m.briefly()[0].needs, true);
  assert.deepEqual(await m.dismissErrors(id, { error: hms }), { cleared: false }); assert.deepEqual([seen().errors, seen().hushed, cleared], [[stop], [hms], 0]);
  assert.deepEqual(await m.dismissErrors(id), { cleared: true }); assert.equal(cleared, 1); assert.deepEqual(seen().errors, []); assert.equal(m.briefly()[0].needs, undefined);
  assert.equal(d.status.errors.length, 2, 'what checks the printer still sees them');
  say([]); say([hms]); assert.deepEqual(seen().errors, [], 'gone for a moment is still the same one');
  m.hushed.clear(); assert.deepEqual(seen().errors, [], 'also after a restart');
  say([]); m.db.run('UPDATE hushed SET gone = ?', Date.now() - 11 * 60000); m.hushed.clear(); say([hms]); assert.deepEqual(seen().errors, [hms], 'later it is news again');
  await m.dismissErrors(id, { error: hms }); await m.dismissErrors(id, { error: hms, on: false }); assert.deepEqual(seen().errors, [hms]);
  await assert.rejects(m.dismissErrors(id, { error: 'Something else' }), /no longer reports/);
});

test('every guide is complete, and messages find the right one', () => {
  for (const make of [...GUIDES.slice, ...GUIDES.printer]) {
    const g = make(); assert.ok(g.title && g.about && g.time && g.steps.length >= 2, g.title);
    for (const s of g.steps) { assert.ok(s.step && s.do.length && s.do.every(x => /[.?]$/.test(x)), `${g.title}: ${s.step}`); assert.ok(['app', 'slicer', 'printer', 'pc'].includes(s.where)); }
  }
  const t = m => sliceGuide(m).title, p = m => printerGuide(m).title;
  for (const [m, re] of [['The model does not fit on this printer. Make it smaller.', /does not fit/], ['Only 3 fit on one plate. Choose fewer copies.', /Not everything fits/], ['The slicer left out a part that is not fully on the plate. Move it', /not fully on/], ['There is nothing to slice on that plate.', /nothing to slice/],
    ['The slicer says these settings do not go together.', /do not go together/], ['Bambu Studio could not slice this model. Open it in the slicer on your desktop to see why.', /could not work with/], ['Slicing took over 15 minutes, so it was stopped. Slice this one on your desktop.', /too long/], ["That desktop isn't connected. Check", /could not be reached/], ['???', /could not work with/]]) assert.match(t(m), re, m);
  for (const [m, re] of [['AMS B slot 4 feed resistance is too high. Please avoid over-long filament tubes. (0701_2300_0002_0025)', /slot 4 of AMS B/], ['Printer alert 0701_2300_0002_0025', /slot 4 of AMS B/], ['AMS A Slot 2 filament has run out. Please insert a new filament. (0700_2100_0002_0001)', /run out/], ['The extruder may be clogged', /come out of the nozzle/], ['Possible spaghetti defects were detected', /camera/], ['The heatbed temperature is abnormal', /temperature/], ['Heater extruder not heating at expected rate', /software/], ['No MicroSD card', /file/], ['Homing failed on the X axis', /move/], ['Failed to cut the filament. Please check the cutter', /cutter/], ['Print error 0500_4003', /What to do/]]) assert.match(p(m), re, m);
});
test('the guide knows what fits, and Claude can write one for this model', async t => {
  assert.deepEqual(fitOf([100, 50, 281], offer.area), { size: [100, 50, 281], room: [252, 252, 254], best: 90, lay: 0 });
  assert.equal(fitOf([100, 100, 255], { ...offer.area, x1: 330, y1: 320 }).lay, 100); assert.equal(fitOf([20, 20, 20], offer.area).best, 1260);
  assert.match(sliceGuide('The model does not fit', { printer: 'X1', ...fitOf([100, 50, 281], offer.area) }).steps.flatMap(s => s.do).join(' '), /27 mm too tall.*Set Size to 90%/);
  const { m, run, refuse, answers, asked } = await bench(t); refuse.push(no('The model does not fit on this printer. Make it smaller.', 'height exceeds')); answers.push({ can_fix: false });
  const j = await run(), a = await m.sliceGuideOf(j.id); assert.equal(a.guide, null); assert.equal(a.fit.room[2], 254); assert.equal(a.fit.size.length, 3); assert.equal(j.fit, undefined);
  answers.push({ title: 'Too tall', about: 'x', time: '5 minutes', need: [], steps: [{ step: 'Shrink', where: 'app', do: ['Set Size to 90.', 7], check: 'ok', if_not: '', act: 'slice' }, { step: 'Odd', where: 'moon', do: 'no', act: 'format' }] });
  const g = await m.writeGuide(j.id, 'I tried 95%'); assert.match(asked.at(-1), /height exceeds/); assert.match(asked.at(-1), /I tried 95%/); assert.deepEqual(g.steps[1], { step: 'Odd', where: '', do: [], check: '', if_not: '', act: '' });
  assert.equal((await m.sliceGuideOf(j.id)).guide.title, 'Too tall'); await assert.rejects(m.writeGuide(999), /no longer/);
});
