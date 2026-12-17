// The shopping list: what to buy, what is on its way, and what came in. Mixed into the Manager.
import { MODELS } from './models.js';
import { UserError } from './errors.js';
import { STORES, picture, readShopLink, amazonCart, AMAZON_SITES } from './stores.js';
import { spoolName } from '../public/parts.js';

const short = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const many = (v, most = 99) => { v = Number(v ?? 1); if (!Number.isInteger(v) || v < 1 || v > most) throw new UserError(`Choose between 1 and ${most}.`); return v; };
const web = (v, what) => { v = short(v, 500); if (v && !/^https:\/\/\S+$/i.test(v)) throw new UserError(`${what} has to start with https://`); return v; };
export const REGIONS = ['us', 'eu', 'uk', 'ca', 'au'];
export const KEPT = 60;

/** What a spool will be once it is here. Only what the spool form knows. */
function spoolOf(s) {
  if (!s || typeof s !== 'object') return {};
  const total = Number(s.total);
  return { label: short(s.label, 60), brand: short(s.brand, 40), material: short(s.material, 20).toUpperCase(), color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toUpperCase() : '', total: total > 0 && total <= 20000 ? Math.round(total) : 1000, empty: Math.min(20000, Math.max(0, Number(s.empty) || 0)), nozzle: short(s.nozzle, 7), bed: short(s.bed, 7) };
}

