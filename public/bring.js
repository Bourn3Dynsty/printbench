// Bringing files in from this computer: dropped anywhere, chosen, pasted, as a whole folder or as a ZIP file. They are sent
// in the background, each with its own progress, and one that fails never holds up the others.
import { h, api, toast, show, dialog, hooks } from './ui.js';
import { app, icon, iconButton } from './common.js';
import { runs } from './asks.js';
import { printArrived } from './bambu.js';
import { printFromLink } from './sites.js';
import { files as shelf } from './library.js';
import { native } from './native.js';

const GOOD = /\.(3mf|gcode|gco|g|stl|step|stp|obj|zip)$/i, AT_ONCE = 2, MAX = 2 * 1024 ** 3;
const ACCEPT = '.3mf,.gcode,.gco,.g,.stl,.step,.stp,.obj,.zip';
const mayAdd = () => app.data && app.me?.role !== 'viewer';
const size = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

// ---- reading what was dropped
const entries = dir => new Promise((ok, no) => { const all = [], r = dir.createReader(), more = () => r.readEntries(x => { if (!x.length) return ok(all); all.push(...x); more(); }, no); more(); }); // 100 at a time
async function walk(entry, folder, out, depth = 0) {
  if (entry.name.startsWith('.') || entry.name === '__MACOSX' || out.length > 5000) return;
  if (entry.isFile) { out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), folder }); return; }
  if (depth < 8) for (const e of await entries(entry)) await walk(e, folder || entry.name, out, depth + 1);
}
/** Everything in a drop or a paste: [{ file, folder }]. folder is the name of the dropped folder it came from.
 *  What was dropped is taken at once, because the browser forgets it right after. */
export function dropped(data) {
  const items = [...data.items || []].filter(i => i.kind === 'file').map(i => i.webkitGetAsEntry?.() || i.getAsFile()).filter(Boolean), plain = [...data.files];
  return (async () => {
    if (!items.length) return plain.map(file => ({ file, folder: '' }));
    const out = [];
    for (const i of items) { if (i instanceof File) out.push({ file: i, folder: '' }); else await walk(i, '', out).catch(() => toast(`${i.name} could not be read.`)); }
    return out;
  })();
}

