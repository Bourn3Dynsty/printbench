// The guided check: one printer at a time, every thing Print Bench does with it tried once, and what really works written down.
import { h, api, act, ask, open, show, field, select, dialog } from './ui.js';
import { app, choices, icon, isFree, ACTIVE } from './common.js';
import { liveView } from './live.js';

const WHAT = {
  connect: 'Asks the printer for its state, with the access code you gave.', slots: 'Compares what the printer says is loaded with what you see.', light: 'Switches the light to the other state and back.', camera: 'Asks for one fresh picture.',
  send: 'Makes a small test print for this printer, two flat squares of about 2 g together, and copies it over.', start: 'Starts that test print. Stay near the printer.', pause: 'Once the first layer is going down.', resume: 'After the pause.',
  skip: 'Leaves out the second square. The first one goes on.', stop: 'Ends the test print. You don\'t need the squares.',
};
const FACE = { ok: ['✓', 'Works', 'ok'], bad: ['✕', 'Doesn\'t work', 'bad'], skip: ['–', 'Left out', 'skip'], none: ['', 'Not checked yet', 'none'] };
const mark = r => { const [sign, word, cls] = FACE[r || 'none']; return h('span', { class: `tick s-${cls}`, role: 'img', 'aria-label': word, title: word }, sign); };
const say = (p, step, result, note) => api('POST', `/api/printers/${p.id}/checks`, { step, result, note });

const testJob = p => app.data.jobs.find(j => j.printer_id === p.id && j.name.startsWith('Printer check'));
/** Why a step can't be tried right now, or nothing. */
function blocked(p, step) {
  const s = p.status, j = testJob(p), running = j?.status === 'printing' && ACTIVE.includes(s.state);
  if (p.checks.doing) return 'Wait for the step that is running.';
  if (step !== 'connect' && !s.online) return 'The printer is offline.';
  if (['send', 'start'].includes(step)) return running ? 'The test print is running.' : !isFree(s) ? 'The printer is busy.' : '';
  if (['pause', 'resume', 'skip', 'stop'].includes(step)) {
    if (!running) return 'Needs the test print to be running.';
    if (step === 'resume') return s.state === 'paused' ? '' : 'Pause it first.';
    if (step !== 'stop' && s.state !== 'printing') return s.state === 'paused' ? 'Resume it first.' : 'It is still heating up.';
  }
  return '';
}
function run(p, step) {
  const go = (more = {}) => api('POST', `/api/printers/${p.id}/checks-run`, { step, ...more });
  if (step === 'start') return open(`Start the test print on ${p.name}?`, [h('p', null, 'It heats up and moves. Two small squares are printed, about 2 g of the filament that is loaded.'), liveView(p), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'bed', required: true }), h('span', null, 'The bed is empty and the build plate is on'))], 'Start', () => go({ bed: true }));
  if (step === 'send' && !app.data.sliceModels.includes(p.model) && !testJob(p) && !app.data.files.some(f => f.name.startsWith('Printer check') && f.meta.printerModel === app.data.models[p.model].name)) {
    const m = app.data.models[p.model], list = app.data.files.filter(f => f.meta.printerModel === m.name && f.name.toLowerCase().endsWith(m.ext)).sort((a, b) => a.meta.plates[0].seconds - b.meta.plates[0].seconds).slice(0, 40);
    if (!list.length) return show('Nothing to test with', h('p', null, `Nothing here can slice for the ${m.name}. Start Print Bench Desktop on your PC with ${m.bambu ? 'Bambu Studio' : 'Snapmaker Orca'}, or add a small file you sliced for it with two objects on the plate.`), h('button', { onclick: () => dialog.close() }, 'Close'));
    return open('Which file should it test with?', [h('p', { class: 'dim' }, `Nothing here can slice for the ${m.name}, so choose a small file of your own, with two objects if you can.`), field('File', select('file', list.map(f => [f.id, f.name])))], 'Send it', d => go({ fileId: +d.get('file') }));
  }
  return act(go)();
}

