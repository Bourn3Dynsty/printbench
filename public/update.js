// Settings: what is new, and the button that updates the server.
import { h, api, act, ask, show, dialog } from './ui.js';
import { app, ACTIVE, iconButton, icon } from './common.js';

const code = text => h('code', null, text), ago = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const setUp = () => show('Set up updating from here', h('div', { class: 'stack' },
  h('p', null, 'The app has no rights over your server, on purpose. A small script on the server does the updating, and the app only leaves it a note.'),
  h('ol', { class: 'steps' }, h('li', null, 'On the server, go to the folder where you run "git pull" for Print Bench.'), h('li', null, 'Run this once, as the same user: ', code('sh tools/updater.sh install')), h('li', null, 'Within a minute, this card shows what is new.')),
  h('p', { class: 'dim small' }, 'It adds one line to that user\'s crontab. "git pull" has to work there without typing a password. ', code('sh tools/updater.sh remove'), ' takes it away again.')),
h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));

export function updateCard() {
  const u = app.data.update; if (!u) return null;
  const busy = u.state === 'working' || u.asked === 'update', printing = app.data.printers.filter(p => ACTIVE.includes(p.status.state)).map(p => p.name), card = (...kids) => h('section', { class: 'panel', 'aria-label': 'Update' }, h('h2', null, 'Update'), kids);
  const send = what => api('POST', '/api/update', { what }), to = u.next && u.next !== u.version ? u.next : '';
  const go = () => ask(`Update ${to ? `to ${to}` : 'Print Bench'}?`, `${printing.length ? `${printing.join(' and ')} ${printing.length === 1 ? 'goes' : 'go'} on printing, but nobody watches the camera while Print Bench restarts. ` : ''}It is built first, which can take some minutes. Then Print Bench is gone for about a minute. If the new version doesn't answer, the old one comes back with your data as it was.`, 'Update now', () => send('update'));
  if (!u.helper) return card(h('p', null, `This is version ${u.version}. `, h('span', { class: 'dim' }, u.branch ? 'The update script on the server stopped reporting.' : 'It can update itself once you set that up on the server.')), h('div', null, h('button', { onclick: setUp }, 'How to set it up')));
  return card(busy ? h('div', { role: 'status' }, h('p', null, `${u.state === 'working' ? u.said : 'Waiting for the server to begin, up to a minute'}…`), h('progress', { 'aria-label': 'Updating' }), h('p', { class: 'dim small' }, 'The page comes back by itself after the restart.'))
    : [u.behind > 0 ? h('p', null, h('b', null, to ? `Version ${to} is ready. ` : 'There is something new. '), `This is ${u.version}.`) : h('p', { class: 'row' }, icon('check'), h('span', null, `Version ${u.version} is the newest${u.branch && u.branch !== 'main' ? ` on "${u.branch}"` : ''}.`)),
      u.behind > 0 && u.news.length > 0 && h('ul', { class: 'news small' }, u.news.map(n => h('li', null, n))),
      ['back', 'failed'].includes(u.state) && h('p', { class: 'note' }, u.said), u.state === 'done' && u.ended > 0 && h('p', { class: 'dim small' }, `${u.said} ${ago(u.ended)}.`),
      u.trouble && h('p', { class: 'note' }, `The server can't look for updates: ${u.trouble}`),
      h('div', { class: 'row' }, u.behind > 0 && iconButton('download', 'Update now', go, { cls: 'primary' }), h('button', { disabled: u.asked === 'look', onclick: act(() => send('look')) }, u.asked === 'look' ? 'Looking…' : 'Look for updates'))]);
}
