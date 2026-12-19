// Filament that is dry when it is needed. Print Bench adds up how long each spool has been out in the air, counts humid air
// for more and a dry box for less, and looks ahead at the planned prints: an AMS that can dry starts in time by itself if you
// allow it, and otherwise you are told when to do it. Mixed into the Manager.
import { READY } from './models.js';
import { family } from '../public/match.js';
import { DRY, dryKind } from './drivers/bambu-dry.js';
import { matchSlots } from './autoprint.js';
import { UserError } from './errors.js';

const KEY = 'drying', MIN = 60000, HOUR = 36e5, AHEAD = 48 * HOUR, MARGIN = 30 * MIN, TIMES = [4, 8, 12, 18, 24];
/** Days in a normal room until a material should be dried again. Rules of thumb: makers give different numbers. */
export const LASTS = { PA: 3, PPA: 3, PAHT: 3, PVA: 2, BVOH: 2, TPU: 5, PC: 7, PETG: 14, PCTG: 14, PET: 10, ABS: 30, ASA: 30, HIPS: 45, PLA: 60 };
const limitOf = material => (LASTS[family(material)] || 30) * 24;
const CLOSED = /dry ?box|dry ?bag|sealed|airtight|vacuum|zip|silica|desiccant/i;
/** The AMS a slot belongs to, by the numbers the printers use. */
const unitOf = slot => (slot >= 128 ? slot : slot >= 28 && slot < 32 ? 32 : Math.floor(slot / 4));

