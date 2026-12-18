// The shop: what is worth ordering, looking in shops, the shopping list, and what comes in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { Stores } from '../lib/stores.js';
import { createApp } from '../server.js';
import { Autostart } from '../lib/startup.js';
import { needs, spoolFrom, spoolName, isFilament, partsFor, bambuFilament } from '../public/parts.js';

const prefs = { lowSpool: 200 }, spool = o => ({ name: 'Bambu Lab PLA Matte Ivory', brand: 'Bambu Lab', material: 'PLA', color: '#FFFFFF', total: 1000, remaining: 150, ...o });

test('what is worth ordering', () => {
  const none = { stock: [], spools: [], wants: [], prefs };
  assert.deepEqual(needs(none), []);
  assert.deepEqual(needs({ ...none, spools: [spool(), spool({ remaining: 60 })] }), [], 'two together are more than the limit');
  const low = needs({ ...none, stock: [{ id: 1, name: 'Hotend', count: 1, low: 1 }, { id: 2, name: 'Belt', count: 3, low: 1 }], spools: [spool()] });
  assert.deepEqual(low.map(n => [n.kind, n.name, n.why]), [['part', 'Hotend', '1 left'], ['spool', 'Bambu Lab PLA Matte Ivory', '150 g left']]);
  const wants = [{ kind: 'part', state: 1, stock_id: 1, name: 'x', spool: {} }, { kind: 'spool', state: 0, name: 'Other', count: 1, spool: { material: 'PLA', color: '#FFFFFF', total: 1000 } }];
  assert.deepEqual(needs({ ...none, wants, stock: [{ id: 1, name: 'Hotend', count: 1, low: 1 }], spools: [spool()] }), [], 'already on the list');
  const files = [{ id: 4, meta: { plates: [{ index: 1, filaments: [{ type: 'pla', grams: 100 }, { type: 'TPU', grams: 5 }] }] } }], queue = { ...none, files, waiting: [{ file_id: 4, plate: 1, copies: 7 }], jobs: [{ file_id: 4, plate: 1, status: 'queued' }, { file_id: 4, plate: 1, status: 'printing' }], spools: [spool({ remaining: 700 })] };
  assert.deepEqual(needs(queue).map(n => n.why), ['The queue needs 800 g and you have 700 g']);
  assert.deepEqual(needs({ ...queue, wants: [{ ...wants[1], state: 1 }] }), []);
});

test('reading spools and parts from words', () => {
  assert.deepEqual(spoolFrom('Matte PLA Filament (RFID) - 1kg', 'Butter Cream (FEE5A5)', 'Snapmaker'), { brand: 'Snapmaker', material: 'PLA', color: '#FEE5A5', total: 1000 });
  assert.deepEqual(spoolFrom('PETG-CF Filament', 'Black / 750g', 'X'), { brand: 'X', material: 'PETG-CF', color: '#1C1C1E', total: 750 });
  assert.deepEqual([spoolFrom('PLA+ 2.5 kg', 'Galaxy', 'X').material, spoolFrom('PLA+ 2.5 kg', 'Galaxy', 'X').total, spoolFrom('PLA', 'Galaxy', 'X').color], ['PLA+', 2500, '']);
  assert.deepEqual([spoolName('Matte PLA Filament (RFID) - 1kg', 'Carbon Black (000000)', 'Snapmaker'), spoolName('Overture Matte PLA 3D Printer Filament 1.75mm', 'Black / 1.75mm / 1 kg', 'Overture'), spoolName('Panchroma™ PLA-CF', '', 'Polymaker')], ['Snapmaker Matte PLA Carbon Black', 'Overture Matte PLA Black', 'Polymaker Panchroma PLA-CF']);
  assert.deepEqual([isFilament('Materials', 'Matte PLA'), isFilament('Accessories', 'Filament Holder for U1'), isFilament('Parts', 'Hot End')], [true, false, false]);
  assert.deepEqual(partsFor('h3c', 'Check the air filter').map(p => p[1]), ['air-filter-h3c']);
  assert.ok(partsFor('x1c', 'Check the belts').length === 2); assert.deepEqual(partsFor('u1', 'Check the belts'), []);
  assert.deepEqual([bambuFilament(spool()), bambuFilament({ name: 'Bambu Lab PETG HF Black', material: 'PETG' }), bambuFilament({ name: 'Mystery', material: 'PLA' })], ['pla-matte', 'petg-hf', '']);
});

