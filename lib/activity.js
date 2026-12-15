// A short log of what each printer has been doing. Mixed into the Manager.
import { baseName } from './models.js';

const KEEP = 200, SETTLE_MS = 30000;

export const activity = {
  /** Called with every report. Writes a line only when the printer's state really changed. */
  logState(id, s, now = Date.now()) {
    this.marks ??= new Map();
    let m = this.marks.get(id);
    if (!m) {
      const last = this.db.get('SELECT state, why, at FROM events WHERE printer_id = ? ORDER BY id DESC LIMIT 1', id);
      this.marks.set(id, m = { state: last?.state, why: last?.why, at: last?.at ?? null, from: now, met: false });
    }
    if (s.online) m.met = true;
    else if (!m.met && now - m.from < SETTLE_MS) return; // still connecting after a start, not news
    // Steps within a print are too many to keep. Why it is paused, or busy without printing, matters.
    const state = s.online ? (s.working ? 'working' : s.state) : 'offline', why = s.working || state === 'paused' ? s.doing || '' : state === 'error' ? s.errors?.[0] || '' : '';
    if (state === m.state && why === m.why) return;
    const at = state === m.state ? m.at : now; // a reason that arrives later does not restart the clock
    Object.assign(m, { state, why, at });
    const name = ['preparing', 'printing', 'paused', 'finished', 'failed', 'cancelled'].includes(state) ? baseName(s.jobName) : '';
    this.db.run('INSERT INTO events (printer_id, at, state, why, name) VALUES (?, ?, ?, ?, ?)', id, now, state, why.slice(0, 200), name.slice(0, 150));
    this.db.run('DELETE FROM events WHERE printer_id = ? AND id NOT IN (SELECT id FROM events WHERE printer_id = ? ORDER BY id DESC LIMIT ?)', id, id, KEEP);
  },
  /** When the current state began, or null if that is not known yet. */
  since(id) { return this.marks?.get(id)?.at ?? null; },
  recentActivity(id) { this.printer(id); return this.db.all('SELECT at, state, why, name FROM events WHERE printer_id = ? ORDER BY id DESC LIMIT 60', id); },
};
