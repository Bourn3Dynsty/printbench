// Filament trends on the statistics page: what each material is used for, whether that is rising, how often it fails,
// what is wasted in prints that didn't finish, what it costs, and how long what you have will last at this pace.
import { h } from './ui.js';
import { app, grams, table } from './common.js';
import { money } from './cost.js';

const DAY = 864e5, kind = t => String(t || '').trim().toUpperCase() || 'Not stated';

/** Numbers per material for the chosen time, and the same length of time before it. */
export function filamentTrends(rows, { days, printer }, now = Date.now()) {
  const { spools, prefs } = app.data, span = days ? days * DAY : 0, from = days ? now - span : 0;
  const mine = r => !printer || r.p === printer, list = new Map();
  const of = k => list.get(k) || list.set(k, { name: k, grams: 0, before: 0, prints: 0, done: 0, failed: 0, wasted: 0, month: 0 }).get(k);
  for (const r of rows) {
    if (!mine(r) || !r.m?.length) continue;
    const now30 = r.t > now - 30 * DAY;
    for (const [t, g] of r.m) {
      const x = of(kind(t));
      if (now30) x.month += g;
      if (r.t >= from) {
        x.grams += g; x.prints++;
        if (r.s === 'done') x.done++; else if (r.s === 'failed') x.failed++;
        if (r.s === 'failed' || r.s === 'cancelled') x.wasted += g;
      } else if (days && r.t >= from - span) x.before += g;
    }
  }
  // What a kilogram cost you: the spools you have of it, or the price in Settings.
  const perKg = k => { const s = spools.filter(x => kind(x.material) === k && x.price > 0 && x.total > 0); return s.length ? s.reduce((a, x) => a + x.price / x.total * 1000, 0) / s.length : prefs.price || 0; };
  const out = [...list.values()].filter(x => x.grams > 0).map(x => {
    const left = spools.filter(s => kind(s.material) === x.name).reduce((a, s) => a + s.remaining, 0), pace = x.month / 30;
    return { ...x, cost: x.grams / 1000 * perKg(x.name), wasteCost: x.wasted / 1000 * perKg(x.name), change: days && x.before > 0 ? Math.round((x.grams - x.before) / x.before * 100) : null,
      rate: x.done + x.failed ? Math.round(x.done / (x.done + x.failed) * 100) : null, left, lasts: pace > 0 && left > 0 ? Math.round(left / pace) : null };
  });
  return out.sort((a, b) => b.grams - a.grams);
}

export function trendsPanel(rows, view) {
  const list = filamentTrends(rows, view), prefs = app.data.prefs;
  if (!list.length) return null;
  const pay = v => (v > 0 ? money(prefs, v) : '–'), top = Math.max(...list.map(x => x.grams));
  const wasted = list.reduce((a, x) => a + x.wasted, 0), wasteCost = list.reduce((a, x) => a + x.wasteCost, 0);
  const change = x => (x.change === null ? '' : x.change === 0 ? 'same as before' : `${x.change > 0 ? 'up' : 'down'} ${Math.abs(x.change)}%`);
  const soon = list.filter(x => x.lasts !== null && x.lasts <= 21);
  return h('section', { class: 'panel', 'aria-label': 'Filament trends' }, h('h2', null, 'Filament trends'),
    h('ul', { class: 'ranked' }, list.slice(0, 8).map(x => h('li', null, h('span', null, x.name), h('b', null, grams(x.grams)), h('div', { class: 'track' }, h('div', { style: `width:${x.grams / top * 100}%` })),
      h('small', null, [change(x), x.rate !== null && `${x.rate}% finished`, x.wasted > 0 && `${grams(x.wasted)} in prints that didn't finish`, x.cost > 0 && `about ${pay(x.cost)}`].filter(Boolean).join(' · '))))),
    wasted > 0 && h('p', { class: 'dim small' }, `Prints that failed or were cancelled used ${grams(wasted)}${wasteCost > 0 ? `, about ${pay(wasteCost)}` : ''}. Open one in History and ask the AI why it failed.`),
    soon.length > 0 && h('p', { class: 'note' }, `At the pace of the last 30 days, ${soon.map(x => `${x.name} runs out in about ${x.lasts} ${x.lasts === 1 ? 'day' : 'days'}`).join(', ')}. The Shop page compares prices for it.`),
    h('details', null, h('summary', null, 'Show as a table'), table(['Material', 'Used:num', 'Change:num', 'Finished:num', 'Not finished:num', 'Cost:num', 'On hand:num', 'Lasts:num'],
      list.map(x => [x.name, grams(x.grams), change(x) || '–', x.rate === null ? '–' : `${x.rate}%`, x.wasted ? grams(x.wasted) : '–', pay(x.cost), x.left ? grams(x.left) : '–', x.lasts === null ? '–' : `${x.lasts} days`]))),
    h('p', { class: 'dim small' }, 'Change compares with the same length of time before. Cost uses what your spools of that material cost, or the price per kilogram in Settings.'));
}
