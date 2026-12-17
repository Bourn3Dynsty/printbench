// Works out when each print could run: the one running now, each printer's own queue, then the shared queue on whichever printer is free first.
export const CHANGE_MS = 10 * 60000; // allowed for taking a print off and starting the next
const MOST = 80;

/**
 * lanes: one list of bars per printer. Bars are { name, from, to, kind, due, late, sure }, kind is now, own, set (starts by itself) or shared.
 * lost: shared prints that no printer here can run. fits(file, printer, print) says which printers can run it.
 */
export function plan({ printers, jobs, waiting, files }, fits, now = Date.now()) {
  const byId = new Map(files.map(f => [f.id, f])), long = (fid, plate, p) => (byId.get(fid)?.meta.plates.find(x => x.index === plate)?.seconds || 0) * 1000 * (p?.pace?.pace || 1); // as long as prints really take on that printer
  const lanes = printers.map(p => ({ p, bars: [], free: now, open: p.status.online && !p.is_out })), lost = [];
  const put = (lane, b) => { lane.bars.push({ ...b, late: !!b.due && b.to > b.due, sure: b.to > b.from }); lane.free = b.to; };
  for (const lane of lanes) {
    const { p } = lane, s = p.status, mine = jobs.filter(j => j.printer_id === p.id), cur = mine.find(j => j.status === 'printing');
    if (['preparing', 'printing', 'paused'].includes(s.state)) {
      const left = s.remaining > 0 ? s.remaining * 1000 : Math.max(0, long(cur?.file_id, cur?.plate, p) * (1 - (s.progress || 0) / 100));
      put(lane, { name: cur?.name || s.jobName || 'A print', from: now, to: now + left, kind: 'now', due: cur?.due });
    }
    for (const j of mine.filter(x => x.status !== 'printing')) {
      const from = Math.max(lane.bars.length ? lane.free + CHANGE_MS : now, j.start_at || 0);
      put(lane, { name: j.name, from, to: from + long(j.file_id, j.plate, p), kind: j.start_at ? 'set' : 'own', due: j.due });
    }
  }
  let made = 0;
  for (const w of waiting) for (let i = 0; i < w.copies && made < MOST; i++, made++) {
    const f = byId.get(w.file_id), able = f ? lanes.filter(l => l.open && fits(f, l.p, w)) : [];
    if (!able.length) { lost.push(w); break; }
    const lane = able.reduce((a, b) => (b.free < a.free ? b : a)), p = lane.p, from = lane.bars.length ? lane.free + CHANGE_MS : now;
    put(lane, { name: w.name, from, to: from + long(w.file_id, w.plate, lane.p), kind: 'shared', due: w.due });
  }
  return { lanes, lost, end: Math.max(now, ...lanes.flatMap(l => l.bars.map(b => b.to))), late: lanes.flatMap(l => l.bars.filter(b => b.late).map(b => ({ ...b, p: l.p }))) };
}
