// Which of your files use up a nearly empty spool. Pure sums, so that the tests can run them without a page.
import { family, colorName } from './match.js';

const SPARE = 3; // grams that always stay on the spool: the last turns don't feed, and scales are a little off
/** How much of a spool can be planned with. */
export const usable = left => Math.max(0, Math.floor((left || 0) * 0.98 - SPARE));

/**
 * options: [{ file, plate, name, type, color, grams }] prints that take one filament.
 * Gives { one: the prints that fit once, largest first; mix: [{ ...option, n }] that together use the most; used }.
 */
export function useUp(spool, options, { most = 4 } = {}) {
  const room = usable(spool.remaining), tone = colorName(spool.color);
  const fits = options.filter(o => o.grams >= 1 && o.grams <= room && family(o.type) === family(spool.material)).map(o => ({ ...o, need: Math.ceil(o.grams), same: colorName(o.color) === tone }));
  const one = [...fits].sort((a, b) => b.same - a.same || b.need - a.need);
  // The fullest mix, of at most three different prints and four of each: for every total, the fewest prints that reach it.
  const best = new Array(room + 1).fill(null); best[0] = { n: 0, parts: [] };
  for (const o of one.slice(0, 40)) {
    for (let t = room; t >= o.need; t--) for (let k = 1; k <= most && k * o.need <= t; k++) {
      const from = best[t - k * o.need]; if (!from || from.parts.length >= 3) continue;
      if (!best[t] || from.n + k < best[t].n) best[t] = { n: from.n + k, parts: [...from.parts, { ...o, n: k }] };
    }
  }
  // A few grams more are not worth many more prints to take off the bed.
  let pick = null, score = 0;
  for (let t = 1; t <= room; t++) if (best[t]) { const s = t / room - best[t].n * 0.03; if (s > score) { score = s; pick = { used: t, ...best[t] }; } }
  return { room, one, mix: pick ? pick.parts : [], used: pick ? pick.used : 0 };
}

/** Every one-filament print in the files, with what it takes. */
export const singles = files => files.flatMap(f => f.meta.plates.filter(p => p.filaments.length === 1 && p.filaments[0].grams > 0)
  .map(p => ({ file: f.id, plate: p.index, name: `${f.name.replace(/\.(gcode\.3mf|3mf|gcode)$/i, '')}${f.meta.plates.length > 1 ? `, plate ${p.index}` : ''}`, type: p.filaments[0].type, color: p.filaments[0].color, grams: p.filaments[0].grams, seconds: p.seconds || 0, thumb: p.thumb })));
