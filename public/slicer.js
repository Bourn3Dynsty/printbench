// Slicing a small model from a page or a phone: pick a printer, a quality and a spool, then print the result.
import { h, api, act, open, show, dialog, field, select, toast } from './ui.js';
import { app, time, grams, icon, iconButton, thumb, isFree, stateOf } from './common.js';
import { fitting } from './queue.js';
import { startDialog, queueDialog } from './jobs.js';
import { layerDialog, layerView } from './viewer.js';
import { modelView, bedOfModel } from './stage.js';
import { pickFilament, family } from './match.js';
import { saveRecipe } from './recipes.js';
import { tunedHint } from './tune.js';
import { lessonsFor } from './better.js';
import { sliceGuideDialog } from './guide.js';

/** The editor reads STL, OBJ and 3MF itself, so it works on any device. */
export const canArrange = s => /\.(stl|obj|3mf)$/i.test(s.name);
export const canSlice = s => /\.(stl|obj|3mf)$/i.test(s.name) && ['owner', 'operator'].includes(app.me.role);
const placed = w => (w || (app.me.web ? 'the server' : 'this PC'));
const usable = () => app.data.printers.filter(p => app.data.sliceModels.includes(p.model));
const remember = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(`slice-${k}`)); localStorage.setItem(`slice-${k}`, JSON.stringify(v)); } catch { /* private window */ } };

/** Says what is missing when nothing here can slice. */
function noSlicer() {
  show('Slicing needs a slicer', h('div', { class: 'stack' }, h('p', null, 'Print Bench uses Bambu Studio for the Bambu printers and Snapmaker Orca for the U1, with their own settings. It found neither for your printers.'),
    h('ul', { class: 'plain' }, h('li', null, app.me.web ? 'Connect your main PC under Settings, Your desktop. It slices whenever it is on.' : 'Install them on this PC.'), app.me.web && h('li', null, 'Or slice on the server, so your PC can stay off: on the server, in the Print Bench folder, run ', h('code', null, 'git pull'), ' and then ', h('code', null, 'docker compose --profile slicer up -d --build'), '. The first start downloads about 330 MB, and the server slicer shows up here a minute later. Use that same command for updates from then on.'))), h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));
}

/** Your own profiles go on top, then what the slicer comes with. mineFirst() makes the choices.
 *  then: 'print' opens the print sheet when it is sliced, 'queue' adds it to the queue. laid: what the plate editor laid out, for one kind of printer. */
