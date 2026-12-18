// The places spools are kept, and the whole spool list in and out of a spreadsheet.
import { h, api, open, show, dialog, field, toast } from './ui.js';
import { app, grams, saveTable, iconButton } from './common.js';
import { NEED, readTable, spoolsFrom } from './csv.js';

function exportList() {
  const cols = NEED.filter(([, t]) => t), where = s => { const p = app.data.printers.find(x => x.id === s.printer_id); return p ? p.name : ''; };
  saveTable([['Number', ...cols.map(c => c[1]), 'In printer'], ...app.data.spools.map(s => [s.id, ...cols.map(([k]) => s[k] ?? ''), where(s)])], 'print-bench-spools.csv');
}
function importList() {
  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv', required: true }), look = h('div', { class: 'stack' }); let rows = [];
  file.addEventListener('change', async () => {
    rows = []; if (!file.files[0]) return look.replaceChildren();
    try { rows = spoolsFrom(readTable(await file.files[0].text())); if (!rows.length) throw new Error('There are no spools in that file.'); } catch (e) { return look.replaceChildren(h('p', { class: 'error' }, e.message)); }
    look.replaceChildren(h('p', null, h('b', null, `${rows.length} ${rows.length === 1 ? 'spool' : 'spools'}`), rows.length > 5 ? '. The first five:' : ':'), h('ul', { class: 'queue' }, rows.slice(0, 5).map(s => h('li', { class: 'row' }, h('span', { class: 'dot', color: s.color }), h('span', { class: 'grow clip' }, s.name), h('span', { class: 'dim small num' }, `${s.material}, ${grams(s.remaining)} of ${grams(s.total)}`)))));
  });
  open('Bring in a spool list', [h('p', { class: 'dim' }, 'A CSV file from Print Bench, a spreadsheet, or another filament program. The usual column names are understood, such as Brand or Vendor, Material, Color (as a hex code), Weight, Remaining or Used, and Location.'), field('CSV file', file), look,
    h('p', { class: 'dim small' }, 'They are added next to the spools you have, on the shelf.')], 'Add them', async () => {
    if (!rows.length) throw new Error('Choose a file with spools in it.');
    for (let i = 0; i < rows.length; i += 200) await api('POST', '/api/spools/import', { rows: rows.slice(i, i + 200) });
    toast(`${rows.length} ${rows.length === 1 ? 'spool' : 'spools'} added`);
  });
}

/** Every shelf and box with what is in it. pick shows only the spools of one. */
export function placesDialog(pick) {
  const on = app.data.spools.filter(s => !s.printer_id), places = [...Map.groupBy(on, s => s.place || '')].sort((a, b) => !a[0] - !b[0] || a[0].localeCompare(b[0]));
  const rename = (name, n) => open(`Rename ${name}`, [field('New name', h('input', { name: 'to', required: true, maxlength: '40', value: name, autocomplete: 'off' }), `For all ${n} of its spools. With the name of another place, the two become one.`)], 'Rename', async d => { await api('POST', '/api/places', { from: name, to: d.get('to') }); toast('Renamed'); });
  show('Shelves and boxes', h('div', { class: 'stack' }, places.length ? h('ul', { class: 'queue' }, places.map(([name, list]) => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('button', { class: 'title', onclick: () => { dialog.close(); pick(name || 'On the shelf'); } }, name || 'No place given'), h('p', { class: 'dim small num' }, `${list.length} ${list.length === 1 ? 'spool' : 'spools'}, ${grams(list.reduce((a, s) => a + s.remaining, 0))}`)),
    h('span', { class: 'dots' }, list.slice(0, 8).map(s => h('span', { class: 'dot', color: s.color, title: s.name }))), name && iconButton('edit', `Rename ${name}`, () => rename(name, list.filter(s => s.place === name).length), { small: true })))) : h('p', { class: 'dim' }, 'Every spool is in a printer.'),
  h('p', { class: 'dim small' }, 'Say where a spool is kept when you add or edit it, under Shelf or box.'), h('h3', null, 'The whole list'), h('div', { class: 'row wrap' }, h('button', { onclick: exportList }, 'Download as CSV'), h('button', { onclick: importList }, 'Bring in a CSV'))), h('button', { onclick: () => dialog.close() }, 'Close'));
}
