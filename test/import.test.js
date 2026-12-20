// Bringing files in from a computer, and projects with many plates or very large models.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yazl from 'yazl';
import { Manager } from '../lib/manager.js';
import { Tailscale } from '../lib/access.js';
import { createApp } from '../server.js';
import { plan3mf, originOf } from '../lib/plan3mf.js';
import { partsBeside } from '../lib/platework.js';
import { layout3mf } from '../lib/plate.js';
import { look3mf } from '../lib/slice.js';
import { hookStl } from './shape.js';
import { make3mf } from './sims.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-import-')), tmp = n => path.join(dir, n);
const zip = (file, entries) => new Promise((ok, no) => { const z = new yazl.ZipFile(); for (const [n, b] of Object.entries(entries)) z.addBuffer(Buffer.from(b), n); z.outputStream.pipe(fs.createWriteStream(file)).on('close', ok).on('error', no); z.end(); });
let m, app, base;
before(async () => { m = new Manager({ dataDir: tmp('data') }); app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') }); await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`; });
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); await new Promise(r => setTimeout(r, 100)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
const post = async (name, body, folder = '') => { const r = await fetch(`${base}/api/files?import=1&name=${encodeURIComponent(name)}&folder=${encodeURIComponent(folder)}`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body }); const t = await r.text(); assert.ok(t, `an answer, not ${r.status}`); return { status: r.status, ...JSON.parse(t) }; };

const box = (pad = 0) => `<mesh><vertices>${'<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/>'}${'<vertex x="0.000000001" y="0.000000001" z="0.000000001"/>'.repeat(pad)}</vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles></mesh>`;
const one = '1 0 0 0 1 0 0 0 1', P = (name, list) => `<plate><metadata key="plater_name" value="${name}"/><metadata key="print_sequence" value="by object"/>${list.map(([o, i]) => `<model_instance><metadata key="object_id" value="${o}"/><metadata key="instance_id" value="${i}"/></model_instance>`).join('')}</plate>`;
/** Eleven plates on a 256 mm bed, four across: object 1 is on plates 1 and 11, object 2 twice on 11 (one switched off), and plate 5 is empty. */
async function eleven(file, pad) {
  const at = (n, x, y) => { const [a, b] = originOf(n - 1, 11, [256, 256]); return `${one} ${a + x} ${b + y} 0`; };
  const rest = [2, 3, 4, 6, 7, 8, 9, 10];
  await zip(file, {
    '3D/3dmodel.model': `<model><resources><object id="1" name="Head" type="model">${box(pad)}</object><object id="2" type="model"><components><component p:path="/3D/Objects/tongue.model" objectid="7"/></components></object></resources><build><item objectid="1" transform="${at(1, 50, 60)}"/><item objectid="1" transform="${at(11, 100, 120)}"/><item objectid="2" transform="${at(11, 30, 40)}"/><item objectid="2" transform="${at(11, 200, 200)}" printable="0"/>${rest.map(n => `<item objectid="2" transform="${at(n, 10, 10)}"/>`).join('')}</build></model>`,
    '3D/Objects/tongue.model': `<model><resources><object id="7" type="model">${box()}</object></resources></model>`,
    'Metadata/project_settings.config': JSON.stringify({ printable_area: ['0x0', '256x0', '256x256', '0x256'], filament_colour: ['#111111'] }),
    'Metadata/plate_11.png': 'png',
    'Metadata/model_settings.config': `<config><object id="1"><metadata key="name" value="Venom &amp; head"/></object>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => (n === 1 ? P('', [[1, 0]]) : n === 5 ? P('', []) : n === 11 ? P('Face', [[1, 1], [2, 0], [2, 1]]) : P('', [[2, 2 + rest.indexOf(n)]]))).join('')}</config>`,
  });
}

test('plate 11 is read even when the model inside is over 32 MB, with its parts where they belong', async () => {
  await eleven(tmp('venom.3mf'), 600000); // 33 MB of text
  const t = await partsBeside(tmp('venom.3mf'), 'venom.3mf', 11);
  assert.deepEqual(t.map(p => [p.name, p.tris.length / 3, p.place.slice(9).map(Math.round)]), [['Venom & head', 4, [100, 120, 0]], ['Part 2', 4, [30, 40, 0]]], 'the copy of plate 1 and what is switched off stay out');
  assert.deepEqual((await partsBeside(tmp('venom.3mf'), 'venom.3mf', 1)).map(p => p.place.slice(9)), [[50, 60, 0]]);
  await assert.rejects(partsBeside(tmp('venom.3mf'), 'venom.3mf', 5), /Plate 5 is empty/); await assert.rejects(partsBeside(tmp('venom.3mf'), 'venom.3mf', 12), /no plate 12/);
  const l = await look3mf(tmp('venom.3mf')); assert.equal(l.plates, 11); assert.deepEqual([l.list[4].parts, l.list[10]], [0, { n: 11, name: 'Face', parts: 2, picture: true }]);
});
test('only the chosen plate is handed to the slicer', async () => {
  await eleven(tmp('small.3mf'), 0);
  const plan = await plan3mf(tmp('small.3mf')), p = plan.plates[10], e = layout3mf(p.items.map(i => i.id), p.items.map((i, part) => ({ part, m: i.place })), p.keep);
  const set = e['Metadata/model_settings.config'](plan.settings); assert.equal(set.match(/<plate>/g).length, 1); assert.match(set, /print_sequence" value="by object"/); assert.equal(set.match(/<model_instance>/g).length, 2);
});
test('files come in once, and a ZIP is unpacked into a folder of its name', async () => {
  const a = await post('Wall hook.stl', hookStl()); assert.ok(a.id && a.shape);
  const again = await post('Hook again.stl', hookStl(), 'Other'); assert.deepEqual([again.id, again.already, again.same.name], [a.id, true, 'Wall hook.stl']); assert.equal(m.shapeList().length, 1);
  await make3mf(tmp('s.3mf'), {}); await zip(tmp('pack.zip'), { 'x/Clip.gcode.3mf': fs.readFileSync(tmp('s.3mf')), 'Hook.stl': hookStl(), 'Broken.3mf': 'no', 'readme.txt': 'hi', '__MACOSX/._Clip.stl': 'x' });
  const z = await post('Venom set.zip', fs.readFileSync(tmp('pack.zip'))); assert.equal(z.status, 200, z.error);
  assert.deepEqual([z.many.length, z.many.filter(x => x.already).length, z.bad.map(b => b.name)], [2, 1, ['Broken.3mf']]); assert.deepEqual(m.fileList().map(f => [f.name, f.folder]), [['Clip.gcode.3mf', 'Venom set']]);
  await zip(tmp('none.zip'), { 'a.txt': 'x' }); assert.match((await post('none.zip', fs.readFileSync(tmp('none.zip')))).error, /no models/); assert.match((await post('bad.zip', 'x')).error, /damaged/);
  assert.deepEqual(fs.readdirSync(tmp('data/files')).filter(n => n.startsWith('upload')), [], 'nothing is left lying around');
});
