// Orders from your shop: what still has to be printed for each, when it has to go out, and what it earned. Under Projects.
import { h, api, act, open, show, ask, field, select, dialog, toast } from './ui.js';
import { app, icon, iconButton, dueText, time } from './common.js';
import { runs } from './asks.js';

export const orders = { tab: 'projects', data: null, key: '', error: '' };
const pay = (o, v) => `${v < 0 ? '−' : ''}${{ USD: '$', EUR: '€', GBP: '£' }[o.currency] || (o.currency ? `${o.currency} ` : app.data.prefs.currency)}${Math.abs(v).toFixed(2)}`;
const again = async () => { try { orders.data = await api('GET', '/api/orders'); orders.error = ''; } catch (e) { orders.error = e.message; } app.render(true); };
const then = fn => act(async () => { await fn(); await again(); });
const files = () => [...app.data.files].sort((a, b) => a.name.localeCompare(b.name));

function linkDialog(l) {
  if (!app.data.files.length) return toast('Add the sliced file under Files first.');
  const list = files(), words = l.title.toLowerCase().split(/\W+/).filter(w => w.length > 2), like = [...list].sort((a, b) => words.filter(w => b.name.toLowerCase().includes(w)).length - words.filter(w => a.name.toLowerCase().includes(w)).length)[0];
  const file = select('file', list.map(f => [f.id, f.name]), l.file || like.id), box = h('div'), draw = () => { const f = list.find(x => x.id === +file.value); box.replaceChildren(field('Plate', select('plate', f.meta.plates.map(p => [p.index, `Plate ${p.index}${p.seconds ? `, ${time(p.seconds)}` : ''}`]), l.file === f.id ? l.plate : f.meta.plates[0].index))); };
  file.addEventListener('change', draw); draw();
  open(l.title, [l.variant && h('p', { class: 'dim' }, l.variant), h('p', { class: 'dim' }, 'Which file makes this product? Print Bench remembers it for every later order.'), field('File', file), h('div', { class: 'pair' }, box, field('How many one print makes', h('input', { name: 'each', type: 'number', min: '1', max: '200', required: true, value: String(l.each || 1), inputmode: 'numeric' })))], 'Link', async d => { await api('POST', `/api/lines/${l.id}`, { fileId: +d.get('file'), plate: +d.get('plate'), each: +d.get('each') }); await again(); },
    h('button', { type: 'button', onclick: then(async () => { await api('POST', `/api/lines/${l.id}`, { none: true }); dialog.close(); }) }, 'Not printed'));
}
function connectDialog() {
  const c = orders.data;
  open('Your shop', [h('h3', null, 'Shopify'), c.on ? h('p', { class: 'row between' }, h('span', null, `Connected to ${c.shop}.myshopify.com`), h('button', { type: 'button', class: 'danger', onclick: then(async () => { await api('POST', '/api/orders', { forget: true }); dialog.close(); }) }, 'Disconnect'))
    : [h('p', { class: 'dim' }, 'Paid orders that were not sent yet come in every 10 minutes. In Shopify, make an app for your own shop with only the "read_orders" permission and paste its access token here. Print Bench does not fetch names or addresses, and changes nothing in your shop.'), h('div', { class: 'pair' }, field('Shop address', h('input', { name: 'shop', placeholder: 'name.myshopify.com', autocomplete: 'off', maxlength: '100' })), field('Access token', h('input', { name: 'token', type: 'password', autocomplete: 'off', maxlength: '200' })))],
  h('h3', null, 'Etsy and others'), h('p', { class: 'dim' }, 'In Etsy, open Settings, Options, Download Data and choose "Order Items". Then use "Bring in a list" here. Orders that are here already, or were sent, are left out.'),
  h('h3', null, 'For every order'), h('div', { class: 'pair' }, field('Fees of the shop (%)', h('input', { name: 'fees', type: 'number', min: '0', max: '60', step: 'any', value: String(c.fees), inputmode: 'decimal' }), 'Taken off what you earn.'), field('Days until it has to go out', h('input', { name: 'days', type: 'number', min: '1', max: '60', value: String(c.days), required: true, inputmode: 'numeric' }), 'When the shop gives no date.')),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'auto', checked: c.auto }), h('span', null, 'Queue new orders by themselves', h('small', { class: 'dim' }, 'Products that are linked to a file. They still wait for someone to check the bed.')))], 'Save', async d => {
    await api('POST', '/api/orders', { fees: +d.get('fees') || 0, days: +d.get('days'), auto: !!d.get('auto'), ...(d.get('shop') && { shop: d.get('shop'), token: d.get('token') }) }); await again(); toast('Saved.');
  });
}
const bring = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv', hidden: true, onchange: async () => {
  const f = bring.files[0]; bring.value = ''; if (!f) return;
  try { const r = await api('POST', '/api/orders/import', f); toast(`${r.added} new ${r.added === 1 ? 'order' : 'orders'}${r.seen > r.added ? `, ${r.seen - r.added} were here already` : ''}${r.sent ? `, ${r.sent} already sent` : ''}.`); await again(); } catch (e) { toast(e.message); }
} });
/** A slip for each order, to put on the parcel or the bag. */
function labels(list) {
  show(list.length === 1 ? 'Order label' : `${list.length} order labels`, h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'To keep finished parts together until they are packed. No address: the shop prints that.'), h('div', { class: 'labels' }, list.map(o => h('div', { class: 'label olabel' }, h('div', null, h('b', null, `Order ${o.ref}`), h('span', null, o.due ? `Out by ${new Date(o.due).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : ''), o.lines.map(l => h('span', null, `${l.qty} × ${l.title}${l.variant ? `, ${l.variant}` : ''}`))))))), h('button', { onclick: () => dialog.close() }, 'Close'), h('button', { class: 'primary', onclick: () => print() }, 'Print'));
}
const lineText = l => (l.none ? 'Not printed' : !l.file ? 'Not linked to a file yet' : `${l.done} of ${l.prints} ${l.prints === 1 ? 'print' : 'prints'} done${l.going ? `, ${l.going} on the way` : ''}${l.pieces ? ', a lost piece is printed again' : ''}`);
function orderCard(o) {
  const need = o.lines.reduce((t, l) => t + l.missing, 0), open1 = o.state === 'open', late = open1 && !o.ready && o.due < Date.now() + 864e5;
  return h('article', { class: `card order${o.ready && open1 ? ' ready' : ''}`, 'aria-label': `Order ${o.ref}` }, h('section', { class: 'stack' },
    h('div', { class: 'row between' }, h('h3', null, o.ref), h('span', { class: `pill${open1 && o.ready ? ' good' : late ? ' warn' : ''}` }, !open1 ? 'Sent' : o.ready ? 'Ready to pack' : dueText(o.due))),
    h('ul', { class: 'lines' }, o.lines.map(l => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('p', null, h('b', { class: 'num' }, `${l.qty} × `), l.title, l.variant && h('span', { class: 'dim' }, `, ${l.variant}`)), h('p', { class: !l.file && !l.none ? 'due small' : 'dim small num' }, lineText(l))), open1 && runs() && h('button', { class: !l.file && !l.none ? 'small' : 'link small', 'aria-label': `Choose the file for ${l.title}`, onclick: () => linkDialog(l) }, l.file || l.none ? 'Change' : 'Choose file')))),
    h('p', { class: 'row between small num' }, h('span', { class: 'dim' }, `${pay(o, o.total)} paid, ${pay(o, o.cost)} to print so far`), h('b', { class: o.profit < 0 ? 'due' : '' }, `${pay(o, o.profit)} left`)),
    runs() && h('div', { class: 'row' }, open1 ? [need > 0 && h('button', { class: 'primary grow', onclick: then(async () => { const r = await api('POST', '/api/orders/queue', { ids: [o.id] }); toast(`${r.added} ${r.added === 1 ? 'print' : 'prints'} added to the queue.`); }) }, `Queue ${need} ${need === 1 ? 'print' : 'prints'}`), h('button', { class: o.ready ? 'primary grow' : '', onclick: o.ready ? then(() => api('POST', `/api/orders/${o.id}`, { state: 'sent' })) : () => ask(`Mark ${o.ref} as sent?`, 'Not everything for it is printed. Prints that still wait for it leave the queue.', 'Mark as sent', async () => { await api('POST', `/api/orders/${o.id}`, { state: 'sent' }); await again(); }) }, 'Sent')] : h('button', { onclick: then(() => api('POST', `/api/orders/${o.id}`, { state: 'open' })) }, 'Open again'),
      h('span', { class: 'grow' }), iconButton('label', `Label for order ${o.ref}`, () => labels([o]), { small: true }), iconButton('trash', `Delete order ${o.ref}`, () => ask(`Delete order ${o.ref}?`, 'Only here, not in your shop. If the shop still lists it as not sent, it comes back.', 'Delete order', async () => { await api('DELETE', `/api/orders/${o.id}`); await again(); }), { small: true }))));
}
export const ordersKey = () => [orders.tab, app.data.orders, orders.tab === 'orders' && app.data.files.length];
export function ordersPage() {
  const key = JSON.stringify(app.data.orders);
  if (orders.key !== key) { orders.key = key; again(); } // something about an order changed
  const d = orders.data; if (!d) return [h('p', { class: 'dim' }, orders.error || 'Loading…')];
  const now = d.list.filter(o => o.state === 'open'), gone = d.list.filter(o => o.state !== 'open'), ready = now.filter(o => o.ready), todo = now.filter(o => o.lines.some(l => l.missing)), money = now.concat(gone).reduce((t, o) => t + o.profit, 0);
  const tools = h('div', { class: 'tools' }, runs() && h('button', { class: 'with', onclick: () => bring.click() }, icon('upload'), 'Bring in a list'), d.on && h('button', { class: 'with', onclick: then(async () => { const r = await api('POST', '/api/orders/fetch', {}); toast(r.added ? `${r.added} new.` : 'Nothing new.'); }) }, icon('download'), 'Look now'), app.me.admin && h('button', { class: 'with', onclick: connectDialog }, icon('setup'), 'Your shop'), todo.length > 1 && runs() && h('button', { class: 'primary', onclick: then(async () => { const r = await api('POST', '/api/orders/queue', { ids: todo.map(o => o.id) }); toast(`${r.added} prints added to the queue.`); }) }, 'Queue everything missing'), ready.length > 1 && h('button', { onclick: () => labels(ready) }, `Labels for ${ready.length}`));
  if (!d.list.length) return [tools, d.note && h('p', { class: 'note' }, d.note), h('div', { class: 'empty' }, icon('truck'), h('h2', null, 'Orders straight to the queue'), h('p', { class: 'dim' }, 'Connect a Shopify shop or bring in the order list from Etsy. Say once which file makes a product, and every order knows what to print, by when, and what it earned.'))];
  return [tools, d.note && h('p', { class: 'note' }, d.note), h('p', { class: 'dim small num' }, `${now.length} open, ${ready.length} ready to pack. ${pay(d.list[0], money)} left over from the orders listed here, after fees, shipping and printing.`), now.length ? h('div', { class: 'grid small ordergrid' }, now.map(orderCard)) : h('p', { class: 'dim' }, 'No open orders.'), gone.length > 0 && h('h2', { class: 'gap' }, 'Sent in the last 60 days'), gone.length > 0 && h('div', { class: 'grid small ordergrid' }, gone.map(orderCard))].filter(Boolean);
}
