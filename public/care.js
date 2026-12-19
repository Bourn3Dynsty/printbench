// Maintenance: what each printer needs regularly, what is due, and what was done.
import { nozzleList } from './wear.js';
import { h, api, act, open, ask, field, select, show, dialog, toast } from './ui.js';
import { partsButton } from './buy.js';
import { stockPanel, usedPart, partFrom } from './shop.js';
import { app, iconButton, icon, table, stateOf } from './common.js';
/** How this printer's upkeep stands, at a glance: what is due, what is coming up, or all good. */
function carePills(p) {
  const tasks = app.data.care.filter(c => c.printer_id === p.id), due = tasks.filter(c => c.due).length, soon = tasks.filter(c => !c.due && c.part >= 85).length;
  if (!tasks.length) return null;
  return h('span', { class: 'chips' }, due > 0 && h('span', { class: 'chip bad' }, icon('alert'), `${due} due`), soon > 0 && h('span', { class: 'chip warn' }, `${soon} due soon`), !due && !soon && h('span', { class: 'chip ok' }, icon('check'), 'All good'));
}

// Starting points only. The maker's own guide decides.
const COMMON = [['Clean the build plate', 25, null], ['Empty the purge waste', 30, null], ['Clean the nozzle and check for wear', 150, null], ['Clean and grease the rails', 300, 90], ['Check the belts', 500, 180], ['Check the air filter', null, 90]];
const often = c => [c.hours && `every ${c.hours} print hours`, c.days && `every ${c.days} days`, c.prints && `every ${c.prints} prints`, c.grams && `every ${c.grams / 1000} kg of filament`].filter(Boolean).join(' or ');
const soon = c => {
  if (c.due) return 'Due now';
  const left = [c.hours && `${Math.max(0, Math.round(c.hours - c.used))} print hours`, c.days && `${Math.max(1, Math.ceil(c.days - (Date.now() - c.since) / 864e5))} days`, c.prints && `${Math.max(1, c.prints - c.printed)} prints`, c.grams && `${Math.max(0.1, Math.round((c.grams - c.spent) / 100) / 10)} kg`].filter(Boolean);
  return `Due in ${left.join(' or ')}`;
};

/** Keep a printer for one person until a time. Others are asked before they start a print on it. */
export const holdDialog = p => {
  if (p.held && p.held.until > Date.now()) return act(() => api('POST', `/api/printers/${p.id}/hold`, { until: 0 }));
  const hours = [['1', '1 hour'], ['2', '2 hours'], ['4', '4 hours'], ['8', '8 hours'], ['day', 'Until midnight'], ['24', '24 hours'], ['72', '3 days']];
  return () => open(`Reserve ${p.name}`, [h('p', { class: 'dim' }, 'Others see who it is kept for, and are asked before they start a print on it. It ends by itself.'),
    field('For', h('input', { name: 'who', required: true, maxlength: '40', value: app.me.person || '', placeholder: 'Sam', autocomplete: 'off' })),
    field('How long', select('long', hours, '4')), field('Note (optional)', h('input', { name: 'note', maxlength: '120', placeholder: 'School project, PETG loaded' }))], 'Reserve', d => {
    const v = d.get('long'), end = v === 'day' ? new Date().setHours(23, 59, 0, 0) : Date.now() + Number(v) * 36e5;
    return api('POST', `/api/printers/${p.id}/hold`, { who: d.get('who'), until: end, note: d.get('note') });
  });
};
export const outDialog = p => (p.is_out ? act(() => api('POST', `/api/printers/${p.id}/out`, { out: false }))
  : () => open(`Take ${p.name} out of service?`, [h('p', null, 'No print can be started on it from here until you put it back. A running print carries on.'), field('Why (optional)', h('input', { name: 'note', maxlength: '120', placeholder: 'Waiting for a new nozzle' }))], 'Take out of service', d => api('POST', `/api/printers/${p.id}/out`, { out: true, note: d.get('note') })));

