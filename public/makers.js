// People on MakerWorld: what those who printed a model say about it, and a maker's own page with collections and models.
import { h, api, dialog, toast, act } from './ui.js';
import { app, icon, choices } from './common.js';
import { card, short, image, face, count, can, state } from './world.js';

const day = at => (at ? new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const stars = n => h('span', { class: 'mk-stars', role: 'img', 'aria-label': `${n} of 5 stars` }, '★'.repeat(n), h('i', null, '★'.repeat(5 - n)));

function review(x) {
  const pics = h('div', { class: 'mk-shots' }, x.pictures.map((u, i) => { const b = h('button', { type: 'button', 'aria-label': `Photo ${i + 1} by ${x.name}`, 'aria-expanded': 'false', onclick: () => { const on = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(on)); b.firstChild.src = on ? u : u.replace('w_900', 'w_200'); } }, image(u.replace('w_900', 'w_200'))); return b; }));
  const said = h('div', { class: 'mk-answers stack' });
  const more = x.replies > 0 && h('button', { class: 'link small', onclick: act(async () => {
    const { list } = await api('GET', `/api/makerworld/${x.id}/replies${x.rated ? '?rated=1' : ''}`); more.remove();
    said.replaceChildren(...(list.length ? list.map(r => h('div', null, h('p', { class: 'small' }, h('b', null, r.name), h('span', { class: 'dim' }, ` · ${day(r.at)}`)), h('p', { class: 'words' }, r.text))) : [h('p', { class: 'dim small' }, 'The answers can\'t be shown.')]));
  }, true) }, `${x.replies} ${x.replies === 1 ? 'answer' : 'answers'}`);
  return h('li', { class: 'mk-review' }, face({ by: x.name, avatar: x.avatar }), h('div', { class: 'grow stack' },
    h('p', null, h('b', null, x.name), ' ', x.rated && stars(x.stars), h('span', { class: 'dim small' }, ` ${day(x.at)}`)),
    (x.printed || x.profile) && h('p', { class: 'dim small' }, [x.printed && 'Printed it', x.profile && `with ${x.profile}`].filter(Boolean).join(' ')),
    x.text && h('p', { class: 'words' }, x.text), x.pictures.length > 0 && pics, more, said));
}
/** What people say about a model. Only asked for when this part of the page comes into view. */
export function reviewsSection(d) {
  if (!d.talk) return null;
  let kind = '', page = 0, run = 0; const list = h('ul', { class: 'mk-reviews' }), foot = h('div', { class: 'row' }), bar = h('div', { class: 'row between wrap' });
  const load = async () => {
    const mine = ++run; foot.replaceChildren(h('p', { class: 'dim', role: 'status' }, 'Loading…'));
    try {
      const r = await api('GET', `/api/makerworld/${d.id}/reviews?${new URLSearchParams({ page, kind })}`); if (mine !== run) return;
      list.append(...r.list.map(review));
      foot.replaceChildren(...(r.more ? [h('button', { onclick: () => { page++; load(); } }, 'Show more')] : !list.children.length ? [h('p', { class: 'dim' }, 'Nobody has written anything yet.')] : []));
    } catch (e) { if (mine === run) foot.replaceChildren(h('p', { class: 'note' }, e.message), h('button', { onclick: load }, 'Try again')); }
  };
  const pick = v => { kind = v; page = 0; list.replaceChildren(); load(); };
  bar.append(h('h3', null, `Comments and ratings (${short(d.talk)})`), choices('Show', [['', 'All'], ['rated', 'Only ratings']], kind, pick));
  const box = h('section', { class: 'stack' }, bar, list, foot);
  if ('IntersectionObserver' in window) { const eye = new IntersectionObserver(all => { if (all.some(x => x.isIntersecting)) { eye.disconnect(); load(); } }, { root: dialog, rootMargin: '300px' }); eye.observe(box); } else load();
  return box;
}

