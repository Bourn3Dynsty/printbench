// The plate editor's side here: reading models into parts, and writing a layout the slicer keeps as it is.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yazl from 'yazl';
import { planter3mf } from './shape.js';
import { make3mf } from './sims.js';
import { readStl, readObj, read3mf, readParts, packParts, paintOf, checkLayout, layoutShape, layout3mf } from '../lib/plate.js';
import { plain3mf, checkWant, areaOf } from '../lib/slice.js';
import { readZip } from '../lib/files.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-plate-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const zip = (file, entries) => new Promise((ok, no) => { const z = new yazl.ZipFile(); for (const [n, b] of entries) z.addBuffer(Buffer.from(b), n); z.outputStream.pipe(fs.createWriteStream(file)).on('close', ok).on('error', no); z.end(); });
const cubeStl = () => {
  const P = { a: [0, 0, 0], b: [20, 0, 0], c: [20, 20, 0], d: [0, 20, 0], e: [0, 0, 10], f: [20, 0, 10], g: [20, 20, 10], h: [0, 20, 10] };
  const t = ['acb', 'adc', 'efg', 'egh', 'abf', 'afe', 'bcg', 'bgf', 'cdh', 'chg', 'dae', 'deh'];
  const b = Buffer.alloc(84 + t.length * 50); b.writeUInt32LE(t.length, 80);
  t.forEach((s, i) => [...s].forEach((k, j) => P[k].forEach((n, q) => b.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + q * 4))));
  return b;
};
const at = (part, x, y) => ({ part, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, 0] });

/** A project as Bambu Studio writes it: shapes in their own files, plates in the settings. */
async function bambuProject(file) {
  const box = `<mesh><vertices><vertex x="-5" y="-5" z="-5"/><vertex x="5" y="-5" z="-5"/><vertex x="5" y="5" z="-5"/><vertex x="-5" y="5" z="-5"/><vertex x="0" y="0" z="5"/></vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/><triangle v1="0" v2="1" v3="4"/><triangle v1="1" v2="2" v3="4"/><triangle v1="2" v2="3" v3="4"/><triangle v1="3" v2="0" v3="4"/></triangles></mesh>`;
  const obj = n => `<?xml version="1.0"?><model xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/1015"><resources><object id="${n}" p:UUID="u${n}" type="model">${box}</object></resources></model>`;
  const main = `<?xml version="1.0"?><model unit="millimeter" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/1015" requiredextensions="p"><resources>
<object id="2" p:UUID="o2" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object>
<object id="4" p:UUID="o4" type="model"><components><component p:path="/3D/Objects/object_3.model" objectid="3" transform="2 0 0 0 2 0 0 0 2 0 0 0"/></components></object>
</resources><build p:UUID="b"><item objectid="2" p:UUID="i2" transform="1 0 0 0 1 0 0 0 1 50 50 5" printable="1"/><item objectid="4" p:UUID="i4" transform="1 0 0 0 1 0 0 0 1 400 50 10" printable="1"/></build></model>`;
  const settings = `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <object id="2">\n    <metadata key="name" value="Pyramid"/>\n    <metadata key="extruder" value="2"/>\n  </object>\n  <object id="4">\n    <metadata key="name" value="Big pyramid"/>\n    <metadata key="extruder" value="1"/>\n  </object>\n  <plate>\n    <metadata key="plater_id" value="1"/>\n    <model_instance>\n      <metadata key="object_id" value="2"/>\n    </model_instance>\n  </plate>\n  <plate>\n    <metadata key="plater_id" value="2"/>\n    <model_instance>\n      <metadata key="object_id" value="4"/>\n    </model_instance>\n  </plate>\n  <assemble>\n  </assemble>\n</config>\n`;
  await zip(file, [['[Content_Types].xml', '<Types/>'], ['3D/3dmodel.model', main], ['3D/Objects/object_1.model', obj(1)], ['3D/Objects/object_3.model', obj(3)], ['Metadata/model_settings.config', settings], ['Metadata/project_settings.config', '{"filament_colour":["#FF0000","#00FF00"]}']]);
}

test('models are read into parts: corners that meet become one, and a 3MF keeps its own placing', async () => {
  const stl = readStl(cubeStl());
  assert.deepEqual([stl.verts.length / 3, stl.tris.length / 3], [8, 12]);
  const ascii = readStl(Buffer.from('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n'));
  assert.deepEqual([ascii.verts.length, ascii.tris.length], [9, 3]);
  const obj = readObj('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1/1/1 2/2/2 3/3/3 4/4/4\n');
  assert.deepEqual([...obj.tris], [0, 1, 2, 0, 2, 3], 'a square becomes two triangles');

  const p = path.join(dir, 'project.3mf'); await bambuProject(p);
  const one = await read3mf(p, 1), two = await read3mf(p, 2);
  assert.deepEqual(one.map(x => [x.name, x.id, x.tris.length / 3, x.place[9]]), [['Pyramid', '2', 6, 50]], 'only what is on plate 1');
  assert.deepEqual(two.map(x => [x.name, x.id]), [['Big pyramid', '4']]);
  assert.equal(Math.max(...two[0].verts), 10, 'the part file\'s own transform is applied');

  const f = path.join(dir, 'Bracket.stl'); fs.writeFileSync(f, cubeStl());
  const parts = await readParts(f, 'Bracket.stl'), packed = packParts(parts), n = packed.readUInt32LE(0), head = JSON.parse(packed.subarray(4, 4 + n).toString());
  assert.equal((4 + n) % 4, 0, 'the corners start where 32-bit numbers can be read');
  assert.deepEqual(head.parts, [{ name: 'Bracket', place: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], verts: 8, tris: 12 }]);
  assert.equal(packed.length, 4 + n + 8 * 12 + 12 * 12);
  await assert.rejects(readParts(f, 'Bracket.step'), /Only STL, OBJ and 3MF/);
});