const PRODUCT = { title: 'Matte  PLA', type: 'Materials', handle: 'matte-pla', price_min: '22.99', price_max: '22.99', available: true, image: 'https://cdn.shopify.com/a.jpg?v=1', variants: [{ id: 11, title: 'Black (000000)', price: '22.99', available: true, featured_image: { url: 'x' } }] };
test('looking in shops: words only, kept for a while, and a pause when asked', async () => {
  const asked = []; let status = 200, clock = 0;
  const s = new Stores({ now: () => clock, get: async (u, o) => { asked.push([u, o]); if (status !== 200) return new Response('no', { status }); return Response.json(u.includes('/products/') ? { title: 'Matte PLA', type: 'Materials', featured_image: '//cdn.shopify.com/b.png', options: [{ name: 'Color' }], variants: [{ id: 11, title: 'Black', price: 2299, available: true, featured_image: { src: 'https://evil.example/x.png' } }, { id: 'bad"', title: 'x' }] }
    : { resources: { results: { products: [PRODUCT, { handle: '../admin', title: 'no' }] } } }); } });
  const r = await s.search({ q: ' matte pla ', store: 'snapmaker', region: 'eu' });
  assert.deepEqual(r.items.map(x => [x.shop, x.name, x.price, x.currency, x.link, x.picture, x.fits[0].id]), [['Snapmaker', 'Matte PLA', 22.99, 'EUR', 'https://eu.snapmaker.com/products/matte-pla', 'https://cdn.shopify.com/a.jpg', '11']]);
  await s.search({ q: 'matte pla', store: 'snapmaker', region: 'eu' }); assert.equal(asked.length, 1);
  assert.deepEqual(Object.keys(asked[0][1].headers), ['User-Agent', 'Accept']);
  const i = await s.item({ store: 'snapmaker', handle: 'matte-pla' });
  assert.deepEqual([i.variants, i.picture], [[{ id: '11', name: 'Black', price: 22.99, available: true, picture: '' }], 'https://cdn.shopify.com/b.png']);
  for (const bad of [{ store: 'snapmaker', handle: '../cart' }, { store: 'constructor', handle: 'a' }]) await assert.rejects(s.item(bad));
  await assert.rejects(s.search({ q: ' ' }));
  status = 429; await assert.rejects(s.item({ store: 'snapmaker', handle: 'other' }), /pause/);
  const n = asked.length; await assert.rejects(s.item({ store: 'snapmaker', handle: 'third' }), /pause/); assert.equal(asked.length, n, 'not asked again during the pause');
  status = 200; clock = 61000; await s.item({ store: 'snapmaker', handle: 'third' });
  status = 500; const all = await s.search({ q: 'new words' }); assert.deepEqual([all.items.length, all.quiet.length], [0, 3]);
});

