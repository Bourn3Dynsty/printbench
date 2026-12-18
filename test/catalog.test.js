// The filament catalog: reading the shops' lists, keeping them with their prices, and finding the same filament again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { materialOf, readVariant, readPolymaker, readBambu, readAmazon, colorFinder } from '../lib/catalog.js';
import { createApp } from '../server.js';
import { Autostart } from '../lib/startup.js';

const variant = (id, title, price, more) => ({ id, title, price, available: true, ...more });
const poly = (price = '19.99') => ({ products: [
  { handle: 'matte-pla', title: 'Panchroma™ Matte PLA', product_type: 'Panchroma Filament', images: [{ src: 'https://cdn.shopify.com/m.png?v=2' }], variants: [variant(1, 'Matte Charcoal Black / Spool (New Packaging) / 1kg', price, { compare_at_price: '25.00' }), variant(2, 'Matte Charcoal Black / Refill / 1kg', '17.99'), variant(3, 'Matte Teal / Spool (New Packaging) / 1kg', '19.99', { available: false }), variant(4, 'Matte Teal / 2.85mm / 1kg', '19.99')] },
  { handle: 'polydryer', title: 'PolyDryer', product_type: 'Hardware', variants: [variant(5, 'Default Title', '69.99')] },
  { handle: 'gift', title: 'Gift card', product_type: 'Virtual', variants: [variant(6, '$10', '10')] },
  { handle: '../evil', title: 'no', variants: [variant(7, 'x', '1')] }] });
const bambu = `<html><script id="product-jsonld" type="application/ld+json">${JSON.stringify({ name: 'PLA Basic', hasVariant: [
  { sku: '41', image: 'https://store.bblcdn.com/a.jpg', name: 'PLA Basic - Jade White (10100) / Filament with spool / 1kg', offers: { priceCurrency: 'USD', price: 17.99, availability: 'https://schema.org/InStock' } },
  { sku: '42', image: 'https://evil.example/a.jpg', name: 'PLA Basic - Jade White (10100) / Refill / 1kg', offers: { priceCurrency: 'USD', price: '14.99', availability: 'https://schema.org/OutOfStock' } }] })}</script>`;

test('materials and variants from a shop\'s words', () => {
  assert.deepEqual(['Panchroma™ Matte PLA', 'Fiberon PA6-CF20', 'PolyLite PETG-rCF08', 'PLA Silk+', 'Support for PLA', 'TPU 95A HF', 'PolyMax PC-FR', 'Mystery'].map(materialOf).map(x => x.join()), ['PLA,PLA', 'PA6-CF,PA', 'PETG-CF,PETG', 'PLA,PLA', 'Support,Support', 'TPU,TPU', 'PC,PC', ',Other']);
  assert.deepEqual(readVariant('Teal / Refill / 0.75 kg'), { color: 'Teal', size: 750, form: 'refill', wide: false, grade: '', note: '' });
  assert.equal(readVariant('1.75mm / 1kg / Red').color, 'Red'); assert.equal(readVariant('2.85mm / 1kg / Red').wide, true);
});

test('reading the lists of Polymaker and Bambu Lab', () => {
  const p = readPolymaker(poly()); assert.deepEqual(p.map(x => [x.sku, x.kind, x.form, x.size, x.available]), [['1', 'filament', 'spool', 1000, 1], ['2', 'filament', 'refill', 1000, 1], ['3', 'filament', 'spool', 1000, 0], ['5', 'gear', '', 0, 1]]);
  assert.deepEqual([p[0].name, p[0].color, p[0].full, p[1].picture, p[0].link], ['Panchroma Matte PLA', 'Matte Charcoal Black', 25, 'https://cdn.shopify.com/m.png', 'https://shop.polymaker.com/products/matte-pla?variant=1']);
  const b = readBambu(bambu, 'pla-basic-filament', 'us'); assert.deepEqual(b.map(x => [x.color, x.form, x.price, x.available, x.picture]), [['Jade White (10100)', 'spool', 17.99, 1, 'https://store.bblcdn.com/a.jpg'], ['Jade White (10100)', 'refill', 14.99, 0, '']]);
  for (const odd of [null, {}, { products: [null] }]) assert.deepEqual(readPolymaker(odd), []);
  assert.deepEqual(readBambu('<html>', 'x', 'us'), []); assert.deepEqual(readBambu('<script id="product-jsonld">{bad</script>', 'x', 'us'), []);
  const find = colorFinder({ 'Bambu Lab': { PLA: [['PLA Basic Jade White', 'FFFFFF'], ['PLA Matte Jade White', 'EEEEEE']] } });
  assert.deepEqual([find('Bambu Lab', 'PLA', 'PLA Basic', 'Jade White (10100)'), find('Polymaker', 'PLA', 'x', 'Navy Blue'), find('Polymaker', 'PLA', 'x', 'Rainbow')], ['#FFFFFF', '#1F5FBF', '']);
});

