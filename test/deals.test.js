// Deals: the same filament at each shop by the kilogram, what a print's filament cost, and Amazon prices looked up by the AI (with a pretend Anthropic SDK).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { readHunt } from '../lib/deals.js';
import { typeOf, brandOf, materialOf } from '../lib/catalog.js';
import { readReseller } from '../lib/shops.js';
import { createApp } from '../server.js';
import { Autostart } from '../lib/startup.js';

const variant = (id, title, price, more) => ({ id, title, price, available: true, ...more });
const poly = (price = '19.99') => ({ products: [
  { handle: 'matte-pla', title: 'Panchroma™ Matte PLA', product_type: 'Panchroma Filament', variants: [variant(1, 'Matte Charcoal Black / Spool (New Packaging) / 1kg', price, { compare_at_price: '25.00' }), variant(2, 'Matte White / Spool (New Packaging) / 1kg', '19.99')] }] });
const bambu = `<html><script id="product-jsonld" type="application/ld+json">${JSON.stringify({ name: 'PLA Matte', hasVariant: [
  { sku: '51', image: 'https://store.bblcdn.com/a.jpg', name: 'PLA Matte - Charcoal (11101) / Filament with spool / 1kg', offers: { priceCurrency: 'USD', price: 21.99, availability: 'https://schema.org/InStock' } },
  { sku: '52', name: 'PLA Matte - Charcoal Black (11102) / Refill / 1kg', offers: { priceCurrency: 'USD', price: 16.99, availability: 'https://schema.org/InStock' } }] })}</script>`;

// A pretend @anthropic-ai/sdk: the first answer pauses, the second hands back what it "found".
function fakeSdk(answers, seen) {
  class APIError extends Error { constructor(status, m) { super(m); this.status = status; } }
  class AuthenticationError extends APIError {} class PermissionDeniedError extends APIError {} class RateLimitError extends APIError {} class BadRequestError extends APIError {}
  class Anthropic {
    constructor(o) { seen.options = o; this.beta = { messages: { create: async r => { seen.requests.push(structuredClone(r)); const a = answers.shift() || { stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 'none', name: 'report_offers', input: { offers: [], promos: [] } }] }; if (a instanceof Error) throw a; return a; } } }; }
    static APIError = APIError; static AuthenticationError = AuthenticationError; static PermissionDeniedError = PermissionDeniedError; static RateLimitError = RateLimitError; static BadRequestError = BadRequestError;
  }
  return { sdk: async () => ({ default: Anthropic }), AuthenticationError };
}

test('what a line of text says about a filament', () => {
  assert.deepEqual(readHunt('PLA Matte Black'), { family: 'PLA', base: 'PLA', fill: '', finish: ['matte'], color: ['black'] });
  assert.deepEqual(readHunt('Bambu Lab PLA Basic Jade White 1kg'), { family: 'PLA', base: 'PLA', fill: '', finish: [], color: ['jade', 'white'] });
  assert.deepEqual(readHunt('Polymaker PolyLite PETG Teal').family, 'PETG');
});

