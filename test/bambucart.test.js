import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmark } from '../public/bambucart.js';
import { bambuItem } from '../lib/stores.js';

/** A pretend store page: just enough of one for the bookmark's own text to run on. */
function store({ host = 'us.store.bambulab.com', hash = '', answer = () => ({ status: 0 }), cart = true, pages = {} }) {
  const el = () => ({ style: {}, kids: [], textContent: '', setAttribute() {}, append(...k) { this.kids.push(...k); }, replaceChildren() { this.kids = []; }, remove() {} });
  const body = el(), sent = [], alerts = [], add = async function (items, gifts, type, how) { '/mall-order/v1/cart/add"'; sent.push(items); return answer(items, sent.length); };
  const need = () => ({ a: () => 1, Qp: add }); need.m = { 7: () => 'other', 81: add };
  const window = { webpackChunk_N_E: { push: ([, , run]) => { if (cart) run(need); else throw Error('changed'); } } }, location = { hostname: host, hash, pathname: '/cart', assign() {} };
  const document = { body, createElement: el, getElementById: () => body.kids[0] }, history = { state: null, replaceState() { location.hash = ''; } };
  const fetch = async url => ({ text: async () => { const p = pages[url]; if (!p) throw Error('404'); return `<script type="application/ld+json" id="product-jsonld">${JSON.stringify(p)}</script>`; } });
  const code = decodeURIComponent(bookmark().slice('javascript:'.length)).replace(/^void/, 'return ');
  const press = () => new Function('window', 'document', 'location', 'history', 'fetch', 'alert', 'setTimeout', code)(window, document, location, history, fetch, x => alerts.push(x), f => setImmediate(f));
  return { press, sent, alerts, said: () => (body.kids[0]?.kids || []).map(k => k.textContent) };
}
const kind = (sku, name, stock = 'InStock') => ({ sku, name, offers: { availability: `https://schema.org/${stock}` } });
const pages = { '/products/pla-basic-filament': { name: 'PLA Basic', productGroupID: '69', hasVariant: [kind('11', 'PLA Basic - White'), kind('12', 'PLA Basic - Indigo', 'OutOfStock'), kind('13', 'PLA Basic - Red')] }, '/products/fan': { name: 'Fan', productGroupID: '70', hasVariant: [kind('21', 'Fan')] } };

test('a link in Bambu Lab\'s store becomes one thing for the cart', () => {
  assert.equal(bambuItem('https://us.store.bambulab.com/products/pla-basic-filament?id=40475106640008', 3), 'pla-basic-filament.40475106640008.3');
  assert.equal(bambuItem('https://eu.store.bambulab.com/de/products/fan'), 'fan..1');
  assert.equal(bambuItem('https://us.store.bambulab.com/products/fan?id=x,evil.1.9', 500), 'fan..99');
  for (const no of ['https://us.store.bambulab.com/search?q=fan', 'https://wiki.bambulab.com/products/fan', 'https://us.store.bambulab.com.evil.com/products/fan', '', 'x']) assert.equal(bambuItem(no), '');
});
test('the bookmark adds the whole list in one go, and names what is sold out or needs a choice', async () => {
  const s = store({ pages, hash: '#printbench=pla-basic-filament.11.2,pla-basic-filament.12.1,fan..4,pla-basic-filament..1,pla-basic-filament.99.1,gone.5.1,pla-basic-filament.11.1' });
  await s.press();
  assert.deepEqual(s.sent, [[{ quantity: 3, productSkuId: '11', productId: '69', subItems: [] }, { quantity: 4, productSkuId: '21', productId: '70', subItems: [] }]]);
  const said = s.said().join('\n');
  assert.match(said, /7 in your cart/); assert.match(said, /Indigo: out of stock/); assert.match(said, /PLA Basic: choose which one/); assert.match(said, /not sold here now/); assert.match(said, /gone: its page could not be read/);
  await s.press(); assert.equal(s.sent.length, 1, 'a second press adds nothing twice'); assert.match(s.said()[0], /no list/);
});
test('one thing the store refuses does not stop the rest, and a dead store is never tried twice', async () => {
  const hash = '#printbench=pla-basic-filament.11.1,pla-basic-filament.13.1';
  const s = store({ pages, hash, answer: items => ({ status: items.some(i => i.productSkuId === '13') ? 2 : 0 }) });
  await s.press(); assert.equal(s.sent.length, 3); assert.match(s.said().join('\n'), /1 in your cart[\s\S]*White[\s\S]*Red: the store did not take it/);
  const d = store({ pages, hash, answer: () => { throw Error('timeout'); } });
  await d.press(); assert.equal(d.sent.length, 1); assert.match(d.said().join('\n'), /Look in the cart/);
});
test('on another site, or when the store has changed, it says so and adds nothing', async () => {
  const s = store({ host: 'example.com', hash: '#printbench=fan..1' }); await s.press(); assert.match(s.alerts[0], /Bambu Lab's store/); assert.equal(s.sent.length, 0);
  const c = store({ pages, hash: '#printbench=fan..1', cart: false }); await c.press(); assert.match(c.said().join('\n'), /can't reach the cart/); assert.equal(c.sent.length, 0);
});

// ---- the Firefox add-on
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fill } from '../public/bambucart.js';
/** The files in a zip, by name. */
function unzip(b) {
  const out = {}, end = b.lastIndexOf('PK\x05\x06', undefined, 'latin1'); let at = b.readUInt32LE(end + 16);
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    const how = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), n = b.readUInt16LE(at + 28), from = b.readUInt32LE(at + 42), data = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28), raw = b.subarray(data, data + size);
    out[b.toString('utf8', at + 46, at + 46 + n)] = how ? zlib.inflateRawSync(raw) : raw; at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
