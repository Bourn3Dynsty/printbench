// Settings for other programs and other people: slicers that send files here, dashboards, the watched folder, and who may sign in.
import { h, api, act, open, show, dialog, field, select, toast, ask } from './ui.js';
import { app, choices, icon, iconButton } from './common.js';
import { connectDesktop } from './desk.js';
import { recipeDialog } from './recipes.js';
import { canSlice, canArrange, sliceDialog } from './slicer.js';
import { modelDialog, pictureOf } from './stage.js';
import { changeDesign } from './maker.js';
import { sliceEverywhere } from './watch.js';

const when = t => (t ? `last used ${new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'not used yet');
const copy = async text => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Select the text and copy it yourself.'); } };
const copied = (label, text) => h('div', { class: 'field' }, label, h('div', { class: 'row' }, h('code', { class: 'grow' }, text), h('button', { type: 'button', 'aria-label': `Copy ${label.toLowerCase()}`, onclick: () => copy(text) }, 'Copy')));

const STEPS = {
  orca: ['OrcaSlicer', ['Pick your printer in OrcaSlicer and open its connection settings (the small button next to the printer).', 'Set the host type to Octo/Klipper, then paste the address and the key. Press Test.', 'For a Bambu printer, first turn on "Use 3rd-party print host" and "Use 3MF instead of G-code" in the printer settings. Older versions may not have both.', 'Slice, then choose Print or Send. Snapmaker Orca works the same way if it shows these settings.']],
  prusa: ['PrusaSlicer', ['Open the settings next to the printer and add a physical printer.', 'Set the host type to OctoPrint, then paste the address and the key. Press Test.', 'Turn off "Binary G-code" in the printer settings.', 'Slice, then use the send button next to Export G-code. SuperSlicer works the same way.']],
  cura: ['Cura', ['Install the "OctoPrint Connection" add-on from the Marketplace and restart Cura.', 'In the printer\'s settings choose Connect OctoPrint and add this address by hand. The port goes in its own box.', 'Paste the key and connect. Leave sending as UFP off.', 'Slice, then choose Print with OctoPrint.']],
  bambu: ['Bambu Studio', ['Bambu Studio can\'t send to other programs, so it doesn\'t use a key.', 'Choose File, Export, Export plate sliced file, and save into the folder of Print Bench Desktop (see Your desktop in Settings) or the watched folder. Or drop the file on the Files page.', 'For one-click sending, slice with OrcaSlicer instead. It supports the same printers.']],
  other: ['Others', ['Any slicer that can send to OctoPrint or Moonraker works: choose that type, then paste the address and the key.', 'If yours can\'t, save its G-code into the watched folder, or drop it on the Files page.']],
};
function stepsView(first = 'orca') {
  const list = h('ol', { class: 'plain' }), draw = k => list.replaceChildren(...STEPS[k][1].map(t => h('li', null, t)));
  draw(first);
  return h('div', { class: 'stack' }, choices('Slicer', Object.entries(STEPS).map(([k, [t]]) => [k, t]), first, draw, 'pills'), list);
}

/** The steps for an AI assistant: Claude Code, Claude Desktop, or any program that speaks MCP. */
function assistantDone(kind, key) {
  const url = `${location.origin}/mcp`, code = `claude mcp add --transport http print-bench ${url} --header "Authorization: Bearer ${key}"`;
  const desktop = JSON.stringify({ mcpServers: { 'print-bench': { command: 'npx', args: ['-y', 'mcp-remote', url, ...(location.protocol === 'http:' && !/^(localhost|127\.)/.test(location.hostname) ? ['--allow-http'] : []), '--header', `Authorization: Bearer ${key}`] } } }, null, 2);
  show('Connect an AI assistant', [h('p', { class: 'note' }, 'Copy the key now. It is not shown again.'), copied('Address', url), copied('Key', key),
    h('h3', null, 'Claude Code'), copied('Run this once', code),
    h('h3', null, 'Claude Desktop, or another program'), h('p', { class: 'dim small' }, 'Add this to its MCP settings (in Claude Desktop: Settings, Developer, Edit Config). Programs that take an address and a header directly need only the address above and the header Authorization: Bearer and the key.'), h('pre', { class: 'code' }, desktop),
    h('p', { class: 'dim small' }, kind === 'assistant-control' ? 'It can read everything, pause, resume and stop prints, switch lights and queue files. It can never start a print: you check the bed and press Start.' : 'It can only read: printers, queue, files, history and spools.'),
    location.protocol === 'http:' && !/^(localhost|127\.)/.test(location.hostname) && h('p', { class: 'dim small' }, 'The address is plain http, so use it on your home network or over your VPN.')],
  h('button', { class: 'primary', onclick: () => dialog.close() }, 'Done'));
}
const keyDone = (kind, key) => kind.startsWith('assistant') ? assistantDone(kind, key) : show(kind === 'read' ? 'Key for reading the status' : 'Connect your slicer', [
  h('p', { class: 'note' }, 'Copy the key now. It is not shown again.'), copied('Address', kind === 'read' ? `${location.origin}/api/status` : location.origin), copied('Key', key),
  kind === 'read' ? h('p', { class: 'dim' }, 'Send the key in a header named X-Api-Key. The answer is JSON with what each printer is doing.') : stepsView(),
], h('button', { class: 'primary', onclick: () => dialog.close() }, 'Done'));

function addKey(kind, reload) {
  const { printers } = app.data;
  let key;
  const ai = kind === 'assistant';
  const { form } = open(ai ? 'Connect an AI assistant' : kind === 'read' ? 'Let a program read the status' : 'Add a slicer', [
    ai && h('p', { class: 'dim' }, 'Claude and other AI assistants that speak MCP can then answer questions like "what is printing and when is it done?" or "how much black PLA is left?", and do what you ask.'),
    field('Name', h('input', { name: 'name', required: true, maxlength: '40', placeholder: ai ? 'Claude' : kind === 'read' ? 'Home Assistant' : 'OrcaSlicer on my PC' })),
    ai && h('label', { class: 'line' }, h('span', null, 'May control printers', h('small', null, 'Pause, resume and stop prints, switch lights and queue files. Never start a print.')), h('input', { type: 'checkbox', role: 'switch', name: 'control' })),
    kind === 'slicer' && field('When you print from the slicer, add it to', select('printerId', [[0, 'The queue for any printer that fits'], ...printers.map(p => [p.id, `The queue of ${p.name}`])], 0), 'Nothing starts by itself. You confirm that the bed is empty here, as always.'),
  ], 'Make a key', async d => { const k = ai && d.get('control') ? 'assistant-control' : kind; ({ key } = await api('POST', '/api/keys', { name: d.get('name'), kind: k, printerId: +d.get('printerId') || null })); made = k; });
  let made = kind;
  form.addEventListener('submit', () => dialog.addEventListener('close', () => { if (key) { keyDone(made, key); reload(); } }, { once: true }), { once: true });
}

export async function programsCard(reload) {
  const { keys, folder } = await api('GET', '/api/keys'), { prefs, inbox, printers } = app.data;
  const line = k => h('li', null, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, k.name), h('p', { class: 'dim small' }, `${k.kind === 'read' ? 'Reads the status' : k.kind === 'assistant' ? 'AI assistant, reads only' : k.kind === 'assistant-control' ? 'AI assistant, may control printers' : `Adds to ${printers.find(p => p.id === k.printer_id)?.name || 'the queue for any printer'}`}, ${when(k.seen)}`)),
    h('button', { class: 'danger', 'aria-label': `Remove ${k.name}`, onclick: () => ask(`Remove ${k.name}?`, 'It can no longer connect. You can make a new key at any time.', 'Remove', async () => { await api('DELETE', `/api/keys/${k.id}`); reload(); }) }, 'Remove')));
  return h('section', { class: 'panel', 'aria-label': 'Slicers and other programs' }, h('h2', null, 'Slicers and other programs'),
    h('p', { class: 'dim' }, 'Send prints here straight from your slicer. Each program gets its own key.'),
    keys.length > 0 && h('ul', { class: 'queue' }, keys.map(line)),
    h('div', { class: 'row' }, h('button', { class: keys.length ? '' : 'primary', onclick: () => addKey('slicer', reload) }, 'Add a slicer'), h('button', { onclick: () => addKey('read', reload) }, 'Add a dashboard'), h('button', { onclick: () => addKey('assistant', reload) }, 'Add an AI assistant'), h('button', { onclick: () => show('Connect your slicer', [copied('Address', location.origin), stepsView()], h('button', { onclick: () => dialog.close() }, 'Close')) }, 'How to connect')),
    h('h3', null, 'Watched folder'), h('p', { class: 'dim' }, 'Files saved in this folder are moved to Files. A folder inside it becomes a folder there.'), h('code', null, folder),
    app.me.web && h('p', { class: 'dim small' }, 'With Docker, /inbox is the folder named inbox next to compose.yaml on your server. From your own PC, the folder of Print Bench Desktop is easier.'),
    inbox.trouble && h('p', { class: 'error' }, inbox.trouble),
    field('Sliced files go to', select('inbox', [['files', 'Files only'], ['shared', 'Files, and the queue for any printer']], prefs.inbox, { onchange: async e => { try { await api('POST', '/api/prefs', { inbox: e.target.value }); toast('Saved'); } catch (x) { toast(x.message); } } })));
}

// ---- people
const MAY = [['operator', 'Use the printers'], ['member', 'Add files and ask for prints'], ['viewer', 'Only look']];
function personDialog(p, reload) {
  open(p ? `Change ${p.name}` : 'Add a person', [
    field('Name', h('input', { name: 'name', required: true, maxlength: '40', value: p?.name || '', autocomplete: 'off' }), 'They type this when signing in.'),
    field('May', select('role', MAY, p?.role || 'operator'), 'Using the printers includes files, queues, filament and starting prints. Only you can change Settings.'),
    field(p ? 'New password' : 'Password', h('input', { name: 'password', type: 'password', minlength: '10', maxlength: '200', required: !p, autocomplete: 'new-password' }), p ? 'Leave blank to keep the current one.' : 'At least 10 characters. They can change it later.'),
    p && h('p', { class: 'dim small' }, 'Saving signs this person out on every device.'),
  ], p ? 'Save' : 'Add', async d => { await api('POST', `/api/people${p ? `/${p.id}` : ''}`, Object.fromEntries(d)); reload(); },
  p && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Remove ${p.name}?`, 'They are signed out everywhere and can no longer sign in.', 'Remove', async () => { await api('DELETE', `/api/people/${p.id}`); reload(); }) }, 'Remove'));
}
export async function peopleCard(reload) {
  const { people } = await api('GET', '/api/people');
  return h('section', { class: 'panel', 'aria-label': 'People' }, h('h2', null, 'People'), h('p', { class: 'dim' }, 'Give family or coworkers their own sign-in. History shows who started each print.'),
    people.length > 0 && h('ul', { class: 'queue' }, people.map(p => h('li', null, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, p.name), h('p', { class: 'dim small' }, `${MAY.find(m => m[0] === p.role)[1]}, ${when(p.seen)}`)), h('button', { 'aria-label': `Edit ${p.name}`, onclick: () => personDialog(p, reload) }, 'Edit'))))),
    h('div', null, h('button', { onclick: () => personDialog(null, reload) }, 'Add a person')));
}
export function ownPasswordCard(signedOut) {
  const change = () => { const { submit } = open('Change your password', [h('p', null, 'You will need to sign in again on every device.'), field('Current password', h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' })), field('New password', h('input', { name: 'password', type: 'password', minlength: '10', maxlength: '200', required: true, autocomplete: 'new-password' }), 'At least 10 characters.')],
    'Save password', async d => { await api('POST', '/api/password', Object.fromEntries(d)); signedOut(); }); submit.disabled = false; submit.title = ''; };
  return h('section', { class: 'panel', 'aria-label': 'You' }, h('h2', null, app.me.person), h('p', { class: 'dim' }, app.me.role === 'viewer' ? 'You can look at everything, but not change it.' : app.me.role === 'member' ? 'You can add files and ask for prints. Someone who runs the printers approves them.' : 'You can use the printers. Only the owner can change Settings.'), h('div', null, h('button', { onclick: change }, 'Change password')));
}

// ---- models, on the Files page
const size = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const OPENS = [['OrcaSlicer', 'orcaslicer', /\.(stl|3mf|step|stp|obj)$/i], ['Bambu Studio', 'bambustudio', /\.3mf$/i], ['Cura', 'cura', /\.(stl|3mf|obj)$/i]];
const get = s => h('a', { class: 'button', href: `/api/shapes/${s.id}/get`, download: s.name }, 'Download');
const openWith = (s, scheme) => act(async () => {
  const { path } = await api('POST', `/api/shapes/${s.id}/link`, {});
  h('a', { href: `${scheme}://open?file=${encodeURIComponent(location.origin + path)}` }).click();
  toast('If nothing opens, that slicer is not set up for links on this device. Download the model instead.');
});
const last = () => { try { return localStorage.getItem('slicer'); } catch { return null; } };
let here = []; // slicers on this PC. Stays empty on a phone or another computer, where a link has to do.
export const loadSlicers = () => (app.me.local ? api('GET', '/api/slicers').then(r => { here = r.slicers; if (app.data) app.render(true); }, () => {}) : null);
// The slicers within reach: on this PC, or on a desktop connected to the server.
const reach = () => [...here.map(x => ({ ...x, pick: x.id })), ...(['owner', 'operator'].includes(app.me.role) ? app.data.desktops : []).flatMap(d => d.slicers.map(x => ({ ...x, pick: `${d.id}:${x.id}`, desk: d })))];
const usual = () => reach().find(x => x.pick === last());
/** Open in slicer, from elsewhere in the app: the slicer you used last, or the choice. */
export const openShape = s => (usual() ? launch(s, usual())({ currentTarget: {} }) : openDialog(s));
const called = x => (x.desk ? `${x.name} on ${x.desk.name}` : x.name);
const launch = (s, x) => act(async () => {
  if (dialog.open) dialog.close();
  toast(`Opening in ${called(x)}. This can take a few seconds.`);
  await api('POST', `/api/shapes/${s.id}/open`, { with: x.id, desktop: x.desk?.id });
  try { localStorage.setItem('slicer', x.pick); } catch { /* private window */ }
  app.render(true);
});
const openHere = s => show(`Open ${s.name}`, h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'It opens in its own window. Your choice is remembered.'), reach().map(x => h('button', { class: 'line', onclick: launch(s, x) }, called(x)))), !here.length && h('button', { onclick: () => openElsewhere(s) }, 'On this device'), get(s), h('button', { onclick: () => dialog.close() }, 'Close'));
const openDialog = s => (reach().length ? openHere(s) : openElsewhere(s));
const openElsewhere = s => show(`Open ${s.name}`, h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'The slicer has to be installed on this device. It fetches the model from Print Bench.'),
  app.me.web && app.me.admin && !app.data.desktops.some(d => d.online) && h('p', { class: 'note' }, app.data.desktops.length ? "Your desktop isn't connected. Start Print Bench Desktop there to open models in its slicers." : ['To open models on the PC where you slice with one click, ', h('button', { class: 'link', onclick: () => { dialog.close(); connectDesktop(); } }, 'connect your desktop'), '.']),
  OPENS.filter(([, , r]) => r.test(s.name)).map(([t, scheme]) => h('button', { class: 'line', onclick: openWith(s, scheme) }, t)), !/\.3mf$/i.test(s.name) && h('p', { class: 'dim small' }, 'Bambu Studio only opens .3mf files this way. PrusaSlicer opens none. Download the model for those.')), get(s), h('button', { onclick: () => dialog.close() }, 'Close'));
