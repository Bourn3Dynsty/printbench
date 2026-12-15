// Your side of friends' links: making and pausing links, the print menu, and requests that came with a link to a model.
import { h, api, act, open, show, dialog, field, select, toast, ask } from './ui.js';
import { app, grams, time } from './common.js';
import { money } from './cost.js';

const ago = t => { if (!t) return 'not opened yet'; const m = (Date.now() - t) / 60000; return m < 2 ? 'opened just now' : m < 120 ? `opened ${Math.round(m)} min ago` : m < 2880 ? `opened ${Math.round(m / 60)} h ago` : `opened ${Math.round(m / 1440)} days ago`; };

/** The link once, to copy or show as a QR code. It can't be shown again: the app only keeps a fingerprint of it. */
async function linkDialog(name, r) {
  const url = `${r.base || location.origin}${r.link}`, here = /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname);
  let qr = '';
  try { qr = (await api('GET', `/api/qr?text=${encodeURIComponent(url)}`)).qr; } catch { /* the link is enough */ }
  show(`${name}'s link`, h('div', { class: 'stack' },
    h('p', null, 'Send this to them. It is only shown now; if it gets lost, make a new one.'),
    h('div', { class: 'row' }, h('input', { class: 'grow', readonly: true, value: url, 'aria-label': 'Link', onfocus: e => e.target.select() }), h('button', { class: 'primary', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied.'); } catch { toast('Select the link and copy it.'); } } }, 'Copy')),
    qr && h('img', { class: 'qr', src: qr, alt: 'QR code for the link' }),
    here ? h('p', { class: 'note' }, 'This address only works on this PC. Open Print Bench from the address your phone uses (Settings, Your phone) and make the link there, so it points to an address your friend can reach.')
      : h('p', { class: 'dim small' }, 'Your friend needs to reach this address: on your Wi-Fi, through your VPN, or with Tailscale. Anyone with the link can ask for prints as them, so send it only to them.')),
  h('button', { onclick: () => dialog.close() }, 'Done'));
}

export function friendsCard(reload) {
  const list = app.data.friends || [], menu = app.data.files.filter(f => f.offer).length, prefs = app.data.prefs;
  const add = () => open('Add a friend', [h('p', { class: 'dim' }, 'They get their own link to ask for prints and follow them. No account or password.'), field('Name', h('input', { name: 'name', required: true, maxlength: '40', autocomplete: 'off' }))],
    'Make a link', async d => { const r = await api('POST', '/api/friends', { name: d.get('name') }); await reload(); setTimeout(() => linkDialog(d.get('name'), r)); });
  return h('section', { class: 'panel', 'aria-label': 'Friends' }, h('h2', null, 'Friends'),
    h('p', { class: 'dim' }, 'A private link for each friend: they ask for prints from your print menu or send a link to a model, and see how their prints are doing, with a picture when done. Their requests show up under Queue for you to approve.'),
    h('p', { class: 'small' }, menu ? `${menu} ${menu === 1 ? 'file is' : 'files are'} on the print menu. ` : 'Nothing is on the print menu yet. ', h('button', { class: 'link', onclick: () => app.go('files') }, menu ? 'Change it under Files' : 'Add files from Files, under More')),
    list.length > 0 && h('ul', { class: 'queue' }, list.map(f => h('li', null, h('div', { class: 'row between' },
      h('div', { class: 'grow' }, h('p', { class: 'clip' }, h('b', null, f.name), f.paused && h('span', { class: 'tag' }, 'Paused'), f.open > 0 && h('span', { class: 'tag' }, `${f.open} waiting`)),
        h('p', { class: 'dim small' }, [ago(f.seen), f.prints ? `${f.prints} ${f.prints === 1 ? 'print' : 'prints'} done, ${grams(f.grams)}${f.cost > 0 ? `, about ${money(prefs, f.cost)}` : ''}` : 'no prints yet'].join(' · '))),
      h('div', { class: 'row' },
        h('button', { onclick: act(async () => { const r = await api('POST', `/api/friends/${f.id}/link`); linkDialog(f.name, r); }) }, 'New link'),
        h('button', { onclick: act(async () => { await api('POST', `/api/friends/${f.id}/pause`, { on: !f.paused }); await reload(); }) }, f.paused ? 'Let them ask' : 'Pause'),
        h('button', { class: 'danger', onclick: () => ask(`Remove ${f.name}?`, 'Their link stops working and their unanswered requests are removed. Prints already in the queue stay.', 'Remove', async () => { await api('DELETE', `/api/friends/${f.id}`); await reload(); }) }, 'Remove')))))),
    h('div', null, h('button', { onclick: add }, 'Add a friend')));
}

/** In a file's More menu: on or off the menu friends choose from. */
export const offerButton = f => h('button', { class: 'line', onclick: act(async () => { await api('POST', `/api/files/${f.id}/offer`, { on: !f.offer }); dialog.close(); toast(f.offer ? 'Taken off the print menu.' : 'On the print menu for friends.'); }) },
  h('span', { class: 'row' }, h('span', { 'aria-hidden': 'true', class: 'icon-text' }, f.offer ? '−' : '+'), f.offer ? 'Take off the friends\' print menu' : 'Put on the friends\' print menu'));

// ---- requests that came as a link or an idea: you find and slice the model, then choose the file
const choose = w => {
  const files = app.data.files;
  if (!files.length) { toast('Add the sliced file under Files first.'); return; }
  const file = select('fileId', files.map(f => [f.id, f.name]), files[0].id, { required: true }), plate = h('select', { name: 'plate' });
  const plates = () => plate.replaceChildren(...files.find(f => f.id === Number(file.value)).meta.plates.map(p => h('option', { value: p.index }, `Plate ${p.index}${p.seconds ? `, ${time(p.seconds)}` : ''}`)));
  file.addEventListener('change', plates); plates();
  open(`Approve ${w.text || 'this request'}`, [w.link && h('p', { class: 'small clip' }, h('a', { href: w.link, target: '_blank', rel: 'noopener noreferrer' }, w.link)), h('p', { class: 'dim' }, 'Choose the file you sliced for it. It goes to the end of the queue, and your friend sees it there.'), field('File', file), field('Plate', plate)],
    'Approve', d => api('POST', `/api/wishes/${w.id}`, { yes: true, fileId: Number(d.get('fileId')), plate: Number(d.get('plate')) }));
};
const decline = w => open(`Decline ${w.text || 'this request'}?`, [h('p', null, `${w.friend} sees your answer.`), field('Why (optional)', h('input', { name: 'answer', maxlength: '200' }))], 'Decline', d => api('POST', `/api/wishes/${w.id}`, { yes: false, answer: d.get('answer') }));
export function wishLine(w, runs) {
  const no = w.state === 'declined';
  return h('li', { class: 'job' }, h('span', { class: 'noimg', 'aria-hidden': 'true' }, '?'),
    h('div', { class: 'grow' }, h('p', null, h('b', null, w.text || 'A model'), w.copies > 1 && h('span', { class: 'tag' }, `${w.copies}×`), h('span', { class: 'tag' }, 'Friend')),
      w.link && h('p', { class: 'small clip' }, h('a', { href: w.link, target: '_blank', rel: 'noopener noreferrer' }, w.link)),
      h('p', { class: 'dim small' }, [`Asked by ${w.friend}`, w.due && `needed by ${new Date(w.due).toLocaleDateString()}`, w.note].filter(Boolean).join(' · ')),
      no && h('p', { class: 'small' }, h('b', null, 'Declined'), w.answer && `: ${w.answer}`)),
    runs && h('div', { class: 'row' }, !no && h('button', { onclick: () => decline(w) }, 'Decline'), !no && h('button', { class: 'primary', onclick: () => choose(w) }, 'Choose the file'),
      no && h('button', { onclick: act(() => api('DELETE', `/api/wishes/${w.id}`), true) }, 'Remove')));
}