export const drying = {
  dryConf() { try { return { mode: 'remind', ...JSON.parse(this.db.get('SELECT value FROM settings WHERE key = ?', KEY)?.value || '{}') }; } catch { return { mode: 'remind' }; } },
  setDrying(b) {
    if (!['off', 'remind', 'auto'].includes(b.mode)) throw new UserError('Choose what to do about damp filament.');
    if (b.mode === 'auto' && b.sure !== true && this.dryConf().mode !== 'auto') throw new UserError('Confirm that the AMS may heat up with nobody there.');
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify({ mode: b.mode }));
    this.planDrying(); this.changed();
  },
  /** How fast a spool takes up water where it is: 1 is a room at 50% humidity. */
  airOf(s) {
    if (!s.printer_id) return CLOSED.test(s.place) ? 0.1 : 1;
    const st = this.drivers.get(s.printer_id)?.status || {}, wet = st.damp?.[unitOf(s.slot)];
    return wet > 0 ? Math.max(0.1, Math.min(2, wet / 50)) : st.damp && s.slot < 254 ? 0.6 : CLOSED.test(s.place) ? 0.1 : 1; // an AMS that doesn't say is closed, but not dry
  },
  /** Percent of what the material stands before it should be dried again. */
  dampness(s) { return Math.min(999, Math.round((s.air || 0) / limitOf(s.material) * 100)); },
  dryView() {
    const c = this.dryConf();
    return { mode: c.mode, can: [...this.drivers.values()].some(d => d.status?.dryers?.length), spools: Object.fromEntries(this.db.all('SELECT id, material, air, dried FROM spools').map(s => [s.id, { pct: Math.floor(this.dampness(s) / 5) * 5, dried: !!s.dried }])), plan: c.mode === 'off' ? [] : this.dryPlan || [] };
  },

  /** Adds the time since the last look to every spool. After a pause of the app, the whole time counts. */
  ageSpools(now) {
    for (const s of this.db.all('SELECT * FROM spools')) {
      if (s.sealed && !s.printer_id) { this.db.run('UPDATE spools SET air_at = ? WHERE id = ?', now, s.id); continue; } // never opened
      if (s.sealed) this.db.run('UPDATE spools SET sealed = 0 WHERE id = ?', s.id); // a printer has it, so it was
      // The first look at a spool: since it was dried, or from now on when nobody wrote that down.
      const since = s.air_at ?? (s.dried || now), hours = Math.max(0, now - since) / HOUR;
      this.db.run('UPDATE spools SET air = air + ?, air_at = ? WHERE id = ?', hours * this.airOf(s), now, s.id);
    }
  },
  /** An AMS that just finished drying: the spools in it start again from zero. One that was stopped early changes nothing. */
  watchDryers(now) {
    this.dryRuns ??= new Map();
    for (const [pid, d] of this.drivers) {
      if (!d.status?.online) continue;
      for (const x of d.status.dryers || []) {
        const k = `${pid}/${x.unit}/${x.zone}`, was = this.dryRuns.get(k);
        if (x.left > 0) { this.dryRuns.set(k, { left: x.left, at: now }); continue; }
        if (!was) continue;
        this.dryRuns.delete(k);
        if (was.left - (now - was.at) / MIN > 10) continue; // it had more to go
        const spools = this.db.all('SELECT * FROM spools WHERE printer_id = ?', pid).filter(s => x.slots?.includes(s.slot));
        for (const s of spools) this.db.run('UPDATE spools SET dried = ?, air = 0, air_at = ? WHERE id = ?', now, now, s.id);
        if (spools.length) this.emit('alert', 'care', `${x.name} is done drying`, `${spools.map(s => s.name).join(', ')} ${spools.length === 1 ? 'is' : 'are'} dry.`, pid);
      }
    }
  },

  /** Prints with a known start: set for a time, or a step of the day plan. */
  comingPrints(now) {
    const out = this.db.all("SELECT * FROM jobs WHERE status = 'queued' AND start_at > ? AND start_at < ? AND file_id IS NOT NULL", now, now + AHEAD).map(j => ({ at: j.start_at, printer: j.printer_id, name: j.name, file: j.file_id, plate: j.plate, mapping: JSON.parse(j.start_with || '{}').mapping }));
    if (this.dayConf().on) { try { for (const s of this.dayPlan(now).steps) if (s.at > now && !s.load?.length) out.push({ at: s.at, printer: s.printer, name: s.name, file: s.file, plate: s.plate }); } catch (e) { if (!(e instanceof UserError)) console.error(`Drying: ${e.message}`); } }
    return out.sort((a, b) => a.at - b.at);
  },
  /** What has to be dried, for which print, from when and how. The earliest print decides for each spool. */
  planDrying(now = Date.now()) {
    const plan = [], seen = new Set();
    if (this.dryConf().mode !== 'off') for (const x of this.comingPrints(now)) {
      const st = this.drivers.get(x.printer)?.status || {}, plate = this.fileList().find(f => f.id === x.file)?.meta.plates.find(y => y.index === x.plate); if (!plate) continue;
      const map = x.mapping && Object.keys(x.mapping).length ? x.mapping : matchSlots(plate.filaments, (st.slots || []).filter(s => s.type)).mapping || {};
      for (const f of plate.filaments) {
        const s = this.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = ?', x.printer, map[f.id]); if (!s || seen.has(s.id)) continue;
        const pct = this.dampness({ ...s, air: (s.air || 0) + (x.at - now) / HOUR * this.airOf(s) }); // by the time it prints
        if (pct < (plate.seconds > 4 * 3600 ? 80 : 100)) continue;
        seen.add(s.id);
        const kind = dryKind(s.material), [temp, want] = DRY[kind], d = (st.dryers || []).find(y => y.slots?.includes(s.slot)), room = (x.at - MARGIN - now) / HOUR;
        const hours = TIMES.filter(h => h <= Math.max(4, Math.min(want, room))).at(-1);
        const why = !d ? 'This one can\'t dry filament by itself, so use a dryer or the oven of a dry box.' : !d.kinds.includes(kind) ? `Another filament in ${d.name} doesn't stand ${temp}°. Take that one out first, or dry this one elsewhere.` : room < 4 && !d.left ? 'There is no time left for it before this print.' : '';
        plan.push({ spool: s.id, name: s.name, material: s.material, pct, print: x.name, printer: x.printer, at: x.at, kind, temp, hours: d ? hours : want, from: x.at - MARGIN - want * HOUR, can: !!d && !why, why, left: d?.left || 0, unit: d?.unit, zone: d?.zone, where: d?.name || '', cant: d?.cant || [] });
      }
    }
    this.dryPlan = plan.map(p => ({ ...p, pct: Math.floor(p.pct / 5) * 5 })); return plan;
  },
  async dryTick(now = Date.now()) {
    this.watchDryers(now); this.ageSpools(now);
    const was = JSON.stringify(this.dryPlan || []), plan = this.planDrying(now), { mode } = this.dryConf();
    this.dryTold ??= new Set();
    for (const p of plan) {
      if (p.left || now < p.from) continue;
      const st = this.drivers.get(p.printer)?.status || {}, key = `${p.spool}/${p.at}`, name = this.printer(p.printer).name;
      if (mode === 'auto' && p.can && st.online && READY.has(st.state) && !st.working && !this.busy.has(p.printer) && !p.cant.length) {
        try {
          await this.control(p.printer, 'dry', { unit: p.unit, zone: p.zone, kind: p.kind, hours: p.hours });
          this.note('Print Bench', `Started drying in ${p.where} of ${name} for ${p.print}`);
          this.emit('alert', 'care', `${name} is drying ${p.name}`, `${p.hours} hours at ${p.temp}°, so it is dry when "${p.print}" starts.`, p.printer);
          p.left = p.hours * 60; this.dryTold.add(key); const x = this.dryPlan.find(y => y.spool === p.spool); if (x) x.left = p.left;
          break; // one at a time; the next look sees what the printer says now
        } catch (e) { p.cant = [e.message]; }
      }
      // It may become free a little later, so nobody is told before that can no longer work.
      if (mode === 'auto' && p.can && now < p.at - MARGIN - 4 * HOUR) continue;
      if (this.dryTold.has(key)) continue;
      this.dryTold.add(key);
      this.emit('alert', 'care', `Dry ${p.name} before it prints`, `"${p.print}" starts on ${name} ${new Date(p.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. ${p.material} has been out for long enough to take up water: ${p.hours} hours at ${p.temp}° dries it.${p.why ? ` ${p.why}` : ''}`, p.printer);
    }
    if (was !== JSON.stringify(this.dryPlan)) this.changed();
  },
};
