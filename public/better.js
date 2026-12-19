// Two things that look ahead: filament that has to be dried before a planned print, and changes that are tried after failures.
import { h, api, act, ask, toast } from './ui.js';
import { app, icon, choices } from './common.js';
import { runs } from './asks.js';

const when = t => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const nameOf = id => app.data.printers.find(p => p.id === id)?.name || '';

// ---- drying
/** How damp a spool has become, for its card. Nothing while there is nothing to say. */
export function dampText(s) {
  if (s.sealed && !s.printer_id) return h('span', { class: 'pill', title: 'Not opened yet, so it does not get damp' }, 'Sealed');
  const x = app.data.drying?.spools[s.id]; if (!x || app.data.drying.mode === 'off' || x.pct < 70) return null;
  return h('span', { class: x.pct >= 100 ? 'pill warn' : 'pill', title: `About ${x.pct}% of the time in the air that ${s.material || 'it'} stands` }, x.pct >= 100 ? 'Dry it first' : 'Getting damp');
}
export function dryingPanel() {
  const d = app.data.drying; if (!app.data.spools.length) return null;
  const set = (mode, more = {}) => api('POST', '/api/drying', { mode, ...more });
  const pick = mode => (mode === 'auto' ? ask('Let the AMS dry by itself?', 'It heats up with nobody there, only at a temperature that everything loaded in it stands, and only while the printer is free. Filament that sits in an inlet can get soft and jam, so pull the ends back when you put spools in. This works with an AMS 2 Pro, an AMS HT and the one in the H3C.', 'Switch it on', () => set('auto', { sure: true })) : act(() => set(mode))());
  const damp = app.data.spools.filter(s => d.spools[s.id]?.pct >= 100).length;
  return h('section', { class: 'panel', 'aria-label': 'Dry filament' }, h('h2', null, 'Dry when it is needed'),
    h('p', { class: 'dim' }, 'Print Bench counts how long each spool has been in the air, and how humid its AMS is. Before a planned print it dries the filament, or tells you to.'),
    runs() && choices('Before a planned print', [['off', 'Do nothing'], ['remind', 'Tell me'], ...(d.can || d.mode === 'auto' ? [['auto', 'Dry by itself']] : [])], d.mode, pick),
    d.plan.length > 0 && h('ul', { class: 'queue' }, d.plan.map(p => h('li', { class: 'row' }, icon(p.left ? 'temp' : p.can ? 'check' : 'alert'), h('div', { class: 'grow' }, h('p', null, h('b', null, p.name), ` for "${p.print}"`),
      h('p', { class: 'dim small' }, p.left ? `Drying now in ${p.where}. The print starts ${when(p.at)}.` : `${p.hours} hours at ${p.temp}°, from ${when(p.from)}. The print starts ${when(p.at)} on ${nameOf(p.printer)}.${p.can ? (d.mode === 'auto' ? ` ${p.where} starts by itself.` : ` ${p.where} can do it.`) : ''}`),
      p.why && h('p', { class: 'small' }, p.why))))),
    d.mode !== 'off' && !d.plan.length && h('p', { class: 'dim small' }, damp ? `${damp} ${damp === 1 ? 'spool has' : 'spools have'} been out for too long, but no planned print needs ${damp === 1 ? 'it' : 'them'}.` : 'Nothing has to be dried for the planned prints.'),
    h('p', { class: 'dim small' }, 'After drying somewhere else, choose "It was dried today" on the spool. How long a material stands the air is a rule of thumb.'));
}

// ---- learning from failures
const STATE = { trying: ['Being tried', ''], kept: ['It helped, in use', 'good'], dropped: ['Didn\'t help', 'warn'] };
export function learnPanel() {
  const t = app.data.trials; if (!t.ideas.length && !t.list.length) return null;
  const go = x => ask(`Try "${x.title}"?`, `The model is sliced again with only that changed, and goes first in the queue of ${nameOf(x.printer)}. You start it as usual. If it comes out well, the change is used from then on for ${x.what === 'file' ? 'this model' : `every ${x.thing.slice(1)} print`} on that printer.`, 'Slice and queue', async () => { await api('POST', '/api/trials', { key: x.key }); toast('Slicing. It goes into the queue when it is done.'); });
  return h('section', { class: 'panel', 'aria-label': 'Learn from failures' }, h('h2', null, 'Learn from failures'), h('p', { class: 'dim' }, 'When something keeps failing, one setting is changed at a time, and kept only if the next print comes out well.'),
    t.ideas.length > 0 && h('ul', { class: 'queue' }, t.ideas.map(x => h('li', { class: 'row between wrap' }, h('div', { class: 'grow lesson' }, h('p', null, h('b', null, x.name), x.what === 'file' ? ` failed ${x.n} times in a row on ${nameOf(x.printer)}` : ` failed ${x.n} times`, x.reason && `: ${x.reason.toLowerCase()}`),
      h('p', null, 'Try next: ', h('b', null, x.title), '. ', h('span', { class: 'dim' }, x.why)), !x.can && h('p', { class: 'dim small' }, x.shape ? 'Nothing here can slice for this printer right now, so change it in your slicer.' : 'The model isn\'t in Print Bench, so change it in your slicer.'), !x.reason && h('p', { class: 'dim small' }, 'Say why it failed in History, and the suggestion gets better.')),
    runs() && h('div', { class: 'row' }, x.can && h('button', { class: 'primary', onclick: () => go(x) }, 'Slice and queue'), h('button', { class: 'link small', onclick: act(() => api('POST', '/api/trials/skip', { key: x.key })) }, 'Something else'))))),
    t.list.length > 0 && h('div', { class: 'stack' }, t.ideas.length > 0 && h('h3', null, 'Tried so far'), h('ul', { class: 'queue' }, t.list.slice(0, 12).map(x => h('li', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('p', null, x.title), h('p', { class: 'dim small' }, `${x.name}${x.all ? '' : ` on ${nameOf(x.printer)}`}`)), h('span', { class: `pill ${STATE[x.state][1]}` }, STATE[x.state][0]),
      runs() && x.state !== 'dropped' && h('button', { class: 'link small', onclick: () => ask(`Stop using "${x.title}"?`, 'New slicings go without it. Files that were sliced with it stay as they are.', 'Stop using it', () => api('POST', `/api/trials/${x.id}/drop`, {})) }, 'Stop using it'))))));
}
/** For the slicing dialog: what is added because it helped before. */
export function lessonsFor(name, printerId) {
  const list = app.data.trials.list.filter(t => t.state === 'kept' && t.printer === printerId && (t.all || name.toLowerCase().includes(t.name)));
  return list.length ? h('p', { class: 'dim small' }, `Learned from earlier failures: ${list.map(t => t.title[0].toLowerCase() + t.title.slice(1)).join(', ')}${list.some(t => t.all) ? ' (for that filament)' : ''}.`) : null;
}
