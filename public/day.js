// My day: say when you are home and when you sleep, and get a list of what to clear and start at which moment.
import { h, api, act, open, field, select, toast } from './ui.js';
import { app, iconButton, dueText } from './common.js';
import { runs } from './asks.js';
import { startDialog } from './jobs.js';

const HOUR = 36e5, zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayOf = t => { const d = new Date(t), gap = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5); return gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'long' }); };
/** The time, with its day when that is another one than the day of ref. */
const from_ = (t, ref) => (dayOf(t) === dayOf(ref) ? clock(t) : `${dayOf(t).replace(/^To/, 'to')} ${clock(t)}`), soften = t => t[0].toLowerCase() + t.slice(1);
const at = t => `${dayOf(t)}, ${clock(t)}`, nameOf = id => app.data.printers.find(p => p.id === id)?.name || '';
const save = b => api('POST', '/api/day', { ...b, tz: zone() });
let more = false, last = null; // the plan drawn before, shown while a new one is worked out

function hoursDialog(c) {
  const days = [['Monday', 1], ['Tuesday', 2], ['Wednesday', 3], ['Thursday', 4], ['Friday', 5], ['Saturday', 6], ['Sunday', 0]], clockIn = (name, label, hint) => field(label, h('input', { name, type: 'time', value: c[name], required: true }), hint);
  open('Your usual hours', [h('div', { class: 'pair' }, clockIn('up', 'Up at'), clockIn('sleep', 'Asleep by')),
    h('fieldset', { class: 'days' }, h('legend', null, 'Days you are away'), days.map(([n, d]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `d${d}`, checked: c.work.includes(d) }), h('span', null, n)))),
    h('div', { class: 'pair' }, clockIn('leave', 'Away from'), clockIn('back', 'Home at')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'remind', checked: c.remind }), h('span', null, 'Remind me half an hour before I leave or go to sleep', h('small', { class: 'dim', style: 'display:block' }, 'Only when there is something to clear and start. It comes as a Maintenance alert.')))],
  'Save', async d => { await save({ on: true, up: d.get('up'), leave: d.get('leave'), back: d.get('back'), sleep: d.get('sleep'), work: days.filter(([, n]) => d.get(`d${n}`)).map(([, n]) => n), remind: !!d.get('remind'), today: null }); toast('Saved'); app.render(true); },
  c.on && [h('button', { type: 'button', onclick: act(async () => { await save({ on: false }); document.querySelector('dialog').close(); app.render(true); }) }, 'Turn off')]);
}
/** "Home at 6, asleep by 11": the two times that change most, for today or for good. */
function hoursForm(c) {
  const t = c.today && c.today.date === new Date().toLocaleDateString('en-CA') ? c.today : null;
  return h('form', { class: 'dayform', onsubmit: async e => {
    e.preventDefault(); const d = new FormData(e.target), back = d.get('back'), sleep = d.get('sleep');
    try { await save(d.get('for') === 'today' ? { on: true, today: { back, sleep } } : { on: true, back, sleep, today: null }); app.render(true); } catch (x) { toast(x.message); }
  } }, field('Home at', h('input', { name: 'back', type: 'time', value: t?.back || c.back, required: true })), field('Asleep by', h('input', { name: 'sleep', type: 'time', value: t?.sleep || c.sleep, required: true })),
  field('For', select('for', [['today', 'Today only'], ['all', 'Every day I am away']], c.on ? 'today' : 'all')), h('button', { class: 'primary' }, 'Plan'), iconButton('setup', 'All your hours', () => hoursDialog(c)));
}

