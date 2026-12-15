// The queue as a timeline: one row per printer, with what could run when.
import { h } from './ui.js';
import { app, time, choices, dueText } from './common.js';
import { plan } from './plan.js';
import { fitting } from './queue.js';

const HOUR = 3600000, RANGES = [[24, '1 day'], [72, '3 days'], [168, '1 week']], GAP = { 24: 4, 72: 12, 168: 24 };
const KIND = { now: 'Printing', own: "In that printer's queue", set: 'Starts by itself', shared: 'Any printer, best guess' };
let range = 24;
const at = t => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export const planNow = () => plan(app.data, (f, p, w) => fitting(f, w.tag).includes(p));
export function timeline() {
  const el = h('section', { class: 'panel', 'aria-label': 'Timeline' });
  const draw = () => {
    const t = planNow(), now = Date.now(), span = range * HOUR, gap = GAP[range], pc = x => (x - now) / span * 100;
    const first = new Date(now); first.setMinutes(0, 0, 0); first.setHours(Math.ceil((first.getHours() + 1) / gap) * gap);
    const ticks = []; for (const d = new Date(first); d - now < span; d.setHours(d.getHours() + gap)) ticks.push(+d);
    const used = [...new Set(t.lanes.flatMap(l => l.bars.map(b => b.kind)))];
    const bar = (b, p) => b.from - now < span && h('button', { class: `tbar ${b.kind}${b.late ? ' late' : ''}`, style: `left:${Math.max(0, pc(b.from))}%;width:${Math.max(0.6, Math.min(100, pc(b.to)) - Math.max(0, pc(b.from)))}%`,
      title: `${b.name}\n${KIND[b.kind]}\n${b.kind === 'now' ? 'Now' : at(b.from)} to ${b.sure ? at(b.to) : 'unknown: the file does not say how long it takes'}${b.due ? `\n${dueText(b.due)}${b.late ? ', late' : ''}` : ''}`,
      'aria-label': `${b.name} on ${p.name}, ${KIND[b.kind]}, until ${at(b.to)}${b.late ? ', late' : ''}`, onclick: () => app.go(`printer/${p.id}`) }, h('span', null, b.late && h('b', null, 'Late '), b.name));
    el.replaceChildren(...[h('div', { class: 'row between wrap' }, h('h2', null, 'Timeline'), choices('How far ahead', RANGES, range, v => { range = v; draw(); })),
      t.late.length > 0 && h('p', { class: 'note' }, `${t.late.length === 1 ? `${t.late[0].name} would be` : `${t.late.length} prints would be`} late. Sort the queue by deadline, or move prints to another printer.`),
      h('div', { class: 'tline' }, t.lanes.map(l => [h('button', { class: 'title clip', onclick: () => app.go(`printer/${l.p.id}`) }, l.p.name),
        h('div', { class: 'lane' }, ticks.map(x => h('i', { style: `left:${pc(x)}%` })), l.bars.length ? l.bars.map(b => bar(b, l.p)) : h('span', { class: 'dim small free' }, l.p.is_out ? 'Out of service' : l.p.status.online ? 'Free' : 'Offline'))]),
      h('span'), h('div', { class: 'thours', 'aria-hidden': 'true' }, ticks.map((x, i) => (i % (innerWidth < 700 ? 2 : 1) === 0) && h('span', { style: `left:${pc(x)}%` }, range === 168 || new Date(x).getHours() === 0 ? new Date(x).toLocaleDateString([], { weekday: 'short', day: 'numeric' }) : new Date(x).toLocaleTimeString([], { hour: 'numeric' }))))),
      used.length > 0 && h('div', { class: 'legend' }, used.map(k => h('span', null, h('i', { class: `tkey ${k}` }), KIND[k]))),
      t.lost.length > 0 && h('p', { class: 'dim small' }, `Not shown, because no printer here can run them now: ${[...new Set(t.lost.map(w => w.name))].join(', ')}.`),
      h('p', { class: 'dim small' }, `${t.end > now ? `Everything could be done ${at(t.end)}, in ${time((t.end - now) / 1000)}. ` : ''}This assumes someone starts each print within 10 minutes of the one before.`)].filter(Boolean));
  };
  draw();
  return el;
}
