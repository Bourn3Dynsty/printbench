// Files in folders, the print history, and labels for spools.
import { makerDialog } from './maker.js';
import { h, api, open, ask, field, select, show, dialog, toast } from './ui.js';
import { app, time, grams, thumb, icon, iconButton, table, choices } from './common.js';
import { queueDialog } from './jobs.js';
import { costs, priced, money } from './cost.js';
import { fitting } from './queue.js';
import { manyDialog } from './many.js';
import { asks, runs } from './asks.js';
import { layerDialog } from './viewer.js';
import { partDialog } from './projects.js';
import { modelCard } from './programs.js';
import { finderPage } from './finder.js';
import { offerButton } from './friendlinks.js';
import { sliceStrip, printSheet } from './slicer.js';
import { compareDialog } from './compare.js';
import { cleanupDialog, hasCopies } from './cleanup.js';
import { printersDialog } from './advice.js';
import { labelBase, partLabels, passportDialog } from './passport.js';

export const find = (label, value, oninput) => h('div', { class: 'find' }, icon('search'), h('input', { type: 'search', 'aria-label': label, placeholder: label, value, oninput: e => oninput(e.target.value), autocomplete: 'off' }));
const has = (text, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every(w => text.toLowerCase().includes(w));
const main = () => document.querySelector('main');

// ---- files
export const files = { q: '', folder: null, sort: 'new', kind: 'sliced' };
const shelf = () => (files.kind === 'models' ? app.data.shapes : app.data.files);
const folders = () => [...new Set(shelf().map(f => f.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const folderDialog = f => open('Move to a folder', [h('p', { class: 'dim' }, f.name), field('Folder', h('input', { name: 'folder', maxlength: '40', value: f.folder, list: 'folders', placeholder: 'Leave blank for no folder', autocomplete: 'off' }), 'Pick one or type a new name.'),
  h('datalist', { id: 'folders' }, folders().map(x => h('option', { value: x })))], 'Move', d => api('POST', `/api/files/${f.id}`, { folder: d.get('folder') }));
const fileCost = f => { const { prefs } = app.data; if (!priced(prefs)) return ''; const printer = fitting(f)[0]?.id, t = f.meta.plates.reduce((a, p) => a + costs(prefs, { grams: p.grams, seconds: p.seconds, printer }).total, 0); return t > 0 ? `about ${money(prefs, t)}` : ''; };
const moreDialog = f => show(f.name, h('div', { class: 'stack' }, [runs() && ['printers', 'Best printer for this', () => printersDialog(f)], fitting(f).length > 1 && ['all', 'Print on several printers', () => manyDialog(f)], ['projects', 'Add to a project', () => partDialog(null, f)], ['files', 'Move to a folder', () => folderDialog(f)],
  ['trash', 'Delete', () => ask(`Delete ${f.name}?`, 'It is removed from this app. Copies already on a printer stay there.', 'Delete file', () => api('DELETE', `/api/files/${f.id}`))]].filter(Boolean).map(([pic, t, fn]) => h('button', { class: 'line', onclick: fn }, h('span', { class: 'row' }, icon(pic), t))), app.me.admin && offerButton(f)), h('button', { onclick: () => dialog.close() }, 'Cancel'));
/** The same file, added before this one. */
const twinOf = f => f.hash && app.data.files.find(x => x.hash === f.hash && x.id < f.id);
function fileCard(f) {
  const p = f.meta.plates[0];
  return h('article', { class: 'card file' }, h('span', { class: `kind ${/\.3mf$/i.test(f.name) ? 'k3mf' : 'kcode'}` }, /\.3mf$/i.test(f.name) ? '3MF' : 'G-code'), h('button', { type: 'button', class: 'pic3', title: `See ${f.name} in 3D`, 'aria-label': `See ${f.name} in 3D`, onclick: () => lookDialog(f) }, thumb(f.id, p.index, p.thumb), h('span', { class: 'tag3' }, '3D')), h('section', { class: 'stack' }, h('h3', null, f.name, f.offer ? h('span', { class: 'tag' }, 'On the menu') : '', twinOf(f) && h('span', { class: 'tag', title: `The same file as ${twinOf(f).name}${twinOf(f).folder ? ` in ${twinOf(f).folder}` : ''}, added earlier. You can delete this copy.` }, 'Copy')),
    h('p', { class: 'dim small' }, [f.meta.printerModel || f.meta.machine || 'Printer not stated', f.meta.slicer, f.meta.plates.length > 1 ? `${f.meta.plates.length} plates` : [p.seconds && time(p.seconds), p.grams && grams(p.grams)].filter(Boolean).join(', '), fileCost(f)].filter(Boolean).join(' · ')),
    h('div', { class: 'row between' }, h('div', null, p.filaments.map(x => h('span', { class: 'chip' }, h('span', { class: 'dot', color: x.color }), x.type || 'Filament'))), f.folder && files.folder === null && h('span', { class: 'dim small clip' }, f.folder)),
    h('div', { class: 'row' }, asks() ? h('button', { class: 'primary grow', onclick: () => queueDialog(f) }, 'Ask for a print') : [h('button', { class: 'primary grow with', onclick: () => printSheet(f) }, icon('play'), 'Print'), h('button', { class: 'grow', onclick: () => queueDialog(f) }, 'Queue')], iconButton('layers', `Look inside ${f.name}`, () => lookDialog(f), { small: true }), !asks() && iconButton('more', `More for ${f.name}`, () => moreDialog(f), { small: true }))));
}
/** A file with several plates asks which one first. */
const lookDialog = f => (f.meta.plates.length === 1 ? layerDialog(f, f.meta.plates[0].index) : show(`Which plate of ${f.name}?`, h('div', { class: 'stack' }, f.meta.plates.map(p => h('button', { class: 'line', onclick: () => layerDialog(f, p.index) }, h('span', null, `Plate ${p.index}`), h('span', { class: 'dim small' }, p.seconds && time(p.seconds))))), h('button', { onclick: () => dialog.close() }, 'Cancel')));
export function filesPage() {
  const list = folders(), grid = h('div', { class: 'files' }), top = h('div', { class: 'folders' });
  if (files.folder && !list.includes(files.folder)) files.folder = null;
  const draw = () => {
    const models = files.kind === 'models', away = !files.q && files.folder === null, shown = shelf().filter(f => (files.folder === null ? !away || !f.folder : f.folder === files.folder) && has(`${f.name} ${f.folder} ${f.meta?.printerModel || f.note || ''}`, files.q));
    if (files.sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name));
    top.replaceChildren(...(away ? list.map(x => { const n = shelf().filter(f => f.folder === x).length; return h('button', { class: 'folder', onclick: () => { files.folder = x; app.render(true); } }, h('span', { class: 'flap' }), h('span', { class: 'grow' }, h('b', { class: 'clip' }, x), h('small', { class: 'dim' }, `${n} ${n === 1 ? 'file' : 'files'}`))); }) : []));
    top.hidden = !away || !list.length;
    grid.replaceChildren(...(shown.length ? shown.map(models ? modelCard : fileCard) : away && list.length ? [] : [h('p', { class: 'dim' }, shelf().length ? 'Nothing matches that.' : models ? 'No models yet. Choose Find models to look for one, or add an STL, 3MF, STEP or OBJ file.' : 'No sliced files yet.')]));
  };
  const { inbox, desktops } = app.data, kinds = choices('Kind', [['sliced', ['Sliced files', h('span', { class: 'count' }, String(app.data.files.length))]], ['models', ['Models', h('span', { class: 'count' }, String(app.data.shapes.length))]], ['find', 'Find models']], files.kind, v => { files.kind = v; files.folder = null; app.render(true); }, 'tabs');
  if (files.kind === 'find') return [kinds, sliceStrip(), finderPage()].flat(3).filter(Boolean);
  draw();
  return [kinds, sliceStrip(), files.kind === 'models' && runs() && h('section', { class: 'panel makebar', 'aria-label': 'Make a part' }, h('div', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('h2', null, 'Make a part'), h('p', { class: 'dim small' }, 'Say what you need, or start from a hook, a box or a spacer, and set the sizes.')), h('button', { class: 'primary', onclick: () => makerDialog() }, 'Make a part'))),
    inbox.bad.length > 0 && h('div', { class: 'note' }, h('p', null, 'Some files in the watched folder need a look:'), h('ul', null, inbox.bad.map(b => h('li', null, `${b.name}: ${b.why}`)))),
    desktops.filter(d => d.bad.length).map(d => h('div', { class: 'note' }, h('p', null, `Some files in the Print Bench folder on ${d.name} need a look:`), h('ul', null, d.bad.map(b => h('li', null, `${b.name}: ${b.why}`))))),
    h('div', { class: 'tools' }, find('Search files', files.q, v => { files.q = v; draw(); }), select('sort', [['new', 'Newest first'], ['name', 'By name']], files.sort, { 'aria-label': 'Order', onchange: e => { files.sort = e.target.value; draw(); } }), !asks() && shelf().length > 1 && h('button', { class: 'with', onclick: cleanupDialog }, icon('trash'), hasCopies() ? 'Clean up copies' : 'Clean up')),
    h('div', { class: 'path' }, files.folder === null ? h('b', null, 'Your files') : [h('button', { class: 'link', onclick: () => { files.folder = null; app.render(true); } }, 'Your files'), icon('right'), h('b', null, files.folder)]), top, grid,
    h('div', { class: 'drop' }, h('p', null, 'Drop files, folders or ZIP files anywhere, or ', h('button', { class: 'link', onclick: () => import('./bring.js').then(m => m.importDialog()) }, 'choose them')), h('p', { class: 'dim small' }, 'Bambu printers need .gcode.3mf, the Snapmaker U1 needs .gcode. ', app.me.admin && h('button', { class: 'link', onclick: () => app.go('setup') }, 'Send them straight from your slicer')))].flat().filter(Boolean);
}

// ---- history
const log = { q: '', status: '', printer: 0 };
const RESULT = { done: ['check', () => 'Finished'], failed: ['alert', j => (j.progress < 100 ? `Failed at ${j.progress}%` : 'Failed')], cancelled: ['stop', j => `Cancelled at ${j.progress}%`], unknown: ['more', j => `Lost track at ${j.progress}%`] };
const resultOf = j => h('span', { class: `result ${j.status}` }, icon(RESULT[j.status][0]), RESULT[j.status][1](j));
const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
// ---- AI advice about one print
const LIKELY = { high: 'Likely', medium: 'Possible', low: 'Less likely' };
function adviceView(a) {
  return h('div', { class: 'stack advice' }, h('p', null, a.summary),
    a.causes.length > 0 && h('div', null, h('h4', null, 'Causes'), h('ul', { class: 'plain' }, a.causes.map(c => h('li', null, h('span', { class: `pill ${c.likelihood === 'high' ? 'warn' : ''}` }, LIKELY[c.likelihood] || c.likelihood), ' ', h('b', null, c.cause), h('span', { class: 'dim' }, ` ${c.why}`))))),
    a.fixes.length > 0 && h('div', null, h('h4', null, 'What to try'), h('ol', null, a.fixes.map(f => h('li', null, h('b', null, f.step), h('span', { class: 'dim' }, ` ${f.detail}`))))),
    a.settings.length > 0 && h('div', null, h('h4', null, 'Slicer settings'), table(['Setting', 'Now', 'Try', 'Why'], a.settings.map(x => [x.setting, x.now || '–', x.suggest, x.why]))),
    a.photo && h('p', { class: 'dim small' }, `In the picture: ${a.photo}`),
    h('p', { class: 'dim small' }, `AI advice from ${new Date(a.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${a.cost ? `, about $${a.cost.toFixed(2)}` : ''}. Check it against what you see before changing things.`));
}
function adviceBox(j) {
  const ai = app.data.ai, box = h('div', { class: 'stack' }), out = h('div');
  if (!ai?.ready) return app.me.admin ? h('p', { class: 'dim small' }, 'With an Anthropic API key, the AI can tell you why a print failed and what to change. ', h('button', { type: 'button', class: 'link', onclick: () => { dialog.close(); app.go('shop'); } }, 'Set it up under Shop, Deals')) : null;
  const q = h('input', { type: 'text', maxlength: '300', placeholder: j.status === 'done' ? 'Optional: what should be better? The top is rough…' : 'Optional: anything you noticed?', 'aria-label': 'Question for the AI', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } } });
  const go = h('button', { type: 'button', onclick: async () => {
    go.disabled = true; go.textContent = 'Looking… (up to a minute)';
    try { out.replaceChildren(adviceView({ ...(await api('POST', `/api/jobs/${j.id}/advice`, { question: q.value })), at: Date.now() })); } catch (e) { toast(e.message); }
    go.disabled = false; go.textContent = 'Ask again';
  } }, j.status === 'done' ? 'Ask the AI how to improve it' : 'Ask the AI why it failed');
  if (j.advised) api('GET', `/api/jobs/${j.id}/advice`).then(r => { if (r.advice) { out.replaceChildren(adviceView(r.advice)); go.textContent = 'Ask again'; } }).catch(() => {});
  box.append(h('h3', null, 'AI advice'), out, h('div', { class: 'row' }, q, go));
  return box;
}
export function jobDialog(j) {
  // A print started from the slicer or the printer is matched to a file of the same name, so it can be printed again too.
  const bare = n => String(n || '').replace(/\.(gcode\.3mf|3mf|gcode)$/i, '').trim().toLowerCase();
  const f = app.data.files.find(x => x.id === j.file_id) || (!j.file_id && app.data.files.find(x => bare(x.name) === bare(j.name))), used = j.grams ? j.grams * j.progress / 100 : 0, kinds = j.materials ? JSON.parse(j.materials).map(([t, g]) => `${t || 'Not stated'} ${grams(g)}`).join(', ') : '';
  const status = select('status', [...(j.status === 'unknown' ? [['', 'Not known']] : []), ['done', 'Finished well'], ['failed', 'Failed'], ['cancelled', 'Cancelled']], j.status === 'unknown' ? '' : j.status, { required: true });
  const why = field('Why', select('reason', [['', 'Not stated'], ...app.data.reasons.map(r => [r, r])], j.reason));
  const draw = () => { why.hidden = status.value === 'done'; };
  status.addEventListener('change', draw); draw();
  const fact = (t, v) => v && h('div', null, h('dt', null, t), h('dd', null, v));
  open(j.name, [h('div', { class: 'now' }, f && thumb(f.id, j.plate, f.meta.plates.find(p => p.index === j.plate)?.thumb), h('dl', { class: 'facts grow' }, fact('Printer', j.printer), fact('Started', when(j.started)), fact('Ended', when(j.ended)), fact('Took', time((j.ended - j.started) / 1000)), fact('Filament', kinds || (used && grams(used))), fact('Cost', j.cost > 0 && money(app.data.prefs, j.cost)), fact('From', j.note || 'Print Bench'), fact('Asked for by', j.asked), fact('Started by', j.who))),
    j.film === 2 ? h('video', { class: 'film', src: `/api/jobs/${j.id}/film`, poster: `/api/jobs/${j.id}/photo`, controls: true, loop: true, playsinline: true, preload: 'metadata' }) : j.film === 1 && h('img', { class: 'film', src: `/api/jobs/${j.id}/photo`, alt: 'The print when it ended' }),
    j.film > 0 && h('div', { class: 'row' }, h('a', { href: `/api/jobs/${j.id}/${j.film === 2 ? 'film' : 'photo'}`, download: `${j.name}.${j.film === 2 ? 'mp4' : 'jpg'}` }, j.film === 2 ? 'Save the timelapse' : 'Save the picture'), h('button', { type: 'button', class: 'link', onclick: () => ask('Delete the pictures of this print?', "The print stays in your history. This can't be undone.", 'Delete pictures', () => api('DELETE', `/api/jobs/${j.id}/film`)) }, 'Delete')),
    j.status !== 'cancelled' && h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => passportDialog(j.id) }, 'Part passport'), runs() && h('button', { type: 'button', onclick: () => partLabels(j.id) }, 'Label for the part')),
    adviceBox(j),
    field('How it went', status), why, field('Your notes', h('textarea', { name: 'remark', maxlength: '300', rows: '2' }, j.remark))],
  'Save', d => api('POST', `/api/jobs/${j.id}/judge`, { status: d.get('status'), reason: d.get('reason'), remark: d.get('remark') }),
  f && [h('button', { type: 'button', onclick: () => queueDialog(f, j) }, runs() ? 'Queue again' : 'Ask again'), runs() && h('button', { type: 'button', onclick: () => printSheet(f, j.plate) }, 'Print again')].filter(Boolean));
}
export function historyPage() {
  const all = app.data.history;
  if (!all.length) return h('div', { class: 'empty' }, icon('history'), h('h2', null, 'No prints yet'), h('p', { class: 'dim' }, 'Finished prints show up here, including ones started from a slicer or on the printer.'));
  const body = h('div', { class: 'sheetwrap' }), paid = all.some(j => j.cost > 0), picked = log.picked ??= new Set();
  for (const id of picked) if (!all.some(j => j.id === id)) picked.delete(id);
  const compare = h('button', { title: 'Tick 2 to 5 prints to see them side by side', onclick: () => compareDialog(all.filter(j => picked.has(j.id))) }, 'Compare');
  const draw = () => {
    const shown = all.filter(j => (!log.status || j.status === log.status) && (!log.printer || j.printer_id === log.printer) && has(`${j.name} ${j.printer} ${j.reason} ${j.remark} ${j.who} ${j.asked}`, log.q));
    const pickBox = j => h('input', { type: 'checkbox', 'aria-label': `Compare ${j.name}`, checked: picked.has(j.id), disabled: !picked.has(j.id) && picked.size >= 5, onchange: e => { if (e.target.checked) picked.add(j.id); else picked.delete(j.id); draw(); } });
    compare.disabled = picked.size < 2; compare.textContent = picked.size ? `Compare ${picked.size}` : 'Compare';
    body.replaceChildren(shown.length ? table([':pick', 'Print', 'Printer', 'Result', 'Finished', 'Took:num', 'Filament:num', ...(paid ? ['Cost:num'] : [])], shown.map(j => [pickBox(j),
      h('span', { class: 'named' }, j.film > 0 && h('img', { src: `/api/jobs/${j.id}/photo`, alt: '', loading: 'lazy' }), h('button', { class: 'title', onclick: () => jobDialog(j) }, j.name, j.film === 2 && icon('film'))), j.printer, h('span', null, resultOf(j), j.reason && h('span', { class: 'dim small' }, ` ${j.reason}`)), when(j.ended), time((j.ended - j.started) / 1000), j.grams ? grams(j.grams * j.progress / 100) : '', ...(paid ? [j.cost > 0 ? money(app.data.prefs, j.cost) : ''] : [])])) : h('p', { class: 'dim pad1' }, 'No print matches that.'));
  };
  draw();
  return [h('div', { class: 'tools' }, find('Search prints', log.q, v => { log.q = v; draw(); }),
    select('status', [['', 'Every result'], ['done', 'Finished'], ['failed', 'Failed'], ['cancelled', 'Cancelled'], ['unknown', 'Lost track']], log.status, { 'aria-label': 'Result', onchange: e => { log.status = e.target.value; draw(); } }),
    app.data.printers.length > 1 && select('printer', [[0, 'All printers'], ...app.data.printers.map(p => [p.id, p.name])], log.printer, { 'aria-label': 'Printer', onchange: e => { log.printer = +e.target.value; draw(); } }), compare),
  body, all.length >= 200 && h('p', { class: 'dim small' }, 'The last 200 prints are listed. Statistics counts all of them.')].filter(Boolean);
}