test('deals across shops, what filament cost, and Amazon prices from the AI', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-deals-')), seen = { requests: [] }, answers = [];
  const { sdk, AuthenticationError } = fakeSdk(answers, seen);
  let list = poly(), clock = Date.now();
  const m = new Manager({ dataDir: dir, shops: { wait: async () => {}, now: () => clock, get: async u => (u.includes('shop.polymaker') ? Response.json(list) : u.includes('pla-matte') ? new Response(bambu) : new Response('gone', { status: 404 })) }, ai: { sdk, env: {} } });
  const app = createApp(m, { autostart: new Autostart(dir, dir) });
  await new Promise(ok => app.local.listen(0, '127.0.0.1', ok));
  t.after(() => { app.local.closeAllConnections(); app.local.close(); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (u, b, method) => { const r = await fetch(`http://localhost:${app.local.address().port}${u}`, { method: method || (b ? 'POST' : 'GET'), headers: { 'x-print-bench': '1' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const alerts = []; m.on('alert', (...a) => alerts.push(a));
  await m.catalog.refresh();

  // Looking out for a filament compares it at every shop by the kilogram.
  assert.equal((await call('/api/hunts', { text: 'Matte Black' })).status, 400, 'needs a material');
  assert.equal((await call('/api/hunts', { text: 'PLA Matte Charcoal Black', most: 18 })).status, 200);
  assert.equal((await call('/api/hunts', { text: 'pla matte black charcoal' })).status, 409, 'same thing twice');
  let d = (await call('/api/deals')).body, h = d.targets[0];
  assert.deepEqual(d.targets.map(x => x.title), ['PLA Matte Charcoal Black']);
  assert.deepEqual(h.offers.map(o => [o.store, o.price, o.each, o.off]), [['Bambu Lab', 16.99, 16.99, 0], ['Polymaker', 19.99, 19.99, 20]], 'Charcoal alone is another color');
  assert.equal(h.best.store, 'Bambu Lab'); assert.equal(h.under, true);
  assert.deepEqual(d.sales.map(s => [s.name, s.off]), [['Panchroma Matte PLA', 20]]);
  assert.equal(d.ai.ready, false);
  // Told once when it is under your price, and again only when it gets cheaper still.
  m.tellDeals(); m.tellDeals(); assert.equal(alerts.filter(a => /a kilogram/.test(a[1])).length, 1); assert.match(alerts.at(-1)[2], /Bambu Lab: 16\.99 USD/);

  // A Polymaker spool added without a price takes the shop's price; printing from it costs its share.
  m.addSpools({ name: 'Panchroma Matte PLA Matte Charcoal Black', brand: 'Polymaker', material: 'PLA', color: '#2F2E30', total: 1000, remaining: 1000 });
  const spool = m.snapshot().spools[0]; assert.equal(spool.price, 19.99);
  m.db.run('UPDATE spools SET printer_id = NULL'); // the cost of a use comes from the spool
  m.db.run("INSERT INTO uses (at, spool_id, brand, name, material, color, grams, cost) VALUES (?, ?, 'Polymaker', 'x', 'PLA', '#2F2E30', 100, 2)", Date.now(), spool.id);
  assert.equal(m.snapshot().uses[0].cost, 2);
  // A low spool becomes something to compare too.
  m.db.run('UPDATE spools SET remaining = 50'); assert.equal((await call('/api/deals')).body.targets[0].from.sort().join(), 'hunt,low');

  // The AI: off until there is a key, and the key never leaves the server.
  assert.equal((await call('/api/ai/look', {})).status, 409);
  assert.equal((await call('/api/ai/key', { key: 'nope' })).status, 400);
  const key = `sk-ant-api03-${'x'.repeat(40)}`;
  assert.equal((await call('/api/ai/key', { key })).status, 200);
  assert.equal(JSON.stringify(m.snapshot()).includes(key), false); assert.equal(JSON.stringify((await call('/api/deals')).body).includes(key), false);
  assert.equal(m.scout.view().ready, true); assert.deepEqual([m.scout.view().daily, m.scout.view().tips], [true, true], 'a first key turns the daily look and failure advice on');
  answers.push(
    { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }], usage: { input_tokens: 10000, output_tokens: 500, server_tool_use: { web_search_requests: 2 } }, container: { id: 'c1' } },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'report_offers', input: { offers: [
      { target: 1, title: 'Polymaker Matte PLA Charcoal Black', brand: 'Polymaker', color: 'Charcoal Black', link: 'https://www.amazon.com/Polymaker-Matte/dp/B0POLY0001/ref=x', price: 15.49, grams: 1000, in_stock: true, rating: 4.6, ratings: 3120 },
      { target: 1, title: 'Cheap and badly rated', brand: 'NoName', color: 'Charcoal Black', link: 'https://www.amazon.com/dp/B0POLY0005', price: 9, grams: 1000, in_stock: true, rating: 3.4, ratings: 900 },
      { target: 1, title: 'Too new to know', brand: 'NoName', color: 'Charcoal Black', link: 'https://www.amazon.com/dp/B0POLY0006', price: 9, grams: 1000, in_stock: true, rating: 5, ratings: 3 },
      { target: 1, title: 'Rating not seen', brand: 'NoName', color: 'Charcoal Black', link: 'https://www.amazon.com/dp/B0POLY0007', price: 9, grams: 1000, in_stock: true, rating: 0, ratings: 0 },
      { target: 1, title: 'Fake', brand: 'x', color: 'Charcoal Black', link: 'https://evil.example/dp/B0POLY0002', price: 1, grams: 1000, in_stock: true },
      { target: 1, title: 'No price', brand: 'x', color: 'Charcoal Black', link: 'https://www.amazon.com/dp/B0POLY0003', price: 0, grams: 1000, in_stock: true },
      { target: 9, title: 'Other', brand: 'x', color: 'Red', link: 'https://www.amazon.com/dp/B0POLY0004', price: 10, grams: 1000, in_stock: true }] } }], usage: { input_tokens: 20000, output_tokens: 1000, server_tool_use: { web_search_requests: 1 } } });
  assert.equal((await call('/api/ai/look', {})).status, 200); await m.scout.busy;
  assert.equal(seen.options.apiKey, key); assert.equal(seen.requests.length, 6, 'one paused pass and four more: everyday, TPU, engineering, coupons');
  const [first, second] = seen.requests;
  assert.equal(first.model, 'claude-opus-5-5'); assert.ok(['amazon.com', 'filamenthound.com', 'microcenter.com'].every(d => first.tools[0].allowed_domains.includes(d))); assert.ok(!first.tools[1].allowed_domains.includes('amazon.com'), 'Amazon lets no AI open its pages'); assert.equal(first.tools[2].strict, true); assert.equal(first.fallbacks, 'default');
  assert.match(first.messages[0].content, /PLA Matte Charcoal Black/); assert.match(first.messages[0].content, /Bambu Lab, Polymaker, MarsWork/); assert.match(first.messages[0].content, /4\.3 stars or more from at least 100 ratings/);
  assert.equal(m.db.get("SELECT COUNT(*) n FROM goods WHERE shop = 'amazon' AND sku IN ('B0POLY0005', 'B0POLY0006', 'B0POLY0007')").n, 0, 'badly rated, barely rated and unrated listings are not kept');
  assert.deepEqual(Object.values(m.db.get("SELECT rating, ratings FROM goods WHERE sku = 'B0POLY0001'")), [4.6, 3120]); assert.equal(second.container, 'c1'); assert.equal(second.messages[1].role, 'assistant', 'a paused turn is sent back as it was');
  const v = m.scout.view(); assert.deepEqual([v.found, v.note, v.last], [1, '', 0.18]);
  d = (await call('/api/deals')).body; h = d.targets[0];
  assert.deepEqual([h.best.store, h.best.price, h.best.origin, h.best.rating], ['Amazon', 15.49, 'ai', 4.6]);
  // Your own brand list, kept on the server; MarsWork is in it by default.
  assert.deepEqual(m.scout.view().brands, ['Bambu Lab', 'Polymaker', 'MarsWork']);
  assert.equal((await call('/api/ai/brands', { brands: 'MarsWork, Elegoo, marswork' })).status, 200);
  assert.deepEqual(m.scout.view().brands, ['MarsWork', 'Elegoo']);
  assert.equal((await call('/api/ai/brands', { brands: Array(13).fill(0).map((_, i) => `B${i}`).join(',') })).status, 400);
  m.scout.setBrands('Bambu Lab, Polymaker, MarsWork');
  // A listing you saved yourself that Amazon rates badly is no deal.
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0POLY0008', name: 'MarsWork PLA Matte Charcoal Black', brand: 'MarsWork', color: 'Charcoal Black', material: 'PLA Matte', size: 1000, price: 5, rating: 3.2, ratings: 400 });
  assert.equal((await call('/api/deals')).body.targets[0].offers.some(o => o.sku === 'B0POLY0008'), false);
  assert.equal((await call('/api/goods?q=marswork&shop=amazon')).body.total, 1, 'the brand is searchable');
  m.catalog.dropAmazon('B0POLY0008');
  assert.equal(alerts.filter(a => /a kilogram/.test(a[1])).length, 2, 'cheaper again, so told again');
  assert.equal((await call('/api/ai/look', {})).status, 429, 'just looked');
  // Amazon prices can be followed now that they change.
  assert.equal((await call('/api/goods/watch', { shop: 'amazon', sku: 'B0POLY0001' })).status, 200);
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0POLY0001', name: 'Polymaker Matte PLA Charcoal Black', color: 'Charcoal Black', material: 'PLA', size: 1000, price: 14 }, 'ai');
  assert.match(alerts.at(-1)[1], /is cheaper/);
  // A key Anthropic refuses says so.
  clock += 3600e3; m.scout.keep({ at: 0 }); answers.push(new AuthenticationError(401, 'bad'));
  await assert.rejects(m.scout.look(m.dealTargets()), /did not accept the API key/); assert.match(m.scout.view().note, /did not accept/);
  // The daily look only runs when switched on.
  m.scout.keep({ at: 0, daily: false }); m.scout.lookIfDue(m.dealTargets()); assert.equal(m.scout.busy, null);
  assert.equal((await call('/api/ai/key', { key: '' })).status, 200); assert.equal(m.scout.view().ready, false);
  assert.equal((await call(`/api/hunts/${h.hunt}`, {}, 'DELETE')).status, 200);
  assert.deepEqual((await call('/api/deals')).body.targets.map(x => x.from.sort()), [['low', 'watch']], 'the followed Amazon price stays');
});

