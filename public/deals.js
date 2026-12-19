// Deals on the shop page: your brands side by side, every offer ranked, coupons and bulk prices, and each filament you want at every store.
// Amazon prices come from what you saved, or from Claude looking them up when you gave Print Bench an API key.
import { h, api, act, open, dialog, toast, field, select } from './ui.js';
import { app, icon } from './common.js';
import { paid, away, amazonSearch, small } from './goods.js';

const state = { data: null, key: '', error: '', run: 0 };
const FROM = { hunt: 'Looking out', list: 'On your list', watch: 'Following', low: 'Running low' };
const plain = c => String(c || '').replace(/\s*\(\d{3,}\)/g, '');
const weight = g => (g >= 1000 ? `${g / 1000} kg` : `${g} g`);
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }); };
const keyOf = () => { const d = app.data; return JSON.stringify([d.goods.at, d.goods.quick, d.goods.busy, d.goods.done > 0, d.ai, d.wants.filter(w => w.state === 0).map(w => w.id), d.spools.map(s => [s.id, s.remaining <= d.prefs.lowSpool])]); };
let box;
const top = { group: '', type: '', brand: '', sort: '', pack: false, bulk: false, all: false, every: false };

async function load() {
  const run = ++state.run; state.key = keyOf();
  try { const r = await api('GET', '/api/deals'); if (run !== state.run) return; Object.assign(state, { data: r, error: '' }); } catch (e) { if (run !== state.run) return; state.error = e.message; }
  draw();
}
const reload = () => { state.key = ''; load(); };

function badges(o, t) {
  return [o.ratings > 0 && h('span', { class: 'pill', title: `${o.rating} out of 5 stars from ${o.ratings.toLocaleString()} ratings` }, `★ ${o.rating.toFixed(1)} (${o.ratings >= 1000 ? `${(o.ratings / 1000).toFixed(1)}k` : o.ratings})`), o.off > 0 && h('span', { class: 'pill good' }, `${o.off}% off`), o.coupon && h('span', { class: 'pill good' }, o.coupon), o.bulk && h('span', { class: 'pill', title: `${o.bulk.from} rolls or more: ${o.bulk.fromOff}% off` }, `${paid(o.bulk.each, o.currency)} each for ${o.bulk.rolls}`), o.lowest && h('span', { class: 'pill good' }, 'Lowest in 90 days'), o.drop > 0 && h('span', { class: 'pill good' }, `${paid(o.drop, o.currency)} less than before`),
    t?.under && h('span', { class: 'pill good' }, `Under your ${paid(t.most, o.currency)}/kg`), o.origin === 'ai' && h('span', { class: 'pill', title: 'Found by the AI. Check it before you buy.' }, `AI, ${ago(o.seen)}`), !o.available && h('span', { class: 'pill warn' }, 'Sold out')].filter(Boolean);
}
const want = o => act(async () => { await api('POST', '/api/goods/want', { shop: o.shop, sku: o.sku, count: 1 }); toast(`${o.name}${o.color ? ` ${plain(o.color)}` : ''} is on the shopping list.`); });
const offerLine = (o, t) => h('li', { class: 'row deal' }, o.hex ? h('span', { class: 'dot', color: o.hex }) : icon('filament'),
  h('div', { class: 'grow' }, h('p', null, h('b', null, o.store), ' ', `${o.name}${o.color ? `, ${plain(o.color)}` : ''}`), h('p', { class: 'dim small' }, [weight(o.size), o.form === 'refill' && 'refill'].filter(Boolean).join(', '), ' ', badges(o, t))),
  h('div', { class: 'stack end' }, h('b', { class: 'num' }, paid(o.price, o.currency)), h('small', { class: 'dim num' }, `${paid(o.each, o.currency)}/kg`)),
  h('a', { class: 'button', href: o.link, ...away, 'aria-label': `Open ${o.name} at ${o.store}` }, 'Open'), h('button', { class: 'primary', 'aria-label': `Add ${o.name} to the list`, onclick: want(o) }, 'Add'));