const editDialog = s => open(s.name, [field('Folder', h('input', { name: 'folder', maxlength: '40', value: s.folder, placeholder: 'Leave blank for no folder' })), field('Note', h('textarea', { name: 'note', maxlength: '300', rows: '3', placeholder: 'Material, settings, where it came from' }, s.note))],
  'Save', d => api('POST', `/api/shapes/${s.id}`, Object.fromEntries(d)), h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete ${s.name}?`, "Sliced files made from it stay. This can't be undone.", 'Delete model', () => api('DELETE', `/api/shapes/${s.id}`)) }, 'Delete'));
/** Its picture opens the model in 3D. One without a picture gets one drawn, if this person may add things. */
function picOf(s) {
  const kids = s.thumb ? h('img', { class: 'thumb', loading: 'lazy', src: `/api/shapes/${s.id}/thumb`, alt: '' }) : h('div', { class: 'thumb none' }, icon('projects'));
  if (!canArrange(s)) return kids;
  if (!s.thumb && app.me.role !== 'viewer' && app.me.role !== 'member') pictureOf(s);
  const arrange = () => import('./plate.js').then(m => m.plateEditor(s)).catch(e => toast(e.message));
  return h('button', { type: 'button', class: 'pic3', title: `See ${s.name} in 3D`, 'aria-label': `See ${s.name} in 3D`, onclick: () => modelDialog(s, { arrange, slice: canSlice(s) && (() => sliceDialog(s)) }) }, kids, h('span', { class: 'tag3' }, '3D'));
}
export const modelCard = s => h('article', { class: 'card file' }, h('span', { class: 'kind model' }, (/\.(\w+)$/.exec(s.name)?.[1] || 'Model').toUpperCase()), picOf(s),
  h('section', { class: 'stack' }, h('h3', null, s.name), h('p', { class: 'dim small' }, [size(s.size), s.folder].filter(Boolean).join(' · ')), s.note && h('p', { class: 'small' }, s.note),
    h('div', { class: 'row' }, canSlice(s) && h('button', { class: 'primary grow', onclick: () => sliceDialog(s) }, 'Slice'), canArrange(s) && h('button', { onclick: () => import('./plate.js').then(m => m.plateEditor(s)).catch(e => toast(e.message)), title: 'See the parts on the plate in 3D, and move, turn and size them' }, 'Arrange'), h('button', { class: canSlice(s) ? '' : 'primary grow', onclick: e => (usual() ? launch(s, usual())(e) : openDialog(s)), title: usual() && `Opens in ${called(usual())}` }, 'Open in slicer'), usual() && iconButton('down', `Choose another slicer for ${s.name}`, () => openDialog(s), { small: true }), canSlice(s) && app.data.recipes.length > 0 && iconButton('layers', `Slice ${s.name} with a recipe`, () => recipeDialog(s), { small: true }), canSlice(s) && new Set(app.data.printers.map(p => p.model)).size > 1 && iconButton('printers', `Slice ${s.name} for every printer`, () => sliceEverywhere(s), { small: true }), iconButton('edit', `Edit ${s.name}`, () => editDialog(s), { small: true })), canSlice(s) && app.data.designs[s.id] && h('button', { onclick: () => changeDesign(app.data.designs[s.id]) }, 'Change sizes')));
