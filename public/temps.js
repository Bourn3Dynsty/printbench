// The last hour of temperatures on a printer's page.
import { h, api } from './ui.js';
import { table } from './common.js';

const LINES = ['Nozzle in use', 'Bed', 'Chamber'], W = 600, H = 170, HOUR = 3600000;
const svg = (tag, at, ...kids) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(at)) el.setAttribute(k, v); el.append(...kids); return el; };
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function draw(el, rows) {
  const used = LINES.map((name, i) => ({ name, i: i + 1 })).filter(l => rows.some(r => r[l.i] !== null));
  if (rows.length < 3 || !used.length) return el.replaceChildren(h('p', { class: 'dim' }, 'The chart fills in while Print Bench runs.'));
  const end = rows.at(-1)[0], start = Math.max(end - HOUR, rows[0][0]), top = Math.max(50, ...rows.flatMap(r => r.slice(1).map(v => v ?? 0))), step = top > 150 ? 100 : top > 60 ? 50 : 25, max = Math.ceil((top + 5) / step) * step;
  const x = t => (t - start) / (end - start) * W, y = v => H - v / max * H;
  // A gap in contact is a gap in the line, not a straight guess across it.
  const path = i => { let d = '', pen = false; for (const r of rows) { if (r[i] === null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(r[0]).toFixed(1)} ${y(r[i]).toFixed(1)}`; pen = true; } return d; };
  const cross = svg('line', { y1: 0, y2: H, class: 'cross', visibility: 'hidden' }), tip = h('div', { class: 'tip', hidden: true });
  const pic = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Temperatures since ${clock(start)}. Now ${used.map(l => `${l.name} ${rows.at(-1)[l.i] ?? 'unknown'}°`).join(', ')}` }, ...used.map(l => svg('path', { d: path(l.i), class: `s${l.i}` })), cross);
  const marks = []; for (let v = 0; v <= max; v += step) marks.push(v);
  const plot = h('div', { class: 'plot temps2', onpointermove: e => {
    const b = plot.getBoundingClientRect(), t = start + (e.clientX - b.left) / b.width * (end - start), r = rows.reduce((a, c) => (Math.abs(c[0] - t) < Math.abs(a[0] - t) ? c : a)), at = x(r[0]) / W * b.width;
    for (const k of ['x1', 'x2']) cross.setAttribute(k, x(r[0])); cross.setAttribute('visibility', 'visible');
    tip.replaceChildren(h('b', null, clock(r[0])), ...used.map(l => h('span', null, h('i', { class: `key s${l.i}` }), `${l.name} ${r[l.i] === null ? 'unknown' : `${r[l.i]}°`}`)));
    tip.hidden = false; const half = tip.offsetWidth / 2; tip.style.left = `${Math.max(half, Math.min(b.width - half, at))}px`;
  }, onpointerleave: () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); } }, marks.map(v => h('i', { style: `bottom:${v / max * 100}%` })), pic, tip);
  const every = Math.max(1, Math.round(rows.length / 12)), was = el.querySelector('details')?.open;
  el.replaceChildren(h('div', { class: 'legend' }, used.map(l => h('span', null, h('i', { class: `key s${l.i}` }), l.name))),
    h('div', { class: 'chart low' }, h('div', { class: 'axis', 'aria-hidden': 'true' }, marks.map(v => h('span', { style: `bottom:${v / max * 100}%` }, `${v}°`))), plot, h('div', { class: 'dates ends', 'aria-hidden': 'true' }, h('span', null, clock(start)), h('span', null, clock(end)))),
    h('details', { open: !!was }, h('summary', null, 'Show as a table'), table(['Time', ...used.map(l => `${l.name}:num`)], rows.filter((_, i) => i % every === 0).map(r => [clock(r[0]), ...used.map(l => (r[l.i] === null ? '–' : `${r[l.i]}°`))]))));
}

/** Keeps itself up to date while it is on the page. */
export function tempChart(p) {
  const el = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Loading…'));
  (async () => {
    await new Promise(r => setTimeout(r));
    while (el.isConnected) {
      if (!document.hidden && !el.querySelector('.tip:not([hidden])')) try { draw(el, (await api('GET', `/api/printers/${p.id}/temps`)).rows); } catch { /* tried again below */ }
      await new Promise(r => setTimeout(r, 10000));
    }
  })();
  return el;
}
