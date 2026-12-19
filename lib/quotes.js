// Quotes for customers: what a project costs them, kept with the project. The page makes the sheet to print or send.
// Mixed into the Manager.
import { UserError } from './errors.js';
import { sums } from '../public/sums.js';

const short = (v, max) => String(v ?? '').trim().slice(0, max);
const BLANK = { name: '', address: '', contact: '', terms: '', taxName: 'Tax', tax: 0, days: 14 };
export const STATES = ['draft', 'sent', 'accepted', 'declined'];
const num = (v, max, what) => { const n = Number(v) || 0; if (!(n >= 0 && n <= max)) throw new UserError(`Check ${what}.`); return Math.round(n * 100) / 100; };

export const quotes = {
  setting(key, blank) { try { return { ...blank, ...JSON.parse(this.db.get('SELECT value FROM settings WHERE key = ?', key)?.value || '{}') }; } catch { return { ...blank }; } },
  keepSetting(key, v) { this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(v)); },
  business() { return this.setting('business', BLANK); },
  /** Numbered in the order they were made, starting again each year. A number is never used twice. */
  nextQuoteNo(now) {
    const last = this.setting('quoteNo', { year: 0, n: 0 }), year = new Date(now).getFullYear(), n = last.year === year ? last.n + 1 : 1;
    this.keepSetting('quoteNo', { year, n });
    return `${year}-${String(n).padStart(3, '0')}`;
  },
  saveQuote(id, b, now = Date.now()) {
    const p = this.row('projects', id, 'project'), old = p.quote ? JSON.parse(p.quote) : null;
    if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 60) throw new UserError('Put at least one line on the quote.');
    const lines = b.lines.map(l => {
      const text = short(l?.text, 160), count = Number(l?.count);
      if (!text) throw new UserError('Say what each line is for.');
      if (!(count > 0 && count <= 100000)) throw new UserError('Check the numbers on each line.');
      return { text, count: Math.round(count * 100) / 100, each: num(l.each, 1e7, 'the prices') };
    });
    const until = Number(b.until) || 0;
    if (until && !(until > 0 && until < now + 2 * 365 * 864e5)) throw new UserError('Check until when the quote is valid.');
    const tax = num(b.tax, 100, 'the tax'), off = num(b.off, 100, 'the discount');
    const q = { no: old?.no || this.nextQuoteNo(now), made: old?.made || now, changed: now, until, state: STATES.includes(b.state) ? b.state : old?.state || 'draft', to: short(b.to, 300), note: short(b.note, 1000), tax, off, currency: this.prefs.currency, lines };
    if (b.from) this.keepSetting('business', { name: short(b.from.name, 80), address: short(b.from.address, 300), contact: short(b.from.contact, 160), terms: short(b.from.terms, 600), taxName: short(b.from.taxName, 20) || 'Tax', tax, days: Math.max(1, Math.min(365, Math.round(Number(b.from.days) || 14))) });
    this.db.run('UPDATE projects SET quote = ? WHERE id = ?', JSON.stringify(q), id);
    this.changed();
    return { ...q, ...sums(q) };
  },
  markQuote(id, state) {
    const p = this.row('projects', id, 'project');
    if (!p.quote) throw new UserError('This project has no quote yet.', { status: 409 });
    if (!STATES.includes(state)) throw new UserError('Choose how the quote stands.');
    this.db.run('UPDATE projects SET quote = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(p.quote), state }), id);
    this.changed();
  },
  dropQuote(id) { this.row('projects', id, 'project'); this.db.run("UPDATE projects SET quote = '' WHERE id = ?", id); this.changed(); },
};
