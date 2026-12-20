// MakerWorld inside Print Bench: categories, a wall of models, and a page for each one with its print profiles. Files are
// fetched with your own Bambu Lab sign-in. Printables is looked through the same way; other sites open in a new tab.
import { h, api, dialog, ask, toast } from './ui.js';
import { app, time, grams, icon, choices } from './common.js';
import { printFromLink, printablesDialog } from './sites.js';
import { printProfile, signInDialog } from './bambu.js';
import { openShape } from './programs.js';
import { files } from './library.js';
import { makerPage, makerRow, reviewsSection } from './makers.js';

export const short = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
export const state = { makers: [], site: 'makerworld', tab: 'foryou', q: '', order: '', page: 0, models: [], later: [], interests: [], more: false, error: '', run: 0, busy: false, cats: null };
let grid, foot, top, typing;
const lists = () => state.site !== 'other' && (state.site === 'printables' || state.q || !['later', 'ideas'].includes(state.tab)); // whether a list of models is shown
const forYou = () => state.site === 'makerworld' && !state.q && state.tab === 'foryou';
const category = () => (state.tab.includes('_') || state.tab.startsWith('CRT') ? state.tab : '');
const isLater = id => state.later.some(x => x.id === id);
export const image = (src, cls = '', alt = '') => h('img', { src, alt, class: cls, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
export const face = m => (m.avatar ? image(m.avatar, 'mk-face') : h('span', { class: 'mk-face', 'aria-hidden': 'true' }, (m.by || '?').slice(0, 1).toUpperCase()));
export const count = (name, n, what) => h('span', { title: `${n} ${what}` }, icon(name), short(n), h('span', { class: 'mk-sr' }, ` ${what}`));

/** Saves a model to print later, hides it from the list, or takes that back. */
async function pick(m, kind) {
  try { await api('POST', '/api/foryou/model', { id: m.id, kind, title: m.title, by: m.by, picture: m.picture }); } catch (e) { return toast(e.message); }
  state.later = state.later.filter(x => x.id !== m.id); if (kind === 'later') state.later.unshift({ id: m.id, title: m.title, by: m.by, picture: m.picture });
  if (kind === 'hide') state.models = state.models.filter(x => x.id !== m.id);
  if (lists()) draw(); else if (grid?.isConnected || state.tab === 'later') app.render(true);
  toast(kind === 'later' ? 'Saved to print later.' : kind === 'hide' ? 'You won\'t see this one again here.' : 'Taken off your list.');
}
async function topic(q, on) { try { await api('POST', '/api/foryou/topic', { q, on }); } catch (e) { return toast(e.message); } load(); }

/** One model on the wall. The buttons lie on the picture, beside the part that opens the model. */
export function card(m, { hide = false, back } = {}) {
  const site = m.site === 'printables', kept = isLater(m.id);
  return h('article', { class: 'mk-card' }, h('button', { class: 'mk-open', onclick: () => (site ? printablesDialog(m) : modelPage(m, back)) },
    h('span', { class: 'mk-pic' }, m.picture ? image(m.picture) : icon('projects'), m.picked && h('span', { class: 'mk-flag' }, 'Staff pick')),
    h('b', { title: m.title }, m.title), h('span', { class: 'mk-by' }, face(m), h('span', { class: 'mk-clip' }, m.by || 'Unknown')),
    m.downloads !== undefined && h('span', { class: 'mk-nums' }, count('heart', m.likes || 0, 'likes'), count('download', m.downloads, 'downloads')),
    m.why && h('small', { class: 'why' }, m.why)),
  !site && can() && h('button', { class: `mk-save${kept ? ' on' : ''}`, title: kept ? 'Saved to print later' : 'Print later', 'aria-label': `Print ${m.title} later`, 'aria-pressed': kept ? 'true' : 'false', onclick: () => pick(m, kept ? 'none' : 'later') }, icon('bookmark')),
  hide && can() && h('button', { class: 'mk-hide', title: 'Not for me', 'aria-label': `Don't show ${m.title}`, onclick: () => pick(m, 'hide') }, icon('close')));
}

/** The row above the wall: what it is based on, or how it is sorted. */
function drawTop() {
  if (!top) return;
  if (forYou()) {
    if (top.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // not while someone is typing in it
    const typed = h('input', { type: 'text', maxlength: '60', placeholder: 'Add something you want to print', 'aria-label': 'Something you want to print' });
    return top.replaceChildren(h('p', { class: 'dim small' }, state.interests.length ? 'Based on what you search for, open, save and print:' : state.busy ? 'Looking at what you like…' : 'Search for models, save some, or say what you want to print. Until then you see what is trending.'),
      h('div', { class: 'mk-topics' }, state.interests.map(x => h('span', { class: 'topic', title: x.why }, x.q, can() && h('button', { class: 'drop', 'aria-label': `Leave out ${x.q}`, onclick: () => topic(x.q, false) }, icon('close')))),
        can() && h('form', { onsubmit: e => { e.preventDefault(); const q = typed.value.trim(); typed.blur(); if (q) topic(q, true); } }, typed, h('button', { 'aria-label': 'Add it' }, icon('plus')))));
  }
  if (state.site === 'makerworld' && state.tab === 'following' && !state.q) return top.replaceChildren(...[!state.busy || state.makers.length ? makerRow(state.makers) : null].filter(Boolean));
  const name = state.cats?.find(c => c.key === state.tab)?.name, season = state.tab.startsWith('CRT'), world = state.site === 'makerworld';
  top.replaceChildren(h('div', { class: 'row between wrap' }, h('h2', null, state.q ? `“${state.q}”${name && !season && world ? ` in ${name}` : ''}` : !world ? 'Printables' : name || 'Trending'),
    world && (state.q || !season) && choices('Order', [['', state.q ? 'Best match' : 'Trending'], ...(state.q ? [['trending', 'Trending']] : []), ['downloads', 'Most downloaded'], ['newest', 'Newest']], state.order, v => { state.order = v; load(); })));
}
const eye = 'IntersectionObserver' in window ? new IntersectionObserver(all => { if (all.some(x => x.isIntersecting) && grid?.isConnected && state.more && !state.busy && !state.error) load(state.page + 1); }, { rootMargin: '700px' }) : null;
let drawn = 0; // how many models have a card on the wall, so more can be added without drawing all again
function draw(add = false) {
  if (!grid || !lists()) return;
  drawTop();
  const cards = list => list.map(m => card(m, { hide: forYou() }));
  for (const x of grid.querySelectorAll('.mk-wait')) x.remove();
  if (add && drawn) grid.append(...cards(state.models.slice(drawn))); else grid.replaceChildren(...cards(state.models));
  drawn = state.models.length;
  if (state.busy) grid.append(...Array.from({ length: state.page ? 4 : 12 }, () => h('div', { class: 'mk-card mk-wait', 'aria-hidden': 'true' }, h('span', { class: 'mk-pic' }), h('i'), h('i'))));
  eye?.disconnect();
  const more = state.more && !state.busy && h('button', { onclick: () => load(state.page + 1) }, 'Show more');
  foot.replaceChildren(...[state.error ? h('p', { class: 'note' }, state.error) : !state.busy && !state.models.length && h('p', { class: 'dim' }, state.site === 'printables' && !state.q ? 'Type what you are looking for in the search box to look through Printables.' : 'Nothing found. Try other words.'),
    state.busy && h('p', { class: 'mk-sr', role: 'status' }, 'Looking…'), more].filter(Boolean));
  if (more) eye?.observe(more);
}
async function load(page = 0) {
  const run = ++state.run;
  Object.assign(state, { page, busy: true, error: '', ...(page === 0 && { models: [], more: false }) }); draw(page > 0);
  try {
    const r = state.site === 'printables' ? await api('GET', `/api/printables?${new URLSearchParams({ q: state.q, page })}`) : state.tab === 'following' && !state.q ? await api('GET', `/api/makerworld/following?page=${page}`) : forYou() || !lists() ? await api('GET', `/api/foryou?page=${page}`)
      : await api('GET', `/api/makerworld?${new URLSearchParams({ q: state.q, order: state.order, page, category: category().startsWith('CRT') && state.q ? '' : category() })}`);
    if (run !== state.run) return; // something newer was asked for
    const seen = new Set(state.models.map(m => m.id));
    if (r.makers) state.makers = r.makers;
    if (r.later) { state.later = r.later; state.interests = r.interests; }
    state.models.push(...r.models.filter(m => !seen.has(m.id))); state.more = r.more;
  } catch (e) { if (run !== state.run) return; state.error = e.message; state.page = Math.max(0, page - 1); state.more = state.models.length > 0; }
  state.busy = false; draw(page > 0);
}
/** Looks for these words, from anywhere in Print Bench. */
export function searchFor(q) {
  if (dialog.open) dialog.close();
  Object.assign(state, { q, order: '', site: 'makerworld', tab: 'trending' }); files.kind = 'find'; load(); app.go('files'); scrollTo(0, 0);
}

/** Claude's ideas, from the colors you have and what you searched for. */
const idea = { data: null, picked: null, busy: false, wish: '' };
function ideaCard(i) {
  return h('div', { class: 'panel stack idea' }, h('div', { class: 'row between' }, h('h3', null, i.title), i.colors.length > 0 && h('span', { class: 'dots' }, i.colors.map(c => h('span', { class: 'dot', color: c.hex || '#888888', title: `${c.name} (${c.material})` })))),
    h('p', { class: 'dim small' }, i.why, i.printer && ` On ${i.printer}.`),
    i.models?.length ? h('div', { class: 'mk-grid' }, i.models.map(m => card(m)))
      : h('p', { class: 'dim small' }, 'MakerWorld gave no models for this right now.'),
    h('button', { class: 'link small', onclick: () => searchFor(i.search) }, `More for “${i.search}”`));
}
function ideasPanel() {
  const ai = app.data.ai, box = h('section', { class: 'panel stack', 'aria-label': 'Ideas from Claude' });
  if (!ai?.ready) return app.me.admin ? h('p', { class: 'dim small' }, 'With an Anthropic API key, Claude can suggest what to print from your filament colors and what you searched for. ', h('button', { class: 'link', onclick: () => app.go('shop') }, 'Set it up under Shop, Deals')) : null;
  const draw = colors => {
    idea.picked ??= new Set(colors.map(c => c.name));
    const chips = h('div', { class: 'colorchips', role: 'group', 'aria-label': 'Colors to use' }, colors.map(c => h('button', { type: 'button', class: 'chip', 'aria-pressed': idea.picked.has(c.name) ? 'true' : 'false', title: `${c.name} (${c.material})`, onclick: e => { if (idea.picked.has(c.name)) idea.picked.delete(c.name); else idea.picked.add(c.name); e.currentTarget.setAttribute('aria-pressed', String(idea.picked.has(c.name))); } }, h('span', { class: 'dot', color: c.hex || '#888888' }), h('small', null, c.name))));
    const wish = h('input', { type: 'text', class: 'grow', maxlength: '200', value: idea.wish, placeholder: 'Optional: a gift, for the garden, something for my desk…', 'aria-label': 'What you have in mind', oninput: e => { idea.wish = e.target.value; } });
    const go = h('button', { class: 'primary', disabled: idea.busy, onclick: async () => {
      idea.busy = true; go.disabled = true; go.textContent = 'Claude is thinking… (about 30 s)';
      try { idea.data = await api('POST', '/api/ideas', { wish: idea.wish, colors: colors.length && idea.picked.size < colors.length ? [...idea.picked] : [] }); } catch (e) { toast(e.message); }
      idea.busy = false; app.render(true);
    } }, idea.busy ? 'Claude is thinking…' : idea.data ? 'New ideas' : 'Suggest what to print');
    const d = idea.data;
    box.replaceChildren(...[h('div', { class: 'row between' }, h('h2', null, 'What should I print?'), h('button', { class: 'link small', onclick: () => ask('Forget your search history?', 'Your MakerWorld searches and the models you opened are no longer used for ideas or for the models picked for you. What you saved to print later stays.', 'Forget it', async () => { await api('POST', '/api/ideas/forget', {}); idea.data = null; load(); toast('Forgotten.'); app.render(true); }) }, 'Forget my searches')),
      h('p', { class: 'dim small' }, 'Claude looks at the filament you have, what you want to print or saved for later, what you searched for and opened, and what you printed, then finds real models for each idea. Your history only leaves Print Bench when you press the button.'),
      colors.length ? chips : h('p', { class: 'dim small' }, 'Add your spools under Filament, so Claude knows your colors.'), h('div', { class: 'row' }, wish, go),
      ...(d ? [d.note && h('p', null, d.note), ...d.ideas.map(ideaCard), h('p', { class: 'dim small' }, `Ideas from ${new Date(d.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${d.cost ? `, about $${d.cost.toFixed(2)}` : ''}.`)] : [])].filter(Boolean));
  };
  box.append(h('p', { class: 'dim' }, 'Loading…'));
  api('GET', '/api/ideas').then(r => { idea.data ??= r.last; draw(r.colors); }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
  return box;
}

export const can = () => ['owner', 'operator'].includes(app.me.role);
const folderBox = h('input', { type: 'text', maxlength: '40', value: 'MakerWorld', 'aria-label': 'Folder to save in', class: 'narrow' });
/** What the server needs to fetch one profile, find it again later and not fetch it twice. */
const fit = (d, x) => ({ ...x, design: d.id, model: d.modelId });
const fetchOne = (d, x) => api('POST', '/api/makerworld/get', { instance: x.id, profile: x.profileId || 0, model: d.modelId || '', design: d.id, title: d.title, profileTitle: x.title || '', folder: folderBox.value.trim() || 'MakerWorld' });
async function saveOne(d, x, b, done) {
  b.disabled = true; b.textContent = 'Saving…';
  try { const r = await fetchOne(d, x); d.imported[x.id] = { id: r.id, shape: !!r.shape }; recent.list = null; done(); toast(r.already ? 'Already in Files.' : `Saved to Files, in ${folderBox.value.trim() || 'MakerWorld'}.`); }
  catch (e) { b.disabled = false; b.textContent = 'Save to Files'; if (/sign in/i.test(e.message) && app.me.admin) signInDialog(() => {}); else toast(e.message); }
}
/** Every profile, one after the other, saying how far it got. */
function saveAll(d, list) {
  const todo = () => list.filter(x => x.id > 0 && !d.imported[x.id]);
  const b = h('button', { disabled: !todo().length, onclick: async () => {
    const all = todo(), t0 = Date.now(); b.disabled = true; let failed = 0;
    for (const [n, x] of all.entries()) {
      b.textContent = `Saving ${n + 1} of ${all.length} · ${Math.round((Date.now() - t0) / 1000)} s`;
      try { const r = await fetchOne(d, x); d.imported[x.id] = { id: r.id, shape: !!r.shape }; } catch (e) { failed++; if (/sign in|robot/i.test(e.message)) { toast(e.message); break; } }
    }
    recent.list = null; b.textContent = failed ? `${failed} could not be saved` : 'All saved'; toast(failed ? `Saved ${all.length - failed} of ${all.length}.` : `All ${all.length} saved to Files.`);
  } }, todo().length ? `Save all ${todo().length}` : 'All in Files');
  return b;
}
/** The last things brought in from MakerWorld, to find them again. */
const recent = { list: null, busy: false };
function recentPanel() {
  if (!can()) return null;
  const box = h('section', { class: 'panel', 'aria-label': 'Recent from MakerWorld' });
  const fill = list => {
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    box.replaceChildren(h('h2', null, 'Recent from MakerWorld'), h('ul', { class: 'tapes' }, list.map(x => {
      const s = x.shape ? app.data.shapes.find(y => y.id === x.id) : null;
      return h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', null, h('b', null, x.title || x.name)), h('p', { class: 'dim small' }, [x.profileTitle, new Date(x.at).toLocaleDateString([], { day: 'numeric', month: 'short' })].filter(Boolean).join(' · '))),
        h('button', { class: 'small', onclick: () => { Object.assign(files, { kind: x.shape ? 'models' : 'sliced', folder: null, q: x.name || '' }); app.render(true); } }, 'Show in Files'), s && h('button', { class: 'small', onclick: () => openShape(s) }, 'Open in slicer'),
        h('a', { class: 'button small', href: x.source, target: '_blank', rel: 'noopener noreferrer' }, 'MakerWorld'));
    })));
  };
  if (recent.list) fill(recent.list); else { box.hidden = true; if (!recent.busy) { recent.busy = true; api('GET', '/api/makerworld/recent').then(r => { recent.list = r.list; recent.busy = false; fill(r.list); }, () => { recent.busy = false; }); } }
  return box;
}
/** What you saved to print later, and what you brought in. */
function laterView() {
  return [state.later.length ? h('div', { class: 'mk-grid' }, state.later.map(m => card(m))) : h('p', { class: 'dim' }, 'Nothing saved yet. Press the bookmark on a model to keep it here until you print it.'), recentPanel()];
}
/** Find models. other makes the view with the sites that open in a new tab. */
export function worldView(other) {
  const open = change => { Object.assign(state, { order: '' }, change); load(); app.render(true); };
  const look = h('input', { type: 'search', 'aria-label': 'What are you looking for?', placeholder: state.site === 'printables' ? 'Search Printables' : 'Search models, or paste a link', value: state.q, autocomplete: 'off', enterkeyhint: 'search' });
  const now = () => {
    clearTimeout(typing); const q = look.value.trim();
    if (/^https?:/i.test(q)) { if (can()) { look.value = ''; printFromLink(q); } return; }
    if (q === state.q) return;
    const was = !!lists(); state.q = q; state.order = ''; load();
    if (state.site !== 'other' && was === !!lists()) return;
    app.render(true); const again = document.querySelector('.mk-search input'); again?.focus(); again?.setSelectionRange(q.length, q.length);
  };
  look.addEventListener('input', () => { clearTimeout(typing); if (!/^https?:/i.test(look.value.trim())) typing = setTimeout(now, 600); });
  const bar = h('div', { class: 'mk-cats', role: 'navigation', 'aria-label': 'Categories' });
  const tabs = () => {
    // Choosing a category while searching looks for the same words in it. The other tabs start afresh.
    const tab = (key, ...kids) => h('button', { type: 'button', 'aria-current': state.tab === key && (!state.q || key.includes('_')) ? 'true' : undefined, onclick: () => open({ tab: key, ...(!key.includes('_') && { q: '' }) }) }, kids);
    bar.replaceChildren(tab('foryou', 'For you'), tab('following', 'Following'), tab('trending', 'Trending'), tab('later', icon('bookmark'), 'Saved'), ...(app.data.ai?.ready || app.me.admin ? [tab('ideas', 'Ideas')] : []), ...(state.cats || []).map(c => tab(c.key, c.name)));
    setTimeout(() => { const on = bar.querySelector('[aria-current]'); if (on) bar.scrollLeft = on.offsetLeft - bar.clientWidth / 2 + on.offsetWidth / 2; }, 0);
  };
  if (state.site === 'makerworld') { tabs(); if (!state.cats) api('GET', '/api/makerworld/categories').then(r => { state.cats = r.list; tabs(); }, () => {}); }
  grid = h('div', { class: 'mk-grid' }); foot = h('div', { class: 'stack mk-foot' }); top = h('div', { class: 'mk-top stack' }); drawn = 0;
  const view = [h('div', { class: 'mk-bar' }, h('form', { class: 'find mk-search', role: 'search', onsubmit: e => { e.preventDefault(); now(); } }, icon('search'), look),
    choices('Where to look', [['makerworld', 'MakerWorld'], ['printables', 'Printables'], ['other', 'Other sites']], state.site, v => open({ site: v })))];
  if (state.site === 'other') return [...view, ...other(state.q)];
  if (state.site === 'makerworld') view.push(bar);
  if (!state.run) load();
  if (!lists()) return [...view, ...(state.tab === 'later' ? laterView() : [ideasPanel()])];
  draw();
  return [...view, top, grid, foot];
}

/** One model's page, also for a MakerWorld link shared to Print Bench. */
export const openModel = m => modelPage(m);
function modelPage(m, back) {
  const body = h('div', { class: 'mk-model' }, h('div', { class: 'mk-left' }, m.picture ? image(m.picture, 'mk-big') : h('div', { class: 'mk-big' })), h('div', { class: 'mk-right stack' }, h('h2', null, m.title), h('p', { class: 'dim', role: 'status' }, 'Loading…')));
  const close = h('button', { class: 'mk-x', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close'));
  dialog.className = 'mk-page'; dialog.replaceChildren(...[close, back && h('button', { class: 'link with mk-back', onclick: back.go }, icon('left'), back.label), body].filter(Boolean)); if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0;
  const still = () => dialog.open && body.isConnected, site = `https://makerworld.com/en/models/${m.id}`, away = { target: '_blank', rel: 'noopener noreferrer' };
  api('GET', `/api/makerworld/${m.id}`).then(d => {
    if (!still()) return;
    const about = { id: d.id, title: d.title, by: d.by, picture: (d.pictures[0] || '').replace('w_900', 'w_400') || m.picture || '' };
    // The pictures
    let at = 0; const pics = d.pictures.length ? d.pictures : m.picture ? [m.picture] : [], big = pics.length ? image(pics[0], 'mk-big', d.title) : h('div', { class: 'mk-big' }), thumbs = h('div', { class: 'strip' });
    const turn = n => {
      at = (n + pics.length) % pics.length; big.src = pics[at]; [...thumbs.children].forEach((b, i) => b.setAttribute('aria-pressed', i === at ? 'true' : 'false'));
      const t = thumbs.children[at]; if (t) thumbs.scrollLeft = t.offsetLeft - thumbs.offsetLeft - thumbs.clientWidth / 2 + t.offsetWidth / 2;
    };
    thumbs.append(...pics.map((u, i) => h('button', { 'aria-label': `Picture ${i + 1}`, 'aria-pressed': i === 0 ? 'true' : 'false', onclick: () => turn(i) }, image(u.replace('w_900', 'w_200')))));
    const arrow = (cls, label, pic, by) => h('button', { class: `mk-turn ${cls}`, 'aria-label': label, onclick: () => turn(at + by) }, icon(pic));
    // The print profiles, those for your printers first
    const names = [...new Set(app.data.printers.filter(p => app.data.models[p.model].bambu).map(p => app.data.models[p.model].name.replace('Bambu Lab ', '')))];
    const mine = x => names.filter(n => x.printers.includes(n)), sent = x => m.profile > 0 && (x.profileId === m.profile || x.id === m.profile), list = [...d.profiles].sort((a, b) => sent(b) - sent(a) || mine(b).length - mine(a).length);
    let chosen = list[0], all = list.length <= 5; const profiles = h('div', { class: 'mk-profiles', role: 'radiogroup', 'aria-label': 'Print profiles' }), does = h('div', { class: 'mk-does' });
    const one = x => h('button', { type: 'button', class: 'mk-profile', role: 'radio', 'aria-checked': x === chosen ? 'true' : 'false', onclick: () => { chosen = x; drawProfiles(); profiles.querySelector('[aria-checked=true]')?.focus(); } },
      x.picture ? image(x.picture) : h('span', { class: 'mk-none' }, icon('layers')),
      h('span', { class: 'grow' }, h('b', null, x.title || 'Print profile'),
        h('span', { class: 'dim small' }, [x.seconds && time(x.seconds), x.grams && grams(x.grams), x.plates > 1 && `${x.plates} plates`, x.votes > 0 && `★ ${x.stars.toFixed(1)} (${short(x.votes)})`].filter(Boolean).join(' · ')),
        h('span', { class: 'mk-tags' }, sent(x) && h('span', { class: 'pill' }, 'The one in the link'), mine(x).length ? h('span', { class: 'pill good' }, `Fits your ${mine(x).join(', ').replace(/, ([^,]*)$/, ' and $1')}`) : x.printers.length > 0 && h('span', { class: 'pill' }, `For ${x.printers.slice(0, 2).join(', ')}`),
          x.ams && h('span', { class: 'pill' }, 'Needs an AMS'), d.imported[x.id] && h('span', { class: 'pill good' }, 'In Files'),
          x.filaments.some(f => f.color) && h('span', { class: 'dots' }, x.filaments.filter(f => f.color).slice(0, 8).map(f => h('span', { class: 'dot', color: f.color, title: f.type }))))));
    const drawProfiles = () => {
      profiles.replaceChildren(...(all ? list : list.slice(0, 5)).map(one)); if (!all) profiles.append(h('button', { class: 'link small', onclick: () => { all = true; drawProfiles(); } }, `Show all ${list.length}`));
      const x = chosen, may = x?.id > 0 && can(), had = x && d.imported[x.id], shape = had?.shape && app.data.shapes.find(y => y.id === had.id);
      does.replaceChildren(...[may && h('button', { class: 'primary mk-main with', onclick: () => printProfile(fit(d, x), d.title) }, icon('play'), 'Print'), may && h('button', { class: 'with', onclick: () => printProfile(fit(d, x), d.title, 'queue') }, icon('queue'), 'Queue'),
        shape ? h('button', { class: 'with', onclick: () => { dialog.close(); openShape(shape); } }, icon('layers'), 'Open in slicer') : may && !had && h('button', { class: 'with', onclick: e => saveOne(d, x, e.currentTarget, drawProfiles) }, icon('download'), 'Save to Files')].filter(Boolean));
    };
    drawProfiles();
    const keep = h('button', { class: 'with', onclick: () => pick(about, isLater(d.id) ? 'none' : 'later').then(saved) }), saved = () => { keep.replaceChildren(icon('bookmark'), isLater(d.id) ? 'Saved for later' : 'Print later'); keep.setAttribute('aria-pressed', isLater(d.id) ? 'true' : 'false'); }; saved();
    const alike = h('section', { class: 'mk-alike stack', hidden: true });
    body.replaceChildren(
      h('div', { class: 'mk-left stack' }, h('div', { class: 'mk-stage' }, big, pics.length > 1 && arrow('', 'Previous picture', 'left', -1), pics.length > 1 && arrow('next', 'Next picture', 'right', 1)), pics.length > 1 && thumbs),
      h('div', { class: 'mk-right stack' }, h('div', null, d.picked && h('span', { class: 'pill good' }, 'Staff pick'), h('h2', null, d.title)),
        h(d.maker ? 'button' : 'div', { class: 'mk-maker', ...(d.maker && { type: 'button', title: `More by ${d.by}`, onclick: () => makerPage(d.maker, d.by, { label: 'Back to the model', go: () => modelPage(m, back) }) }) }, face(d), h('span', { class: 'grow' }, h('b', null, d.by || 'Unknown'), d.fans > 0 && h('small', { class: 'dim' }, `${short(d.fans)} followers`)), d.maker > 0 && icon('right')),
        h('p', { class: 'mk-nums' }, count('heart', d.likes, 'likes'), count('bookmark', d.saves, 'saves'), count('download', d.downloads, 'downloads'), count('printers', d.prints, 'prints')),
        !d.account.signedIn && can() && h('p', { class: 'note' }, d.account.expired ? 'Your Bambu Lab sign-in has expired, so files can\'t be fetched. ' : 'Sign in with your Bambu Lab account to fetch files from MakerWorld. ', app.me.admin && h('button', { class: 'link', onclick: () => { dialog.close(); signInDialog(() => modelPage(m)); } }, 'Sign in')),
        does, h('div', { class: 'mk-does' }, can() && keep, h('a', { class: 'button', href: site, ...away }, 'Open on MakerWorld')),
        list.length > 0 && h('h3', null, `Print profiles (${list.length})`), profiles,
        list.length > 0 && can() && d.account.signedIn && h('div', { class: 'row between wrap' }, h('label', { class: 'row' }, h('span', { class: 'dim small' }, 'Save to folder'), folderBox), list.length > 1 && saveAll(d, list))),
      h('div', { class: 'mk-below stack' }, d.text && h('section', { class: 'stack' }, h('h3', null, 'Description'), h('p', { class: 'words' }, d.text)),
        d.tags.length > 0 && h('div', { class: 'mk-topics' }, d.tags.map(t => h('button', { class: 'topic', onclick: () => searchFor(t) }, t))), d.license && h('p', { class: 'dim small' }, `License: ${d.license}. Check it before you sell prints of it.`), reviewsSection(d), alike));
    const like = d.tags.find(t => t.includes(' ')) || d.tags.slice(0, 2).join(' ') || d.title;
    api('GET', `/api/makerworld?${new URLSearchParams({ q: like, quiet: 1 })}`).then(r => {
      const some = r.models.filter(x => x.id !== d.id).slice(0, 10); if (!some.length || !still()) return;
      alike.hidden = false; alike.replaceChildren(h('h3', null, 'More like this'), h('div', { class: 'mk-grid' }, some.map(x => card(x, { back: { label: 'Back to the model', go: () => modelPage(m, back) } }))));
    }, () => {});
  }, e => { if (still()) body.querySelector('[role=status]').replaceWith(h('p', { class: 'note' }, e.message), h('a', { class: 'button', href: site, ...away }, 'Open it on MakerWorld')); });
}