test('a model in several colors says which filament prints each triangle', async () => {
  assert.deepEqual(['', undefined, '4', '8', '0C', '1C', 'nonsense'].map(paintOf), [0, 0, 1, 2, 3, 4, 0]);
  assert.equal(paintOf('8843'), 2, 'cut in four: the filament with the largest share'); // 3 = cut in four, then 1, 2, 2 and nothing
  const p = path.join(dir, 'planter.3mf'); await make3mf(p, { sliced: false, thumb: null, shape: planter3mf() });
  const parts = await read3mf(p), [pot, saucer] = parts;
  assert.deepEqual([...new Set(pot.tint)].sort(), [0, 1], 'its own filament, and the painted rim'); assert.ok(saucer.tint.every(t => t === 1), 'the filament the object was given');
  assert.equal(pot.tint.length, pot.tris.length / 3);
  const packed = packParts(parts), n = packed.readUInt32LE(0), head = JSON.parse(packed.subarray(4, 4 + n).toString());
  assert.ok(head.parts.every(x => x.tint)); assert.equal(packed.length, 4 + n + head.parts.reduce((t, x) => t + x.verts * 12 + x.tris * 12 + Math.ceil(x.tris / 4) * 4, 0));
});

test('a layout is checked, then written so that every copy is its own object on plate 1', async () => {
  assert.equal(checkLayout(undefined), null);
  for (const bad of [[], [{ part: 0, m: [1] }], [{ part: -1, m: at(0, 0, 0).m }], [{ part: 0, m: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0] }], Array(201).fill(at(0, 1, 1)), [{ part: 0, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1e6, 0, 0] }]]) assert.throws(() => checkLayout(bad));
  assert.deepEqual(checkLayout([at(0, 10.1234567, 5)])[0].m.slice(9), [10.123457, 5, 0]);
  const w = { model: 'u1', nozzle: '0.4', support: 'none', brim: 'none', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [{ name: 'PLA' }] };
  assert.equal(checkWant(w).layout, null); assert.equal(checkWant({ ...w, layout: [at(0, 1, 2)] }).layout.length, 1);
  assert.deepEqual(areaOf({ printable_area: ['0.5x1', '270.5x1', '270.5x271', '0.5x271'], printable_height: '270' }), { x0: 0.5, y0: 1, x1: 270.5, y1: 271, height: 270 });
  assert.equal(areaOf({}), null);

  const out = path.join(dir, 'laid.3mf');
  await layoutShape(readStl(cubeStl()), [at(0, 30, 30), at(0, 100, 30)], out, 'Cube');
  const { data } = await readZip(out, () => true), xml = data.get('3D/3dmodel.model').toString(), set = data.get('Metadata/model_settings.config').toString();
  assert.equal([...xml.matchAll(/<item objectid="(\d+)" transform="1 0 0 0 1 0 0 0 1 (\d+) 30 0"/g)].map(m => `${m[1]}@${m[2]}`).join(), '2@30,3@100');
  assert.match(set, /value="Cube 1"[\s\S]*value="Cube 2"/); assert.equal([...set.matchAll(/<model_instance>/g)].length, 2);

  const p = path.join(dir, 'project.3mf'), to = path.join(dir, 'project-laid.3mf'), ids = (await read3mf(p, 1)).map(x => x.id);
  await plain3mf(p, to, null, 1, layout3mf(ids, [at(0, 20, 20), at(0, 80, 20), at(0, 140, 20)]));
  const z = await readZip(to, () => true), main = z.data.get('3D/3dmodel.model').toString(), cfg = z.data.get('Metadata/model_settings.config').toString();
  assert.deepEqual([...main.matchAll(/<item objectid="(\d+)"/g)].map(m => m[1]), ['2', '900001', '900002']);
  assert.equal([...main.matchAll(/p:path="\/3D\/Objects\/object_1\.model"/g)].length, 3, 'copies use the same shape file');
  assert.equal(new Set([...main.matchAll(/<item [^>]*p:UUID="([^"]+)"/g)].map(m => m[1])).size, 3, 'each placing has its own id');
  assert.equal([...cfg.matchAll(/<plate>/g)].length, 1, 'one plate');
  assert.deepEqual([...cfg.matchAll(/<object id="(\d+)">/g)].map(m => m[1]), ['2', '900001', '900002'], 'the part on the other plate is left out, the copies keep its settings');
  assert.equal([...cfg.matchAll(/key="extruder" value="2"/g)].length, 3, 'and its filament');
  assert.ok(z.data.has('3D/Objects/object_1.model'));
  assert.throws(() => layout3mf(ids, [at(5, 0, 0)]), /does not fit this model/);

  // A 3MF from another program, with no settings of its own, gets them.
  const plain = path.join(dir, 'plain.3mf'), plainOut = path.join(dir, 'plain-laid.3mf');
  await zip(plain, [['3D/3dmodel.model', '<model><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>']]);
  await plain3mf(plain, plainOut, null, 1, layout3mf(['1'], [at(0, 5, 5), at(0, 50, 5)]));
  const pz = await readZip(plainOut, () => true);
  assert.match(pz.data.get('Metadata/model_settings.config').toString(), /<plate>[\s\S]*value="900001"/);
});