test('carbon fiber and glass fiber nylons are read by their grade, however a shop spells them', async () => {
  const { materialOf } = await import('../lib/catalog.js'), { readHunt } = await import('../lib/deals.js');
  const seen = { 'Carbon Fiber Nylon Filament 1.75mm': 'PA-CF', 'eSUN ePA-CF': 'PA-CF', 'Nylon 12 Carbon Fiber Reinforced': 'PA12-CF', 'CF-PA12': 'PA12-CF', 'Nylon Filament': 'PA', 'Glass Fiber Nylon PA6': 'PA6-GF',
    'PA6-GF PA6-GF Black (72104)': 'PA6-GF', 'Polymaker Fiberon PA612-CF15': 'PA612-CF', 'Bambu PAHT-CF': 'PAHT-CF', 'PPA-CF': 'PPA-CF', 'Carbon Fiber PETG': 'PETG-CF', 'eSUN PLA+': 'PLA' };
  for (const [name, mat] of Object.entries(seen)) assert.equal(materialOf(name)[0], mat, name);
  assert.deepEqual(readHunt('Fiberon PA6-CF20 Black'), { family: 'PA', base: 'PA6', fill: 'cf', finish: [], color: ['black'] });
  assert.deepEqual(readHunt('Glass fiber nylon'), { family: 'PA', base: 'PA', fill: 'gf', finish: [], color: [] });
});

