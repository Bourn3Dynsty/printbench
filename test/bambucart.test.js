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
