// Finding printers on the network and checking that each part of a connection works.
import { h, api, act, show, dialog } from './ui.js';
import { app } from './common.js';

const button = (label, onclick, cls) => h('button', { type: 'button', class: cls, onclick }, label);
const closer = () => button('Close', () => dialog.close());

/** add(found) opens the form for a new printer, filled in with whatever was found. */
export async function findDialog(add) {
  const list = h('div', { class: 'stack', 'aria-live': 'polite' }, h('p', null, 'Looking for printers on your network. This takes about 10 seconds…'), h('progress', { 'aria-label': 'Looking' }));
  show('Add a printer', [list, h('p', { class: 'dim small' }, `Printers need to be switched on and on the same network as Print Bench.${app.me.local ? ' If Windows asks, allow Node.js on private networks.' : ''}`)],
    button('Look again', () => findDialog(add)), h('span', { class: 'grow' }), button('Cancel', () => dialog.close()), button('Enter it myself', () => add()));
  let found;
  try { ({ found } = await api('POST', '/api/printers/find', {})); } catch (e) { list.replaceChildren(h('p', { class: 'error' }, e.message)); return; }
  if (!list.isConnected) return;
  list.replaceChildren(...(found.length ? found.map(f => h('div', { class: 'found row between' },
    h('div', { class: 'grow' }, h('h3', null, f.name || 'Bambu Lab printer'), h('p', { class: 'dim small num' }, [app.data.models[f.model]?.name, f.host, f.serial].filter(Boolean).join(' · '))),
    f.state === 'added' ? h('span', { class: 'dim' }, 'Already added')
      : f.state === 'moved' ? button('Use new address', act(async () => { await api('POST', `/api/printers/${f.id}`, { name: f.saved, host: f.host, serial: f.serial }); checkDialog(f.id, f.saved, add); }), 'primary')
        : button('Add', () => add(f), 'primary')))
    : [h('p', null, "No printers answered. You can still enter one yourself, with the address from the printer's screen.")]));
}

const MARK = { ok: ['✓', 'Works'], warn: ['!', 'Needs attention'], bad: ['✕', 'Does not work'] };

export async function checkDialog(id, name, add) {
  const list = h('div', { class: 'stack', 'aria-live': 'polite' }, h('p', null, 'Checking the connection, sign-in, storage and camera. This can take up to a minute…'), h('progress', { 'aria-label': 'Checking' }));
  const extra = h('span', { class: 'grow' });
  const save = h('a', { class: 'small', href: `/api/printers/${id}/report`, download: '' }, 'Save a report of what this printer says');
  show(`Check ${name}`, [list], button('Check again', () => checkDialog(id, name, add)), extra, closer());
  let steps;
  try { ({ steps } = await api('POST', `/api/printers/${id}/check`, {})); } catch (e) { list.replaceChildren(h('p', { class: 'error' }, e.message)); return; }
  if (!list.isConnected) return;
  const worst = steps.some(s => s.level === 'bad') ? 'bad' : steps.some(s => s.level === 'warn') ? 'warn' : 'ok';
  list.replaceChildren(h('p', null, { ok: 'Everything works.', warn: 'Connected, but something needs your attention.', bad: 'Something needs fixing before this printer can be used.' }[worst]),
    h('ul', { class: 'checks' }, steps.map(s => h('li', { class: s.level }, h('span', { class: 'mark', role: 'img', 'aria-label': MARK[s.level][1] }, MARK[s.level][0]),
      h('div', null, h('h3', null, s.name), h('p', { class: 'dim' }, s.text))))),
    h('p', { class: 'dim small' }, save, '. Useful when something looks wrong. Serial numbers, addresses and file names are left out.'));
  if (steps[0].level === 'bad') extra.before(button('Look for it', () => findDialog(add)));
}
