// Use up leftovers: nearly empty spools, and which of your files fit on what is left.
import { h, api, act, show, dialog, toast } from './ui.js';
import { app, grams, time, thumb } from './common.js';
import { useUp, usable, singles } from './useup.js';
import { fitting } from './queue.js';
import { runs } from './asks.js';

const MOST = 250; // grams left that count as a leftover
const now = s => Math.max(0, s.remaining - (s.using || 0));
const options = () => singles(app.data.files).filter(o => fitting(app.data.files.find(f => f.id === o.file)).length);
const say = o => `${o.n > 1 ? `${o.n} × ` : ''}${o.name}`;

async function queueMix(s, parts) {
  for (const o of parts) await api('POST', '/api/jobs', { fileId: o.file, plate: o.plate, copies: o.n || 1, note: `Use up spool ${s.id}, ${s.name}`.slice(0, 200) });
  const n = parts.reduce((a, o) => a + (o.n || 1), 0); toast(`${n} ${n === 1 ? 'print' : 'prints'} added to the queue, with a note which spool to use.`);
}
/** Every print that fits on one spool. */
export function leftoverDialog(s) {
  const u = useUp({ ...s, remaining: now(s) }, options()), line = o => h('li', { class: 'row' }, thumb(o.file, o.plate, o.thumb), h('div', { class: 'grow' }, h('p', null, h('b', null, o.name)), h('p', { class: 'dim small num' }, [`${grams(o.grams)}, leaves ${grams(Math.max(0, now(s) - o.grams))}`, o.seconds && time(o.seconds), !o.same && 'sliced in another color'].filter(Boolean).join(' · '))),
    runs() && h('button', { class: 'small', 'aria-label': `Queue ${o.name}`, onclick: act(async () => { await queueMix(s, [o]); dialog.close(); }) }, 'Queue'));
  show(`What fits on ${s.name}?`, h('div', { class: 'stack' }, h('p', null, `${grams(now(s))} is left. Counting a little spare, ${usable(now(s))} g can be used.`),
    u.mix.length > 0 && h('div', { class: 'most row between wrap' }, h('span', null, h('b', null, 'Uses the most: '), `${u.mix.map(say).join(' + ')}, ${u.used} g together.`), runs() && h('button', { onclick: act(async () => { await queueMix(s, u.mix); dialog.close(); }) }, 'Queue these')),
    u.one.length ? h('ul', { class: 'plain leftlist' }, u.one.slice(0, 12).map(line)) : h('p', { class: 'dim' }, `None of your files with only ${s.material} fits on that.`),
    h('p', { class: 'dim small' }, 'Only prints with one filament of the same material are listed. Weigh the spool first if you are not sure what is left.')), h('button', { onclick: () => dialog.close() }, 'Close'));
}
export function leftoverPanel() {
  const all = options(), list = app.data.spools.filter(s => now(s) <= MOST && usable(now(s)) > 0).map(s => ({ s, u: useUp({ ...s, remaining: now(s) }, all) })).sort((a, b) => (b.u.mix.length > 0) - (a.u.mix.length > 0) || b.u.used / b.u.room - a.u.used / a.u.room);
  if (!list.length) return null;
  const some = list.filter(x => x.u.mix.length), line = ({ s, u }) => h('li', null, h('span', { class: 'reel', color: s.color }), h('div', { class: 'grow' }, h('p', null, h('b', null, s.name), h('span', { class: 'dim num' }, ` ${grams(now(s))} left`)),
    h('p', { class: 'small' }, u.mix.length ? [`${u.mix.map(say).join(' + ')}`, h('span', { class: 'dim' }, ` uses ${u.used} g of it${u.mix.some(o => !o.same) ? ', sliced in another color' : ''}`)] : h('span', { class: 'dim' }, `No file with only ${s.material} is small enough.`))),
  u.mix.length > 0 && h('div', { class: 'row' }, h('button', { class: 'small', 'aria-label': `What else fits on ${s.name}`, onclick: () => leftoverDialog(s) }, 'What else fits'), runs() && h('button', { class: 'small', 'aria-label': `Queue what uses up ${s.name}`, onclick: act(() => queueMix(s, u.mix)) }, 'Queue')));
  return h('section', { class: 'panel runout', 'aria-label': 'Use up leftovers' }, h('details', { open: some.length > 0 && some.length <= 3 }, h('summary', null, h('b', null, 'Use up leftovers'), h('span', { class: 'count' }, String(some.length))),
    h('ul', null, list.slice(0, 8).map(line)), h('p', { class: 'dim small' }, `Spools with ${MOST} g or less, matched with the files you already have. Queued prints carry a note which spool to use.`)));
}