function taskDialog(p, c) {
  const n = (name, value) => h('input', { name, type: 'number', min: '1', max: '10000', inputmode: 'numeric', value: value ? String(value) : '' });
  open(c ? 'Edit task' : `New task for ${p.name}`, [field('What needs doing', h('input', { name: 'name', required: true, maxlength: '60', value: c?.name || '' })),
    h('div', { class: 'pair' }, field('Every (print hours)', n('hours', c?.hours)), field('Every (days)', n('days', c?.days))),
    h('div', { class: 'pair' }, field('Every (prints)', n('prints', c?.prints)), field('Every (kg of filament)', h('input', { name: 'kg', type: 'number', min: '0.1', max: '1000', step: '0.1', inputmode: 'decimal', value: c?.grams ? String(c.grams / 1000) : '' }))),
    h('p', { class: 'dim small' }, 'Fill in one or more. It is due at whichever comes first.')],
  c ? 'Save' : 'Add task', d => api('POST', `/api/care${c ? '/' + c.id : ''}`, { printerId: p.id, name: d.get('name'), hours: +d.get('hours') || null, days: +d.get('days') || null, prints: +d.get('prints') || null, kg: +d.get('kg') || null }),
  c && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete "${c.name}"?`, 'What was already done stays in the log.', 'Delete task', () => api('DELETE', `/api/care/${c.id}`)) }, 'Delete'));
}
function commonDialog(p) {
  const left = COMMON.filter(([n]) => !app.data.care.some(c => c.printer_id === p.id && c.name === n));
  if (!left.length) return toast('All the common tasks are already there.');
  open(`Common tasks for ${p.name}`, [h('p', { class: 'dim' }, "These times are rough starting points, not the maker's schedule. Check your printer's guide and change them to match."),
    left.map(([n, hours, days], i) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `t${i}`, checked: true }), h('span', null, n, h('span', { class: 'dim small' }, ` ${often({ hours, days })}`))))],
  'Add chosen', async d => { for (const [i, [name, hours, days]] of left.entries()) if (d.get(`t${i}`)) await api('POST', '/api/care', { printerId: p.id, name, hours, days }); });
}
const doneDialog = c => open(`${c.name}: done?`, [field('Note (optional)', h('input', { name: 'note', maxlength: '200', placeholder: 'New 0.4 mm nozzle' })), usedPart()], 'Mark as done', d => api('POST', `/api/care/${c.id}/done`, { note: d.get('note'), part: partFrom(d) }));

/** The tasks of one printer, also shown on its own page. */
export function taskList(p) {
  const list = app.data.care.filter(c => c.printer_id === p.id).sort((a, b) => b.part - a.part);
  return [list.length ? h('ul', { class: 'tasks' }, list.map(c => h('li', null,
    h('div', { class: 'grow' }, h('p', { class: c.due ? 'due' : '' }, c.due && icon('alert'), h('b', null, c.name)), h('p', { class: 'dim small num' }, `${soon(c)}, ${often(c)}`), h('progress', { max: 100, value: Math.min(100, c.part), class: c.part >= 85 ? 'low' : '', 'aria-label': `${c.name}, time used up` })),
    c.due && partsButton(p, c.name), iconButton('edit', `Edit ${c.name}`, () => taskDialog(p, c), { small: true }), h('button', { class: c.due ? 'primary' : '', 'aria-label': `Mark ${c.name} as done`, onclick: () => doneDialog(c) }, 'Done')))) : h('p', { class: 'dim' }, 'No tasks yet.'),
  h('div', { class: 'row' }, h('button', { onclick: () => taskDialog(p) }, 'Add task'), h('button', { onclick: () => commonDialog(p) }, 'Common tasks'))];
}

export const careKey = () => [app.data.nozzles, app.data.stock, app.data.care, app.data.careLog, app.data.printers.map(p => [p.id, p.name, p.is_out, p.out_note, p.status.online, p.status.state])];
export function carePage() {
  const { printers, careLog } = app.data, name = new Map(printers.map(p => [p.id, p.name]));
  return [h('div', { class: 'halves' }, printers.map(p => h('section', { class: 'panel', 'aria-label': p.name }, h('div', { class: 'row between' }, h('h2', null, h('button', { class: 'title', onclick: () => app.go(`printer/${p.id}`) }, p.name)), carePills(p), h('span', { class: 'grow' }), stateOf(p)),
    p.is_out === 1 && p.out_note && h('p', { class: 'note' }, p.out_note), taskList(p), nozzleList(p),
    h('div', null, h('button', { class: 'link', onclick: outDialog(p) }, p.is_out ? 'Put back in service' : 'Take out of service'))))),
  stockPanel(),
  careLog.length > 0 && h('section', { class: 'panel', 'aria-label': 'Done before' }, h('h2', null, 'Done before'), table(['Task', 'Printer', 'When', 'Print hours since last time:num', 'Note'], careLog.map(l => [l.name, name.get(l.printer_id), new Date(l.at).toLocaleDateString([], { dateStyle: 'medium' }), String(l.used), l.note])))].filter(Boolean);
}