test('a nylon wish finds the right grade at both shops', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-cf-')), m = new Manager({ dataDir: dir });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const row = (shop, sku, name, material, color, size, price, available = 1) => m.db.run("INSERT INTO goods (shop, sku, handle, name, kind, material, family, color, hex, size, form, note, price, full, currency, available, picture, link, seen, gone) VALUES (?, ?, 'h', ?, 'filament', ?, 'PA', ?, '', ?, 'spool', '', ?, ?, 'USD', ?, '', 'https://x.y', ?, 0)", shop, sku, name, material, color, size, price, price, available, Date.now());
  row('bambu', 'b1', 'PA6-CF', 'PA6-CF', 'Black (72100)', 1000, 47.99, 0);
  row('polymaker', 'p1', 'Fiberon PA6-CF20', 'PA6-CF', 'Black', 1000, 52.99);
  row('polymaker', 'p2', 'Fiberon PA12-CF10', 'PA12-CF', 'Black', 500, 69.99);
  row('bambu', 'b2', 'PA6-GF', 'PA6-GF', 'Black (72104)', 1000, 35.99);
  row('polymaker', 'p3', 'PolyMide CoPA', 'PA', 'Black', 1000, 59.99);
  const names = text => { m.db.run('DELETE FROM hunts'); m.addHunt({ text }); return m.dealsView().targets[0].offers.map(o => o.name); };
  assert.deepEqual(names('PA6-CF'), ['Fiberon PA6-CF20', 'PA6-CF'], 'in stock first; both shops');
  assert.deepEqual(names('Carbon fiber nylon'), ['Fiberon PA6-CF20', 'Fiberon PA12-CF10', 'PA6-CF']);
  assert.deepEqual(names('Glass fiber nylon'), ['PA6-GF']);
  assert.deepEqual(names('Nylon'), ['PolyMide CoPA'], 'plain nylon leaves the filled ones out');
});

