// The filament page: what there is in total, by brand and material, and every spool with where it is.
import { h, api, act, open, ask, show, dialog, toast, field, select } from './ui.js';
import { app, icon, iconButton, grams, choices } from './common.js';
import { spoolDialog, untracked, tempText, loadCatalog } from './spools.js';
import { labelDialog } from './library.js';
import { matchSlot } from './match.js';
import { spoolArt } from './art.js';
import { money } from './cost.js';
import { buyAgain, orderOnAmazon } from './buy.js';
import { spoolmanPanel } from './spoolman.js';
import { placesDialog } from './spoollist.js';
import { runoutPanel } from './runout.js';
import { tunePanel } from './tune.js';
import { dryingPanel, dampText } from './better.js';
import { leftoverPanel, leftoverDialog } from './leftover.js';
import { stickerFor } from './scan.js';

const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
const view = { q: '', brand: '', kind: '', where: '', low: false, group: '', sort: read('spoolsort', 'new'), as: read('spoolview', 'groups') };
const keyOf = s => JSON.stringify([s.brand, s.name, s.color]), kindOf = s => s.material || 'Other', n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
const printerOf = s => app.data.printers.find(p => p.id === s.printer_id), slotOf = s => printerOf(s)?.status.slots?.find(x => x.id === s.slot);
const placeOf = s => { const p = printerOf(s); return p ? p.name : s.place || 'On the shelf'; };
const worth = s => s.remaining * (s.price > 0 ? s.price / s.total : app.data.prefs.price / 1000);
/** The name without the brand in front, because the brand is already above it. */
const inner = s => (s.brand && s.name.toLowerCase().startsWith(s.brand.toLowerCase()) ? s.name.slice(s.brand.length).trim() : s.name) || s.name;
const usedOf = s => app.data.uses.find(u => u.name === s.name && u.material === s.material && u.color === s.color);
const lowAt = () => app.data.prefs.lowSpool;
const groupsOf = list => [...Map.groupBy(list, keyOf).values()];
const left = list => list.reduce((a, s) => a + s.remaining, 0);

export const filamentKey = () => [app.data.drying, app.data.tunes, app.data.files.length, app.data.forecast, app.data.codes.length, app.data.spoolman, app.data.follow, app.data.swaps, app.data.spools, app.data.uses, app.data.prefs.lowSpool, app.data.prefs.price, app.data.history[0]?.ended, app.data.printers.map(p => [p.id, p.name, p.status.slots?.map(s => [s.id, s.label, s.type, s.color, s.name, s.uuid])])];

