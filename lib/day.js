// The day planner: your hours, and what to start on each printer at the moments you are home. Mixed into the Manager.
import { MODELS, ACTIVE, READY, baseName } from './models.js';
import { UserError } from './errors.js';
import { family } from '../public/match.js';
import { DAYCONF, homeSpans, planDay, dateKey } from '../public/planday.js';
import { isCheap, nextTurn } from './power.js';

const KEY = 'day', HOUR = 36e5, MIN = 60000, CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export const day = {
  dayConf() { try { return { ...DAYCONF, ...JSON.parse(this.db.get('SELECT value FROM settings WHERE key = ?', KEY)?.value || '{}') }; } catch { return { ...DAYCONF }; } },
  setDay(b, now = Date.now()) {
    const c = this.dayConf();
    if (b.tz !== undefined) { try { dateKey(String(b.tz), now); } catch { throw new UserError('This device did not say which time zone it is in.'); } c.tz = String(b.tz); }
    for (const k of ['up', 'leave', 'back', 'sleep']) if (b[k] !== undefined) { if (!CLOCK.test(b[k])) throw new UserError('Fill in every time.'); c[k] = b[k]; }
    if (b.work !== undefined) { if (!Array.isArray(b.work) || b.work.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new UserError('Choose the days you are away.'); c.work = [...new Set(b.work)].sort(); }
    for (const k of ['on', 'remind']) if (typeof b[k] === 'boolean') c[k] = b[k];
    if (b.today !== undefined) {
      if (b.today && (!CLOCK.test(b.today.back) || !CLOCK.test(b.today.sleep))) throw new UserError('Fill in both times.');
      c.today = b.today ? { date: dateKey(c.tz, now), back: b.today.back, sleep: b.today.sleep } : null;
    }
    if (c.on && c.up === c.sleep) throw new UserError('Getting up and going to sleep have to be at different times.');
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(c));
    this.changed();
  },

  /** One way to run a plate: which printers can, and what it needs. */
  wayOf(f, plateNo, tag = '') {
    const plate = f?.meta.plates.find(x => x.index === plateNo); if (!plate) return null;
    const fits = new Set(this.db.all('SELECT * FROM printers').filter(p => {
      const s = this.drivers.get(p.id)?.status || {};
      return this.canRun(p, f) && (!tag || String(p.tags || '').toLowerCase().split(',').map(t => t.trim()).includes(tag.toLowerCase())) && !(s.nozzleDiameter && plate.nozzle && s.nozzleDiameter !== plate.nozzle);
    }).map(p => p.id));
    return { file: f.id, plate: plate.index, seconds: plate.seconds || 0, types: [...new Set(plate.filaments.map(x => x.type).filter(Boolean))], fits };
  },
  /** The plan from now until then. extra: prints that are not in the queue, to see whether they would fit. */
  dayPlan(now = Date.now(), { hours = 48, extra = [], cheap = true } = {}) {
    const conf = this.dayConf(), until = now + hours * HOUR, files = new Map(this.fileList().map(f => [f.id, f]));
    const jobs = this.db.all("SELECT * FROM jobs WHERE status IN ('queued', 'sending', 'sent', 'starting', 'printing') ORDER BY position, id");
    const secs = (j, pace) => (files.get(j.file_id)?.meta.plates.find(x => x.index === j.plate)?.seconds || 0) * 1000 * pace;
    const printers = this.db.all('SELECT * FROM printers ORDER BY id').map(p => {
      const s = this.drivers.get(p.id)?.status || {}, pace = this.paceOf(p.id)?.pace || 1, mine = jobs.filter(j => j.printer_id === p.id), cur = mine.find(j => j.status === 'printing'), bars = [];
      let free = now, bed = '';
      if (ACTIVE.has(s.state)) {
        const took = s.remaining > 0 ? s.remaining * 1000 : cur ? Math.max(0, secs(cur, pace) * (1 - (s.progress || 0) / 100)) : 0;
        bed = cur?.name || baseName(s.jobName) || 'the print running now'; free = now + took; bars.push({ name: bed, from: now, to: free, kind: 'now' });
      } else if (READY.has(s.state) && s.state !== 'idle') bed = baseName(s.jobName) || 'the last print';
      for (const j of mine.filter(x => ['sending', 'starting'].includes(x.status) || (x.status === 'queued' && x.start_at))) { const from = Math.max(free, j.start_at || 0), to = from + secs(j, pace); bars.push({ name: j.name, from, to, kind: 'set' }); free = to; bed = j.name; }
      return { id: p.id, name: p.name, open: !!s.online && !p.is_out && MODELS[p.model].remoteStart && !this.heldOf(p, now) && s.state !== 'error', pace, types: (s.slots || []).filter(x => x.type).map(x => family(x.type)), blind: !(s.slots || []).some(x => x.type), bars, free, bed };
    });
    const pool = [], way = (...a) => this.wayOf(...a);
    for (const j of jobs) if (j.status === 'queued' && !j.start_at && j.file_id) { const o = way(files.get(j.file_id), j.plate); if (o) pool.push({ key: `j${j.id}`, name: j.name, job: j.id, only: j.printer_id, due: j.due, copies: 1, options: [o] }); }
    for (const w of this.db.all('SELECT * FROM waiting WHERE approved = 1 ORDER BY position, id')) { const f = files.get(w.file_id), o = way(f, w.plate, w.tag); if (o) pool.push({ key: `w${w.id}`, name: baseName(f.name), waiting: w.id, due: w.due, copies: w.copies, options: [o] }); }
    pool.push(...extra);
    const owned = new Set(this.db.all('SELECT material FROM spools WHERE remaining > 15').map(s => family(s.material)));
    for (const p of printers) { for (const t of p.types) owned.add(t); if (p.blind) p.types = pool.flatMap(x => x.options.flatMap(o => o.types.map(family))); } // a printer that can't say what is loaded is taken at its word
    const spans = homeSpans(conf, now, until), c = this.cheapConf();
    const plan = planDay({ printers, pool, spans, now, until, have: t => owned.has(family(t)), cheap: cheap && c.on ? { is: t => isCheap(c, t), next: t => nextTurn(c, t, true) } : null });
    const can = p => { const s = this.drivers.get(p)?.status || {}; return !!s.online && READY.has(s.state) && !s.working; };
    return { conf, now, until, spans, ...plan, steps: plan.steps.map(s => ({ ...s, ready: s.at <= now + 10 * MIN && can(s.printer) && !s.load.length })), printers: printers.map(p => ({ id: p.id, name: p.name, open: p.open })) };
  },

  /** Half an hour before you leave or go to sleep: what to clear and start, so the printers have work while you are away. */
  remindDay(now = Date.now()) {
    const conf = this.dayConf(); if (!conf.on || !conf.remind) return;
    const span = homeSpans(conf, now - 5 * MIN, now + 30 * HOUR).find(([a, b]) => a <= now && b > now); if (!span) return;
    const left = span[1] - now; if (left > 30 * MIN || left < 5 * MIN || this.dayTold === span[1] || span[1] >= now + 29 * HOUR) return;
    const names = this.printerNames(), steps = this.dayPlan(now).steps.filter(s => s.at <= span[1]); if (!steps.length) return;
    this.dayTold = span[1];
    this.emit('alert', 'care', steps.length === 1 ? 'One print to start before you go' : `${steps.length} prints to start before you go`, steps.slice(0, 4).map(s => `${names.get(s.printer)}: ${s.clear ? `take off ${s.clear}, ` : ''}${s.load.length ? `load ${s.load.join(' and ')}, ` : ''}start ${s.name}`).join('. ') + '.', null);
  },
};