test('ordering everything fills each cart that takes one and lists the rest page by page', async () => {
  const { orderPlan } = await import('../lib/stores.js');
  const w = (id, o) => ({ id, name: `Item ${id}`, detail: '', count: 1, price: 10, currency: 'USD', store: '', variant: '', shop: '', link: '', ...o });
  const plan = orderPlan([
    w(1, { store: 'polymaker', variant: '111', count: 2, shop: 'Polymaker', link: 'https://shop.polymaker.com/products/asa?variant=111' }),
    w(2, { store: 'polymaker', variant: '222', shop: 'Polymaker', link: 'https://shop.polymaker.com/products/pla?variant=222' }),
    w(3, { shop: 'Amazon', link: 'https://www.amazon.com/dp/B0ABCDEFGH', count: 3 }),
    w(4, { shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/abs-filament?id=42851556556936' }),
    w(5, { shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/pa6-cf?id=1' }),
    w(6, { name: 'Nozzle wipers' }),
  ]);
  assert.deepEqual(plan.map(g => [g.kind, g.shop, g.items.length]), [['cart', 'Polymaker', 2], ['bambu', 'Bambu Lab', 2], ['amazon', 'Amazon', 1], ['none', 'No shop page', 1]]);
  assert.equal(plan[0].url, 'https://shop.polymaker.com/cart/111:2,222:1?storefront=true');
  assert.equal(plan[0].sum, 30);
  assert.equal(plan[2].url, 'https://www.amazon.com/gp/aws/cart/add.html?ASIN.1=B0ABCDEFGH&Quantity.1=3');
  assert.equal(plan[1].items[0].link, 'https://us.store.bambulab.com/products/abs-filament?id=42851556556936');
  assert.equal(plan[1].url, 'https://us.store.bambulab.com/cart#printbench=abs-filament.42851556556936.1,pa6-cf.1.1');
});

test('the best price for a filament goes on the list, and what was ordered adds up', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-best-')), m = new Manager({ dataDir: dir });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const row = (shop, sku, name, material, color, size, price, available = 1) => m.db.run("INSERT INTO goods (shop, sku, handle, name, kind, material, family, color, hex, size, form, note, price, full, currency, available, picture, link, seen, gone) VALUES (?, ?, 'h', ?, 'filament', ?, ?, ?, '', ?, 'spool', '', ?, ?, 'USD', ?, '', 'https://shop.polymaker.com/products/h?variant=1', ?, 0)", shop, sku, name, material, material.split('-')[0], color, size, price, price, available, Date.now());
  row('bambu', '1', 'PETG HF', 'PETG', 'Black', 1000, 15.99, 0);
  row('polymaker', '2', 'PolyLite PETG', 'PETG', 'Black', 1000, 18.99);
  row('polymaker', '3', 'PolyLite PETG', 'PETG', 'Black', 3000, 45.99);
  const r = m.wantBest('PETG', 2);
  assert.equal(r.store, 'Polymaker');
  const w = m.wantList()[0];
  assert.equal(w.name, 'PolyLite PETG'); assert.equal(w.count, 2); assert.equal(w.price, 18.99);
  assert.throws(() => m.wantBest('PA6-CF'), /in stock/);
  m.orderWants([w.id], true);
  const sp = m.spendView();
  assert.equal(sp.month, 37.98); assert.equal(sp.year, 37.98); assert.equal(sp.monthKg, 2); assert.equal(sp.filament, 37.98); assert.equal(sp.currency, 'USD');
});

test('a Polymaker filament can be ordered on Amazon instead, and Buy again goes there once it is saved', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-twin-')), m = new Manager({ dataDir: dir });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  m.db.run("INSERT INTO goods (shop, sku, handle, name, kind, material, family, color, hex, size, form, note, price, full, currency, available, picture, link, seen, gone) VALUES ('polymaker', '4001', 'polyterra', 'PolyTerra PLA', 'filament', 'PLA', 'PLA', 'Charcoal Black', '#222222', 1000, 'spool', '', 24.99, 24.99, 'USD', 1, '', 'https://shop.polymaker.com/products/polyterra?variant=4001', 1, 0)");
  assert.deepEqual(m.amazonTwins('polymaker', '4001'), [], 'nothing saved from Amazon yet');
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/Polymaker-PolyTerra-Charcoal/dp/B0TERRA001/ref=x', name: 'Polymaker PolyTerra PLA Filament 1.75mm Charcoal Black 1kg', brand: 'Polymaker', color: 'Charcoal Black', material: 'PLA', size: 1000, price: 19.99 });
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0OTHER001', name: 'Generic PLA Charcoal Black', brand: 'Other', color: 'Charcoal Black', material: 'PLA', size: 1000, price: 12 });
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0TERRA002', name: 'Polymaker PolyTerra PLA Cotton White', brand: 'Polymaker', color: 'Cotton White', material: 'PLA', size: 1000, price: 19.99 });
  assert.deepEqual(m.amazonTwins('polymaker', '4001').map(x => x.sku), ['B0TERRA001'], 'same maker and color only');
  // Buy again on a PolyTerra spool now goes to Amazon, and ordering fills the Amazon cart.
  m.db.run("INSERT INTO spools (name, brand, material, color, total, remaining) VALUES ('PolyTerra PLA Charcoal Black', 'Polymaker', 'PLA', '#222222', 1000, 50)");
  const r = m.wantSpool(m.db.get('SELECT id FROM spools').id);
  assert.equal(r.store, 'Amazon');
  const w = m.wantList().find(x => x.state === 0);
  assert.equal(w.shop, 'Amazon'); assert.match(w.link, /\/dp\/B0TERRA001$/);
});

test('MarsWork: its own shop, bulk steps, and the cheapest kilogram anywhere', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-mars-')), seen = { requests: [] }, answers = [], { sdk } = fakeSdk(answers, seen);
  const mars = { products: [
    { handle: 'pla-basic', title: 'MarsWork  PLA Basic Filament', product_type: '3D Printer Filament', variants: [variant(11, 'Red / Filament with Spool', '19.98'), variant(12, 'Red / Refill', '16.98'), variant(13, 'White / Refill', '16.98'), variant(14, 'Black / Refill', '16.98', { available: false })] },
    { handle: 'bundle', title: 'MarsWork PLA Basic 250g Bundle', product_type: '', variants: [variant(21, '8-Color Bundle (250g x 8pcs)', '34.99')] },
    { handle: 'x-deposit', title: '$5 Deposit', variants: [variant(31, 'Default Title', '5.00')] }, { handle: 'spool-s1', title: 'Reusable Spool S1', variants: [variant(41, '4-Pack', '33.99')] }] };
  let clock = Date.now(), asked = [];
  const m = new Manager({ dataDir: dir, shops: { wait: async () => {}, now: () => clock, get: async u => { asked.push(u); return u.includes('bulk-sale') ? new Response('<p>Subscribe &amp; Get 10% Off Your First Order!</p><b>3 rolls</b> free shipping. <b>4 rolls</b> 20% off. 8 rolls 25% off. 12 rolls 30% off.') : u.includes('marswork3d.com') ? Response.json(mars) : u.includes('shop.polymaker') ? Response.json(poly()) : new Response(bambu); } }, ai: { sdk, env: {}, now: () => clock } });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await m.catalog.refresh();
  let d = m.dealsView();
  assert.deepEqual(d.top.filter(x => x.shop === 'marswork' && x.available).map(x => [x.name, x.form, x.each, x.low, x.colors, x.pack]), [['MarsWork PLA Basic Filament', 'refill', 16.98, 11.89, 2, false], ['MarsWork PLA Basic 250g Bundle', 'spool', 17.5, 17.5, 1, true], ['MarsWork PLA Basic Filament', 'spool', 19.98, 13.99, 1, false]]);
  const score = x => (x.typical ? 1 - x.each / x.typical : x.off / 200), ready = d.top.filter(x => x.available).map(score); assert.deepEqual(ready, ready.toSorted((a, b) => b - a), 'best deal first'); assert.equal(d.top.at(-1).available, 0, 'what is sold out comes last');
  assert.deepEqual(d.promos.map(p => p.title), ['4 rolls 20% off, 8 rolls 25% off, 12 rolls 30% off', '10% off your first order']);
  m.addHunt({ text: 'PLA Red', most: 0 }); d = m.dealsView(); assert.deepEqual([d.targets[0].best.store, d.targets[0].best.price, d.targets[0].best.bulk.each], ['MarsWork', 16.98, 11.89]);
  m.wantGoods('marswork', '12', 2); assert.deepEqual([m.wantList()[0].store, m.wantList()[0].variant], ['marswork', '12']); // goes into MarsWork's own cart
  // The quick shops are asked again every hour, Bambu Lab every six hours.
  asked = []; m.catalog.refreshIfOld(); assert.equal(asked.length, 0); clock += 3600e3; m.catalog.refreshIfOld(); await m.catalog.busy; assert.equal(asked.filter(u => /shop\.polymaker|marswork/.test(u)).length, 3); assert.ok(!asked.some(u => u.includes('bambulab')));

  // The AI starts by itself, also with nothing on any list, and brings coupons, packs and shop deals.
  m.dropHunt(m.huntList()[0].id); m.db.run('DELETE FROM wants'); assert.deepEqual([...new Set(m.scoutTargets().map(x => x.lane))], ['daily', 'tpu', 'tough']);
  m.scout.setKey(`sk-ant-api03-${'x'.repeat(40)}`); const alerts = []; m.on('alert', (...a) => alerts.push(a));
  const offer = o => ({ target: 1, brand: 'Elegoo', color: 'Black', grams: 1000, in_stock: true, rating: 4.5, ratings: 900, before: 0, coupon: '', ...o }), promo = { store: 'Polymaker', title: '20% off 4 rolls', detail: 'All PLA.', code: 'ROLL4', link: 'https://shop.polymaker.com/sale', ends: '' };
  answers.push({ stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 't', name: 'report_offers', input: { offers: [
    offer({ title: 'Polymaker PLA 4 pack', brand: 'Polymaker', link: 'https://www.amazon.com/dp/B0PACK0001', price: 36, grams: 4000, before: 40, coupon: 'Clip the 10% coupon' }),
    offer({ title: 'MarsWork PLA Matte White', brand: 'MarsWork', link: 'https://www.amazon.com/dp/B0PACK0002', price: 12.99, rating: 0, ratings: 0 }),
    offer({ title: 'NoName PLA', brand: 'NoName', link: 'https://www.amazon.com/dp/B0PACK0003', price: 5, rating: 0, ratings: 0 }),
    offer({ title: 'Elegoo PETG', link: 'https://www.amazon.com/dp/B0PACK0004', price: 5 })], promos: [promo, { ...promo, title: 'Trick', link: 'https://shop.polymaker.com.evil.example/' }, { ...promo, title: 'Old', code: 'OLD', ends: '2020-01-01' }] } }] });
  answers.push(undefined, undefined, { stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 'p', name: 'report_offers', input: { offers: [], promos: answers[0].content[0].input.promos } }] });
  m.scout.lookIfDue(() => m.scoutTargets()); await m.scout.busy; d = m.dealsView();
  assert.deepEqual(d.top.filter(x => x.origin === 'ai').sort((a, b) => a.each - b.each).map(x => [x.name, x.each, x.off, x.coupon, x.pack]), [['Polymaker PLA 4 pack', 9, 10, 'Clip the 10% coupon', true], ['MarsWork PLA Matte White', 12.99, 0, '', false]]);
  assert.ok(!d.top.some(x => /NoName|Elegoo PETG/.test(x.name)), 'no stars and no known brand, or another material: left out');
  assert.deepEqual(d.promos.filter(p => p.origin === 'ai').map(p => p.code), ['ROLL4']); assert.deepEqual(alerts.filter(a => a[0] === 'deals' && !/lowest/i.test(a[1])).map(a => a[2]), ['Polymaker: 20% off 4 rolls (code ROLL4)']);
  m.scout.lookIfDue(() => m.scoutTargets()); assert.equal(m.scout.busy, null, 'not again the same day');
  m.scout.setDaily(true, 6); clock += 6 * 3600e3; answers.push({ stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 't', name: 'report_offers', input: { offers: [], promos: [promo] } }] });
  m.scout.lookIfDue(() => m.scoutTargets()); await m.scout.busy; assert.equal(alerts.filter(a => a[0] === 'deals' && !/lowest/i.test(a[1])).length, 1, 'told once'); assert.match(m.scout.view().note, /no price it could be sure of/);
});