function targetCard(t) {
  const best = t.best, rest = t.offers.filter(o => o !== best && !(best && o.sku === best.sku && o.shop === best.shop));
  return h('li', { class: 'card stack deal-card' },
    h('div', { class: 'row' }, h('span', { class: 'dot', color: t.hex || '#8E9089' }), h('b', { class: 'grow' }, t.title), t.from.map(f => h('span', { class: 'pill' }, FROM[f])),
      t.hunt && h('button', { class: 'link', 'aria-label': `Change ${t.title}`, onclick: () => huntDialog(t) }, 'Change')),
    best ? h('ul', { class: 'tapes' }, offerLine(best, t)) : h('p', { class: 'dim small' }, t.offers.length ? 'Sold out everywhere right now.' : 'Not found at any store that can be read. ', h('a', { href: amazonSearch(t.title), ...away }, 'Search Amazon')),
    rest.length > 0 && h('details', null, h('summary', { class: 'small' }, `${rest.length} more at ${[...new Set(rest.map(o => o.store))].join(', ')}`), h('ul', { class: 'tapes' }, rest.map(o => offerLine(o)))),
    !t.shops.includes('amazon') && best && h('p', { class: 'dim small' }, 'No Amazon price yet. ', h('a', { href: amazonSearch(t.title), ...away }, 'Search Amazon'), state.data.ai.ready ? ' or let the AI look.' : '.'));
}

/** A color for each group of filament and each maker, so a row is known at a glance. Names always stand next to it. */
export const HUES = { PLA: '#22a06b', PETG: '#3d8bfd', TPU: '#e0559a', 'CF nylon': '#8b5cf6', Nylon: '#a98bf7', ABS: '#e8710a', ASA: '#d19a00', PC: '#0ea5b7', PET: '#14b8a6', PPS: '#e5484d', Support: '#7c8797', Other: '#7c8797' };
const MAKER = { 'Bambu Lab': '#22a06b', Polymaker: '#0ea5b7', MarsWork: '#e8603c' }, ORDER = Object.keys(HUES);
const groupsOf = d => ORDER.filter(g => d.top.some(x => x.group === g) || d.table.some(t => t.group === g));
const pick = next => { Object.assign(top, { all: false }, next); draw(); };
const chip = (on, label, hue, press) => h('button', { class: 'hue', color: hue || 'var(--mark)', 'aria-pressed': on ? 'true' : 'false', onclick: press }, hue && h('span', { class: 'dot', color: hue }), label);