/** Gives a shared print to its printer, then opens the usual start dialog, with the later start filled in. */
async function begin(s) {
  let id = s.job;
  if (!id) { ({ job: id } = await api('POST', `/api/queue/${s.waiting}/assign`, { printerId: s.printer })); }
  for (let i = 0; i < 40; i++) {
    const j = app.data.jobs.find(x => x.id === id);
    if (j) return startDialog(j, { at: s.hold ? s.from : 0 });
    await new Promise(ok => setTimeout(ok, 100)); // the list arrives a moment later
  }
}
function stepLine(s) {
  const doing = [s.clear && `Take off ${s.clear}`, s.load.length > 0 && `load ${s.load.join(' and ')}`, `start ${s.name}`].filter(Boolean).join(', '), text = doing[0].toUpperCase() + doing.slice(1);
  return h('li', null, h('div', { class: 'grow' }, h('p', null, h('b', null, nameOf(s.printer)), ` ${text}`),
    h('p', { class: 'dim small' }, [s.hold ? `Set it to start at ${clock(s.from)}, when power is cheap` : '', s.sure ? `done ${from_(s.to, Math.max(s.at, Date.now()))}` : 'the file does not say how long it takes', s.sure && s.away && 'runs while you are away', s.due && (s.late ? h('span', { class: 'off' }, `late: ${soften(dueText(s.due))}`) : soften(dueText(s.due)))].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x])))),
  s.ready && runs() && h('button', { class: 'primary', 'aria-label': `${s.hold ? 'Set' : 'Start'} ${s.name} on ${nameOf(s.printer)}`, onclick: act(() => begin(s)) }, s.hold ? 'Set it' : 'Start'));
}
function chart(d) {
  const span = d.until - d.now, pc = t => Math.max(0, Math.min(100, (t - d.now) / span * 100)), ticks = [], first = new Date(d.now); first.setMinutes(0, 0, 0); first.setHours(Math.ceil((first.getHours() + 1) / 6) * 6);
  for (const t = new Date(first); t < d.until; t.setHours(t.getHours() + 6)) ticks.push(+t);
  const away = []; let from = d.now; for (const [a, b] of d.spans) { if (a > from) away.push([from, a]); from = Math.max(from, b); } if (from < d.until) away.push([from, d.until]);
  const bar = b => b.from < d.until && h('span', { class: `tbar ${b.kind}${b.late ? ' late' : ''}`, style: `left:${pc(b.from)}%;width:${Math.max(0.6, pc(b.to) - pc(b.from))}%`, title: `${b.name}\n${at(b.from)} to ${at(b.to)}` }, b.name);
  return h('div', { class: 'tline dayline' }, d.printers.map(p => [h('b', { class: 'title clip' }, p.name), h('div', { class: 'lane' }, away.map(([a, b]) => h('em', { style: `left:${pc(a)}%;width:${pc(b) - pc(a)}%` })), ticks.map(t => h('i', { style: `left:${pc(t)}%` })), (d.bars[p.id] || []).length ? d.bars[p.id].map(bar) : h('span', { class: 'dim small free' }, p.open ? 'Nothing planned' : 'Not available'))]),
    h('span'), h('div', { class: 'thours', 'aria-hidden': 'true' }, ticks.map((t, i) => (innerWidth >= 700 || i % 2 === 0) && h('span', { style: `left:${pc(t)}%` }, new Date(t).getHours() === 0 ? new Date(t).toLocaleDateString([], { weekday: 'short' }) : new Date(t).toLocaleTimeString([], { hour: 'numeric' })))));
}
function draw(d) {
  const visits = []; for (const s of d.steps) { const v = visits.at(-1); if (v && s.at - v.at < 15 * 60000) v.steps.push(s); else visits.push({ at: s.at, steps: [s] }); }
  const soon = v => v.at <= d.now + 10 * 60000, list = some => h('ol', { class: 'visits' }, some.map(v => h('li', null, h('h3', null, soon(v) ? 'Now' : at(v.at)), h('ul', null, v.steps.map(stepLine))))), most = d.printers.filter(p => p.open).length * 24, lost = d.lost.filter(x => x.why);
  return [d.late.length > 0 && h('p', { class: 'note' }, `${d.late.length === 1 ? `${d.late[0].name} would be` : `${d.late.length} prints would be`} late, even when started first.`),
    most > 0 && h('p', { class: 'dim' }, `${d.busy ? `${Math.round(d.busy)} hours of printing in the next 24, out of ${most} possible. ` : ''}${d.conf.on ? 'Gray is when you are away or asleep.' : 'Say when you are home, and the plan keeps the long prints for when you are away.'}`),
    chart(d),
    visits.length ? [list(visits.slice(0, 3)), visits.length > 3 && h('details', { open: more, ontoggle: e => { more = e.target.open; } }, h('summary', null, `After that (${visits.length - 3} more ${visits.length === 4 ? 'moment' : 'moments'})`), list(visits.slice(3)))] : h('p', { class: 'dim' }, 'There is nothing to plan. Add prints to the queue, and they are laid out here.'),
    lost.length > 0 && h('div', null, h('h3', null, 'Not in the plan'), h('ul', { class: 'plain small' }, lost.slice(0, 6).map(x => h('li', null, h('b', null, x.name), ` ${x.why}`)))),
    h('p', { class: 'dim small' }, 'Nothing starts by itself from here. You press Start at the printer and confirm its bed each time.')].flat().filter(Boolean);
}
export function dayPage() {
  const body = h('div', { class: 'stack' }, ...(last ? draw(last) : [h('p', { class: 'dim' }, 'Working out the plan…')]));
  api('GET', '/api/day').then(d => { last = d; body.replaceChildren(...draw(d)); }).catch(e => { if (!last) body.replaceChildren(h('p', { class: 'dim' }, e.message)); });
  return h('section', { class: 'panel myday', 'aria-label': 'My day' }, h('h2', null, 'My day'), h('p', { class: 'dim' }, 'What to take off and start, at the moments you are home, so the printers stand still as little as possible. It looks at what is loaded, cheap power and deadlines.'), runs() && hoursForm(app.data.day || {}), body);
}
