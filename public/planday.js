// The day planner's sums: when someone is home to clear a bed, and which print to start at each of those moments so that
// the printers sit still as little as possible. Used by the server and by the tests; nothing here touches a page.
const MIN = 60000, HOUR = 3600000, DAY = 864e5, CLEAR = 5 * MIN;
const family = t => String(t || '').toUpperCase().split(/[\s+-]/)[0];

// ---- clock times in someone's own time zone, as the server often runs in UTC
const formats = new Map();
const format = tz => formats.get(tz) || formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).get(tz);
/** { y, m, d, wd (0 is Sunday), h, min } of a moment, as a clock on that wall shows it. */
export function local(tz, at) {
  const p = Object.fromEntries(format(tz).formatToParts(at).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), h: +p.hour, min: +p.minute };
}
/** The moment a clock there shows this day and time. clock is "18:00"; day may run past the end of the month. */
export function wall(tz, y, m, d, clock = '00:00') {
  const [h, min] = clock.split(':').map(Number), want = Date.UTC(y, m - 1, d, h, min);
  let t = want;
  for (let i = 0; i < 2; i++) { const l = local(tz, t); t += want - Date.UTC(l.y, l.m - 1, l.d, l.h, l.min); } // twice, for the days the clocks change
  return t;
}
export const dateKey = (tz, at) => { const l = local(tz, at); return `${l.y}-${String(l.m).padStart(2, '0')}-${String(l.d).padStart(2, '0')}`; };