/** What to look at: a group, then its types (TPU by hardness, carbon fiber nylon by grade). */
function kindBar(d) {
  const groups = groupsOf(d), types = [...new Set(d.table.concat(d.top).filter(x => x.group === top.group).map(x => x.type))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (top.group && !groups.includes(top.group)) Object.assign(top, { group: '', type: '' });
  return h('div', { class: 'stack tightest' }, h('div', { class: 'hues', role: 'group', 'aria-label': 'Filament' }, chip(!top.group, 'All filament', '', () => pick({ group: '', type: '' })), groups.map(g => chip(top.group === g, g, HUES[g], () => pick({ group: top.group === g ? '' : g, type: '' })))),
    top.group && types.length > 1 && h('div', { class: 'hues sub', role: 'group', 'aria-label': `Types of ${top.group}` }, chip(!top.type, `Every ${top.group}`, '', () => pick({ type: '' })), types.map(t => chip(top.type === t, t, '', () => pick({ type: top.type === t ? '' : t })))));
}
/** The best price of each maker for every type, whatever store has it. */
function compare(d) {
  const brands = d.brands.filter(b => d.table.some(t => t.cells[b])), value = c => c[top.bulk ? 'low' : 'each'];
  if (!brands.length) return null;
  const rows = d.table.filter(t => (!top.group || t.group === top.group) && (!top.type || t.type === top.type)).sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || a.type.localeCompare(b.type, undefined, { numeric: true }));
  const short = rows.filter(t => t.group === 'TPU' || t.group === 'CF nylon' || Object.values(t.cells).filter(c => c.available).length > 1), shown = top.group || top.every || !short.length ? rows : short;
  if (!rows.length) return null;
  return h('div', { class: 'stack' }, h('div', { class: 'row between wrap' }, h('h3', null, 'Your brands side by side'), h('p', { class: 'dim small' }, 'Lowest price per kg at any store')),
    h('div', { class: 'cmpwrap' }, h('table', { class: 'cmp' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Filament'), brands.map(b => h('th', { scope: 'col' }, h('span', { class: 'dot', color: MAKER[b] || '#7c8797' }), b)))),
      h('tbody', null, shown.map(t => {
        const best = Math.min(...brands.map(b => (t.cells[b]?.available ? value(t.cells[b]) : Infinity)));
        return h('tr', null, h('th', { scope: 'row' }, h('span', { class: 'bar', color: HUES[t.group] }), t.type), brands.map(b => {
          const c = t.cells[b]; if (!c) return h('td', { class: 'dim' }, '–');
          const win = c.available && value(c) === best && brands.filter(x => t.cells[x]?.available).length > 1;
          return h('td', { class: win ? 'win' : c.available ? '' : 'out' }, h('a', { href: c.link, ...away, title: `${b} ${t.type} at ${c.store}` }, h('b', { class: 'num' }, paid(value(c), c.currency)), h('small', null, c.available ? [c.store, top.bulk && c.low < c.each && 'bulk price', c.form === 'refill' && 'refill', c.wide && '2.85 mm', c.size !== 1000 && weight(c.size), c.stores > 1 && `${c.stores} stores`].filter(Boolean).join(' · ') : `Sold out · ${c.store}`)));
        }));
      })))),
    !top.group && short.length > 0 && rows.length > short.length && h('div', null, h('button', { class: 'link', onclick: () => { top.every = !top.every; draw(); } }, top.every ? 'Show fewer types' : `Show all ${rows.length} types`)));
}
/** Every offer, best deal first: how far it is under what that type usually costs. Or simply by price. */
function topList(d) {
  const by = top.bulk ? 'low' : 'each', cut = x => (x.typical ? Math.round((1 - x[by] / x.typical) * 100) : 0), score = x => (x.typical ? 1 - x[by] / x.typical : x.off / 200);
  const rows = d.top.filter(x => (!top.group || x.group === top.group) && (!top.type || x.type === top.type) && (top.brand === 'any' || (top.brand ? x.brand === top.brand : x.mine)) && (!top.pack || x.pack) && (x.available || top.group)).sort((a, b) => b.available - a.available || (top.sort === 'price' ? 0 : score(b) - score(a)) || a[by] - b[by]), shown = rows.slice(0, top.all ? 60 : 12);
  const flag = (key, text, title) => h('button', { class: 'small', title, 'aria-pressed': top[key] ? 'true' : 'false', onclick: () => pick({ [key]: !top[key] }) }, text);
  return h('div', { class: 'stack' }, h('div', { class: 'row between wrap' }, h('h3', null, top.sort === 'price' ? 'Cheapest first' : 'Best deals, ranked'), h('div', { class: 'row wrap tight' },
      select('brand', [['', 'My brands'], ...d.brands.map(b => [b, b]), ['any', 'Any brand']], top.brand, { 'aria-label': 'Brand', class: 'bytag', onchange: e => pick({ brand: e.target.value }) }), select('sort', [['', 'Best deal'], ['price', 'Cheapest per kg']], top.sort, { 'aria-label': 'Order', class: 'bytag', onchange: e => pick({ sort: e.target.value }) }),
      flag('pack', 'Packs and bundles'), flag('bulk', 'Count bulk discounts', 'Use what a roll costs when you buy enough for the biggest discount'))),
    rows.length ? h('ol', { class: 'bestlist' }, shown.map((x, i) => h('li', { class: `row${x.available ? '' : ' gone'}`, color: HUES[x.group] }, h('span', { class: `place p${x.available ? i + 1 : 0}` }, i + 1),
      h('b', { class: 'num per' }, paid(x[by], x.currency), h('small', { class: 'dim' }, '/kg')),
      h('div', { class: 'grow' }, h('p', { class: 'clip', title: x.name }, x.name), h('p', { class: 'dim small' }, h('span', { class: 'pill sort', color: HUES[x.group] }, x.type), ' ', [x.store, x.colors > 1 ? `${x.colors} colors` : plain(x.color), weight(x.size), x.form === 'refill' && 'refill, no spool', x.wide && '2.85 mm, needs that hotend'].filter(Boolean).join(' · '), ' ', cut(x) >= 3 && h('span', { class: 'pill good', title: `${x.type} usually costs about ${paid(x.typical, x.currency)} a kilogram at these stores` }, `${cut(x)}% under usual`), ' ', badges(x)),
        x.dots.length > 1 && h('p', { class: 'bestdots', 'aria-hidden': 'true' }, x.dots.map(c => h('span', { class: 'dot', color: c })))),
      h('span', { class: 'num' }, paid(x.price, x.currency)), h('a', { class: 'button small', href: x.link, ...away, 'aria-label': `Open ${x.name} at ${x.store}` }, 'Open'), x.colors === 1 && h('button', { class: 'small', 'aria-label': `Add ${x.name} to the list`, onclick: want(x) }, 'Add'))))
      : h('p', { class: 'dim' }, app.data.goods.busy ? 'The shops are being read. This takes a couple of minutes the first time.' : 'Nothing like that is known right now.'),
    rows.length > 12 && h('div', null, h('button', { class: 'link', onclick: () => { top.all = !top.all; draw(); } }, top.all ? 'Show fewer' : `Show more (${Math.min(60, rows.length) - 12})`)));
}
/** Coupon codes, bulk prices and sales for a whole shop. */
const promoList = d => d.promos.length > 0 && h('div', { class: 'stack' }, h('h3', null, 'Coupons, bulk prices and bundles'), h('ul', { class: 'promos' }, d.promos.map(p => h('li', { class: 'stack' },
  h('p', { class: 'dim small' }, p.store, p.ends && ` · until ${new Date(`${p.ends}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`, p.origin === 'ai' && ` · AI, ${ago(p.at)}`), h('b', null, p.title), p.detail && h('p', { class: 'small' }, p.detail),
  h('div', { class: 'row wrap' }, p.code && h('button', { class: 'small', title: 'Copy the code', onclick: async () => { try { await navigator.clipboard.writeText(p.code); toast('Code copied.'); } catch { toast(`The code is ${p.code}`); } } }, h('code', null, p.code), ' Copy'), h('a', { class: 'button small', href: p.link, ...away }, 'Open shop'))))));

function aiBar(ai) {
  const owner = app.me?.admin, cost = ai.last ? `, about ${paid(ai.last, 'USD')} that time (${paid(ai.spent, 'USD')} so far)` : '';
  if (!ai.ready) return h('div', { class: 'row note-row' }, icon('search'), h('p', { class: 'grow dim small' }, 'Amazon has no price list Print Bench may read. With an Anthropic API key, Claude can look up your brands on Amazon and at Micro Center, MatterHackers, Walmart, Best Buy, Newegg and Target, and find coupons. One look costs roughly 50 US cents to 2 dollars.'),
    owner ? h('button', { onclick: aiDialog }, 'Set up AI') : h('small', { class: 'dim' }, 'The owner can set this up on the PC.'));
  return h('div', { class: 'row note-row' }, icon('search'), h('p', { class: 'grow small' }, ai.busy ? h('b', null, 'Claude is looking on Amazon, at the other stores and for coupons. This takes several minutes, and prices show up as it goes.')
    : [ai.at ? `AI looked ${ago(ai.at)}${ai.found !== null ? `, ${ai.found} ${ai.found === 1 ? 'price' : 'prices'} found` : ''}${cost}.` : ai.daily ? 'The AI has not looked yet. Its first look starts within the hour, or press the button.' : 'The AI has not looked yet.', ai.at && ai.daily ? ` Looks again every ${ai.every === 24 ? 'day' : `${ai.every} hours`}.` : '', ai.daily && ai.month + ai.last > ai.cap && h('b', null, ` Paused: this month's limit of ${paid(ai.cap, 'USD')} is reached.`), ai.note && h('span', { class: 'note' }, ` ${ai.note}`)]),
    h('button', { class: 'primary', disabled: ai.busy, onclick: act(async () => { await api('POST', '/api/ai/look', {}); toast('Claude is looking up prices and coupons.'); }) }, 'Look now'),
    owner && h('button', { class: 'link', onclick: aiDialog }, 'AI settings'));
}

function draw() {
  if (!box) return;
  const d = state.data;
  if (!d) return box.replaceChildren(h('p', { class: state.error ? 'note' : 'dim' }, state.error || 'Looking…'));
  const sales = d.sales.length > 0 && h('div', { class: 'stack' }, h('h3', null, d.mine.length ? `On sale now in ${d.mine.slice(0, 4).join(', ')}` : 'On sale now'),
    h('div', { class: 'grid small world shelf' }, d.sales.map(s => h('a', { class: 'card find-card', href: s.link, ...away }, s.picture ? h('img', { src: small(s.picture, 360), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }, icon('filament')),
      h('span', { class: 'stack' }, h('b', null, s.name), h('span', { class: 'row between' }, h('span', { class: 'num' }, paid(s.price, s.currency), ' ', h('s', { class: 'dim small' }, paid(s.full, s.currency))), h('span', { class: 'pill good' }, `${s.off}% off`)),
        h('small', { class: 'dim' }, `${s.store}${s.color ? `, ${plain(s.color)}` : ''} · ${paid(s.each, s.currency)}/kg`))))));
  box.replaceChildren(...[aiBar(d.ai), state.error && h('p', { class: 'note' }, state.error), kindBar(d), compare(d), topList(d), promoList(d), h('h3', null, 'The filament you want'),
    d.targets.length ? h('ul', { class: 'grid deals' }, d.targets.map(targetCard))
      : h('p', { class: 'dim' }, 'Nothing to compare yet. Look out for a filament, put one on the shopping list, or follow a price, and it is compared here at every store.'),
    sales].filter(Boolean));
}

export function dealsPanel() {
  box = h('div', { class: 'stack' });
  if (state.key !== keyOf()) load(); else draw();
  return h('section', { class: 'panel', id: 'deals', 'aria-label': 'Deals' }, h('div', { class: 'row between' }, h('h2', null, 'Filament deals'), h('button', { onclick: () => huntDialog() }, 'Look out for a filament')), box,
    h('p', { class: 'dim small' }, 'Compared by what a kilogram costs. Polymaker, MarsWork and five US resellers are read every hour, Bambu Lab every 6 hours. "Usual" is the middle price of all offers for that type. Shipping and tax are not in these prices. Each morning a summary of the best prices goes out as a "Daily filament prices" alert (turn it on for your phone, texts or other services in Settings). You also get an alert when something you look out for is at or under your price.'));
}

function huntDialog(t) {
  const most = h('input', { name: 'most', type: 'number', min: '0', max: '1000', step: 'any', inputmode: 'decimal', value: t?.most ? String(t.most) : '', placeholder: 'Optional' });
  if (t) return open(t.title, [field('Tell me when a kilogram costs at most', most, 'Leave empty for no alert.')], 'Save', async d => { await api('POST', `/api/hunts/${t.hunt}`, { most: +d.get('most') || 0 }); reload(); },
    h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('DELETE', `/api/hunts/${t.hunt}`); dialog.close(); reload(); }) }, 'Stop looking out'));
  open('Look out for a filament', [field('Filament', h('input', { name: 'text', required: true, maxlength: '80', placeholder: 'PLA Matte Charcoal Black', autocomplete: 'off' }), 'Material, finish and color. Any brand at any store counts.'),
    field('Tell me when a kilogram costs at most', most, 'Optional.')], 'Look out', async d => { await api('POST', '/api/hunts', { text: d.get('text'), most: +d.get('most') || 0 }); reload(); });
}