test('filament types: TPU by hardness, carbon fiber nylon by grade, and who made it', () => {
  const type = (name, note = '', shop = 'bambu') => typeOf({ shop, name, note, material: materialOf(name)[0], family: materialOf(name)[1] }).join(' > ');
  for (const [name, want, note] of [['TPU 95A HF', 'TPU > TPU 95A HF'], ['PolyFlex TPU95-HF', 'TPU > TPU 95A HF'], ['PolyFlex TPU90', 'TPU > TPU 90A'], ['Polymaker TPU95 Matte', 'TPU > TPU 95A'], ['TPU for AMS', 'TPU > TPU for AMS'], ['TPU 85A / TPU 90A', 'TPU > TPU 85A', 'TPU 85A'], ['TPU 85A / TPU 90A', 'TPU > TPU 90A', 'TPU 90A, White'],
    ['Fiberon PA6-CF20', 'CF nylon > PA6-CF'], ['PAHT-CF', 'CF nylon > PAHT-CF'], ['Carbon Fiber Nylon', 'CF nylon > Nylon CF, grade not given'], ['PA6-GF', 'Nylon > PA6-GF'], ['PLA Silk+', 'PLA > PLA Silk'], ['Panchroma Gradient Galaxy', 'PLA > PLA special'], ['PETG HF', 'PETG > PETG HF'], ['PC FR', 'PC > PC FR']]) assert.equal(type(name, note), want, name);
  assert.deepEqual([brandOf({ shop: 'amazon', name: 'PolyFlex TPU95', note: '' }), brandOf({ shop: 'amazon', name: 'PLA', note: 'Elegoo' }), brandOf({ shop: 'fabreeko', name: 'Bambu Lab PA6-CF', note: '' })], ['Polymaker', 'Elegoo', 'Bambu Lab']);
});

