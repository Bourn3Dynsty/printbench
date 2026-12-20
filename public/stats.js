// The statistics page: how much was printed, how well it went and what it used.
import { learnPanel } from './better.js';
import { failurePatterns } from './patterns.js';
import { h, api, select, toast } from './ui.js';
import { app, time, grams, table, choices, iconButton, saveTable } from './common.js';
import { tally, calendar } from './tally.js';
import { money as paid } from './cost.js';
import { trendsPanel } from './trends.js';

const view = { days: 30, printer: 0, measure: 'seconds' };
let rows = null, rowsFor = '';
const RANGES = [[30, '30 days'], [90, '90 days'], [365, '12 months'], [0, 'All time']];
const MEASURES = [['seconds', 'Print time'], ['prints', 'Prints'], ['grams', 'Filament']];
const hours = s => (s >= 360000 ? Math.round(s / 3600).toLocaleString() : (s / 3600).toFixed(s >= 36000 ? 0 : 1));
const say = { seconds: v => time(v), prints: v => `${v} ${v === 1 ? 'print' : 'prints'}`, grams };
const money = g => `${app.data.prefs.currency}${(g / 1000 * app.data.prefs.price).toFixed(2)}`;
const named = (b, unit) => (unit === 'month' ? b.from.toLocaleDateString([], { month: 'long', year: 'numeric' })
  : unit === 'week' ? `Week of ${b.from.toLocaleDateString([], { month: 'short', day: 'numeric' })}` : b.from.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }));
const short = (b, unit) => b.from.toLocaleDateString([], unit === 'month' ? { month: 'short' } : { month: 'short', day: 'numeric' });

/** How much longer (or shorter) prints really take on a printer than the slicer says, from its last finished prints. */
const paceText = id => { const x = app.data.printers.find(p => p.id === id)?.pace; if (!x) return '–'; const d = Math.round((x.pace - 1) * 100); return `${d > 0 ? '+' : ''}${d}%`; };
const panel = (title, ...kids) => h('section', { class: 'panel', 'aria-label': title }, h('h2', null, title), kids);

/** Round numbers for the side of the chart, in the unit it is read in. */
function ticks(top, measure) {
  const unit = measure === 'seconds' ? 3600 : 1, v = Math.max(top / unit, measure === 'prints' ? 2 : 1), p = 10 ** Math.floor(Math.log10(v));
  let gap = [0.5, 1, 2, 5, 10].map(x => x * p).find(x => v / x <= 4) || p * 10;
  if (measure === 'prints') gap = Math.max(1, Math.round(gap));
  const list = []; for (let x = 0; x < v + gap * 0.999; x += gap) list.push(+x.toFixed(3));
  return { max: list.at(-1) * unit, marks: list.map(x => [x * unit, measure === 'seconds' ? `${x} h` : measure === 'grams' ? (x >= 1000 ? `${x / 1000} kg` : `${x} g`) : String(x)]) };
}

