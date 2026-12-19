// When each filament runs out, from what was used lately and what is waiting to be printed. Mixed into the Manager.
import { colorName } from '../public/match.js';

const DAY = 864e5, SOON = 10;
const kind = m => String(m || '').trim().toUpperCase();
const keyOf = (m, c) => `${kind(m)}|${colorName(c)}`;

export const forecast = {
  /** [{ key, material, color, hex, left, used (30 days), queued, days, short, spool }], soonest first. Only what is used or waited for. */
  forecastList(now = Date.now()) {
    const all = new Map(), of = (m, c) => { const key = keyOf(m, c); return all.get(key) || all.set(key, { key, material: kind(m), color: colorName(c), hex: c, left: 0, used: 0, queued: 0, since: now, spool: null }).get(key); };
    for (const s of this.db.all('SELECT * FROM spools ORDER BY remaining DESC, id')) { const x = of(s.material, s.color); x.left += s.remaining; x.spool ??= s.id; }
    for (const u of this.db.all('SELECT material, color, SUM(grams) AS grams, MIN(at) AS since FROM uses WHERE at > ? GROUP BY material, color', now - 30 * DAY)) { const x = of(u.material, u.color); x.used += u.grams; x.since = Math.min(x.since, u.since); }
    const files = new Map(this.fileList().map(f => [f.id, f]));
    const take = (fileId, plate, copies) => { for (const f of files.get(fileId)?.meta.plates.find(y => y.index === plate)?.filaments || []) { const x = all.get(keyOf(f.type, f.color)); if (x) x.queued += (f.grams || 0) * copies; } };
    for (const w of this.db.all('SELECT file_id, plate, copies FROM waiting WHERE approved = 1')) take(w.file_id, w.plate, w.copies);
    for (const j of this.db.all("SELECT file_id, plate FROM jobs WHERE status IN ('queued', 'sending', 'sent') AND file_id IS NOT NULL")) take(j.file_id, j.plate, 1);
    const out = [];
    for (const x of all.values()) {
      if (!x.spool || (!x.used && !x.queued)) continue;
      // A filament first used four days ago is counted over a week: one busy day says little about the next month.
      const pace = x.used / Math.min(30, Math.max(7, (now - x.since) / DAY)), after = x.left - x.queued;
      out.push({ key: x.key, material: x.material, color: x.color, hex: x.hex, left: Math.round(x.left), used: Math.round(x.used), queued: Math.round(x.queued), days: after <= 0 ? 0 : pace > 0 ? Math.round(after / pace) : null, short: x.left < x.queued, spool: x.spool });
    }
    return out.sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.key.localeCompare(b.key));
  },
  /** Once for each filament that is about to run out. Told again only after more of it was bought. */
  forecastWatch(now = Date.now()) {
    const told = JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'forecastTold'")?.value || '{}'), next = {}, news = [];
    for (const f of this.forecastList(now)) {
      if (f.days === null || f.days > SOON) continue;
      next[f.key] = told[f.key] || now;
      if (!told[f.key]) news.push(f);
    }
    if (JSON.stringify(next) !== JSON.stringify(told)) this.db.run("INSERT INTO settings (key, value) VALUES ('forecastTold', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
    if (news.length) this.emit('alert', 'care', news.length === 1 ? `${news[0].color} ${news[0].material} runs out soon` : `${news.length} filaments run out soon`, `${news.slice(0, 5).map(f => `${f.color} ${f.material}: ${f.short ? `${f.left} g left, and the queue needs ${f.queued} g` : `about ${f.days} ${f.days === 1 ? 'day' : 'days'}`}`).join('. ')}.`, null);
    return news;
  },
};
