// Orders from a shop become prints. Shopify is asked directly; Etsy and others come in as the list they let you download.
// Each product is linked once to a file, and from then on an order fills the queue by itself. Only what is needed to print
// and pack is kept: no names, no addresses, no e-mail. Mixed into the Manager.
import { readTable } from '../public/csv.js';
import { UserError } from './errors.js';

const KEY = 'orders', API = '2026-07', EVERY = 10 * 60000, DAY = 864e5, NONE = { shop: '', token: '', on: false, auto: false, fees: 0, days: 5, note: '' };
const short = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const money = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const when = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : Date.now(); }, cents = v => Math.round(v * 100) / 100;
/** What tells one product from another: its number, or else its name with the variant. */
export const wareKey = l => (l.sku ? `sku:${l.sku}` : `name:${l.title}|${l.variant}`).toLowerCase();
const ASK = `query { orders(first: 50, sortKey: CREATED_AT, reverse: true, query: "fulfillment_status:unfulfilled AND status:open AND financial_status:paid") { nodes { name createdAt
  currentTotalPriceSet { shopMoney { amount currencyCode } } totalShippingPriceSet { shopMoney { amount } } lineItems(first: 50) { nodes { title variantTitle sku currentQuantity originalUnitPriceSet { shopMoney { amount } } } } } } }`;

/** Reads the order list a shop lets you download. Etsy calls it "Order Items", Shopify "Orders". */
export function readOrders(text) {
  const rows = readTable(String(text)), heads = (rows[0] || []).map(h => h.trim().toLowerCase()), col = (...names) => names.map(n => heads.indexOf(n)).find(i => i >= 0) ?? -1;
  const etsy = heads.includes('transaction id') || heads.includes('listing id'), shopify = heads.includes('lineitem name');
  const c = { ref: col('order id', 'name', 'order', 'order number', 'order #'), title: col('item name', 'lineitem name', 'product', 'title', 'item'), qty: col('quantity', 'lineitem quantity', 'qty'), price: col('price', 'lineitem price', 'unit price'), sku: col('sku', 'lineitem sku'),
    variant: col('variations', 'variant'), at: col('sale date', 'created at', 'date', 'date paid'), sent: col('date shipped', 'fulfilled at'), state: col('fulfillment status'), total: col('total', 'order total'), ship: col('order shipping', 'shipping'), cur: col('currency'), due: col('ship by', 'due', 'dispatch by') };
  if (c.ref < 0 || c.title < 0 || c.qty < 0) throw new UserError('This is not an order list. It needs columns for the order, the item and the quantity. From Etsy, download "Order Items", not "Orders".');
  const out = new Map(), gone = new Set(), get = (r, k) => (c[k] < 0 ? '' : short(r[c[k]], 300));
  for (const r of rows.slice(1)) {
    const ref = get(r, 'ref').slice(0, 40), qty = parseInt(get(r, 'qty'), 10), title = get(r, 'title');
    if (!ref || !title || !(qty > 0)) continue;
    if (get(r, 'sent') || /^fulfilled$/i.test(get(r, 'state'))) { gone.add(ref); continue; }
    if (!out.has(ref)) out.set(ref, { source: etsy ? 'etsy' : shopify ? 'shopify' : 'list', ref, placed: when(get(r, 'at')), due: get(r, 'due') ? when(get(r, 'due')) : null, total: 0, shipping: money(get(r, 'ship')), currency: get(r, 'cur').slice(0, 3), lines: [] });
    const o = out.get(ref);
    o.lines.push({ sku: get(r, 'sku').slice(0, 60), title: title.slice(0, 160), variant: get(r, 'variant').slice(0, 120), qty: Math.min(999, qty), price: money(get(r, 'price')) });
    o.total ||= money(get(r, 'total'));
  }
  for (const ref of gone) out.delete(ref); // Shopify says it on the first line of an order only
  for (const o of out.values()) o.total ||= cents(o.lines.reduce((t, l) => t + l.qty * l.price, 0) + o.shipping);
  return { orders: [...out.values()], sent: gone.size };
}

