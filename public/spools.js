// Adding and editing spools, with a built-in list of real filaments to pick from.
import { h, api, open, ask, field, select } from './ui.js';
import { matchSlot, materialIn, byColor } from './match.js';
import { spoolArt } from './art.js';

const POPULAR = ['Bambu Lab', 'Polymaker', 'MarsWork', 'Snapmaker', 'eSun', 'Sunlu', 'Overture', 'Prusament', 'ELEGOO', 'Creality', 'ANYCUBIC', 'Hatchbox', 'Inland', 'JAYO'];
let loading;
/** Fetched the first time it is needed, then kept. */
export const loadCatalog = () => loading ??= fetch('/filaments.json').then(r => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => { loading = null; return null; });

const swatch = hexes => { const c = hexes.split(' ').map(x => '#' + x); return c.length > 1 ? `linear-gradient(90deg, ${c.join(', ')})` : c[0]; };
const degrees = t => t.replace('-', ' to ') + '°';
export const tempText = s => [s.nozzle && `nozzle ${degrees(s.nozzle)}`, s.bed && `bed ${degrees(s.bed)}`].filter(Boolean).join(', ');

/** Filled slots that no spool is assigned to. */
export const untracked = data => data.printers.flatMap(p => (p.status.slots || []).filter(s => s.type && !data.spools.some(x => x.printer_id === p.id && x.slot === s.id)).map(s => ({ p, s })));

function picker(catalog, start, onPick) {
  const group = (label, names) => h('optgroup', { label }, names.map(b => h('option', { value: b }, b)));
  const brand = h('select', { name: 'pickBrand' }, h('option', { value: '' }, "It's not listed"), group('Popular', POPULAR.filter(b => catalog[b])), group('More brands', Object.keys(catalog).filter(b => !POPULAR.includes(b))));
  const material = h('select', { name: 'pickMaterial' }), find = h('input', { type: 'search', name: 'pickSearch', placeholder: 'Search, for example matte blue', autocomplete: 'off' });
  const list = h('div', { class: 'colors', role: 'group', 'aria-label': 'Colors' });
  const details = h('div', { class: 'stack' }, field('Find a color', find, start.color && 'Closest to what the printer reports first.'), list);
  let chosen = null;
  const draw = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (catalog[brand.value]?.[material.value] || []).filter(r => words.every(w => r[0].toLowerCase().includes(w)));
    const shown = start.color ? byColor(rows, start.color) : rows;
    list.replaceChildren(...(rows.length ? shown.map(r => h('button', { type: 'button', class: 'color', 'aria-pressed': r === chosen ? 'true' : 'false', onclick: e => {
      list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      e.currentTarget.setAttribute('aria-pressed', 'true');
      chosen = r; onPick(brand.value, material.value, r);
    } }, h('span', { class: 'swatch', style: `background: ${swatch(r[1])}` }), r[0])) : [h('p', { class: 'dim' }, 'No color matches that.')]));
  };
  const setBrand = want => {
    const all = Object.keys(catalog[brand.value] || {});
    material.replaceChildren(...all.map(m => h('option', { value: m }, m)));
    material.value = materialIn(catalog[brand.value], want) || materialIn(catalog[brand.value], 'PLA') || all[0] || '';
    material.disabled = !all.length; details.hidden = !all.length;
    chosen = null; find.value = '';
    draw();
  };
  brand.addEventListener('change', () => { try { localStorage.brand = brand.value; } catch { /* private window */ } setBrand(material.value); });
  material.addEventListener('change', () => { chosen = null; draw(); });
  find.addEventListener('input', draw);
  find.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); }); // would submit the form
  brand.value = start.brand; if (brand.selectedIndex < 0) brand.value = '';
  setBrand(start.material);
  if (start.row) { chosen = start.row; draw(); onPick(start.brand, start.material, start.row); }
  return { el: h('div', { class: 'stack picker' }, h('div', { class: 'pair' }, field('Brand', brand), field('Material', material)), details), reveal: () => list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }) };
}

