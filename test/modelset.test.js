// The settings a model was made with: read from the file, fitted to a printer, and handed to the slicer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yazl from 'yazl';
import { madeWith, fitMade } from '../lib/modelset.js';
import { tidy, Slicer } from '../lib/slice.js';
import { Manager } from '../lib/manager.js';
import { make3mf } from './sims.js';

const project = more => ({ print_settings_id: 'My nice quality', inherits_group: ['0.20mm Standard @BBL X1C', 'Bambu PLA Basic @BBL X1C', ''], printer_model: 'Bambu Lab X1 Carbon', nozzle_diameter: ['0.4'], layer_height: '0.2', wall_loops: '4', sparse_infill_density: '10%', sparse_infill_pattern: 'gyroid',
  enable_support: '1', support_type: 'tree(manual)', brim_type: 'no_brim', seam_position: 'back', outer_wall_speed: ['60'], top_shell_layers: '7', timelapse_type: '1', support_filament: '0', filament_colour: ['#FF0000'], filament_type: ['PETG'], post_process: ['evil.exe'],
  different_settings_to_system: ['wall_loops;sparse_infill_density;sparse_infill_pattern;enable_support;support_type;brim_type;seam_position;outer_wall_speed;timelapse_type;support_filament;post_process', 'nozzle_temperature', ''], ...more });
const read = more => madeWith(tidy(JSON.stringify(project(more))));
const X1 = [{ name: '0.12mm Fine @BBL X1C', label: '0.12mm Fine', layer: 0.12 }, { name: '0.20mm Standard @BBL X1C', label: '0.20mm Standard', layer: 0.2, usual: true }];
const U1 = [{ name: '0.12mm Standard @Snapmaker U1 (0.4 nozzle)', label: '0.12mm Standard', layer: 0.12 }, { name: '0.20mm Standard @Snapmaker U1 (0.4 nozzle)', label: '0.20mm Standard', layer: 0.2, usual: true }];

test('what the maker changed is read, and only that', () => {
  const m = read();
  assert.deepEqual([m.name, m.base, m.set], ['My nice quality', '0.20mm Standard @BBL X1C', { infill: 10, walls: 4, support: 'tree', brim: 'none' }]);
  assert.deepEqual(m.facts, ['0.2 mm layers', '4 walls', '10% gyroid infill', 'tree supports, only where they were painted', 'no brim']);
  assert.deepEqual(m.more, [['Seam position', 'back'], ['Outer wall speed', '60']]);
  assert.ok(!('top_shell_layers' in m.all), 'not changed by the maker'); assert.ok(!JSON.stringify(m).match(/evil|timelapse|support_filament/));
  assert.equal(madeWith(null), null); assert.equal(madeWith({ layer_height: '0.2' }), null, 'not a project'); assert.equal(madeWith({ print_settings_id: 'x', layer_height: 'a' }), null);
  // An older file that does not say what was changed.
  const old = read({ different_settings_to_system: undefined }); assert.equal(old.all.top_shell_layers, '7'); assert.ok(!('outer_wall_speed' in old.all)); assert.deepEqual(old.more, []);
  assert.deepEqual([read({ wall_loops: '0' }).set.walls, read({ wall_loops: '25' }).set.walls, read({ enable_support: '0' }).set.support, read({ brim_type: 'inner_only' }).set.brim], [1, 10, 'none', 'wide']);
});

test('on the same kind of printer everything comes along, on another one not its speeds', () => {
  const a = fitMade(read(), X1, '0.4'), b = fitMade(read(), U1, '0.4');
  assert.deepEqual([a.quality, a.same, a.own.outer_wall_speed[0]], ['0.20mm Standard @BBL X1C', true, '60']);
  assert.deepEqual([b.quality, b.same, b.own.outer_wall_speed, b.own.seam_position], ['0.20mm Standard @Snapmaker U1 (0.4 nozzle)', false, undefined, 'back']);
  // A layer height no quality has: the nearest quality, with the model's layers.
  const odd = fitMade(read({ inherits_group: ['0.14mm Mine', ''], layer_height: '0.14' }), U1, '0.4'); assert.deepEqual([odd.quality.slice(0, 6), odd.own.layer_height], ['0.12mm', '0.14']);
  // Made for another nozzle: its layers would not print.
  const wide = fitMade(read({ nozzle_diameter: ['0.8'], layer_height: '0.4', inherits_group: ['0.40mm Standard @BBL X1C 0.8 nozzle'], different_settings_to_system: ['layer_height;wall_loops'] }), U1, '0.4'); assert.deepEqual([wide.quality.slice(0, 6), wide.own], ['0.20mm', { wall_loops: '4' }]);
  assert.equal(fitMade(read(), [], '0.4'), null);
});

