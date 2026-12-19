// The shared queue: prints that are not tied to a printer yet, and which printer suits each one.
import { h, api, act, open, ask, field, show, dialog, toast } from './ui.js';
import { app, onlyText, heldText, time, grams, ACTIVE, STATE, isFree, lookOf, thumb, icon, iconButton, choices, figure, dueText, dueField, dueFrom, dueClass } from './common.js';
import { timeline } from './timeline.js';
import { queueView, waitingOn, startDialog, sameMaterial, tagField } from './jobs.js';
import { asksPanel, runs } from './asks.js';
import { costs, priced, money } from './cost.js';
import { adviceOn } from './advice.js';
import { dayPage } from './day.js';
import { savesChanges, groupDialog } from './colors.js';

const fileOf = w => app.data.files.find(f => f.id === w.file_id);
/** tag keeps it to the printers with that tag. */
export const fitting = (f, tag = '') => app.data.printers.filter(p => (!tag || p.tags.some(t => t.toLowerCase() === tag.toLowerCase())) && f.name.toLowerCase().endsWith(app.data.models[p.model].ext) && (!f.meta.printerModel || f.meta.printerModel === app.data.models[p.model].name));

/** How well each printer suits a print right now, best first. why says what stands in the way. */
export function suits(w) {
  const f = fileOf(w); if (!f) return [];
  const need = f.meta.plates.find(x => x.index === w.plate)?.filaments || [];
  return fitting(f, w.tag).map(p => {
    const s = p.status, slots = s.slots || [], missing = [...new Set(need.filter(x => !slots.some(y => y.type && sameMaterial(y.type, x.type))).map(x => x.type || 'filament'))];
    const busy = app.data.jobs.some(j => j.printer_id === p.id && ['sending', 'starting', 'printing'].includes(j.status)), ready = isFree(s) && !p.is_out && !busy;
    const why = p.is_out ? 'Out of service' : !s.online ? 'Offline' : ACTIVE.includes(s.state) ? `${STATE[s.state]}${s.remaining > 0 ? `, ${time(s.remaining)} left` : ''}` : s.working ? `Busy: ${s.doing}` : busy ? 'Getting another print' : s.state === 'error' ? STATE.error : missing.length ? `No ${missing.join(' or ')} loaded` : 'Ready, with the right material';
    const held = heldText(p);
    return { p, ready, missing, why: held ? `${held.replace(/: .*/, '')}. ${why}` : why, score: (ready ? 4 : 0) + (missing.length ? 0 : 2) - waitingOn(p).length / 10 + (p.is_out ? -9 : 0) + (held ? -3 : 0) };
  }).sort((a, b) => b.score - a.score);
}

/** Hands one copy to a printer, then opens the usual start dialog when it can begin now. */
async function give(w, r) {
  const { job } = await api('POST', `/api/queue/${w.id}/assign`, { printerId: r.p.id });
  if (!r.ready) return;
  for (let i = 0; i < 40; i++) {
    const j = app.data.jobs.find(x => x.id === job);
    if (j) return startDialog(j);
    await new Promise(ok => setTimeout(ok, 100)); // the list arrives a moment later
  }
}
function chooseDialog(w) {
  const more = new Map();
  adviceOn(w.file_id, w.plate).then(a => { for (const x of a.printers) { const el = more.get(x.id); if (el && x.ok && !x.other) el.textContent = [x.id === a.best && 'Best choice', x.seconds && time(x.seconds), x.cost > 0 && money(app.data.prefs, x.cost), `${x.rate}% come out well`].filter(Boolean).join(' · '); } }).catch(() => {});
  show(`Where should ${w.name} print?`, h('div', { class: 'stack' }, suits(w).map(r => h('button', { class: 'line', disabled: !!r.p.is_out, onclick: act(async () => { dialog.close(); await give(w, r); }) },
    h('span', null, r.p.name, h('small', null, r.why), (() => { const el = h('small', { class: 'dim num' }); more.set(r.p.id, el); return el; })()), h('span', { class: 'dim small' }, r.ready ? 'Start' : 'Add to its queue')))), h('button', { onclick: () => dialog.close() }, 'Cancel'));
}
const editDialog = w => open('Edit', [h('p', { class: 'dim' }, w.name), field('Copies', h('input', { name: 'copies', type: 'number', min: '1', max: '50', value: String(w.copies), required: true })), field('Note', h('input', { name: 'note', maxlength: '200', value: w.note, placeholder: 'For whom, or what to watch for' })), dueField(w.due), tagField(w.tag)],
  'Save', d => api('POST', `/api/queue/${w.id}`, { copies: +d.get('copies'), note: d.get('note'), due: dueFrom(d.get('due')), tag: d.get('tag') || '' }),
  [h('button', { type: 'button', class: 'danger', onclick: () => ask('Remove from the queue?', `${w.name} stays in your files.`, 'Remove', () => api('DELETE', `/api/queue/${w.id}`)) }, 'Remove'),
    h('button', { type: 'button', title: 'Adds the same print again at the end of the queue', onclick: act(async () => { await api('POST', '/api/jobs', { fileId: w.file_id, plate: w.plate, copies: w.copies, note: w.note, due: w.due, tag: w.tag || '' }); dialog.close(); toast('Copied to the end of the queue.'); }) }, 'Copy')]);