function aiDialog() {
  const ai = state.data?.ai || app.data.ai;
  open('AI for prices and prints', [h('p', { class: 'dim small' }, 'Claude (Anthropic) searches Amazon\'s listings, price trackers and six big US stores for your brands and the filaments under Deals, looks for coupons and bulk prices in the makers\' shops, and looks at failed prints to say what to change. Your key stays on this server and is never shown again. Anthropic bills your account for each look; this page shows roughly what each one cost.'),
    field('Anthropic API key', h('input', { name: 'key', type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: '300', placeholder: ai.own ? 'Saved. Type a new one to replace it.' : 'sk-ant-…' }), 'Make one at platform.claude.com under API keys.'),
    field('Brands to look for first', h('input', { name: 'brands', maxlength: '400', value: (ai.brands || []).join(', '), placeholder: 'Bambu Lab, Polymaker, MarsWork' }), 'Separated by commas. Others are found too. Only listings with 4.3 stars or more from at least 100 ratings are asked for, and anything seen under 4 stars is never kept. When no rating can be seen, only these brands are kept.'),
    h('label', { class: 'check' }, h('input', { name: 'daily', type: 'checkbox', checked: ai.daily || !ai.own }), h('span', null, 'Look for prices and coupons by itself')),
    field('How often', select('every', [['24', 'Once a day'], ['12', 'Every 12 hours'], ['6', 'Every 6 hours'], ['3', 'Every 3 hours']], String(ai.every || 24)), 'Each look is billed, so every 6 hours costs about four times as much as once a day.'),
    field('Stop by itself after this much in a month (US dollars)', h('input', { name: 'cap', type: 'number', min: '1', max: '1000', step: '1', inputmode: 'numeric', value: String(ai.cap || 20), required: true }), `${paid(ai.month, 'USD') || '$0.00'} this month so far. "Look now" always works. Prices from the shops themselves stay free.`),
    h('label', { class: 'check' }, h('input', { name: 'tips', type: 'checkbox', checked: ai.tips }), h('span', null, 'After a failed print, ask the AI why and send its advice as an alert (about 2 to 8 cents each, at most 10 a day)')),
    h('label', { class: 'check' }, h('input', { name: 'slicefix', type: 'checkbox', checked: ai.slicefix }), h('span', null, 'When a model can\'t be sliced, let Claude change the settings and try again (a few cents each, at most 20 tries a day)'))],
  'Save', async d => { if (d.get('key')) await api('POST', '/api/ai/key', { key: d.get('key') }); await api('POST', '/api/ai/brands', { brands: d.get('brands') }); await api('POST', '/api/ai/daily', { on: d.get('daily') === 'on', every: +d.get('every'), cap: +d.get('cap') }); await api('POST', '/api/ai/tips', { on: d.get('tips') === 'on' }); await api('POST', '/api/ai/slicefix', { on: d.get('slicefix') === 'on' }); toast('Saved.'); },
  ai.own && h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('POST', '/api/ai/key', { key: '' }); dialog.close(); toast('The key is removed.'); }) }, 'Remove the key'));
}
