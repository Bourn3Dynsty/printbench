// Running the workshop: the shared queue, maintenance, folders, why prints failed, and recent temperatures.
// Mixed into the Manager.
import { baseName } from './models.js';
import { UserError } from './errors.js';
import { dueOf } from './projects.js';

export const REASONS = ['Came off the bed', 'Spaghetti', 'Clogged nozzle', 'Ran out of filament', 'Shifted layers', 'Poor quality', 'Power or network', 'Wrong file or settings', 'Changed my mind', 'Other'];
const SAMPLE_MS = 10000, KEEP = 360; // an hour of temperatures
const DAY = 86400000;
const short = (v, max) => String(v ?? '').trim().slice(0, max);
const copiesOf = n => { if (!Number.isInteger(n) || n < 1 || n > 50) throw new UserError('Choose between 1 and 50 copies.'); return n; };

export const workshop = {
  startClocks() {
    this.temps = new Map();
    this.clocks = [setInterval(() => this.sample(), SAMPLE_MS).unref(), setInterval(() => this.remindCare(), 5 * 60000).unref(), setInterval(() => { try { this.remindDay(); } catch (e) { console.error(e.message); } }, 5 * 60000).unref(),
      setInterval(() => this.runPlanned().catch(e => console.error(e.message)), 10000).unref(), setInterval(() => this.filmTick().catch(e => console.error(e.message)), 10000).unref(),
      setInterval(() => this.sweepDownloads().catch(e => console.error(e.message)), 4000).unref(),
      setInterval(() => this.sweepInbox().catch(e => console.error(e.message)), 4000).unref(),
      setInterval(() => this.spoolmanTick(), 60000).unref(),
      ...[['eyeTick', 5000], ['clearTick', 5000], ['orderTick', 60000], ['updateTick', 5000], ['dryTick', 60000], ['learnTick', 10000]].map(([what, ms]) => setInterval(() => this[what]().catch(e => console.error(e.message)), ms).unref()),
      setInterval(() => this.tidyTests(), 36e5).unref(),
      setInterval(() => this.detectTick().catch(e => console.error(e.message)), 5000).unref()];
  },
  stopClocks() { for (const c of this.clocks) clearInterval(c); },

  // ---- temperatures
  sample(now = Date.now()) {
    for (const [id, d] of this.drivers) {
      const s = d.status, list = this.temps.get(id) || [], r = t => (t ? Math.round(t.temp) : null);
      list.push(s.online && s.nozzles ? [now, r(s.nozzles[s.tool] || s.nozzles[0]), r(s.bed), r(s.chamber)] : [now, null, null, null]);
      this.temps.set(id, list.slice(-KEEP));
    }
    for (const id of this.temps.keys()) if (!this.drivers.has(id)) this.temps.delete(id);
  },
  recentTemps(id) { this.printer(id); return this.temps.get(id) || []; },

  // ---- the shared queue: prints that can go to any printer that fits
  addWaiting({ fileId, plate, copies = 1, note, due, tag }, part = null, by = null) {
    const f = this.file(fileId);
    if (!f.meta.plates.some(x => x.index === plate)) throw new UserError('That plate is not in this file.');
    copiesOf(copies);
    const pos = this.db.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM waiting').n;
    this.db.run('INSERT INTO waiting (file_id, plate, copies, position, note, created, due, part_id, tag, approved, asked, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      fileId, plate, copies, pos, short(note, 200), Date.now(), dueOf(due), part, short(tag, 20), by ? 0 : 1, by?.name || '', by?.id ?? null);
    this.changed();
    return f;
  },

  // ---- requests: prints from someone who may not start them. They stay apart from the queue until someone says yes.
  ask(b, by) {
    if (this.db.get('SELECT COUNT(*) AS n FROM waiting WHERE approved = 0 AND user_id = ?', by.id).n >= 50) throw new UserError('You already have 50 requests waiting.', { status: 409 });
    const f = this.addWaiting({ ...b, tag: '' }, null, by);
    this.emit('alert', 'ask', `${by.name} asks for a print`, `${baseName(f.name)}${b.copies > 1 ? `, ${b.copies} copies` : ''}`, null);
  },
  answerAsk(id, { yes, answer }) {
    if (this.row('waiting', id, 'request').approved === 1) throw new UserError('This was already approved.', { status: 409 });
    const last = this.db.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM waiting').n;
    this.db.run('UPDATE waiting SET approved = ?, answer = ?, position = ? WHERE id = ?', yes === true ? 1 : -1, short(answer, 200), last, id);
    this.changed();
  },
  /** userId is set when someone may only take back their own. */
  removeAsk(id, userId = null) {
    const w = this.row('waiting', id, 'request');
    if (w.approved === 1 || (userId !== null && w.user_id !== userId)) throw new UserError('Only your own requests can be taken back, before they are approved.', { status: 403 });
    this.removeWaiting(id);
  },

  editWaiting(id, { copies, note, due, tag }) {
    this.row('waiting', id, 'queue item');
    this.db.run('UPDATE waiting SET copies = ?, note = ?, due = ?, tag = ? WHERE id = ?', copiesOf(copies), short(note, 200), dueOf(due), short(tag, 20), id);
    this.changed();
  },
  removeWaiting(id) { this.db.run('DELETE FROM waiting WHERE id = ?', id); this.changed(); },
  moveWaiting(id, dir) {
    const w = this.row('waiting', id, 'queue item'), up = dir < 0;
    const other = this.db.get(`SELECT * FROM waiting WHERE approved = 1 AND position ${up ? '<' : '>'} ? ORDER BY position ${up ? 'DESC' : 'ASC'} LIMIT 1`, w.position);
    if (!other) return;
    this.db.run('UPDATE waiting SET position = ? WHERE id = ?', other.position, w.id);
    this.db.run('UPDATE waiting SET position = ? WHERE id = ?', w.position, other.id);
    this.changed();
  },
  /** Earliest deadline first. Prints without one keep their order behind the rest. */
  sortWaiting() {
    this.db.all('SELECT id FROM waiting WHERE approved = 1 ORDER BY due IS NULL, due, position').forEach((w, i) => this.db.run('UPDATE waiting SET position = ? WHERE id = ?', i + 1, w.id));
    this.changed();
  },
  /** Gives one copy to a printer, first in its queue. Nothing starts until someone confirms it there. */
  assignWaiting(id, printerId) {
    const w = this.row('waiting', id, 'queue item'), p = this.printer(printerId);
    if (p.is_out) throw new UserError(`${p.name} is out of service.`, { status: 409 });
    if (w.approved !== 1) throw new UserError('This has not been approved yet.', { status: 409 });
    if (w.tag && !p.tags.toLowerCase().split(',').includes(w.tag.toLowerCase())) throw new UserError(`This is only for printers tagged ${w.tag}.`, { status: 409 });
    const job = this.enqueue({ fileId: w.file_id, printerId: p.id, plate: w.plate, copies: 1, front: true, due: w.due, part: w.part_id, asked: w.asked, friend: w.friend_id, only: w.only, orderLine: w.order_line });
    if (w.copies > 1) this.db.run('UPDATE waiting SET copies = copies - 1 WHERE id = ?', id);
    else this.db.run('DELETE FROM waiting WHERE id = ?', id);
    this.changed();
    return job;
  },
  /** Starts one copy on each of several printers. Each bed is confirmed by itself, and a printer that can't start is left as it was. */
  startMany({ fileId, plate, printers }, who = '') {
    if (!Array.isArray(printers) || !printers.length || printers.length > 50 || new Set(printers.map(x => x?.id)).size !== printers.length) throw new UserError('Choose the printers.');
    const list = printers.map(x => ({ ...x, p: this.printer(x?.id) })), started = [], failed = [];
    for (const { p, mapping, bed } of list) {
      let job = 0;
      try {
        job = this.enqueue({ fileId, printerId: p.id, plate, front: true });
        this.startJob(job, { mapping, confirm: bed === true ? ['bed'] : [] }).catch(e => console.error(e.message));
        this.db.run('UPDATE jobs SET who = ? WHERE id = ?', who, job);
        started.push(p.name);
      } catch (e) {
        if (job) this.db.run('DELETE FROM jobs WHERE id = ?', job);
        if (!(e instanceof UserError)) throw e;
        failed.push({ name: p.name, error: e.message });
      }
    }
    this.changed();
    return { started, failed };
  },
  /** The other way: a job that has not been sent goes back to the front of the shared queue. */
  releaseJob(id) {
    const j = this.job(id);
    if (j.status !== 'queued' || !j.file_id) throw new UserError('Only a print that has not been sent can go back.', { status: 409 });
    const same = this.db.get('SELECT id FROM waiting WHERE file_id = ? AND plate = ? AND part_id IS ? AND due IS ? AND asked = ? AND only = ? AND order_line IS ? AND approved = 1 AND copies < 50 ORDER BY position LIMIT 1', j.file_id, j.plate, j.part_id, j.due, j.asked, j.only, j.order_line);
    if (same) this.db.run('UPDATE waiting SET copies = copies + 1 WHERE id = ?', same.id); // back with the rest of its copies
    else {
      const pos = this.db.get('SELECT COALESCE(MIN(position), 0) - 1 AS n FROM waiting').n;
      this.db.run('INSERT INTO waiting (file_id, plate, copies, position, created, due, part_id, asked, only, order_line) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)', j.file_id, j.plate, pos, Date.now(), j.due, j.part_id, j.asked, j.only, j.order_line);
    }
    this.db.run('DELETE FROM jobs WHERE id = ?', id);
    this.changed();
  },

  /** A print in one printer's queue goes to another that can run the same file, first in line there. */
  handJob(id, printerId) {
    const j = this.job(id), p = this.printer(printerId);
    if (j.status !== 'queued' || !j.file_id) throw new UserError('Only a print that has not been sent can move.', { status: 409 });
    if (p.is_out) throw new UserError(`${p.name} is out of service.`, { status: 409 });
    const job = this.enqueue({ fileId: j.file_id, printerId: p.id, plate: j.plate, copies: 1, front: true, due: j.due, part: j.part_id, asked: j.asked, friend: j.friend_id, only: j.only, orderLine: j.order_line });
    this.db.run('DELETE FROM jobs WHERE id = ?', id); this.changed();
    return job;
  },

  // ---- files
  fileInto(id, folder) {
    this.file(id);
    this.db.run('UPDATE files SET folder = ? WHERE id = ?', short(folder, 40), id);
    this.files = null;
    this.changed();
  },

  // ---- history
  /** Corrects how an ended print went, and why. What it used is left as recorded. */
  judgeJob(id, { status, reason, remark }) {
    const j = this.job(id);
    if (!j.ended) throw new UserError('This print has not ended yet.', { status: 409 });
    if (!['done', 'failed', 'cancelled'].includes(status)) throw new UserError('Choose how the print went.');
    if (reason && !REASONS.includes(reason)) throw new UserError('Choose one of the listed reasons.');
    this.db.run('UPDATE jobs SET status = ?, reason = ?, remark = ? WHERE id = ?', status, status === 'done' ? '' : reason || '', short(remark, 300), id);
    this.changed();
  },

  // ---- out of service
  setOut(id, out, why) {
    this.printer(id);
    this.db.run('UPDATE printers SET is_out = ?, out_note = ? WHERE id = ?', out ? 1 : 0, out ? short(why, 120) : '', id);
    this.changed();
  },

  // ---- reserved for someone until a time
  /** Keeps a printer for one person. Others are asked before starting on it; it ends by itself. until 0 ends it now. */
  holdPrinter(id, { who, until, note } = {}, now = Date.now()) {
    this.printer(id);
    const end = Number(until) || 0;
    if (end && (end <= now || end > now + 14 * 864e5)) throw new UserError('Choose a time within the next two weeks.');
    if (end && !short(who, 40)) throw new UserError('Say who it is for.');
    this.db.run('UPDATE printers SET held_by = ?, held_until = ?, held_note = ? WHERE id = ?', end ? short(who, 40) : '', end, end ? short(note, 120) : '', id);
    this.changed();
  },
  /** Who the printer is kept for right now, or null. */
  heldOf(p, now = Date.now()) { return p.held_until > now ? { by: p.held_by, until: p.held_until, note: p.held_note } : null; },

  /** Words to sort printers by, such as a room or a nozzle size. A print can be kept for the printers with one. */
  setTags(id, list) {
    this.printer(id);
    const tags = [];
    for (const t of Array.isArray(list) ? list : []) { const v = short(String(t).split(/[, ]+/).join(' '), 20); if (v && !tags.some(x => x.toLowerCase() === v.toLowerCase())) tags.push(v); }
    if (tags.length > 10) throw new UserError('Ten tags is the most for one printer.');
    this.db.run('UPDATE printers SET tags = ? WHERE id = ?', tags.join(','), id);
    this.changed();
  },

  // ---- maintenance
  saveCare(b, id) {
    const name = short(b.name, 60), hours = Number(b.hours) || null, days = Number(b.days) || null, prints = Number(b.prints) || null, grams = Number(b.kg) ? Math.round(Number(b.kg) * 1000) : null;
    if (!name) throw new UserError('Say what needs doing.');
    if (!hours && !days && !prints && !grams) throw new UserError('Choose how often: after some print hours, days, prints or filament.');
    if ((hours && !(hours >= 1 && hours <= 10000)) || (days && !(Number.isInteger(days) && days >= 1 && days <= 3650)) || (prints && !(Number.isInteger(prints) && prints >= 1 && prints <= 100000)) || (grams && !(grams >= 100 && grams <= 1e6))) throw new UserError('Check how often this is needed.');
    if (id) { this.row('care', id, 'task'); this.db.run('UPDATE care SET name = ?, hours = ?, days = ?, prints = ?, grams = ?, told = 0 WHERE id = ?', name, hours, days, prints, grams, id); }
    else this.db.run('INSERT INTO care (printer_id, name, hours, days, prints, grams, since) VALUES (?, ?, ?, ?, ?, ?, ?)', this.printer(b.printerId).id, name, hours, days, prints, grams, Date.now());
    this.changed();
  },
  deleteCare(id) { this.db.run('DELETE FROM care WHERE id = ?', id); this.changed(); },
  careDone(id, note, part) {
    const c = this.row('care', id, 'task'), now = Date.now();
    if (part) { if (!(part.count > 0)) throw new UserError('Say how many.'); this.moveStock(part.id, -part.count); } // first, because it says so when there are too few
    this.db.run('INSERT INTO care_log (printer_id, name, note, at, used) VALUES (?, ?, ?, ?, ?)', c.printer_id, c.name, short(note, 200), now, this.hoursSince(c.printer_id, c.since, now));
    this.db.run('UPDATE care SET since = ?, told = 0 WHERE id = ?', now, id);
    this.changed();
  },
  /** Hours a printer spent printing since a moment, to one decimal so it doesn't change at every report. */
  hoursSince(printerId, since, now = Date.now()) {
    const ms = this.db.get(`SELECT COALESCE(SUM(MAX(0, COALESCE(ended, ?) - MAX(started, ?))), 0) AS ms FROM jobs
      WHERE printer_id = ? AND started IS NOT NULL AND COALESCE(ended, ?) > ? AND (ended IS NOT NULL OR status = 'printing')`, now, since, printerId, now, since).ms;
    return Math.round(ms / 360000) / 10;
  },
  /** Prints that ended on a printer since a moment, and the filament they used. */
  printsSince(printerId, since) {
    const r = this.db.get("SELECT COUNT(*) AS n, COALESCE(SUM(grams), 0) AS g FROM jobs WHERE printer_id = ? AND started >= ? AND ended IS NOT NULL AND status NOT IN ('queued', 'cancelled')", printerId, since);
    return { prints: r.n, grams: Math.round(r.g) };
  },
  careList(now = Date.now()) {
    return this.db.all('SELECT * FROM care ORDER BY printer_id, name').map(c => {
      const used = this.hoursSince(c.printer_id, c.since, now), left = [], done = c.prints || c.grams ? this.printsSince(c.printer_id, c.since) : { prints: 0, grams: 0 };
      if (c.hours) left.push(1 - used / c.hours);
      if (c.days) left.push(1 - (now - c.since) / (c.days * DAY));
      if (c.prints) left.push(1 - done.prints / c.prints);
      if (c.grams) left.push(1 - done.grams / c.grams);
      const part = Math.min(...left);
      return { id: c.id, printer_id: c.printer_id, name: c.name, hours: c.hours, days: c.days, prints: c.prints, grams: c.grams, since: c.since, used, printed: done.prints, spent: done.grams, part: Math.max(0, Math.round((1 - part) * 100)), due: part <= 0, told: c.told };
    });
  },
  remindCare() {
    for (const c of this.careList()) {
      if (!c.due || c.told) continue;
      this.db.run('UPDATE care SET told = 1 WHERE id = ?', c.id);
      this.emit('alert', 'care', `${this.printer(c.printer_id).name} is due for maintenance`, c.name, c.printer_id);
    }
  },

  /** What the workshop pages show, as part of the snapshot. */
  workshopView() {
    const names = new Map(this.fileList().map(f => [f.id, f.name]));
    const rows = this.db.all('SELECT * FROM waiting ORDER BY position').map(w => ({ ...w, name: baseName(names.get(w.file_id)) }));
    return {
      waiting: rows.filter(w => w.approved === 1),
      asks: rows.filter(w => w.approved !== 1),
      wishes: this.wishList(),
      friends: this.friendList(),
      care: this.careList().map(({ told, ...c }) => c),
      careLog: this.db.all('SELECT * FROM care_log ORDER BY at DESC LIMIT 50'),
      reasons: REASONS,
    };
  },
};