test('links from Amazon', () => {
  assert.deepEqual(readAmazon('Look: https://www.amazon.com/Matte-PLA-Black/dp/B09ABCDEF1/ref=sr_1?tag=x'), { sku: 'B09ABCDEF1', link: 'https://www.amazon.com/dp/B09ABCDEF1', name: 'Matte PLA Black' });
  assert.equal(readAmazon('https://a.co/d/abc123').link, 'https://a.co/d/abc123'); assert.equal(readAmazon('https://m.amazon.de/gp/product/B09ABCDEF1').link, 'https://www.amazon.de/dp/B09ABCDEF1');
  for (const bad of ['', 'hello', 'https://amazon.com.evil.example/dp/B09ABCDEF1', 'https://www.amazon.com/s?k=pla', 'javascript:alert(1)']) assert.throws(() => readAmazon(bad));
});

test('the catalog in the database: reading, price changes, watching, and buying the same again', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-goods-')); let list = poly(), others = 100, down = false, clock = Date.now();
  const m = new Manager({ dataDir: dir, shops: { wait: async () => {}, now: () => clock, get: async u => (down ? new Response('no', { status: 503 }) : u.includes('shop.polymaker') ? Response.json(list) : u.includes('pla-basic-filament') ? new Response(bambu) : new Response(bambu.replace('PLA Basic', 'Other').replaceAll('InStock', 'OutOfStock').replace('"41"', `"${others += 2}"`).replace('"42"', `"${others + 1}"`))) } }), app = createApp(m, { autostart: new Autostart(dir, dir) });
  await new Promise(ok => app.local.listen(0, '127.0.0.1', ok));
  t.after(() => { app.local.closeAllConnections(); app.local.close(); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (u, b) => { const r = await fetch(`http://localhost:${app.local.address().port}${u}`, { method: b ? 'POST' : 'GET', headers: { 'x-print-bench': '1' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const alerts = []; m.on('alert', (...a) => alerts.push(a));
  await m.catalog.refresh(); const c = m.catalog;
  let r = (await call('/api/goods?q=matte%20black')).body; assert.deepEqual(r.items.map(x => [x.name, x.price, x.count]), [['Panchroma Matte PLA', 17.99, 1]]);
  assert.equal((await call('/api/goods?q=teal&stock=1')).body.total, 0); assert.equal((await call('/api/goods?q=teal')).body.total, 1);
  assert.equal((await call('/api/goods?kind=gear')).body.items[0].name, 'PolyDryer'); assert.equal((await call('/api/goods?shop=bambu')).body.items[0].price, 17.99, 'the refill is sold out');
  assert.equal((await call('/api/goods/item?shop=polymaker&handle=nothing')).status, 404);
  // A lower price is kept, and told to those who asked.
  assert.equal((await call('/api/goods/watch', { shop: 'polymaker', sku: '1' })).status, 200);
  list = poly('15.00'); clock += 864e5; assert.equal(c.stale(), true); await c.refresh();
  const v = (await call('/api/goods/item?shop=polymaker&handle=matte-pla')).body.variants.find(x => x.sku === '1');
  assert.deepEqual([v.price, v.before, v.low, v.watched], [15, 19.99, 15, true]); assert.equal(alerts.filter(a => /cheaper/.test(a[1])).length, 1); assert.match(alerts.find(a => /cheaper/.test(a[1]))[2], /15\.00 USD at Polymaker, it was 19\.99/);  // title, then text
  assert.equal((await call('/api/goods/refresh', {})).status, 429, 'just read');
  // When a shop is silent the old list stays.
  down = true; clock += 864e5; await c.refresh(); assert.match(c.view().note, /Polymaker, MarsWork and Bambu Lab/); assert.equal(c.search({ q: 'matte black' }).total, 1);
  down = false; list = { products: poly().products.slice(1) }; await c.refresh(); assert.equal(c.search({ q: 'matte black' }).total, 0, 'no longer sold'); list = poly(); await c.refresh();
  // Buying again finds the exact color, and it arrives under the same name.
  m.saveSpool({ name: 'Bambu Lab PLA Basic Jade White', brand: 'Bambu Lab', material: 'PLA', color: '#FFFFFF', total: 1000, remaining: 90 }); m.saveSpool({ name: 'Mystery', brand: 'Polymaker', material: 'PLA', color: '#123456', total: 1000, remaining: 90 });
  const [low, odd] = m.snapshot().spools.sort((a, b) => a.id - b.id);
  assert.deepEqual((await call(`/api/spools/${low.id}/again`, {})).body, { exact: true, name: 'PLA Basic Jade White (10100)', store: 'Bambu Lab' }); assert.equal((await call(`/api/spools/${odd.id}/again`, {})).body.exact, false);
  const w = m.snapshot().wants.find(x => x.shop === 'Bambu Lab'); assert.deepEqual([w.price, w.link, w.spool.label], [17.99, 'https://us.store.bambulab.com/products/pla-basic-filament?id=41', low.name]);
  await call('/api/wants/ordered', { ids: [w.id] }); await call(`/api/wants/${w.id}/arrived`, {}); assert.equal(m.snapshot().spools.filter(s => s.name === low.name).length, 2);
  // The price and link always come from the list, never from the page.
  await call('/api/goods/want', { shop: 'polymaker', sku: '1', count: 2, price: 0.01, link: 'https://evil.example' });
  const p = m.snapshot().wants.find(x => x.variant === '1'); assert.deepEqual([p.price, p.count, p.spool.color], [19.99, 2, '#2F2E30']); assert.deepEqual((await call('/api/wants/cart', { ids: [p.id] })).body, { url: 'https://shop.polymaker.com/cart/1:2?storefront=true' });
  // Amazon
  assert.equal((await call('/api/goods/amazon', { link: 'https://evil.example/dp/B09ABCDEF1', name: 'x' })).status, 400);
  assert.equal((await call('/api/goods/amazon', { link: 'https://www.amazon.com/Matte-PLA/dp/B09ABCDEF1', price: 21.5, brand: 'Polymaker', color: 'Black', hex: '#111111', size: 1000 })).status, 200);
  // Ordering a spool on Amazon in one step: the saved product into the cart, otherwise a search there.
  m.saveSpool({ name: 'Polymaker Matte PLA Black', brand: 'Polymaker', material: 'PLA', color: '#111111', total: 1000, remaining: 50 });
  const black = m.snapshot().spools.find(s => s.color === '#111111');
  assert.deepEqual((await call(`/api/spools/${black.id}/amazon`, {})).body.url, 'https://www.amazon.com/gp/aws/cart/add.html?ASIN.1=B09ABCDEF1&Quantity.1=1');
  const look = (await call(`/api/spools/${odd.id}/amazon`, {})).body; assert.equal(look.exact, false); assert.equal(look.url, 'https://www.amazon.com/s?k=Polymaker%20Mystery%20PLA%201.75mm%20filament&s=review-rank');
  assert.equal((await call('/api/spools/9999/amazon', {})).status, 404);
  await c.refresh(); r = c.search({ shop: 'amazon' }); assert.deepEqual(r.items.map(x => [x.name, x.price]), [['Matte PLA', 21.5]], 'reading the shops leaves it alone');
  assert.equal((await call('/api/goods/want', { shop: 'amazon', sku: 'B09ABCDEF1' })).status, 200); await call('/api/goods/amazon/drop', { sku: 'B09ABCDEF1' }); assert.equal(c.search({ shop: 'amazon' }).total, 0);
  // Moving a spool
  assert.equal((await call(`/api/spools/${low.id}/place`, { place: 'Dry box' })).status, 200); assert.equal(m.snapshot().spools.find(s => s.id === low.id).place, 'Dry box');
  assert.equal((await call(`/api/spools/${low.id}/place`, { printerId: 99, slot: 0 })).status, 404);
});
