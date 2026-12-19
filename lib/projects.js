// Projects: things made of several prints, counted until enough good ones exist. Also deadlines and starts at a set time.
// Mixed into the Manager.
import { baseName, printOptions } from './models.js';
import { UserError } from './errors.js';
import { costs, priced } from '../public/cost.js';

const DAY = 86400000, LATE_MS = 10 * 60000;
const short = (v, max) => String(v ?? '').trim().slice(0, max);
const amount = (v, max, what) => { v = v === '' || v === null || v === undefined ? 0 : Number(v); if (!(v >= 0 && v <= max)) throw new UserError(`Check ${what}.`); return v; };
/** A moment as milliseconds, or null for no deadline. */
export const dueOf = v => {
  if (v === null || v === undefined || v === '') return null;
  if (!Number.isInteger(v) || v < 1.5e12 || v > 5e12) throw new UserError('Check the deadline.');
  return v;
};
const LIVE = `'queued', 'sending', 'sent', 'starting', 'printing'`;

export const projects = {
  saveProject(b, id) {
    const name = short(b.name, 80);
    if (!name) throw new UserError('Give the project a name.');
    const v = [name, short(b.customer, 80), short(b.note, 500), dueOf(b.due), amount(b.minutes, 100000, 'your working time'), amount(b.extra, 1e6, 'the extra costs')];
    if (id) { this.row('projects', id, 'project'); this.db.run('UPDATE projects SET name = ?, customer = ?, note = ?, due = ?, minutes = ?, extra = ? WHERE id = ?', ...v, id); }
    else id = Number(this.db.run('INSERT INTO projects (name, customer, note, due, minutes, extra, created) VALUES (?, ?, ?, ?, ?, ?, ?)', ...v, Date.now()).lastInsertRowid);
    this.changed();
    return id;
  },
  closeProject(id, closed) {
    this.row('projects', id, 'project');
    this.db.run('UPDATE projects SET closed = ? WHERE id = ?', closed ? Date.now() : null, id);
    if (closed) this.db.run('DELETE FROM waiting WHERE part_id IN (SELECT id FROM parts WHERE project_id = ?)', id);
    this.changed();
  },
  /** The prints themselves stay in the history. */
  deleteProject(id) { this.db.run('DELETE FROM projects WHERE id = ?', id); this.changed(); },

  savePart(projectId, b, id) {
    const need = Number(b.need);
    if (!Number.isInteger(need) || need < 1 || need > 500) throw new UserError('Choose between 1 and 500 prints.');
    if (id) { this.row('parts', id, 'part'); this.db.run('UPDATE parts SET need = ? WHERE id = ?', need, id); } else {
      this.row('projects', projectId, 'project');
      const f = this.file(b.fileId);
      if (!f.meta.plates.some(p => p.index === b.plate)) throw new UserError('That plate is not in this file.');
      if (this.db.get('SELECT 1 FROM parts WHERE project_id = ? AND file_id = ? AND plate = ?', projectId, f.id, b.plate)) throw new UserError('That plate is already in this project. Change how many it needs instead.');
      this.db.run('INSERT INTO parts (project_id, file_id, name, plate, need) VALUES (?, ?, ?, ?, ?)', projectId, f.id, baseName(f.name), b.plate, need);
    }
    this.changed();
  },
  deletePart(id) { this.db.run('DELETE FROM parts WHERE id = ?', id); this.changed(); },

  /** How many of each part are good, on their way, or still to be queued. A failed print simply leaves one more to do. */
  partList(projectId) {
    return this.db.all(`SELECT p.*,
      (SELECT COUNT(*) FROM jobs WHERE part_id = p.id AND status = 'done') AS done,
      (SELECT COUNT(*) FROM jobs WHERE part_id = p.id AND status = 'failed') AS failed,
      (SELECT COUNT(*) FROM jobs WHERE part_id = p.id AND status IN (${LIVE})) + (SELECT COALESCE(SUM(copies), 0) FROM waiting WHERE part_id = p.id) AS going
      FROM parts p WHERE project_id = ? ORDER BY id`, projectId).map(p => ({ ...p, left: Math.max(0, p.need - p.done - p.going) }));
  },
  /** Puts everything that is still missing in the shared queue. Returns how many prints that was. */
  queueProject(id) {
    const pr = this.row('projects', id, 'project');
    if (pr.closed) throw new UserError('Open the project again first.', { status: 409 });
    let n = 0;
    for (const p of this.partList(id)) {
      if (!p.file_id) continue;
      for (let left = p.left; left > 0; left -= 50) { this.addWaiting({ fileId: p.file_id, plate: p.plate, copies: Math.min(50, left), note: pr.name, due: pr.due }, p.id); n += Math.min(50, left); }
    }
    return n;
  },
  projectList() {
    return this.db.all('SELECT * FROM projects ORDER BY closed IS NOT NULL, due IS NULL, due, id DESC').map(p => ({ ...p, quote: p.quote ? JSON.parse(p.quote) : null, parts: this.partList(p.id),
      spent: this.db.all('SELECT * FROM jobs WHERE ended IS NOT NULL AND part_id IN (SELECT id FROM parts WHERE project_id = ?)', p.id).reduce((a, j) => a + (this.costOf(j) || 0), 0) }));
  },

  // ---- costs
  /** Grams used from each spool of a print, when the app knows where its filament came from. */
  costAtEnd(j, seconds, grams, uses, wh) {
    if (!priced(this.prefs) && !(wh && this.prefs.kwh > 0) && !uses.some(u => u.spool?.price > 0)) return null;
    const known = uses.filter(u => u.spool?.price > 0), rest = Math.max(0, grams - known.reduce((a, u) => a + u.grams, 0));
    return costs(this.pricesFor(Date.now() - seconds * 1000, Date.now()), { grams: rest, seconds, printer: j.printer_id, wh }).total + known.reduce((a, u) => a + u.grams / u.spool.total * u.spool.price, 0);
  },
  /** What an ended print cost: as recorded then, or worked out with today's prices for older ones. */
  costOf(j) {
    if (j.cost !== null && j.cost !== undefined) return j.cost;
    if (!j.ended || !priced(this.prefs)) return null;
    return costs(this.prefs, { grams: (j.grams || 0) * j.progress / 100, seconds: (j.ended - (j.started ?? j.ended)) / 1000, printer: j.printer_id, wh: j.energy ?? undefined }).total;
  },

  // ---- starting at a set time
  /** What a printer looked like when someone confirmed its bed. If this changes, that promise no longer counts. */
  looks(id) { const s = this.drivers.get(id).status; return JSON.stringify([s.state, s.jobName || '', (s.slots || []).map(x => [x.id, x.type, x.color])]); },
  planJob(id, { at, mapping, confirm, options }) {
    const now = Date.now();
    if (!Number.isInteger(at) || at < now + 60000 || at > now + 2 * DAY) throw new UserError('Choose a time within the next two days.');
    const { j, p, model } = this.checkStart(id, { mapping, confirm });
    if (!model.remoteStart) throw new UserError(`${model.name} prints are started on the printer's own screen.`, { status: 409 });
    if (this.db.get('SELECT 1 FROM jobs WHERE printer_id = ? AND start_at IS NOT NULL AND id <> ?', p.id, id)) throw new UserError(`${p.name} already has a print set to start later.`, { status: 409 });
    this.db.run(`UPDATE jobs SET start_at = ?, start_with = ?, note = '' WHERE id = ?`, at, JSON.stringify({ mapping, confirm, options: printOptions(options), made: now, looks: this.looks(p.id) }), j.id);
    this.changed();
  },
  unplanJob(id, note = '') { this.job(id); this.db.run(`UPDATE jobs SET start_at = NULL, start_with = '', note = ? WHERE id = ?`, note, id); this.changed(); },
  async runPlanned(now = Date.now()) {
    for (const j of this.db.all(`SELECT * FROM jobs WHERE status = 'queued' AND start_at <= ?`, now)) {
      const p = this.printer(j.printer_id), w = JSON.parse(j.start_with || '{}');
      let why = '';
      if (now - j.start_at > LATE_MS) why = 'Print Bench was not running at that time.';
      else if (this.looks(p.id) !== w.looks || this.db.get(`SELECT 1 FROM events WHERE printer_id = ? AND at > ? AND state IN ('preparing', 'printing', 'paused')`, p.id, w.made)
        || this.db.get('SELECT 1 FROM jobs WHERE printer_id = ? AND started > ?', p.id, w.made)) why = 'The printer was used, or its filament changed, after you checked the bed.';
      this.unplanJob(j.id);
      if (!why) {
        try { await this.startJob(j.id, w); why = this.job(j.id).status === 'queued' ? this.job(j.id).note : ''; } catch (e) { why = e.message; }
        if (!why) continue;
      }
      this.unplanJob(j.id, `Did not start as planned. ${why}`);
      this.emit('alert', 'problem', `${p.name} did not start its planned print`, `${j.name}. ${why}`, p.id);
    }
  },
};