/** A maker's page: who they are, their collections and their models. back is where the button at the top leads. */
export function makerPage(id, name, back) {
  const body = h('div', { class: 'stack' }, h('h2', null, name || 'Maker'), h('p', { class: 'dim', role: 'status' }, 'Loading…'));
  dialog.className = 'mk-page';
  dialog.replaceChildren(h('button', { class: 'mk-x', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close')), ...(back ? [h('button', { class: 'link with mk-back', onclick: back.go }, icon('left'), back.label)] : []), body);
  if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0;
  const still = () => dialog.open && body.isConnected, again = { label: `Back to ${name || 'the maker'}`, go: () => makerPage(id, name, back) };
  api('GET', `/api/makerworld/${id}/maker`).then(m => {
    if (!still()) return;
    let on = m.followed, set = null, page = 0, run = 0; const grid = h('div', { class: 'mk-grid' }), foot = h('div', { class: 'stack mk-foot' }), title = h('h3');
    const follow = h('button', { class: 'with', onclick: act(async () => {
      await api('POST', '/api/foryou/maker', { id, name: m.name, avatar: m.avatar, on: !on }); on = !on; told(); if (state.tab === 'following') state.run = 0;
      toast(on ? `New models by ${m.name} show up under Following.` : `You no longer follow ${m.name}.`);
    }) }), told = () => { follow.replaceChildren(icon(on ? 'check' : 'plus'), on ? 'Following' : 'Follow'); follow.classList.toggle('primary', !on); follow.setAttribute('aria-pressed', String(on)); };
    const add = r => { grid.append(...r.models.map(x => card(x, { back: again }))); foot.replaceChildren(...(r.more ? [h('button', { onclick: () => { page++; load(); } }, 'Show more')] : !grid.children.length ? [h('p', { class: 'dim' }, 'There is nothing to show here.')] : [])); };
    const load = async () => {
      const mine = ++run; foot.replaceChildren(h('p', { class: 'dim', role: 'status' }, 'Loading…'));
      try { const r = !set && !page ? m : await api('GET', `/api/makerworld/${set ? `${set.id}/collection` : `${id}/maker`}?page=${page}`); if (mine === run) add(r); } catch (e) { if (mine === run) foot.replaceChildren(h('p', { class: 'note' }, e.message), h('button', { onclick: load }, 'Try again')); }
    };
    const sets = h('div', { class: 'mk-sets', role: 'group', 'aria-label': 'Collections' });
    const open = c => { set = c; page = 0; grid.replaceChildren(); title.textContent = c ? `${c.title} (${c.n})` : `Models (${m.total})`; [...sets.children].forEach((b, i) => b.setAttribute('aria-pressed', String((m.collections[i - 1] || null) === c))); load(); };
    sets.append(h('button', { type: 'button', onclick: () => open(null) }, h('span', { class: 'mk-pic' }, icon('layers')), h('b', { class: 'mk-clip' }, 'All models'), h('small', { class: 'dim' }, short(m.total))),
      ...m.collections.map(c => h('button', { type: 'button', onclick: () => open(c) }, h('span', { class: 'mk-pic' }, c.picture ? image(c.picture) : icon('layers')), h('b', { class: 'mk-clip', title: c.title }, c.title), h('small', { class: 'dim' }, `${c.n} ${c.n === 1 ? 'model' : 'models'}`))));
    told();
    body.replaceChildren(...[h('div', { class: 'mk-who' }, face({ by: m.name, avatar: m.avatar }), h('div', { class: 'grow' }, h('h2', null, m.name), h('p', { class: 'mk-nums' }, h('span', null, `${short(m.fans)} followers`), count('heart', m.likes, 'likes'), count('download', m.downloads, 'downloads'))),
      h('div', { class: 'mk-does' }, can() && follow, h('a', { class: 'button', href: m.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open on MakerWorld'))),
    m.bio && h('p', { class: 'words' }, m.bio), m.collections.length > 0 && sets, title, grid, foot].filter(Boolean));
    open(null);
  }, e => { if (still()) body.querySelector('[role=status]').replaceWith(h('p', { class: 'note' }, e.message)); });
}
/** The makers you follow, above their newest models. */
export const makerRow = makers => (makers.length ? h('div', { class: 'mk-makers' }, makers.map(m => h('button', { type: 'button', title: m.name, onclick: () => makerPage(m.id, m.name) }, face({ by: m.name, avatar: m.avatar }), h('small', { class: 'mk-clip' }, m.name))))
  : app.data && h('p', { class: 'dim' }, 'You don\'t follow anyone here yet. Open a model, tap its maker, then Follow. Their newest models then come together on this page.'));
