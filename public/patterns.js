// Failure patterns on the statistics page: which printer, filament or profile fails more often than the rest, and what to try.
// A pattern is only named when it is unlikely to be chance, so a single bad day doesn't blame a printer.
import { colorName } from './match.js';

const DAY = 864e5, kind = t => String(t || '').trim().toUpperCase();
const logs = [0]; const logFact = n => { for (let i = logs.length; i <= n; i++) logs[i] = logs[i - 1] + Math.log(i); return logs[n]; };
/** The chance of at least this many failures among n prints if they failed no more often than all others (Fisher's test). */
export function chance(f, n, F, N) {
  const choose = (a, b) => logFact(a) - logFact(b) - logFact(a - b); let p = 0;
  for (let k = f; k <= Math.min(n, F); k++) if (n - k <= N - F) p += Math.exp(choose(F, k) + choose(N - F, n - k) - choose(N, n));
  return Math.min(1, p);
}

/** rows: what /api/stats gives. Returns { judged, failed, list: [{ what, name, n, f, rate, rest, reason, advice }] }. */
/** want(group) keeps it to some groups, for the check before one print starts. */
export function failurePatterns(rows, { days = 0, printer = 0, want = null } = {}, names = new Map(), now = Date.now()) {
  const mine = rows.filter(r => (r.s === 'done' || r.s === 'failed') && (!days || r.t >= now - days * DAY) && (!printer || r.p === printer));
  const N = mine.length, F = mine.filter(r => r.s === 'failed').length, groups = new Map();
  const put = (what, name, r, more) => { const k = `${what}|${name}`; (groups.get(k) || groups.set(k, { what, name, ...more, rows: [] }).get(k)).rows.push(r); };
  for (const r of mine) {
    const mats = [...new Set((r.m || []).map(([t]) => kind(t)).filter(Boolean))], who = names.get(r.p);
    if (!printer && who) put('printer', who, r, { p: r.p });
    for (const m of mats) { put('material', m, r, { m }); if (!printer && who) put('pair', `${m} on ${who}`, r, { m, p: r.p }); }
    if (mats.length === 1 && r.k?.length === 1 && colorName(r.k[0])) put('filament', `${colorName(r.k[0])} ${mats[0]}`, r, { m: mats[0] });
    if (r.f) put('profile', r.f, r);
    if (r.n) put('file', r.n, r);
    put('length', r.d >= 8 * 3600 ? 'Prints of 8 hours or more' : 'Shorter prints', r);
  }
  const found = [];
  for (const g of groups.values()) {
    if (want && !want(g)) continue;
    const n = g.rows.length, bad = g.rows.filter(r => r.s === 'failed'), f = bad.length; if (n < 5 || f < 2 || N - n < 5 || g.name === 'Shorter prints') continue;
    const rate = f / n, rest = (F - f) / (N - n); if (rate < 0.1 || rate < rest * 1.5) continue;
    const p = chance(f, n, F, N); if (p > 0.08) continue;
    const why = [...Map.groupBy(bad.filter(r => r.r), r => r.r)].sort((a, b) => b[1].length - a[1].length)[0], reason = why && why[1].length >= 2 && why[1].length >= f * 0.4 ? why[0] : '';
    found.push({ ...g, n, f, rate: Math.round(rate * 100), rest: Math.round(rest * 100), reason, p, bad: new Set(bad) });
  }
  // The same failures often show up twice, as "PETG" and as "PETG on Snap". The clearest one is kept.
  found.sort((a, b) => a.p - b.p || b.f - a.f);
  const list = [];
  for (const g of found) if (!list.some(x => [...g.bad].filter(r => x.bad.has(r)).length >= Math.min(g.bad.size, x.bad.size) * 0.75)) list.push(g);
  return { judged: N, failed: F, blank: mine.filter(r => r.s === 'failed' && !r.r).length, list: list.slice(0, 5).map(({ rows: _, bad: __, p: ___, ...g }) => ({ ...g, advice: advice(g) })) };
}

export const WHY = {
  'Came off the bed': 'Wash the build plate with dish soap, try a 5° hotter bed and a brim, and check the first layer.',
  Spaghetti: 'Usually something came loose or a support gave way. Wash the plate, add a brim, and look at the supports in the preview.',
  'Clogged nozzle': 'Do a cold pull, and dry the filament. If it keeps happening, print 5 to 10° hotter or put in a new nozzle.',
  'Ran out of filament': 'Weigh these spools, so Print Bench can warn you before the start.',
  'Shifted layers': 'Check the belts, clean and grease the rods, and slow down travel moves.',
  'Poor quality': 'Dry the filament, then calibrate its flow and temperature.',
  'Power or network': 'Not the filament. Send the whole file first instead of streaming it, and put the printer on a steady supply.',
  'Wrong file or settings': 'Make a recipe or a profile for it, so the right settings are used every time.',
};
const STUFF = [[/^TPU|^TPE/, 'Flexible filament wants slow printing, no retraction or very little, and a dry spool. Feed it from outside the AMS.'], [/^PA|^PPA|NYLON/, 'Nylon has to be dried for 8 to 12 hours at 70 to 80° and printed from a dry box.'], [/CF|GF/, 'Filament with fibers wants a hardened nozzle of 0.4 mm or more, and drying first.'],
  [/^ABS|^ASA|^PC/, 'It warps in drafts: keep the door shut, let the chamber warm up for 10 minutes, and use a brim.'], [/^PETG|^PCTG/, 'Dry it at 65° for 6 to 8 hours, and print the first layer slower.'], [/^PLA/, 'PLA rarely needs more than a clean plate. With the door or lid open it clogs less.']];
function advice(g) {
  if (g.reason && WHY[g.reason]) return WHY[g.reason];
  if (g.what === 'printer') return 'Other printers do the same work with fewer failures, so look at this one: its nozzle, its plate, and what is due under Maintenance.';
  if (g.what === 'profile') return 'Compare a failed print with a good one in History, and try the same model with another profile.';
  if (g.what === 'file') return 'It is this model rather than the printer. Turn it, add a brim or supports, or slice it again.';
  if (g.what === 'length') return 'Long prints have more time to go wrong. Wash the plate before them, and turn on failure detection under Settings.';
  return STUFF.find(([r]) => r.test(g.m || ''))?.[1] || 'Dry this filament, and compare a failed print with a good one in History.';
}
