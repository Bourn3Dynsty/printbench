// How worn each nozzle is: the grams and hours that went through it, with rough filaments (carbon or glass fiber, glow)
// counting extra, and a question before such a filament goes through a nozzle that is not hardened. Mixed into the Manager.
import { UserError } from './errors.js';

/** life: kilograms of plain filament until it is worth a look. rough: how many times harder a rough filament is on it.
 *  Starting points from what people report, not from a maker. The life can be changed for each nozzle. */
export const KINDS = {
  brass: { name: 'Brass', life: 15, rough: 30 }, steel: { name: 'Stainless steel', life: 25, rough: 10 },
  hardened: { name: 'Hardened steel', life: 100, rough: 5, hard: true }, carbide: { name: 'Tungsten carbide', life: 400, rough: 2, hard: true },
};
const UNKNOWN = { name: '', life: 25, rough: 10 };
const ROUGH = /(^|[^a-z])(r?cf|gf)(?![a-z])|carbon|glass[ -]?fib|glow|luminous|sparkle|marble|basalt/i;
/** True for filaments with something hard in them, by any of the words known about it. */
export const isRough = (...words) => words.some(w => ROUGH.test(String(w || '')));
/** What a nozzle has been through as a share of its life, in percent. */
export const wornOf = n => { const k = KINDS[n.kind] || UNKNOWN; return Math.round((n.grams + n.rough * k.rough) / ((n.life || k.life) * 1000) * 1000) / 10; };

const short = (v, max) => String(v ?? '').trim().slice(0, max);