// ---- sending
let list = [], tray = null, small = false, round = 0;
const open = x => ['wait', 'send', 'read'].includes(x.state);
/** fetch can't say how far an upload is, so this is the older way. */
const send = x => new Promise((ok, no) => {
  const r = x.request = new XMLHttpRequest();
  r.open('POST', `/api/files?import=1&name=${encodeURIComponent(x.file.name)}${x.folder ? `&folder=${encodeURIComponent(x.folder)}` : ''}`);
  r.setRequestHeader('X-Print-Bench', '1');
  r.upload.onprogress = e => { if (e.lengthComputable) { x.part = e.loaded / e.total; paint(x); } };
  r.upload.onload = () => { x.state = 'read'; paint(x); };
  r.onload = () => { let b = {}; try { b = JSON.parse(r.responseText); } catch { /* not from Print Bench */ } if (b.signIn) hooks.signedOut(); if (r.status === 200) ok(b); else no(new Error(b.error || 'It could not be added.')); };
  r.onerror = () => no(new Error("It did not arrive. Either Print Bench can't be reached, or the file was changed or moved meanwhile."));
  r.onabort = () => no(new Error('Stopped.'));
  r.send(x.file);
});
function says(r, file) {
  if (r.many) {
    const old = r.many.filter(m => m.already).length;
    return [`${count(r.many.length - old, 'file')} added from it`, old && `${old} already there`, r.bad.length && `${r.bad.length} left out (${r.bad.slice(0, 2).map(b => `${b.name}: ${b.why}`).join(' ')})`].filter(Boolean).join(', ');
  }
  if (r.already) return `Already in ${r.same.folder || 'Files'}${r.same.name !== file.name ? ` as ${r.same.name}` : ''}, not added again`;
  return `${r.shape ? 'Model' : 'Sliced file'}, ${size(file.size)}`;
}
async function one(x) {
  x.state = 'send'; x.part = 0; paint(x);
  try { x.made = await send(x); x.state = 'done'; x.says = says(x.made, x.file); } catch (e) { x.state = 'bad'; x.says = e.message; }
  x.request = null; paint(x); next();
}
function next() {
  while (list.filter(x => x.state === 'send' || x.state === 'read').length < AT_ONCE) { const x = list.find(y => y.state === 'wait'); if (!x) break; one(x); }
  head();
  if (!list.some(open)) finished();
}
/** Goes on with a single file that was dropped on a printer or chosen on a phone. Otherwise Files shows what arrived. */
function finished() {
  const mine = list.filter(x => x.round === round);
  if (!mine.length || mine.some(x => x.told)) return;
  for (const x of mine) x.told = true;
  const good = mine.filter(x => x.state === 'done').flatMap(x => x.made.many || [x.made]), only = mine.length === 1 && good.length === 1 && !mine[0].made.many ? good[0] : null;
  if (only && mine[0].printer) { clear(); return printArrived(only, 'print', mine[0].printer); }
  if (only && runs() && matchMedia('(max-width: 760px)').matches) { clear(); return printArrived(only); } // like Bambu Handy
  if (!good.length || dialog.open || document.querySelector('dialog.plateed')) return;
  Object.assign(shelf, { kind: good.at(-1).shape ? 'models' : 'sliced', folder: mine[0].folder && mine.every(x => x.folder === mine[0].folder) ? mine[0].folder : null, q: '' });
  if (location.hash === '#files') app.render(true); else app.go('files');
}
/** Adds files to the list. what: [{ file, folder }]. folder: where they all go. printer: the one they were dropped on. */
export function bring(what, { folder = '', printer = null } = {}) {
  if (!mayAdd()) return toast(app.data ? 'You can look, but not add files.' : 'Sign in first.');
  const good = what.filter(x => GOOD.test(x.file.name)), other = what.length - good.length;
  if (!good.length) return toast(!what.length ? 'That folder is empty.' : `${what.length === 1 ? `${what[0].file.name} is not` : 'None of these is'} a model or a sliced file. 3MF, G-code, STL, STEP, OBJ and ZIP files work.`);
  if (!list.some(open)) list = list.filter(x => x.state === 'bad');
  round++;
  for (const { file, folder: own } of good) {
    const big = file.size > MAX;
    list.push({ file, folder: (folder || own || '').slice(0, 40), state: big ? 'bad' : 'wait', says: big ? 'Larger than 2 GB, which is the most that works.' : '', part: 0, round, printer: good.length === 1 ? printer : null });
  }
  if (other) toast(`${count(other, 'other file')} left out: only models and sliced files come in.`);
  small = false; draw(); next();
}
addEventListener('beforeunload', e => { if (list.some(open)) e.preventDefault(); });

// ---- the list in the corner, which stays while you go on
function clear() { const was = list; list = []; for (const x of was) x.request?.abort(); draw(); }
function draw() {
  tray?.remove(); tray = null;
  if (!list.length) return;
  tray = h('section', { class: 'tray', 'aria-label': 'Files being added' },
    h('header', { class: 'row' }, h('b', { class: 'grow', role: 'status' }), h('button', { class: 'link', onclick: () => { small = !small; head(); } }), iconButton('close', 'Close', clear, { small: true })),
    h('progress', { max: 1, value: 0, 'aria-label': 'All files' }), h('ul', null, list.map(x => x.el = h('li'))));
  document.body.append(tray);
  for (const x of list) paint(x);
  head();
}
function head() {
  if (!tray) return;
  const left = list.filter(open).length, bad = list.filter(x => x.state === 'bad').length, all = list.reduce((a, x) => a + x.file.size, 0) || 1, sent = list.reduce((a, x) => a + x.file.size * (x.state === 'wait' ? 0 : x.state === 'send' ? x.part : 1), 0);
  const text = left ? `Adding ${count(left, 'file')}…` : bad ? `${count(bad, 'file')} could not be added` : `${count(list.length, 'file')} done`, title = tray.querySelector('header b'), bar = tray.querySelector(':scope > progress');
  if (title.textContent !== text) title.textContent = text;
  tray.classList.toggle('small', small); tray.querySelector('header .link').textContent = small ? 'Show' : 'Hide';
  bar.value = sent / all; bar.hidden = !left;
  tray.querySelector('header button:last-child').title = left ? 'Stop and close' : 'Close';
}
function paint(x) {
  if (!x.el?.isConnected) return;
  const made = x.made && !x.made.many ? x.made : null, line = { wait: 'Waiting', send: `${Math.round(x.part * 100)}% of ${size(x.file.size)}`, read: 'Reading it…' }[x.state] || x.says;
  x.el.className = x.state;
  x.el.replaceChildren(h('span', { class: 'sign' }, icon(x.state === 'done' ? 'check' : x.state === 'bad' ? 'alert' : 'upload')),
    h('div', { class: 'grow' }, h('p', { class: 'clip', title: x.file.name }, x.file.name), h('p', { class: 'dim small' }, line), x.state === 'send' && h('progress', { max: 1, value: x.part, 'aria-label': x.file.name })),
    ...[made && runs() && h('button', { onclick: () => printArrived(made) }, made.shape ? 'Slice' : 'Print'), x.state === 'bad' && x.file.size <= MAX && h('button', { onclick: () => { x.state = 'wait'; x.told = false; paint(x); next(); } }, 'Try again')].filter(Boolean));
  head();
}