function chart(t) {
  const m = view.measure, { max, marks } = ticks(Math.max(...t.buckets.map(b => b[m])), m), every = Math.ceil(t.buckets.length / (innerWidth < 700 ? 4 : 8));
  const tip = h('div', { class: 'tip', hidden: true });
  const point = (b, e) => {
    const bar = e.currentTarget, box = bar.closest('.plot').getBoundingClientRect(), r = bar.getBoundingClientRect();
    tip.replaceChildren(h('b', null, say[m](b[m])), h('span', null, named(b, t.unit)), m !== 'prints' && b.prints > 0 && h('span', null, say.prints(b.prints)));
    tip.hidden = false;
    const x = r.left - box.left + r.width / 2, half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, x))}px`;
  };
  return h('div', { class: 'chart' },
    h('div', { class: 'axis', 'aria-hidden': 'true' }, marks.map(([v, label]) => h('span', { style: `bottom:${v / max * 100}%` }, label))),
    h('div', { class: 'plot', onpointerleave: () => { tip.hidden = true; } }, marks.map(([v]) => h('i', { style: `bottom:${v / max * 100}%` })),
      h('div', { class: 'bars', role: 'list', 'aria-label': `${MEASURES.find(x => x[0] === m)[1]} by ${t.unit}` }, t.buckets.map(b => h('div', { class: 'bar', role: 'listitem', tabindex: '0', 'aria-label': `${named(b, t.unit)}: ${say[m](b[m])}`,
        onpointerenter: e => point(b, e), onpointerdown: e => point(b, e), onfocus: e => point(b, e), onblur: () => { tip.hidden = true; } }, h('span', { style: `height:${b[m] / max * 100}%` })))), tip),
    h('div', { class: 'dates', 'aria-hidden': 'true' }, t.buckets.map((b, i) => h('span', null, i % every === 0 && h('em', null, short(b, t.unit))))));
}

/** Names with bars, longest first. All in one color: the length is what is compared. */
const ranked = (list, text) => { const top = Math.max(...list.map(x => x.value), 1e-9); return h('ul', { class: 'ranked' }, list.map(x => h('li', null, h('span', null, x.name), h('b', null, text(x)), h('div', { class: 'track' }, h('div', { style: `width:${x.value / top * 100}%` })), x.note && h('small', null, x.note)))); };

/** A square for every day, darker the more was printed. */
function calendarPanel() {
  const weeks = innerWidth < 700 ? 20 : 53, days = calendar(rows, { weeks, printer: view.printer }), m = view.measure, top = Math.max(...days.map(d => d[m]), 1e-9), level = v => (v > 0 ? Math.max(1, Math.ceil(v / top * 4)) : 0);
  const tip = h('div', { class: 'tip', hidden: true }), busy = days.filter(d => d.prints).length, total = days.reduce((a, d) => a + d[m], 0);
  const point = e => {
    const el = e.target.closest('[data-i]'); if (!el) { tip.hidden = true; return; }
    const d = days[el.dataset.i], box = el.closest('.calbox').getBoundingClientRect(), r = el.getBoundingClientRect();
    tip.replaceChildren(h('b', null, d.prints ? say[m](d[m]) : 'Nothing printed'), h('span', null, d.at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })), d.prints > 0 && h('span', null, [m !== 'prints' && say.prints(d.prints), d.failed > 0 && `${d.failed} failed`].filter(Boolean).join(', ')));
    tip.hidden = false; const half = tip.offsetWidth / 2, x = r.left - box.left + r.width / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, x))}px`; tip.style.bottom = `${box.bottom - r.top + 4}px`;
  };
  const months = [...Map.groupBy(days, d => `${d.at.getFullYear()}-${d.at.getMonth()}`).values()];
  return panel('Day by day', h('p', { class: 'dim small' }, `Something was printed on ${busy} of the last ${days.length} days, ${say[m](total)} in all.`),
    h('div', { class: 'calbox', style: `--weeks:${weeks}`, onpointermove: point, onpointerdown: point, onpointerleave: () => { tip.hidden = true; } },
      h('div', { class: 'calmonths', 'aria-hidden': 'true' }, Array.from({ length: weeks }, (_, w) => { const d = days[w * 7].at, was = w && days[(w - 1) * 7].at; return h('span', null, (w ? was.getMonth() !== d.getMonth() : d.getDate() <= 14) && h('em', null, d.toLocaleDateString([], { month: 'short' }))); })),
      h('div', { class: 'cal', role: 'img', 'aria-label': `Printing on each of the last ${days.length} days. The table below has the months.` }, days.map((d, i) => h('i', { 'data-i': String(i), class: `l${level(d[m])}` }))), tip),
    h('p', { class: 'callegend dim small', 'aria-hidden': 'true' }, 'Less', [0, 1, 2, 3, 4].map(n => h('i', { class: `l${n}` })), 'More'),
    h('details', null, h('summary', null, 'Show as a table'), table(['Month', 'Days with a print:num', 'Prints:num', 'Print time:num', 'Filament:num'], months.reverse().map(list => [list[0].at.toLocaleDateString([], { month: 'long', year: 'numeric' }), String(list.filter(d => d.prints).length), String(list.reduce((a, d) => a + d.prints, 0)), time(list.reduce((a, d) => a + d.seconds, 0)), grams(list.reduce((a, d) => a + d.grams, 0))]))));
}
function recordsPanel({ longest, heaviest, day, row, rowNow }) {
  const line = (label, value, note) => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'dim small' }, label), h('p', { class: 'clip', title: note || null }, note)), h('b', { class: 'num' }, value));
  return panel('Records', h('ul', { class: 'queue records' }, longest && line('Longest print', time(longest.d), longest.n), heaviest && line('Most filament in one print', grams(heaviest.g), heaviest.n),
    day && line('Busiest day', say.prints(day.prints), day.at.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })), row > 1 && line('Most in a row without a failure', String(row), rowNow === row ? 'Still going' : `${rowNow} in a row now`)));
}