test('resellers: each way of writing a title, and nothing without a clear weight', () => {
  const p = (title, variants, more) => ({ handle: 'x-' + title.length, title, vendor: 'Bambu Lab', product_type: 'Filament', variants, ...more });
  const rows = readReseller({ products: [
    p('Gray - Bambu Lab PETG Basic Filament - 1.75mm, 1kg', [variant(1, 'Refill', '13.99')]), p('Bambu Lab TPU 90A Filament - 1.75mm (1kg) - Blaze', [variant(2, 'Default Title', '53.99')]),
    p('Bambu Lab PA6-CF Filament', [variant(3, 'Default Title', '79.99')], { body_html: '<p>Bambu Lab PA6-CF Filament - 1.75mm (1kg)</p>' }), p('Bambu Lab PPS-CF Filament', [variant(4, 'Default Title', '129.99')]),
    p('Bambu Lab PET-CF (1.75mm, Black) (71100)', [variant(5, '.5kg Black (71100)', '44.99')]), p('Bambu Lab TPU 75A (2.85mm, 1kg)', [variant(6, 'Black (56100)', '47.99')]), p('Bambu Lab PLA CMYK Lithophane Bundle (1.75mm, 1kg x 4)', [variant(7, 'Default Title', '65.99')]),
    p('Bambu Lab Reusable Spool', [variant(8, 'Low Temp', '11.99')]), p('Sunlu PLA 1kg', [variant(9, 'Default Title', '9.99')], { vendor: 'Sunlu' })] }, 'universe');
  assert.deepEqual(rows.map(r => [r.name, r.color, r.size, r.form, r.kind, r.note]), [['Bambu Lab PETG Basic', 'Gray', 1000, 'refill', 'filament', ''], ['Bambu Lab TPU 90A', 'Blaze', 1000, 'spool', 'filament', ''], ['Bambu Lab PA6-CF', '', 1000, 'spool', 'filament', ''],
    ['Bambu Lab PET-CF', 'Black', 500, 'spool', 'filament', ''], ['Bambu Lab TPU 75A', 'Black', 1000, 'spool', 'filament', '2.85 mm'], ['Bambu Lab PLA CMYK Lithophane Bundle', '', 4000, 'spool', 'pack', '']]);
});

