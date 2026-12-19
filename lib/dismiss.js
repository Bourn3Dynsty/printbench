// Dismissing what a printer complains about. A dismissed message is gone from the app, its widgets and lights until the
// printer drops it and raises it again later. Print Bench's own checks, such as those before a bed is cleared, still see it.
// Mixed into the Manager.
import { errorKey } from './fixer.js';
import { UserError } from './errors.js';

const AGAIN_MS = 10 * 60000; // printers drop and repeat the same message for a while: that is still the same one

export const dismiss = {
  /** key -> when the printer stopped showing it, or 0 while it still does. */
  hushOf(id) {
    this.hushed ??= new Map();
    if (!this.hushed.has(id)) this.hushed.set(id, new Map(this.db.all('SELECT key, gone FROM hushed WHERE printer_id = ?', id).map(x => [x.key, x.gone])));
    return this.hushed.get(id);
  },
  shownErrors(id, s) { const h = this.hushOf(id); return (s?.errors || []).filter(e => !h.has(errorKey(e))); },
  /** The status as people see it. */
  shownStatus(id, s) {
    if (!s?.errors?.length || !this.hushOf(id).size) return s;
    const errors = this.shownErrors(id, s);
    return { ...s, errors, hushed: s.errors.filter(e => !errors.includes(e)) };
  },
  /** With each report: a message that stayed away for a while and comes back is news again. */
  hushWatch(id, s) {
    const h = this.hushOf(id); if (!h.size || !s.online) return;
    const now = Date.now(), here = new Set((s.errors || []).map(errorKey));
    const put = (k, gone) => { h.set(k, gone); this.db.run('UPDATE hushed SET gone = ? WHERE printer_id = ? AND key = ?', gone, id, k); };
    for (const [k, gone] of h) {
      if (!here.has(k)) { if (!gone) put(k, now); else if (now - gone > 30 * 864e5) this.unhush(id, k); }
      else if (gone) { if (now - gone > AGAIN_MS) this.unhush(id, k); else put(k, 0); }
    }
  },
  unhush(id, k) { this.hushOf(id).delete(k); this.db.run('DELETE FROM hushed WHERE printer_id = ? AND key = ?', id, k); },
  /** Dismisses one message, or all of them without error. on: false brings them back. Returns whether the printer dropped it too. */
  async dismissErrors(id, { error, on = true } = {}) {
    const p = this.printer(id), d = this.driver(p.id), s = d.status, all = s.errors || [], list = error === undefined ? all : all.filter(e => errorKey(e) === errorKey(error));
    if (!list.length) { if (error === undefined) return { cleared: false }; throw new UserError('The printer no longer reports that.', { status: 404 }); }
    const h = this.hushOf(p.id);
    for (const k of new Set(list.map(errorKey))) {
      if (!on) this.unhush(p.id, k);
      else if (!h.has(k)) { h.set(k, 0); this.db.run('INSERT INTO hushed (printer_id, key, at, gone) VALUES (?, ?, ?, 0)', p.id, k, Date.now()); }
    }
    this.changed(); this.wledWatch(p.id, s);
    // A print error (two groups in its code) can be cleared on the printer too. Its other alerts go when their cause does.
    let cleared = false;
    if (on && s.canClear && list.some(e => /(^|[^0-9A-F_])[0-9A-F]{4}_[0-9A-F]{4}(?![0-9A-F_])/.test(e))) try { await d.clearError(); cleared = true; } catch { /* it stays on the printer's screen */ }
    return { cleared };
  },
};