// ---- the window to bring files in
function choose(props, then) {
  const i = h('input', { type: 'file', multiple: true, hidden: true, ...props });
  i.addEventListener('change', () => { const all = [...i.files]; i.remove(); if (all.length) then(all); });
  document.body.append(i); i.click();
}
export function importDialog() {
  if (!mayAdd()) return;
  const folders = [...new Set([...app.data.files, ...app.data.shapes].map(f => f.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b)), phone = matchMedia('(pointer: coarse)').matches;
  const into = h('input', { maxlength: '40', value: location.hash === '#files' && shelf.folder || '', list: 'bringfolders', placeholder: 'No folder', autocomplete: 'off' });
  const go = what => { const folder = into.value.trim(); dialog.close(); bring(what, { folder }); };
  const zone = h('div', { class: 'bringzone' }, icon('upload'), h('h3', null, phone ? 'Choose files from this device' : 'Drop files or folders here'),
    h('p', { class: 'dim small' }, '3MF, G-code, STL, STEP and OBJ, also inside a ZIP file. Files you already have are not added twice.'),
    h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'primary', onclick: () => choose(phone ? {} : { accept: ACCEPT }, all => go(all.map(file => ({ file, folder: '' })))) }, 'Choose files'),
      !phone && h('button', { type: 'button', onclick: () => choose({ webkitdirectory: true }, all => go(all.filter(f => !f.webkitRelativePath.split('/').some(p => p.startsWith('.') || p === '__MACOSX')).map(file => ({ file, folder: file.webkitRelativePath.split('/')[0] })))) }, 'Choose a folder')));
  zone.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); document.body.classList.remove('dragging'); dropped(e.dataTransfer).then(go); });
  const get = h('button', { type: 'button', onclick: () => { if (link.value.trim()) printFromLink(link.value.trim()); } }, 'Get it');
  const link = h('input', { type: 'url', class: 'grow', placeholder: 'https://', 'aria-label': 'Link to a model or file', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); get.click(); } } });
  show('Import files', h('div', { class: 'stack' }, zone,
    h('label', { class: 'field' }, 'Folder in Print Bench', into, h('small', null, 'Leave it blank, and a dropped folder keeps its own name.')), h('datalist', { id: 'bringfolders' }, folders.map(f => h('option', { value: f }))),
    runs() && h('div', { class: 'field' }, 'Or from a link', h('div', { class: 'row' }, link, get)),
    !phone && h('div', { class: 'dim small' }, h('p', null, h('b', null, 'Quicker: '), 'drop files on any page, or copy them in File Explorer and press Ctrl+V here.'),
      app.me.admin && h('p', null, 'Print Bench can also pick up new models from your Downloads, your desktop or any folder by itself. ', h('button', { type: 'button', class: 'link', onclick: () => { dialog.close(); app.go('setup'); } }, native === 'windows' ? 'Connect this PC' : 'Set it up under Your desktop')))),
  h('button', { onclick: () => dialog.close() }, 'Close'));
}

// Files or a link copied elsewhere and pasted on a page, but not while typing somewhere.
addEventListener('paste', e => {
  if (!mayAdd() || e.target.closest?.('input, textarea, select, [contenteditable]') || (dialog.open && !dialog.querySelector('.bringzone'))) return;
  if (e.clipboardData.files.length) {
    e.preventDefault();
    const what = dropped(e.clipboardData), folder = location.hash === '#files' && shelf.folder || '';
    if (dialog.open) dialog.close();
    what.then(w => bring(w, { folder }));
    return;
  }
  const link = /^https?:\/\/\S+$/.exec(e.clipboardData.getData('text/plain').trim())?.[0];
  if (link && runs()) { e.preventDefault(); printFromLink(link); }
});
