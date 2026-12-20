// Looks in the makers' own shops, so parts and filament can be found without leaving Print Bench.
// Only the search words are sent. Buying happens on the shop's own page: no card, address or account ever comes here.
import { UserError } from './errors.js';

/** Shops that answer other programs. Where there is no shop for a region, the first one is used. */
export const STORES = {
  snapmaker: { name: 'Snapmaker', sites: { us: 'us.snapmaker.com', eu: 'eu.snapmaker.com' }, money: { us: 'USD', eu: 'EUR' } },
  polymaker: { name: 'Polymaker', sites: { us: 'shop.polymaker.com' }, money: { us: 'USD' } },
  marswork: { name: 'MarsWork', sites: { us: 'www.marswork3d.com' }, money: { us: 'USD' } },
};
const KEEP_MS = 30 * 60000, MOST = 300, HANDLE = /^[a-z0-9][a-z0-9_-]{0,150}$/i, PICTURE = /^https:\/\/cdn\.shopify\.com\/[^\s"'<>]+$/;
const line = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const price = v => { const n = Number(v); return n >= 0 && n < 1e6 ? n : 0; };
export const picture = v => { const u = String(v || '').replace(/^\/\//, 'https://').split(/[?#]/)[0]; return PICTURE.test(u) || /^https:\/\/store\.bblcdn\.(com|eu)\/[^\s"'<>]+$/.test(u) ? u : ''; };

export class Stores {
  constructor({ get = fetch, now = Date.now } = {}) { Object.assign(this, { get, now, kept: new Map(), pause: new Map() }); }

  at(id, region) {
    const s = Object.hasOwn(STORES, id ?? '') && STORES[id];
    if (!s) throw new UserError('Choose a shop from the list.');
    const r = s.sites[region] ? region : 'us';
    return { id, name: s.name, site: `https://${s.sites[r]}`, currency: s.money[r] };
  }

  async ask(store, where) {
    const url = store.site + where, kind = `${store.site}${where.split('/')[1]}`, old = this.kept.get(url);
    if (old && this.now() - old.at < KEEP_MS) return old.body;
    // A shop that asked for a pause gets one, instead of more questions.
    if (this.pause.get(kind) > this.now()) throw new UserError(`${store.name}'s shop asks for a short pause. Try again in a minute.`, { status: 503 });
    let r, body;
    try { r = await this.get(url, { headers: { 'User-Agent': 'PrintBench', Accept: 'application/json' }, signal: AbortSignal.timeout(12000) }); } catch { throw new UserError(`${store.name}'s shop can't be reached right now.`, { status: 502 }); }
    if (r.status === 429) { this.pause.set(kind, this.now() + 60000); throw new UserError(`${store.name}'s shop asks for a short pause. Try again in a minute.`, { status: 503 }); }
    if (r.status === 404) throw new UserError(`${store.name} no longer has that.`, { status: 404 });
    try { if (!r.ok) throw new Error(); body = await r.json(); } catch { throw new UserError(`${store.name}'s shop gave no usable answer. Open its site instead.`, { status: 502 }); }
    this.kept.set(url, { at: this.now(), body });
    if (this.kept.size > MOST) this.kept.delete(this.kept.keys().next().value);
    return body;
  }

  async look(id, q, region) {
    const s = this.at(id, region), p = new URLSearchParams({ q, 'resources[type]': 'product', 'resources[limit]': '10', 'resources[options][fields]': 'title,product_type,variants.title,tag' });
    const list = (await this.ask(s, `/search/suggest.json?${p}`))?.resources?.results?.products;
    return (Array.isArray(list) ? list : []).filter(x => HANDLE.test(x?.handle)).map(x => ({
      store: id, shop: s.name, handle: x.handle, name: line(x.title), kind: line(x.type, 60), price: price(x.price_min ?? x.price), upTo: price(x.price_max), currency: s.currency, available: x.available !== false,
      picture: picture(x.image || x.featured_image?.url), link: `${s.site}/products/${x.handle}`,
      fits: (Array.isArray(x.variants) ? x.variants : []).slice(0, 20).map(v => this.variant(v, v.price)).filter(Boolean),
    }));
  }
  variant(v, cost) { return /^\d{1,20}$/.test(String(v?.id)) ? { id: String(v.id), name: line(v.title) === 'Default Title' ? '' : line(v.title), price: price(cost), available: v.available !== false, picture: picture(v.featured_image?.src || v.image) } : null; }

  /** One shop, or all of them next to each other. A shop that doesn't answer is named instead of hiding the others. */
  async search({ q, store = '', region = 'us' } = {}) {
    q = line(q, 80);
    if (!q) throw new UserError('Say what you are looking for.');
    if (store) return { items: await this.look(store, q, region), quiet: [] };
    const ids = Object.keys(STORES), all = await Promise.allSettled(ids.map(id => this.look(id, q, region))), lists = all.map(r => r.value || []), items = [];
    for (let i = 0; i < 10; i++) for (const l of lists) if (l[i]) items.push(l[i]);
    return { items, quiet: ids.filter((_, i) => all[i].status === 'rejected').map(id => STORES[id].name) };
  }

  /** Every color and size of one product. */
  async item({ store, handle, region = 'us' } = {}) {
    const s = this.at(store, region);
    if (!HANDLE.test(handle || '')) throw new UserError('That is not a product.');
    const p = await this.ask(s, `/products/${handle}.js`);
    return { store, shop: s.name, handle, name: line(p?.title), kind: line(p?.type, 60), currency: s.currency, picture: picture(p?.featured_image), link: `${s.site}/products/${handle}`,
      options: (Array.isArray(p?.options) ? p.options : []).map(o => line(o?.name, 30)).slice(0, 3),
      variants: (Array.isArray(p?.variants) ? p.variants : []).slice(0, 250).map(v => this.variant(v, v.price / 100)).filter(Boolean) };
  }

  /** A link that fills the shop's own cart. Nothing is bought until you check out there. */
  cart(rows) {
    const host = w => { try { const u = new URL(w.link).host; return Object.values(STORES[w.store]?.sites || {}).includes(u) ? u : ''; } catch { return ''; } };
    const lines = rows.filter(w => w.store && w.variant), sites = new Set(lines.map(host)), [site] = sites;
    if (sites.size !== 1 || !site) throw new UserError('Choose things from one shop.');
    return `https://${site}/cart/${lines.map(w => `${w.variant}:${w.count}`).join(',')}?storefront=true`;
  }
}

const AMAZON_HOST = /^(?:www\.|smile\.)?amazon\.(?:com|de|co\.uk|ca|com\.au|fr|it|es|nl|se|pl|com\.be|ie|com\.mx|co\.jp)$/;
const ASIN = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?:[/?]|$)/;
const SHORT = /^(?:amzn\.to|a\.co|amzn\.com|amzn\.eu)$/;
/** Amazon's site for each region in Settings. */
export const AMAZON_SITES = { us: 'www.amazon.com', eu: 'www.amazon.de', uk: 'www.amazon.co.uk', ca: 'www.amazon.ca', au: 'www.amazon.com.au' };
/** One product straight into the Amazon cart (Amazon asks you to confirm), from its product link. Empty when it isn't one. */
export function amazonCart(link, count = 1) {
  let u; try { u = new URL(link); } catch { return ''; }
  const asin = AMAZON_HOST.test(u.host) && ASIN.exec(u.pathname + '/')?.[1];
  return asin ? `https://${u.host.replace(/^amazon/, 'www.amazon').replace(/^smile\./, 'www.')}/gp/aws/cart/add.html?ASIN.1=${asin}&Quantity.1=${Math.max(1, Math.min(99, count | 0))}` : '';
}
const BAMBU_HOST = /^[a-z]{2,6}\.store\.bambulab\.com$/;
/** One thing in Bambu Lab's store as the bookmark in public/bambucart.js reads it: page.number.count. The number is empty when the link names no kind. Empty when it isn't a product there. */
export function bambuItem(link, count = 1) {
  let u; try { u = new URL(link); } catch { return ''; }
  const page = BAMBU_HOST.test(u.host) && /^\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?products\/([\w-]{1,120})\/?$/i.exec(u.pathname)?.[1], id = u.searchParams.get('id') || '';
  return page ? `${page}.${/^\d{1,30}$/.test(id) ? id : ''}.${Math.max(1, Math.min(99, count | 0))}` : '';
}
/** Hosts a shop also answers on, and the one its cart links use. */
const SAME = { 'us.polymaker.com': 'shop.polymaker.com', 'polymaker.com': 'shop.polymaker.com', 'www.polymaker.com': 'shop.polymaker.com', 'snapmaker.com': 'us.snapmaker.com', 'www.snapmaker.com': 'us.snapmaker.com', 'marswork3d.com': 'www.marswork3d.com' };

/**
 * A pasted shop link, made ready for ordering: an Amazon page becomes its short /dp/ link, and a
 * Polymaker or Snapmaker page that names a colour or size (?variant=) gets its shop and variant,
 * so it goes into a filled cart. Anything else stays as it is.
 */
export function readShopLink(link) {
  let u; try { u = new URL(link); } catch { return { link }; }
  if (AMAZON_HOST.test(u.host)) { const asin = ASIN.exec(u.pathname + '/')?.[1]; return asin ? { link: `https://${u.host.replace(/^(amazon)/, 'www.$1').replace(/^smile\./, 'www.')}/dp/${asin}`, asin, shop: 'Amazon' } : { link, shop: 'Amazon' }; }
  const host = SAME[u.host] || u.host, store = Object.keys(STORES).find(id => Object.values(STORES[id].sites).includes(host)), variant = u.searchParams.get('variant');
  if (store && /^\/products\/[\w-]+$/.test(u.pathname) && /^\d{1,20}$/.test(variant || '')) return { link: `https://${host}${u.pathname}?variant=${variant}`, store, variant };
  if (/(^|\.)bambulab\.com$/.test(u.host)) return { link, shop: 'Bambu Lab' };
  if (store) return { link, shop: STORES[store].name };
  return { link };
}

/** Follows an Amazon share link (amzn.to, a.co) to the product page it stands for, going only to Amazon. */
export async function openShortLink(link, get = fetch) {
  let u; try { u = new URL(link); } catch { return link; }
  if (!SHORT.test(u.host)) return link;
  for (let i = 0; i < 4; i++) {
    let r; try { r = await get(u.href, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 PrintBench' }, signal: AbortSignal.timeout(8000) }); } catch { return link; }
    const to = r.headers.get('location');
    if (!to) return u.href;
    u = new URL(to, u);
    if (u.protocol !== 'https:' || !(SHORT.test(u.host) || AMAZON_HOST.test(u.host))) return link;
    if (AMAZON_HOST.test(u.host)) return u.href;
  }
  return link;
}
const KINDS = ['cart', 'bambu', 'amazon', 'pages', 'none'];
/**
 * How to order everything on the list, shop by shop, without buying anything here:
 * a filled cart where the shop takes one (Polymaker, Snapmaker, Amazon), Bambu Lab's cart page with the list in its address for the
 * bookmark that adds it (public/bambucart.js), otherwise each item's own page in turn.
 */
export function orderPlan(rows) {
  const groups = new Map(), put = (key, make, w) => { const g = groups.get(key) || groups.set(key, make()).get(key); g.items.push({ id: w.id, name: w.name, detail: w.detail, count: w.count, link: w.link, price: w.price, currency: w.currency }); };
  for (const w of rows) {
    let u = null;
    try { u = w.link ? new URL(w.link) : null; } catch { /* no page */ }
    const shopHost = u && w.store && w.variant && Object.values(STORES[w.store]?.sites || {}).includes(u.host) ? u.host : '';
    const asin = u && AMAZON_HOST.test(u.host) && ASIN.exec(u.pathname + '/')?.[1];
    if (shopHost) put(`cart:${shopHost}`, () => ({ kind: 'cart', shop: STORES[w.store].name, host: shopHost, items: [] }), { ...w, asin: '' });
    else if (asin) put(`amazon:${u.host}`, () => ({ kind: 'amazon', shop: 'Amazon', host: u.host.replace(/^amazon/, 'www.amazon'), items: [] }), { ...w, link: `https://${u.host}/dp/${asin}`, asin });
    else if (u && bambuItem(w.link)) put(`bambu:${u.host}`, () => ({ kind: 'bambu', shop: 'Bambu Lab', host: u.host, items: [] }), w);
    else if (u) put(`pages:${w.shop || u.host}`, () => ({ kind: 'pages', shop: w.shop || u.host.replace(/^www\./, ''), items: [] }), w);
    else put('none', () => ({ kind: 'none', shop: 'No shop page', items: [] }), w);
  }
  const byId = new Map(rows.map(w => [w.id, w]));
  return [...groups.values()].map(g => {
    if (g.kind === 'cart') g.url = `https://${g.host}/cart/${g.items.map(i => `${byId.get(i.id).variant}:${i.count}`).join(',')}?storefront=true`;
    if (g.kind === 'bambu') g.url = `https://${g.host}/cart#printbench=${g.items.map(i => bambuItem(i.link, i.count)).join(',')}`;
    if (g.kind === 'amazon') {
      const q = new URLSearchParams();
      g.items.slice(0, 50).forEach((i, n) => { q.set(`ASIN.${n + 1}`, /\/dp\/([A-Z0-9]{10})/.exec(i.link)[1]); q.set(`Quantity.${n + 1}`, String(i.count)); });
      g.url = `https://${g.host}/gp/aws/cart/add.html?${q}`;
    }
    const sum = g.items.every(i => i.price > 0) ? Math.round(g.items.reduce((a, i) => a + i.price * i.count, 0) * 100) / 100 : 0;
    return { ...g, sum, currency: g.items[0]?.currency || '' };
  }).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

