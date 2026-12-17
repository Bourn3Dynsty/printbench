// Deals on the filament you want. The same filament is looked for at Bambu Lab, Polymaker and Amazon,
// and compared by what a kilogram costs. Mixed into the Manager.
import { UserError } from './errors.js';
import { materialOf, tokens, SHOPS } from './catalog.js';

const DAY = 864e5;
// Words that make a different filament, not a different color.
const FINISH = { matte: 'matte', silk: 'silk', glow: 'glow', marble: 'marble', galaxy: 'galaxy', sparkle: 'sparkle', metal: 'metal', metallic: 'metal', translucent: 'translucent', wood: 'wood', cf: 'cf', carbon: 'cf', gf: 'gf', glass: 'gf', gradient: 'multi', rainbow: 'multi', dual: 'multi', tri: 'multi', multicolor: 'multi', hf: 'hf', aero: 'aero', tough: 'tough', support: 'support' };
// Words that say nothing about the color.
const NOISE = new Set(['bambu', 'lab', 'polymaker', 'marswork', 'panchroma', 'polylite', 'polyterra', 'polymax', 'polysonic', 'fiberon', 'polymide', 'polyflex', 'polywood', 'polycast', 'polydissolve', 'elegoo', 'sunlu', 'esun', 'overture', 'hatchbox', 'snapmaker', 'basic', 'plus', 'pro', 'high', 'speed', 'rapid', 'filament', 'spool', 'refill', 'kg', 'g', 'mm', '3d', 'printer', 'printing', 'with', 'for', 'and', 'the', 'new', 'pack', 'of', 'roll', 'reel', 'hs', 'hyper', 'fiber', 'dimensional', 'accuracy', 'cardboard', 'premium', 'reinforced', 'filled', 'fibre', 'fibers']);

/** What a line of text says about a filament: its family (PLA, PETG...), its finish and its color words. */
// Material codes in a name, like PA6, PAHT, CF20 or rCF08: they say the grade, not the color.
const CODE = /^(pla|petg|pctg|pet|abs|asa|tpu|tpe|pa|paht|ppa|pa\d+|pc|pps|pva|pvb|hips|nylon|copa|esd|r?(cf|gf)\d*)$/;
/** "PA6-CF", "Carbon fiber nylon" or "PLA Matte Black": the family, the exact grade, the filler (cf or gf), the finish and the color words. */
export function readHunt(text) {
  const [mat, kind] = materialOf(text), family = kind === 'Other' ? '' : kind, fill = /-(CF|GF)$/.exec(mat)?.[1].toLowerCase() || '', base = mat.replace(/-(CF|GF)$/, '');
  const fam = new Set(tokens(family)), finish = new Set(), color = [];
  for (const w of tokens(text)) {
    if (FINISH[w]) { if (!['cf', 'gf'].includes(FINISH[w])) finish.add(FINISH[w]); } else if (!fam.has(w) && !NOISE.has(w) && !/^\d/.test(w) && w.length > 1 && !CODE.test(w)) color.push(w);
  }
  return { family, base, fill, finish: [...finish].sort(), color: [...new Set(color)].sort() };
}
const keyOf = t => `${t.family}|${t.base}|${t.fill}|${t.finish.join(',')}|${t.color.join(',')}`;
/** Same grade: the filler always, the exact base only when the wish names one (PA6-CF, not just "carbon fiber nylon"). */
const sameGrade = (t, r) => r.fill === (t.fill || '') && (!t.base || t.base === t.family || r.base === t.base);

