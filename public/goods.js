// The filament catalog on the shop page: Polymaker and Bambu Lab from the database, and what you buy on Amazon.
import { h, api, act, open, ask, show, dialog, toast, field, select, hooks } from './ui.js';
import { app, icon, choices } from './common.js';

export const paid = (v, currency) => { if (!v) return ''; try { return v.toLocaleString([], { style: 'currency', currency: currency || 'USD' }); } catch { return `${currency} ${v.toFixed(2)}`; } };
export const away = { target: '_blank', rel: 'noopener noreferrer' };
/** A smaller copy of a shop's picture, asked for in each shop's own way. */
export const small = (u, width) => (!u ? '' : u.includes('bblcdn') ? `${u}__op__resize,m_lfit,w_${width}__op__format,f_auto__op__quality,q_80` : `${u}?width=${width}`);
const SITES = { us: 'www.amazon.com', eu: 'www.amazon.de', uk: 'www.amazon.co.uk', ca: 'www.amazon.ca', au: 'www.amazon.com.au' };
/** Sorted by customer reviews, so well-rated filament comes first. */
export const amazonSearch = q => `https://${SITES[app.data.prefs.region]}/s?k=${encodeURIComponent(q.trim() || '3D printer filament 1.75mm')}&s=review-rank`;
const SHOPS = [['', 'All'], ['polymaker', 'Polymaker'], ['bambu', 'Bambu Lab'], ['marswork', 'MarsWork'], ['amazon', 'Amazon'], ['u3dps', 'Ultimate 3D Printing Store'], ['fabreeko', 'Fabreeko'], ['universe', 'Shop3D Universe'], ['usa3d', '3D Printing USA'], ['tiny', 'Tiny Machines 3D'], ['web', 'Other stores']];
const FAMILIES = ['PLA', 'PETG', 'TPU', 'CF nylon', 'Nylon', 'ABS', 'ASA', 'PC', 'PET', 'PPS', 'Support', 'Other'];
const weight = g => (g >= 1000 ? `${g / 1000} kg` : `${g} g`);
const state = { q: '', shop: '', family: '', type: '', types: {}, kind: 'filament', stock: '1', sort: '', page: 0, items: [], total: 0, shops: {}, families: {}, more: false, error: '', busy: false, run: 0, loaded: 0 };
let grid, tops, typing;

async function load(page = 0) {
  const run = ++state.run; Object.assign(state, { page, busy: true, error: '' }); draw();
  try {
    const r = await api('GET', `/api/goods?${new URLSearchParams({ q: state.q, shop: state.shop, family: state.kind === 'filament' ? state.family : '', type: state.kind === 'filament' ? state.type : '', kind: state.kind, stock: state.stock, sort: state.sort, page })}`);
    if (run !== state.run) return;
    Object.assign(state, r, { items: page ? [...state.items, ...r.items] : r.items, loaded: app.data.goods.at });
  } catch (e) { if (run !== state.run) return; state.error = e.message; }
  state.busy = false; draw();
}
export function lookFor(q) { Object.assign(state, { q, shop: '', family: '', type: '', kind: 'filament', items: [] }); load(); }

const card = x => h('button', { class: 'card find-card', onclick: () => itemDialog(x) }, x.picture ? h('img', { src: small(x.picture, 360), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }, icon('filament')),
  h('span', { class: 'stack' }, h('b', null, x.name), h('span', { class: 'row between' }, h('span', { class: 'num' }, x.price ? `${x.count > 1 ? 'from ' : ''}${paid(x.price, x.currency)}` : 'No price yet'), h('small', { class: 'dim' }, x.available ? x.store : `${x.store}, sold out`)),
    x.dots.length > 0 && h('span', { class: 'dots' }, x.dots.slice(0, 10).map(c => h('span', { class: 'dot', color: c })), x.count > 10 && h('small', { class: 'dim' }, `+${x.count - 10}`)),
    x.sale && h('span', { class: 'pill good' }, 'On sale')));