/** The number of copies, with a button on each side. */
function amount(w) {
  if (!runs()) return h('span', { class: 'num' }, `${w.copies} ×`);
  const to = n => act(() => api('POST', `/api/queue/${w.id}`, { copies: n, note: w.note, due: w.due, tag: w.tag }));
  return h('div', { class: 'amount', role: 'group', 'aria-label': `Copies of ${w.name}` }, iconButton('minus', 'One copy less', to(w.copies - 1), { small: true, disabled: w.copies < 2 }), h('output', { class: 'num' }, String(w.copies)), iconButton('plus', 'One copy more', to(w.copies + 1), { small: true, disabled: w.copies > 49 }));
}
function item(w, i) {
  const pl = fileOf(w)?.meta.plates.find(p => p.index === w.plate), list = suits(w), best = list[0], now = best?.ready && !best.missing.length;
  return h('li', { class: `job ${now ? 'go' : best ? 'wait' : 'none'}` },
    h('div', { class: 'steps2' }, iconButton('up', `Move ${w.name} up`, act(() => api('POST', `/api/queue/${w.id}/move`, { dir: -1 })), { small: true, disabled: i === 0 }), iconButton('down', `Move ${w.name} down`, act(() => api('POST', `/api/queue/${w.id}/move`, { dir: 1 })), { small: true, disabled: i === app.data.waiting.length - 1 })),
    thumb(w.file_id, w.plate, pl?.thumb),
    h('div', { class: 'grow' }, h('p', null, h('b', { class: 'file' }, w.name), w.tag && h('span', { class: 'tag' }, `Only ${w.tag}`)),
      h('p', { class: 'dim small num' }, [`Plate ${w.plate}`, pl?.seconds && time(pl.seconds), pl?.grams && grams(pl.grams), [...new Set((pl?.filaments || []).map(x => x.type).filter(Boolean))].join(', ')].filter(Boolean).join(' · '), ' ', pl?.filaments.map(x => h('span', { class: 'dot', color: x.color, title: x.type }))),
      w.only && h('p', { class: 'small' }, onlyText(w)), (w.due || w.note) && h('p', { class: 'small' }, w.due && h('span', { class: dueClass(w) }, dueText(w.due)), w.due && w.note && ' · ', w.note), w.asked && h('p', { class: 'dim small' }, `Asked by ${w.asked}`), h('p', { class: 'dim small' }, best ? `${best.p.name}: ${best.why}` : w.tag ? `No printer tagged ${w.tag} can run this file` : 'None of your printers can run this file')),
    amount(w),
    h('div', { class: 'row' }, iconButton('edit', `Edit ${w.name}`, () => editDialog(w), { small: true }),
      now ? h('button', { class: 'primary', onclick: act(() => give(w, best)) }, `Start on ${best.p.name}`) : h('button', { disabled: !list.length, onclick: () => chooseDialog(w) }, 'Choose printer'),
      now && list.length > 1 && iconButton('more', `Other printers for ${w.name}`, () => chooseDialog(w), { small: true })));
}

