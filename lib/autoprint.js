// Keeping the printers busy: what each free printer would print next, starting all of that in one go once you have
// checked the beds, and starting printers one after another so that several heated beds don't trip a breaker.
// Nothing ever starts without someone saying that bed is empty. Mixed into the Manager.
import { MODELS, READY, compareModel } from './models.js';
import { UserError } from './errors.js';

const KEY = 'stagger', WORDS = { on: false, minutes: 3 };
const family = t => String(t || '').toUpperCase().split(/[\s+-]/)[0];
const rgb = c => (/^#?[0-9a-f]{6}/i.test(c || '') ? [1, 3, 5].map(i => parseInt(String(c).replace(/^#?/, '#').slice(i, i + 2), 16)) : [128, 128, 128]);

/** The loaded slot for each filament of a plate: same material, nearest color. null when one is missing. */
export function matchSlots(filaments, slots) {
  const mapping = {}, use = [];
  for (const f of filaments) {
    const far = s => rgb(s.color).reduce((t, v, i) => t + (v - rgb(f.color)[i]) ** 2, 0);
    const best = slots.filter(s => s.type && family(s.type) === family(f.type)).sort((a, b) => far(a) - far(b))[0];
    if (!best) return { missing: f.type || 'the right filament' };
    mapping[f.id] = best.id; use.push(`${best.type} from ${best.label || `slot ${best.id}`}`);
  }
  return { mapping, use };
}

export const autoprint = {
  staggerConf() { try { return { ...WORDS, ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = '${KEY}'`)?.value || '{}') }; } catch { return { ...WORDS }; } },
  setStagger(b) {
    const c = this.staggerConf();
    if (typeof b.on === 'boolean') c.on = b.on;
    if (b.minutes !== undefined) { const m = Number(b.minutes); if (!Number.isInteger(m) || m < 1 || m > 30) throw new UserError('Choose between 1 and 30 minutes.'); c.minutes = m; }
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(c));
    this.changed();
  },

  /** What one printer would print next: its own queue first, then the first shared print that suits it. */
  nextFor(p) {
    const d = this.drivers.get(p.id), st = d?.status || {}, slots = (st.slots || []).filter(s => s.type);
    if (p.is_out) return { why: 'out of service' };
    if (!st.online) return { why: 'offline' };
    if (!READY.has(st.state) || st.working) return { why: 'busy' };
    if (this.db.get(`SELECT 1 FROM jobs WHERE printer_id = ? AND status IN ('sending', 'starting', 'printing')`, p.id) || this.busy.has(p.id)) return { why: 'getting another print' };
    if (!MODELS[p.model].remoteStart) return { why: 'starts prints on its own screen' };
    const broken = ['send', 'start'].find(x => !this.worksOn(p.id, x));
    if (broken) return { why: broken === 'send' ? 'did not take the file in the printer check' : 'did not start in the printer check' };
    const held = this.heldOf(p);
    if (held) return { why: `reserved for ${held.by}` };
    const plateOf = (fileId, n) => { try { return this.file(fileId).meta.plates.find(x => x.index === n) || null; } catch { return null; } };
    const fits = (f, plate) => f && plate && compareModel(p.model, f.meta.printerModel) === 'match' && (!st.nozzleDiameter || !plate.nozzle || st.nozzleDiameter === plate.nozzle);
    let skipped = '';
    const own = this.db.all(`SELECT * FROM jobs WHERE printer_id = ? AND status = 'queued' AND start_at IS NULL ORDER BY position, id`, p.id);
    for (const j of own.slice(0, 1)) { // its own queue keeps its order: the first one or nothing
      const f = j.file_id && this.file(j.file_id), plate = plateOf(j.file_id, j.plate), m = plate && matchSlots(plate.filaments, slots);
      if (fits(f, plate) && !m.missing) return { job: j.id, file: j.file_id, name: j.name, plate: j.plate, mapping: m.mapping, use: m.use.join(', '), seconds: plate.seconds || 0 };
      return { why: m?.missing ? `next print needs ${m.missing}` : 'its next print does not suit it' };
    }
    const tags = String(p.tags || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);
    for (const w of this.db.all('SELECT * FROM waiting WHERE approved = 1 ORDER BY position, id')) {
      if (w.tag && !tags.includes(w.tag.toLowerCase())) continue;
      let f; try { f = this.file(w.file_id); } catch { continue; }
      const plate = plateOf(w.file_id, w.plate);
      if (!fits(f, plate)) continue;
      const m = matchSlots(plate.filaments, slots);
      if (m.missing) { skipped ||= `the next print for it needs ${m.missing}`; continue; }
      return { waiting: w.id, file: w.file_id, name: f.name.replace(/\.(gcode\.3mf|gcode|3mf)$/i, ''), plate: w.plate, mapping: m.mapping, use: m.use.join(', '), seconds: plate.seconds || 0 };
    }
    return { why: skipped || 'nothing in the queue suits it' };
  },
  /** For the page: every printer, and what it would start. Shared prints are given out once each. */
  queuePlan() {
    const given = new Map(), out = [];
    for (const p of this.db.all('SELECT * FROM printers ORDER BY id')) {
      const n = this.nextFor(p);
      if (n.waiting) { // the same shared print goes to as many printers as it has copies
        const w = this.db.get('SELECT copies FROM waiting WHERE id = ?', n.waiting), used = given.get(n.waiting) || 0;
        if (used >= w.copies) { out.push({ id: p.id, why: 'the rest of the queue is already given out' }); continue; }
        given.set(n.waiting, used + 1);
      }
      out.push({ id: p.id, ...n });
    }
    return out;
  },
  /** Starts the next print on each printer whose bed someone said is empty. */
  startNext(ids, who = '') {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw new UserError('Tick the printers whose bed is empty.');
    const want = new Set(ids.map(Number)), started = [], failed = [];
    for (const x of this.queuePlan().filter(x => want.has(x.id))) {
      const p = this.printer(x.id);
      if (x.why) { failed.push({ name: p.name, error: `Not started: ${x.why}.` }); continue; }
      let job = x.job, made = false;
      try {
        if (!job) { job = this.assignWaiting(x.waiting, p.id); made = true; }
        this.db.run('UPDATE jobs SET who = ? WHERE id = ?', who, job);
        this.startJob(job, { mapping: x.mapping, confirm: ['bed'] }).catch(e => console.error(e.message));
        started.push(`${p.name}: ${x.name}`);
      } catch (e) {
        if (made) this.releaseJob(job);
        if (!(e instanceof UserError)) throw e;
        failed.push({ name: p.name, error: e.message });
      }
    }
    this.changed();
    return { started, failed };
  },

  /** With staggered starts on, a print waits until the last printer started has had time to heat its bed. */
  async waitTurn(jobId) {
    const c = this.staggerConf();
    if (!c.on) return;
    const now = Date.now(), at = Math.max(now, (this.lastStart || 0) + c.minutes * 60000);
    this.lastStart = at; // this place in line: the next one waits for this one
    if (at <= now) return;
    this.db.run('UPDATE jobs SET note = ? WHERE id = ?', `Waits ${Math.ceil((at - now) / 60000)} min, so that not every printer heats at once.`, jobId); this.changed();
    await new Promise(r => { const t = setTimeout(r, at - now); (this.turns ??= new Set()).add(t); });
    if (this.closed) throw new UserError('Print Bench was closed.');
    this.db.run(`UPDATE jobs SET note = '' WHERE id = ?`, jobId);
  },
};