export const wants = {
  wantList() {
    const read = r => ({ ...r, spool: JSON.parse(r.spool) });
    return [...this.db.all('SELECT * FROM wants WHERE state < 2 ORDER BY state, id'), ...this.db.all('SELECT * FROM wants WHERE state = 2 ORDER BY came DESC, id DESC LIMIT ?', KEPT)].map(read);
  },
  /** What was ordered this month and this year, by the prices on the list (the shop's own total may differ a little). */
  spendView(now = new Date()) {
    const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime(), year = new Date(now.getFullYear(), 0, 1).getTime();
    const rows = this.db.all('SELECT kind, count, price, currency, ordered, spool FROM wants WHERE ordered >= ? AND price > 0', year);
    const currency = rows.map(r => r.currency).find(Boolean) || '', same = rows.filter(r => !r.currency || r.currency === currency);
    const sum = list => Math.round(list.reduce((a, r) => a + r.price * r.count, 0) * 100) / 100;
    const kg = list => Math.round(list.filter(r => r.kind === 'spool').reduce((a, r) => a + (JSON.parse(r.spool).total || 0) * r.count, 0) / 100) / 10;
    const m = same.filter(r => r.ordered >= month);
    return { currency, month: sum(m), year: sum(same), monthKg: kg(m), yearKg: kg(same), filament: sum(same.filter(r => r.kind === 'spool')), parts: sum(same.filter(r => r.kind !== 'spool')) };
  },
  addWant(b) {
    const name = short(b.name, 120), kind = b.kind === 'spool' ? 'spool' : 'part', count = many(b.count); let link = web(b.link, 'The link'); const price = Number(b.price) || 0;
    if (!name) throw new UserError('Say what to buy.');
    if (price < 0 || price > 1e5) throw new UserError('Check the price.');
    const read = !b.store && link ? readShopLink(link) : { link };
    if (read.store) b = { ...b, store: read.store, variant: read.variant };
    if (read.shop && !b.shop) b = { ...b, shop: read.shop };
    link = read.link;
    const store = Object.hasOwn(STORES, b.store ?? '') ? b.store : '', variant = store && /^\d{1,20}$/.test(b.variant ?? '') ? b.variant : '', detail = short(b.detail, 120);
    const stockId = b.stockId ? this.row('stock', b.stockId, 'part').id : null, model = Object.hasOwn(MODELS, b.model ?? '') ? b.model : '';
    const same = this.db.get('SELECT id, count FROM wants WHERE state = 0 AND name = ? AND detail = ? AND link = ? AND variant = ?', name, detail, link, variant);
    if (same) this.db.run('UPDATE wants SET count = ? WHERE id = ?', Math.min(99, same.count + count), same.id);
    else {
      if (this.db.get('SELECT COUNT(*) AS n FROM wants WHERE state < 2').n >= 200) throw new UserError('The shopping list is full. Clear some of it first.', { status: 409 });
      this.db.run('INSERT INTO wants (kind, name, detail, count, shop, store, variant, link, pic, price, currency, model, stock_id, spool, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        kind, name, detail, count, store ? STORES[store].name : short(b.shop, 40), store, variant, link, picture(b.picture), price, /^[A-Z]{3}$/.test(b.currency ?? '') ? b.currency : '', model, stockId, JSON.stringify(kind === 'spool' ? spoolOf(b.spool) : {}), Date.now());
    }
    this.changed();
  },
  /** One color from the catalog. Its name, price and link come from there, not from the page. */
  wantGoods(shop, sku, count, extra = {}) {
    const g = this.db.get('SELECT * FROM goods WHERE shop = ? AND sku = ? AND gone = 0', String(shop), String(sku));
    if (!g) throw new UserError('That is no longer on the list.', { status: 404 });
    const store = { polymaker: 'Polymaker', bambu: 'Bambu Lab', amazon: 'Amazon' }[g.shop], brand = g.shop === 'amazon' ? g.note : store;
    const detail = [g.color, g.size && g.kind !== 'gear' && (g.size >= 1000 ? `${g.size / 1000} kg` : `${g.size} g`), g.form === 'refill' && 'refill'].filter(Boolean).join(', ');
    this.addWant({ kind: g.kind === 'filament' ? 'spool' : 'part', name: g.name, detail, count, shop: store, store: g.shop === 'polymaker' ? 'polymaker' : '', variant: g.shop === 'polymaker' ? g.sku : '', link: g.link, picture: g.picture, price: g.price, currency: g.currency,
      spool: { label: spoolName(g.name, g.color, brand), brand, material: g.material, color: g.hex, total: g.size, ...extra } });
  },
  /** Buys the same filament again: the exact color where the catalog knows it, otherwise what the spool itself says. */
  wantSpool(id) {
    const s = this.row('spools', id, 'spool'), found = this.catalog.like(s);
    // Saved the same filament from Amazon? Then that is where you buy it.
    const twin = found && this.amazonTwins?.(found.shop, found.sku).find(t => t.available) , g = twin ? this.db.get("SELECT * FROM goods WHERE shop = 'amazon' AND sku = ?", twin.sku) : found;
    if (g) { this.wantGoods(g.shop, g.sku, 1, { label: s.name, material: s.material, color: s.color, nozzle: s.nozzle, bed: s.bed, empty: g.size === s.total ? s.empty : 0 }); return { exact: true, name: `${g.name} ${g.color}`.trim(), store: { polymaker: 'Polymaker', bambu: 'Bambu Lab', amazon: 'Amazon' }[g.shop] }; }
    this.addWant({ kind: 'spool', name: s.name, shop: s.brand, spool: { ...s, label: s.name } });
    return { exact: false, name: s.name };
  },
  /**
   * Ordering this spool's filament on Amazon in one step: the Amazon product you saved for it goes straight into
   * the Amazon cart, otherwise Amazon opens searching for it. Nothing is bought here.
   */
  amazonFor(id) {
    const s = this.row('spools', id, 'spool'), found = this.catalog.like(s), saved = [];
    if (found?.shop === 'amazon') saved.push(found);
    for (const t of (found && this.amazonTwins?.(found.shop, found.sku)) || []) saved.push(this.db.get("SELECT * FROM goods WHERE shop = 'amazon' AND sku = ?", t.sku));
    // Bought on Amazon before: the same material and color.
    saved.push(...this.db.all("SELECT * FROM goods WHERE shop = 'amazon' AND gone = 0 AND kind = 'filament' AND (lower(material) = lower(?) OR material = '') AND lower(hex) = lower(?)", s.material, s.color));
    const g = saved.filter(Boolean).sort((a, b) => b.available - a.available)[0], url = g && amazonCart(g.link);
    if (url) return { url, exact: true, name: `${g.name} ${g.color || ''}`.trim() };
    const words = [s.brand && !s.name.toLowerCase().includes(String(s.brand).toLowerCase()) && s.brand, s.name, !s.name.toLowerCase().includes(s.material.toLowerCase()) && s.material, '1.75mm filament'].filter(Boolean).join(' ');
    return { url: `https://${AMAZON_SITES[this.prefs.region] || AMAZON_SITES.us}/s?k=${encodeURIComponent(words)}&s=review-rank`, exact: false, name: s.name };
  },
  editWant(id, b) {
    const w = this.row('wants', id, 'thing to buy');
    if (w.state === 2) throw new UserError('That has already come in.', { status: 409 });
    const price = b.price === undefined ? w.price : Number(b.price) || 0;
    if (price < 0 || price > 1e5) throw new UserError('Check the price.');
    this.db.run('UPDATE wants SET count = ?, track = ?, price = ? WHERE id = ?', b.count === undefined ? w.count : many(b.count), b.track === undefined ? w.track : web(b.track, 'The tracking link'), price, id);
    this.changed();
  },
  /** You say so yourself: the shops don't tell Print Bench what you bought. */
  orderWants(ids, on) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw new UserError('Choose what you ordered.');
    const rows = ids.map(id => this.row('wants', Number(id), 'thing to buy'));
    if (rows.some(w => w.state === 2)) throw new UserError('That has already come in.', { status: 409 });
    for (const w of rows) this.db.run('UPDATE wants SET state = ?, ordered = ? WHERE id = ?', on ? 1 : 0, on ? Date.now() : null, w.id);
    this.changed();
  },
  /** It came in: spools join the filament list and parts the spare parts. If only some came, the rest stays on its way. */
  takeWant(id, b) {
    const w = this.row('wants', id, 'thing to buy'), n = many(b.count ?? w.count);
    if (w.state === 2) throw new UserError('That has already come in.', { status: 409 });
    if (n > w.count) throw new UserError(`Only ${w.count} ${w.count === 1 ? 'was' : 'were'} on the list.`);
    const spool = w.kind === 'spool' ? { ...JSON.parse(w.spool), ...b.spool } : null;
    this.db.run('BEGIN');
    try {
      let stockId = w.stock_id;
      if (b.keep !== false) {
        if (spool) {
          const own = this.prefs.currency, same = !w.currency || ({ USD: '$', EUR: '€', GBP: '£' })[w.currency] === own || w.currency === own;
          for (let left = n; left > 0; left -= 20) this.addSpools({ ...spool, name: short(spool.name || spool.label || w.name, 60), remaining: spool.total, price: same ? w.price : 0, place: short(b.place, 40), printerId: null, slot: null, count: Math.min(20, left) });
        } else {
          const part = (stockId && this.db.get('SELECT id FROM stock WHERE id = ?', stockId)) || this.db.get('SELECT id FROM stock WHERE name = ?', short(w.name, 60));
          if (part) { stockId = part.id; this.db.run('UPDATE stock SET count = MIN(99999, count + ?), link = CASE WHEN link = \'\' THEN ? ELSE link END WHERE id = ?', n, w.link, part.id); }
          else stockId = Number(this.db.run('INSERT INTO stock (name, count, low, place, link, note) VALUES (?, ?, ?, ?, ?, ?)', short(w.name, 60), n, 1, short(b.place, 60), w.link, short(w.detail, 200)).lastInsertRowid);
        }
      }
      if (n < w.count) {
        this.db.run('UPDATE wants SET count = count - ? WHERE id = ?', n, id);
        this.db.run('INSERT INTO wants (kind, name, detail, count, shop, store, variant, link, pic, price, currency, model, stock_id, spool, added, ordered, track, state, came) SELECT kind, name, detail, ?, shop, store, variant, link, pic, price, currency, model, ?, spool, added, ordered, track, 2, ? FROM wants WHERE id = ?', n, stockId, Date.now(), id);
      } else this.db.run('UPDATE wants SET state = 2, came = ?, stock_id = ? WHERE id = ?', Date.now(), stockId, id);
      this.db.run('COMMIT');
    } catch (e) { this.db.run('ROLLBACK'); throw e; }
    this.changed();
  },
  dropWant(id) { this.db.run('DELETE FROM wants WHERE id = ?', id); this.changed(); },
};