test('the shopping list, from adding to arriving', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-shop-')), m = new Manager({ dataDir: dir }), app = createApp(m, { autostart: new Autostart(dir, dir) });
  await new Promise(ok => app.local.listen(0, '127.0.0.1', ok));
  t.after(() => { app.local.closeAllConnections(); app.local.close(); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = (u, b, method = 'POST') => fetch(`http://localhost:${app.local.address().port}${u}`, { method, headers: { 'Content-Type': 'application/json', 'x-print-bench': '1' }, body: method === 'DELETE' ? undefined : JSON.stringify(b) });
  const wants = () => m.snapshot().wants, link = 'https://us.snapmaker.com/products/matte-pla?variant=11';
  const pla = { kind: 'spool', name: 'Matte PLA', detail: 'Black', count: 3, store: 'snapmaker', variant: '11', link, price: 22.99, currency: 'USD', picture: 'https://evil.example/a.png', spool: { brand: 'Snapmaker', material: 'pla', color: '#1c1c1e', total: 1000 } };
  for (const bad of [{ ...pla, count: 0 }, { ...pla, name: ' ' }, { ...pla, link: 'javascript:alert(1)' }, { ...pla, price: -1 }]) assert.equal((await post('/api/wants', bad)).status, 400);
  assert.equal((await post('/api/wants', pla)).status, 200); await post('/api/wants', { ...pla, count: 1 });
  assert.deepEqual(wants().map(w => [w.count, w.shop, w.pic, w.spool.material]), [[4, 'Snapmaker', '', 'PLA']], 'the same thing is counted up, and foreign pictures are left out');
  const id = wants()[0].id;
  assert.deepEqual(await (await post('/api/wants/cart', { ids: [id] })).json(), { url: 'https://us.snapmaker.com/cart/11:4?storefront=true' });
  await post('/api/wants', { ...pla, name: 'Faked', link: 'https://evil.example/x' });
  assert.equal((await post('/api/wants/cart', { ids: [wants().find(w => w.name === 'Faked').id] })).status, 400, 'a cart only opens at a shop from the list');
  await post(`/api/wants/${wants().find(w => w.name === 'Faked').id}`, null, 'DELETE');
  assert.equal((await post('/api/wants/ordered', { ids: [id] })).status, 200); assert.equal(wants()[0].state, 1);
  assert.equal((await post(`/api/wants/${id}`, { track: 'http://x' })).status, 400);
  assert.equal((await post(`/api/wants/${id}/arrived`, { count: 5 })).status, 400);
  assert.equal((await post(`/api/wants/${id}/arrived`, { count: 3, place: 'Shelf', spool: { name: 'Matte black', material: 'PLA', color: '#111111', total: 1000 } })).status, 200);
  assert.deepEqual(m.snapshot().spools.map(s => [s.name, s.brand, s.remaining, s.price, s.place]), Array(3).fill(['Matte black', 'Snapmaker', 1000, 22.99, 'Shelf']));
  assert.deepEqual(wants().map(w => [w.state, w.count]), [[1, 1], [2, 3]], 'the rest is still on its way');
  assert.equal((await post(`/api/wants/${id}/arrived`, { spool: { total: -5 } })).status, 400); assert.equal(wants()[0].state, 1, 'nothing half done'); assert.equal(m.snapshot().spools.length, 3);
  await post('/api/stock', { name: 'Hotend', count: 1, low: 1 }); const part = m.snapshot().stock[0];
  await post('/api/wants', { kind: 'part', name: 'Hotend', count: 2, shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/bambu-hotend-x1c', stockId: part.id });
  const h = wants().find(w => w.name === 'Hotend'); assert.equal((await post(`/api/wants/${h.id}/arrived`, {})).status, 200);
  assert.deepEqual(m.snapshot().stock.map(s => [s.name, s.count, s.link]), [['Hotend', 3, 'https://us.store.bambulab.com/products/bambu-hotend-x1c']]);
  assert.equal((await post(`/api/wants/${h.id}/arrived`, {})).status, 409);
  await post('/api/wants', { kind: 'part', name: 'Gloves' }); await post(`/api/wants/${wants().find(w => w.name === 'Gloves').id}/arrived`, { keep: false }); assert.equal(m.snapshot().stock.length, 1);
  assert.equal((await post('/api/prefs', { region: 'mars' })).status, 400); assert.equal((await post('/api/prefs', { region: 'eu', lowSpool: 300 })).status, 200);
  assert.deepEqual([m.snapshot().prefs.region, m.snapshot().prefs.lowSpool], ['eu', 300]);
});
