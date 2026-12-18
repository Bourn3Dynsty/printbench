// Two-step sign-in, and going back to one of the daily copies. Both are under Settings.
import { h, api, act, open, show, dialog, field, toast } from './ui.js';
import { app } from './common.js';

const card = (title, ...kids) => h('section', { class: 'panel', 'aria-label': title }, h('h2', null, title), kids);
const secret = () => field('Your password', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }));
const codeBox = () => h('input', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', placeholder: '123456' });

function showCodes(codes, reload) {
  const text = codes.join('\n');
  show('Keep these backup codes', h('div', { class: 'stack' }, h('p', null, 'Two-step sign-in is on. If you lose your phone, each of these lets you in once. Keep them where you keep your passwords: they are not shown again.'), h('pre', { class: 'codes' }, text),
    h('div', null, h('button', { onclick: act(async () => { await navigator.clipboard.writeText(text); toast('Copied'); }, true) }, 'Copy'))), h('button', { class: 'primary', onclick: () => { dialog.close(); reload(); } }, 'I kept them'));
}
function turnOn(reload) {
  const next = ({ secret: key, qr }) => open('Scan this with your authenticator app', [h('p', { class: 'dim' }, 'Any of them works: Google Authenticator, Microsoft Authenticator, 1Password, Apple Passwords and others.'), h('img', { class: 'qr', src: qr, alt: 'Code to scan' }),
    h('details', null, h('summary', null, "Can't scan it?"), h('p', { class: 'small' }, 'Type this key in the app: '), h('code', null, key.match(/.{4}/g).join(' '))), field('The six numbers it shows now', codeBox())],
  'Turn on', async d => { const { codes } = await api('POST', '/api/two-step/on', { code: d.get('code') }); setTimeout(() => showCodes(codes, reload), 0); });
  const start = async password => { const x = await api('POST', '/api/two-step/start', { password }); setTimeout(() => next(x), 0); };
  if (app.me.local) start().catch(e => toast(e.message)); else open('Turn on two-step sign-in', [h('p', null, 'After your password, signing in also asks for six numbers from an app on your phone. Devices that are signed in already stay signed in.'), secret()], 'Continue', d => start(d.get('password')));
}
export async function twoStepCard(reload) {
  const t = await api('GET', '/api/two-step');
  return card('Two-step sign-in', h('p', { class: 'dim' }, t.on ? `On. Signing in${app.me.person ? '' : ' as the owner'} asks for a code from your authenticator app. ${t.left} of 8 backup codes left.` : 'Asks for a code from your phone after the password, so a stolen password is not enough. Worth it when Print Bench can be reached from outside your home.'),
    h('div', { class: 'row' }, t.on ? [h('button', { onclick: () => turnOn(reload) }, 'Set up a new phone'), h('button', { class: 'danger', onclick: () => open('Turn off two-step sign-in?', [h('p', null, 'From then on the password is enough.'), !app.me.local && secret()], 'Turn off', async d => { await api('POST', '/api/two-step/off', { password: d.get('password') }); await reload(); }) }, 'Turn off')]
      : h('button', { onclick: () => turnOn(reload) }, 'Turn on')));
}

/** The copy Print Bench makes of its data every day. */
export async function daysCard() {
  const { days } = await api('GET', '/api/backups'), said = d => new Date(`${d}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  const back = x => open(`Go back to ${said(x.day)}?`, [h('p', null, 'Printers, history, queue, spools, projects and settings become what they were that day. What changed since then is gone from the lists.'),
    h('p', { class: 'dim small' }, 'Your files, models and timelapses stay on the disk, and so do passwords and signed-in devices. The data of today is set aside in the data folder, under before-move. Print Bench starts again, which takes a few seconds.'), app.me.web && secret()],
  'Go back', async d => { await api('POST', '/api/backups/back', { day: x.day, password: d.get('password') }); toast('Going back. Print Bench is starting again.'); });
  return card('Daily copies', h('p', { class: 'dim' }, 'Print Bench copies its data once a day and keeps the last seven. When something was deleted by mistake, go back to a day before it.'),
    days.length ? h('ul', { class: 'queue' }, days.map(x => h('li', { class: 'row between' }, h('div', null, h('p', null, said(x.day)), h('p', { class: 'dim small num' }, `${(x.size / 1e6).toFixed(1)} MB`)), h('button', { 'aria-label': `Go back to ${said(x.day)}`, onclick: () => back(x) }, 'Go back')))) : h('p', { class: 'dim small' }, 'The first copy is made today.'));
}
