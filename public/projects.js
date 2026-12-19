// Projects: a set of prints that belong together, how many are done, when they are due and what they cost.
import { orders, ordersPage, ordersKey } from './orders.js';
import { h, api, act, open, ask, field, select, toast } from './ui.js';
import { app, choices, time, grams, thumb, icon, iconButton, dueText, dueField, dueFrom, dueClass } from './common.js';
import { costs, priced, quote, money } from './cost.js';
import { fitting } from './queue.js';
import { layerDialog } from './viewer.js';
import { quotePanel } from './quote.js';

const fileOf = x => app.data.files.find(f => f.id === x.file_id);
const plateOf = x => fileOf(x)?.meta.plates.find(p => p.index === x.plate);
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
/** What a project takes: all of it, what is left, and what it should cost. Costs use the first printer that fits each file. */
function size(pr) {
  const each = pr.parts.map(x => { const pl = plateOf(x), f = fileOf(x); return { x, pl, cost: pl ? costs(app.data.prefs, { grams: pl.grams, seconds: pl.seconds, printer: fitting(f)[0]?.id }).total : 0 }; });
  const todo = x => Math.max(0, x.need - x.done);
  return { each, need: sum(pr.parts, x => x.need), done: sum(pr.parts, x => Math.min(x.done, x.need)), left: sum(pr.parts, x => x.left), going: sum(pr.parts, x => x.going),
    seconds: sum(each, e => (e.pl?.seconds || 0) * todo(e.x)), grams: sum(each, e => (e.pl?.grams || 0) * e.x.need), rest: sum(each, e => e.cost * todo(e.x)) };
}
const bar = (s, label) => h('progress', { max: Math.max(1, s.need), value: s.done, 'aria-label': `${label}, prints done` });

export function projectCard(pr) {
  const s = size(pr), first = pr.parts.find(x => plateOf(x)?.thumb);
  return h('article', { class: 'card' }, h('section', { class: 'stack' },
    h('div', { class: 'now' }, first && thumb(first.file_id, first.plate, true), h('div', { class: 'grow' }, h('h3', null, h('button', { class: 'title', onclick: () => app.go(`project/${pr.id}`) }, pr.name)), pr.customer && h('p', { class: 'dim small clip' }, pr.customer),
      h('p', { class: `small ${dueClass(pr)}` }, pr.closed ? 'Finished' : pr.due ? dueText(pr.due) : 'No deadline'))),
    bar(s, pr.name), h('p', { class: 'row between small num' }, h('span', null, `${s.done} of ${s.need} done`), h('span', { class: 'dim' }, pr.closed ? '' : s.left ? `${s.left} not queued` : s.going ? `${s.going} on the way` : s.need ? 'Complete' : ''))));
}

