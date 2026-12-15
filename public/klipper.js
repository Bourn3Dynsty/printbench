// What only Klipper printers such as the Snapmaker U1 have, and the files that are already on a printer.
import { h, api, act, open, ask, show, dialog, toast, field, select } from './ui.js';
import { app, iconButton, send, time, ACTIVE } from './common.js';
import { startDialog } from './jobs.js';

const close = () => h('button', { onclick: () => dialog.close() }, 'Close');
const size = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const bedCheck = () => h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', null, 'The bed is empty and nothing is in the way'));
const signed = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;

// ---- files on the printer
export function keptDialog(p) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Asking the printer…')), runs = ['owner', 'operator'].includes(app.me.role);
  let files = [];
  const draw = q => {
    const shown = files.filter(f => f.name.toLowerCase().includes(q.toLowerCase()));
    list.replaceChildren(...(shown.length ? shown.slice(0, 80).map(f => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', { class: 'clip', title: f.name }, f.name), h('p', { class: 'dim small num' }, [f.at ? new Date(f.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : f.day, size(f.size)].filter(Boolean).join(', '))),
      runs && h('button', { onclick: act(() => printKept(p, f)) }, 'Print'),
      runs && iconButton('trash', `Delete ${f.name}`, () => ask(`Delete ${f.name}?`, `It is removed from ${p.name} for good.`, 'Delete file', () => api('POST', `/api/printers/${p.id}/drop`, { name: f.name })), { small: true }))) : [h('li', { class: 'dim' }, 'Nothing matches that.')]));
  };
  const list = h('ul', { class: 'tapes' });
  show(`Files on ${p.name}`, box, close());
  api('GET', `/api/printers/${p.id}/kept`).then(r => {
    files = r.files;
    if (!files.length) return box.replaceChildren(h('p', null, 'There are no print files on it.'));
    box.replaceChildren(h('p', { class: 'dim small' }, 'Print copies the file here first, so its filaments and nozzles get the same checks as any other print.'), files.length > 8 && h('input', { type: 'search', 'aria-label': 'Search these files', placeholder: 'Search these files', oninput: e => draw(e.target.value) }) || '', list);
    draw('');
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
async function printKept(p, f) {
  toast(`Copying ${f.name.split('/').pop()} from ${p.name}…`);
  const { id } = await api('POST', `/api/printers/${p.id}/fetch`, { name: f.name });
  const had = new Set(app.data.jobs.map(j => j.id));
  for (let i = 0; i < 40 && !app.data.files.some(x => x.id === id); i++) await new Promise(r => setTimeout(r, 100));
  const file = app.data.files.find(x => x.id === id), plates = file?.meta.plates || [];
  const begin = async plate => {
    await api('POST', '/api/jobs', { fileId: id, printerId: p.id, plate, copies: 1, note: '' });
    for (let i = 0; i < 40; i++) { const j = app.data.jobs.find(x => !had.has(x.id) && x.file_id === id); if (j) return setTimeout(() => startDialog(j)); await new Promise(r => setTimeout(r, 100)); }
  };
  if (plates.length < 2) return begin(plates[0]?.index || 1);
  open('Which plate?', [h('p', { class: 'dim' }, file.name), field('Plate', select('plate', plates.map(x => [x.index, `Plate ${x.index}${x.seconds ? ` (${time(x.seconds)})` : ''}`])))], 'Next', d => begin(+d.get('plate')));
}

// ---- fine tuning while it prints
export function tunePanel(p) {
  const s = p.status, nudge = mm => act(() => send(p, 'height', mm));
  return [typeof s.height === 'number' && h('div', { class: 'stack' }, h('div', { class: 'row between' }, h('span', null, 'Nozzle height'), h('b', { class: 'num' }, `${signed(s.height)} mm`)),
    h('div', { class: 'row nudge' }, [[-0.05, 'Closer'], [-0.01, 'Closer'], [0.01, 'Farther'], [0.05, 'Farther']].map(([mm, w]) => h('button', { disabled: !s.homed, 'aria-label': `${w} by ${Math.abs(mm)} mm`, onclick: nudge(mm) }, `${signed(mm)}`))),
    h('p', { class: 'dim small' }, 'Use it during the first layer. Lower it when lines don\'t stick or have gaps, raise it when they are squashed. The printer forgets it when it restarts.')),
  typeof s.flow === 'number' && h('label', { class: 'line' }, h('span', null, 'Flow'), select('flow', [...new Set([90, 95, 100, 105, 110, s.flow])].sort((a, b) => a - b).map(v => [v, `${v}%`]), s.flow, { onchange: e => { const v = +e.target.value; e.target.blur(); send(p, 'flow', v).catch(x => { toast(x.message); app.render(true); }); } }))];
}

// ---- tools
export function klipperPanel(p, idle) {
  const mine = app.me.admin, active = ACTIVE.includes(p.status.state);
  return [tunePanel(p), h('div', { class: 'row' }, h('button', { onclick: () => meshDialog(p) }, 'Bed map'), mine && h('button', { onclick: () => macrosDialog(p, idle) }, 'Macros'), mine && h('button', { onclick: () => consoleDialog(p, idle) }, 'Console'), h('button', { onclick: () => factsDialog(p) }, 'System')),
    h('div', null, h('button', { class: 'danger', onclick: () => open(`Emergency stop on ${p.name}?`, [h('p', null, 'All heat and motors go off at once.'), h('p', null, `${active ? 'The print is lost. ' : ''}Afterwards the printer software has to be restarted from here or on its screen. To end a print normally, use Stop.`)], 'Stop everything', () => send(p, 'halt', 'halt')) }, 'Emergency stop'))];
}
function meshDialog(p) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Asking the printer…'));
  show(`Bed map of ${p.name}`, box, close());
  api('GET', `/api/printers/${p.id}/mesh`).then(({ mesh: m }) => {
    if (!m) return box.replaceChildren(h('p', null, 'The printer has no bed map right now. It measures one when it levels the bed, and some printers forget it after a print.'));
    const all = m.rows.flat(), low = Math.min(...all), high = Math.max(...all), far = Math.max(Math.abs(low), Math.abs(high), 0.05), range = high - low;
    // Blue is low, red is high, gray is level. The number is in every square, so the color is only a help.
    const cell = v => h('td', { class: 'num', style: `background: color-mix(in srgb, var(${v < 0 ? '--low' : '--high'}) ${Math.round(Math.abs(v) / far * 60)}%, var(--sunk))` }, signed(v));
    box.replaceChildren(h('p', null, h('b', { class: 'num' }, `${range.toFixed(2)} mm`), ' between the lowest and the highest point. ', range < 0.3 ? 'The printer evens that out by itself.' : range < 0.6 ? 'The printer can even that out, but check that the plate lies flat and is clean under it.' : 'That is a lot. Check that the plate lies flat with nothing under it, then level again.'),
      h('div', { class: 'scroll' }, h('table', { class: 'mesh' }, h('caption', { class: 'sr' }, 'Height of the bed in millimeters, seen from above'), h('tbody', null, [...m.rows].reverse().map(r => h('tr', null, r.map(cell)))))),
      h('p', { class: 'dim small' }, 'Seen from above, with the front at the bottom. In millimeters: plus and red is high, minus and blue is low.'));
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
function macrosDialog(p, idle) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Asking the printer…')), list = h('ul', { class: 'tapes' });
  show(`Macros on ${p.name}`, box, close());
  const run = m => open(`Run ${m.name}?`, [m.about && h('p', null, m.about), h('p', { class: 'note' }, 'This runs on the printer exactly as its maker wrote it. It may move, heat up or push out filament.'),
    m.params.length > 0 && h('div', { class: 'pair' }, m.params.map(x => field(x.name, h('input', { name: x.name, maxlength: '40', placeholder: x.usual || 'Not set', autocomplete: 'off' })))), bedCheck()],
  'Run it', async d => { await api('POST', `/api/printers/${p.id}/macro`, { name: m.name, values: Object.fromEntries(m.params.map(x => [x.name, d.get(x.name).trim()])), bed: 'clear' }); toast('Done.'); });
  api('GET', `/api/printers/${p.id}/macros`).then(({ macros }) => {
    if (!macros.length) return box.replaceChildren(h('p', null, 'The printer has no macros to run.'));
    const draw = q => list.replaceChildren(...macros.filter(m => `${m.name} ${m.about}`.toLowerCase().includes(q.toLowerCase())).map(m => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, m.name), m.about && h('p', { class: 'dim small' }, m.about)), h('button', { disabled: !idle, 'aria-label': `Run ${m.name}`, onclick: () => run(m) }, 'Run'))));
    box.replaceChildren(h('p', { class: 'dim small' }, idle ? 'Only run one when you know what it does.' : 'You can run these when nothing is printing.'), h('input', { type: 'search', 'aria-label': 'Search macros', placeholder: 'Search macros', oninput: e => draw(e.target.value) }), list); draw('');
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
function consoleDialog(p, idle) {
  const out = h('ol', { class: 'console', tabindex: '0', 'aria-label': 'What the printer said' }), line = h('input', { name: 'text', required: true, maxlength: '500', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', 'aria-label': 'G-code', placeholder: 'M117 Hello' });
  let shown = '';
  const load = async () => {
    const { lines } = await api('GET', `/api/printers/${p.id}/console`), key = JSON.stringify(lines.at(-1)) + lines.length;
    if (key === shown) return; shown = key;
    const low = out.scrollHeight - out.scrollTop - out.clientHeight < 30;
    out.replaceChildren(...lines.map(l => h('li', { class: l.sent ? 'sent' : '' }, h('time', { class: 'dim' }, new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })), h('span', null, l.text)))); if (low) out.scrollTop = out.scrollHeight;
  };
  const said = h('p', { class: 'error', role: 'alert', hidden: true });
  const form = h('form', { class: 'stack', onsubmit: async e => {
    e.preventDefault(); const b = form.querySelector('button'); b.disabled = true; said.hidden = true;
    try { await api('POST', `/api/printers/${p.id}/console`, { text: line.value, bed: 'clear' }); line.value = ''; } catch (x) { said.textContent = x.message; said.hidden = false; }
    b.disabled = false; load().catch(() => {}); line.focus();
  } }, idle ? [h('div', { class: 'row' }, h('div', { class: 'grow' }, line), h('button', { class: 'primary' }, 'Send')), bedCheck(), h('p', { class: 'dim small' }, 'A line goes to the printer exactly as you type it. A wrong one can crash the head or leave heat on.')] : h('p', { class: 'dim small' }, 'You can send lines when nothing is printing.'), said);
  show(`Console of ${p.name}`, h('div', { class: 'stack' }, out, form), close());
  load().then(() => { out.scrollTop = out.scrollHeight; }, e => out.replaceChildren(h('li', null, e.message)));
  const t = setInterval(() => { if (!out.isConnected) return clearInterval(t); load().catch(() => {}); }, 2500);
}
function factsDialog(p) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Asking the printer…')), fact = (t, v) => v && h('div', null, h('dt', null, t), h('dd', null, v));
  show(`System of ${p.name}`, box, close());
  api('GET', `/api/printers/${p.id}/facts`).then(f => box.replaceChildren(h('dl', { class: 'facts' }, fact('Klipper', f.klipper), fact('Name on the network', f.host), fact('Processor', f.cpu && `${Math.round(f.cpu)}°`), fact('On for', f.up && time(f.up)), fact('Space left', f.free !== null && `${size(f.free)}${f.total ? ` of ${size(f.total)}` : ''}`)),
    h('p', { class: 'dim small' }, 'Software updates for this printer are installed on its own screen.')), e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
