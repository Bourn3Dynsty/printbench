// Spare parts, your own commands, printer photos, the activity log and your own menu.
import { h, api, act, open, ask, show, dialog, toast, field, select } from './ui.js';
import { app, icon, iconButton, send, table, saveTable } from './common.js';
import { buyAgain } from './buy.js';

// ---- spare parts
function stockDialog(s) {
  const n = (name, v) => h('input', { name, type: 'number', min: '0', max: '99999', inputmode: 'numeric', required: true, value: String(v) });
  open(s ? `Edit ${s.name}` : 'Add a spare part', [field('Part', h('input', { name: 'name', required: true, maxlength: '60', value: s?.name || '', placeholder: 'Hotend, 0.4 mm' })),
    h('div', { class: 'pair' }, field('How many you have', n('count', s?.count ?? 1)), field('Tell me at', n('low', s?.low ?? 1), 'You get a maintenance alert when this few are left.')),
    h('div', { class: 'pair' }, field('Where it is', h('input', { name: 'place', maxlength: '60', value: s?.place || '', placeholder: 'Drawer 3' })), field('Shop link', h('input', { name: 'link', type: 'url', maxlength: '500', value: s?.link || '', placeholder: 'https://' }))),
    field('Note', h('input', { name: 'note', maxlength: '200', value: s?.note || '', placeholder: 'Fits the H2C' }))],
  s ? 'Save' : 'Add part', d => api('POST', `/api/stock${s ? `/${s.id}` : ''}`, { name: d.get('name'), count: +d.get('count'), low: +d.get('low'), place: d.get('place'), link: d.get('link'), note: d.get('note') }),
  s && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete ${s.name}?`, 'It is removed from the list of spare parts.', 'Delete part', () => api('DELETE', `/api/stock/${s.id}`)) }, 'Delete'));
}
export function stockPanel() {
  const { stock } = app.data, move = (s, by) => act(() => api('POST', `/api/stock/${s.id}/move`, { by }));
  return h('section', { class: 'panel', 'aria-label': 'Spare parts' }, h('div', { class: 'row between' }, h('h2', null, 'Spare parts'), h('button', { onclick: () => stockDialog() }, 'Add part')),
    stock.length ? h('ul', { class: 'tapes' }, stock.map(s => h('li', { class: 'row want' }, h('div', { class: 'grow' }, h('p', { class: s.count <= s.low ? 'due' : '' }, s.count <= s.low && icon('alert'), h('b', null, s.name)),
      h('p', { class: 'dim small' }, [s.count <= s.low && 'Time to order', s.place, s.note].filter(Boolean).join(' · '), s.link && [' ', h('a', { href: s.link, target: '_blank', rel: 'noopener noreferrer' }, 'Shop')])),
    h('div', { class: 'row' }, iconButton('shop', `Put ${s.name} on the shopping list`, buyAgain('part', s), { small: true }), iconButton('minus', `Take one ${s.name}`, move(s, -1), { small: true, disabled: s.count < 1 }), h('b', { class: 'num tally' }, String(s.count)), iconButton('plus', `Add one ${s.name}`, move(s, 1), { small: true }), iconButton('edit', `Edit ${s.name}`, () => stockDialog(s), { small: true })))))
      : h('p', { class: 'dim' }, 'Keep count of nozzles, belts, plates and anything else you replace. Parts you use for a task are taken off here.'));
}
/** For "done": which part went into it. */
export const usedPart = () => app.data.stock.some(s => s.count > 0) && h('div', { class: 'pair' }, field('Spare part used', select('part', [['', 'None'], ...app.data.stock.filter(s => s.count > 0).map(s => [String(s.id), `${s.name} (${s.count})`])], '')), field('How many', h('input', { name: 'partCount', type: 'number', min: '1', max: '99', value: '1', inputmode: 'numeric' })));
export const partFrom = d => (d.get('part') ? { id: +d.get('part'), count: +d.get('partCount') || 1 } : undefined);

// ---- your own commands
async function buttonDialog(p, id) {
  const b = id ? (await api('GET', '/api/buttons')).buttons.find(x => x.id === id) : null, name = app.data.models[p.model].name;
  open(b ? `Edit ${b.name}` : `New command for the ${name}`, [h('p', { class: 'note' }, 'This G-code goes to the printer exactly as you write it. A wrong line can crash the head, damage the bed or leave heat on. Only use commands you know for this model.'),
    field('Name', h('input', { name: 'name', required: true, maxlength: '60', value: b?.name || '', placeholder: 'Park the head at the back' })),
    field('G-code, one command per line', h('textarea', { name: 'code', required: true, maxlength: '2000', rows: '7', spellcheck: 'false' }, b?.code || ''))],
  b ? 'Save' : 'Add command', d => api('POST', `/api/buttons${b ? `/${b.id}` : ''}`, { name: d.get('name'), model: p.model, code: d.get('code') }),
  b && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete ${b.name}?`, 'It disappears from every printer of this model.', 'Delete command', () => api('DELETE', `/api/buttons/${b.id}`)) }, 'Delete'));
}
export function buttonsList(p, idle) {
  const mine = app.data.buttons.filter(b => b.model === p.model);
  const run = b => open(`${b.name}?`, [h('p', null, `This runs your saved command on ${p.name}. The printer may move or heat up.`), h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', null, 'The bed is empty and nothing is in the way'))], 'Run it', async () => { await send(p, 'button', { id: b.id, bed: 'clear' }); toast('Sent to the printer.'); });
  return [mine.length ? h('ul', { class: 'tapes' }, mine.map(b => h('li', { class: 'row' }, h('button', { class: 'grow', disabled: !idle, onclick: () => run(b) }, b.name), app.me.admin && iconButton('edit', `Edit ${b.name}`, act(() => buttonDialog(p, b.id)), { small: true })))) : h('p', { class: 'dim' }, 'Buttons for G-code you use often.'),
    app.me.admin && h('div', null, h('button', { onclick: act(() => buttonDialog(p)) }, 'Add command'))];
}

// ---- a photo of the printer
export function photoDialog(p) {
  const file = h('input', { type: 'file', accept: 'image/*', required: true, name: 'photo' });
  open(`Photo of ${p.name}`, [h('p', { class: 'dim' }, 'It takes the place of the drawing while nothing is printing.'), p.photo > 0 && h('img', { class: 'worldpic', src: `/api/printers/${p.id}/photo?v=${p.photo}`, alt: `${p.name} now` }), field('Picture', file)], 'Use this photo', async () => {
    let pic; try { pic = await createImageBitmap(file.files[0]); } catch { throw new Error('That picture could not be read. Choose a JPEG or PNG.'); }
    const k = Math.min(1, 800 / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
    c.width = Math.round(pic.width * k); c.height = Math.round(pic.height * k);
    c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height); // also leaves out where it was taken
    await api('POST', `/api/printers/${p.id}/photo`, await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)));
  }, p.photo > 0 && h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('DELETE', `/api/printers/${p.id}/photo`); dialog.close(); }) }, 'Remove photo'));
}