export function projectDialog(pr) {
  const n = (name, value, max) => h('input', { name, type: 'number', min: '0', max, step: 'any', inputmode: 'decimal', value: value ? String(value) : '', placeholder: '0' });
  open(pr ? 'Edit project' : 'New project', [field('Name', h('input', { name: 'name', required: true, maxlength: '80', value: pr?.name || '', placeholder: 'Desk organizer' })),
    h('div', { class: 'pair' }, field('For whom (optional)', h('input', { name: 'customer', maxlength: '80', value: pr?.customer || '' })), dueField(pr?.due)),
    field('Notes', h('textarea', { name: 'note', maxlength: '500', rows: '2' }, pr?.note || '')),
    h('div', { class: 'pair' }, field('Your work (minutes)', n('minutes', pr?.minutes, '100000')), field(`Extra costs (${app.data.prefs.currency})`, n('extra', pr?.extra, '1000000'), 'Screws, magnets, postage.'))],
  pr ? 'Save' : 'Create', async d => {
    const r = await api('POST', `/api/projects${pr ? `/${pr.id}` : ''}`, { name: d.get('name'), customer: d.get('customer'), note: d.get('note'), due: dueFrom(d.get('due')), minutes: +d.get('minutes') || 0, extra: +d.get('extra') || 0 });
    if (!pr) app.go(`project/${r.id}`);
  }, pr && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete ${pr.name}?`, 'Its prints stay in your history and its files in your library. Prints still waiting stay in the queue.', 'Delete project', async () => { await api('DELETE', `/api/projects/${pr.id}`); app.go('projects'); }) }, 'Delete'));
}

/** Adds one plate, or every plate, of a file. file is set when coming from the library. */
export function partDialog(pr, file) {
  const { files, projects } = app.data, open1 = projects.filter(p => !p.closed);
  if (!files.length) return toast('Add a sliced file under Files first.');
  if (!pr && !open1.length) return toast('Make a project under Projects first.');
  const fileBox = file ? null : select('file', files.map(f => [f.id, f.name])), plates = h('div'), chosen = () => file || files.find(x => x.id === +fileBox.value);
  const draw = () => { const f = chosen(); plates.replaceChildren(field('Plate', select('plate', [...(f.meta.plates.length > 1 ? [[0, `All ${f.meta.plates.length} plates`]] : []), ...f.meta.plates.map(p => [p.index, `Plate ${p.index}${p.seconds ? ` (${time(p.seconds)})` : ''}`])]))); };
  fileBox?.addEventListener('change', draw); draw();
  open(pr ? 'Add prints' : 'Add to a project', [file ? h('p', { class: 'dim' }, file.name) : field('File', fileBox), !pr && field('Project', select('project', open1.map(p => [p.id, p.name]))),
    h('div', { class: 'pair' }, plates, field('How many good prints', h('input', { name: 'need', type: 'number', min: '1', max: '500', value: '1', required: true }), 'Of each plate.'))], 'Add', async d => {
    const f = chosen(), to = pr?.id || +d.get('project'), plate = +d.get('plate');
    for (const p of plate ? [plate] : f.meta.plates.map(x => x.index)) await api('POST', `/api/projects/${to}/part`, { fileId: f.id, plate: p, need: +d.get('need') });
    if (!pr) toast('Added to the project');
  });
}
const needDialog = x => open(x.name, [field('How many good prints', h('input', { name: 'need', type: 'number', min: '1', max: '500', value: String(x.need), required: true }), `${x.done} ${x.done === 1 ? 'is' : 'are'} done.`)], 'Save', d => api('POST', `/api/parts/${x.id}`, { need: +d.get('need') }),
  h('button', { type: 'button', class: 'danger', onclick: () => ask(`Take ${x.name} out of the project?`, 'The file and its finished prints are kept. Copies already in the queue stay there.', 'Take out', () => api('DELETE', `/api/parts/${x.id}`)) }, 'Take out'));

function part({ x, pl, cost }) {
  const bits = [`Plate ${x.plate}`, pl?.seconds && time(pl.seconds), pl?.grams && grams(pl.grams), cost > 0 && `about ${money(app.data.prefs, cost)}`];
  return h('li', { class: 'job' }, thumb(x.file_id, x.plate, pl?.thumb), h('div', { class: 'grow' }, h('p', null, h('b', null, x.name)), h('p', { class: 'dim small num' }, bits.filter(Boolean).join(' · ')),
    h('progress', { max: x.need, value: Math.min(x.done, x.need), 'aria-label': `${x.name}, done` }), h('p', { class: 'small num' }, [`${x.done} of ${x.need} done`, x.going > 0 && `${x.going} on the way`, x.failed > 0 && `${x.failed} failed`, x.left > 0 && `${x.left} to queue`].filter(Boolean).join(', '))),
  h('div', { class: 'row' }, pl && iconButton('layers', `Look inside ${x.name}`, () => layerDialog(fileOf(x), x.plate), { small: true }), iconButton('edit', `Change ${x.name}`, () => needDialog(x), { small: true })));
}
function detail(pr) {
  const s = size(pr), { prefs } = app.data, fact = (t, v, note) => h('div', null, h('dt', null, t), h('dd', null, v, note && h('small', { class: 'dim' }, ` ${note}`)));
  const total = pr.spent + s.rest, ready = s.need > 0 && s.done >= s.need, close = closed => api('POST', `/api/projects/${pr.id}/close`, { closed });
  const queue = act(async () => { const { added } = await api('POST', `/api/projects/${pr.id}/queue`, {}); toast(`${added} ${added === 1 ? 'print' : 'prints'} added to the shared queue`); });
  return h('div', { class: 'detail' }, h('div', { class: 'colA' }, h('section', { class: 'panel', 'aria-label': 'Prints' },
    h('div', { class: 'row between wrap' }, h('h2', null, 'Prints'), !pr.closed && h('div', { class: 'row' }, h('button', { onclick: () => partDialog(pr) }, 'Add prints'), s.left > 0 && h('button', { class: 'primary', onclick: queue }, `Queue the missing ${s.left}`))),
    pr.parts.length ? h('ol', { class: 'jobs' }, s.each.map(part)) : h('p', { class: 'dim' }, 'Add the files this project is made of and how many good prints you need of each.'),
    pr.parts.length > 0 && h('p', { class: 'dim small' }, 'A failed print counts as missing again. If a finished print was no good, correct its result under History.'))),
  h('div', { class: 'colB' }, h('section', { class: 'panel', 'aria-label': 'Project' }, h('div', { class: 'row between' }, h('h2', null, 'Project'), iconButton('edit', 'Edit project', () => projectDialog(pr), { small: true })), bar(s, pr.name),
    h('dl', { class: 'facts' }, fact('Done', `${s.done} of ${s.need}`), fact('Deadline', h('span', { class: dueClass(pr) }, pr.due ? dueText(pr.due).replace(/^Due (.)/, (_, c) => c.toUpperCase()) : 'None')), pr.customer && fact('For', pr.customer), s.seconds > 0 && fact('Still to print', time(s.seconds)), s.grams > 0 && fact('Filament in all', grams(s.grams))),
    pr.note && h('p', { style: 'white-space:pre-wrap' }, pr.note),
    h('div', null, h('button', { class: ready && !pr.closed ? 'primary' : '', onclick: pr.closed || ready ? act(() => close(!pr.closed)) : () => ask(`Finish ${pr.name}?`, 'Some prints are not done. Its prints still waiting in the shared queue are removed.', 'Finish project', () => close(true)) }, pr.closed ? 'Open again' : 'Mark as finished'))),
  h('section', { class: 'panel', 'aria-label': 'Cost' }, h('h2', null, 'Cost'), priced(prefs) || pr.extra > 0 ? [h('dl', { class: 'facts' }, fact('Spent so far', money(prefs, pr.spent)), fact('Cost when done', `About ${money(prefs, total + pr.extra)}`), fact('Price to ask', money(prefs, quote(prefs, total, pr)))),
    h('p', { class: 'dim small' }, `${[`The price includes ${pr.minutes || 0} minutes of your work at ${money(prefs, prefs.labor)} an hour`, pr.extra > 0 && `${money(prefs, pr.extra)} of extra costs`, `a ${prefs.markup}% markup`].filter(Boolean).join(', ')}. Failed prints count as spent. Change the rates under Settings.`)]
    : [h('p', { class: 'dim' }, 'Set what filament, electricity and your time cost, and this shows what the project costs and what to ask for it.'), h('div', null, h('button', { onclick: () => app.go('setup') }, 'Set prices'))]),
  quotePanel(pr, priced(prefs) || pr.extra > 0 ? quote(prefs, total, pr) : 0, s.each.map(({ x, cost }) => ({ name: x.name, need: x.need, cost: cost * x.need })))));
}
export const projectsKey = () => [ordersKey(), app.data.projects, app.data.prefs, app.data.files.map(f => f.id), app.data.printers.map(p => p.id)];
export function projectsPage(id) {
  const { projects } = app.data, one = id && projects.find(p => p.id === id);
  if (one) return detail(one);
  const o = app.data.orders, tabs = ['owner', 'operator'].includes(app.me.role) && choices('Show', [['projects', ['Projects', h('span', { class: 'count' }, String(projects.filter(p => !p.closed).length))]], ['orders', ['Shop orders', h('span', { class: 'count' }, String(o.open))]]], orders.tab, v => { orders.tab = v; app.render(true); }, 'tabs');
  return [tabs, tabs && orders.tab === 'orders' ? ordersPage() : projectList(projects)].flat(3).filter(Boolean);
}
function projectList(projects) {
  if (!projects.length) return h('div', { class: 'empty' }, icon('projects'), h('h2', null, 'Keep track of things made of several prints'), h('p', { class: 'dim' }, 'Say which files a project needs and how many of each. Print Bench queues what is missing, counts the good ones and adds up the cost.'), h('button', { class: 'primary', onclick: () => projectDialog() }, 'New project'));
  const on = projects.filter(p => !p.closed), off = projects.filter(p => p.closed);
  return [on.length ? h('div', { class: 'grid small' }, on.map(projectCard)) : h('p', { class: 'dim' }, 'No open projects.'), off.length > 0 && h('h2', { class: 'gap' }, 'Finished'), off.length > 0 && h('div', { class: 'grid small' }, off.map(projectCard))].filter(Boolean);
}
