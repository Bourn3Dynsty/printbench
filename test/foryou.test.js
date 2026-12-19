import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { subject } from '../lib/foryou.js';
import { MakerWorld } from '../lib/makerworld.js';

const bench = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-foryou-')), m = new Manager({ dataDir: dir }); t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); }); return m; };
const world = () => { const asked = []; return { asked, search: async ({ q = '', page = 0 }) => { asked.push(`${q}|${page}`); if (q === 'broken') throw new Error('down'); const n = [...(q || 'trend')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7) * 1000 + page * 24; return { more: page < 1, models: Array.from({ length: 24 }, (_, i) => ({ id: n + i + 1, title: `${q} ${n + i + 1}` })) }; } }; };

test('a title becomes the words that say what it is', () => {
  assert.equal(subject('Dragon_v3 (no supports) 0.2mm.gcode.3mf'), 'dragon');
  assert.equal(subject('Self-Watering Planter | Print in Place'), 'self-watering planter');
  assert.equal(subject('Plate 1'), ''); assert.equal(subject('X1C PLA 0.20mm.3mf'), '');
});
test('models are picked from what you searched for, opened, saved and printed', async t => {
  const m = bench(t), w = world();
  let r = await m.picksFor('Alex', 0, w); assert.deepEqual(w.asked, ['|0'], 'trending while nothing is known'); assert.deepEqual(r.interests, []);
  for (const s of ['plan', 'plant', 'planters']) m.noteSearch('Alex', 'search', s);
  assert.deepEqual(m.searchHistory('Alex').map(x => x.text), ['planters'], 'typing one word is one search');
  m.noteSearch('Alex', 'model', 'Cute Planter for Cactus'); m.noteSearch('Alex', 'search', 'broken'); m.noteSearch('Sam', 'search', 'dice tower');
  const all = m.db.all.bind(m.db); m.db.all = (sql, ...x) => (/FROM jobs WHERE status = 'done'/.test(sql) ? [{ name: 'Headphone_stand_v2.gcode.3mf', at: Date.now() }] : all(sql, ...x));
  let i = m.interests('Alex'); assert.deepEqual(i.map(x => x.q), ['planters', 'broken', 'headphone stand'], 'the opened planter counts towards planters, and Sam is not mixed in');
  assert.match(i[0].why, /You searched for “planters”/); assert.match(i[2].why, /which you printed/);
  r = await m.picksFor('Alex', 0, w); assert.equal(r.models.length, 8, 'one search that fails leaves the others'); assert.match(r.models[0].title, /planters/); assert.match(r.models[1].title, /headphone/); assert.ok(r.models.every(x => x.why)); assert.ok(r.more);
  const next = await m.picksFor('Alex', 1, w); assert.ok(next.models.every(x => !r.models.some(y => y.id === x.id)), 'the next page has others');
  await assert.rejects(m.picksFor('Alex', -1, w), /no such page/);
});
test('newer searches count for more than old ones', t => {
  const m = bench(t); m.noteSearch('', 'search', 'vase'); m.db.run('UPDATE searches SET at = ?', Date.now() - 120 * 86400000); m.noteSearch('', 'search', 'drawer'); m.noteSearch('', 'model', 'Hex shelf');
  assert.deepEqual(m.interests('').map(x => x.q), ['drawer', 'hex shelf', 'vase']);
});
test('what you want comes first, what you leave out is gone, and saved models are kept for later', async t => {
  const m = bench(t), w = world(); m.noteSearch('', 'search', 'dragon'); m.noteSearch('', 'search', 'planter');
  m.pickTopic('', { q: 'Christmas ornaments' }); assert.equal(m.interests('')[0].q, 'christmas ornaments');
  m.pickTopic('', { q: 'dragon', on: false }); assert.ok(!m.interests('').some(x => /dragon/.test(x.q)));
  m.pickTopic('', { q: 'dragons' }); assert.equal(m.interests('')[0].q, 'dragons', 'asking for it again brings it back');
  m.pickTopic('', { q: 'dragons', on: false }); assert.ok(!m.interests('').some(x => /dragon/.test(x.q)));
  let r = await m.picksFor('', 0, w); const [a, b] = r.models;
  m.pickModel('', { id: a.id, kind: 'later', title: 'Gift box', by: 'Z', picture: 'https://evil.example/x.png' }); m.pickModel('', { id: b.id, kind: 'hide', title: b.title });
  r = await m.picksFor('', 0, w); assert.deepEqual(r.later, [{ id: a.id, title: 'Gift box', by: 'Z', picture: '' }], 'only pictures of MakerWorld'); assert.ok(!r.models.some(x => x.id === a.id || x.id === b.id));
  assert.ok(m.interests('').some(x => x.q === 'gift box'));
  const facts = m.ideaFacts(''); assert.match(facts, /want to print: christmas ornaments/); assert.match(facts, /print later: Gift box/); assert.match(facts, /Not interested in: dragons/);
  m.pickModel('', { id: a.id, kind: 'none' }); assert.equal(m.laters('').length, 0);
  assert.throws(() => m.pickModel('', { id: 'x', kind: 'later', title: 'x' }), /no MakerWorld/); assert.throws(() => m.pickTopic('', { q: ' ' }), /Type what/);
});
test('categories come from MakerWorld, and are looked through as it arranges them or in your order', async () => {
  const asked = [], hit = { id: 5, title: 'Clamp', cover: 'https://makerworld.bblmw.com/a.png', designCreator: { name: 'Z', avatar: 'https://evil.example/a.png' }, isStaffPicked: true };
  const w = new MakerWorld({ get: async u => { asked.push(u.split('/v1')[1]); return Response.json(u.includes('homepage/nav') ? { navs: [{ name: 'Following', key: 'Following' }, { name: '🎄Christmas', key: 'CRT2026113001558:PLM2026113004013' }, { name: 'Tools', key: 'category_700' }, { name: 'Bad', key: 'category_7&x=1' }, null] } : { total: 1, hits: [hit, { design: { ...hit, id: 6 } }, null] }); } });
  assert.deepEqual(await w.categories(), [{ key: 'CRT2026113001558:PLM2026113004013', name: 'Christmas' }, { key: 'category_700', name: 'Tools' }]);
  const r = await w.search({ category: 'category_700' }); assert.match(asked.at(-1), /design\/nav\?navKey=category_700/); assert.deepEqual(r.models.map(x => [x.id, x.avatar, x.picked]), [[5, '', true], [6, '', true]], 'only pictures from MakerWorld');
  await w.search({ category: 'category_700', order: 'downloads' }); assert.match(asked.at(-1), /design2\?keyword=&orderBy=downloadCount.*categories=700/);
  await w.search({ category: 'category_700', q: 'clamp' }); assert.match(asked.at(-1), /keyword=clamp.*categories=700/);
  await w.search({ category: 'CRT2026113001558:PLM2026113004013', order: 'newest' }); assert.match(asked.at(-1), /design\/nav/);
  await assert.rejects(w.search({ category: 'x&y=1' }), /no such category/);
});
