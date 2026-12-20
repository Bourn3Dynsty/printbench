// Reviews, makers and collections from MakerWorld, and the plate on which objects are tapped to skip them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { Tailscale } from '../lib/access.js';
import { createApp } from '../server.js';
import { MakerWorld } from '../lib/makerworld.js';
import { readStatus } from '../lib/drivers/moonraker.js';
import { drawPng, make3mf } from './sims.js';
import { fromPick, fromOutlines, frame, hit } from '../public/spots.js';

const PIC = 'https://makerworld.bblmw.com/a.png', hitOf = (id, at, more) => ({ id, title: `Model ${id}`, coverUrl: PIC, createTime: at, designCreator: { uid: 7, name: 'Mia', avatar: 'https://public-cdn.bblmw.com/m.png' }, ...more });
const world = asked => new MakerWorld({ get: async u => {
  const p = u.split('/v1')[1]; asked.push(p);
  if (p.includes('/commentandrating')) return Response.json({ total: 45, hits: [
    { type: 1, comment: { id: 1, content: 'Does it <b>fit</b>?', images: [], createTime: '2026-01-02T00:00:00Z', replyCount: 1, user: { name: 'Al', avatar: 'https://evil.example/x.png' } } },
    { type: 2, ratingItem: { id: 2, score: 9, content: '', lowScoreDetails: [{ reasonDescription: 'Strings' }], images: [PIC, 'https://evil.example/y.png'], successPrinted: true, creator: { name: 'Bo' }, instInfo: { title: '0.2 mm' } } },
    { type: 1, comment: { id: 3, content: '', images: [], user: {} } }, null] });
  if (p.includes('/rating/2/reply')) return Response.json({ total: 1, hits: [{ id: 5, content: 'Dry it', creator: { name: 'Mia' } }] });
  if (p.includes('/comment/1/reply')) return Response.json({ replies: [{ id: 6, content: 'Yes', user: { name: 'Mia' } }] });
  if (p.includes('/profile/7')) return Response.json({ uid: 7, name: 'Mia', fanCount: 12, personal: { bio: 'Hi<script>x</script>' } });
  if (p.includes('/favoriteslist/7')) return Response.json({ hits: [{ id: 70, title: 'Lamps', designCnt: 2, firstDesign: { cover: PIC } }, { id: 71, title: 'Empty', designCnt: 0 }] });
  if (p.includes('/favorites/70/')) return Response.json({ total: 2, hits: [hitOf(21)] });
  if (p.includes('/published/7/')) return Response.json({ total: 30, hits: [hitOf(11, '2026-03-01T00:00:00Z'), hitOf(12, '2026-01-01T00:00:00Z', { nsfw: true })] });
  if (p.includes('/published/8/')) return Response.json({ total: 1, hits: [hitOf(13, '2026-02-01T00:00:00Z')] });
  return new Response('', { status: 404 });
} });
const serve = async (t, makerworld) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-handy-')), m = new Manager({ dataDir: dir }), app = createApp(m, { tailscale: new Tailscale(1, async () => '{}'), makerworld });
  await new Promise(r => app.local.listen(0, '127.0.0.1', r));
  t.after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); await new Promise(r => setTimeout(r, 100)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
  const call = async (method, url, b) => { const r = await fetch(`http://127.0.0.1:${app.local.address().port}${url}`, { method, headers: { 'X-Print-Bench': '1' }, body: b && JSON.stringify(b) }); return { status: r.status, type: r.headers.get('content-type'), ...(r.headers.get('content-type')?.includes('json') ? await r.json() : { size: (await r.arrayBuffer()).byteLength }) }; };
  return { dir, m, call };
};

