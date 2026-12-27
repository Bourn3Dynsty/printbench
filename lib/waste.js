// How much filament a print with several colors throws away on each printer. The order of the colors comes from the sliced
// file, and a printer with more nozzles has to rinse less often: one that gives every color its own nozzle doesn't have to at
// all. An estimate, because the slicer decides in the end which color goes to which nozzle. Mixed into the Manager.
import { MODELS } from './models.js';
import fs from 'node:fs';
import { plateStream } from './layers.js';
import { family } from '../public/match.js';
import { UserError } from './errors.js';

const USUAL = 280, MOST = 20000; // mm³ for one change when the file doesn't say; changes looked at
const nozzles = k => (k === 'u1' ? 4 : MODELS[k]?.nozzles ? 2 : 1); // when the printer has not said how many it has
const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, PC: 1.2, PA: 1.14, PVA: 1.23, HIPS: 1.04 };

/** Reads the order of the filaments and what each change costs out of G-code. */
export async function readSwaps(stream) {
  const seq = []; let rest = '', matrix = null, times = 1, more = false;
  const line = s => {
    const c = s.charCodeAt(0);
    if (c === 84) { const m = /^T(\d+)\s*(;|$)/.exec(s), n = m ? Number(m[1]) : -1; if (n >= 0 && n < 32 && seq.at(-1) !== n) { if (seq.length < MOST) seq.push(n); else more = true; } } else if (c === 59 && s.startsWith('; flush_')) {
      const m = /^; flush_(volumes_matrix|multiplier) *= *([\d., ]+)/.exec(s), v = m && m[2].split(',').map(Number);
      if (m?.[1] === 'volumes_matrix' && v.every(Number.isFinite)) matrix = v; else if (m && v[0] > 0) times = v[0];
    }
  };
  for await (const chunk of stream) {
    const lines = (rest + chunk.toString('latin1')).split('\n'); rest = lines.pop(); if (rest.length > 1e6) rest = '';
    for (const l of lines) line(l.trimEnd());
    await new Promise(r => setImmediate(r));
  }
  line(rest.trimEnd());
  return { seq, matrix, times, more };
}
/** What one change costs in mm³. Files for two nozzles list one table after the other; the first one is used. */
const tableOf = (s, count) => {
  const sizes = [count, ...Array.from({ length: 16 }, (_, i) => i + 1)], n = s.matrix && (sizes.find(k => s.matrix.length === k * k) || sizes.find(k => s.matrix.length === 2 * k * k));
  return { known: !!n, of: (a, b) => (a === b ? 0 : n && a < n && b < n ? s.matrix[a * n + b] * s.times : USUAL) };
};
/** The least that has to be rinsed with this many nozzles: { volume, swaps }, trying every way to share the colors out. */
export function leastWaste(seq, nozzles, cost) {
  const used = [...new Set(seq)].slice(0, 10), n = used.length; // more than ten colors: the first ten say enough
  if (n < 2) return { volume: 0, swaps: 0 };
  if (nozzles >= n) return { volume: 0, swaps: 0 };
  const at = new Map(used.map((t, i) => [t, i])), one = Array.from({ length: 1 << n }, () => ({ volume: 0, swaps: 0 }));
  for (let set = 1; set < 1 << n; set++) {
    if (!(set & (set - 1))) continue;
    let last = -1; const r = one[set];
    for (const t of seq) { const i = at.get(t); if (i === undefined || !(set >> i & 1)) continue; if (last >= 0 && last !== t) { r.volume += cost(last, t); r.swaps++; } last = t; }
  }
  // best[k][set]: the least for these colors on k nozzles.
  let best = one;
  for (let k = 2; k <= nozzles; k++) {
    const next = one.map(x => x);
    for (let set = 1; set < 1 << n; set++) {
      next[set] = best[set];
      for (let part = (set - 1) & set; part; part = (part - 1) & set) { const v = one[part].volume + best[set ^ part].volume; if (v < next[set].volume) next[set] = { volume: v, swaps: one[part].swaps + best[set ^ part].swaps }; }
    }
    best = next;
  }
  return best[(1 << n) - 1];
}