export const DAYCONF = { on: false, up: '07:00', leave: '08:00', back: '18:00', sleep: '23:00', work: [1, 2, 3, 4, 5], remind: false, tz: 'UTC', today: null };
/** The stretches someone is home and awake, [[from, to], …], merged and in order. Without hours set: always. */
export function homeSpans(conf, from, to) {
  if (!conf?.on) return [[from, to]];
  const out = [], put = (a, b) => { if (b > from && a < to && b > a) out.push([Math.max(a, from), Math.min(b, to)]); };
  for (let i = -1; ; i++) {
    const n = local(conf.tz, from), noon = wall(conf.tz, n.y, n.m, n.d + i, '12:00'), l = local(conf.tz, noon), at = c => wall(conf.tz, l.y, l.m, l.d, c);
    if (at('00:00') >= to) break;
    const special = conf.today && conf.today.date === dateKey(conf.tz, noon) ? conf.today : null, back = special?.back || conf.back, sleep = special?.sleep || conf.sleep;
    const night = start => (sleep <= start ? wall(conf.tz, l.y, l.m, l.d + 1, sleep) : at(sleep)); // "asleep by 00:30" is the next day
    if (special) { if (conf.work.includes(l.wd) && conf.up < conf.leave) put(at(conf.up), at(conf.leave)); put(at(back), night(back)); }
    else if (conf.work.includes(l.wd)) { if (conf.up < conf.leave) put(at(conf.up), at(conf.leave)); put(at(conf.back), night(conf.back)); }
    else put(at(conf.up), night(conf.up));
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.reduce((l, s) => { const last = l.at(-1); if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else l.push([...s]); return l; }, []);
}

/**
 * printers: [{ id, name, open, pace, types: [material families loaded], bars: [{ name, from, to, kind }], free, bed: what lies on it }]
 * pool: [{ key, name, job?, waiting?, only?: printer id, due, copies, options: [{ file, plate, seconds, types, fits: Set of printer ids }] }]
 * have(type): is there a spool of it at all. cheap: { is(t), next(t) } or null.
 * Gives { steps, bars, lost, late, busy } where a step is one thing to do at one printer at a moment you are home.
 */
export function planDay({ printers, pool, spans, now, until, have = () => true, cheap = null }) {
  const visit = t => { for (const [a, b] of spans) if (b - t > 2 * MIN && b > a) return Math.max(a, t); return Infinity; };
  /** When you are next back after being away: a print that can wait until then is not urgent. */
  const back = t => spans.find(([a]) => a > t)?.[0] ?? Infinity;
  const lanes = printers.map(p => ({ ...p, types: new Set(p.types), bars: [...p.bars], free: Math.max(now, p.free || now) }));
  const left = pool.map((x, i) => ({ ...x, i, copies: x.copies || 1 })), steps = [], lost = [], shut = new Set();
  const runs = (x, p) => (x.only && x.only !== p.id ? null : x.options.find(o => o.fits.has(p.id)));
  for (const x of left) {
    const can = lanes.filter(l => l.open && runs(x, l));
    const gone = can.length && can.every(l => runs(x, l).types.some(t => !l.types.has(family(t)) && !have(t)));
    if (!can.length) { lost.push({ ...x, why: x.only ? 'its printer is offline or out of service' : 'no printer that is on can run this file' }); x.copies = 0; }
    else if (gone) { lost.push({ ...x, why: `there is no ${runs(x, can[0]).types.find(t => !can[0].types.has(family(t)) && !have(t))} on any spool` }); x.copies = 0; }
  }
  for (let guard = 0; guard < 3000; guard++) {
    // The printer someone can get to first.
    const l = lanes.filter(x => x.open && !shut.has(x.id)).sort((a, b) => visit(a.free) - visit(b.free))[0], at = l ? visit(l.free) : Infinity;
    if (!l || at >= until) break;
    let best = null;
    for (const x of left) {
      const o = x.copies > 0 && runs(x, l); if (!o) continue;
      const load = [...new Set(o.types.filter(t => !l.types.has(family(t))))]; if (load.some(t => !have(t))) continue;
      const took = (o.seconds || 0) * 1000 * (l.pace || 1), from = at + (l.bed || load.length ? CLEAR : 0), to = from + took, seen = visit(to), idle = Math.min(48, (seen - to) / HOUR);
      const urgent = x.due && back(at) + took * x.copies + 2 * HOUR > x.due;
      // Least time standing still first. What would be late if it waited goes ahead of that, the earliest deadline first,
      // and short ones go first while you are there to change them.
      const score = (urgent ? -100 + Math.min(90, (x.due - now) / HOUR * 0.1) : idle - (x.due ? 0.5 : 0)) + (load.length ? 0.75 : 0) + Math.min(took / HOUR, 24) * 0.02 + x.i * 0.001;
      if (!best || score < best.score) best = { x, o, load, from, to, took, idle, seen, score };
    }
    if (!best) { shut.add(l.id); continue; }
    let { from, to } = best, hold = false;
    // Nobody is there when it ends anyway: let it wait for cheap power if it is still done before you are back.
    if (cheap && best.idle > 0.25 && !cheap.is(from)) {
      const h = cheap.next(from), end = h + best.took;
      if (h && h > from + 10 * MIN && h < now + 46 * HOUR && visit(end) === best.seen && !(best.x.due && end > best.x.due)) { from = h; to = end; hold = true; }
    }
    const { x, o, load } = best, late = !!x.due && to > x.due;
    const step = { at, printer: l.id, name: x.name, clear: l.bed || '', load, from, to, hold, away: best.idle > 0.25, due: x.due || null, late, file: o.file, plate: o.plate, key: x.key, sure: best.took > 0, ...(x.job && { job: x.job }), ...(x.waiting && { waiting: x.waiting }) };
    steps.push(step); l.bars.push({ name: x.name, from, to, kind: hold ? 'set' : x.job ? 'own' : 'shared', due: x.due, late });
    x.copies--; l.free = Math.max(to, at + MIN); l.bed = x.name; for (const t of load) l.types.add(family(t));
    if (!best.took) l.free = at + CLEAR; // the file does not say how long it takes
  }
  for (const x of left) if (x.copies > 0) lost.push({ ...x, why: 'there is no room for it in this plan' });
  steps.sort((a, b) => a.at - b.at || a.printer - b.printer);
  const bars = Object.fromEntries(lanes.map(l => [l.id, l.bars])), day = now + DAY;
  const busy = lanes.reduce((a, l) => a + l.bars.reduce((s, b) => s + Math.max(0, Math.min(b.to, day) - Math.max(b.from, now)), 0), 0) / HOUR;
  return { steps, bars, lost: lost.map(({ key, name, copies, why, due }) => ({ key, name, copies, why, due })), late: steps.filter(s => s.late), busy: Math.round(busy * 10) / 10 };
}