function slotsView(p) {
  const list = p.status.slots || [];
  return h('ul', { class: 'queue' }, list.length ? list.map(s => h('li', { class: 'row' }, h('span', { class: s.type ? 'reel' : 'reel empty', color: s.color }), h('span', { class: 'grow' }, h('b', null, s.label), ' ', s.type || (s.unknown ? 'Not reported' : 'Empty')))) : h('li', { class: 'dim' }, 'The printer reports no slots.'));
}
function stepItem(p, s, next) {
  const c = p.checks, r = c.done[s.id], doing = c.doing?.step === s.id, why = blocked(p, s.id), first = next === s.id;
  const yes = (text, result) => h('button', { class: first && result === 'ok' ? 'primary' : '', onclick: act(() => say(p, s.id, result)) }, text);
  const buttons = doing ? null : s.ask ? [yes('It matches', 'ok'), yes('It doesn\'t', 'bad')]
    : [h('button', { class: first && !why ? 'primary' : '', disabled: !!why, onclick: () => run(p, s.id) }, r ? 'Try again' : s.id === 'connect' ? 'Check' : 'Try it'), !r && !why && s.id !== 'connect' && h('button', { class: 'link small', onclick: act(() => say(p, s.id, 'skip')) }, 'Leave out')];
  return h('li', { class: `checkstep${doing ? ' doing' : ''}${first ? ' next' : ''}` }, doing ? h('span', { class: 'tick s-doing', role: 'img', 'aria-label': 'Trying it' }) : mark(r?.result),
    h('div', { class: 'grow stack' }, h('div', null, h('h3', null, s.name), h('p', { class: 'dim small' }, doing ? `${c.doing.text || 'Trying it'}…` : r ? r.note : WHAT[s.id])),
      r?.result === 'bad' && !doing && h('div', { class: 'fix small' }, r.fix && h('p', null, h('b', null, 'Try this: '), r.fix), r.meanwhile && h('p', null, h('b', null, 'Until then: '), r.meanwhile)),
      s.id === 'slots' && (first || r?.result === 'bad') && slotsView(p), s.id === 'camera' && r?.result === 'ok' && next === 'send' && liveView(p),
      !doing && first && why && h('p', { class: 'dim small' }, why)),
    buttons && h('div', { class: 'row' }, buttons, r && s.id !== 'connect' && !s.ask && r.result !== 'skip' && h('button', { class: 'link small', onclick: act(() => say(p, s.id, r.result === 'ok' ? 'bad' : 'ok')) }, r.result === 'ok' ? 'It didn\'t work' : 'It did work')));
}

/** Every printer and every step in one table. */
function table() {
  const { printers, checkSteps } = app.data;
  return h('section', { class: 'panel', 'aria-label': 'What works on each printer' }, h('h2', null, 'What works on each printer'), h('div', { class: 'tablewrap' }, h('table', { class: 'works' },
    h('thead', null, h('tr', null, h('td', null), printers.map(p => h('th', { scope: 'col' }, h('button', { class: 'title', onclick: () => app.go(`check/${p.id}`) }, p.name))))),
    h('tbody', null, checkSteps.map(s => h('tr', null, h('th', { scope: 'row' }, s.name), printers.map(p => h('td', null, mark(p.checks.done[s.id]?.result)))))))),
  h('p', { class: 'dim small' }, '✓ works, ✕ doesn\'t, – left out. An empty circle was not checked, and is used as if it works.'));
}

export const checkKey = only => [only, app.data.sliceModels, app.data.printers.map(p => [p.id, p.name, p.checks, p.status.online, p.status.state, p.status.working, p.status.firmware, p.status.slots?.map(s => [s.label, s.type, s.color]), testJob(p)?.status])];
export function checkPage(only) {
  const { printers, checkSteps: steps } = app.data, p = printers.find(x => x.id === only) || printers.find(x => !Object.keys(x.checks.done).length) || printers[0], c = p.checks;
  const usable = steps.filter(s => !(s.id === 'light' && typeof p.status.light !== 'boolean' && !c.bad.includes('light'))), next = usable.find(s => !c.done[s.id])?.id, n = usable.filter(s => c.done[s.id]).length;
  const again = () => ask(`Check ${p.name} from the start?`, 'What was written down about it is forgotten, and everything counts as working until a step fails again.', 'Start over', () => api('DELETE', `/api/printers/${p.id}/checks`));
  return [printers.length > 1 && choices('Printer', printers.map(x => [x.id, x.name]), p.id, id => app.go(`check/${id}`), 'tabs'),
    h('div', { class: 'halves checkup' }, h('section', { class: 'panel', 'aria-label': `Check ${p.name}` }, h('div', { class: 'row between' }, h('h2', null, p.name), h('span', { class: 'dim small num' }, `${n} of ${usable.length}`)),
      h('p', { class: 'dim' }, n === usable.length ? (c.bad.length ? `${c.bad.length === 1 ? 'One thing doesn\'t' : `${c.bad.length} things don't`} work here. Print Bench works around ${c.bad.length === 1 ? 'it' : 'them'}, as it says below.` : 'Everything works here.') : 'Takes about ten minutes next to the printer, with an empty bed. What doesn\'t work is hidden afterwards, so no button promises something the printer won\'t do.'),
      c.stale && h('p', { class: 'note' }, 'The printer\'s firmware changed since this check. An update can break or repair things, so check again.'),
      c.said && h('p', { class: 'note', role: 'status' }, c.said),
      h('ol', { class: 'checksteps' }, usable.map(s => stepItem(p, s, next))),
      h('div', { class: 'row' }, h('button', { onclick: () => app.go(`printer/${p.id}`) }, 'Printer page'), n > 0 && h('button', { disabled: !!c.doing, onclick: again }, 'Start over'))), table())].filter(Boolean);
}
/** A short line for a printer's own page, when something doesn't work or nobody looked yet. */
export function checkLine(p) {
  if (!app.me.admin) return null;
  const c = p.checks, names = app.data.checkSteps.filter(s => c.bad.includes(s.id)).map(s => s.name.toLowerCase());
  return (names.length > 0 || c.stale) && h('p', { class: 'small dim row' }, icon('alert'), h('span', null, names.length ? `Doesn't work here: ${names.join(', ')}. ` : 'The firmware changed since the last check. ', h('button', { class: 'link small', onclick: () => app.go(`check/${p.id}`) }, 'Open the check')));
}