/** loaded is a filled slot { p, s } to start from, if the printer already knows what is in it. */
export async function spoolDialog(data, s, loaded, { done, brand = '' } = {}) {
  const catalog = s ? null : await loadCatalog();
  const places = [['', 'On the shelf']];
  for (const p of data.printers) for (const sl of p.status.slots || []) places.push([`${p.id}:${sl.id}`, `${p.name}, ${sl.label}`]);
  const where = s?.printer_id ? `${s.printer_id}:${s.slot}` : loaded ? `${loaded.p.id}:${loaded.s.id}` : '';
  if (where && !places.some(([v]) => v === where)) places.push([where, `${data.printers.find(p => p.id === s.printer_id)?.name} (offline)`]);

  const number = (name, value, min, props) => h('input', { name, type: 'number', min, max: '20000', step: 'any', value: value === '' ? '' : String(Math.round(value)), inputmode: 'decimal', ...props });
  const name = h('input', { name: 'name', required: true, maxlength: '60', value: s?.name || '', placeholder: 'Matte black PLA' });
  const material = h('input', { name: 'material', required: true, maxlength: '20', value: s?.material || loaded?.s.type || 'PLA' });
  const color = h('input', { name: 'color', type: 'color', value: (s?.color || loaded?.s.color || '#1f6feb').toLowerCase() });
  const total = number('total', s?.total ?? 1000, '1', { required: true }), left = number('remaining', s?.remaining ?? 1000, '0', { required: true });
  const empty = number('empty', s?.empty || '', '0'), scale = number('scale', '', '0', { placeholder: 'Optional' });
  const temps = h('p', { class: 'dim small' }), size = h('div', { class: 'sizes', role: 'group', 'aria-label': 'Spool size' }), sizeField = h('div', { class: 'field' }, 'Spool size', size);
  let extra = { brand: s?.brand || '', nozzle: s?.nozzle || '', bed: s?.bed || '' }, sizes = [];
  const showTemps = () => { const t = tempText(extra); temps.textContent = t && `Suggested temperatures: ${t}.`; temps.hidden = !t; };
  const part = loaded?.s.remain ?? null; // Bambu spools report roughly how full they are
  const fill = () => { left.value = Math.round(total.value * (part === null ? 1 : Math.min(100, part) / 100)); };
  const weigh = () => { if (scale.value && empty.value) left.value = Math.max(0, Math.min(+total.value, Math.round(scale.value - empty.value))); };
  const setSize = n => { for (const [i, b] of [...size.children].entries()) b.setAttribute('aria-pressed', i === n ? 'true' : 'false'); const [g, e] = sizes[n]; total.value = g; empty.value = e || ''; fill(); weigh(); };
  const pick = (brand, mat, r) => {
    name.value = `${brand} ${r[0]}`.slice(0, 60); material.value = mat; color.value = '#' + r[1].slice(0, 6).toLowerCase();
    extra = { brand, nozzle: r[3], bed: r[4] }; sizes = r[2];
    const most = Math.max(...sizes.map(([g]) => g));
    size.replaceChildren(...sizes.map(([g], i) => { const pic = spoolArt(color.value, 92); pic.style.width = `${Math.round(30 + 22 * Math.cbrt(g / most))}px`; return h('button', { type: 'button', onclick: () => setSize(i) }, h('span', null, pic), h('b', { class: 'num' }, g >= 1000 ? `${g / 1000} kg` : `${g} g`)); }));
    sizeField.hidden = sizes.length < 2;
    setSize(Math.max(0, sizes.findIndex(([g]) => g === 1000))); showTemps();
  };
  // Typing a different material means the brand's temperatures no longer apply.
  material.addEventListener('input', () => { extra.nozzle = extra.bed = ''; showTemps(); });
  for (const i of [scale, empty, total]) i.addEventListener('input', weigh);
  sizeField.hidden = true;
  if (loaded) { name.value = [loaded.s.name, loaded.s.type].filter((x, i, all) => x && !(i && all[0]?.startsWith(x))).join(' '); fill(); }

  let choice = null;
  if (catalog) {
    let last = ''; try { last = localStorage.brand || ''; } catch { /* private window */ }
    const start = loaded ? { ...matchSlot(catalog, loaded.s, data.models[loaded.p.model].bambu), color: loaded.s.color } : { brand: brand || last || 'Bambu Lab', material: 'PLA', row: null };
    choice = picker(catalog, start, pick);
  }
  showTemps();
  open(s ? `Edit ${s.name}` : 'Add a spool', [
    choice?.el,
    !s && !catalog && h('p', { class: 'note' }, 'The brand list could not be loaded, but you can fill this in yourself.'),
    field('Name', name),
    h('div', { class: 'pair' }, field('Material', material), field('Color', color)),
    temps, sizeField,
    h('div', { class: 'pair' }, field('Full spool (g)', total), field('Left now (g)', left)),
    h('div', { class: 'pair' }, field('Shelf or box', h('input', { name: 'place', maxlength: '40', value: s?.place || '', placeholder: 'Dry box 2', list: 'places', autocomplete: 'off' }), 'Where it is when no printer has it.'), field('Note', h('input', { name: 'note', maxlength: '200', value: s?.note || '', placeholder: 'Optional' }))),
    h('datalist', { id: 'places' }, [...new Set(data.spools.map(x => x.place).filter(Boolean))].sort().map(x => h('option', { value: x }))),
    field(`What it cost (${data.prefs.currency})`, h('input', { name: 'price', type: 'number', min: '0', max: '10000', step: 'any', inputmode: 'decimal', value: s?.price ? String(s.price) : '', placeholder: 'Optional' }), 'Used for the cost of prints from this spool. Without it, the price per kg under Settings counts.'),
    h('div', { class: 'pair' }, field('Empty spool (g)', empty, 'The spool by itself.'), field('Weight on a scale (g)', scale, 'Works out what is left.')),
    h('div', { class: 'pair' }, field('Where it is', select('where', places, where), 'Prints started here take their weight off the spool in that slot.'),
      !s && field('How many', h('input', { name: 'count', type: 'number', min: '1', max: '20', value: '1', required: true }), 'For a box of the same. The rest go on the shelf.')),
  ], s ? 'Save' : 'Add spool', async d => {
    if (scale.value && !empty.value) throw new Error('Enter the weight of the empty spool too, or clear the scale weight.');
    const [printerId, slot] = d.get('where') ? d.get('where').split(':').map(Number) : [];
    const made = { name: d.get('name'), material: d.get('material'), color: d.get('color'), total: +d.get('total'), remaining: +d.get('remaining'), empty: +d.get('empty'), price: +d.get('price') || 0, place: d.get('place'), note: d.get('note'), ...extra, printerId, slot, ...(!s && { count: +d.get('count') }) };
    await api('POST', `/api/spools${s ? '/' + s.id : ''}`, made); await done?.(made); // done: for a barcode that was just scanned
  }, s && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete ${s.name}?`, 'It is removed from your filament list.', 'Delete spool', () => api('DELETE', `/api/spools/${s.id}`)) }, 'Delete'));
  choice?.reveal();
}