export const deals = {
  huntList() { return this.db.all('SELECT * FROM hunts ORDER BY id'); },
  /** Something to look out for, like "PLA Matte Black", with the most you would pay for a kilogram. */
  addHunt(b) {
    const text = String(b.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), most = Number(b.most) || 0, t = readHunt(text);
    if (!text) throw new UserError('Say what filament to look out for.');
    if (!t.family) throw new UserError('Name the material too, like PLA, PETG, PA6-CF or carbon fiber nylon.');
    if (most < 0 || most > 1000) throw new UserError('Check the price.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hunts').n >= 50) throw new UserError('That is plenty to look out for. Remove some first.', { status: 409 });
    if (this.huntList().some(h => keyOf(readHunt(h.text)) === keyOf(t))) throw new UserError('That is already on the list.', { status: 409 });
    this.db.run('INSERT INTO hunts (text, most, added) VALUES (?, ?, ?)', text, most, Date.now());
    this.changed();
  },
  editHunt(id, b) {
    this.row('hunts', id, 'filament to look out for');
    const most = Number(b.most) || 0;
    if (most < 0 || most > 1000) throw new UserError('Check the price.');
    this.db.run('UPDATE hunts SET most = ?, told = 0 WHERE id = ?', most, id);
    this.changed();
  },
  dropHunt(id) { this.db.run('DELETE FROM hunts WHERE id = ?', id); this.changed(); },

  /** Everything worth comparing: what you look out for, what is on the shopping list, prices you follow and spools running low. */
  dealTargets() {
    const list = new Map(), add = (text, from, extra = {}) => {
      const t = readHunt(text);
      // A color is needed, except for what you look out for yourself and for engineering grades (PA6-CF, PAHT-CF), which mostly come in black.
      if (!t.family || (!t.color.length && from !== 'hunt' && !t.fill && t.base === t.family)) return;
      const key = keyOf(t);
      if (list.has(key)) { list.get(key).from.add(from); return; }
      list.set(key, { key, ...t, from: new Set([from]), ...extra, title: (extra.title || text).replace(/\s*\(\d{3,}\)/g, '').replace(/\s+/g, ' ').trim() });
    };
    for (const h of this.huntList()) add(h.text, 'hunt', { hunt: h.id, most: h.most });
    for (const w of this.db.all("SELECT * FROM wants WHERE state = 0 AND kind = 'spool'")) add(`${w.name} ${w.detail.split(',')[0]}`, 'list', { hex: JSON.parse(w.spool).color || '' });
    for (const g of this.db.all("SELECT g.* FROM watches w JOIN goods g ON g.shop = w.shop AND g.sku = w.sku WHERE g.kind = 'filament'")) add(`${g.name} ${g.color}`, 'watch', { hex: g.hex });
    for (const s of this.db.all('SELECT * FROM spools WHERE remaining <= ? AND total > 0', this.prefs.lowSpool || 200)) add(`${s.material} ${s.name}`, 'low', { hex: s.color, title: s.name.toUpperCase().includes(s.material.toUpperCase()) ? s.name : `${s.name} ${s.material}` });
    return [...list.values()];
  },
  /** The same filament at every shop, cheapest kilogram first. */
  offersFor(t, rows = this.db.all("SELECT * FROM goods WHERE gone = 0 AND kind = 'filament' AND size > 0 AND price > 0 AND family = ?", t.family)) {
    const since = Date.now() - 90 * DAY, want = new Set(t.color), finish = t.finish.join(',');
    const out = [];
    for (const g of rows) {
      if (g.family !== t.family) continue;
      if (g.ratings > 0 && g.rating < 4) continue; // badly rated on Amazon: not a deal at any price
      const r = readHunt(`${g.material} ${g.name} ${g.color}`), own = r.color.filter(w => !NOISE.has(w));
      if (!sameGrade(t, r) || r.finish.join(',') !== finish || !t.color.every(w => own.includes(w)) || own.filter(w => !want.has(w)).length > 1) continue;
      const past = this.db.all('SELECT price, at FROM prices WHERE shop = ? AND sku = ? AND currency = ? ORDER BY at', g.shop, g.sku, g.currency);
      const low = Math.min(g.price, ...past.filter(p => p.at >= since).map(p => p.price)), before = past.length > 1 ? past.at(-2).price : 0;
      out.push({ shop: g.shop, store: SHOPS[g.shop], sku: g.sku, handle: g.handle, name: g.name, color: g.color, hex: g.hex, size: g.size, form: g.form, price: g.price, full: g.full, currency: g.currency, available: g.available, link: g.link, picture: g.picture, origin: g.origin || '', seen: g.seen, rating: g.rating || 0, ratings: g.ratings || 0, brand: g.shop === 'amazon' ? g.note : SHOPS[g.shop],
        each: Math.round(g.price / g.size * 1000 * 100) / 100, off: g.full > g.price ? Math.round((1 - g.price / g.full) * 100) : 0, lowest: past.length > 1 && g.price <= low, drop: before > g.price ? Math.round((before - g.price) * 100) / 100 : 0 });
    }
    return out.sort((a, b) => b.available - a.available || a.each - b.each);
  },
  /** The same filament from the same maker, saved from Amazon: Polymaker sells on Amazon too. */
  amazonTwins(shop, sku) {
    const g = this.db.get("SELECT * FROM goods WHERE shop = ? AND sku = ? AND kind = 'filament'", String(shop), String(sku));
    if (!g || g.shop === 'amazon') return [];
    const maker = g.shop === 'polymaker' ? /polymaker|polyterra|polylite|panchroma|polymax|fiberon/i : /bambu/i, t = readHunt(`${g.material} ${g.name} ${g.color}`);
    const rows = this.db.all("SELECT * FROM goods WHERE shop = 'amazon' AND gone = 0 AND kind = 'filament' AND family = ?", g.family).filter(a => maker.test(`${a.note} ${a.name}`));
    return this.offersFor(t, rows).sort((a, b) => Math.abs(a.size - g.size) - Math.abs(b.size - g.size) || b.available - a.available).slice(0, 3)
      .map(o => ({ sku: o.sku, name: o.name, color: o.color, size: o.size, price: o.price, currency: o.currency, available: o.available, link: o.link }));
  },
  /** Puts the cheapest kilogram of a filament that is in stock right now on the shopping list; a spool of 1 kg or less when there is one. */
  wantBest(text, count = 1) {
    const t = readHunt(String(text || '').slice(0, 120));
    if (!t.family) throw new UserError('Say which filament, for example PETG Black.');
    const offers = this.offersFor(t).filter(o => o.available), pick = offers.find(o => o.size <= 1000) || offers[0];
    if (!pick) throw new UserError(`No shop has ${String(text).trim()} in stock right now. Look out for it under Deals to hear when it is back.`, { status: 404 });
    this.wantGoods(pick.shop, pick.sku, Math.max(1, Math.min(20, Math.round(Number(count)) || 1)));
    return { name: `${pick.name} ${pick.color}`.trim(), store: pick.store, price: pick.price, currency: pick.currency };
  },
  /** The deals page: each filament you want with its best price, and what is on sale in the materials you print with. */
  dealsView() {
    const families = new Map(), rows = this.db.all("SELECT * FROM goods WHERE gone = 0 AND kind = 'filament' AND size > 0 AND price > 0");
    for (const g of rows) (families.get(g.family) || families.set(g.family, []).get(g.family)).push(g);
    const targets = this.dealTargets().map(t => {
      const offers = this.offersFor(t, families.get(t.family) || []), best = offers.find(o => o.available) || null, currency = best?.currency;
      return { key: t.key, title: t.title, family: t.family, from: [...t.from], hex: t.hex || offers.find(o => o.hex)?.hex || '', hunt: t.hunt || null, most: t.most || 0,
        best, offers: offers.filter(o => !currency || o.currency === currency).slice(0, 6), shops: [...new Set(offers.map(o => o.shop))], under: !!(best && t.most && best.each <= t.most) };
    });
    // On sale now, in the materials you have or use. Everything when nothing is known yet.
    const mine = new Set([...this.db.all('SELECT material, name FROM spools'), ...this.db.all('SELECT material, name FROM uses WHERE at > ?', Date.now() - 90 * DAY)].map(s => materialOf(`${s.material} ${s.name}`)[1]).filter(Boolean));
    const seen = new Set(), sales = rows.filter(g => g.available && g.full > g.price && (!mine.size || mine.has(g.family)))
      .map(g => ({ shop: g.shop, store: SHOPS[g.shop], sku: g.sku, handle: g.handle, name: g.name, color: g.color, hex: g.hex, size: g.size, price: g.price, full: g.full, currency: g.currency, picture: g.picture, link: g.link, off: Math.round((1 - g.price / g.full) * 100), each: Math.round(g.price / g.size * 1000 * 100) / 100 }))
      .sort((a, b) => b.off - a.off || a.each - b.each).filter(g => { const k = `${g.shop}/${g.handle}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
    return { targets: targets.sort((a, b) => b.under - a.under || (b.best?.off || 0) - (a.best?.off || 0) || a.title.localeCompare(b.title)), sales, mine: [...mine], ai: this.scout.view() };
  },
  /** Once a day, from 9 in the morning (server time): fresh shop prices, Amazon through the AI when that is on, then one summary of the best price for each filament you want. */
  async dailyDeals(now = new Date()) {
    const read = k => JSON.parse(this.db.get('SELECT value FROM settings WHERE key = ?', k)?.value || 'null'), put = (k, v) => this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v));
    const day = now.toDateString();
    if (now.getHours() < (this.prefs.dealHour ?? 9) || read('dealday') === day) return null;
    put('dealday', day);
    if (this.catalog.busy) await this.catalog.busy.catch(() => {}); else if (this.catalog.get && this.catalog.stale()) await this.catalog.refresh().catch(() => {});
    const targets = this.dealTargets();
    if (!targets.length) return null;
    const ai = this.scout.view();
    if (ai.ready && ai.daily) await (this.scout.busy || this.scout.start(targets)).catch(() => {});
    const before = read('dealbest') || {}, best = {}, lines = [];
    for (const t of this.dealsView().targets) {
      if (!t.best) continue;
      const b = t.best, was = before[t.key];
      best[t.key] = b.each;
      lines.push(`${t.title}: ${b.price.toFixed(2)} ${b.currency} at ${b.store}${b.form === 'refill' ? ' (refill)' : ''}${b.off ? `, ${b.off}% off` : ''}${was && b.each < was - 0.005 ? `, down from ${was.toFixed(2)}/kg` : ''}${t.under ? ', under your price' : ''}`);
    }
    put('dealbest', best);
    if (!lines.length) return null;
    const cheaper = lines.filter(l => /down from|under your price|% off/.test(l)).length;
    this.emit('alert', 'deals', cheaper ? `Filament deals today: ${cheaper} worth a look` : 'Filament prices today', lines.slice(0, 6).join('\n'), null);
    return lines;
  },
  /** After new prices: tells you once when something you look out for is at or under your price. */
  tellDeals() {
    for (const t of this.dealTargets()) {
      if (!t.hunt || !t.most) continue;
      const best = this.offersFor(t).find(o => o.available);
      const h = this.db.get('SELECT told FROM hunts WHERE id = ?', t.hunt);
      if (!best || best.each > t.most || (h.told && best.each >= h.told)) continue;
      this.db.run('UPDATE hunts SET told = ? WHERE id = ?', best.each, t.hunt);
      this.emit('alert', 'care', `${t.title} is ${best.each.toFixed(2)} a kilogram`, `${best.name}${best.color ? ` ${best.color}` : ''} at ${best.store}: ${best.price.toFixed(2)} ${best.currency}${best.off ? `, ${best.off}% off` : ''}.`, null);
    }
  },
};
