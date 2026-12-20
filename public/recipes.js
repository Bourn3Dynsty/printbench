// Your own slicer profiles, and recipes: a set of slicing choices under one name, used on a model with one press.
import { h, api, act, open, show, ask, dialog, field, select, toast } from './ui.js';
import { app, icon, iconButton } from './common.js';

const placesOf = r => (r.then === 'any' ? 'then in the queue for any printer that fits' : r.then === 'files' ? 'then under Files' : `then in the queue of ${app.data.printers.find(p => p.id === r.printerId)?.name || 'a printer that is gone'}`);
const plain = n => String(n).split(' @')[0];
export const recipeLine = r => [...(r.set.quality === 'model' ? ['as each model was made'] : [plain(/^own:/.test(r.set.quality) ? 'your own quality' : r.set.quality), `${r.set.infill}% infill`, `${r.set.walls} walls`, r.set.support !== 'none' && 'supports']), r.prints > 1 && `${r.prints} prints`, placesOf(r)].filter(Boolean).join(', ');

/** Keeps what is chosen in the slicing window. choices: what the slicing would be started with. */
export function saveRecipe(choices, back) {
  const p = app.data.printers.find(x => x.id === choices.printerId);
  open('Save as a recipe', [h('p', { class: 'dim' }, `The quality, filaments and everything else you chose for ${p.name}, for using on other models with one press.`),
    field('Name', h('input', { name: 'name', required: true, maxlength: '60', placeholder: 'Strong PETG brackets', autocomplete: 'off', list: 'recipenames' }), 'Saving under a name that exists replaces that recipe.'),
    h('datalist', { id: 'recipenames' }, app.data.recipes.map(r => h('option', { value: r.name }))),
    field('When it is sliced', select('then', [['queue', `Add to the queue of ${p.name}`], ['any', 'Add to the queue for any printer that fits'], ['files', 'Only keep it under Files']], 'queue'), 'Nothing starts printing by itself.'),
    field('Prints', h('input', { name: 'prints', type: 'number', min: '1', max: '50', value: '1', required: true, inputmode: 'numeric' }), 'How many times it goes into the queue.')],
  'Save recipe', async d => { await api('POST', '/api/recipes', { name: d.get('name'), then: d.get('then'), prints: +d.get('prints'), printerId: p.id, set: choices }); toast('Recipe saved'); if (back) setTimeout(back, 0); });
}

/** Picks a recipe for a model and starts it. */
export function recipeDialog(s) {
  const list = app.data.recipes;
  show(`Slice ${s.name} with a recipe`, list.length ? h('div', { class: 'stack picks' }, list.map(r => h('button', { class: 'line', onclick: act(async () => { await api('POST', `/api/shapes/${s.id}/recipe`, { recipe: r.id }); dialog.close(); toast(`Slicing ${s.name} with ${r.name}.`); }) },
    h('span', { class: 'row' }, r.set.filaments.map(f => h('span', { class: 'dot', color: f.color })), h('span', { class: 'stack' }, h('b', null, r.name), h('small', { class: 'dim' }, recipeLine(r))))))) : h('p', { class: 'dim' }, 'No recipe yet. Slice a model, choose everything the way you like it, and press Save as recipe at the bottom.'),
  h('button', { onclick: () => dialog.close() }, 'Close'));
}

const row = (title, sub, name, gone) => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, title), h('p', { class: 'dim small' }, sub)), gone && iconButton('trash', `Delete ${name}`, gone, { small: true }));
/** The card under Settings. */
export async function profilesCard(reload) {
  const { profiles } = await api('GET', '/api/profiles'), picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.json,.orca_filament,.bbscfg,.bbsflmt,.zip', onchange: act(async () => {
    const added = [], updated = []; let printers = 0;
    for (const f of [...picker.files]) { try { const r = await api('POST', `/api/profiles?name=${encodeURIComponent(f.name)}`, f); added.push(...r.added); updated.push(...r.updated); printers += r.printers; } catch (e) { throw new Error(`${f.name}: ${e.message}`); } }
    picker.value = ''; await reload();
    toast([added.length && `${added.length} added`, updated.length && `${updated.length} replaced`, printers && `${printers} printer ${printers === 1 ? 'profile' : 'profiles'} left out`].filter(Boolean).join(', ') || 'Nothing to add');
  }) });
  const part = (kind, title) => { const list = profiles.filter(p => p.kind === kind); return list.length > 0 && h('details', { open: list.length <= 6 }, h('summary', null, h('b', null, title), ' ', h('span', { class: 'count' }, String(list.length))), h('ul', { class: 'queue' }, list.map(p => row(p.name, [p.type, ...p.facts.map(([t, v]) => `${t} ${v}`), p.base && `builds on ${plain(p.base)}`].filter(Boolean).join(', '), p.name, () => ask(`Delete ${p.name}?`, 'Recipes that use it stop working until you choose another. Your slicer keeps its own copy.', 'Delete profile', async () => { await api('DELETE', `/api/profiles/${p.id}`); await reload(); }))))); };
  const recipes = app.data.recipes;
  return h('section', { class: 'panel', 'aria-label': 'Slicer profiles and recipes' }, h('h2', null, 'Slicer profiles and recipes'),
    h('p', { class: 'dim' }, 'Bring in the quality and filament profiles you made in OrcaSlicer or Bambu Studio, and choose them when you slice here. In the slicer: File, Export, Export preset bundle.'),
    h('p', { class: 'dim small' }, 'G-code lines inside a profile are left out for safety. Printer profiles are not needed.'),
    part('process', 'Qualities'), part('filament', 'Filaments'), picker, h('div', null, h('button', { class: profiles.length ? '' : 'primary', onclick: () => picker.click() }, h('span', { class: 'row' }, icon('upload'), 'Bring in profiles'))),
    h('h3', null, 'Recipes'), recipes.length ? h('ul', { class: 'queue' }, recipes.map(r => row(r.name, recipeLine(r), r.name, () => ask(`Delete ${r.name}?`, 'Files you made with it stay.', 'Delete recipe', async () => { await api('DELETE', `/api/recipes/${r.id}`); setTimeout(reload, 400); })))) : h('p', { class: 'dim small' }, 'A recipe keeps a whole set of choices. Make one with Save as recipe in the slicing window, then use it on a model under Files, with the button that shows layers.'));
}
