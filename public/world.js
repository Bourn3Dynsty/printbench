// MakerWorld inside Print Bench: look through it, read about a model, then fetch the file on their site with your own sign-in.
import { h, api, show, dialog, select, ask, toast } from './ui.js';
import { app, time, grams, icon, choices } from './common.js';
import { linkBox, printablesDialog } from './sites.js';
import { printProfile, signInDialog } from './bambu.js';
import { openShape } from './programs.js';

const short = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const state = { site: 'makerworld', q: '', order: '', page: 0, models: [], more: false, error: '', run: 0, busy: false };
let grid, foot;
const ORDERS = [['', 'Best match'], ['trending', 'Trending'], ['downloads', 'Most downloaded'], ['newest', 'Newest']];

function draw() {
  if (!grid) return;
  grid.replaceChildren(...state.models.map(m => h('button', { class: 'card find-card', onclick: () => (m.site === 'printables' ? printablesDialog(m) : modelDialog(m)) },
    m.picture ? h('img', { src: m.picture, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }),
    h('span', { class: 'stack' }, h('b', null, m.title), h('small', { class: 'dim' }, [m.by, `${short(m.downloads)} downloads`].filter(Boolean).join(' · '))))));
  foot.replaceChildren(...[state.error ? h('p', { class: 'note' }, state.error) : state.busy ? h('p', { class: 'dim' }, 'Looking…') : !state.models.length && h('p', { class: 'dim' }, state.site === 'printables' && !state.q ? 'Type what you are looking for in the search box to look through Printables.' : 'Nothing found. Try other words.'),
    state.more && !state.busy && h('button', { onclick: () => load(state.page + 1) }, 'Show more')].filter(Boolean));
}
async function load(page = 0) {
  const run = ++state.run;
  Object.assign(state, { page, busy: true, error: '', ...(page === 0 && { models: [], more: false }) }); draw();
  try {
    const r = state.site === 'printables' ? await api('GET', `/api/printables?${new URLSearchParams({ q: state.q, page })}`) : await api('GET', `/api/makerworld?${new URLSearchParams({ q: state.q, order: state.order, page })}`);
    if (run !== state.run) return; // something newer was asked for
    const seen = new Set(state.models.map(m => m.id));
    state.models.push(...r.models.filter(m => !seen.has(m.id))); state.more = r.more;
  } catch (e) { if (run !== state.run) return; state.error = e.message; state.page = Math.max(0, page - 1); state.more = state.models.length > 0; }
  state.busy = false; draw();
}
export const searchWorld = q => { if (q === state.q && (state.models.length || state.busy)) return; state.q = q; load(); };

