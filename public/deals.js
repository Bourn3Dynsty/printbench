// Deals on the shop page: each filament you want, at Bambu Lab, Polymaker and Amazon, cheapest kilogram first.
// Amazon prices come from what you saved, or from Claude looking them up when you gave Print Bench an API key.
import { h, api, act, open, dialog, toast, field } from './ui.js';
import { app, icon } from './common.js';
import { paid, away, amazonSearch, small } from './goods.js';

const state = { data: null, key: '', error: '', run: 0 };
const FROM = { hunt: 'Looking out', list: 'On your list', watch: 'Following', low: 'Running low' };
const plain = c => String(c || '').replace(/\s*\(\d{3,}\)/g, '');
const weight = g => (g >= 1000 ? `${g / 1000} kg` : `${g} g`);
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }); };
const keyOf = () => { const d = app.data; return JSON.stringify([d.goods.at, d.ai, d.wants.filter(w => w.state === 0).map(w => w.id), d.spools.map(s => [s.id, s.remaining <= d.prefs.lowSpool])]); };
let box;

async function load() {
  const run = ++state.run; state.key = keyOf();
  try { const r = await api('GET', '/api/deals'); if (run !== state.run) return; Object.assign(state, { data: r, error: '' }); } catch (e) { if (run !== state.run) return; state.error = e.message; }
  draw();
}
const reload = () => { state.key = ''; load(); };

function badges(o, t) {
  return [o.ratings > 0 && h('span', { class: 'pill', title: `${o.rating} out of 5 stars from ${o.ratings.toLocaleString()} ratings on Amazon` }, `★ ${o.rating.toFixed(1)} (${o.ratings >= 1000 ? `${(o.ratings / 1000).toFixed(1)}k` : o.ratings})`), o.off > 0 && h('span', { class: 'pill good' }, `${o.off}% off`), o.lowest && h('span', { class: 'pill good' }, 'Lowest in 90 days'), o.drop > 0 && h('span', { class: 'pill good' }, `${paid(o.drop, o.currency)} less than before`),
    t?.under && h('span', { class: 'pill good' }, `Under your ${paid(t.most, o.currency)}/kg`), o.origin === 'ai' && h('span', { class: 'pill', title: 'Claude read this price on Amazon. Check it there before you buy.' }, `AI, ${ago(o.seen)}`), !o.available && h('span', { class: 'pill warn' }, 'Sold out')].filter(Boolean);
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
    best ? h('ul', { class: 'tapes' }, offerLine(best, t)) : h('p', { class: 'dim small' }, t.offers.length ? 'Sold out everywhere right now.' : 'Not found at Bambu Lab or Polymaker. ', h('a', { href: amazonSearch(t.title), ...away }, 'Search Amazon')),
    rest.length > 0 && h('details', null, h('summary', { class: 'small' }, `${rest.length} more at ${[...new Set(rest.map(o => o.store))].join(', ')}`), h('ul', { class: 'tapes' }, rest.map(o => offerLine(o)))),
    !t.shops.includes('amazon') && best && h('p', { class: 'dim small' }, 'No Amazon price yet. ', h('a', { href: amazonSearch(t.title), ...away }, 'Search Amazon'), state.data.ai.ready ? ' or let the AI look.' : '.'));
}