/** Starts tracking everything the printers say is loaded, with the weight they report. */
async function trackAll(list) {
  const catalog = await loadCatalog(); let done = 0;
  for (const { p, s } of list) {
    const m = catalog ? matchSlot(catalog, s, app.data.models[p.model].bambu) : {}, r = m.row, size = r?.[2]?.find(([g]) => g === 1000) || r?.[2]?.[0] || [1000, 0], brand = r ? m.brand : '';
    const name = (r ? `${m.brand} ${r[0]}` : [s.name, s.type].filter((x, i, a) => x && !(i && a[0]?.startsWith(x))).join(' ')).slice(0, 60);
    await api('POST', '/api/spools', { name, brand, material: (r ? m.material : s.type).slice(0, 20), color: /^#[0-9a-f]{6}/i.test(s.color) ? s.color.slice(0, 7) : '#888888', total: size[0], remaining: s.remain === null || s.remain === undefined ? size[0] : Math.round(size[0] * Math.min(100, Math.max(0, s.remain)) / 100), empty: size[1] || 0, nozzle: r?.[3] || '', bed: r?.[4] || '', printerId: p.id, slot: s.id, count: 1 });
    done++;
  }
  toast(`${n(done, 'spool')} added. Check the names and weights when you have a moment.`);
}
/** What the printers changed on your spool list lately, and the switch for it. */
function followPanel() {
  const { data } = app, f = data.follow, swaps = data.swaps || [];
  if (!f || !data.printers.length) return null;
  const when = t => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return h('section', { class: 'panel follow', 'aria-label': 'Follows the printers' }, h('details', { open: swaps.length > 0 && Date.now() - swaps[0].at < 3600e3 },
    h('summary', null, h('b', null, f.on ? 'Follows what is loaded' : 'Not following what is loaded'), swaps.length > 0 && h('span', { class: 'count' }, String(swaps.length))),
    h('p', { class: 'dim small' }, 'Your printers say what is in each slot. A Bambu Lab spool with its tag is known for sure, in any slot of any printer. Other spools are matched by material and color: when one is loaded, a spool from the shelf that fits is put there, and one taken out goes back on the shelf.'),
    h('label', { class: 'line' }, h('span', null, 'Move spools when the printers report a change'), h('input', { type: 'checkbox', role: 'switch', checked: f.on, onchange: act(() => api('POST', '/api/follow', { on: !f.on })) })),
    swaps.length ? h('ul', { class: 'swaps' }, swaps.slice(0, 10).map(x => h('li', { class: 'row between' }, h('span', { class: 'grow' }, x.text), h('span', { class: 'dim small num' }, when(x.at)),
      x.spool && data.spools.some(s => s.id === x.spool) && h('button', { class: 'small', onclick: () => moveDialog(data.spools.find(s => s.id === x.spool)) }, 'Not right?'))))
      : h('p', { class: 'dim small' }, 'Nothing moved yet.')));
}
function loadedPanel() {
  const { data } = app, list = untracked(data);
  return list.length > 0 && h('section', { class: 'panel loaded', 'aria-label': 'Loaded but not tracked' }, h('details', { open: !data.spools.length }, h('summary', null, h('b', null, 'Loaded but not tracked'), h('span', { class: 'count' }, String(list.length))),
    h('div', { class: 'row between wrap' }, h('p', { class: 'dim small' }, 'These are in your printers. Track them, and each print takes its weight off.'), h('button', { class: 'primary', onclick: () => ask(`Track ${n(list.length, 'spool')}?`, 'They are added with the color, material and amount left that the printer reports. Where it reports no amount, a full spool is assumed.', 'Track all', () => trackAll(list)) }, 'Track all')),
    h('ul', null, list.map(({ p, s }) => h('li', { class: 'row between' }, h('span', { class: 'reel', color: s.color }), h('div', { class: 'grow clip' }, `${p.name}, ${s.label}: `, h('span', { class: 'dim' }, data.models[p.model].bambu ? s.name || s.type : `${s.name} ${s.type}`.trim())),
      h('button', { 'aria-label': `Track ${p.name}, ${s.label}`, onclick: () => spoolDialog(data, null, { p, s }) }, 'Track it'))))));
}

const tile = (label, value, pic, press, pressed) => h(press ? 'button' : 'div', { class: 'stat', ...(press && { onclick: press, 'aria-pressed': pressed ? 'true' : 'false' }) }, h('span', null, h('small', null, label), h('b', { class: 'num' }, value)), icon(pic));
function tiles(redraw) {
  const { spools, prefs, history } = app.data, month = Date.now() - 30 * 864e5, low = groupsOf(spools).filter(g => left(g) <= lowAt()).length, value = spools.reduce((a, s) => a + worth(s), 0);
  const used = history.filter(j => j.ended > month).reduce((a, j) => { try { const m = JSON.parse(j.materials || '[]'); return a + (m.length ? m.reduce((b, x) => b + x[1], 0) : 0); } catch { return a; } }, 0);
  // What the filament used cost: each use at its spool's price, the rest at the price per kilogram in Setup.
  const uses = app.data.uses, known = uses.filter(u => u.cost !== null), spent = known.reduce((a, u) => a + u.cost, 0) + Math.max(0, used - known.reduce((a, u) => a + u.grams, 0)) * (prefs.price || 0) / 1000;
  return h('div', { class: 'stats4' }, tile('On hand', grams(left(spools)), 'filament'), tile('Used, last 30 days', spent > 0 ? `${grams(used)} · ${money(prefs, spent)}` : grams(used), 'stats'), tile('Value', value > 0 ? money(prefs, value) : '–', 'coin'), tile('Running low', String(low), 'alert', () => { view.low = !view.low; redraw(); }, view.low));
}

function moveDialog(s) {
  const spots = app.data.printers.flatMap(p => (p.status.slots || []).map(x => [`${p.id}:${x.id}`, `${p.name}, ${x.label}${x.type ? ` (${x.type})` : ''}`])), now = s.printer_id ? `${s.printer_id}:${s.slot}` : '';
  open(`Where is ${s.name}?`, [field('It is in', select('where', [['', 'No printer'], ...spots], now)), field('Shelf or box', h('input', { name: 'place', maxlength: '40', value: s.place, placeholder: 'Dry box 2', autocomplete: 'off' })), h('p', { class: 'dim small' }, 'This only tells Print Bench where the spool is. Loading it is up to you.')], 'Save',
    d => { const [printerId, slot] = d.get('where') ? d.get('where').split(':').map(Number) : []; return api('POST', `/api/spools/${s.id}/place`, { printerId, slot, place: d.get('place') }); });
}
function moreDialog(s, all) {
  const item = (pic, label, fn) => h('button', { class: 'line', onclick: fn }, h('span', { class: 'row' }, icon(pic), label)), more = n(1, '') && all.length > 1;
  show(s.name, h('div', { class: 'stack' }, more && item('filament', `See the ${all.length} spools`, () => { dialog.close(); view.group = keyOf(s); app.render(true); }),
    !more && item('edit', 'Edit', () => spoolDialog(app.data, s)), !more && item('printers', 'Say where it is', () => moveDialog(s)), item('label', all.length > 1 ? 'Print labels' : 'Print a label', () => labelDialog(all)),
    item('shop', 'Buy it again', async () => { dialog.close(); await buyAgain('spool', s)({ currentTarget: {} }); }),
    item('shop', 'Order on Amazon', () => { dialog.close(); orderOnAmazon(s)(); }),
    !more && item('files', 'What can I print with the rest?', () => leftoverDialog(s)),
    !more && item('filament', 'Weigh it', () => weighDialog(s)),
    !more && item('scan', 'Put an NFC sticker on it', () => stickerFor(s)),
    !more && s.sealed && !s.printer_id && item('projects', 'I opened it', act(async () => { await api('POST', `/api/spools/${s.id}/opened`, {}); dialog.close(); toast('From now on it counts as out in the air.'); })),
    !more && item('check', 'It was dried today', act(async () => { await api('POST', `/api/spools/${s.id}/dried`, {}); dialog.close(); toast('Noted.'); })),
    !more && item('trash', 'Delete', () => ask(`Delete ${s.name}?`, 'It is removed from your filament list.', 'Delete spool', () => api('DELETE', `/api/spools/${s.id}`)))), h('button', { onclick: () => dialog.close() }, 'Close'));
}
/** On a scale: what it shows, less the empty spool, is what is left. */
function weighDialog(s) {
  const scale = h('input', { name: 'scale', type: 'number', min: '1', max: '25000', step: '1', required: true, inputmode: 'decimal', autofocus: true });
  const empty = h('input', { name: 'empty', type: 'number', min: '0', max: '20000', step: '1', required: true, inputmode: 'decimal', value: s.empty || '' });
  const out = h('p', { class: 'dim small num' }), say = () => { out.textContent = scale.value && empty.value !== '' ? `That leaves ${grams(Math.max(0, scale.value - empty.value))} of filament. It now says ${grams(Math.max(0, s.remaining - (s.using || 0)))}.` : `It now says ${grams(Math.max(0, s.remaining - (s.using || 0)))} is left.`; };
  for (const i of [scale, empty]) i.addEventListener('input', say);
  say();
  open(`Weigh ${s.name}`, [field('Weight on the scale (g)', scale, 'The spool with its filament. It can stay in the printer, even while it prints.'),
    field('Empty spool (g)', empty, s.empty ? 'Kept from last time.' : 'Weigh an empty spool of the same kind once, or look it up from the maker. Kept for next time.'), out],
  'Save', d => api('POST', `/api/spools/${s.id}/weigh`, { scale: +d.get('scale'), empty: +d.get('empty') }));
}
/** One more of the same, full and on the shelf. */
const another = s => open(`Add another ${s.name}`, [field('How many', h('input', { name: 'count', type: 'number', min: '1', max: '20', value: '1', required: true, inputmode: 'numeric' })), field('Shelf or box', h('input', { name: 'place', maxlength: '40', value: s.printer_id ? '' : s.place, placeholder: 'Optional' })), h('p', { class: 'dim small' }, `Full spools of ${grams(s.total)}.`)], 'Add',
  d => api('POST', '/api/spools', { ...s, remaining: s.total, printerId: null, slot: null, note: '', place: d.get('place'), count: +d.get('count') }));

function groupCard(list) {
  const s = list[0], sum = left(list), full = list.reduce((a, x) => a + x.total, 0), u = usedOf(s), days = u && Math.min(30, Math.max(3, (Date.now() - u.since) / 864e5)), lasts = u?.grams > 0 && Math.round(sum / (u.grams / days)), inP = new Set(list.filter(x => x.printer_id).map(x => x.printer_id)).size, spots = new Set(list.filter(x => !x.printer_id).map(x => x.place || '')).size;
  const priced = list.filter(x => x.price > 0 && x.total > 0), kg = priced.length && priced.reduce((a, x) => a + x.price / x.total * 1000, 0) / priced.length;
  const line = [kg > 0 && `${money(app.data.prefs, kg)}/kg`, u?.grams > 0 && `${grams(u.grams)} in 30 days${u.cost > 0 ? ` (${money(app.data.prefs, u.cost)})` : ''}`, lasts > 0 && `lasts about ${n(lasts, 'day')}`, inP > 0 && `in ${n(inP, 'printer')}`, spots > 0 && (spots > 1 ? `in ${spots} places` : list.find(x => !x.printer_id)?.place || 'on the shelf')].filter(Boolean).join(' · ');
  return h('article', { class: 'card spool', 'aria-label': s.name }, h('section', { class: 'stack' },
    h('div', { class: 'row between' }, h('span', { class: 'dot big3', color: s.color }), h('h3', { class: 'grow clip' }, h('button', { class: 'title', onclick: () => { if (list.length > 1) { view.group = keyOf(s); app.render(true); } else spoolDialog(app.data, s); } }, s.brand || s.name)), h('span', { class: 'pill' }, n(list.length, 'spool')),
      iconButton('plus', `Add another ${s.name}`, () => another(s), { small: true, cls: 'bare' }), iconButton('more', `More for ${s.name}`, () => moreDialog(s, list), { small: true, cls: 'bare' })),
    h('p', { class: 'dim small clip', title: s.name }, [...new Set([s.brand ? inner(s) : '', s.brand && inner(s).toUpperCase().includes(s.material) ? '' : s.material])].filter(Boolean).join(' · ')),
    h('div', { class: 'left', color: s.color, role: 'img', 'aria-label': `${Math.round(sum / full * 100)}% left` }, h('i', { style: `width:${Math.min(100, sum / full * 100)}%` })),
    h('p', { class: 'row between small num' }, h('span', null, `${grams(sum)} left`), sum <= lowAt() ? h('span', { class: 'pill warn' }, 'Running low') : h('span', { class: 'dim' }, `of ${grams(full)}`)),
    h('p', { class: 'dim small' }, line)));
}
function spoolCard(s) {
  const p = printerOf(s), sl = slotOf(s), now = Math.max(0, s.remaining - (s.using || 0)), part = now / s.total * 100;
  return h('article', { class: 'card spool one', 'aria-label': s.name }, h('div', { class: 'spoolpic' }, spoolArt(s.color, part), h('span', { class: 'pill' }, `#${s.id}`), iconButton('setup', `More for ${s.name}`, () => moreDialog(s, [s]), { small: true, cls: 'bare' })),
    h('section', { class: 'stack' }, h('div', null, h('h3', { class: 'clip' }, h('button', { class: 'title', title: s.name, onclick: () => spoolDialog(app.data, s) }, inner(s))), h('p', { class: 'dim small clip' }, [s.brand, s.material, tempText(s)].filter(Boolean).join(' · '))),
      h('div', { class: 'left', color: s.color, role: 'img', 'aria-label': `${Math.round(part)}% left` }, h('i', { style: `width:${Math.min(100, part)}%` })),
      s.using > 0 && h('p', { class: 'small using num' }, icon('printers'), ` Printing now: ${grams(s.using)} used so far`),
      h('p', { class: 'row between small num' }, h('span', null, `${grams(now)} of ${grams(s.total)}`), now <= lowAt() ? h('span', { class: 'pill warn' }, 'Running low') : h('span', { class: 'dim' }, `${Math.round(part)}%`)),
      h('div', { class: p ? 'spot in' : 'spot' }, h('p', { class: 'clip' }, icon(p ? 'printers' : 'projects'), h('b', null, p ? p.name : s.place || 'On the shelf'), sl && h('span', { class: 'dim' }, ` ${sl.label}`)),
        h('div', { class: 'row' }, p ? [h('button', { 'aria-label': `Go to ${p.name}`, onclick: () => app.go(`printer/${p.id}`) }, 'Go to printer'), h('button', { class: 'danger', 'aria-label': `${s.name} is out of ${p.name}`, onclick: act(() => api('POST', `/api/spools/${s.id}/place`, {})) }, 'Taken out')] : h('button', { 'aria-label': `Say where ${s.name} is`, onclick: () => moveDialog(s) }, 'Put in a printer'))),
      dampText(s) && h('div', null, dampText(s)),
      (s.dried || s.note) && h('p', { class: 'dim small clip', title: s.note }, [s.dried && `Dried ${new Date(s.dried).toLocaleDateString([], { day: 'numeric', month: 'short' })}`, s.note].filter(Boolean).join(' · '))));
}

/** Every spool as a row of a table: easy to scan when there are many. */
function spoolTable(list) {
  const th = (t, cls) => h('th', { scope: 'col', class: cls || null }, t);
  return h('table', { class: 'spooltable' }, h('thead', null, h('tr', null, th('#', 'num'), th('Color'), th('Material'), th('Name'), th('Brand'), th('Where'), th('Left'), th('', 'acts'))),
    h('tbody', null, list.map(s => {
      const p = printerOf(s), sl = slotOf(s), now = Math.max(0, s.remaining - (s.using || 0)), part = Math.min(100, now / s.total * 100), low = now <= lowAt();
      return h('tr', null, h('td', { class: 'num dim' }, String(s.id)), h('td', null, h('span', { class: 'dot', color: s.color, title: s.color })),
        h('td', null, h('b', null, s.material || '–')), h('td', { class: 'clip' }, h('button', { class: 'title', title: s.name, onclick: () => spoolDialog(app.data, s) }, inner(s))), h('td', { class: 'dim' }, s.brand || '–'),
        h('td', null, p ? h('button', { class: 'where in', onclick: () => app.go(`printer/${p.id}`) }, `${p.name}${sl ? ` ${sl.label}` : ''}`) : h('span', { class: 'where' }, s.place || 'On the shelf')),
        h('td', { class: 'leftcell' }, h('span', { class: `fillbar${low ? ' low' : ''}`, role: 'img', 'aria-label': `${Math.round(part)}% left` }, h('i', { style: `width:${part}%` })), h('span', { class: 'num small' }, grams(now)), s.using > 0 && h('span', { class: 'using small', title: 'Used so far in the print running now' }, `−${grams(s.using)}`)),
        h('td', { class: 'acts' }, iconButton('edit', `Edit ${s.name}`, () => spoolDialog(app.data, s), { small: true, cls: 'bare' }), !p && iconButton('printers', `Put ${s.name} in a printer`, () => moveDialog(s), { small: true, cls: 'bare' }), iconButton('more', `More for ${s.name}`, () => moreDialog(s, [s]), { small: true, cls: 'bare' })));
    })));
}

const receive = () => {
  const coming = app.data.wants.filter(w => w.state === 1 && w.kind === 'spool').length;
  if (coming) { app.go('shop'); toast('Press "It\'s here" next to what came.'); } else spoolDialog(app.data);
};
export function filamentPage() {
  const { spools } = app.data;
  if (!spools.length) return [spoolmanPanel(), loadedPanel(), followPanel(), h('div', { class: 'empty' }, icon('filament'), h('h2', null, 'Keep track of what is left'), h('p', { class: 'dim' }, 'Pick a spool from the brand list and say which slot it is in. Each print started here takes its weight off the total.'), h('button', { class: 'primary', onclick: () => spoolDialog(app.data) }, 'Add spool'), h('button', { onclick: scanDialog }, 'Scan a box'))].filter(Boolean);
  const top = h('div'), brands = h('div', { class: 'mats', role: 'group', 'aria-label': 'Brand' }), kinds = h('div', { class: 'mats', role: 'group', 'aria-label': 'Material' }), grid = h('div'), head = h('div', { class: 'row between wrap grouphead' });
  if (view.group && !spools.some(s => keyOf(s) === view.group)) view.group = '';
  const pick = (box, k, list) => box.replaceChildren(...[...Map.groupBy(spools, list)].sort((a, b) => b[1].length - a[1].length).map(([name, all]) => h('button', { 'aria-pressed': view[k] === name ? 'true' : 'false', onclick: () => { view[k] = view[k] === name ? '' : name; view.group = ''; draw(); } }, h('b', null, name), h('small', { class: 'dim num' }, `${n(all.length, 'spool')}, ${grams(left(all))}`))));
  const draw = () => {
    const words = view.q.toLowerCase().split(/\s+/).filter(Boolean), lows = new Set(groupsOf(spools).filter(g => left(g) <= lowAt()).map(g => keyOf(g[0])));
    const shown = spools.filter(s => (!view.group || keyOf(s) === view.group) && (!view.brand || (s.brand || 'No brand') === view.brand) && (!view.kind || kindOf(s) === view.kind) && (!view.where || placeOf(s) === view.where) && (!view.low || lows.has(keyOf(s))) && words.every(w => `${s.name} ${s.material} ${s.brand} ${placeOf(s)} ${s.note} #${s.id}`.toLowerCase().includes(w)));
    const order = { new: (a, b) => b.id - a.id, name: (a, b) => a.name.localeCompare(b.name), low: (a, b) => a.remaining - b.remaining }[view.sort] || ((a, b) => b.id - a.id), groups = groupsOf(shown.sort(order)), asGroups = view.as === 'groups' && !view.group;
    if (view.sort === 'low') groups.sort((a, b) => left(a) - left(b));
    top.replaceChildren(tiles(draw)); pick(brands, 'brand', s => s.brand || 'No brand'); pick(kinds, 'kind', kindOf);
    const off = view.group || view.brand || view.kind || view.where || view.low || view.q;
    head.replaceChildren(h('span', { class: 'dim small' }, asGroups ? n(groups.length, 'group') : `${shown.length} of ${n(spools.length, 'spool')}`), off ? h('button', { class: 'link small', onclick: () => { Object.assign(view, { q: '', brand: '', kind: '', where: '', low: false, group: '' }); app.render(true); } }, 'Show everything') : '');
    const asTable = view.as === 'table';
    grid.className = asTable ? 'tablewrap spooltablewrap' : asGroups ? 'grid spoolgrid' : 'grid spoolgrid pics';
    grid.replaceChildren(...(!shown.length ? [h('p', { class: 'dim' }, 'No spool matches that.')] : asTable ? [spoolTable(shown)] : asGroups ? groups.map(groupCard) : shown.map(spoolCard)));
  };
  const places = [...new Set(spools.map(placeOf))].sort();
  if (view.where && !places.includes(view.where)) view.where = '';
  draw();
  return [spoolmanPanel(), loadedPanel(), runoutPanel(), dryingPanel(), tunePanel(), leftoverPanel(), followPanel(), h('div', { class: 'find full' }, icon('search'), h('input', { type: 'search', 'aria-label': 'Search spools', placeholder: 'Search materials, colors or places', value: view.q, autocomplete: 'off', oninput: e => { view.q = e.target.value; draw(); } })),
    h('div', { class: 'row toolbar filters' }, select('sort', [['new', 'Newest'], ['name', 'Name'], ['low', 'Least left']], view.sort, { 'aria-label': 'Order', class: 'bytag', onchange: e => { view.sort = e.target.value; keep('spoolsort', view.sort); draw(); } }), select('where', [['', 'All places'], ...places.map(p => [p, p])], view.where, { 'aria-label': 'Place', class: 'bytag', onchange: e => { view.where = e.target.value; draw(); } }), h('span', { class: 'grow' }),
      choices('View', [['groups', [icon('layers'), h('span', { class: 'sr' }, 'Grouped')]], ['spools', [icon('all'), h('span', { class: 'sr' }, 'Every spool')]], ['table', [icon('list'), h('span', { class: 'sr' }, 'Table')]]], view.as, v => { view.as = v; view.group = ''; keep('spoolview', v); app.render(true); }, 'choices dark'), iconButton('projects', 'Shelves, boxes and the whole list', () => placesDialog(p => { Object.assign(view, { q: '', brand: '', kind: '', where: p, low: false, group: '' }); app.render(true); })), h('button', { onclick: receive }, 'Filament received')),
    top, brands, kinds, head, grid].filter(Boolean);
}