function draw() {
  if (!grid) return;
  const press = (k, v, label, count) => h('button', { 'aria-pressed': state[k] === v ? 'true' : 'false', onclick: () => { state[k] = state[k] === v && v ? '' : v; if (k === 'family') state.type = ''; load(); } }, h('b', null, label), h('small', { class: 'dim num' }, `${count} ${count === 1 ? 'product' : 'products'}`));
  const all = Object.values(state.shops).reduce((a, b) => a + b, 0);
  tops.replaceChildren(h('div', { class: 'mats', role: 'group', 'aria-label': 'Shop' }, SHOPS.filter(([k]) => ['', 'polymaker', 'bambu', 'marswork', 'amazon', state.shop].includes(k) || state.shops[k]).map(([k, label]) => press('shop', k, label, k ? state.shops[k] || 0 : all))),
    state.kind === 'filament' ? h('div', { class: 'mats', role: 'group', 'aria-label': 'Material' }, FAMILIES.filter(f => state.families[f] || state.family === f).map(f => press('family', f, f, state.families[f] || 0))) : '',
    state.kind === 'filament' && state.family && Object.keys(state.types).length > 1 ? h('div', { class: 'mats types', role: 'group', 'aria-label': `Types of ${state.family}` }, Object.keys(state.types).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(t => press('type', t, t, state.types[t]))) : '');
  const amazon = state.shop === 'amazon' || state.shop === '';
  grid.replaceChildren(...[state.error && h('p', { class: 'note' }, state.error),
    state.busy && !state.items.length ? h('p', { class: 'dim' }, 'Looking…') : !state.items.length && !state.error && h('p', { class: 'dim' }, state.shop === 'amazon' ? 'Nothing saved yet. Find it on Amazon, copy its link and paste it here. It is then kept with its price, ready to buy again.' : app.data.goods.busy ? 'The shops are being read for the first time. This takes about two minutes.' : 'Nothing matches that.'),
    state.items.length > 0 && h('div', { class: 'grid small world shelf' }, state.items.map(card)), state.more && h('button', { disabled: state.busy, onclick: () => load(state.page + 1) }, 'Show more'),
    amazon && h('div', { class: 'row amazon' }, h('a', { class: 'button', href: amazonSearch(state.q), ...away }, state.q ? `Search Amazon for "${state.q}"` : 'Search Amazon'), h('button', { onclick: () => amazonDialog() }, 'Save a product from Amazon')),
    amazon && h('p', { class: 'dim small row' }, 'Best rated first: ', ...(app.data.ai?.brands?.length ? app.data.ai.brands : ['Bambu Lab', 'Polymaker', 'MarsWork']).map(b => h('a', { href: amazonSearch(`${b} filament ${state.q}`), ...away }, b)))].filter(Boolean));
}

export function goodsPanel(where) {
  const g = app.data.goods; grid = h('div', { class: 'stack' }); tops = h('div');
  const set = (k, v) => { state[k] = v; load(); }, when = g.at ? new Date(g.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (!state.loaded || state.loaded !== g.at || g.busy) load(); else draw();
  return h('section', { class: 'panel', id: 'goods', 'aria-label': 'Filament' }, h('h2', null, 'Filament'), h('div', { class: 'find full' }, icon('search'), h('input', { type: 'search', 'aria-label': 'Search filament', placeholder: 'Search by name, material or color, for example matte black', value: state.q, autocomplete: 'off', oninput: e => { clearTimeout(typing); const v = e.target.value; typing = setTimeout(() => set('q', v), 250); } })),
    h('div', { class: 'row toolbar filters' }, choices('Kind', [['filament', 'Filament'], ['pack', 'Bundles'], ['gear', 'Dryers and more']], state.kind, v => { state.kind = v; app.render(true); load(); }), select('sort', [['', 'Most colors'], ['price', 'Cheapest per kg'], ['name', 'Name']], state.sort, { 'aria-label': 'Order', class: 'bytag', onchange: e => set('sort', e.target.value) }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.stock === '1', onchange: e => set('stock', e.target.checked ? '1' : '') }), h('span', null, 'Only what is in stock')), h('span', { class: 'grow' }), where),
    tops, grid, h('p', { class: 'dim small' }, g.busy ? 'Reading the shops now, which takes about two minutes. ' : when ? `Prices from ${when}. ` : '', g.note, g.note && ' ', !g.busy && h('button', { class: 'link', onclick: act(async () => { await api('POST', '/api/goods/refresh', {}); toast('Reading the shops. This takes about two minutes.'); }) }, 'Read them again')));
}

