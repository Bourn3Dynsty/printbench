// Actions on several printers at once: the ones picked in the list, or all of them.
import { h, api, act, ask, open, field, toast, show, dialog } from './ui.js';
import { app, ACTIVE, READY, isFree, STATE, lookOf } from './common.js';

const names = list => list.map(p => p.name).join(', ');
/** Does it, then says what happened on each printer. */
export const runOn = (action, value, ids) => async () => {
  const { done, failed } = await api('POST', '/api/printers/all', { action, value, ids });
  toast([done.length && `Done on ${done.join(', ')}.`, ...failed.map(f => `${f.name}: ${f.error}`)].filter(Boolean).join(' ') || 'There was nothing to do.');
};
/** The printers an action can work on, to tick, and why the others are left out. */
function tick(list, can, checked) {
  const fit = list.filter(p => can(p.status)), rest = list.filter(p => !can(p.status));
  return h('div', { class: 'stack' }, fit.map(p => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `p${p.id}`, checked }), h('span', null, p.name))),
    rest.length > 0 && h('p', { class: 'dim small' }, `Left out: ${rest.map(p => `${p.name} (${STATE[lookOf(p)].toLowerCase()})`).join(', ')}`));
}
const ticked = (d, list) => {
  const ids = list.filter(p => d.get(`p${p.id}`)).map(p => p.id);
  if (!ids.length) throw new Error('Pick at least one printer.');
  return ids;
};

export function heatDialog(list) {
  const n = (name, label, value, max) => field(label, h('input', { name, type: 'number', min: '0', max: String(max), value: String(value), required: true, inputmode: 'numeric' }));
  const nozzle = n('nozzle', 'Nozzle (°C)', 220, 320), bed = n('bed', 'Bed (°C)', 60, 120);
  open('Heat up', [tick(list, isFree, true),
    h('div', { class: 'row' }, app.data.prefs.presets.map(([t, a, b]) => h('button', { type: 'button', onclick: () => { nozzle.querySelector('input').value = a; bed.querySelector('input').value = b; } }, t))),
    h('div', { class: 'pair' }, nozzle, bed),
    h('p', { class: 'dim small' }, `If nothing is printed, the heat goes off by itself after ${app.data.prefs.heatOff} minutes, as long as Print Bench is running. Printers with several nozzles heat the one in use.`)],
  'Heat up', async d => runOn('preheat', { nozzle: +d.get('nozzle'), bed: +d.get('bed') }, ticked(d, list))());
}
export const homeDialog = list => open('Home printers', [h('p', null, 'The printers move to find their position. A bed can come up close to its nozzle.'), h('p', { class: 'note' }, 'Tick only printers whose bed you know is empty. Nothing is ticked for you.'), tick(list, isFree, false)],
  'Home', async d => runOn('home', 'clear', ticked(d, list))());
export function speedDialog(list) {
  const on = list.filter(p => p.status.state === 'printing'), go = v => act(async () => { await runOn('speed', v, on.map(p => p.id))(); dialog.close(); });
  show('Print speed', h('div', { class: 'stack' }, h('p', { class: 'dim' }, names(on)),
    [['quiet', 'Quiet', 'Silent on Bambu, 50% on Snapmaker'], ['normal', 'Normal', 'Standard on Bambu, 100% on Snapmaker'], ['fast', 'Fast', 'Sport on Bambu, 125% on Snapmaker']].map(([v, t, sub]) => h('button', { class: 'line', onclick: go(v) }, h('span', null, t, h('small', null, sub))))),
  h('button', { onclick: () => dialog.close() }, 'Cancel'));
}

/** Everything that can be done to every printer at once. */
export function allDialog() {
  const list = app.data.printers, on = list.map(p => p.status).filter(s => s.online), n = f => on.filter(f).length;
  const all = (action, value) => async () => { await runOn(action, value)(); if (dialog.open) dialog.close(); };
  const line = (count, label, fn, cls) => h('button', { class: ['line', cls].filter(Boolean).join(' '), disabled: !count, onclick: fn }, h('span', null, label, h('small', null, count ? (count === 1 ? '1 printer' : `${count} printers`) : 'Nothing to do')));
  const part = (title, ...kids) => h('div', { class: 'stack' }, h('h3', null, title), kids);
  show('All printers', h('div', { class: 'stack' },
    part('Prints', line(n(s => s.state === 'printing'), 'Pause every print', act(all('pause'))), line(n(s => s.state === 'paused'), 'Resume every print', act(all('resume'))),
      line(n(s => s.state === 'printing'), 'Change print speed', () => speedDialog(list)),
      line(n(s => ACTIVE.includes(s.state)), 'Stop every print', () => ask('Stop every print?', `${names(list.filter(p => ACTIVE.includes(p.status.state)))} will stop. The prints can't be resumed.`, 'Stop all', all('stop')), 'danger')),
    part('Heat and movement', line(n(isFree), 'Heat up', () => heatDialog(list)), line(n(s => READY.includes(s.state) && [s.bed, ...s.nozzles].some(t => t.target > 0)), 'Turn heat off where nothing is printing', act(all('cool'))), line(n(isFree), 'Home', () => homeDialog(list))),
    part('Light', line(n(s => s.light === false), 'Turn every light on', act(all('light', true))), line(n(s => s.light === true), 'Turn every light off', act(all('light', false))))),
  h('button', { onclick: () => dialog.close() }, 'Close'));
}