// ---- spool labels
export async function labelDialog(spools) {
  const { base, near } = await labelBase();
  let made;
  try { made = await Promise.all(spools.map(async s => [s, (await api('GET', `/api/qr?text=${encodeURIComponent(`${base}/#spool/${s.id}`)}`)).qr])); } catch (e) { toast(e.message); return; }
  show(spools.length === 1 ? 'Spool label' : `${spools.length} spool labels`, h('div', { class: 'stack' },
    h('p', { class: 'dim' }, 'Stick it on the spool. Scanning it opens that spool here, so you can update what is left.'),
    near && h('p', { class: 'note' }, 'Open Print Bench at the address your phone uses, and make the labels from there. Codes made here only work on this computer.'),
    h('div', { class: 'labels' }, made.map(([s, qr]) => h('div', { class: 'label' }, h('img', { src: qr, alt: `Code for ${s.name}` }), h('div', null, h('b', null, s.name), h('span', null, s.material), s.nozzle && h('span', null, `Nozzle ${s.nozzle.replace('-', ' to ')}°`), s.bed && h('span', null, `Bed ${s.bed.replace('-', ' to ')}°`), h('span', null, `No. ${s.id}`)))))),
  h('button', { onclick: () => dialog.close() }, 'Close'), h('button', { class: 'primary', onclick: () => print() }, 'Print'));
}