test('supports that were painted and a special brim stay; your own choice in the window wins', () => {
  const book = { process: () => ({ support_type: 'normal(auto)', brim_type: 'auto_brim' }), machine: () => ({}), filament: () => ({}) }, s = new Slicer({});
  const go = more => s.settings(book, { model: 'x1c', nozzle: '0.4', quality: 'q', support: 'tree', brim: 'wide', infill: 10, walls: 4, bed: 'Cool Plate', filaments: [{ name: 'a', color: '#000000' }], own: { support_type: 'tree(manual)', brim_type: 'brim_ears', wall_loops: '9' }, ...more }, 1).process;
  assert.deepEqual([go().support_type, go().brim_type, go().wall_loops, go().curr_bed_type], ['tree(manual)', 'brim_ears', '4', 'Cool Plate']);
  assert.deepEqual([go({ support: 'normal' }).support_type, go({ support: 'none' }).enable_support, go({ brim: 'none' }).brim_type, go({ own: undefined }).support_type], ['normal(auto)', '0', 'no_brim', 'tree(auto)']);
});

test('an imported project is sliced as it was made, also by recipes and for every printer', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-made-')), tmp = n => path.join(dir, n), asked = [];
  const zip = async (to, files) => { const z = new yazl.ZipFile(); for (const [n, v] of Object.entries(files)) z.addBuffer(Buffer.from(v), n); z.end(); await new Promise(r => z.outputStream.pipe(fs.createWriteStream(to)).on('close', r)); };
  const add = async (name, settings) => { await zip(tmp('in'), { '3D/3dmodel.model': '<model><resources><object id="1"><mesh/></object></resources><build><item objectid="1"/></build></model>', ...(settings && { 'Metadata/project_settings.config': JSON.stringify(settings) }) }); return m.addShape(tmp('in'), name, ''); };
  let refuse = null;
  const slicer = { models: async () => ['x1c'], choices: async () => ({ slicer: 'Bambu Studio', nozzles: ['0.4'], nozzle: '0.4', qualities: X1, filaments: [{ name: 'Generic PLA', label: 'Generic PLA', type: 'PLA' }, { name: 'Generic PETG', label: 'Generic PETG', type: 'PETG' }] }),
    slice: async (f, n, want) => { asked.push(want); if (refuse?.(want)) throw refuse.error; const file = tmp(`out${asked.length}`); await make3mf(file, { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', grams: 6 }], objects: [[1, 'Hook']] }] }); return { file, ext: '.gcode.3mf' }; } };
  const m = new Manager({ dataDir: tmp('data'), slicer }); t.after(() => { m.drivers.delete(7); m.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
  await m.findSlicers(); m.db.run("INSERT INTO printers (id, name, model, host) VALUES (7, 'X1', 'x1c', '0.0.0.0')");
  m.drivers.set(7, { status: { online: true, state: 'idle', errors: [], slots: [{ id: 0, label: 'A1', type: 'PLA', color: '#FF0000' }, { id: 1, label: 'A2', type: 'PETG', color: '#000000' }] }, data: {}, close() {} });
  const id = await add('Vase.3mf', project()), bare = await add('Bare.3mf'), done = async n => { await m.slices.get(n).ready; return m.slices.get(n); };
  const look = await m.sliceLook(id); assert.deepEqual([look.made.set.walls, look.made.printer, look.made.all], [4, 'Bambu Lab X1 Carbon', undefined]); assert.equal((await m.sliceLook(bare)).made, undefined);
  const b = { printerId: 7, nozzle: '0.4', quality: 'model', ...look.made.set, bed: 'Cool Plate', copies: 1, scale: 100, filaments: [{ name: 'Generic PETG', color: '#000000' }] };

  assert.equal((await done(await m.startSlice(id, b))).error, '');
  assert.deepEqual([asked[0].quality, asked[0].own.seam_position, asked[0].support, asked[0].bed], ['0.20mm Standard @BBL X1C', 'back', 'tree', 'Cool Plate']);
  // Chosen for a file without settings, it is the usual quality.
  await done(await m.startSlice(bare, b)); assert.deepEqual([asked[1].quality, asked[1].own], ['0.20mm Standard @BBL X1C', undefined]);
  // For every printer: as it was made, with the filament it was made for.
  const every = await m.usualSlice(id, m.printer(7), {}); assert.deepEqual([every.quality, every.walls, every.infill, every.support, every.brim, every.filaments[0].name], ['model', 4, 10, 'tree', 'none', 'Generic PETG']);
  const plain = await m.usualSlice(bare, m.printer(7), {}); assert.deepEqual([plain.quality, plain.walls, plain.support], ['0.20mm Standard @BBL X1C', 2, 'none']);
  // A recipe that says "as it was made" takes the numbers of each model too.
  m.saveRecipe({ name: 'As made', printerId: 7, then: 'files', set: { ...b, walls: 2, infill: 50, support: 'none' } });
  await done(await m.runRecipe(m.recipeView()[0].id, id)); assert.deepEqual([asked.at(-1).walls, asked.at(-1).infill, asked.at(-1).support], [4, 10, 'tree']);
  // A slicer that refuses the finer settings: once more without them, and it says so. Not when the model is simply too large.
  const { UserError } = await import('../lib/errors.js');
  refuse = w => !!w.own; refuse.error = new UserError('Bambu Studio could not slice this model. Open it.'); let j = await done(await m.startSlice(id, b));
  assert.deepEqual([j.state, j.left, asked.at(-1).own, asked.at(-1).walls], ['done', true, undefined, 4]);
  const n = asked.length; refuse.error = new UserError('The model does not fit on this printer. Make it smaller.'); j = await done(await m.startSlice(id, b)); assert.deepEqual([j.state, asked.length], ['failed', n + 1]);
});