// ---- the activity log
export async function logDialog() {
  let rows; try { ({ rows } = await api('GET', '/api/log')); } catch (e) { toast(e.message); return; }
  const box = h('div'), when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const find = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search the log', oninput: () => draw() });
  const draw = () => {
    const w = find.value.toLowerCase().split(/\s+/).filter(Boolean), list = rows.filter(r => w.every(x => `${r.who} ${r.what}`.toLowerCase().includes(x)));
    box.replaceChildren(list.length ? table(['When', 'Who', 'What'], list.slice(0, 200).map(r => [when(r.at), r.who, r.what])) : h('p', { class: 'dim' }, rows.length ? 'Nothing matches that.' : 'Nothing yet.'),
      ...(list.length > 200 ? [h('p', { class: 'dim small' }, 'Only the last 200 are shown. The file has them all.')] : []));
  };
  draw();
  show('Activity log', h('div', { class: 'stack' }, find, box), h('button', { disabled: !rows.length, onclick: () => saveTable([['When', 'Who', 'What'], ...rows.map(r => [new Date(r.at).toISOString(), r.who, r.what])], 'print-bench-log.csv') }, 'Save as CSV'), h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));
}

// ---- your own menu, on this device
const read = () => { try { const m = JSON.parse(localStorage.getItem('pages') || '{}'); return { order: Array.isArray(m.order) ? m.order : [], hide: Array.isArray(m.hide) ? m.hide : [], start: String(m.start || '') }; } catch { return { order: [], hide: [], start: '' }; } };
/** Puts the pages in your order. The page you are on and Settings always stay reachable. */
export function menuOrder(all, here) {
  const { order, hide } = read(), at = k => { const i = order.indexOf(k); return i < 0 ? 100 + all.findIndex(([x]) => x === k) : i; };
  return [...all.filter(([k]) => k !== 'setup' && (k === here || !hide.includes(k))).sort((a, b) => at(a[0]) - at(b[0])), ...all.filter(([k]) => k === 'setup')];
}
export const startPage = pages => { const { start } = read(); return pages.includes(start) ? start : 'printers'; };
export function menuDialog() {
  const now = read(), pages = app.pages(), names = Object.fromEntries(pages), keys = pages.map(([k]) => k).filter(k => k !== 'setup');
  const list = [...now.order.filter(k => keys.includes(k)), ...keys.filter(k => !now.order.includes(k))], hide = new Set(now.hide), box = h('ul', { class: 'tapes' });
  const swap = (i, j) => { [list[i], list[j]] = [list[j], list[i]]; draw(); };
  const draw = () => box.replaceChildren(...list.map((k, i) => h('li', { class: 'row' }, h('label', { class: 'check grow' }, h('input', { type: 'checkbox', checked: !hide.has(k), onchange: e => { if (e.target.checked) hide.delete(k); else hide.add(k); } }), h('span', null, names[k])),
    iconButton('up', `Move ${names[k]} up`, () => swap(i, i - 1), { small: true, disabled: i === 0, type: 'button' }), iconButton('down', `Move ${names[k]} down`, () => swap(i, i + 1), { small: true, disabled: i === list.length - 1, type: 'button' }))));
  draw();
  open('Change the menu', [h('p', { class: 'dim' }, 'Only for this device. Pages you hide can still be found with Search.'), box, field('Open with', select('start', pages.filter(([k]) => k !== 'setup'), now.start || 'printers'))], 'Save', d => { localStorage.setItem('pages', JSON.stringify({ order: list, hide: [...hide], start: d.get('start') })); app.menu(); toast('Saved'); },
    h('button', { type: 'button', onclick: () => { localStorage.removeItem('pages'); dialog.close(); app.menu(); } }, 'Start over'));
}