const src = f => fs.readFileSync(new URL(`../apps/firefox/${f}`, import.meta.url), 'utf8');
test('the packed add-on is the current one, and only reaches Bambu Lab\'s store', () => {
  const x = unzip(fs.readFileSync(new URL('../apps/ready/Print-Bench-cart.xpi', import.meta.url))), m = JSON.parse(x['manifest.json']), hint = 'run npm run apps -- firefox, with a higher number in apps/firefox/manifest.json once Mozilla has signed this one';
  assert.equal(String(x['fill.js']), `(${fill})();\n`, hint);
  for (const f of ['background.js', 'ask.js']) assert.equal(String(x[f]), src(f), hint);
  assert.equal(m.version, JSON.parse(src('manifest.json')).version); assert.equal(m.version, JSON.parse(fs.readFileSync(new URL('../apps/ready/versions.json', import.meta.url))).firefox);
  assert.deepEqual([m.host_permissions, m.permissions, m.content_scripts[0].matches], [['https://*.store.bambulab.com/*'], ['scripting', 'storage'], ['https://*.store.bambulab.com/*']]);
});
test('the add-on asks about a list it doesn\'t know, and fills by itself after a yes', async () => {
  const kept = {}, sent = [];
  const open = async hash => {
    const all = [], el = tag => { const e = { tag, style: {}, kids: [], on: {}, setAttribute() {}, append(...k) { this.kids.push(...k); }, remove() {}, addEventListener(k, f) { this.on[k] = f; }, attachShadow: () => el('root') }; all.push(e); return e; };
    const browser = { storage: { local: { get: async () => ({ ...kept }), set: async v => { Object.assign(kept, v); } } }, runtime: { sendMessage: async x => { sent.push(x); } } }, location = { hash, pathname: '/cart', search: '' };
    await new Function('location', 'document', 'browser', 'history', 'addEventListener', `return ${src('ask.js').replace(/^\/\/.*$/gm, '').trim()}`)(location, { readyState: 'complete', createElement: el, body: el('body') }, browser, { state: null, replaceState() { location.hash = ''; } }, () => {});
    const press = (label, isTrusted = true) => all.find(e => e.textContent === label).on.click({ isTrusted });
    return { press, location, title: all.find(e => e.tag === 'b')?.textContent };
  };
  const mark = `from~${'a1'.repeat(16)}`, list = '#printbench=pla.11.2,fan..1';
  for (const none of ['', '#reviews', '#printbench=', '#printbench=from~x']) assert.equal((await open(none)).title, undefined);
  let p = await open(`${list},${mark}`); assert.equal(p.title, 'Print Bench: add 3 things to your cart?'); assert.deepEqual(sent, []);
  p.press('Add them', false); assert.deepEqual(sent, [], 'a page pressing the button itself does not count');
  p.press('No'); assert.equal(p.location.hash, ''); assert.deepEqual(sent, []); assert.deepEqual(kept, {});
  p = await open(`${list},${mark}`); await p.press('Add them'); assert.deepEqual(sent, ['fill']);
  p = await open(`${list},${mark}`); assert.equal(p.title, undefined, 'known now'); assert.equal(sent.length, 2);
  assert.ok((await open(`${list},from~${'b2'.repeat(16)}`)).title, 'another sender is asked about'); assert.ok((await open(list)).title, 'a list without a sender too'); assert.equal(sent.length, 2);
});
test('the mark of the sender does not get in the way of the list', async () => {
  const s = store({ pages, hash: `#printbench=fan..2,from~${'a1'.repeat(16)}` }); await s.press(); assert.equal(s.sent[0].length, 1); assert.equal(s.sent[0][0].quantity, 2);
});