function itemDialog(x) {
  const body = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Loading…')), put = h('button', { class: 'primary', disabled: true }, 'Add to list'), see = h('a', { class: 'button', ...away }, `See it at ${x.store}`);
  show(x.name, body, h('button', { onclick: () => dialog.close() }, 'Close'), see, put);
  api('GET', `/api/goods/item?${new URLSearchParams({ shop: x.shop, handle: x.handle })}`).then(r => {
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean), colors = [...Map.groupBy(r.variants, v => v.color)], hits = c => words.filter(w => c[0].toLowerCase().includes(w)).length, can = c => c[1].some(v => v.available);
    let color = [...colors].sort((a, b) => can(b) - can(a) || hits(b) - hits(a))[0], chosen;
    const big = h('img', { class: 'worldpic short', alt: r.name, referrerpolicy: 'no-referrer' }), sizes = h('div', { class: 'stack' }), facts = h('div', { class: 'stack' }), onAmazon = h('div', { class: 'stack amazon-too' }), count = h('input', { type: 'number', min: '1', max: '99', value: '1', inputmode: 'numeric' });
    const sizeName = v => [v.size > 0 && weight(v.size), v.form === 'refill' ? 'refill, no spool' : v.form === 'spool' && x.shop !== 'amazon' && 'with spool', v.note].filter(Boolean).join(', ') || v.color || 'One size';
    const pick = v => {
      chosen = v; if (x.shop !== 'amazon') amazonToo(v, r, onAmazon, count); big.hidden = !v.picture; if (v.picture) big.src = small(v.picture, 800); see.href = v.link; put.disabled = false;
      facts.replaceChildren(...[h('div', { class: 'pair' }, field('How many', count), h('div', { class: 'field' }, 'Price each', h('p', { class: 'cost' }, h('b', { class: 'num' }, paid(v.price, v.currency) || 'On its page'), v.full > v.price && h('s', { class: 'dim small' }, ` ${paid(v.full, v.currency)}`), v.size > 0 && v.size !== 1000 && v.price > 0 && h('span', { class: 'dim small' }, ` ${paid(v.price / v.size * 1000, v.currency)} per kg`)))),
        !v.available && h('p', { class: 'note' }, 'Sold out right now. You can still put it on the list.'),
        h('p', { class: 'dim small' }, [v.before > 0 && v.before !== v.price && `It was ${paid(v.before, v.currency)} before`, v.low < v.price && `${paid(v.low, v.currency)} was the lowest in 90 days`, v.since && `Prices kept since ${new Date(v.since).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`].filter(Boolean).join('. ')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v.watched, onchange: async e => { const on = e.target.checked; try { await api('POST', '/api/goods/watch', { shop: v.shop, sku: v.sku, on }); v.watched = on; toast(on ? 'You get an alert when it is cheaper, as part of the maintenance alerts.' : 'No longer followed.'); } catch (err) { e.target.checked = !on; toast(err.message); } } }), h('span', null, 'Tell me when it gets cheaper')),
        v.ratings > 0 && h('p', { class: 'small' }, `★ ${v.rating.toFixed(1)} from ${v.ratings.toLocaleString()} ratings on Amazon`, v.rating < 4 && h('span', { class: 'pill warn' }, 'Low rated')),
        x.shop === 'amazon' && h('div', { class: 'row' }, h('button', { onclick: () => amazonDialog(v) }, 'Edit'), h('button', { class: 'danger', onclick: () => ask(`Forget ${v.name}?`, 'It is removed from your saved Amazon products. Your shopping list stays as it is.', 'Forget it', async () => { await api('POST', '/api/goods/amazon/drop', { sku: v.sku }); load(); }) }, 'Forget it'))].filter(Boolean));
    };
    const paint = () => {
      const list = color[1], first = list.find(v => v.available && v.form !== 'refill' && !/old/.test(v.note)) || list.find(v => v.available) || list[0];
      sizes.replaceChildren(...(list.length > 1 ? [field('Size', select('size', list.map(v => [v.sku, [sizeName(v), paid(v.price, v.currency), !v.available && 'sold out'].filter(Boolean).join(', ')]), first.sku, { onchange: e => pick(list.find(v => v.sku === e.target.value)) }))] : [h('p', { class: 'dim small' }, sizeName(first))]));
      pick(first);
    };
    const names = h('p', null, h('b', null, color[0])), swatches = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Color' }, colors.map(c => h('button', { class: can(c) ? '' : 'sold', title: can(c) ? c[0] : `${c[0]}, sold out`, 'aria-label': c[0] || r.name, 'aria-pressed': c === color ? 'true' : 'false', color: c[1][0].hex || '#8E9089', onclick: e => { color = c; names.firstChild.textContent = c[0]; swatches.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false'); e.currentTarget.setAttribute('aria-pressed', 'true'); paint(); } }, !c[1][0].hex && '?')));
    put.onclick = act(async () => { await api('POST', '/api/goods/want', { shop: chosen.shop, sku: chosen.sku, count: +count.value }); dialog.close(); toast('On the shopping list.'); });
    body.replaceChildren(...[big, colors.length > 1 && names, colors.length > 1 && swatches, sizes, facts, x.shop !== 'amazon' && onAmazon].filter(Boolean)); paint();
    if (hooks.look) put.disabled = true;
  }, e => body.replaceChildren(h('p', { class: 'note' }, e.message)));
}