export const waste = {
  nozzlesFor(p) { const s = this.drivers.get(p.id)?.status || {}; return p.model === 'u1' ? Math.max(4, s.nozzles?.length || 0) : Math.max(nozzles(p.model), s.hotends?.length || 0, MODELS[p.model]?.classic ? 0 : s.nozzles?.length || 0); },
  /** Read once for each plate and kept: a big file takes a few seconds. */
  async swapsOf(f, plate) {
    this.swapKept ??= new Map(); const k = `${f.id}/${plate}`;
    if (!this.swapKept.has(k)) {
      if (this.swapKept.size > 60) this.swapKept.delete(this.swapKept.keys().next().value);
      const job = (async () => readSwaps(f.meta.kind === '3mf' ? await plateStream(this.filePath(f.id), plate) : fs.createReadStream(this.filePath(f.id))))();
      this.swapKept.set(k, job); job.catch(() => this.swapKept.delete(k));
    }
    return this.swapKept.get(k);
  },
  /** For every printer: grams thrown away by rinsing, and how often it changes color in one nozzle. */
  async wasteFor(fileId, plateNo) {
    const f = this.file(fileId), plate = f.meta.plates.find(x => x.index === plateNo); if (!plate) throw new UserError('That plate is not in this file.');
    if (plate.filaments.length < 2) return { colors: plate.filaments.length, changes: 0, printers: [] };
    const versions = this.versionsOf({ id: f.id, name: f.name, meta: f.meta }), printers = [];
    for (const p of this.db.all('SELECT * FROM printers ORDER BY id')) {
      // The file sliced for that printer if there is one: it knows best in which order the colors come.
      const own = versions.find(x => this.canRun(p, x) && x.meta.plates.some(y => y.index === plateNo && y.filaments.length === plate.filaments.length)), v = own || f, s = await this.swapsOf(v, plateNo);
      const pl = v.meta.plates.find(x => x.index === plateNo), table = tableOf(s, v.meta.filamentCount || pl.filaments.length), n = this.nozzlesFor(p), r = leastWaste(s.seq, n, table.of);
      const grams = r.volume / 1000 * (DENSITY[family(pl.filaments[0]?.type)] || 1.24);
      printers.push({ id: p.id, grams: Math.round(grams * 10) / 10, swaps: r.swaps, nozzles: n, guess: !table.known && r.swaps > 0, own: !!own });
    }
    const s = await this.swapsOf(f, plateNo);
    return { colors: plate.filaments.length, changes: Math.max(0, s.seq.length - 1), weight: plate.grams || 0, printers };
  },
  /** Puts prints that wait in a new order. printerId 0 is the shared queue. Every one that waits has to be in the list. */
  orderQueue(printerId, ids) {
    const rows = printerId ? this.db.all("SELECT id FROM jobs WHERE printer_id = ? AND status = 'queued' AND start_at IS NULL", this.printer(printerId).id) : this.db.all('SELECT id FROM waiting WHERE approved = 1');
    if (!Array.isArray(ids) || new Set(ids).size !== rows.length || !rows.every(r => ids.includes(r.id))) throw new UserError('The queue changed meanwhile. Look at it again.', { status: 409 });
    const t = printerId ? 'jobs' : 'waiting', spots = this.db.all(`SELECT position FROM ${t} WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY position, id`, ...ids).map(r => r.position);
    for (let i = 1; i < spots.length; i++) if (spots[i] <= spots[i - 1]) spots[i] = spots[i - 1] + 1;
    ids.forEach((id, i) => this.db.run(`UPDATE ${t} SET position = ? WHERE id = ?`, spots[i], id));
    this.changed();
  },
};
