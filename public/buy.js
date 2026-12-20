// The shop: what is running out, the shopping list, and parts and filament from the makers' own shops. You pay on their site, never here.
import { openSite, newTab, native } from './native.js';
import { h, api, act, open, show, dialog, toast, field, select } from './ui.js';
import { app, icon, iconButton } from './common.js';
import { PARTS, U1, bambuPage, bambuSearch, partsFor, spoolFrom, spoolName, needs } from './parts.js';
import { goodsPanel, lookFor, paid, away, small } from './goods.js';
import { dealsPanel } from './deals.js';
import { bookmark } from './bambucart.js';

const REGIONS = [['us', 'United States'], ['eu', 'Europe'], ['uk', 'United Kingdom'], ['ca', 'Canada'], ['au', 'Australia']];
const state = { tab: '', q: '', items: [], quiet: [], error: '', busy: false, run: 0 };
const region = () => app.data.prefs.region, day = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
const pic = (u, width = 160) => (u ? h('img', { class: 'goods', src: small(u, width), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null);
const add = async b => { await api('POST', '/api/wants', b); toast('On the shopping list.'); };
const shortName = m => app.data.models[m].name.replace(/^(Bambu Lab|Snapmaker) /, '');
export const needCount = () => needs(app.data).length;
export const shopKey = () => {
  const d = app.data;
  return [d.wants, d.spend, d.stock, d.spools.map(s => [s.name, s.material, s.color, Math.round(s.remaining / 10)]), d.waiting.length, d.jobs.filter(j => j.status === 'queued').length, d.prefs.region, d.prefs.lowSpool, d.printers.map(p => p.model), d.goods.at, d.goods.note, d.goods.busy, Math.floor(d.goods.done / 12), d.ai];
};

// ---- starting from something you already have
const partWant = s => ({ kind: 'part', name: s.name, detail: s.note, link: /^https:/i.test(s.link) ? s.link : '', stockId: s.id });
/** For the buttons on spools and spare parts elsewhere in the app. */
export const buyAgain = (kind, s) => act(async () => {
  if (kind !== 'spool') return add(partWant(s));
  const r = await api('POST', `/api/spools/${s.id}/again`, {});
  toast(r.exact ? `${r.name} is on the shopping list${r.store ? `, from ${r.store}` : ''}.` : 'On the shopping list. Pick the exact one under Filament for its price and link.');
});
function find(words) { lookFor(words); app.render(true); document.querySelector('#goods')?.scrollIntoView({ block: 'start' }); }
/** Straight to Amazon: the saved product into the cart, or a search for it. Opened before the answer comes, so phones don't block it. */
export const orderOnAmazon = s => async () => {
  const tab = newTab();
  try {
    const r = await api('POST', `/api/spools/${s.id}/amazon`, {});
    if (tab) tab.location.href = r.url; else location.href = r.url;
    toast(r.exact ? `${r.name}: Amazon asks you to confirm adding it to the cart.` : 'Searching Amazon for it. Save the product you pick under Shop, and next time it goes straight into the cart.');
  } catch (e) { tab?.close(); toast(e.message); }
};
export function partsButton(p, task) {
  const list = partsFor(p.model, task);
  return list.length > 0 && h('button', { class: 'link', 'aria-label': `Parts for ${task}`, onclick: () => show(`Parts for "${task}"`, h('ul', { class: 'tapes' }, list.map(x => partLine(p.model, x))), h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close')) }, 'Parts');
}

function needPanel() {
  const list = needs(app.data);
  return h('section', { class: 'panel', 'aria-label': 'Worth ordering' }, h('div', { class: 'row between' }, h('h2', null, 'Worth ordering'), h('button', { class: 'link', onclick: lowDialog }, 'When is it low?')),
    list.length ? h('ul', { class: 'tapes' }, list.map(n => h('li', { class: 'row' }, n.spool ? h('span', { class: 'dot', color: n.spool.color }) : icon(n.kind === 'queue' ? 'queue' : 'care'),
      h('div', { class: 'grow' }, h('p', null, h('b', null, n.name)), h('p', { class: 'dim small' }, n.why)),
      n.kind !== 'part' && h('button', { 'aria-label': `Find ${n.name}`, onclick: () => find(n.type || n.spool.name.replace(/^(Bambu Lab|Polymaker) /, '')) }, 'Find'),
      n.kind === 'spool' && n.spool?.id && h('button', { 'aria-label': `Order ${n.name} on Amazon`, onclick: orderOnAmazon(n.spool) }, 'Amazon'),
      n.kind !== 'queue' && h('button', { class: 'primary', 'aria-label': `Add ${n.name} to the list`, onclick: buyAgain(n.kind, n.part || n.spool) }, 'Add'),
      n.kind === 'queue' && h('button', { class: 'primary', 'aria-label': `Add the best price for ${n.type} to the list`, title: 'The cheapest kilogram in stock at your shops', onclick: act(async () => {
        const r = await api('POST', '/api/goods/best', { text: n.type, count: Math.max(1, Math.ceil(n.short / 1000)) }); toast(`${r.name} from ${r.store} is on the list.`); }) }, 'Add best price'))))
      : h('p', { class: 'dim' }, app.data.spools.length || app.data.stock.length ? 'Nothing is running out.' : 'Add your spools and spare parts, and what runs out shows up here by itself.'));
}
const lowDialog = () => open('When is it low?', [field('A filament is low at (g)', h('input', { name: 'low', type: 'number', min: '0', max: '5000', required: true, inputmode: 'numeric', value: String(app.data.prefs.lowSpool) }), 'All spools of the same filament and color together.'),
  h('p', { class: 'dim small' }, 'Spare parts each have their own number, under Maintenance.')], 'Save', d => api('POST', '/api/prefs', { lowSpool: +d.get('low') }));

// ---- the list
const siteOf = w => { try { return new URL(w.link).origin; } catch { return ''; } };
function wantLine(w) {
  const name = w.detail ? `${w.name}, ${w.detail}` : w.name, set = n => act(() => api('POST', `/api/wants/${w.id}`, { count: n }));
  return h('li', { class: 'row want' }, pic(w.pic) || (w.spool.color ? h('span', { class: 'dot', color: w.spool.color }) : icon(w.kind === 'spool' ? 'filament' : 'care')),
    h('div', { class: 'grow' }, h('p', null, h('b', null, w.name)), h('p', { class: 'dim small' }, [w.detail, w.price > 0 && `${paid(w.price, w.currency)} each`].filter(Boolean).join(' · ')), w.link && h('a', { class: 'small', href: w.link, ...away }, 'Open its page')),
    h('div', { class: 'row' }, iconButton('minus', `One less ${name}`, set(w.count - 1), { small: true, disabled: w.count < 2 }), h('b', { class: 'num tally' }, String(w.count)), iconButton('plus', `One more ${name}`, set(w.count + 1), { small: true, disabled: w.count > 98 }),
      iconButton('trash', `Take ${name} off the list`, act(() => api('DELETE', `/api/wants/${w.id}`)), { small: true })));
}
function basket(shop, cart, rows) {
  const sum = rows.reduce((a, w) => a + w.price * w.count, 0), ids = rows.map(w => w.id);
  return h('div', { class: 'stack basket' }, h('div', { class: 'row between' }, h('h3', null, shop), sum > 0 && rows.every(w => w.price > 0) && h('span', { class: 'num dim' }, `about ${paid(sum, rows[0].currency)}`)), h('ul', { class: 'tapes' }, rows.map(wantLine)),
    h('div', { class: 'row end' }, h('button', { 'aria-label': `I ordered the things from ${shop}`, onclick: act(async () => { await api('POST', '/api/wants/ordered', { ids }); toast('Moved to On its way.'); }) }, 'I ordered this'),
      cart ? h('button', { class: 'primary', onclick: () => fillCart(ids) }, `Open cart at ${shop}`) : rows.some(w => BAMBU.test(w.link)) && h('button', { class: 'primary', onclick: () => orderDialog(ids) }, 'Send to the Bambu Lab cart')));
}
const BAMBU = /^https:\/\/[a-z]{2,6}\.store\.bambulab\.com\//;
/** How this browser fills the cart: '1' the bookmark, 'addon' the Firefox add-on, '' not set up. Only kept here, because each browser has its own. */
const HAS = 'bambu-cart-button', howFilled = () => { try { return localStorage.getItem(HAS) || ''; } catch { return ''; } }, setFilled = v => { try { if (v) localStorage.setItem(HAS, v); else localStorage.removeItem(HAS); } catch { /* asked again next time */ } };
/** Tells the add-on that a list comes from here, so it asks only the first time. Any website could link to the cart with a list. */
function fromHere() {
  const KEY = 'bambu-cart-from'; let k = '';
  try { k = localStorage.getItem(KEY) || ''; } catch { return ''; }
  if (!/^[0-9a-f]{32}$/.test(k)) { k = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join(''); try { localStorage.setItem(KEY, k); } catch { return ''; } }
  return `,from~${k}`;
}
async function copyButton() {
  const text = bookmark(); let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { const t = h('textarea', { style: 'position:fixed;opacity:0' }, text); dialog.append(t); t.select(); ok = document.execCommand('copy'); t.remove(); } // without https
  toast(ok ? 'Copied. Paste it as the address of a bookmark.' : 'This browser did not let it be copied. Drag the button instead.');
}
/** Bambu Lab's cart only takes things from its own pages, so a bookmark button or the Firefox add-on adds the list there, in the browser where you are signed in. */
function bambuSteps(g, sent) {
  const box = h('div', { class: 'stack' }), touch = matchMedia('(pointer: coarse)').matches, fox = !native && !touch && /Firefox\//.test(navigator.userAgent);
  let addon = fox;
  const send = h('button', { class: 'primary', onclick: () => { openSite(howFilled() === 'addon' ? g.url + fromHere() : g.url); sent(); send.textContent = 'Opened. Open it again'; send.classList.remove('primary'); } }, 'Send to the Bambu Lab cart');
  const link = (text, fn) => h('button', { class: 'link small', onclick: fn }, text), ready = how => h('button', { class: how === '1' && touch ? '' : 'primary', onclick: () => { setFilled(how); draw(); } }, 'It is there');
  const why = what => h('p', { class: 'small' }, h('b', null, 'Set up once. '), `Bambu Lab's cart only takes things from its own pages, so ${what} adds your list there. It never sees your sign-in and never checks out.`);
  const bookmarkSteps = () => {
    const tag = h('a', { class: 'button bmark', href: bookmark(), draggable: 'true', onclick: e => { e.preventDefault(); toast('Drag it to your bookmarks bar.'); } }, 'Fill Bambu cart');
    return [why('a bookmark button'),
      touch ? h('ol', { class: 'small steps' }, h('li', null, 'Press Copy it.'), h('li', null, 'In this browser, bookmark any page. Edit that bookmark: name it Fill Bambu cart, and paste what you copied as its address.')) :
        h('ol', { class: 'small steps' }, h('li', null, 'Show your bookmarks bar (Ctrl+Shift+B, on a Mac ⌘+Shift+B).'), h('li', null, 'Drag this onto it: ', tag)),
      h('div', { class: 'row wrap' }, touch && h('button', { class: 'primary', onclick: copyButton }, 'Copy it'), ready('1'), !touch && h('button', { onclick: copyButton }, 'Copy it')),
      native && h('p', { class: 'dim small' }, "The shop opens in your browser, not in this app, so the bookmark belongs there. Opening Print Bench in that browser once is the easiest way to set it up."),
      fox && link('Use the Firefox add-on instead', () => { addon = true; draw(); })];
  };
  const addonSteps = x => {
    const site = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text), get = h('a', { href: x.link, download: '' }, 'Download the add-on');
    return [why('a small Firefox add-on'),
      h('ol', { class: 'small steps' }, h('li', null, get),
        !x.signed && h('li', null, h('span', null, 'Firefox only keeps add-ons signed by Mozilla, which is free. At ', site('https://addons.mozilla.org/developers/addon/submit/upload-unlisted', 'addons.mozilla.org'), ', sign in and upload the file for distribution on your own. Then download the signed file it gives you.')),
        h('li', null, `Type about:addons in the address bar. Press the gear, choose Install Add-on From File, and pick the ${x.signed ? '' : 'signed '}file.`)),
      h('div', { class: 'row wrap' }, ready('addon')),
      link('Use a bookmark button instead', () => { addon = false; draw(); })];
  };
  let seen = 0;
  const draw = async () => {
    const how = howFilled(), n = ++seen;
    if (how) return box.replaceChildren(h('p', { class: 'dim small' }, how === 'addon' ? "Bambu Lab's cart opens and the add-on puts all of this in, then says what is sold out. The first time it asks if the list is yours." : touch ? "Bambu Lab's cart opens. There, tap the address bar, type Fill Bambu cart and tap your bookmark. It adds all of this and says what is sold out." : "Bambu Lab's cart opens. There, press your Fill Bambu cart bookmark. It adds all of this and says what is sold out."),
      send, link(how === 'addon' ? 'Set up the add-on again, or use a bookmark' : fox ? 'Set up the bookmark again, or use the Firefox add-on' : 'Set up the bookmark again', () => { setFilled(''); draw(); }));
    let x = null;
    if (addon) try { x = (await api('GET', '/api/apps')).firefox; } catch { /* the bookmark still works */ }
    if (n === seen) box.replaceChildren(...(x ? addonSteps(x) : bookmarkSteps()).filter(Boolean));
  };
  draw();
  return box;
}
/** Order everything: each shop's cart filled where it takes one, otherwise each item's page in turn. You check out on their site. */
async function orderDialog(only) {
  let groups;
  try { ({ groups } = await api('POST', '/api/wants/plan', only ? { ids: only } : {})); } catch (e) { toast(e.message); return; }
  const opened = new Set(), go = openSite;
  const what = g => `${g.items.reduce((a, i) => a + i.count, 0)} ${g.items.reduce((a, i) => a + i.count, 0) === 1 ? 'thing' : 'things'}${g.sum > 0 ? `, about ${paid(g.sum, g.currency)}` : ''}`;
  const lines = g => h('ul', { class: 'small dim olist' }, g.items.map(i => h('li', null, `${i.count}× ${i.name}${i.detail ? `, ${i.detail}` : ''}`)));
  const card = g => {
    const box = h('section', { class: 'ogroup stack' }, h('div', { class: 'row between' }, h('h3', null, g.shop), h('span', { class: 'dim small num' }, what(g))));
    if (g.kind === 'cart' || g.kind === 'amazon') {
      const b = h('button', { class: 'primary', onclick: () => { go(g.url); opened.add(g.shop); b.textContent = `Opened. Open the ${g.shop} cart again`; b.classList.remove('primary'); } }, `Send to the ${g.shop} cart`);
      box.append(lines(g), h('p', { class: 'dim small' }, g.kind === 'amazon' ? 'Amazon asks you to confirm adding them, then you check out there.' : 'Their checkout opens with all of this in the cart.'), b);
    } else if (g.kind === 'pages' || g.kind === 'bambu') {
      // No cart link here: each page opens with the right color and size picked, and you press Add to cart on it.
      let at = 0;
      const rows = g.items.map((i, n) => h('li', { class: 'row between' }, h('span', { class: 'grow' }, `${i.count}× ${i.name}${i.detail ? `, ${i.detail}` : ''}`), h('button', { class: 'small', onclick: () => { go(i.link); mark(n); } }, 'Open')));
      const next = h('button', { class: 'primary' });
      const mark = n => { rows[n].classList.add('done'); at = Math.max(at, n + 1); draw(); };
      const draw = () => { next.hidden = at >= g.items.length; next.textContent = at ? `Open the next one (${at + 1} of ${g.items.length})` : `Open the first one (1 of ${g.items.length})`; if (at >= g.items.length) opened.add(g.shop); };
      next.onclick = () => { go(g.items[at].link); mark(at); };
      draw();
      if (g.kind === 'bambu') {
        next.classList.remove('primary');
        box.append(lines(g), bambuSteps(g, () => opened.add(g.shop)), h('details', { class: 'small' }, h('summary', null, 'One page at a time instead'), h('p', { class: 'dim' }, 'Each page opens with the color and size picked. Press Add to cart there, then come back for the next.'), h('ul', { class: 'olist pages' }, rows), next));
      } else box.append(h('p', { class: 'dim small' }, `${g.shop}'s shop can't take a whole cart from another site, so each page opens with the right color and size picked. Press Add to cart there, then come back for the next. How many to add is shown here.`), h('ul', { class: 'olist pages' }, rows), next);
    } else box.append(lines(g), h('p', { class: 'dim small' }, 'These have no shop page. Add a link to them on the list, or order them yourself.'));
    return box;
  };
  const ids = groups.flatMap(g => g.items.map(i => i.id));
  show(only ? 'Send to the cart' : 'Order everything', h('div', { class: 'stack' }, groups.length ? groups.map(card) : h('p', { class: 'dim' }, 'The shopping list is empty.'),
    groups.length > 0 && h('p', { class: 'dim small' }, 'Nothing is bought in Print Bench: you check the cart and pay on each shop\'s own site, and their price counts.')),
  groups.length > 0 && h('button', { class: 'primary', onclick: act(async () => { await api('POST', '/api/wants/ordered', { ids }); dialog.close(); toast('Moved to On its way.'); }) }, 'I ordered all of it'),
  h('button', { onclick: () => dialog.close() }, 'Close'));
}
function listPanel() {
  const list = app.data.wants.filter(w => w.state === 0), shops = Map.groupBy(list, w => JSON.stringify([w.shop || 'Other', w.store && w.variant ? siteOf(w) : '']));
  return h('section', { class: 'panel', 'aria-label': 'Shopping list' }, h('div', { class: 'row between' }, h('h2', null, 'Shopping list'), h('div', { class: 'row' }, h('button', { onclick: ownDialog }, 'Add something else'), list.length > 0 && h('button', { class: 'primary', onclick: () => orderDialog() }, icon('shop'), 'Order everything'))),
    list.length ? [...shops].map(([k, rows]) => basket(...JSON.parse(k), rows)) : h('p', { class: 'dim' }, 'Empty. Add parts or filament below, or from what is worth ordering.'),
    list.some(w => w.variant) && h('p', { class: 'dim small' }, "The cart opens on the shop's own site with these things in it. You check and pay there, and the price there counts."));
}
/** The tab has to open during the click, or the browser blocks it. */
async function fillCart(ids) {
  const tab = newTab();
  try { const { url } = await api('POST', '/api/wants/cart', { ids }); if (tab) tab.location.href = url; else location.href = url; } catch (x) { tab?.close(); toast(x.message); }
}
function ownDialog() {
  open('Add to the shopping list', [field('What', h('input', { name: 'name', required: true, maxlength: '120', placeholder: 'Isopropyl alcohol' })),
    h('div', { class: 'pair' }, field('Kind', select('kind', [['part', 'Part or something else'], ['spool', 'Filament']], 'part')), field('How many', h('input', { name: 'count', type: 'number', min: '1', max: '99', value: '1', required: true, inputmode: 'numeric' }))),
    h('div', { class: 'pair' }, field('Shop', h('input', { name: 'shop', maxlength: '40', placeholder: 'Optional' })), field('Link', h('input', { name: 'link', type: 'url', maxlength: '500', placeholder: 'https://' })))],
  'Add', d => { const name = d.get('name'), kind = d.get('kind'); return api('POST', '/api/wants', { kind, name, count: +d.get('count'), shop: d.get('shop'), link: d.get('link'), ...(kind === 'spool' && { spool: spoolFrom(name, name, d.get('shop')) }) }); });
}

function trackDialog(w) {
  open(w.name, [field('Tracking link', h('input', { name: 'track', type: 'url', maxlength: '500', value: w.track, placeholder: 'https://' }), "From the shop's email.")], 'Save', d => api('POST', `/api/wants/${w.id}`, { track: d.get('track') }),
    h('button', { type: 'button', onclick: act(async () => { await api('POST', '/api/wants/ordered', { ids: [w.id], on: false }); dialog.close(); }) }, "I didn't order it"));
}
function comingPanel() {
  const list = app.data.wants.filter(w => w.state === 1);
  return list.length > 0 && h('section', { class: 'panel', 'aria-label': 'On its way' }, h('h2', null, 'On its way'), h('ul', { class: 'tapes' }, list.map(w => h('li', { class: 'row want' }, pic(w.pic) || icon('projects'),
    h('div', { class: 'grow' }, h('p', null, h('b', null, `${w.count} × ${w.name}`)), h('p', { class: 'dim small' }, [w.detail, w.shop, `ordered ${day(w.ordered)}`].filter(Boolean).join(' · ')), w.track && h('a', { class: 'small', href: w.track, ...away }, 'Track it')),
    h('div', { class: 'row' }, iconButton('edit', `Tracking for ${w.name}`, () => trackDialog(w), { small: true }), h('button', { class: 'primary', 'aria-label': `${w.name} is here`, onclick: () => hereDialog(w) }, "It's here"))))));
}
function hereDialog(w) {
  const spool = w.kind === 'spool', s = w.spool;
  open("It's here", [h('p', null, spool ? 'It joins your filament list, full and on the shelf.' : 'It is added to your spare parts under Maintenance.'),
    spool && field('Name', h('input', { name: 'name', required: true, maxlength: '60', value: s.label || (w.store ? spoolName(w.name, w.detail, w.shop) : w.name.slice(0, 60)) })),
    spool && h('div', { class: 'pair' }, field('Material', h('input', { name: 'material', required: true, maxlength: '20', value: s.material || 'PLA' })), field('Color', h('input', { name: 'color', type: 'color', value: (s.color || '#888888').toLowerCase() }), !s.color && "The shop didn't say which color this is.")),
    h('div', { class: 'pair' }, field('How many came', h('input', { name: 'count', type: 'number', min: '1', max: String(w.count), value: String(w.count), required: true, inputmode: 'numeric' }), w.count > 1 && 'The rest stays on its way.'),
      spool && field('Each holds (g)', h('input', { name: 'total', type: 'number', min: '1', max: '20000', required: true, value: String(s.total || 1000), inputmode: 'numeric' }))),
    field('Where you put it', h('input', { name: 'place', maxlength: '40', placeholder: 'Optional' })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'keep', checked: true }), h('span', null, spool ? 'Add to my filament' : 'Add to my spare parts'))],
  'Done', async d => {
    await api('POST', `/api/wants/${w.id}/arrived`, { count: +d.get('count'), place: d.get('place'), keep: !!d.get('keep'), ...(spool && { spool: { name: d.get('name'), material: d.get('material'), color: d.get('color'), total: +d.get('total') } }) });
    toast(d.get('keep') ? 'Added.' : 'Noted.');
  });
}
function beforePanel() {
  const list = app.data.wants.filter(w => w.state === 2), known = id => (app.data.stock.some(s => s.id === id) ? id : null);
  return list.length > 0 && h('section', { class: 'panel', 'aria-label': 'Bought before' }, h('details', null, h('summary', null, `Bought before (${list.length})`), h('ul', { class: 'tapes' }, list.map(w => h('li', { class: 'row' },
    h('div', { class: 'grow' }, h('p', null, `${w.count} × ${w.name}`), h('p', { class: 'dim small' }, [w.detail, w.shop, w.price > 0 && `${paid(w.price, w.currency)} each`, `came ${day(w.came)}`].filter(Boolean).join(' · '))),
    h('button', { 'aria-label': `Buy ${w.name} again`, onclick: act(() => add({ ...w, picture: w.pic, stockId: known(w.stock_id), count: 1 })) }, 'Buy again'), iconButton('trash', `Forget ${w.name}`, act(() => api('DELETE', `/api/wants/${w.id}`)), { small: true }))))));
}

// ---- finding things
function partLine(model, [name, slug]) {
  const link = bambuPage(region(), slug), own = app.data.stock.find(s => s.link.endsWith(`/${slug}`));
  return h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', null, name), own && h('p', { class: 'dim small' }, `You have ${own.count}`)), h('a', { class: 'button', href: link, ...away, 'aria-label': `See ${name} at Bambu Lab` }, 'See it'),
    h('button', { 'aria-label': `Add ${name} to the list`, onclick: act(() => add({ kind: 'part', name: own?.name || `${name} (${shortName(model)})`, shop: 'Bambu Lab', link, model, stockId: own?.id })) }, 'Add'));
}
async function search(q) {
  const run = ++state.run;
  Object.assign(state, { q, busy: !!q.trim(), error: '', items: [], quiet: [] }); drawGoods();
  if (!q.trim()) return;
  try { const r = await api('GET', `/api/shop?${new URLSearchParams({ q, store: 'snapmaker' })}`); if (run !== state.run) return; Object.assign(state, r); } catch (e) { if (run !== state.run) return; state.error = e.message; }
  state.busy = false; drawGoods();
}
let goods;
const card = x => h('button', { class: 'card find-card', onclick: () => itemDialog(x) }, x.picture ? h('img', { src: `${x.picture}?width=360`, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }),
  h('span', { class: 'stack' }, h('b', null, x.name), h('span', { class: 'row between' }, h('span', { class: 'num' }, x.price ? `${x.upTo > x.price ? 'from ' : ''}${paid(x.price, x.currency)}` : ''), h('small', { class: 'dim' }, x.available ? x.shop : `${x.shop}, sold out`))));
function drawGoods() {
  if (!goods) return;
  const box = document.querySelector('#shopwords'); if (box && box !== document.activeElement) box.value = state.q;
  goods.replaceChildren(...[state.error ? h('p', { class: 'note' }, state.error) : state.busy ? h('p', { class: 'dim' }, 'Looking…') : state.q.trim() && !state.items.length && h('p', { class: 'dim' }, 'Nothing found. Try fewer or other words.'),
    state.items.length > 0 && h('div', { class: 'grid small world shelf' }, state.items.map(card)), state.quiet.length > 0 && h('p', { class: 'dim small' }, `No answer right now from ${state.quiet.join(', ')}.`)].filter(Boolean));
}
function itemDialog(x) {
  const big = h('img', { class: 'worldpic', src: x.picture ? `${x.picture}?width=800` : '', alt: x.name, referrerpolicy: 'no-referrer', hidden: !x.picture }), box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Looking at colors and sizes…'));
  const count = h('input', { type: 'number', min: '1', max: '99', value: '1', inputmode: 'numeric' }), price = h('b', { class: 'num' });
  let variants = [], chosen = null;
  const put = h('button', { class: 'primary', disabled: true, onclick: act(async () => {
    await add({ kind: 'part', name: x.name, detail: chosen?.name || '', count: +count.value, store: chosen ? x.store : '', shop: x.shop, variant: chosen?.id || '', link: chosen ? `${x.link}?variant=${chosen.id}` : x.link,
      picture: chosen?.picture || x.picture, price: chosen?.price ?? x.price, currency: x.currency });
    dialog.close();
  }) }, 'Add to list');
  const pick = v => { chosen = v || null; price.textContent = paid(v?.price ?? x.price, x.currency) || 'On its page'; if (v?.picture) { big.src = `${v.picture}?width=800`; big.hidden = false; } };
  const draw = note => {
    // Start with what matched the search, then with the first one they have.
    const first = variants.find(v => v.available && v.id === x.fits[0]?.id) || variants.find(v => v.available) || variants[0];
    const choice = h('select', { name: 'variant', onchange: e => pick(variants.find(v => v.id === e.target.value)) }, variants.map(v => h('option', { value: v.id }, [v.name || x.name, v.price !== variants[0].price && paid(v.price, x.currency), !v.available && 'sold out'].filter(Boolean).join(', '))));
    if (first) choice.value = first.id;
    pick(first);
    box.replaceChildren(...[note && h('p', { class: 'note' }, note), (variants.length > 1 || first?.name) && field('Color, size or type', choice), h('div', { class: 'pair' }, field('How many', count), h('div', { class: 'field' }, 'Price each', h('p', { class: 'cost' }, price)))].filter(Boolean));
    put.disabled = false;
  };
  show(x.name, h('div', { class: 'stack' }, big, h('p', { class: 'dim small' }, x.shop), box), h('button', { onclick: () => dialog.close() }, 'Close'), h('a', { class: 'button', href: x.link, ...away }, 'See it there'), put);
  api('GET', `/api/shop/item?${new URLSearchParams({ store: x.store, handle: x.handle })}`).then(r => { variants = r.variants; draw(); },
    e => { variants = x.fits; draw(`${e.message} ${variants.length ? 'Until then, only what matches your search is listed.' : 'You can add it now and choose the color on its page.'}`); });
}
function partsPanel() {
  const tabs = [...new Set(app.data.printers.map(p => p.model))].map(m => [m, shortName(m)]);
  if (!tabs.length) return null;
  if (!tabs.some(([k]) => k === state.tab)) state.tab = tabs[0][0];
  const body = h('div', { class: 'stack' }), bar = h('div', { class: 'pills', role: 'group', 'aria-label': 'Printer' }, tabs.map(([k, label]) => h('button', { 'data-k': k, onclick: () => { state.tab = k; fill(); } }, label)));
  const fill = () => {
    const k = state.tab; goods = null;
    for (const b of bar.children) b.setAttribute('aria-pressed', b.dataset.k === k ? 'true' : 'false');
    if (k === 'u1') {
      goods = h('div', { class: 'stack' });
      body.replaceChildren(h('form', { class: 'row', onsubmit: e => { e.preventDefault(); const q = e.target.elements.q.value; search(/\bu1\b/i.test(q) ? q : `${q} U1`); } }, h('input', { id: 'shopwords', class: 'grow', type: 'search', name: 'q', value: state.q, placeholder: 'Parts for the U1', 'aria-label': 'Parts for the U1', maxlength: '80', autocomplete: 'off' }), h('button', { class: 'primary' }, 'Search')),
        h('div', { class: 'pills' }, U1.map(w => h('button', { onclick: () => search(`${w} U1`) }, w))), goods, h('p', { class: 'dim small' }, "From Snapmaker's own shop."));
      if (state.q) drawGoods(); else search('U1');
    } else body.replaceChildren(h('ul', { class: 'tapes cols' }, (PARTS[k] || []).map(x => partLine(k, x))), h('p', { class: 'dim small' }, `These open Bambu Lab's shop. Check there that a part fits your ${shortName(k)} before you order. `, h('a', { href: bambuSearch(region(), shortName(k)), ...away }, `Everything for the ${shortName(k)}`)));
  };
  fill();
  return h('section', { class: 'panel', 'aria-label': 'Parts' }, h('h2', null, 'Parts'), tabs.length > 1 && bar, body);
}
const regionPick = () => select('region', REGIONS, region(), { 'aria-label': 'Where you buy', class: 'bytag', onchange: async e => {
  const el = e.target; state.items = []; state.q = '';
  try { await api('POST', '/api/prefs', { region: el.value }); el.blur(); app.render(true); } catch (x) { el.value = region(); toast(x.message); }
} });
/** Where things stand: what is on the list, on its way, and what was ordered lately. */
function shopTiles() {
  const d = app.data, list = d.wants.filter(w => w.state === 0), coming = d.wants.filter(w => w.state === 1), sp = d.spend || {};
  const total = list.every(w => w.price > 0) && list.length ? list.reduce((a, w) => a + w.price * w.count, 0) : 0;
  const tile = (ic, label, value, note) => h('div', { class: 'stile' }, h('span', { class: 'sticon' }, icon(ic)), h('div', null, h('p', { class: 'dim small' }, label), h('p', { class: 'value num' }, value), note && h('p', { class: 'dim small' }, note)));
  return h('div', { class: 'stiles' },
    tile('shop', 'On the list', `${list.reduce((a, w) => a + w.count, 0)}`, total ? `about ${paid(total, list[0].currency)}` : list.length ? 'Order everything in one go' : 'Nothing yet'),
    tile('truck', 'On its way', `${coming.reduce((a, w) => a + w.count, 0)}`, coming.length ? 'Mark them as they come in' : ''),
    tile('coin', 'Ordered this month', sp.month ? paid(sp.month, sp.currency) : '—', sp.monthKg ? `${sp.monthKg} kg of filament` : ''),
    tile('stats', 'This year', sp.year ? paid(sp.year, sp.currency) : '—', sp.year ? [sp.filament > 0 && `${paid(sp.filament, sp.currency)} filament`, sp.parts > 0 && `${paid(sp.parts, sp.currency)} parts`].filter(Boolean).join(', ') : ''));
}
export function shopPage() {
  return [shopTiles(), h('div', { class: 'halves' }, needPanel(), h('div', { class: 'stack' }, listPanel(), comingPanel())), dealsPanel(), goodsPanel(regionPick()), partsPanel(), beforePanel()].filter(Boolean);
}
