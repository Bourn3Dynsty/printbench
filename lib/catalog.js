// The filament catalog: Polymaker's, MarsWork's and Bambu Lab's full lines, read from their own shops and kept in the database,
// with every price change. Amazon has no list other programs may read, so what you buy there is kept from links you paste.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { UserError } from './errors.js';
import { picture } from './stores.js';
import { BAMBU } from '../public/parts.js';
import { RESELLERS, readReseller, bigStore, typeOf, brandOf } from './shops.js';
export { RESELLERS, BIG, bigStore, typeOf, brandOf, makerOf } from './shops.js';

const DAY = 864e5, BBL = /^https:\/\/store\.bblcdn\.(com|eu)\/[^\s"'<>]+$/, HANDLE = /^[a-z0-9][a-z0-9_-]{0,150}$/i;
export const line = (v, max = 120) => String(v ?? '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
export const money = v => { const n = Number(v); return n > 0 && n < 1e5 ? Math.round(n * 100) / 100 : 0; };
export const AMAZON = { us: 'www.amazon.com', eu: 'www.amazon.de', uk: 'www.amazon.co.uk', ca: 'www.amazon.ca', au: 'www.amazon.com.au' };
const AMAZON_SITE = /^(?:www\.|m\.|smile\.)?amazon\.(?:com|de|co\.uk|ca|com\.au|fr|it|es|nl|se|pl|com\.be|ie|com\.mx|co\.jp)$/, AMAZON_SHORT = /^(?:a\.co|amzn\.(?:to|eu|asia))$/;

/** What a filament is made of, and the larger family it is found under. */
export function materialOf(name) {
  // Shop and Amazon titles often spell it out: "Carbon Fiber Nylon", "Nylon PA12 Carbon Fiber", "CF-PA12", "ePA-CF".
  let t = line(name).toUpperCase().replace(/\bCARBON[\s-]*FIB(?:ER|RE)S?(?:[\s-]*(?:REINFORCED|FILLED))?\b/g, 'CF').replace(/\bGLASS[\s-]*FIB(?:ER|RE)S?(?:[\s-]*(?:REINFORCED|FILLED))?\b/g, 'GF')
    .replace(/\bNYLON[\s-]?(612|12|6)\b/g, 'NYLON PA$1').replace(/\bE(PA\d*|PLA|PETG|ABS|ASA|TPU|PC)\b/g, '$1').replace(/(?<![\w-])(CF|GF)[\s-]+(PA\d*|PLA|PETG|PET|ABS|ASA|PC|PPS|PPA|TPU)\b(?![\s-]?R?(?:CF|GF))/g, '$2-$1');
  if (/\bNYLON\b/.test(t)) {
    if (!/\b(PA\d*|PAHT|PPA|COPA)\b/.test(t)) t = t.replace(/\bNYLON\b/, 'PA');
    const fill = /\b(CF|GF)\b/.exec(t);
    if (fill && !new RegExp(`\\bPA\\d*[\\s-]?R?${fill[1]}`).test(t)) t = t.replace(/\b(PA\d*|PAHT|PPA)\b(?![\s-]?R?(?:CF|GF))/, `$1-${fill[1]}`);
  }
  if (/SUPPORT/.test(t)) return ['Support', 'Support'];
  if (/POLYSMOOTH|POLYCAST/.test(t)) return ['PVB', 'Other'];
  if (/COPE\b/.test(t)) return ['CoPE', 'Other'];
  if (/COPA\b/.test(t)) return ['PA', 'PA'];
  if (/COSPLA/.test(t)) return ['PLA', 'PLA'];
  const m = /\b(PC-ABS|PC-PBT|PLA|PETG|ABS|ASA|TPU|PCTG|PPS|PPA|PA612|PAHT|PA12|PA6|PA|PET|PC|PVA|PVB|HIPS)(?:[\s-]?R?(CF|GF)\d*)?(?=\d*[A-Z]?\b|\+)/.exec(t);
  if (!m) return /PANCHROMA|POLYTERRA|POLYWOOD|POLYSONIC/.test(t) ? ['PLA', 'PLA'] : ['', 'Other']; // PLA lines that don't say so
  const base = m[1], family = base.startsWith('PC-') ? 'PC' : /^(PA|PPA)/.test(base) ? 'PA' : base;
  return [m[2] ? `${base}-${m[2]}` : base, ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PA', 'PC', 'PET', 'PPS'].includes(family) ? family : 'Other'];
}
/** "Matte Charcoal Black / Spool (New Packaging) / 1kg" in its pieces. */
export function readVariant(text) {
  const out = { color: '', size: 0, form: '', wide: false, grade: '', note: '' }, notes = [];
  for (const part of line(text, 200).split(' / ').map(x => x.trim()).filter(x => x && x !== 'Default Title')) {
    const size = /^(\d+(?:\.\d+)?)\s*(kg|g)$/i.exec(part);
    if (size) out.size = Math.round(size[1] * (size[2].toLowerCase() === 'kg' ? 1000 : 1));
    else if (/^TPU[\s-]*\d\dA?$/i.test(part)) out.grade = part.toUpperCase(); // one product, two hardnesses
    else if (/^\d\.\d+\s*mm$/i.test(part)) out.wide = !part.startsWith('1.75');
    else if (/^(spool|refill|filament with spool|filament with a spool|new |old |filament$)/i.test(part)) { if (/refill/i.test(part)) out.form = 'refill'; else if (/spool/i.test(part)) out.form = 'spool'; const n = /(old|new) (packaging|formula)/i.exec(part); if (n) notes.push(n[0].toLowerCase()); }
    else if (out.color) notes.push(part);
    else out.color = part;
  }
  out.note = notes.join(', ');
  return out;
}

export const tokens = s => line(s).toLowerCase().replace(/\([^)]*\d{4,}[^)]*\)/g, ' ').replace(/\bgrey\b/g, 'gray').split(/[^a-z0-9]+/).filter(Boolean);
const PLAIN = { black: '1C1C1E', charcoal: '3A3B3D', white: 'F7F7F7', gray: '8E9089', silver: 'A6A9AA', red: 'C12E1F', crimson: 'A0122B', burgundy: '6B1F2B', orange: 'FF6A13', yellow: 'F4D92A', gold: 'D4AF37', green: '2E9B4B', olive: '6B6B3A', teal: '00A0A0', cyan: '00AEEF', turquoise: '30C5C0', blue: '1F5FBF', navy: '1F2F57', purple: '6B4BA3', violet: '7A4FC0', lavender: 'B79CD9', pink: 'F27FA5', magenta: 'D6197F', rose: 'E48FA0', brown: '7A4A2E', beige: 'E5D5BC', tan: 'C9A77C', ivory: 'F5EFDC', cream: 'F5ECCF', peach: 'F7C3A2', bronze: '8C6239', copper: 'B26A3C', wood: 'B88A5A', natural: 'E8E2D0', clear: 'EAF1F4', transparent: 'EAF1F4' };
/** Finds the color in the built-in list of real filaments, or takes it from the words. */
export function colorFinder(list) {
  const brands = new Map();
  return (brand, family, product, color) => {
    if (!color) return '';
    if (!brands.has(brand)) brands.set(brand, Object.entries(list[brand] || {}).flatMap(([m, rows]) => rows.map(r => ({ m, hex: r[1].slice(0, 6), words: tokens(r[0]) }))));
    const want = tokens(color), side = new Set(tokens(product)); let best = null, least = Infinity;
    for (const r of brands.get(brand)) {
      if (!r.m.startsWith(family) || !want.every(w => r.words.includes(w))) continue;
      const extra = r.words.reduce((n, w) => n + (want.includes(w) ? 0 : side.has(w) ? 0.1 : 1), 0);
      if (extra < least) { least = extra; best = r; }
    }
    if (best && least <= 2) return `#${best.hex.toUpperCase()}`;
    const word = [...want].reverse().find(w => PLAIN[w]); // the last word is the color, the ones before it say which
    return word ? `#${PLAIN[word]}` : '';
  };
}

/** Polymaker sends its whole shop as one list. */
export function readPolymaker(body) {
  const out = [];
  for (const p of Array.isArray(body?.products) ? body.products : []) {
    if (!HANDLE.test(p?.handle || '') || /virtual/i.test(p.product_type)) continue;
    const name = line(p.title).replace(/^Polymaker (?=Poly)/, ''), gear = /hardware/i.test(p.product_type) || /polydryer/i.test(name), pack = !gear && /bundle/i.test(p.product_type), [material, family] = gear ? ['', ''] : materialOf(name);
    for (const v of Array.isArray(p.variants) ? p.variants : []) {
      const r = readVariant(v.title);
      if (r.wide || !/^\d{1,20}$/.test(String(v.id)) || !money(v.price)) continue;
      out.push({ shop: 'polymaker', sku: String(v.id), handle: p.handle, name, kind: gear ? 'gear' : pack ? 'pack' : 'filament', material, family, color: r.color, size: r.size, form: r.form || (gear ? '' : 'spool'), note: r.note, price: money(v.price), full: money(v.compare_at_price), currency: 'USD', available: v.available ? 1 : 0,
        picture: picture(v.featured_image?.src || p.images?.[0]?.src), link: `https://shop.polymaker.com/products/${p.handle}?variant=${v.id}` });
    }
  }
  return out;
}
/** MarsWork's own shop. Every roll is 1 kg; bundles say how many small ones are in them. */
export function readMarswork(body) {
  const out = [];
  for (const p of Array.isArray(body?.products) ? body.products : []) {
    if (!HANDLE.test(p?.handle || '') || /deposit/i.test(p.handle)) continue;
    const name = line(p.title), [material, family] = materialOf(name), plastic = !!material, pack = plastic && /bundle|pack/i.test(name);
    for (const v of Array.isArray(p.variants) ? p.variants : []) {
      const r = readVariant(v.title), many = /(\d+)\s*g\s*x\s*(\d+)/i.exec(v.title || '');
      if (!/^\d{1,20}$/.test(String(v.id)) || !money(v.price)) continue;
      out.push({ shop: 'marswork', sku: String(v.id), handle: p.handle, name, kind: !plastic ? 'gear' : pack ? 'pack' : 'filament', material, family: plastic ? family : '', color: r.color, size: !plastic ? 0 : many ? many[1] * many[2] : pack ? 0 : r.size || 1000, form: plastic ? r.form || 'spool' : '', note: r.note, price: money(v.price), full: money(v.compare_at_price), currency: 'USD', available: v.available ? 1 : 0,
        picture: picture(v.featured_image?.src || p.images?.[0]?.src), link: `https://www.marswork3d.com/products/${p.handle}?variant=${v.id}` });
    }
  }
  return out;
}
/** "4 rolls 20% off. 8 rolls 25% off." as [[4, 20], [8, 25]], and from how many rolls shipping is free. */
export function readBulk(html) {
  const text = String(html).replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), tiers = new Map();
  for (const m of text.matchAll(/\b(\d{1,2}) rolls? (\d{1,2})% off/gi)) if (+m[1] > 1 && +m[2] > 0 && +m[2] < 70) tiers.set(+m[1], +m[2]);
  return { tiers: [...tiers].sort((a, b) => a[0] - b[0]), ship: Number(/\b(\d{1,2}) rolls? free shipping/i.exec(text)?.[1]) || 0, first: Number(/Subscribe (?:&|&amp;|and) Get (\d{1,2})% Off/i.exec(text)?.[1]) || 0 };
}
/** Shops that hand over their whole list at once, so they can be read often. */
const QUICK = [['polymaker', 'https://shop.polymaker.com', readPolymaker], ['marswork', 'https://www.marswork3d.com', readMarswork]];
const BULK = 'https://www.marswork3d.com/pages/filament-bulk-sale';
/** Bambu Lab's pages carry a list for other programs: every color, size and price of that filament. */
export function readBambu(html, handle, region) {
  const found = /<script[^>]*id="product-jsonld"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  let j; try { j = JSON.parse(found[1]); } catch { return []; }
  const name = line(j.name), [material, family] = materialOf(name), out = [];
  for (const v of Array.isArray(j.hasVariant) ? j.hasVariant : [j]) {
    const o = v.offers || {}, r = readVariant(line(v.name, 200).startsWith(`${name} - `) ? line(v.name, 200).slice(name.length + 3) : v.name);
    if (r.wide || !/^\d{1,30}$/.test(String(v.sku)) || !money(o.price)) continue;
    out.push({ shop: 'bambu', sku: String(v.sku), handle, name, kind: 'filament', material, family, color: r.color, size: r.size || 1000, form: r.form || 'spool', note: [r.grade, r.note].filter(Boolean).join(', '), price: money(o.price), full: 0, currency: /^[A-Z]{3}$/.test(o.priceCurrency) ? o.priceCurrency : '', available: /InStock/.test(o.availability) ? 1 : 0,
      picture: BBL.test(v.image) ? String(v.image) : '', link: `https://${region}.store.bambulab.com/products/${handle}?id=${v.sku}` });
  }
  return out;
}
/** Amazon's address holds the product's number and usually its name. */
export function readAmazon(text) {
  let u; try { u = new URL(/https?:\/\/\S+/i.exec(String(text))?.[0]); } catch { throw new UserError('Paste the link of the product on Amazon.'); }
  if (AMAZON_SHORT.test(u.host) && /^\/[\w/-]{2,40}$/.test(u.pathname)) return { sku: `${u.host}${u.pathname}`.replace(/\/+$/, ''), link: `https://${u.host}${u.pathname}`, name: '' };
  const id = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?]|$)/i.exec(u.pathname)?.[1]?.toUpperCase();
  if (!AMAZON_SITE.test(u.host) || !id) throw new UserError('That is not the link of one product on Amazon. Open the product there and copy its address.');
  let name = ''; try { name = line(decodeURIComponent(/^\/([^/]+)\/dp\//.exec(u.pathname)?.[1] || '').replace(/-/g, ' ')); } catch { /* an odd address still has its number */ }
  return { sku: id, link: `https://${u.host.replace(/^(m|smile)\./, 'www.')}/dp/${id}`, name };
}

export const SHOPS = { polymaker: 'Polymaker', bambu: 'Bambu Lab', marswork: 'MarsWork', amazon: 'Amazon', ...Object.fromEntries(Object.entries(RESELLERS).map(([k, r]) => [k, r.name])), web: 'Other stores' };
/** The name of the store something is sold in. */
export const storeOf = g => (g.shop === 'web' && bigStore(g.link)) || SHOPS[g.shop];
const PLACE = { 'amazon.de': 'EUR', 'amazon.co.uk': 'GBP', 'amazon.ca': 'CAD', 'amazon.com.au': 'AUD' }, MONEY = { eu: 'EUR', uk: 'GBP', ca: 'CAD', au: 'AUD' };
/** The hex of a plain color word, for things without a picture of their color. */
export const plainHex = text => { const w = tokens(text).reverse().find(x => PLAIN[x]); return w ? `#${PLAIN[w]}` : ''; };
export class Catalog {
  constructor({ db, get, now = Date.now, wait = ms => new Promise(r => setTimeout(r, ms).unref()), region = () => 'us', changed = () => {}, alert = () => {}, after = null, colors = () => JSON.parse(fs.readFileSync(new URL('../public/filaments.json', import.meta.url), 'utf8')) }) {
    Object.assign(this, { db, get, now, wait, region, changed, alert, after, colors, busy: null, done: 0, of: 0, note: '' });
    if (get) this.first = setTimeout(() => this.refreshIfOld(), 4000).unref();
  }
  close() { this.closed = true; clearTimeout(this.first); }
  mark() { return JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'goods'")?.value || '{}'); }
  /** What the page shows about the list itself. */
  view() { const { at = 0, quick = at } = this.mark(); return { at, quick, busy: !!this.busy, done: this.done, of: this.of, note: this.note }; }
  stale() { const m = this.mark(); return !m.at || m.region !== this.region() || this.now() - m.at > 6 * 3600e3 - 10 * 60000; }
  /** Everything every six hours. The shops that give their list in one go are asked every hour, so a sale shows up soon. */
  refreshIfOld() {
    if (!this.get || this.busy) return;
    const m = this.mark(), say = e => console.error(`The filament list could not be read: ${e.message}`);
    if (this.stale()) this.refresh().catch(say);
    else if (this.now() - (m.quick || m.at) > 50 * 60000) this.hold(this.readQuick()).catch(say);
  }

  refresh() {
    if (!this.get) return Promise.reject(new UserError('The shops are switched off here.'));
    return this.busy || this.hold(this.readAll());
  }
  hold(work) {
    return this.busy = work.finally(() => { this.busy = null; if (!this.closed) { try { this.after?.(); } catch (e) { console.error(e); } this.changed(); } });
  }
  /** Asked for by a person. The shops are left alone when they were only just read. */
  again() {
    if (!this.busy && this.tried?.region === this.region() && this.now() - this.tried.at < 10 * 60000) throw new UserError('The shops were read a few minutes ago. Try again later.', { status: 429 });
    this.refresh().catch(e => console.error(`The filament list could not be read: ${e.message}`));
  }
  async page(url, kind) {
    const r = await this.get(url, { headers: { 'User-Agent': 'PrintBench', Accept: kind === 'json' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(40000) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    return r[kind]();
  }
  /** One kilogram and one shop's way of giving more for less: MarsWork's price steps. */
  bulk() { const b = JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'bulk'")?.value || 'null'); return b && this.now() - b.at < 7 * DAY ? b : null; }
  keeper() {
    const find = colorFinder(this.colors());
    return (rows, shop, handle) => { if (!this.closed && rows.length) this.save(rows.map(r => ({ ...r, hex: r.kind === 'gear' ? '' : find(brandOf(r), r.family, r.name, r.color) || r.hex })), shop, handle); return rows.length; };
  }
  async readQuick(keep = this.keeper()) {
    const missed = [];
    for (const [shop, site, read] of QUICK) {
      try {
        let rows = [];
        for (let p = 1; p < 8; p++) { const body = await this.page(`${site}/products.json?limit=250&page=${p}`, 'json'); rows = rows.concat(read(body)); if (!(body?.products?.length >= 250)) break; await this.wait(2500); }
        if (!keep(rows, shop)) throw new Error('nothing in it');
      } catch (e) { console.error(`${SHOPS[shop]}'s shop: ${e.message}`); missed.push(SHOPS[shop]); }
    }
    // The resellers sell in US dollars. One that doesn't answer is tried again an hour later, and its prices drop out after three days.
    for (const [shop, { site, lists }] of this.region() === 'us' ? Object.entries(RESELLERS) : []) {
      if (this.closed) break;
      try { let rows = []; for (const l of lists) { await this.wait(1500); rows = rows.concat(readReseller(await this.page(`${site}/collections/${l}/products.json?limit=250`, 'json'), shop)); } keep([...new Map(rows.map(r => [r.sku, r])).values()], shop); } catch (e) { console.error(`${SHOPS[shop]}: ${e.message}`); }
    }
    try { const b = readBulk(await this.page(BULK, 'text')); if (b.tiers.length && !this.closed) this.put('bulk', { ...b, link: BULK, at: this.now() }); } catch { /* the last known steps stay for a week */ }
    if (!this.closed) this.put('goods', { ...this.mark(), quick: this.now() });
    return missed;
  }
  put(key, v) { this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(v)); }
  async readAll() {
    const region = this.region(); this.tried = { at: this.now(), region };
    const keep = this.keeper(); let missed = [];
    this.note = ''; this.done = 0; this.of = BAMBU.length + 2; this.changed();
    missed = await this.readQuick(keep);
    let lost = 0;
    for (const [, slug] of BAMBU) {
      if (this.closed) return;
      this.done++; this.changed(); await this.wait(2500);
      // A page that moved or is sold only in another region is skipped. What was known about it stays.
      try { if (!keep(readBambu(await this.page(`https://${region}.store.bambulab.com/products/${slug}`, 'text'), slug, region), 'bambu', slug)) lost++; } catch { lost++; }
    }
    if (this.closed) return;
    if (lost > BAMBU.length / 2) missed.push('Bambu Lab');
    this.note = missed.length ? `${missed.length > 2 ? `${missed.slice(0, -1).join(', ')} and ${missed.at(-1)}` : missed.join(' and ')} gave no answer, so ${missed.length > 1 ? 'their prices' : 'its prices'} may be older.` : '';
    // After a shop gave nothing, it is asked again sooner than the next day.
    this.put('goods', { at: this.now() - (missed.length ? 3 * 3600e3 : 0), quick: this.now(), region });
  }

  /** Puts one shop's list, or one page of it, into the database. What is no longer sold is marked, and price changes are written down. */
  save(rows, shop, handle) {
    const now = this.now(), old = new Map(this.db.all('SELECT sku, price, available, currency FROM goods WHERE shop = ?', shop).map(r => [r.sku, r])), cheaper = [];
    this.db.run('BEGIN');
    try {
      this.db.run(`UPDATE goods SET gone = 1 WHERE shop = ?${handle ? ' AND handle = ?' : ''}`, ...(handle ? [shop, handle] : [shop]));
      for (const r of rows) {
        this.db.run(`INSERT INTO goods (shop, sku, handle, name, kind, material, family, color, hex, size, form, note, price, full, currency, available, picture, link, seen, gone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          ON CONFLICT(shop, sku) DO UPDATE SET handle = excluded.handle, name = excluded.name, kind = excluded.kind, material = excluded.material, family = excluded.family, color = excluded.color, hex = excluded.hex, size = excluded.size, form = excluded.form, note = excluded.note, price = excluded.price, full = excluded.full, currency = excluded.currency, available = excluded.available, picture = excluded.picture, link = excluded.link, seen = excluded.seen, gone = 0`,
        shop, r.sku, r.handle, r.name, r.kind, r.material, r.family, r.color, r.hex || '', r.size, r.form, r.note, r.price, r.full, r.currency, r.available, r.picture, r.link, now);
        const o = old.get(r.sku);
        if (!o || o.price !== r.price || o.currency !== r.currency) this.db.run('INSERT INTO prices (shop, sku, at, price, currency) VALUES (?, ?, ?, ?, ?)', shop, r.sku, now, r.price, r.currency);
        const w = r.available && this.db.get('SELECT price, currency FROM watches WHERE shop = ? AND sku = ?', shop, r.sku);
        if (w && w.currency === r.currency && r.price < w.price) { cheaper.push([r, w.price]); this.db.run('UPDATE watches SET price = ? WHERE shop = ? AND sku = ?', r.price, shop, r.sku); }
      }
      this.db.run('COMMIT');
    } catch (e) { this.db.run('ROLLBACK'); throw e; }
    for (const [r, was] of cheaper) this.alert(`${r.name}${r.color ? ` ${r.color}` : ''} is cheaper`, `${r.price.toFixed(2)} ${r.currency} at ${storeOf(r)}, it was ${was.toFixed(2)}.`);
  }

  /** Looks through the list. Colors of one product are shown together. */
  search({ q = '', shop = '', family = '', type = '', kind = 'filament', form = '', stock = '', sort = '', page = 0 } = {}) {
    const words = tokens(String(q).slice(0, 80)), all = this.db.all('SELECT * FROM goods WHERE gone = 0'), hit = r => words.every(w => r.text.includes(w));
    for (const r of all) r.text = ` ${tokens(`${storeOf(r)} ${r.note} ${r.name} ${r.material} ${r.color} ${/-CF$/.test(r.material) ? 'carbon fiber' : ''} ${r.family === 'PA' ? 'nylon' : ''}`).join(' ')} `;
    for (const r of all) { const [group, t] = r.kind === 'gear' ? ['', ''] : typeOf(r); r.group = r.family === 'Support' ? 'Support' : group; r.type = t; }
    const within = all.filter(r => (!kind || r.kind === kind) && (!form || r.form === form) && (!stock || r.available) && hit(r)), groups = new Map(), shops = {}, families = {}, types = {};
    const each = r => (r.size ? r.price / r.size * 1000 : Infinity);
    for (const r of within) {
      const id = `${r.shop}/${r.handle}`;
      if ((!family || r.group === family) && (!type || r.type === type)) (shops[r.shop] ??= new Set()).add(id);
      if (!shop || r.shop === shop) (families[r.group || 'Other'] ??= new Set()).add(id);
      if ((!shop || r.shop === shop) && family && r.group === family) (types[r.type] ??= new Set()).add(id);
      if ((shop && r.shop !== shop) || (family && r.group !== family) || (type && r.type !== type)) continue;
      const g = groups.get(id) || { shop: r.shop, store: storeOf(r), handle: r.handle, name: r.name, kind: r.kind, material: r.material, family: r.family, currency: r.currency, picture: '', price: Infinity, each: Infinity, available: 0, colors: new Map(), sale: false };
      // The first color that can be bought gives the picture and the price.
      if (!g.picture || (r.available && !g.available)) g.picture = r.picture || g.picture;
      if (r.available || !g.available) { if (r.available && !g.available) { g.price = Infinity; g.each = Infinity; } g.price = Math.min(g.price, r.price); g.each = Math.min(g.each, each(r)); }
      if (r.available) { g.available = 1; if (r.full > r.price) g.sale = true; }
      if (r.color) g.colors.set(r.color, g.colors.get(r.color) || r.hex);
      groups.set(id, g);
    }
    const list = [...groups.values()], by = { price: (a, b) => a.each - b.each, name: (a, b) => a.name.localeCompare(b.name) }[sort] || ((a, b) => b.colors.size - a.colors.size);
    list.sort((a, b) => b.available - a.available || by(a, b));
    const n = Math.max(0, Math.min(50, Number(page) || 0)), count = o => Object.fromEntries(Object.entries(o).map(([k, s]) => [k, s.size]));
    return { total: list.length, shops: count(shops), families: count(families), types: count(types), more: list.length > (n + 1) * 24,
      items: list.slice(n * 24, (n + 1) * 24).map(({ colors, ...g }) => ({ ...g, each: g.each < Infinity ? Math.round(g.each * 100) / 100 : 0, count: colors.size, dots: [...new Set([...colors.values()].filter(Boolean))].slice(0, 14) })) };
  }
  /** Every color and size of one product, with the lowest price of the last 90 days and whether you follow it. */
  item(shop, handle) {
    const rows = this.db.all('SELECT * FROM goods WHERE shop = ? AND handle = ? AND gone = 0', String(shop), String(handle));
    if (!rows.length) throw new UserError('That is no longer on the list.', { status: 404 });
    const watched = new Set(this.db.all('SELECT sku FROM watches WHERE shop = ?', shop).map(w => w.sku)), since = this.now() - 90 * DAY;
    const past = this.db.all('SELECT p.* FROM prices p JOIN goods g ON g.shop = p.shop AND g.sku = p.sku WHERE g.shop = ? AND g.handle = ? ORDER BY p.at', shop, handle);
    return { shop, store: storeOf(rows[0]), handle, name: rows[0].name, kind: rows[0].kind, material: rows[0].material, variants: rows.map(({ gone, seen, text, ...r }) => {
      const p = past.filter(x => x.sku === r.sku && x.currency === r.currency), low = p.filter((x, i) => x.at >= since || !(p[i + 1]?.at < since)).map(x => x.price);
      return { ...r, watched: watched.has(r.sku), low: Math.min(r.price, ...low), since: p[0]?.at || 0, before: p.length > 1 ? p.at(-2).price : 0 };
    }) };
  }
  watch(shop, sku, on) {
    if (!on) { this.db.run('DELETE FROM watches WHERE shop = ? AND sku = ?', String(shop), String(sku)); return; }
    const r = this.db.get('SELECT price, currency FROM goods WHERE shop = ? AND sku = ? AND gone = 0', String(shop), String(sku));
    if (!r || !(r.price > 0)) throw new UserError('That price can\'t be followed.', { status: 404 });
    this.db.run('INSERT INTO watches (shop, sku, price, currency) VALUES (?, ?, ?, ?) ON CONFLICT(shop, sku) DO UPDATE SET price = excluded.price, currency = excluded.currency', shop, sku, r.price, r.currency);
  }

  /** Something you buy on Amazon, from its link. The price is the one you type, or one the AI read on Amazon (origin 'ai'). */
  keepAmazon(b, origin = '') { return this.keepFound('amazon', readAmazon(b.link), b, origin); }
  /** Something the AI found in a big store that has no list to read. */
  keepWeb(b) {
    if (!bigStore(b.link)) throw new UserError('That store is not one Print Bench compares.');
    const u = new URL(b.link), link = `https://${u.host}${u.pathname}`;
    return this.keepFound('web', { sku: createHash('sha256').update(link.toLowerCase()).digest('hex').slice(0, 20), link, name: '' }, b, 'ai');
  }
  keepFound(shop, a, b, origin) {
    const name = line(b.name) || a.name, size = Number(b.size) || 1000, currency = PLACE[new URL(a.link).host.replace('www.', '')] || (shop === 'amazon' && MONEY[this.region()]) || 'USD';
    if (!name) throw new UserError('Give it a name.');
    if (b.price && !money(b.price)) throw new UserError('Check the price.');
    if (!(size > 0 && size <= 20000)) throw new UserError('Check how much is on the spool.');
    const gear = b.kind === 'gear', [material, family] = gear ? ['', ''] : materialOf(`${b.material || ''} ${name}`), hex = !gear && /^#[0-9a-f]{6}$/i.test(b.hex || '') ? b.hex.toUpperCase() : '';
    const row = [a.sku, name, gear ? 'gear' : 'filament', material, family, line(b.color, 60), hex, gear ? 0 : Math.round(size), gear ? '' : 'spool', line(b.brand, 40), money(b.price), currency, a.link, this.now()];
    this.db.run(`INSERT INTO goods (shop, handle, sku, name, kind, material, family, color, hex, size, form, note, price, currency, available, picture, link, seen, gone, origin, rating, ratings, full, coupon) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, ?, ?, ?, ?, ?)
      ON CONFLICT(shop, sku) DO UPDATE SET name = excluded.name, kind = excluded.kind, material = excluded.material, family = excluded.family, color = excluded.color, hex = excluded.hex, size = excluded.size, form = excluded.form, note = excluded.note, price = excluded.price, currency = excluded.currency, available = excluded.available, link = excluded.link, seen = excluded.seen, gone = 0, full = excluded.full, coupon = excluded.coupon, origin = excluded.origin, rating = CASE WHEN excluded.ratings > 0 THEN excluded.rating ELSE goods.rating END, ratings = CASE WHEN excluded.ratings > 0 THEN excluded.ratings ELSE goods.ratings END`, shop, a.sku, ...row.slice(0, 12), b.available === false ? 0 : 1, ...row.slice(12), origin === 'ai' ? 'ai' : '', Math.min(5, Math.max(0, Number(b.rating) || 0)), Math.max(0, Math.round(Number(b.ratings) || 0)), money(b.full) > money(b.price) ? money(b.full) : 0, line(b.coupon, 80));
    const price = money(b.price);
    if (price && this.db.get('SELECT price FROM prices WHERE shop = ? AND sku = ? ORDER BY at DESC LIMIT 1', shop, a.sku)?.price !== price) this.db.run('INSERT INTO prices (shop, sku, at, price, currency) VALUES (?, ?, ?, ?, ?)', shop, a.sku, this.now(), price, currency);
    const w = price && b.available !== false && this.db.get('SELECT price, currency FROM watches WHERE shop = ? AND sku = ?', shop, a.sku);
    if (w && w.currency === currency && price < w.price) {
      this.db.run('UPDATE watches SET price = ? WHERE shop = ? AND sku = ?', price, shop, a.sku);
      this.alert(`${name} is cheaper`, `${price.toFixed(2)} ${currency} at ${storeOf({ shop, link: a.link })}, it was ${w.price.toFixed(2)}.`);
    }
    this.changed();
    return a.sku;
  }
  dropAmazon(sku) { for (const t of ['goods', 'prices', 'watches']) this.db.run(`DELETE FROM ${t} WHERE shop = 'amazon' AND sku = ?`, String(sku)); this.changed(); }

  /** The same filament as a spool you have, or nothing if it isn't certain. A new spool comes before a refill, and what can be bought before what is sold out. */
  like(spool) {
    const shop = { 'bambu lab': 'bambu', polymaker: 'polymaker', marswork: 'marswork' }[String(spool.brand).toLowerCase()], have = new Set(tokens(`${spool.name} ${spool.material}`).flatMap(w => (w === 'metallic' ? [w, 'metal'] : [w]))), [, family] = materialOf(`${spool.material} ${spool.name}`);
    if (!shop) return null;
    let best = null, most = 0;
    for (const r of this.db.all("SELECT * FROM goods WHERE shop = ? AND family = ? AND kind = 'filament' AND gone = 0 AND color <> ''", shop, family)) {
      const side = new Set(tokens(r.name)), color = tokens(r.color).filter(w => !side.has(w)), line2 = [...side].filter(w => !['polymaker', 'bambu', 'lab', 'marswork', 'filament', 'panchroma', 'basic', family.toLowerCase()].includes(w));
      if (!color.length || !color.every(w => have.has(w)) || !line2.every(w => have.has(w))) continue;
      const score = color.length * 4 + line2.length * 4 + (r.hex && r.hex === String(spool.color).toUpperCase() ? 2 : 0) + (r.available ? 1 : 0) + (r.form === 'spool' ? 0.5 : 0) - Math.min(3, Math.abs(r.size - spool.total) / 500) - (/old/.test(r.note) ? 0.3 : 0);
      if (score > most) { most = score; best = r; }
    }
    return best;
  }
}
