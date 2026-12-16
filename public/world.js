// MakerWorld inside Print Bench: look through it, read about a model, then fetch the file on their site with your own sign-in.
import { h, api, show, dialog, select } from './ui.js';
import { app, time, grams, icon } from './common.js';
import { printProfile } from './bambu.js';

const short = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const state = { q: '', order: '', page: 0, models: [], more: false, error: '', run: 0, busy: false };
let grid, foot;
const ORDERS = [['', 'Best match'], ['trending', 'Trending'], ['downloads', 'Most downloaded'], ['newest', 'Newest']];

function draw() {
  if (!grid) return;
  grid.replaceChildren(...state.models.map(m => h('button', { class: 'card find-card', onclick: () => modelDialog(m) },
    m.picture ? h('img', { src: m.picture, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }),
    h('span', { class: 'stack' }, h('b', null, m.title), h('small', { class: 'dim' }, [m.by, `${short(m.downloads)} downloads`].filter(Boolean).join(' · '))))));
  foot.replaceChildren(...[state.error ? h('p', { class: 'note' }, state.error) : state.busy ? h('p', { class: 'dim' }, 'Looking…') : !state.models.length && h('p', { class: 'dim' }, 'Nothing found. Try other words.'),
    state.more && !state.busy && h('button', { onclick: () => load(state.page + 1) }, 'Show more')].filter(Boolean));
}
async function load(page = 0) {
  const run = ++state.run;
  Object.assign(state, { page, busy: true, error: '', ...(page === 0 && { models: [], more: false }) }); draw();
  try {
    const r = await api('GET', `/api/makerworld?${new URLSearchParams({ q: state.q, order: state.order, page })}`);
    if (run !== state.run) return; // something newer was asked for
    const seen = new Set(state.models.map(m => m.id));
    state.models.push(...r.models.filter(m => !seen.has(m.id))); state.more = r.more;
  } catch (e) { if (run !== state.run) return; state.error = e.message; state.page = Math.max(0, page - 1); state.more = state.models.length > 0; }
  state.busy = false; draw();
}
export const searchWorld = q => { if (q === state.q && (state.models.length || state.busy)) return; state.q = q; load(); };

export function worldView(q) {
  grid = h('div', { class: 'grid small world' }); foot = h('div', { class: 'stack worldfoot' });
  if (!state.run || q !== state.q) { state.q = q; load(); } else draw();
  return [h('div', { class: 'row between' }, h('h2', null, 'MakerWorld'), select('order', ORDERS, state.order, { 'aria-label': 'Order', class: 'bytag', onchange: e => { state.order = e.target.value; load(); } })), grid, foot];
}

/** One model's page, also for a MakerWorld link shared to Print Bench. */
export const openModel = m => modelDialog(m);
function modelDialog(m) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Loading…')), get = h('a', { class: 'button primary', target: '_blank', rel: 'noopener noreferrer', href: `https://makerworld.com/en/models/${m.id}` }, 'Get it on MakerWorld');
  show(m.title, box, h('button', { onclick: () => dialog.close() }, 'Close'), get);
  api('GET', `/api/makerworld/${m.id}`).then(d => {
    const big = h('img', { class: 'worldpic', src: d.pictures[0] || m.picture, alt: d.title, referrerpolicy: 'no-referrer' }), names = [...new Set(app.data.printers.filter(p => app.data.models[p.model].bambu).map(p => app.data.models[p.model].name.replace('Bambu Lab ', '')))];
    const mine = x => names.filter(n => x.printers.includes(n)), list = [...d.profiles].sort((a, b) => mine(b).length - mine(a).length);
    box.replaceChildren(...[big, d.pictures.length > 1 && h('div', { class: 'strip' }, d.pictures.map((u, i) => h('button', { 'aria-label': `Picture ${i + 1}`, onclick: () => { big.src = u; } }, h('img', { src: u.replace('w_900', 'w_200'), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })))),
      h('p', { class: 'dim small' }, [d.by && `By ${d.by}`, `${short(d.likes)} likes`, `${short(d.downloads)} downloads`, d.license].filter(Boolean).join(' · ')),
      d.text && h('details', { open: d.text.length < 300 }, h('summary', null, 'Description'), h('p', { class: 'small words' }, d.text)),
      list.length > 0 && h('section', { class: 'stack' }, h('h3', null, 'Ready-made print settings'), h('ul', { class: 'tapes' }, list.slice(0, 8).map(x => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', null, x.title || 'Print settings'),
        h('p', { class: 'dim small' }, [x.seconds && time(x.seconds), x.grams && grams(x.grams), x.plates > 1 && `${x.plates} plates`, x.ams && 'needs an AMS', mine(x).length ? `for your ${mine(x).join(' and ')}` : x.printers.length > 0 && `for ${x.printers.slice(0, 3).join(', ')}`].filter(Boolean).join(' · '))),
        x.id > 0 && ['owner', 'operator'].includes(app.me.role) && h('button', { class: mine(x).length ? 'primary' : '', 'aria-label': `Print ${x.title || 'this profile'}`, onclick: () => printProfile(x, d.title) }, icon('play'), 'Print'))))),
      h('p', { class: 'note' }, icon('download'), 'Print uses your Bambu Lab sign-in (under Settings) to fetch the profile, as Bambu Handy does. Without it, download the file on MakerWorld and choose Add files here.')].filter(Boolean));
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
