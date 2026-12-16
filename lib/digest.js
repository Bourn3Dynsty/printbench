// Two quiet helpers. An evening summary: what printed today, what failed and why, filament and cost, what is next.
// And a damp AMS warning: filament that takes up water (PETG, nylon, TPU, PC, PVA) sitting in a damp AMS for half an hour. Mixed into the Manager.

const THIRSTY = /^(PETG|PCTG|PET|PA|PAHT|PPA|PA\d+|PC|TPU|TPE|PVA|BVOH|PPS)/i;
const DRY = { PETG: '65 °C for 8 h', PCTG: '65 °C for 8 h', PET: '65 °C for 8 h', TPU: '55 °C for 8 h', TPE: '55 °C for 8 h', PC: '80 °C for 8 h', PVA: '55 °C for 8 h', BVOH: '55 °C for 8 h', PPS: '80 °C for 8 h' };
const dryFor = m => DRY[String(m).toUpperCase()] || (/^(PA|PAHT|PPA)/i.test(m) ? '80 °C for 12 h' : '65 °C for 8 h');
/** Damp, on either scale the printers use: a level from 1 to 5, or a percentage. */
export const damp = v => (v > 0 && v <= 5 ? v >= 4 : v >= 45);
const hours = s => { const m = Math.round(s / 60000), h = Math.floor(m / 60); return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };

export const digest = {
  /** Once a day, at the hour set (9 in the evening unless changed), when something printed today or is waiting. */
  dailyDigest(now = new Date()) {
    const key = 'digestday', day = now.toDateString();
    if (now.getHours() < (this.prefs.digestHour ?? 21) || this.db.get('SELECT value FROM settings WHERE key = ?', key)?.value === JSON.stringify(day)) return null;
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(day));
    const from = new Date(now); from.setHours(0, 0, 0, 0);
    const jobs = this.db.all('SELECT j.*, p.name AS printer FROM jobs j JOIN printers p ON p.id = j.printer_id WHERE j.ended >= ? AND j.ended <= ?', from.getTime(), now.getTime());
    const queued = this.db.all("SELECT j.name, p.name AS printer FROM jobs j LEFT JOIN printers p ON p.id = j.printer_id WHERE j.status = 'queued' ORDER BY j.position LIMIT 3");
    if (!jobs.length && !queued.length) return null;
    const done = jobs.filter(j => j.status === 'done'), failed = jobs.filter(j => j.status === 'failed');
    const ms = jobs.reduce((a, j) => a + Math.max(0, (j.ended || 0) - (j.started || j.ended || 0)), 0);
    const grams = jobs.reduce((a, j) => a + (j.materials ? JSON.parse(j.materials).reduce((b, [, g]) => b + (Number(g) || 0), 0) : 0), 0);
    const cost = jobs.reduce((a, j) => a + (Number(j.cost) || 0), 0);
    const lines = [
      jobs.length ? `${done.length} finished${failed.length ? `, ${failed.length} failed` : ''}${jobs.length > done.length + failed.length ? `, ${jobs.length - done.length - failed.length} cancelled` : ''}. ${hours(ms)} printing${grams ? `, ${Math.round(grams)} g of filament` : ''}${cost ? `, about ${this.prefs.currency || '$'}${cost.toFixed(2)}` : ''}.` : 'Nothing printed today.',
      failed.length > 0 && `Failed: ${failed.slice(0, 3).map(j => `${j.name} on ${j.printer}${j.reason ? ` (${j.reason})` : ''}`).join('; ')}.`,
      queued.length > 0 && `Next: ${queued.map(j => `${j.name}${j.printer ? ` on ${j.printer}` : ''}`).join(', ')}.`,
    ].filter(Boolean);
    const due = this.careList?.().filter(c => c.due).slice(0, 2) || [];
    if (due.length) lines.push(`Maintenance due: ${due.map(c => `${c.name} on ${this.printer(c.printer_id).name}`).join(', ')}.`);
    const text = lines.join(' ');
    this.emit('alert', 'digest', 'Today on your printers', text, null);
    return text;
  },
  /** A damp AMS with thirsty filament in it, for half an hour: say once a day per AMS. */
  dampWatch(id, s, now = Date.now()) {
    const marks = (this.dampSeen ??= new Map());
    (s.humidity || []).forEach((v, unit) => {
      const k = `${id}:${unit}`, letter = String.fromCharCode(65 + unit);
      const thirsty = (s.slots || []).filter(x => x.type && THIRSTY.test(x.type) && new RegExp(`^${letter}\\d$`).test(x.label));
      if (!damp(v) || !thirsty.length) { const m = marks.get(k); if (m) m.since = 0; return; }
      const m = marks.get(k) || marks.set(k, { since: 0, told: 0 }).get(k);
      m.since ||= now;
      if (now - m.since < 30 * 60000 || now - m.told < 24 * 3600e3) return;
      m.told = now;
      const p = this.printer(id), level = v <= 5 ? `level ${v} of 5` : `${v}%`;
      this.emit('alert', 'care', `AMS ${letter} on ${p.name} is damp`, `It reads ${level}. ${thirsty.map(x => `${x.label} ${x.name || x.type}`).join(', ')} take${thirsty.length === 1 ? 's' : ''} up water, which makes stringing, popping and weak layers. Dry ${thirsty.length === 1 ? 'it' : 'them'} (${[...new Set(thirsty.map(x => `${x.type} ${dryFor(x.type)}`))].join(', ')}) and swap or dry the AMS desiccant.`, id);
    });
  },
};