export const queueKey = () => [app.data.day, app.data.cheap?.starts, app.data.prefs, app.data.waiting, app.data.asks, app.data.wishes, app.data.jobs, app.data.files.length, app.data.printers.map(p => [p.id, p.name, p.is_out, p.held, p.tags, p.status.online, lookOf(p), p.status.doing, Math.round((p.status.remaining || 0) / 300), p.status.slots?.map(s => s.type)])];
let as = 'list';
export const showAs = v => { as = v; };
export function queuePage() {
  const tabs = choices('Show as', [['list', 'List'], ['time', 'Timeline'], ['day', 'My day']], as, v => { as = v; app.render(true); }, 'tabs');
  if (as === 'time') return [tabs, timeline()];
  if (as === 'day') return [tabs, dayPage()];
  const { waiting, printers } = app.data, total = waiting.reduce((a, w) => a + (fileOf(w)?.meta.plates.find(p => p.index === w.plate)?.seconds || 0) * w.copies, 0), own = printers.filter(p => waitingOn(p).length);
  const sum = key => waiting.reduce((a, w) => a + (fileOf(w)?.meta.plates.find(p => p.index === w.plate)?.[key] || 0) * w.copies, 0), weight = sum('grams'), { prefs } = app.data;
  const cost = priced(prefs) && waiting.reduce((a, w) => { const pl = fileOf(w)?.meta.plates.find(p => p.index === w.plate); return a + (pl ? costs(prefs, { grams: pl.grams, seconds: pl.seconds, printer: suits(w)[0]?.p.id }).total * w.copies : 0); }, 0);
  const free = printers.filter(p => isFree(p.status) && !p.is_out && p.status.online), more = waiting.length || printers.some(p => waitingOn(p).some(j => j.status === 'queued' && !j.start_at));
  const saves = runs() ? savesChanges() : 0;
  return [tabs, saves > 0 && h('div', { class: 'row tip' }, icon('filament'), h('span', { class: 'grow' }, `Another order saves ${saves} spool ${saves === 1 ? 'change' : 'changes'}.`), h('button', { onclick: () => groupDialog() }, 'Group by color')), runs() && free.length > 0 && more && h('div', { class: 'row' }, iconButton('play', `Start next prints (${free.length} free ${free.length === 1 ? 'printer' : 'printers'})`, () => import('./many.js').then(m => m.nextDialog()), { cls: 'primary' })), waiting.length > 0 && h('div', { class: 'figures' }, figure('queue', 'Prints', String(waiting.reduce((a, w) => a + w.copies, 0))), figure('time', 'Print time', time(total)), cost > 0 && figure('coin', 'Cost', money(prefs, cost)), weight > 0 && figure('weight', 'Material', grams(weight))), asksPanel(), h('section', { class: 'panel', 'aria-label': 'Any printer' }, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('h2', null, 'Any printer')), waiting.length > 1 && waiting.some(w => w.due) && h('button', { onclick: act(() => api('POST', '/api/queue/sort', {})) }, 'Sort by deadline')),
    waiting.length ? h('ol', { class: 'jobs' }, waiting.map(item)) : h('p', { class: 'dim' }, 'Nothing is waiting. Add a file and choose "Any printer that fits", and the best printer is suggested here.'),
    waiting.length > 0 && h('p', { class: 'dim small' }, 'These wait until you give them to a printer. You confirm that the bed is empty each time.')),
  own.length > 0 && h('div', { class: 'halves' }, own.map(p => h('section', { class: 'panel', 'aria-label': p.name }, h('h2', null, h('button', { class: 'title', onclick: () => app.go(`printer/${p.id}`) }, p.name)), runs() && savesChanges(p) > 0 && h('div', null, h('button', { onclick: () => groupDialog(p) }, 'Group by color')), queueView(p))))].filter(Boolean);
}