function aiBar(ai) {
  const owner = app.me?.admin, cost = ai.last ? `, about ${paid(ai.last, 'USD')} that time (${paid(ai.spent, 'USD')} so far)` : '';
  if (!ai.ready) return h('div', { class: 'row note-row' }, icon('search'), h('p', { class: 'grow dim small' }, 'Amazon has no price list Print Bench may read. With an Anthropic API key, Claude can look up today\'s Amazon prices for everything here, using web search on Amazon only. One look costs roughly 10 to 40 US cents.'),
    owner ? h('button', { onclick: aiDialog }, 'Set up AI') : h('small', { class: 'dim' }, 'The owner can set this up on the PC.'));
  return h('div', { class: 'row note-row' }, icon('search'), h('p', { class: 'grow small' }, ai.busy ? h('b', null, `Claude is looking on ${ai.site}. This takes a minute or two.`)
    : [ai.at ? `Amazon looked at ${ago(ai.at)}${ai.found !== null ? `, ${ai.found} ${ai.found === 1 ? 'price' : 'prices'} found` : ''}${cost}.` : 'Amazon not looked at yet.', ai.daily ? ' Looks again every day.' : '', ai.note && h('span', { class: 'note' }, ` ${ai.note}`)]),
    h('button', { class: 'primary', disabled: ai.busy || !state.data.targets.length, onclick: act(async () => { await api('POST', '/api/ai/look', {}); toast('Claude is looking up Amazon prices.'); }) }, 'Look on Amazon now'),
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
  box.replaceChildren(...[aiBar(d.ai), state.error && h('p', { class: 'note' }, state.error),
    d.targets.length ? h('ul', { class: 'grid deals' }, d.targets.map(targetCard))
      : h('p', { class: 'dim' }, 'Nothing to compare yet. Look out for a filament, put one on the shopping list, or follow a price, and it is compared here at Bambu Lab, Polymaker and Amazon.'),
    sales].filter(Boolean));
}

export function dealsPanel() {
  box = h('div', { class: 'stack' });
  if (state.key !== keyOf()) load(); else draw();
  return h('section', { class: 'panel', id: 'deals', 'aria-label': 'Deals' }, h('div', { class: 'row between' }, h('h2', null, 'Deals on what you want'), h('button', { onclick: () => huntDialog() }, 'Look out for a filament')), box,
    h('p', { class: 'dim small' }, 'Compared by what a kilogram costs. Bambu Lab and Polymaker prices are read from their shops every day, and each morning a summary of the best prices goes out as a "Daily filament prices" alert (turn it on for your phone, texts or other services in Settings). You also get an alert when something you look out for is at or under your price.'));
}

function huntDialog(t) {
  const most = h('input', { name: 'most', type: 'number', min: '0', max: '1000', step: 'any', inputmode: 'decimal', value: t?.most ? String(t.most) : '', placeholder: 'Optional' });
  if (t) return open(t.title, [field('Tell me when a kilogram costs at most', most, 'Leave empty for no alert.')], 'Save', async d => { await api('POST', `/api/hunts/${t.hunt}`, { most: +d.get('most') || 0 }); reload(); },
    h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('DELETE', `/api/hunts/${t.hunt}`); dialog.close(); reload(); }) }, 'Stop looking out'));
  open('Look out for a filament', [field('Filament', h('input', { name: 'text', required: true, maxlength: '80', placeholder: 'PLA Matte Charcoal Black', autocomplete: 'off' }), 'Material, finish and color. Any brand at Bambu Lab, Polymaker and Amazon counts.'),
    field('Tell me when a kilogram costs at most', most, 'Optional.')], 'Look out', async d => { await api('POST', '/api/hunts', { text: d.get('text'), most: +d.get('most') || 0 }); reload(); });
}

function aiDialog() {
  const ai = state.data?.ai || app.data.ai;
  open('AI for prices and prints', [h('p', { class: 'dim small' }, 'Claude (Anthropic) searches Amazon for the filaments under Deals and reads their prices, and looks at failed prints to say what to change. Your key stays on this server and is never shown again. Anthropic bills your account for each look; this page shows roughly what each one cost.'),
    field('Anthropic API key', h('input', { name: 'key', type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: '300', placeholder: ai.own ? 'Saved. Type a new one to replace it.' : 'sk-ant-…' }), 'Make one at platform.claude.com under API keys.'),
    field('Brands to look for first', h('input', { name: 'brands', maxlength: '400', value: (ai.brands || []).join(', '), placeholder: 'Bambu Lab, Polymaker, MarsWork' }), 'Separated by commas. Others are found too. Only listings with 4.3 stars or more from at least 100 ratings are asked for, and anything under 4 stars is never kept.'),
    h('label', { class: 'check' }, h('input', { name: 'daily', type: 'checkbox', checked: ai.daily || !ai.own }), h('span', null, 'Look on Amazon every morning, before the daily price summary')),
    h('label', { class: 'check' }, h('input', { name: 'tips', type: 'checkbox', checked: ai.tips }), h('span', null, 'After a failed print, ask the AI why and send its advice as an alert (about 2 to 8 cents each, at most 10 a day)'))],
  'Save', async d => { if (d.get('key')) await api('POST', '/api/ai/key', { key: d.get('key') }); await api('POST', '/api/ai/brands', { brands: d.get('brands') }); await api('POST', '/api/ai/daily', { on: d.get('daily') === 'on' }); await api('POST', '/api/ai/tips', { on: d.get('tips') === 'on' }); toast('Saved.'); },
  ai.own && h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('POST', '/api/ai/key', { key: '' }); dialog.close(); toast('The key is removed.'); }) }, 'Remove the key'));
}