export const orders = {
  orderConf() { try { return { ...NONE, ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = '${KEY}'`)?.value || '{}') }; } catch { return { ...NONE }; } },
  keepOrders(next) { this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify({ ...this.orderConf(), ...next })); this.changed(); },
  async setOrders(b) {
    const c = this.orderConf();
    if (b.fees !== undefined) { const v = Number(b.fees); if (!(v >= 0 && v <= 60)) throw new UserError('Fees are between 0 and 60 percent.'); c.fees = v; }
    if (b.days !== undefined) { const v = Number(b.days); if (!Number.isInteger(v) || v < 1 || v > 60) throw new UserError('Choose between 1 and 60 days.'); c.days = v; }
    if (typeof b.auto === 'boolean') c.auto = b.auto;
    if (b.forget === true) Object.assign(c, { shop: '', token: '', on: false, note: '' });
    else if (b.shop || b.token) {
      const shop = short(b.shop || c.shop, 100).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.myshopify\.com$/, '');
      if (!/^[a-z0-9][a-z0-9-]*$/.test(shop)) throw new UserError('Type your shop\'s address, as in name.myshopify.com.');
      Object.assign(c, { token: b.token ? short(b.token, 200) : shop === c.shop ? c.token : '', shop });
      if (!c.token) throw new UserError('Paste the access token of your Shopify app.');
      const list = await this.askShop(c);
      Object.assign(c, { on: true, note: '' }); this.keepOrders(c); this.orderAt = Date.now(); this.takeOrders(list);
      return;
    }
    this.keepOrders(c);
  },
  async askShop(c) {
    let r;
    try { r = await (this.orderGet || fetch)(`https://${c.shop}.myshopify.com/admin/api/${API}/graphql.json`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': c.token }, body: JSON.stringify({ query: ASK }) }); } catch { throw new UserError('Shopify can\'t be reached right now.', { status: 502 }); }
    if (r.status === 401 || r.status === 403) throw new UserError('Shopify refused that token. The app needs the "read_orders" permission.', { status: 502 });
    if (r.status === 404) throw new UserError('There is no Shopify shop at that address.', { status: 502 });
    const a = await r.json().catch(() => null);
    if (!r.ok || !a) throw new UserError(`Shopify answered ${r.status}. Try again later.`, { status: 502 });
    if (a.errors || !a.data?.orders) throw new UserError(`Shopify says: ${short(a.errors?.[0]?.message || 'no orders could be read', 200)}`, { status: 502 });
    return a.data.orders.nodes.map(o => ({ source: 'shopify', ref: short(o.name, 40), placed: when(o.createdAt), due: null, total: money(o.currentTotalPriceSet?.shopMoney.amount), shipping: money(o.totalShippingPriceSet?.shopMoney.amount), currency: short(o.currentTotalPriceSet?.shopMoney.currencyCode, 3),
      lines: (o.lineItems?.nodes || []).filter(l => l.currentQuantity > 0).map(l => ({ sku: short(l.sku, 60), title: short(l.title, 160), variant: short(l.variantTitle, 120), qty: Math.min(999, l.currentQuantity), price: money(l.originalUnitPriceSet?.shopMoney.amount) })) })).filter(o => o.ref && o.lines.length);
  },
  async fetchOrders() {
    const c = this.orderConf();
    if (!c.on) throw new UserError('Connect your Shopify shop first.');
    this.orderAt = Date.now();
    try { const n = this.takeOrders(await this.askShop(c)); if (c.note) this.keepOrders({ note: '' }); return n; } catch (e) { this.keepOrders({ note: e.message }); throw e; }
  },
  async orderTick() { if (this.orderConf().on && Date.now() - (this.orderAt || 0) > EVERY) await this.fetchOrders().catch(e => { if (!(e instanceof UserError)) console.error(`Orders: ${e.message}`); }); },
  /** New orders only: one that is here already keeps what was done with it. */
  takeOrders(list) {
    const c = this.orderConf(), fresh = [];
    for (const o of list.slice(0, 2000)) {
      if (this.db.get('SELECT 1 FROM orders WHERE source = ? AND ref = ?', o.source, o.ref)) continue;
      const id = Number(this.db.run("INSERT INTO orders (source, ref, placed, due, total, shipping, currency, state, added) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)", o.source, o.ref, o.placed, o.due || o.placed + c.days * DAY, o.total, o.shipping, o.currency, Date.now()).lastInsertRowid);
      for (const l of o.lines) this.db.run('INSERT INTO order_lines (order_id, sku, title, variant, qty, price) VALUES (?, ?, ?, ?, ?, ?)', id, l.sku, l.title, l.variant, l.qty, l.price);
      fresh.push(id);
    }
    if (fresh.length) {
      this.emit('alert', 'ask', fresh.length === 1 ? 'A new order' : `${fresh.length} new orders`, 'See Projects, Orders.', null);
      if (c.auto) this.queueOrders(fresh);
    }
    this.changed();
    return fresh.length;
  },
  importOrders(text) { const { orders: list, sent } = readOrders(text); return { added: this.takeOrders(list), seen: list.length, sent }; },
  /** Links a product to a file, for this order and all later ones. each: how many of it one print makes. */
  linkWare(lineId, { fileId, plate, each, none }) {
    const key = wareKey(this.row('order_lines', lineId, 'order line'));
    if (none === true) this.db.run('INSERT INTO wares (key, file_id, plate, makes, none) VALUES (?, NULL, 1, 1, 1) ON CONFLICT(key) DO UPDATE SET file_id = NULL, none = 1', key);
    else {
      const f = this.file(Number(fileId)), n = Number(each);
      if (!f.meta.plates.some(p => p.index === plate)) throw new UserError('That plate is not in this file.');
      if (!Number.isInteger(n) || n < 1 || n > 200) throw new UserError('Say how many of them one print makes.');
      this.db.run('INSERT INTO wares (key, file_id, plate, makes, none) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET file_id = excluded.file_id, plate = excluded.plate, makes = excluded.makes, none = 0', key, f.id, plate, n);
    }
    this.changed();
  },
  /** Every order with how far it is, and what it earned. A print of single lost pieces doesn't count as a whole one. */
  orderList() {
    const lines = this.db.all('SELECT * FROM order_lines ORDER BY id');
    if (!lines.length) return [];
    const wares = new Map(this.db.all('SELECT * FROM wares').map(w => [w.key, w])), { fees } = this.orderConf(), by = new Map(), at = l => by.get(l) || by.set(l, { done: 0, going: 0, pieces: 0, cost: 0 }).get(l);
    for (const j of this.db.all('SELECT order_line AS l, status, only, ended, cost FROM jobs WHERE order_line IS NOT NULL')) { const x = at(j.l); x.cost += j.cost || 0; if (!j.ended) x[j.only ? 'pieces' : 'going']++; else if (j.status === 'done' && !j.only) x.done++; }
    for (const w of this.db.all('SELECT order_line AS l, only, copies FROM waiting WHERE order_line IS NOT NULL')) at(w.l)[w.only ? 'pieces' : 'going'] += w.copies;
    return this.db.all("SELECT * FROM orders WHERE state <> 'sent' OR added > ? ORDER BY due, id", Date.now() - 60 * DAY).map(o => {
      const mine = lines.filter(l => l.order_id === o.id).map(l => {
        const w = wares.get(wareKey(l)), prints = w?.file_id ? Math.ceil(l.qty / w.makes) : 0, x = by.get(l.id) || { done: 0, going: 0, pieces: 0, cost: 0 };
        return { ...l, file: w?.file_id || null, plate: w?.plate || 1, each: w?.makes || 1, none: !!w?.none, prints, ...x, missing: Math.max(0, prints - x.done - x.going) };
      });
      const cost = mine.reduce((t, l) => t + l.cost, 0);
      return { ...o, lines: mine, ready: mine.every(l => l.none || (l.file && l.done >= l.prints && !l.pieces)), cost: cents(cost), profit: cents(o.total * (1 - fees / 100) - o.shipping - cost) };
    });
  },
  /** For the snapshot: only how many, since the list can be long. */
  orderBrief() {
    if (!this.db.get('SELECT 1 FROM orders')) return { any: false, on: this.orderConf().on, open: 0, ready: 0, key: '' };
    const list = this.orderList().filter(o => o.state === 'open');
    return { any: true, on: this.orderConf().on, open: list.length, ready: list.filter(o => o.ready).length, late: list.filter(o => o.due < Date.now()).length, key: list.map(o => `${o.id}:${o.lines.map(l => `${l.done}/${l.going}/${l.pieces}/${l.prints}`)}`).join() };
  },
  orderView() { const { shop, on, auto, fees, days, note } = this.orderConf(); return { shop, on, auto, fees, days, note, list: this.orderList() }; },
  /** Puts what is still missing for these orders in the shared queue. */
  queueOrders(ids) {
    let n = 0;
    for (const o of this.orderList().filter(x => ids.includes(x.id) && x.state === 'open')) for (const l of o.lines) {
      if (!l.file || l.none) continue;
      for (let left = l.missing; left > 0; left -= 50) {
        this.addWaiting({ fileId: l.file, plate: l.plate, copies: Math.min(50, left), note: `Order ${o.ref}`, due: o.due });
        this.db.run('UPDATE waiting SET order_line = ? WHERE id = (SELECT MAX(id) FROM waiting)', l.id); n += Math.min(50, left);
      }
    }
    this.changed();
    return n;
  },
  /** sent: it left the house, and prints that still wait for it go away. open: back again. */
  moveOrder(id, state) {
    this.row('orders', id, 'order');
    if (!['open', 'sent'].includes(state)) throw new UserError('Choose what to do with it.');
    this.db.run('UPDATE orders SET state = ? WHERE id = ?', state, id);
    if (state === 'sent') this.db.run('DELETE FROM waiting WHERE order_line IN (SELECT id FROM order_lines WHERE order_id = ?)', id);
    this.changed();
  },
  deleteOrder(id) { this.row('orders', id, 'order'); this.db.run('DELETE FROM waiting WHERE order_line IN (SELECT id FROM order_lines WHERE order_id = ?)', id); this.db.run('DELETE FROM orders WHERE id = ?', id); this.changed(); },
  /** After a print for an order: says so once, when the whole order is there. */
  orderDone(lineId) {
    const l = this.db.get('SELECT order_id FROM order_lines WHERE id = ?', lineId), o = l && this.orderList().find(x => x.id === l.order_id);
    if (!o?.ready || o.state !== 'open' || o.told) return;
    this.db.run('UPDATE orders SET told = 1 WHERE id = ?', o.id);
    this.emit('alert', 'done', `Order ${o.ref} is printed`, 'Everything for it is there. You can pack it.', null);
  },
};