const mineFirst = (own, list) => { const all = list.map(x => h('option', { value: x.name }, x.label)); return own?.length ? [h('optgroup', { label: 'Yours' }, own.map(x => h('option', { value: x.name }, x.label))), h('optgroup', { label: 'From the slicer' }, all)] : all; };
export async function sliceDialog(s, printerId, then = 'print', laid = null) {
  const list = usable().filter(p => !laid || p.model === laid.model);
  if (!list.length) return app.data.printers.length ? noSlicer() : toast('Add a printer first.');
  let look; try { look = await api('GET', `/api/shapes/${s.id}/slice`); } catch (e) { return toast(e.message); }
  // A project brings the settings of whoever made it. They are chosen at the start, above your own and the slicer's.
  const made = look.made, AS = 'model';
  const was = remember('last') || {}, num = (name, v, min, max) => h('input', { name, type: 'number', min: String(min), max: String(max), value: String(v), required: true, inputmode: 'numeric' });
  const first = list.find(p => p.id === printerId) || list.find(p => p.id === was.printerId) || list.find(p => isFree(p.status)) || list[0];
  const where = select('printerId', list.map(p => [p.id, p.name]), first.id), nozzle = select('nozzle', [['0.4', '0.4 mm']], '0.4'), quality = h('select', { name: 'quality', required: true }), box = h('div', { class: 'stack' }), by = h('p', { class: 'dim small' }), from = h('div', { class: 'stack small', role: 'status' });
  const shape = !laid && canArrange(s) ? modelView(s, { area: bedOfModel(first.model), small: true, ...(look.colors.length && { colors: look.colors.map(c => c.color) }) }) : null;
  // A project with several plates: tap the ones to slice. The last one tapped is the one in the picture.
  const plates = look.list || [], on = new Set([plates.find(p => p.parts)?.n || 1]), many = !laid && plates.length > 1, called = p => `Plate ${p.n}${p.name ? `: ${p.name}` : ''}`, picked = h('small', { role: 'status' });
  let chose = false;
  const tiles = !many ? [] : plates.map(p => h('button', { type: 'button', class: 'platetile', disabled: !p.parts, title: called(p), onclick: () => {
    if (!chose) on.clear(); // the first tap picks, the next ones add
    chose = true;
    if (!on.has(p.n)) on.add(p.n); else if (on.size > 1) on.delete(p.n); else return;
    shape?.load([...on].at(-1)); told();
  } }, p.picture ? h('img', { src: `/api/shapes/${s.id}/plate?n=${p.n}`, alt: '', loading: 'lazy' }) : h('span', { class: 'nopic' }, icon('layers')), h('b', { class: 'clip' }, called(p)), h('small', { class: 'dim' }, p.parts ? `${p.parts} ${p.parts === 1 ? 'part' : 'parts'}` : 'Empty')));
  const allOrOne = () => { chose = true; const full = plates.filter(p => p.parts), every = on.size === full.length; on.clear(); for (const p of every ? full.slice(0, 1) : full) on.add(p.n); shape?.load([...on][0]); told(); };
  const told = () => { tiles.forEach((t, i) => t.setAttribute('aria-pressed', String(on.has(plates[i].n)))); picked.textContent = on.size === 1 ? 'Tap more plates to slice them too.' : `${on.size} plates, sliced one after another into a file each.`; submit.textContent = on.size === 1 ? 'Slice' : `Slice ${on.size} plates`; };
  const tints = [], tint = (i, c) => { tints[i] = c; shape?.set({ colors: tints.map(x => x || '#808080') }); };
  let choices = null, turn = 0;
  const printer = () => app.data.printers.find(p => p.id === +where.value), sizeOf = p => { const n = [...new Set((p.status.hotends || []).map(x => String(x.size)))]; return n.length === 1 && ['0.2', '0.4', '0.6', '0.8'].includes(n[0]) ? n[0] : '0.4'; };
  const parts = look.colors.length ? look.colors : [{ color: null, type: '' }];
  const rows = () => {
    const p = printer(), slots = (p.status.slots || []).filter(x => x.type), far = (a, b) => [1, 3, 5].reduce((t, i) => t + (parseInt(a.slice(i, i + 2), 16) - parseInt((b || '#808080').slice(i, i + 2), 16)) ** 2, 0);
    return parts.map((c, i) => {
      const other = x => (c.type && family(x.type) !== family(c.type) ? 1 : 0); // the material it was made for comes before the color
      const best = c.color ? [...slots].sort((a, b) => other(a) - other(b) || far(c.color, a.color) - far(c.color, b.color))[0] : slots.find(x => x.loaded) || slots[0];
      const spool = select(`slot${i}`, [...slots.map(x => [String(x.id), `${x.label}: ${!x.name ? x.type : x.name.toUpperCase().includes(x.type.toUpperCase()) ? x.name : `${x.name} ${x.type}`}`]), ['', slots.length ? 'Another filament' : 'No filament reported']], best ? String(best.id) : '');
      const kind = h('select', { name: `kind${i}`, required: true }, h('option', { value: '' }, 'Choose…'), mineFirst(choices.own?.filaments, choices.filaments)), dot = h('span', { class: 'dot' }), tuned = h('small');
      const set = () => { const x = slots.find(y => String(y.id) === spool.value); kind.value = pickFilament(x || (c.type ? { type: c.type } : undefined), choices.filaments)?.name || ''; dot.style.setProperty('--c', x?.color || c.color || '#808080'); tint(i, x?.color || c.color); tuned.textContent = x ? tunedHint(p.id, x.id) : ''; };
      spool.addEventListener('change', set); set();
      return h('div', { class: 'pair' }, field(h('span', null, c.color ? [h('span', { class: 'dot', color: c.color }), ` Color ${i + 1} prints with`] : [dot, ' Print with']), spool), field('Filament settings', [kind, tuned]));
    });
  };
  const load = async () => {
    const mine = ++turn; submit.disabled = true; by.textContent = 'Reading the slicer\'s settings…'; quality.replaceChildren(); box.replaceChildren();
    try { const c = await api('GET', `/api/slice?model=${printer().model}&nozzle=${nozzle.value}`); if (mine !== turn) return; choices = c; } catch (e) { if (mine === turn) { by.textContent = e.message; } return; }
    const now = nozzle.value; nozzle.replaceChildren(...choices.nozzles.map(n => h('option', { value: n }, `${n} mm`))); nozzle.value = now;
    const kept = quality.dataset.now; // what was chosen before another printer was picked
    quality.replaceChildren(...made ? [h('optgroup', { label: 'From the model' }, h('option', { value: AS }, `As it was made: ${made.name}`))] : [], ...mineFirst(choices.own?.qualities, choices.qualities));
    quality.value = made && (!kept || kept === AS) ? AS : ([...choices.own?.qualities || [], ...choices.qualities].find(q => q.name === was.quality) || choices.qualities.find(q => q.usual) || choices.qualities.find(q => /^0\.20mm Standard/.test(q.label)) || choices.qualities[0])?.name || '';
    bring(); box.replaceChildren(...[...rows(), lessonsFor(s.name, printer().id)].filter(Boolean)); if (choices.area) shape?.set({ area: { ...choices.area, height: choices.area.height || bedOfModel(printer().model)?.height } }); by.textContent = `${choices.slicer} does the slicing on ${placed(choices.where)}, with its own settings for this printer.`; submit.disabled = false;
  };
  const { submit } = open(laid ? `Slice ${s.name} as laid out` : `Slice ${s.name}`, [shape?.el,
    many && h('section', { class: 'stack', 'aria-label': 'Plates' }, h('div', { class: 'row between' }, h('h3', null, 'Plates'), h('button', { type: 'button', class: 'link', onclick: allOrOne }, 'All or one')), h('div', { class: 'platetiles' }, tiles), picked),
    h('div', { class: 'pair' }, field('Printer', where), field('Nozzle', nozzle)), field('Quality', quality), from, box,
    h('div', { class: 'pair' }, field('Supports', select('support', [['none', 'None'], ['tree', 'Tree'], ['normal', 'Normal']], 'none'), 'Needed under parts that hang in the air.'), field('Infill (%)', num('infill', was.infill ?? 15, 0, 100))),
    laid ? h('p', { class: 'dim small' }, `${laid.layout.length} ${laid.layout.length === 1 ? 'part' : 'parts'}, where you put ${laid.layout.length === 1 ? 'it' : 'them'} on the plate.`)
      : [h('div', { class: 'pair' }, field('Copies', num('copies', 1, 1, 50)), field('Size (%)', num('scale', 100, 10, 1000))), canArrange(s) && h('button', { type: 'button', class: 'link', onclick: () => import('./plate.js').then(m => { dialog.close(); m.plateEditor(s, { printerId: printer().id }); }) }, 'Or arrange the parts on the plate yourself')],
    h('details', { class: 'stack' }, h('summary', null, 'More'), h('div', { class: 'pair' }, field('Walls', num('walls', was.walls ?? 2, 1, 10)), field('Brim', select('brim', [['auto', 'When needed'], ['none', 'None'], ['wide', 'Always']], 'auto'))),
      field('Build plate', select('bed', [['Textured PEI Plate', 'Textured PEI'], ['High Temp Plate', 'Smooth PEI or high temperature'], ['Cool Plate', 'Cool plate'], ['Engineering Plate', 'Engineering plate']], was.bed || 'Textured PEI Plate'), 'It sets the bed temperature, so pick the one that is on the printer.'),
      !laid && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'turn' }), h('span', null, 'Turn the model so it needs the least support'))),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'go', checked: then === 'queue' || was.go !== false }), then === 'queue' ? h('span', { class: 'grow' }, 'Add to the queue when it is sliced', h('small', { class: 'dim' }, 'Asks which printer, how many copies and by when, as soon as the file is ready.')) : h('span', { class: 'grow' }, 'Print when it is sliced', h('small', { class: 'dim' }, 'Opens the print sheet as soon as the file is ready.'))),
    by,
  ], 'Slice', async d => {
    const b = chosen(d), p = printer();
    const { id, ids } = await api('POST', `/api/shapes/${s.id}/slice`, { ...b, ...(laid && { layout: laid.layout }), ...(many && on.size > 1 && { plates: [...on].sort((x, y) => x - y) }) });
    laid?.started();
    remember('last', { printerId: p.id, ...(b.quality === AS ? { quality: was.quality, infill: was.infill, walls: was.walls } : { quality: b.quality, infill: b.infill, walls: b.walls }), // one model's settings are not your usual ones
      bed: b.bed, go: then === 'queue' ? was.go : !!d.get('go') });
    setTimeout(() => ids ? manyWait(ids, s.name) : waitDialog(id, s.name, d.get('go') ? then : false)); // once this dialog has closed
  }, !laid && h('button', { type: 'button', onclick: e => { const f = e.currentTarget.form; if (f.reportValidity() && choices) saveRecipe(chosen(new FormData(f))); } }, 'Save as recipe'));
  function chosen(d) {
    const p = printer(), slots = p.status.slots || [];
    const filaments = parts.map((c, i) => { const x = d.get(`slot${i}`) === '' ? null : slots.find(y => String(y.id) === d.get(`slot${i}`)); return { name: d.get(`kind${i}`), color: x?.color || c.color || '#808080', ...(x && { slot: x.id }) }; });
    return { printerId: p.id, nozzle: d.get('nozzle'), quality: d.get('quality'), support: d.get('support'), infill: +d.get('infill'), copies: laid ? 1 : +d.get('copies'), scale: laid ? 100 : +d.get('scale'), walls: +d.get('walls'), brim: d.get('brim'), bed: d.get('bed'), turn: !!d.get('turn'), plate: laid?.plate || Math.min(...on), filaments };
  }
  // One of your own qualities brings its own infill, walls and supports along. They can still be changed.
  function bring() {
    const f = quality.form.elements, now = quality.value, left = quality.dataset.now === AS && now !== AS;
    const set = { ...(left && { infill: was.infill ?? 15, walls: was.walls ?? 2, support: 'none', brim: 'auto' }), ...(now === AS ? quality.dataset.now === AS ? {} : made.set : choices?.own?.qualities.find(x => x.name === now)?.set) };
    for (const [k, v] of Object.entries(set)) if (v !== undefined) f[k].value = String(v);
    quality.dataset.now = now; fromModel();
  }
  /** What comes along with the model, and what doesn't. */
  function fromModel() {
    if (!made || quality.value !== AS) return from.replaceChildren();
    const size = made.nozzle && +made.nozzle !== +nozzle.value;
    from.replaceChildren(h('p', null, h('b', null, 'From the model: '), `${made.facts.join(', ')}.`),
      made.more.length > 0 && h('details', null, h('summary', null, `${made.more.length} more ${made.more.length === 1 ? 'setting' : 'settings'}`), h('ul', { class: 'plain dim' }, made.more.map(([k, v]) => h('li', null, `${k}: ${v}`)))),
      size ? h('p', { class: 'dim' }, `It was made for a ${made.nozzle} mm nozzle, so the layer height is the slicer's for ${nozzle.value} mm.`) : '',
      h('p', { class: 'dim' }, `${made.printer ? `Made for a ${made.printer}. ` : ''}Temperatures come from your filament, and the speeds stay your printer's own when it is another kind.`));
  }
  quality.addEventListener('change', bring);
  if (many) told();
  if (many && !on.has(1)) shape?.load([...on][0]);
  if (shape) { // the picture follows what is chosen
    const form = dialog.querySelector('form');
    form.addEventListener('input', e => { const v = +e.target.value; if (e.target.name === 'scale' && v >= 10 && v <= 1000) shape.set({ scale: v / 100 }); if (e.target.name === 'copies' && v >= 1 && v <= 50) shape.set({ copies: Math.round(v) }); });
    dialog.className = 'slicing two';
  }
  where.addEventListener('change', () => { if (bedOfModel(printer().model)) shape?.set({ area: bedOfModel(printer().model) }); const n = sizeOf(printer()); if (![...nozzle.options].some(o => o.value === n)) nozzle.append(h('option', { value: n }, `${n} mm`)); nozzle.value = n; load(); });
  nozzle.addEventListener('change', load);
  where.dispatchEvent(new Event('change'));
}