function tile(label, value, unit, note, now, before, better) {
  const change = before > 0 ? Math.round((now - before) / before * 100) : null;
  return h('div', { class: 'tile' }, h('h3', null, label), h('p', { class: 'value' }, value, unit && h('small', null, ` ${unit}`)), h('p', { class: 'dim small' }, note),
    better !== undefined && change !== null && h('p', { class: 'dim small' }, change === 0 ? 'Same as the time before' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the ${view.days === 365 ? '12 months' : `${view.days} days`} before`));
}

function exportCsv() {
  const name = new Map(app.data.printers.map(p => [p.id, p.name]));
  const lines = [['Ended', 'Printer', 'Print', 'Result', 'Minutes', 'Grams', 'Cost', 'Materials'], ...rows.map(r => [new Date(r.t).toISOString(), name.get(r.p), r.n, { done: 'Finished', failed: 'Failed', cancelled: 'Cancelled', unknown: 'Lost track' }[r.s], Math.round(r.d / 60), r.g === null ? '' : r.g.toFixed(1), r.c === null ? '' : r.c.toFixed(2), r.m.map(([t, g]) => `${t || 'Not stated'} ${g.toFixed(1)} g`).join('; ')])];
  saveTable(lines, 'print-bench-prints.csv');
}

function body() {
  const t = tally(rows, view), names = new Map(app.data.printers.map(p => [p.id, p.name])), priced = app.data.prefs.price > 0;
  if (!t.prints) return [h('div', { class: 'empty' }, h('h2', null, 'Nothing finished in this time'), h('p', { class: 'dim' }, 'Choose a longer time, or come back after the next print.'))];
  const others = [t.failed && `${t.failed} failed`, t.cancelled && `${t.cancelled} cancelled`, t.unknown && `${t.unknown} lost track of`].filter(Boolean).join(', ');
  return [
    h('div', { class: 'tiles' },
      tile('Prints', t.prints.toLocaleString(), '', `${t.done} finished${others ? `, ${others}` : ''}`, t.prints, t.before?.prints, true),
      tile('Success', t.rate === null ? '–' : `${t.rate}%`, '', t.rate === null ? 'No print has finished or failed yet' : 'Finished, out of finished and failed'),
      tile('Print time', hours(t.seconds), 'hours', t.longest ? `Longest: ${t.longest.n}, ${time(t.longest.d)}` : 'Includes pauses', t.seconds, t.before?.seconds, true),
      tile('Filament', t.grams >= 1000 ? (t.grams / 1000).toFixed(2) : Math.round(t.grams).toString(), t.grams >= 1000 ? 'kg' : 'g', [t.noGrams && `${say.prints(t.noGrams)} did not say how much`].filter(Boolean).join('. ') || 'Counted up to where each print stopped', t.grams, t.before?.grams, true),
      t.wh > 0 && tile('Energy', (t.wh / 1000).toFixed(t.wh >= 10000 ? 0 : 1), 'kWh', `Measured by smart plugs, for ${t.measured} of ${t.prints} prints`, t.wh, t.before?.wh, true),
      t.cost > 0 && tile('Cost', paid(app.data.prefs, t.cost), '', `${paid(app.data.prefs, t.cost / t.costed)} for an average print${t.costed < t.prints ? `. ${t.prints - t.costed} of ${t.prints} have no price yet` : ''}`, t.cost, t.before?.cost, true)),
    h('section', { class: 'panel', 'aria-label': 'Over time' },
      h('div', { class: 'row between wrap' }, h('h2', null, `By ${t.unit}`), choices('What to show', MEASURES, view.measure, v => { view.measure = v; draw(); })),
      chart(t), h('details', null, h('summary', null, 'Show as a table'), table([t.unit[0].toUpperCase() + t.unit.slice(1), 'Prints:num', 'Print time:num', 'Filament:num'], t.buckets.filter(b => b.prints).map(b => [named(b, t.unit), String(b.prints), time(b.seconds), grams(b.grams)])))),
    calendarPanel(),
    h('div', { class: 'halves' },
      panel('By printer', ranked(t.printers.map(p => ({ name: names.get(p.id), value: p.seconds, p })), x => time(x.p.seconds)), table(['Printer', 'Prints:num', 'Success:num', 'In use:num', 'Real time vs slicer:num'], t.printers.map(p => [names.get(p.id), String(p.prints), p.rate === null ? '–' : `${p.rate}%`, `${Math.min(100, Math.round(p.seconds / (t.span * 86400) * 100))}%`, paceText(p.id)]))),
      panel('By material', t.materials.length ? ranked(t.materials.map(([name, g]) => ({ name, value: g, note: priced && `About ${money(g)}` })), x => grams(x.value)) : h('p', { class: 'dim' }, 'None of these prints said which filament they used.'))),
    patternsPanel(rows, view), learnPanel(),
    trendsPanel(rows, view),
    (t.failed > 0 && (t.typeRates.length > 1 || t.timeRates.length > 1)) && h('div', { class: 'halves' },
      t.typeRates.length > 1 && panel('Success by material', table(['Material', 'Prints:num', 'Failed:num', 'Success:num'], t.typeRates.map(x => [x.name, String(x.prints), String(x.failed), x.rate === null ? '–' : `${x.rate}%`])),
        h('p', { class: 'dim small' }, 'A print with several materials counts for each of them.')),
      t.timeRates.length > 1 && panel('Success by time started', table(['Started', 'Prints:num', 'Failed:num', 'Success:num'], t.timeRates.map(x => [x.name, String(x.prints), String(x.failed), x.rate === null ? '–' : `${x.rate}%`])))),
    h('div', { class: 'halves' }, recordsPanel(t.records), t.lengthRates.length > 1 && panel('Success by length of print', table(['Length', 'Prints:num', 'Failed:num', 'Success:num'], t.lengthRates.map(x => [x.name, String(x.prints), String(x.failed), x.rate === null ? '–' : `${x.rate}%`])), h('p', { class: 'dim small' }, 'Counted by how long each print ran, so a long print that failed early counts as a short one.'))),
    t.reasons.length > 0 && panel('Why prints failed', ranked(t.reasons.map(([name, value]) => ({ name, value })), x => say.prints(x.value)), t.reasons.some(([n]) => n === 'Not stated') && h('p', { class: 'dim small' }, 'Open a print in History to say why it failed.')),
    t.people.length > 0 && panel('By person', table(['Started by', 'Prints:num', 'Success:num', 'Print time:num', 'Filament:num'], t.people.map(p => [p.name, String(p.prints), p.rate === null ? '–' : `${p.rate}%`, time(p.seconds), p.grams ? grams(p.grams) : ''])), h('p', { class: 'dim small' }, 'Only prints started by someone with their own sign-in.')),
    panel('Printed most', table(['Print', 'Times:num', 'Print time:num', 'Filament:num'], t.names.map(n => [n.name, String(n.prints), time(n.seconds), n.grams ? grams(n.grams) : '']))),
  ].filter(Boolean);
}

const draw = () => {
  const el = document.querySelector('.stats .results'); if (!el) return;
  const back = document.activeElement?.closest('.choices') && el.contains(document.activeElement);
  el.replaceChildren(...body());
  if (back) el.querySelector('.choices [aria-pressed=true]').focus(); // keeps the keyboard where it was
};

export const statsPage = () => h('div', { class: 'stats' }, h('p', { class: 'dim' }, 'Adding up your prints…'));
export async function loadStats() {
  const { history, printers, prefs } = app.data, key = JSON.stringify([prefs, history[0]?.id, history.length, history[0]?.ended, history.map(j => j.status + j.reason)]);
  try { if (!rows || rowsFor !== key) { ({ rows } = await api('GET', '/api/stats')); rowsFor = key; } } catch (e) { toast(e.message); return; }
  const page = document.querySelector('.stats'); if (!page) return;
  if (!printers.some(p => p.id === view.printer)) view.printer = 0;
  if (!rows.length) return page.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No prints yet'), h('p', { class: 'dim' }, 'Once prints have ended, this page shows how many there were, how long they took and what they used.')));
  page.replaceChildren(h('div', { class: 'row filters' }, choices('Time', RANGES, view.days, v => { view.days = v; draw(); }),
    printers.length > 1 && select('printer', [[0, 'All printers'], ...printers.map(p => [p.id, p.name])], view.printer, { 'aria-label': 'Printer', onchange: e => { view.printer = +e.target.value; draw(); } }),
    h('span', { class: 'grow' }), iconButton('download', 'Download all as CSV', exportCsv)), h('div', { class: 'results' }));
  draw();
}

/** Which printer, filament or profile fails more than the rest. */
const SUBJECT = { printer: g => g.name, material: g => `${g.name} prints`, filament: g => g.name, pair: g => g.name, profile: g => `The profile "${g.name}"`, file: g => g.name, length: g => g.name };

function patternsPanel(rows, view) {
  const names = new Map(app.data.printers.map(p => [p.id, p.name])), r = failurePatterns(rows, view, names);
  if (!r.failed) return null;
  return h('section', { class: 'panel', 'aria-label': 'Failure patterns' }, h('h2', null, 'Failure patterns'),
    r.list.length ? h('ul', { class: 'patterns' }, r.list.map(g => h('li', null, h('p', null, h('b', null, SUBJECT[g.what](g)), ` failed ${g.f} of ${g.n} times (${g.rate}%). Everything else: ${g.rest}%.`), g.reason && h('p', { class: 'small' }, `Most often: ${g.reason.toLowerCase()}.`), h('p', { class: 'dim small' }, g.advice))))
      : h('p', { class: 'dim' }, r.judged < 12 ? 'There are too few prints in this time to see a pattern.' : `${r.failed} of ${r.judged} prints failed, but no printer, filament, profile or model stands out.`),
    r.blank > 2 && r.blank > r.failed / 3 && h('p', { class: 'dim small' }, `${r.blank} failed prints don't say why. Open them in History and pick a reason, and the advice here gets better.`));
}