test('comments and ratings are shown as words, with photos from MakerWorld only', async t => {
  const { call } = await serve(t, world([])), r = await call('GET', '/api/makerworld/5/reviews');
  assert.deepEqual([r.total, r.more, r.list.length], [45, true, 2], 'an empty comment is left out');
  assert.deepEqual([r.list[0].text, r.list[0].avatar, r.list[0].replies], ['Does it fit?', '', 1]);
  const b = r.list[1]; assert.deepEqual([b.stars, b.text, b.printed, b.profile, b.pictures.length], [5, 'Strings', true, '0.2 mm', 1]);
  assert.equal((await call('GET', '/api/makerworld/5/reviews?page=2')).more, false); assert.ok((await call('GET', '/api/makerworld/5/reviews?page=x')).error);
  assert.equal((await call('GET', '/api/makerworld/2/replies?rated=1')).list[0].text, 'Dry it'); assert.equal((await call('GET', '/api/makerworld/1/replies')).list[0].name, 'Mia');
});
test('a maker has models and collections, and following one brings the newest of all together', async t => {
  const asked = [], { m, call } = await serve(t, world(asked));
  let r = await call('GET', '/api/makerworld/7/maker'); assert.deepEqual([r.name, r.bio, r.followed, r.more, r.models.map(x => x.id), r.collections], ['Mia', 'Hi', false, true, [11], [{ id: 70, title: 'Lamps', n: 2, picture: `${PIC}?x-oss-process=image/resize,w_400/format,webp` }]]);
  assert.equal(r.models[0].maker, 7); assert.deepEqual((await call('GET', '/api/makerworld/70/collection')).models.map(x => x.id), [21]); assert.equal((await call('GET', '/api/makerworld/9/maker')).status, 404);
  assert.deepEqual(await call('GET', '/api/makerworld/following').then(x => [x.makers, x.models]), [[], []]);
  for (const [id, name] of [[7, 'Mia'], [8, 'Ned'], [9, 'Gone']]) await call('POST', '/api/foryou/maker', { id, name, avatar: 'https://evil.example/a.png' });
  await call('POST', '/api/foryou/maker', { id: 7, name: 'Mia' }); r = await call('GET', '/api/makerworld/following');
  assert.deepEqual([r.makers.map(x => [x.id, x.avatar]), r.models.map(x => x.id)], [[[7, ''], [9, ''], [8, '']], [11, 13]], 'once each, newest first, without the one who is gone');
  assert.equal((await call('GET', '/api/makerworld/7/maker')).followed, true); assert.equal(m.following('Sam').length, 0, 'each person follows their own');
  await call('POST', '/api/foryou/maker', { id: 7, on: false }); assert.deepEqual(m.following('').map(x => x.id), [9, 8]); assert.ok((await call('POST', '/api/foryou/maker', { id: 'x', name: 'x' })).error);
});
test('objects are found on the plate by their color or their outline', () => {
  const size = 512, px = new Uint8ClampedArray(size * size * 4), dot = (x, y, r, id) => { for (let b = y - r; b <= y + r; b++) for (let a = x - r; a <= x + r; a++) px.set([id % 256, id >> 8, 0, 255], (b * size + a) * 4); };
  dot(100, 100, 20, 1001); dot(200, 150, 3, 1002); dot(300, 300, 5, 999);
  const map = fromPick(px, [1001, '1002']); assert.equal(hit(map, 100, 100, 5), 1); assert.equal(hit(map, 208, 150, 10), 2, 'near is enough for a small one'); assert.equal(hit(map, 300, 300, 10), 0, 'what is not an object, like the prime tower'); assert.equal(hit(map, 400, 20, 10), 0);
  const f = frame(map, 2); assert.ok(f.side < 200); assert.deepEqual(f.mid.map(p => p.map(Math.round)), [[100, 100], [200, 150]]); assert.equal(frame(new Uint16Array(size * size), 2), null);
  const o = fromOutlines({ A: [[0, 0], [10, 0], [10, 10], [0, 10]], B: [[90, 90], [100, 90], [100, 100], [90, 100]] }, ['A', 'B']), g = frame(o, 2); assert.ok(g.mid[0][0] < g.mid[1][0] && g.mid[0][1] > g.mid[1][1], 'the front of the bed is at the bottom');
});
test('the printer says where its objects are: from the sliced file, or by itself', async t => {
  const { dir, m, call } = await serve(t, world([])), id = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'X', secret: 'x' }), d = m.drivers.get(id), f = path.join(dir, 'a.3mf');
  const png = drawPng(8, () => [11, 0, 0]);
  await make3mf(f, { plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#111111', g: 1 }], objects: [[11, 'Clip'], [12, 'Clip']], pick: png, top: png }] }); const file = await m.addFile(f, 'a.gcode.3mf');
  assert.equal((await call('GET', `/api/printers/${id}/pieces`)).status, 404);
  m.db.run("INSERT INTO jobs (printer_id, file_id, plate, name, status, created) VALUES (?, ?, 1, 'a', 'printing', ?)", id, file, Date.now()); d.status = { ...d.status, online: true, state: 'printing' };
  const r = await call('GET', `/api/printers/${id}/pieces`); assert.deepEqual([r.file, r.plate], [file, 1]);
  assert.deepEqual(await call('GET', `/api/files/${file}/pick?plate=1`).then(x => [x.type, x.size]), ['image/png', png.length]); assert.equal((await call('GET', `/api/files/${file}/pick?plate=2`)).status, 404);
  d.outlines = [{ name: 'A', polygon: [[1, 2], [3, 4], [5, 6]] }, { name: 'B' }]; assert.deepEqual((await call('GET', `/api/printers/${id}/pieces`)).shapes, { A: [[1, 2], [3, 4], [5, 6]] });
  assert.ok(!JSON.stringify(readStatus({ exclude_object: { objects: d.outlines } })).includes('polygon'), 'outlines are not sent to every screen');
});