export const nozzles = {
  /** Every nozzle of every printer. One that nothing was noted about yet counts from its first print. */
  nozzleList() {
    const kept = this.db.all('SELECT * FROM nozzles ORDER BY printer_id, tool'), out = [];
    for (const p of this.db.all('SELECT id FROM printers ORDER BY id')) {
      const s = this.drivers.get(p.id)?.status || {}, seen = (s.online && s.nozzles) || [], mine = kept.filter(n => n.printer_id === p.id);
      for (let i = 0; i < Math.max(seen.length, ...mine.map(n => n.tool + 1), 0); i++) {
        const n = mine.find(x => x.tool === i) || { label: '', kind: '', size: 0, since: 0, grams: 0, rough: 0, hours: 0, life: 0, told: 0 };
        const says = this.saidKind(p.id, i), kind = n.kind || says, worn = wornOf({ ...n, kind });
        out.push({ printer_id: p.id, tool: i, label: seen[i]?.label || n.label || `Nozzle ${i + 1}`, kind, says: !!says && !n.kind, size: n.size || (seen.length < 2 && s.nozzleDiameter) || 0, since: n.since, grams: Math.round(n.grams), rough: Math.round(n.rough), hours: Math.round(n.hours * 10) / 10, own: n.life, life: n.life || (KINDS[kind] || UNKNOWN).life, worn, due: worn >= 100, told: n.told });
      }
    }
    return out;
  },
  /** What the printer itself says the nozzle is made of. Bambu printers do. */
  saidKind(id, tool) {
    const s = this.drivers.get(id)?.status || {};
    if (s.nozzleKind) return s.nozzleKind;
    const label = s.nozzles?.[tool]?.label, all = (s.hotends || []).filter(h => h.kind), side = all.filter(h => h.label === label);
    const list = side.length ? side : all.filter(h => h.label !== 'Left' && label !== 'Left');
    return list.length && new Set(list.map(h => h.kind)).size === 1 ? list[0].kind : '';
  },
  keepNozzle(printerId, tool) {
    const label = this.drivers.get(printerId)?.status.nozzles?.[tool]?.label || '';
    this.db.run(`INSERT INTO nozzles (printer_id, tool, label, since) VALUES (?, ?, ?, ?) ON CONFLICT(printer_id, tool) DO UPDATE SET label = CASE WHEN excluded.label = '' THEN label ELSE excluded.label END`, printerId, tool, label, Date.now());
    return this.db.get('SELECT * FROM nozzles WHERE printer_id = ? AND tool = ?', printerId, tool);
  },
  /** Says what it is made of, or that a new one was put in (fresh), which starts the count again. */
  saveNozzle(printerId, tool, b) {
    const p = this.printer(printerId);
    if (!this.nozzleList().some(n => n.printer_id === p.id && n.tool === tool)) throw new UserError('That printer has no such nozzle.');
    const kind = b.kind || '', size = Number(b.size) || 0, life = Number(b.life) || 0, used = b.used === undefined ? null : Number(b.used);
    if (kind && !Object.hasOwn(KINDS, kind)) throw new UserError('Choose what the nozzle is made of.');
    if (size && !(size >= 0.1 && size <= 1.8)) throw new UserError('Check the size of the nozzle.');
    if (life && !(life >= 0.5 && life <= 5000)) throw new UserError('Check how many kilograms it should last.');
    if (used !== null && !(used >= 0 && used <= 5000)) throw new UserError('Check how many kilograms it has printed.');
    const n = this.keepNozzle(p.id, tool);
    if (b.fresh) {
      this.db.run('INSERT INTO care_log (printer_id, name, note, at, used) VALUES (?, ?, ?, ?, ?)', p.id, `New nozzle${n.label && n.label !== 'Nozzle' ? `, ${n.label.toLowerCase()}` : ''}`, short(b.note, 200), Date.now(), Math.round(n.hours * 10) / 10);
      this.db.run('UPDATE nozzles SET since = ?, grams = 0, rough = 0, hours = 0 WHERE printer_id = ? AND tool = ?', Date.now(), p.id, tool);
    } else if (used !== null) this.db.run('UPDATE nozzles SET grams = ? WHERE printer_id = ? AND tool = ?', used * 1000, p.id, tool);
    this.db.run('UPDATE nozzles SET kind = ?, size = ?, life = ?, told = 0 WHERE printer_id = ? AND tool = ?', kind, size, life, p.id, tool);
    this.changed();
  },
  /** Which nozzle a slot feeds. On the Snapmaker each head has its own; elsewhere it is the one in use. */
  toolOf(printerId, slot, side) {
    const s = this.drivers.get(printerId)?.status || {}, n = s.nozzles?.length || 1;
    if (n < 2) return 0;
    if (side) { const i = s.nozzles.findIndex(x => x.label.toLowerCase() === side); if (i >= 0) return i; }
    if (s.canPickTool !== undefined && slot >= 0 && slot < n) return slot;
    return s.tool >= 0 && s.tool < n ? s.tool : 0;
  },
  /** Called when a print ends. uses: [{ slot, grams, type, spool, side }]. */
  wearNozzles(j, uses, hours) {
    if (!(hours > 0) && !uses.length) return;
    const slots = this.drivers.get(j.printer_id)?.status.slots || [], all = uses.reduce((a, u) => a + u.grams, 0), by = new Map();
    for (const u of uses) {
      const tool = this.toolOf(j.printer_id, u.slot, u.side), x = by.get(tool) || by.set(tool, { plain: 0, rough: 0 }).get(tool), s = slots.find(y => y.id === u.slot);
      x[isRough(u.type, u.spool?.material, u.spool?.name, s?.type, s?.name) ? 'rough' : 'plain'] += u.grams;
    }
    if (!by.size) by.set(this.toolOf(j.printer_id, -1), { plain: j.grams > 0 ? j.grams * j.progress / 100 : 0, rough: 0 });
    for (const [tool, x] of by) {
      this.keepNozzle(j.printer_id, tool);
      this.db.run('UPDATE nozzles SET grams = grams + ?, rough = rough + ?, hours = hours + ? WHERE printer_id = ? AND tool = ?', x.plain, x.rough, all > 0 ? hours * (x.plain + x.rough) / all : hours / by.size, j.printer_id, tool);
    }
    for (const n of this.nozzleList()) if (n.printer_id === j.printer_id && n.due && !n.told) {
      this.db.run('UPDATE nozzles SET told = 1 WHERE printer_id = ? AND tool = ?', n.printer_id, n.tool);
      const kg = g => Math.round(g / 100) / 10;
      this.emit('alert', 'care', `${this.printer(n.printer_id).name}: a nozzle may be worn`, `${n.label}: about ${kg(n.grams + n.rough)} kg went through it${n.rough >= 50 ? `, ${kg(n.rough)} kg of that with fibers or other hard bits` : ''}. Look for rough walls or thin lines, and swap it when you see them.`, n.printer_id);
    }
  },
  /** The question to ask before a rough filament goes through a soft nozzle, or ''. */
  softNozzle(p, plate, mapping) {
    const s = this.drivers.get(p.id)?.status || {}, said = new Set(); let list = null;
    for (const f of plate.filaments || []) {
      const slot = (s.slots || []).find(x => x.id === mapping[f.id]), spool = this.db.get('SELECT name, material FROM spools WHERE printer_id = ? AND slot = ?', p.id, mapping[f.id] ?? -1);
      if (!isRough(f.type, slot?.type, slot?.name, spool?.name, spool?.material)) continue;
      list ??= this.nozzleList().filter(n => n.printer_id === p.id);
      const what = isRough(f.type) ? f.type : [spool?.name, slot?.name, slot?.type, spool?.material].find(w => isRough(w)), own = s.canPickTool !== undefined && mapping[f.id] < list.length;
      const maybe = own || list.length < 2 ? [list[own ? mapping[f.id] : 0]].filter(Boolean) : list;
      const soft = maybe.find(n => n.kind && !KINDS[n.kind].hard), blank = maybe.find(n => !n.kind), where = n => (list.length > 1 ? n.label : 'This printer');
      if (soft) said.add(`${what} wears down soft nozzles. ${where(soft)} has one of ${KINDS[soft.kind].name.toLowerCase()}. Use a hardened one for it.`);
      else if (blank) said.add(`${what} wears down a nozzle that is not hardened, and Print Bench doesn't know what ${list.length > 1 ? `the one on ${blank.label}` : 'this one'} is made of. Say so under Maintenance to settle this.`);
    }
    return [...said].join(' ');
  },
};