/** Claude's ideas, from the colors you have and what you searched for. */
const idea = { data: null, picked: null, busy: false, wish: '' };
function ideaCard(i) {
  return h('div', { class: 'panel stack idea' }, h('div', { class: 'row between' }, h('h3', null, i.title), i.colors.length > 0 && h('span', { class: 'dots' }, i.colors.map(c => h('span', { class: 'dot', color: c.hex || '#888888', title: `${c.name} (${c.material})` })))),
    h('p', { class: 'dim small' }, i.why, i.printer && ` On ${i.printer}.`),
    i.models?.length ? h('div', { class: 'grid small world' }, i.models.map(m => h('button', { class: 'card find-card', onclick: () => modelDialog(m) }, m.picture ? h('img', { src: m.picture, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : h('div', { class: 'nopic' }), h('span', { class: 'stack' }, h('b', null, m.title), h('small', { class: 'dim' }, `${short(m.downloads)} downloads`)))))
      : h('p', { class: 'dim small' }, 'MakerWorld gave no models for this right now.'),
    h('button', { class: 'link small', onclick: () => searchWorld(i.search) }, `More for “${i.search}”`));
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
    box.replaceChildren(...[h('div', { class: 'row between' }, h('h2', null, 'What should I print?'), h('button', { class: 'link small', onclick: () => ask('Forget your search history?', 'Your MakerWorld searches and the models you opened are no longer used for ideas.', 'Forget it', async () => { await api('POST', '/api/ideas/forget', {}); idea.data = null; toast('Forgotten.'); app.render(true); }) }, 'Forget my searches')),
      h('p', { class: 'dim small' }, 'Claude looks at the filament you have, what you searched for and opened on MakerWorld, and what you printed, then finds real models for each idea. Your history only leaves Print Bench when you press the button.'),
      colors.length ? chips : h('p', { class: 'dim small' }, 'Add your spools under Filament, so Claude knows your colors.'), h('div', { class: 'row' }, wish, go),
      ...(d ? [d.note && h('p', null, d.note), ...d.ideas.map(ideaCard), h('p', { class: 'dim small' }, `Ideas from ${new Date(d.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${d.cost ? `, about $${d.cost.toFixed(2)}` : ''}.`)] : [])].filter(Boolean));
  };
  box.append(h('p', { class: 'dim' }, 'Loading…'));
  api('GET', '/api/ideas').then(r => { idea.data ??= r.last; draw(r.colors); }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
  return box;
}

export function worldView(q) {
  grid = h('div', { class: 'grid small world' }); foot = h('div', { class: 'stack worldfoot' });
  if (!state.run || q !== state.q) { state.q = q; load(); } else draw();
  return [linkBox(), !q && recentPanel(), !q && ideasPanel(), h('div', { class: 'row between' }, choices('Site', [['makerworld', 'MakerWorld'], ['printables', 'Printables']], state.site, v => { state.site = v; app.render(true); load(); }),
    state.site === 'makerworld' && select('order', ORDERS, state.order, { 'aria-label': 'Order', class: 'bytag', onchange: e => { state.order = e.target.value; load(); } })), grid, foot];
}

/** One model's page, also for a MakerWorld link shared to Print Bench. */
export const openModel = m => modelDialog(m);
const can = () => ['owner', 'operator'].includes(app.me.role);
const folderBox = h('input', { type: 'text', maxlength: '40', value: 'MakerWorld', 'aria-label': 'Folder to save in', class: 'narrow' });
/** What the server needs to fetch one profile, find it again later and not fetch it twice. */
const fit = (d, x) => ({ ...x, design: d.id, model: d.modelId });
const fetchOne = (d, x) => api('POST', '/api/makerworld/get', { instance: x.id, profile: x.profileId || 0, model: d.modelId || '', design: d.id, title: d.title, profileTitle: x.title || '', folder: folderBox.value.trim() || 'MakerWorld' });
async function saveOne(d, x, b) {
  b.disabled = true; b.textContent = 'Saving…';
  try { const r = await fetchOne(d, x); d.imported[x.id] = { id: r.id, shape: !!r.shape }; recent.list = null; toast(r.already ? 'Already in Files.' : `Saved to Files, in ${folderBox.value.trim() || 'MakerWorld'}.`); b.replaceWith(h('span', { class: 'pill good' }, 'Saved')); }
  catch (e) { b.disabled = false; b.textContent = 'Save'; if (/sign in/i.test(e.message) && app.me.admin) signInDialog(() => {}); else toast(e.message); }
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
        h('button', { class: 'small', onclick: () => app.go('files') }, 'Files'), s && h('button', { class: 'small', onclick: () => openShape(s) }, 'Open in slicer'),
        h('a', { class: 'button small', href: x.source, target: '_blank', rel: 'noopener noreferrer' }, 'MakerWorld'));
    })));
  };
  if (recent.list) fill(recent.list); else { box.hidden = true; if (!recent.busy) { recent.busy = true; api('GET', '/api/makerworld/recent').then(r => { recent.list = r.list; recent.busy = false; fill(r.list); }, () => { recent.busy = false; }); } }
  return box;
}
function modelDialog(m) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Loading…')), get = h('a', { class: 'button primary', target: '_blank', rel: 'noopener noreferrer', href: `https://makerworld.com/en/models/${m.id}` }, 'Get it on MakerWorld');
  show(m.title, box, h('button', { onclick: () => dialog.close() }, 'Close'), get);
  api('GET', `/api/makerworld/${m.id}`).then(d => {
    const big = h('img', { class: 'worldpic', src: d.pictures[0] || m.picture, alt: d.title, referrerpolicy: 'no-referrer' }), names = [...new Set(app.data.printers.filter(p => app.data.models[p.model].bambu).map(p => app.data.models[p.model].name.replace('Bambu Lab ', '')))];
    const mine = x => names.filter(n => x.printers.includes(n)), sent = x => m.profile > 0 && (x.profileId === m.profile || x.id === m.profile), list = [...d.profiles].sort((a, b) => sent(b) - sent(a) || mine(b).length - mine(a).length);
    box.replaceChildren(...[big, d.pictures.length > 1 && h('div', { class: 'strip' }, d.pictures.map((u, i) => h('button', { 'aria-label': `Picture ${i + 1}`, onclick: () => { big.src = u; } }, h('img', { src: u.replace('w_900', 'w_200'), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })))),
      h('p', { class: 'dim small' }, [d.by && `By ${d.by}`, `${short(d.likes)} likes`, `${short(d.downloads)} downloads`, d.license].filter(Boolean).join(' · ')),
      d.text && h('details', { open: d.text.length < 300 }, h('summary', null, 'Description'), h('p', { class: 'small words' }, d.text)),
      !d.account.signedIn && can() && h('p', { class: 'note' }, d.account.expired ? 'Your Bambu Lab sign-in has expired, so files can\'t be fetched. ' : 'Sign in with your Bambu Lab account to fetch files from MakerWorld. ', app.me.admin && h('button', { class: 'link', onclick: () => { dialog.close(); signInDialog(() => modelDialog(m)); } }, 'Sign in')),
      list.length > 1 && can() && d.account.signedIn && h('div', { class: 'row between' }, h('label', { class: 'row' }, h('span', { class: 'dim small' }, 'Save to folder'), folderBox), saveAll(d, list)),
      list.length > 0 && h('section', { class: 'stack' }, h('h3', null, 'Ready-made print settings'), h('ul', { class: 'tapes' }, list.slice(0, 8).map(x => h('li', { class: 'row' }, h('div', { class: 'grow' }, h('p', null, x.title || 'Print settings', sent(x) && h('span', { class: 'chip small' }, 'The one in the link')),
        h('p', { class: 'dim small' }, [x.seconds && time(x.seconds), x.grams && grams(x.grams), x.plates > 1 && `${x.plates} plates`, x.ams && 'needs an AMS', mine(x).length ? `for your ${mine(x).join(' and ')}` : x.printers.length > 0 && `for ${x.printers.slice(0, 3).join(', ')}`].filter(Boolean).join(' · '))),
        d.imported[x.id] && h('span', { class: 'pill good' }, 'In Files'),
        x.id > 0 && can() && h('div', { class: 'row' }, d.imported[x.id]?.shape && h('button', { 'aria-label': `Open ${x.title || 'this profile'} in your slicer`, onclick: () => { const s = app.data.shapes.find(y => y.id === d.imported[x.id].id); if (s) { dialog.close(); openShape(s); } } }, 'Open in slicer'), !d.imported[x.id] && h('button', { 'aria-label': `Save ${x.title || 'this profile'} to Files`, onclick: e => saveOne(d, x, e.currentTarget) }, icon('download'), 'Save'), h('button', { 'aria-label': `Add ${x.title || 'this profile'} to the queue`, onclick: () => printProfile(fit(d, x), d.title, 'queue') }, icon('queue'), 'Queue'), h('button', { class: mine(x).length ? 'primary' : '', 'aria-label': `Print ${x.title || 'this profile'}`, onclick: () => printProfile(fit(d, x), d.title) }, icon('play'), 'Print')))))),
      h('p', { class: 'note' }, icon('download'), 'Queue adds it to the queue, and Print prints it now. Either one slices it first when the profile has no G-code. Both use your Bambu Lab sign-in (under Settings) to fetch the profile, as Bambu Handy does. Without it, download the file on MakerWorld and choose Add files here.')].filter(Boolean));
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}
