// Adds up finished prints for the statistics page, in the time zone of whoever is looking.
const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; }; // right across clock changes

function sums(rows) {
  const n = s => rows.filter(r => r.s === s).length, done = n('done'), failed = n('failed');
  return {
    prints: rows.length, done, failed, cancelled: n('cancelled'), unknown: n('unknown'),
    // Stopping a print yourself, or losing track of it, says nothing about how well the printer works.
    rate: done + failed ? Math.round(done / (done + failed) * 100) : null,
    seconds: rows.reduce((a, r) => a + r.d, 0), grams: rows.reduce((a, r) => a + (r.g || 0), 0), noGrams: rows.filter(r => r.g === null).length, cost: rows.reduce((a, r) => a + (r.c || 0), 0), wh: rows.reduce((a, r) => a + (r.e || 0), 0), measured: rows.filter(r => r.e > 0).length,
  };
}

/** days: how far back to look, or 0 for everything. Days, weeks or months are chosen to fit. */
export function tally(all, { days, now = Date.now(), printer = 0 }) {
  const rows = printer ? all.filter(r => r.p === printer) : all;
  const today = dayStart(now), end = addDays(today, 1);
  const first = days ? addDays(today, 1 - days) : dayStart(rows.length ? Math.min(...rows.map(r => r.t)) : addDays(today, -29));
  const span = Math.round((end - first) / 864e5), unit = span <= 31 ? 'day' : span <= 120 ? 'week' : 'month';
  const inside = rows.filter(r => r.t >= first && r.t < end);

  let at = new Date(first);
  if (unit === 'week') at = addDays(at, -((at.getDay() + 6) % 7)); // weeks start on Monday
  if (unit === 'month') at.setDate(1);
  const buckets = [];
  while (at < end) {
    const next = unit === 'month' ? new Date(at.getFullYear(), at.getMonth() + 1, 1) : addDays(at, unit === 'week' ? 7 : 1);
    buckets.push({ from: at, to: next, ...sums(inside.filter(r => r.t >= at && r.t < next)) });
    at = next;
  }

  const weight = new Map(), names = new Map(), printers = new Map(), reasons = new Map(), people = new Map(), byType = new Map(), byTime = new Map();
  const PARTS = ['Night (0–6)', 'Morning (6–12)', 'Afternoon (12–18)', 'Evening (18–24)'];
  for (const r of inside) {
    if (r.s === 'failed') reasons.set(r.r || 'Not stated', (reasons.get(r.r || 'Not stated') || 0) + 1);
    for (const [type, g] of r.m) weight.set(type || 'Not stated', (weight.get(type || 'Not stated') || 0) + g);
    const x = names.get(r.n) || { name: r.n, prints: 0, seconds: 0, grams: 0 };
    x.prints++; x.seconds += r.d; x.grams += r.g || 0; names.set(r.n, x);
    printers.set(r.p, [...(printers.get(r.p) || []), r]);
    if (r.w) people.set(r.w, [...(people.get(r.w) || []), r]);
    // Which filament and which time of day fail most: every material in a print counts that print.
    for (const type of new Set(r.m.map(([type]) => type).filter(Boolean))) byType.set(type, [...(byType.get(type) || []), r]);
    const part = PARTS[Math.floor(new Date(r.t - r.d * 1000).getHours() / 6)];
    byTime.set(part, [...(byTime.get(part) || []), r]);
  }
  const start = days ? addDays(first, -days) : null;
  return {
    ...sums(inside), unit, from: first, span, buckets,
    before: days ? sums(rows.filter(r => r.t >= start && r.t < first)) : null,
    reasons: [...reasons].sort((a, b) => b[1] - a[1]),
    typeRates: [...byType].map(([name, list]) => ({ name, ...sums(list) })).sort((a, b) => b.prints - a.prints),
    timeRates: PARTS.filter(p => byTime.has(p)).map(name => ({ name, ...sums(byTime.get(name)) })),
    materials: [...weight].filter(([, g]) => g > 0).sort((a, b) => b[1] - a[1]),
    printers: [...printers].map(([id, list]) => ({ id, ...sums(list) })).sort((a, b) => b.seconds - a.seconds),
    people: [...people].map(([name, list]) => ({ name, ...sums(list) })).sort((a, b) => b.prints - a.prints),
    names: [...names.values()].sort((a, b) => b.prints - a.prints || b.seconds - a.seconds).slice(0, 8),
    longest: inside.reduce((a, r) => (r.s === 'done' && r.d > (a?.d || 0) ? r : a), null),
  };
}
