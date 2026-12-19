// Before a print starts: how likely it is to come out well on each printer, what went wrong with prints like it, and
// which printer suits it best. All of it from your own history and the slicer's numbers. Mixed into the Manager.
import { MODELS, READY, baseName, compareModel } from './models.js';
import { stem } from './cleanup.js';
import { thingOf } from './everywhere.js';
import { costs, priced } from '../public/cost.js';
import { family } from '../public/match.js';
import { oddsOf, risksOf } from '../public/odds.js';

const DAY = 864e5;
/** After how many days a filament that takes up water should be dried again. */
const DRY = { PA: 7, PPA: 7, PVA: 5, BVOH: 5, TPU: 14, PETG: 30, PCTG: 30, PC: 14, ASA: 45, ABS: 45 };
const typesOf = plate => [...new Set(plate.filaments.map(f => f.type).filter(Boolean))];

export const advisor = {
  /** The statistics rows, kept until a print ends or is judged again. */
  pastRows() {
    const r = this.db.get("SELECT COUNT(*) AS n, MAX(ended) AS e, SUM(status = 'failed') AS f, SUM(LENGTH(reason)) AS w FROM jobs WHERE ended IS NOT NULL"), key = `${r.n} ${r.e} ${r.f} ${r.w} ${this.fileList().length}`;
    if (this.pastKey !== key) { this.past = this.stats(); this.pastKey = key; }
    return this.past;
  },
  printerNames() { return new Map(this.db.all('SELECT id, name FROM printers').map(p => [p.id, p.name])); },
  /** Can this printer run this file: the right kind, and sliced for this model. */
  canRun(p, f) { const m = MODELS[p.model]; return f.name.toLowerCase().endsWith(m.ext) && compareModel(p.model, f.meta.printerModel) !== 'mismatch'; },
  /** The same thing sliced for different printers: files whose names only differ in copy or version marks. The newest of each wins. */
  versionsOf(f) {
    const s = thingOf(f.name); // "Bracket H2C" is "Bracket", sliced for the H2C
    return [f, ...this.fileList().filter(x => x.id !== f.id && s && thingOf(x.name) === s)];
  },

  /** What could go wrong with this plate on this printer: [{ title, text, advice }]. */
  riskList(p, f, plate, seconds, now = Date.now()) {
    const mats = typesOf(plate), list = risksOf(this.pastRows(), { printer: p.id, mats, file: baseName(f.name), seconds }, this.printerNames(), now);
    for (const s of this.db.all('SELECT * FROM spools WHERE printer_id = ? AND dried > 0', p.id)) {
      const days = Math.floor((now - s.dried) / DAY), most = DRY[family(s.material)];
      if ((s.air_at ? this.dampness(s) >= 100 : most && days > most) && mats.some(t => family(t) === family(s.material))) list.push({ what: 'wet', title: `${s.name} was dried ${days} days ago`, text: `${family(s.material)} takes up water from the air.`, advice: 'Dry it before a long or visible print. Wet filament strings, pops and breaks.' });
    }
    const worn = this.nozzleList().filter(n => n.printer_id === p.id && n.due);
    if (worn.length) list.push({ what: 'nozzle', title: `${worn.length === 1 && worn[0].label ? worn[0].label : 'A nozzle'} on ${p.name} is worn`, text: 'It has printed more than a nozzle like it usually lasts.', advice: 'Put in a new one, then mark it as replaced under Maintenance.' });
    const due = this.careList(now).filter(c => c.printer_id === p.id && c.due);
    if (due.length) list.push({ what: 'care', title: `${due[0].name} is due`, text: due.length > 1 ? `And ${due.length - 1} more ${due.length === 2 ? 'task' : 'tasks'} on ${p.name}.` : `Maintenance on ${p.name}.`, advice: '' });
    return list.slice(0, 4);
  },

  /** Seconds until a printer has done what it is doing and what is in its own queue. */
  waitOf(p) {
    const s = this.drivers.get(p.id)?.status || {}, pace = this.paceOf(p.id)?.pace || 1; let t = 0;
    if (['preparing', 'printing', 'paused'].includes(s.state)) t += s.remaining > 0 ? s.remaining : 0;
    for (const j of this.db.all("SELECT file_id, plate FROM jobs WHERE printer_id = ? AND status = 'queued' AND file_id IS NOT NULL", p.id)) t += (this.fileList().find(f => f.id === j.file_id)?.meta.plates.find(x => x.index === j.plate)?.seconds || 0) * pace;
    return Math.round(t);
  },

  /** Every printer for one plate, best first, and in words why the first one is. skip: a job already in a queue, not counted as waiting. */
  adviceFor(fileId, plateNo, now = Date.now()) {
    const f = this.file(fileId), versions = this.versionsOf({ id: f.id, name: f.name, meta: f.meta }), rows = this.pastRows(), prefs = this.prefs, money = priced(prefs);
    const shape = this.shapeList().find(s => stem(s.name) === stem(f.name)), out = [];
    for (const p of this.db.all('SELECT * FROM printers ORDER BY id')) {
      const s = this.drivers.get(p.id)?.status || {}, v = versions.find(x => this.canRun(p, x)), plate = v && (v.meta.plates.find(x => x.index === plateNo) || (v.meta.plates.length === 1 && v.meta.plates[0]));
      const base = { id: p.id, name: p.name, model: MODELS[p.model].name };
      if (!plate) { out.push({ ...base, ok: false, why: 'Not sliced for this printer', ...(shape && { shape: shape.id }) }); continue; }
      const pace = this.paceOf(p.id)?.pace || 1, seconds = Math.round((plate.seconds || 0) * pace), mats = typesOf(plate), slots = s.slots || [];
      const missing = slots.length ? mats.filter(t => !slots.some(x => x.type && family(x.type) === family(t))) : [];
      const odds = oddsOf(rows, { printer: p.id, mats, file: baseName(v.name) }, now), cost = money ? costs(this.pricesFor(now, now + seconds * 1000), { grams: plate.grams, seconds, printer: p.id }).total : null;
      const stop = p.is_out ? 'Out of service' : !s.online ? 'Offline' : s.nozzleDiameter && plate.nozzle && s.nozzleDiameter !== plate.nozzle ? `Needs a ${plate.nozzle} mm nozzle` : '';
      out.push({ ...base, ok: !stop, why: stop, file: v.id, plate: plate.index, other: v.id !== f.id, seconds, grams: plate.grams || 0, cost, rate: odds.rate, n: odds.n, colors: plate.filaments.length, wait: this.waitOf(p), free: !!s.online && READY.has(s.state) && !s.working, missing, risks: this.riskList(p, v, plate, seconds, now) });
    }
    const can = out.filter(x => x.ok);
    const done = x => (x.wait + x.seconds) / (x.rate / 100), least = list => Math.max(1e-9, Math.min(...list));
    const t0 = least(can.map(done)), c0 = least(can.map(x => (x.cost || 0) / (x.rate / 100)));
    for (const x of can) x.score = done(x) / t0 + (x.cost ? 0.6 * (x.cost / (x.rate / 100)) / c0 : 0) + (x.missing.length ? 0.3 : 0) + x.risks.filter(r => !['care', 'wet'].includes(r.what)).length * 0.15;
    can.sort((a, b) => a.score - b.score);
    const [best, ...rest] = can; let why = '';
    if (best && rest.length) {
      const soonest = rest.every(x => best.wait + best.seconds <= x.wait + x.seconds), cheapest = best.cost !== null && rest.every(x => best.cost <= x.cost + 0.005), safest = rest.every(x => best.rate >= x.rate), good = [soonest && 'done soonest', cheapest && 'cheapest', safest && 'most reliable for this filament'].filter(Boolean);
      why = good.length ? `${good.length > 1 ? `${good.slice(0, -1).join(', ')} and ${good.at(-1)}` : good[0]}.` : 'the best balance of time, cost and reliability.';
      why = why[0].toUpperCase() + why.slice(1);
    } else if (best) why = 'The only printer that can run it now.';
    return { best: best?.id || 0, why, printers: [...can, ...out.filter(x => !x.ok)].map(({ score: _, ...x }) => x) };
  },
};