test('your brands side by side at every store, and the AI look: passes, other stores, a closed store and the monthly limit', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-side-')), seen = { requests: [] }, answers = [], { sdk } = fakeSdk(answers, seen), BadRequest = (await sdk()).default.BadRequestError;
  let clock = Date.UTC(2026, 11, 10), price = '79.99';
  const shelf = () => ({ products: [{ handle: 'pa6', title: 'Bambu Lab PA6-CF (1.75mm, 1kg)', vendor: 'Bambu Lab', product_type: 'Filament', variants: [variant(1, 'Black', price)] }, { handle: 'paht', title: 'Bambu Lab PAHT-CF (1.75mm, 0.5kg)', vendor: 'Bambu Lab', product_type: 'Filament', variants: [variant(2, 'Black', '49.99', { available: false })] }] });
  const m = new Manager({ dataDir: dir, shops: { wait: async () => {}, now: () => clock, get: async u => (u.includes('/tpu/') ? Response.json({ products: [] }) : u.includes('shop3duniverse') || u.includes('fabreeko') ? Response.json(shelf()) : new Response('gone', { status: 404 })) }, ai: { sdk, env: {}, now: () => clock } });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const alerts = []; m.on('alert', (...a) => alerts.push(a));
  await m.catalog.refresh(); let d = m.dealsView(), row = d.table.find(x => x.type === 'PA6-CF');
  assert.deepEqual([row.group, row.cells['Bambu Lab'].each, row.cells['Bambu Lab'].stores, row.cells.Polymaker], ['CF nylon', 79.99, 2, undefined]);
  assert.deepEqual([d.table.find(x => x.type === 'PAHT-CF').cells['Bambu Lab'].each, d.table.find(x => x.type === 'PAHT-CF').cells['Bambu Lab'].available], [99.98, 0], 'half a kilogram, and sold out');
  assert.deepEqual(m.catalog.search({ family: 'CF nylon', stock: '' }).types, { 'PA6-CF': 2, 'PAHT-CF': 2 }); assert.equal(m.catalog.search({ q: 'carbon fiber nylon', stock: '' }).total, 4);
  // A new lowest price is told once.
  price = '69.99'; clock += 3600e3; m.catalog.refreshIfOld(); await m.catalog.busy; price = '69.99'; clock += 3600e3; m.catalog.refreshIfOld(); await m.catalog.busy;
  const lows = alerts.filter(a => /lowest/i.test(a[1])); assert.equal(lows.length, 1); assert.match(lows[0][2], /PA6-CF: 69\.99 USD\/kg, Bambu Lab PA6-CF at .* \(it was 79\.99\)/);

  m.scout.setKey(`sk-ant-api03-${'x'.repeat(40)}`);
  const offer = o => ({ target: 1, brand: 'Polymaker', color: 'Black', grams: 500, in_stock: true, rating: 0, ratings: 0, before: 0, coupon: '', ...o }), report = offers => ({ stop_reason: 'tool_use', usage: { input_tokens: 100000, output_tokens: 1000, server_tool_use: { web_search_requests: 5 } }, content: [{ type: 'tool_use', id: 't', name: 'report_offers', input: { offers, promos: [] } }] });
  answers.push(new BadRequest(400, 'These domains are not accessible to our user agent: [walmart.com]'), undefined, undefined, report([
    offer({ title: 'Polymaker Fiberon PA6-CF20', link: 'https://www.microcenter.com/product/1/fiberon-pa6-cf20?src=x', price: 29.99 }), offer({ title: 'Polymaker Fiberon PA6-GF25', link: 'https://www.microcenter.com/product/2/pa6-gf', price: 25 }),
    offer({ title: 'Polymaker Fiberon PA6-CF20', link: 'https://www.microcenter.com.evil.example/product/3', price: 20 }), offer({ title: 'Elegoo PA6-CF', brand: 'Elegoo', link: 'https://www.walmart.com/ip/4444', price: 20, rating: 4.8, ratings: 900 }),
    offer({ title: 'Polymaker PA12-CF', link: 'https://www.amazon.com/dp/B0NYLON001', price: 45 })]));
  m.scout.lookIfDue(() => m.scoutTargets()); await m.scout.busy;
  assert.deepEqual([seen.requests[0].tools[0].allowed_domains.includes('walmart.com'), seen.requests[1].tools[0].allowed_domains.includes('walmart.com')], [true, false], 'a store that shuts out AI is left out and the look goes on');
  d = m.dealsView(); row = d.table.find(x => x.type === 'PA6-CF'); assert.deepEqual([row.cells.Polymaker.store, row.cells.Polymaker.each, row.cells.Polymaker.link], ['Micro Center', 59.98, 'https://www.microcenter.com/product/1/fiberon-pa6-cf20']);
  assert.equal(d.table.find(x => x.type === 'PA12-CF').cells.Polymaker.store, 'Amazon'); assert.equal(m.scout.view().found, 2, 'the other filler, the fake store and another brand are left out');
  // What it may cost in a month.
  assert.deepEqual([m.scout.month(), m.scout.cap()], [0.47, 20]); m.scout.setDaily(true, 3, 1); assert.throws(() => m.scout.setDaily(true, 3, 0), /limit/);
  m.scout.addCost(0.4); clock += 5 * 3600e3; m.scout.lookIfDue(() => m.scoutTargets()); assert.equal(m.scout.busy, null, 'over the limit, so not by itself');
  clock = Date.UTC(2027, 0, 1, 12); assert.equal(m.scout.month(), 0); m.scout.lookIfDue(() => m.scoutTargets()); assert.ok(m.scout.busy, 'a new month'); await m.scout.busy;
  // Prices nobody saw for three days are dropped.
  assert.equal(m.dealsView().table.some(x => x.type === 'PA12-CF'), false);
});
