// Your desktop, when Print Bench runs on a server: connecting it, what it may do, and moving everything over.
import { h, api, act, open, show, dialog, field, toast, ask } from './ui.js';
import { native, shell, change, saveBlob, base64 } from './native.js';
import { app } from './common.js';

const when = t => (t ? `Last seen ${new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not started yet');
const save = saveBlob;
/** A switch that asks the desktop itself, and goes back if it says no. */
const flip = (label, about, on, send) => h('label', { class: 'line' }, h('span', null, label, about && h('small', null, about)), h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: async e => {
  const { target } = e, want = target.checked;
  target.disabled = true;
  try { await send(want); toast(want ? 'On' : 'Off'); } catch (x) { target.checked = !want; toast(x.message); } finally { target.disabled = false; }
} }));
/** Add downloads by itself, move them out of Downloads, and take what was there already. send(body) changes it on the PC. */
export function downloadControls(label, on, move, send) {
  const what = 'New STL, 3MF, STEP, OBJ and G-code files, and models inside zip files';
  return h('div', { class: 'stack' }, flip(label, what, on, want => send({ on: want, move })),
    on && flip('Move them out of Downloads', 'Once added, each file moves to the From Downloads folder in your Print Bench folder, so Downloads stays tidy. Nothing is deleted.', move, want => send({ on: true, move: want })),
    on && h('div', null, h('button', { class: 'small', onclick: async e => {
      e.currentTarget.disabled = true;
      try { await send({ on: true, move, all: true }); toast(move ? 'Adding the models already in Downloads, and moving them out.' : 'Adding the models already in Downloads.'); } catch (x) { toast(x.message); e.currentTarget.disabled = false; }
    } }, 'Also add the models already in Downloads')));
}
export const downloadSwitch = d => downloadControls(app.data.desktops.length > 1 ? `Add my downloads from ${d.name} by itself` : 'Add my downloads by itself', d.downloads, d.move, b => api('POST', `/api/desktops/${d.id}`, { do: 'downloads', ...b }));

/** Folders on that PC whose models come in by themselves: the Desktop with a switch, others chosen in a window there. */
function folderControls(d, reload) {
  if (!d.folders) return h('p', { class: 'note' }, 'To add models from your Desktop or other folders by itself, this PC needs the newer Print Bench Desktop below.');
  const tell = b => api('POST', `/api/desktops/${d.id}`, { do: 'folders', ...b }), mine = d.folders.find(f => f.desktop), others = d.folders.filter(f => !f.desktop);
  const go = (b, said) => async e => { const t = e.currentTarget; t.disabled = true; try { await tell(b); if (said) toast(said); reload(); } catch (x) { toast(x.message); t.disabled = false; } };
  const all = f => h('button', { class: 'small', onclick: go({ op: 'all', path: f.path }, 'Adding the models already there.') }, 'Also add what is there already');
  return h('div', { class: 'stack' },
    flip('Add models from my Desktop by itself', 'New STL, 3MF, STEP, OBJ, G-code and zip files on the Windows Desktop of that PC, and in folders on it. Your files stay where they are.', !!mine, async on => { await tell({ op: 'desktop', on }); reload(); }),
    mine && h('div', null, all(mine)),
    others.length > 0 && h('ul', { class: 'queue' }, others.map(f => h('li', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('code', null, f.path), !f.here && h('p', { class: 'dim small' }, "Can't be reached right now")), all(f), h('button', { class: 'small', 'aria-label': `Stop watching ${f.path}`, onclick: go({ op: 'remove', path: f.path }, 'No longer watched. What was added stays.') }, 'Remove')))),
    h('div', { class: 'row wrap' }, h('button', { class: 'small', onclick: e => { toast('Choose the folder in the window on that PC.'); return go({ op: 'pick' })(e); } }, 'Watch another folder'), h('span', { class: 'dim small' }, 'A window to choose it opens on that PC.')));
}

/** In the Windows app, the app itself runs the helper, so there is no zip and no extra window. */
async function connectHere() {
  const r = await fetch('/api/desktops', { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: JSON.stringify({ name: shell.pc || 'This PC', url: location.origin }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Something went wrong.');
  const before = new Set(app.data.desktops.map(d => d.id)), data = await base64(await r.blob());
  try { await change({ do: 'helper', data }, 600000); } catch (e) { // it asks first; after a no, its place in the list goes too
    const { desktops } = await api('GET', '/api/desktops'), mine = desktops.filter(d => !d.seen && !before.has(d.id) && d.name === (shell.pc || 'This PC'));
    if (mine.length === 1) await api('DELETE', `/api/keys/${mine[0].id}`); throw e;
  }
}
export function connectDesktop(done = () => {}) {
  const known = new Set(app.data.desktops.map(d => d.id));
  let made = false;
  const { form } = open('Connect a desktop', [
    h('p', null, 'Do this on the PC where you slice. It needs Windows and Node.js 22.13 or newer.'),
    /^(localhost|127\.)/.test(location.hostname) && h('p', { class: 'note' }, "You opened Print Bench as localhost, which only works on this machine. To connect another PC, open this page with the server's address first."),
    field('Name of this desktop', h('input', { name: 'name', required: true, maxlength: '40', placeholder: 'Main desktop', autocomplete: 'off' })),
  ], 'Download', async d => {
    const r = await fetch('/api/desktops', { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: JSON.stringify({ name: d.get('name'), url: location.origin }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Something went wrong.');
    save(await r.blob(), 'Print Bench Desktop.zip'); made = true;
  });
  form.addEventListener('submit', () => dialog.addEventListener('close', () => { if (made) waitFor(known, done); }, { once: true }), { once: true });
}
function waitFor(known, done) {
  const state = h('p', { class: 'note', role: 'status' }, 'Waiting for your desktop to connect…');
  show('Start it on your desktop', [h('ol', { class: 'plain' },
    h('li', null, 'Right-click the downloaded zip, choose Extract All, and put the folder somewhere it can stay.'),
    h('li', null, 'Open Print Bench Desktop in that folder. If Windows warns about it, choose More info, then Run anyway.'),
    h('li', null, 'Leave its window open, or minimize it. Delete the zip: it holds the key for this desktop.')), state], h('button', { class: 'primary', onclick: () => dialog.close() }, 'Done'));
  const look = setInterval(() => { const d = app.data.desktops.find(x => !known.has(x.id) && x.online); if (d) { state.textContent = `${d.name} is connected.`; clearInterval(look); } }, 700);
  dialog.addEventListener('close', () => { clearInterval(look); done(); }, { once: true });
}

const HELPER = { off: 'Connect it to open models in your slicer here, slice here, and send what you save in its folder. Needs Node.js 22.13 or newer.', on: 'The app runs the helper in the background.', node: 'Node.js 22.13 or newer is missing. Install it from nodejs.org, then close the app from its icon next to the clock and open it again.', busy: 'Another copy of the helper is running already, and does the work.', stopped: 'The helper stopped. It may have been removed in Print Bench. Press Stop, then connect this PC again.' };
export async function desktopCard(reload) {
  const { desktops, version } = await api('GET', '/api/desktops');
  const server = d => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('p', null, d.name), h('p', { class: 'dim small' }, d.online ? `Connected. It can slice for: ${d.slices.map(m => app.data.models[m].name).join(', ') || 'no printer yet'}` : `Not running. ${when(d.seen)}`)), h('button', { class: 'danger', 'aria-label': `Remove ${d.name}`, onclick: () => ask(`Remove ${d.name}?`, 'It comes back when the server restarts, for as long as its container is set up.', 'Remove', async () => { await api('DELETE', `/api/keys/${d.id}`); reload(); }) }, 'Remove'));
  const one = d => d.service ? server(d) : h('li', { class: 'stack' }, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, d.name), h('p', { class: 'dim small' }, d.online ? `Connected${d.slicers.length ? `, with ${d.slicers.map(s => s.name).join(', ')}` : '. No slicer was found there.'}` : `Not connected. ${when(d.seen)}`)),
    h('button', { class: 'danger', 'aria-label': `Remove ${d.name}`, onclick: () => ask(`Remove ${d.name}?`, 'It can no longer connect. Files it sent stay here.', 'Remove', async () => { await api('DELETE', `/api/keys/${d.id}`); reload(); }) }, 'Remove')),
  d.online && [d.folder && h('p', { class: 'dim small' }, 'Sliced files and models saved in this folder are sent here: ', h('code', null, d.folder)), downloadSwitch(d), folderControls(d, reload),
    d.autostart !== null && flip('Show alerts on this PC', 'A notification on that PC when a print finishes or fails, or something needs you', d.alerts, on => api('POST', `/api/desktops/${d.id}`, { do: 'alerts', on })),
    flip('Keep a copy of the data on this PC', d.backups && d.kept ? `Newest copy from ${d.kept}, in the Backups folder there. The last 14 are kept.` : 'The server\'s daily backup (printers, files list, history, spools), in a folder named Backups there, in case the server\'s disk fails. It holds your printers\' access codes.', d.backups, on => api('POST', `/api/desktops/${d.id}`, { do: 'backups', on })),
    d.autostart !== null && flip('Start with Windows', 'So it is there whenever you sign in to that PC', d.autostart, on => api('POST', `/api/desktops/${d.id}`, { do: 'autostart', on })),
    d.version && d.version !== version && h('p', { class: 'note' }, 'There is a newer version for this desktop. ', h('a', { href: '/api/desktops/kit', download: 'Print Bench Desktop.zip' }, 'Download it'), ', close the window there, and extract it over the old folder. It stays connected.')]);
  return h('section', { class: 'panel', 'aria-label': 'Your desktop' }, h('h2', null, 'Your desktop'),
    h('p', { class: 'dim' }, 'A small helper for the PC where you slice. Open in slicer starts your slicer there, and what you save in its folder is sent here, also from Bambu Studio.'),
    desktops.length > 0 && h('ul', { class: 'queue' }, desktops.map(one)),
    native === 'windows' && h('div', { class: 'line' }, h('span', null, 'This PC', h('small', null, HELPER[shell.helper] || HELPER.off)), shell.helper && shell.helper !== 'off' ? h('button', { onclick: act(async () => { await change({ do: 'helperOff' }); reload(); }, true) }, 'Stop') : h('button', { class: 'primary', onclick: act(async () => { await connectHere(); setTimeout(reload, 2500); }, true) }, 'Connect this PC')),
    h('div', null, h('button', { class: desktops.length || native === 'windows' ? '' : 'primary', onclick: () => connectDesktop(reload) }, native === 'windows' ? 'Connect another desktop' : 'Connect a desktop')));
}

// ---- moving
const download = () => h('a', { class: 'button', href: '/api/move', download: '' }, 'Download everything');
export function moveCard() {
  if (!app.me.web) {
    return h('section', { class: 'panel', 'aria-label': 'Move to a server' }, h('h2', null, 'Move to a server'), h('p', { class: 'dim' }, 'Takes your printers, files, history, filament and timelapses to Print Bench on a server, in one file.'),
      h('ol', { class: 'plain' }, h('li', null, 'Download everything here.'), h('li', null, 'Close Print Bench on this PC, and turn off Start Print Bench when I sign in to Windows. Two copies would both control the printers.'), h('li', null, 'On the server, open Settings and choose Bring it over.')),
      h('p', { class: 'note' }, "The file holds your printers' access codes. Delete it when you are done."), h('div', null, download()));
  }
  return h('section', { class: 'panel', 'aria-label': 'Move or copy everything' }, h('h2', null, 'Move or copy everything'), h('p', { class: 'dim' }, 'Bring over your printers, files and history from Print Bench on a PC, or keep a full copy of this server somewhere else.'),
    h('div', { class: 'row' }, h('button', { onclick: bringOver }, 'Bring it over'), download()), h('p', { class: 'dim small' }, "The file holds your printers' access codes, so keep it private."));
}
export function bringOver() {
  const file = h('input', { type: 'file', accept: '.zip', required: true }), busy = h('p', { class: 'note', role: 'status', hidden: true }, 'Uploading. Keep this page open.');
  let found = null;
  const { form } = open('Bring everything over', [h('p', null, 'In Print Bench on your PC, open Settings, Move to a server, and choose Download everything. Then close Print Bench there.'), field('The file from your PC', file),
    h('p', { class: 'note' }, 'This replaces the printers, files and history on this server. Your password here and connected desktops stay.'), busy],
  'Bring it over', async () => { busy.hidden = false; try { found = await api('POST', '/api/move', file.files[0]); } finally { busy.hidden = true; } });
  form.addEventListener('submit', () => dialog.addEventListener('close', async () => {
    if (!found) return;
    const n = (x, w) => `${x} ${x === 1 ? w : `${w}s`}`, text = h('p', { role: 'status' }, 'Starting again with your data…');
    show('Almost there', [h('p', null, `Found ${n(found.printers, 'printer')}, ${n(found.files, 'file')} and ${n(found.jobs, 'print')}.`), text], h('button', { class: 'primary', onclick: () => location.reload() }, 'Sign in again'));
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 1500)); const me = await fetch('/api/me').then(r => r.json(), () => null); if (me && !me.signedIn) return location.reload(); }
    text.textContent = 'This takes longer than expected. Check that the server started again: docker compose ps';
  }, { once: true }), { once: true });
}
export const bringLink = () => app.me.web && app.me.admin && h('button', { onclick: bringOver }, 'Bring it over from my PC');
