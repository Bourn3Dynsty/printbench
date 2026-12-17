// How long prints really take on each printer, against what the slicer said: heating, leveling, filament changes and
// the printer's own speed all add up. The queue and its timeline use it, so "done at 6:40" is closer to the truth.
const ENOUGH = 3, LAST = 20;

export const pace = {
  /** printer id -> { pace: real time / slicer time, prints: how many it is based on } */
  paces() {
    const mark = this.db.get(`SELECT COUNT(*) AS n, MAX(ended) AS e FROM jobs WHERE status = 'done'`), key = `${mark.n}:${mark.e}:${this.fileList().length}`;
    if (this.paceKey === key) return this.paceMap;
    const files = new Map(this.fileList().map(f => [f.id, f])), seen = new Map();
    for (const j of this.db.all(`SELECT printer_id, file_id, plate, started, ended FROM jobs WHERE status = 'done' AND file_id IS NOT NULL AND started > 0 AND ended > started ORDER BY ended DESC LIMIT 500`)) {
      const est = files.get(j.file_id)?.meta.plates.find(p => p.index === j.plate)?.seconds, list = seen.get(j.printer_id) || [];
      if (!(est >= 600) || list.length >= LAST) continue;
      const r = (j.ended - j.started) / 1000 / est;
      if (r > 0.5 && r < 3) { list.push(r); seen.set(j.printer_id, list); } // left out: prints paused for hours, or cut short
    }
    this.paceMap = new Map([...seen].filter(([, l]) => l.length >= ENOUGH).map(([id, l]) => { const s = [...l].sort((a, b) => a - b); return [id, { pace: Math.round(s[Math.floor(s.length / 2)] * 100) / 100, prints: l.length }]; }));
    this.paceKey = key;
    return this.paceMap;
  },
  paceOf(id) { return this.paces().get(id) || null; },
};