/** The same filament on Amazon: what you saved there before, or a way to find it and keep it. */
function amazonToo(v, r, box, count) {
  const brand = x => (x.shop === 'polymaker' ? 'Polymaker' : x.shop === 'bambu' ? 'Bambu Lab' : x.shop === 'marswork' ? 'MarsWork' : '');
  // "Panchroma Matte PLA" in "Matte Charcoal Black": the color without the words the name already has.
  const said = new Set(r.name.toLowerCase().split(/\s+/)), hue = String(v.color || '').split(/\s+/).filter(w => !said.has(w.toLowerCase())).join(' ');
  const from = () => ({ name: [r.name, hue].filter(Boolean).join(' '), brand: brand(v), material: v.material || r.material, color: v.color, hex: v.hex, size: v.size, count: +count.value || 1, search: [brand(v), r.name.replace(/^(Polymaker|Bambu Lab|MarsWork)\s+/i, ''), hue, v.size >= 1000 ? `${v.size / 1000}kg` : v.size && `${v.size}g`].filter(Boolean).join(' ') });
  box.replaceChildren(h('h3', null, 'On Amazon'), h('p', { class: 'dim small' }, 'Looking…'));
  api('GET', `/api/goods/twins?${new URLSearchParams({ shop: v.shop, sku: v.sku })}`).then(({ twins }) => {
    if (!box.isConnected) return;
    box.replaceChildren(h('h3', null, 'On Amazon'), ...(twins.length ? twins.map(t => h('div', { class: 'row between' }, h('span', { class: 'grow small' }, t.name, h('br'), h('span', { class: 'dim' }, [t.price ? paid(t.price, t.currency) : 'No price saved', t.size && weight(t.size)].filter(Boolean).join(' · '))),
      h('button', { class: 'small', onclick: act(async () => { await api('POST', '/api/goods/want', { shop: 'amazon', sku: t.sku, count: +count.value }); dialog.close(); toast('On the shopping list, from Amazon.'); }) }, 'Add from Amazon')))
      : [h('p', { class: 'dim small' }, 'Rather buy this one on Amazon? Find it there and paste its link once. It is kept, so it goes straight into your Amazon cart from then on.')]),
      h('div', { class: 'row' }, h('a', { class: 'button small', href: amazonSearch(from().search), ...away }, 'Find it on Amazon'), h('button', { class: twins.length ? 'small' : 'small primary', onclick: () => amazonDialog(undefined, from()) }, twins.length ? 'Paste another Amazon link' : 'Paste its Amazon link')));
  }, () => box.replaceChildren());
}
/** Amazon has no list this app may read, so one product comes in with its link. */
export function amazonDialog(v, from) {
  const p = v || from || {};
  const link = h('input', { name: 'link', type: 'text', inputmode: 'url', required: true, maxlength: '900', value: v?.link || '', placeholder: 'https://www.amazon.com/…/dp/… or https://a.co/…', readonly: !!v }), name = h('input', { name: 'name', required: true, maxlength: '120', value: p.name || '', placeholder: 'Matte PLA, black' });
  link.addEventListener('input', () => { const m = /\/([^/]{6,})\/dp\//.exec(link.value); if (m && !name.value) try { name.value = decodeURIComponent(m[1]).replace(/-/g, ' ').slice(0, 120); } catch { /* left for the person */ } });
  const intro = from ? h('p', { class: 'dim small' }, 'Find it on Amazon, copy the product\'s link (Share, then Copy link, works in the Amazon app too) and paste it here. Print Bench keeps it, so next time this filament is ready to order on Amazon straight away. ', h('a', { href: amazonSearch(from.search), ...away }, 'Find it on Amazon'))
    : !v && h('p', { class: 'dim small' }, 'Open the product on Amazon and copy its link. Print Bench can\'t read Amazon\'s prices, so you type the price yourself, or let the AI look them up under Deals.');
  open(v ? 'Edit this product' : from ? `${from.name} on Amazon` : 'Save a product from Amazon', [intro,
    field('Link', link), field('Name', name), h('div', { class: 'pair' }, field('Brand', h('input', { name: 'brand', maxlength: '40', value: v?.note || from?.brand || '', placeholder: 'Optional' })), field('Price', h('input', { name: 'price', type: 'number', min: '0', max: '99999', step: 'any', inputmode: 'decimal', value: v?.price ? String(v.price) : '', placeholder: 'Optional' }))),
    field('What it is', select('kind', [['filament', 'Filament'], ['gear', 'Something else']], v?.kind || 'filament')),
    h('div', { class: 'pair' }, field('Material', h('input', { name: 'material', maxlength: '20', value: p.material || '', placeholder: 'PLA' })), field('On the spool (g)', h('input', { name: 'size', type: 'number', min: '1', max: '20000', value: String(p.size || 1000), inputmode: 'numeric' }))),
    from && field('Put on the shopping list', h('input', { name: 'want', type: 'number', min: '0', max: '99', value: String(from.count || 1), inputmode: 'numeric' })),
    h('div', { class: 'pair' }, field('Color name', h('input', { name: 'color', maxlength: '60', value: p.color || '', placeholder: 'Black' })), field('Color', h('input', { name: 'hex', type: 'color', value: (p.hex || '#222222').toLowerCase() })))],
  from ? 'Save and add' : 'Save', async d => { const b = Object.fromEntries(d); await api('POST', '/api/goods/amazon', { ...b, price: +b.price || 0, size: +b.size || 1000, want: +b.want || 0 }); if (+b.want) toast('On the shopping list, from Amazon.'); if (from) { state.loaded = 0; app.render(true); return; } Object.assign(state, { shop: 'amazon', family: '', q: '', kind: b.kind === 'gear' ? 'gear' : 'filament' }); state.loaded = 0; app.render(true); });
}
