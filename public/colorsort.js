// Puts prints with the same filament next to each other, so spools are changed less often. Only counts, no page parts, so
// the tests can use it too.
import { family } from './match.js';

const rgb = c => [1, 3, 5].map(i => parseInt(String(c || '#808080').slice(i, i + 2), 16) || 0);
/** One spool can do for both: the same material, and a color nobody would tell apart. */
export const sameSpool = (a, b) => family(a.type) === family(b.type) && (!a.color || !b.color || rgb(a.color).reduce((t, v, i) => t + (v - rgb(b.color)[i]) ** 2, 0) < 60 ** 2);
const without = (list, x) => { const i = list.findIndex(y => sameSpool(x, y)); return i < 0 ? null : [...list.slice(0, i), ...list.slice(i + 1)]; };

/** Prints one after another with this many places for spools. The spool that was not used for longest makes room. */
function step(held, need, places) {
  let rest = held, n = 0; const put = [];
  for (const x of need) { if (put.some(y => sameSpool(x, y))) continue; const r = without(rest, x); if (r) rest = r; else n++; put.push(x); }
  return { n, held: [...rest, ...put].slice(-Math.max(places, put.length)) };
}
export function spoolChanges(list, loaded, places) { let held = loaded, n = 0; for (const x of list) { const r = step(held, x.need, places); held = r.held; n += r.n; } return n; }

/** list: [{ id, due, need: [{ type, color }] }]. Prints with a date stay first, in order of their date. */
export function groupByColor(list, loaded, places) {
  const dated = list.filter(x => x.due).sort((a, b) => a.due - b.due), rest = list.filter(x => !x.due), out = [...dated];
  let held = loaded; for (const x of dated) held = step(held, x.need, places).held;
  while (rest.length) {
    let best = 0, least = Infinity;
    for (const [i, x] of rest.entries()) {
      // The fewest new spools first, and of those the one that shares the most with what is in there.
      const r = step(held, x.need, places), score = r.n * 100 - (x.need.length - r.n);
      if (score < least) { least = score; best = i; }
    }
    const [x] = rest.splice(best, 1); held = step(held, x.need, places).held; out.push(x);
  }
  const before = spoolChanges(list, loaded, places), after = spoolChanges(out, loaded, places);
  return after < before ? { order: out, before, after } : { order: list, before, after: before };
}