/** Several plates of one model: how far each is, then all of them to the queue at once. */
function manyWait(ids, name) {
  const jobs = () => ids.map(id => app.data.slices.find(x => x.id === id)), list = h('ul', { class: 'tapes' }), note = h('p', { class: 'dim small', role: 'status' });
  const queue = h('button', { class: 'primary', disabled: true, onclick: act(async () => {
    const done = jobs().map(j => j?.state === 'done' && app.data.files.find(x => x.id === j.fileId)).filter(Boolean);
    for (const f of done) await api('POST', '/api/jobs', { fileId: f.id, plate: f.meta.plates[0].index, copies: 1, note: '' });
    dialog.close(); toast(`${done.length} ${done.length === 1 ? 'plate' : 'plates'} added to the queue`); app.go('queue');
  }) }, 'Add all to the queue');
  show(`Slicing ${ids.length} plates`, h('div', { class: 'stack' }, h('p', { class: 'clip' }, name), list, note), h('button', { onclick: () => dialog.close() }, 'Close'), queue);
  let was = '';
  const tick = () => {
    const now = jobs(), busy = now.filter(j => j?.state === 'busy'), key = JSON.stringify(now.map(j => [j?.state, j?.fixing, j?.error, app.data.files.some(f => f.id === j?.fileId)]));
    if (key === was) return;
    was = key;
    list.replaceChildren(...now.map((j, i) => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', null, `Plate ${j?.plate ?? i + 1}`), h('p', { class: j?.state === 'failed' ? 'due small' : 'dim small' }, !j ? 'Dismissed' : j.state === 'busy' ? (j === busy[0] ? sliceLine(j) : 'Waiting its turn') : j.state === 'done' ? 'Ready' : j.error)), j && j.state !== 'busy' && h('button', { onclick: () => waitDialog(j.id, j.name) }, j.state === 'done' ? 'Open' : 'Details'))));
    note.textContent = busy.length ? 'You can close this. Each file shows up under Files as soon as it is ready.' : ''; queue.disabled = busy.length > 0 || !now.some(j => j?.state === 'done');
  };
  tick(); const timer = setInterval(() => { if (list.isConnected) tick(); else clearInterval(timer); }, 400);
}
/** Waits for the result, shows it, and offers to print it. Closing it doesn't stop the slicing. */
export function waitDialog(id, name, go = false) {
  const box = h('div', { class: 'stack' }), job = () => app.data.slices.find(x => x.id === id), p = () => app.data.printers.find(x => x.id === job()?.printerId);
  show('Slicing', box, h('button', { onclick: () => dialog.close() }, 'Close'));
  const end = dialog.querySelector('.row.end'), title = dialog.querySelector('h2');
  const now = h('p', { role: 'status' });
  box.replaceChildren(h('p', null, h('progress', { 'aria-label': 'Slicing' })), now, h('p', { class: 'dim' }, `${job()?.name || name || 'Your model'} is being sliced. You can close this: the result shows up under Files.`));
  const look = setInterval(() => {
    if (!box.isConnected) return clearInterval(look); // closed
    const j = job();
    if (j?.state === 'busy') { const t = j.fixing ? `${j.fixing}…` : ''; if (t && now.textContent !== t) now.textContent = t; return; }
    const f = j && app.data.files.find(x => x.id === j.fileId);
    if (j?.state === 'done' && !f) return; // the list follows in a moment
    clearInterval(look);
    if (!f) { title.textContent = 'That did not work'; box.replaceChildren(h('p', { class: 'note', role: 'status' }, j?.error || 'The slicing was lost. Try again.'), ...(j ? fixView(j, id2 => waitDialog(id2, j.name, go)) : [])); return; }
    const pl = f.meta.plates[0], pr = p();
    if (go === 'queue' && !j.fixed && !j.left) return queueDialog(f); // straight on to the queue, as asked
    if (go && pr && !j.fixed && !j.left) return printNow(f, pl.index, pr); // straight on to the print sheet, as asked
    title.textContent = 'Ready to print';
    box.replaceChildren(fixView(j) || '', j.left ? h('p', { class: 'note' }, 'The slicer refused some of the model\'s finer settings. It was sliced with the slicer\'s own quality, and the infill, walls, supports and brim you chose.') : '', h('div', { class: 'now' }, thumb(f.id, pl.index, pl.thumb), h('div', null, h('h3', null, f.name), h('p', { class: 'dim num', role: 'status' }, [pl.seconds && `about ${time(pl.seconds)}`, pl.grams && grams(pl.grams)].filter(Boolean).join(', ')))),
      layerView(f, pl.index, { small: true }), h('div', { class: 'row between wrap' }, h('p', { class: 'dim small' }, 'Look through the layers before the first print of a model, and stay with the printer for the first layer.'), h('button', { onclick: () => layerDialog(f, pl.index) }, h('span', { class: 'row' }, icon('layers'), 'Larger'))));
    dialog.className = 'slicing';
    end.prepend(h('button', { onclick: () => queueDialog(f) }, 'Add to queue'));
    if (pr) end.append(h('button', { class: 'primary', onclick: () => printNow(f, pl.index, pr) }, `Print on ${pr.name}`));
  }, 400);
}
/** Print a sliced file in one go: the printers it was sliced for, and on choosing one, the print sheet. */
/** want: one plate, as when printing again from History. */
export function printSheet(f, want) {
  const fit = fitting(f), all = f.meta.plates, plates = all.some(x => x.index === want) ? all.filter(x => x.index === want) : all;
  if (!fit.length) return toast(`${f.name} was sliced for ${f.meta.printerModel || 'another printer'}. Slice the model again for one of yours.`);
  const ready = [...fit].sort((a, b) => isFree(b.status) - isFree(a.status) || b.status.online - a.status.online);
  if (ready.length === 1 && plates.length === 1 && isFree(ready[0].status)) return printNow(f, plates[0].index, ready[0]);
  let plate = plates[0].index;
  const pick = plates.length > 1 && h('select', { 'aria-label': 'Plate', onchange: e => { plate = +e.target.value; } }, plates.map(x => h('option', { value: x.index }, [`Plate ${x.index}`, x.seconds && time(x.seconds), x.grams && grams(x.grams)].filter(Boolean).join(', '))));
  show(`Print ${f.name}`, h('div', { class: 'stack picks' }, pick && h('label', { class: 'field' }, 'Plate', pick), h('p', { class: 'dim small' }, 'Choose a printer.'),
    ready.map(p => h('button', { class: 'line pp', disabled: !p.status.online, onclick: () => printNow(f, plate, p) }, h('span', { class: 'row between' },
      h('span', { class: 'stack' }, h('b', null, p.name), h('small', { class: 'dim' }, app.data.models[p.model].name)), stateOf(p))))),
  h('button', { onclick: () => dialog.close() }, 'Cancel'));
}
export async function printNow(f, plate, p) {
  try {
    const had = new Set(app.data.jobs.map(j => j.id));
    await api('POST', '/api/jobs', { fileId: f.id, printerId: p.id, plate, copies: 1, note: '' });
    for (let i = 0; i < 40; i++) { const j = app.data.jobs.find(x => !had.has(x.id) && x.file_id === f.id); if (j) return startDialog(j); await new Promise(r => setTimeout(r, 100)); }
    dialog.close(); app.go('queue');
  } catch (e) { toast(e.message); }
}

/** The guide for a failed slice, with buttons that do the steps in Print Bench. */
function howTo(j) {
  const s = app.data.shapes.find(x => x.id === j.shapeId), able = s && canSlice(s);
  sliceGuideDialog(j, {
    ...(able && { slice: () => sliceDialog(s, j.printerId), open: () => import('./programs.js').then(m => m.openShape(s)) }), ...(able && canArrange(s) && { arrange: () => import('./plate.js').then(m => { dialog.close(); m.plateEditor(s, { printerId: j.printerId }); }) }),
    models: () => import('./library.js').then(m => { Object.assign(m.files, { kind: 'models', folder: null, q: s?.name || '' }); dialog.close(); if (location.hash === '#files') app.render(true); else app.go('files'); }),
    ...(app.me.admin && { desktop: () => { dialog.close(); app.go('setup'); } }),
  });
}
/** What Claude did about a model that would not slice, and what you can still do. */
function fixView(j, then) {
  const again = what => act(async () => { const r = await api('POST', `/api/slices/${j.id}/again`, { what }); then(r.id); }), able = ['owner', 'operator'].includes(app.me.role);
  if (j.state === 'done') return j.fixed?.length > 0 && h('div', { class: 'note good stack' }, h('p', null, h('b', null, 'Claude got it to slice. '), j.why), h('p', null, 'Changed: ', j.fixed.join(', '), '. Look through the layers before you print.'));
  return [j.why && h('p', null, h('b', null, 'What is wrong: '), j.why), j.tried?.length > 0 && h('p', { class: 'dim small' }, `Claude tried: ${j.tried.join(', ')}.`), j.advice && h('p', null, j.advice),
    h('div', { class: 'row wrap' }, able && j.offer && h('button', { class: 'primary', onclick: again('offer') }, j.offer.text), h('button', { onclick: () => howTo(j) }, 'Show me how to fix it'), able && app.data.ai.ready && !j.why && h('button', { onclick: again('fix') }, 'Let Claude fix it'))].filter(Boolean);
}
/** What is being sliced, at the top of Files. */
const sliceLine = s => (s.state === 'busy' ? s.fixing ? `${s.fixing}…` : `Slicing on ${placed(s.where)}${s.recipe ? `, with ${s.recipe}` : ''}…` : s.state === 'done' ? `Sliced for ${app.data.printers.find(p => p.id === s.printerId)?.name || 'your printer'}${s.fixed?.length ? `. Claude changed ${s.fixed.join(', ')}` : ''}` : s.error);
export const sliceStrip = () => app.data.slices.length > 0 && h('section', { class: 'panel', 'aria-label': 'Slicing' }, h('ul', { class: 'tapes' }, app.data.slices.map(s => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, s.name, s.plate ? `, plate ${s.plate}` : ''), h('p', { class: s.state === 'failed' ? 'due small' : 'dim small' }, sliceLine(s))),
  s.state === 'failed' && h('button', { onclick: () => howTo(s) }, 'How to fix it'), s.state !== 'busy' && h('button', { onclick: () => waitDialog(s.id, s.name) }, s.state === 'done' ? 'Open' : 'Details'), s.state !== 'busy' && iconButton('close', `Dismiss ${s.name}`, () => api('DELETE', `/api/slices/${s.id}`).catch(e => toast(e.message)), { small: true })))));
