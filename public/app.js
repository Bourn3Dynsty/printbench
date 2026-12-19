import { $, h, api, act, toast, show, dialog, hooks } from './ui.js';
import { menuOrder, startPage, menuLinks } from './shop.js';
import { app, clock, grams, time, ACTIVE, icon, iconButton, stateOf, theme, control } from './common.js';
import { bringLink } from './desk.js';
import { phoneHint } from './phone.js';
import { quality, keptView, forgetViews } from './live.js';
import { addPrinter, queueDialog } from './jobs.js';
import { printersItems, printersTop, printersWrap, needsYou } from './printers.js';
import { queuePage, queueKey, showAs } from './queue.js';
import { passportDialog } from './passport.js';
import { carePage, careKey } from './care.js';
import { shopPage, shopKey, needCount } from './buy.js';
import { filamentPage, filamentKey } from './filament.js';
import { loadSlicers } from './programs.js';
import { takeShared, fromApp } from './share.js';
import { printArrived } from './bambu.js';
import './menu.js';
import { native, tell, onShare, listenForAlerts, openSite } from './native.js';
import { files, filesPage, historyPage, jobDialog, labelDialog } from './library.js';
import { printerPanels, renameDialog } from './printer.js';
import { allDialog } from './fleet.js';
import { homePage, homeKey } from './home.js';
import { projectsPage, projectsKey, projectDialog } from './projects.js';
import { wallPage, wallKey, stayAwake } from './wall.js';
import { searchDialog } from './search.js';
import { scanReady, startScan } from './scan.js';
import { nozzlesDue } from './wear.js';
import { openAsks, runs } from './asks.js';
import { spoolDialog } from './spools.js';
import { statsPage, loadStats } from './stats.js';
import { loadSetup, signInForm } from './setup.js';
import { checkKey, checkPage } from './checkup.js';

const picker = $('#picker'), main = $('main'), bar = $('#bar');
let tab = 'printers', only = 0, scanned = 0, part = 0; // only is the printer whose own page is open, scanned a spool from its label
let shared = false; // something was shared to Print Bench from another app
const readHash = () => { const [t, id] = location.hash.slice(1).split('/'); if (t === 'shared') { shared = true; history.replaceState(null, '', '#files'); return readHash(); } if (t === 'printer') { tab = t; only = +id || 0; } else if (t === 'spool') { tab = 'filament'; only = 0; scanned = +id || 0; } else if (t === 'check') { tab = t; only = +id || 0; } else if (t === 'project') { tab = 'projects'; only = +id || 0; } else if (t === 'part') { tab = 'history'; only = 0; part = +id || 0; } else if (t === 'queue' && id === 'day') { tab = t; only = 0; showAs('day'); } else { tab = Object.hasOwn(PAGES, t) ? t : startPage(Object.keys(PAGES)); only = 0; } };

// ---- pages
function cameraCard(p) {
  const s = p.status;
  return h('article', { class: 'card', 'aria-label': p.name },
    s.online ? keptView(p, tab) : h('figure', { class: 'camera' }, h('figcaption', null, 'Printer is offline')),
    h('section', { class: 'row between' }, h('h2', { class: 'grow' }, h('button', { class: 'title', onclick: () => app.go(`printer/${p.id}`) }, p.name)), ACTIVE.includes(s.state) && h('span', { class: 'num' }, `${s.progress}%`), stateOf(p),
      s.online && typeof s.light === 'boolean' && iconButton('light', s.light ? `Turn light off on ${p.name}` : `Turn light on for ${p.name}`, control(p, 'light', !s.light), { small: true, 'aria-pressed': s.light ? 'true' : 'false' })));
}
const firstPrinter = () => h('div', { class: 'empty' }, icon('printers'), h('h2', null, 'Add your first printer'), h('p', { class: 'dim' }, 'Print Bench looks for printers on your network. For a Bambu printer, have the access code from its screen ready.'), app.me.admin && h('button', { class: 'primary', onclick: addPrinter }, 'Add printer'), bringLink());

const PAGES = {
  home: { label: 'Overview', key: homeKey, page: () => (app.data.printers.length ? [phoneHint(), homePage()].flat().filter(Boolean) : firstPrinter()) },
  printers: { label: 'Printers', add: ['Add printer', addPrinter], admin: true, top: printersTop, items: printersItems, wrap: printersWrap, empty: firstPrinter },
  cameras: { label: 'Cameras', items: () => app.data.printers.map(p => ({ id: p.id, key: JSON.stringify([p.name, p.is_out, p.status.online, p.status.state, p.status.working, p.status.doing, p.status.progress, p.status.light]), draw: () => cameraCard(p) })), wrap: () => 'cams', empty: firstPrinter },
  queue: { label: 'Queue', badge: () => (runs() ? openAsks().length : 0) + app.data.waiting.reduce((a, w) => a + w.copies, 0) + app.data.jobs.filter(j => j.status === 'queued').length, key: queueKey, page: queuePage },
  projects: { label: 'Projects', add: ['New project', () => projectDialog()], key: projectsKey, page: () => projectsPage(only) },
  files: { label: 'Files', add: ['Add files', () => picker.click()], key: () => [app.data.designs, new Set(app.data.printers.map(p => p.model)).size, app.data.files, app.data.shapes, app.data.recipes.length > 0, app.data.inbox, app.data.downloads, app.data.desktops.map(d => ({ ...d, seen: 0 }))], page: filesPage },
  filament: { label: 'Filament', add: ['Add spool', () => spoolDialog(app.data)], key: filamentKey, page: filamentPage },
  shop: { label: 'Shop', badge: needCount, key: shopKey, page: shopPage },
  history: { label: 'History', key: () => [app.data.history, app.data.files.length, app.data.prefs], page: historyPage },
  stats: { label: 'Statistics', key: () => [app.data.trials, app.data.history[0]?.ended, app.data.history.length, app.data.history.map(j => j.status + j.reason), app.data.prefs, app.data.printers.map(p => [p.id, p.name])], page: statsPage, after: loadStats },
  care: { label: 'Maintenance', badge: () => app.data.care.filter(c => c.due).length + nozzlesDue(), key: careKey, page: () => (app.data.printers.length ? carePage() : firstPrinter()) },
  check: { label: 'Printer check', hidden: true, key: () => checkKey(only), page: () => (app.data.printers.length ? checkPage(only) : firstPrinter()) },
  wall: { label: 'Wall screen', hidden: true, key: wallKey, page: wallPage },
  setup: { label: 'Settings', badge: () => (app.me.admin && app.data.update?.behind > 0 ? 1 : 0), key: () => [app.data.update, app.data.everywhere, app.data.eyes, app.data.sliceModels, app.data.printers.map(p => [p.eye, p.clear]), app.data.detect, app.data.stagger, app.data.cheap?.on, app.data.printers.map(p => [p.id, p.name, p.host, p.status.online, p.watch]), app.data.desktops.map(d => [d.id, d.online])], page: () => h('div', { class: 'setup' }, h('p', { class: 'dim' }, 'Loading…')), after: loadSetup },
};

// ---- the frame around the pages
function summary() {
  const { printers, files, spools } = app.data;
  if (tab === 'printers' || tab === 'cameras') {
    if (!printers.length) return '';
    const n = f => printers.filter(p => f(p.status)).length, busy = n(s => ACTIVE.includes(s.state)), off = n(s => !s.online), help = printers.filter(needsYou).length;
    const next = Math.min(...printers.map(p => (p.status.state === 'printing' && p.status.remaining) || Infinity));
    return [busy ? `${busy} of ${printers.length} printing` : 'Nothing printing', next < Infinity && `next one done ${clock(next)}`, help && `${help} ${help === 1 ? 'needs' : 'need'} you`, off && `${off} offline`].filter(Boolean).join(', ');
  }
  if (tab === 'projects') { const n = app.data.projects.filter(p => !p.closed).length; return n ? `${n} open` : ''; }
  if (tab === 'files') return '';
  if (tab === 'queue') { const n = PAGES.queue.badge(), a = runs() ? openAsks().length : 0; return a ? [`${a} ${a === 1 ? 'request' : 'requests'} to answer`, n > a && `${n - a} waiting`].filter(Boolean).join(', ') : n ? `${n} ${n === 1 ? 'print' : 'prints'} waiting` : ''; }
  if (tab === 'shop') { const n = k => app.data.wants.filter(w => w.state === k).length; return [n(0) && `${n(0)} on the list`, n(1) && `${n(1)} on the way`].filter(Boolean).join(', '); }
  if (tab === 'care') { const n = PAGES.care.badge(); return n ? `${n} due` : 'Nothing is due'; }
  if (tab === 'filament') return spools.length ? `${spools.length} ${spools.length === 1 ? 'spool' : 'spools'}, ${grams(spools.reduce((a, s) => a + s.remaining, 0))} left` : '';
  return '';
}
const GROUPS = { Printing: ['home', 'printers', 'cameras', 'queue'], Files: ['projects', 'files'], Filament: ['filament', 'shop'], Insights: ['history', 'stats', 'care'] };
const PHONE = ['printers', 'cameras', 'queue', 'files', 'filament']; // the rest are behind More, where a phone has no room
function drawNav() {
  const here = tab === 'printer' || tab === 'check' ? 'printers' : tab, all = menuOrder(Object.entries(PAGES).filter(([, p]) => !p.hidden), here);
  // Section labels over the menu, as long as each section's pages stay together.
  const groupOf = k => Object.entries(GROUPS).find(([, ks]) => ks.includes(k))?.[0] || '', seq = all.map(([k]) => groupOf(k)).filter((g, i, l) => g !== l[i - 1]), labels = seq.length === new Set(seq).size;
  $('nav').replaceChildren(...all.flatMap(([k, p], i) => [k === 'setup' && h('hr'), labels && groupOf(k) && groupOf(k) !== groupOf(all[i - 1]?.[0]) && h('p', { class: 'group extra', 'aria-hidden': 'true' }, groupOf(k)), h('button', { 'data-page': k, 'aria-current': k === here && 'page', title: p.label, class: PHONE.includes(k) ? '' : 'extra', onclick: () => app.go(k) }, icon(k), h('span', { class: 'name' }, p.label), h('span', { class: 'badge', hidden: true }))].filter(Boolean)),
    ...menuLinks().map(([name, url]) => h('button', { class: 'extra', title: `${name} (opens in a new tab)`, onclick: () => openSite(url) }, icon('right'), h('span', { class: 'name' }, name))),
    ...(app.me.admin ? [h('button', { class: 'extra', title: 'Add printer', onclick: addPrinter }, icon('plus'), h('span', { class: 'name' }, 'Add printer'))] : []),
    h('button', { class: 'more', 'aria-current': !PHONE.includes(here) && 'page', onclick: () => show('More', h('div', { class: 'stack' },
      all.filter(([k]) => !PHONE.includes(k)).map(([k, p]) => h('button', { class: 'line', onclick: () => { dialog.close(); app.go(k); } }, h('span', { class: 'row' }, icon(k), p.label))),
      menuLinks().map(([name, url]) => h('button', { class: 'line', onclick: () => { dialog.close(); openSite(url); } }, h('span', { class: 'row' }, icon('right'), name)))), h('button', { onclick: () => dialog.close() }, 'Close')) }, icon('more'), h('span', { class: 'name' }, 'More'), h('span', { class: 'badge', hidden: true })));
}
/** Makes the menu wide or just its pictures. What you pick is remembered on this device. */
function flipMenu() {
  const root = document.documentElement, slim = $('aside').offsetWidth < 100;
  root.dataset.menu = slim ? 'wide' : 'slim';
  try { localStorage.setItem('menu', root.dataset.menu); } catch { /* private window */ }
}
/** The strip along the top: the menu, search, the look and who is signed in. */
function drawBar() {
  const look = iconButton(theme.dark() ? 'sun' : 'moon', theme.dark() ? 'Light look' : 'Dark look', () => { theme.set(theme.dark() ? 'light' : 'dark'); drawBar(); if (tab === 'setup') render(true); bar.querySelector('.look').focus(); }, { small: true, cls: 'look' });
  bar.replaceChildren(iconButton('menu', 'Menu wide or narrow ([)', flipMenu, { small: true, cls: 'flip' }), h('a', { class: 'brand', href: '#printers' }, h('img', { src: '/logo.svg', alt: '', width: '28', height: '28' }), h('span', null, 'Print Bench')),
    h('button', { class: 'seek', 'aria-label': 'Search (Ctrl+K)', onclick: search }, icon('search'), h('span', null, 'Search'), h('kbd', null, 'Ctrl K')), h('span', { class: 'grow' }), look,
    h('button', { class: 'me', onclick: () => app.go('setup') }, h('span', { class: 'face' }, icon('person')), h('span', { class: 'clip' }, app.me.person || (app.me.local ? 'This computer' : 'Owner'))));
}
function drawBadges() {
  let hidden = 0;
  const put = (el, n) => { if (el && el.textContent !== String(n)) el.textContent = String(n); if (el) el.hidden = !n; };
  for (const [k, p] of Object.entries(PAGES)) if (p.badge) { const n = p.badge(); if (!PHONE.includes(k)) hidden += n; put($(`nav [data-page=${k}] .badge`), n); }
  put($('nav .more .badge'), hidden);
}
let headKey = '';
/** Everything the search box can do besides finding things. */
const extras = () => [...Object.entries(PAGES).filter(([k]) => k !== 'care' || app.data.printers.length).map(([k, p]) => ({ pic: k === 'wall' ? 'full' : k, name: p.label, note: 'Page', go: k })),
  { pic: 'plus', name: 'Add files', note: 'Action', run: () => picker.click() }, { pic: 'plus', name: 'New project', note: 'Action', run: () => projectDialog() }, { pic: 'plus', name: 'Add spool', note: 'Action', run: () => spoolDialog(app.data) },
  app.data.printers.length > 1 && { pic: 'all', name: 'Control all printers', note: 'Action', run: allDialog }, { pic: 'more', name: 'Keyboard shortcuts', note: 'Help', run: () => keysDialog() }].filter(Boolean);
const search = () => searchDialog(extras(), { file: f => queueDialog(f), job: j => jobDialog(j) });
addEventListener('keydown', e => {
  if (!app.data || dialog.open) return;
  const typing = e.target.matches?.('input, select, textarea');
  if (e.key === '[' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); flipMenu(); return; }
  if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); search(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || e.target.isContentEditable) return;
  const pages = menuPages();
  if (/^[1-9]$/.test(e.key) && pages[+e.key - 1]) { e.preventDefault(); app.go(pages[+e.key - 1][0]); }
  else if (e.key === '?') { e.preventDefault(); keysDialog(); }
  else if (e.key === 'u' && app.me.role !== 'viewer') { e.preventDefault(); picker.click(); }
  else if (e.key === ',') { e.preventDefault(); app.go('setup'); }
  else if (tab === 'printer' && app.data.printers.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const all = app.data.printers, at = all.findIndex(p => p.id === only), to = all[(at + (e.key === 'ArrowLeft' ? -1 : 1) + all.length) % all.length];
    if (to) { e.preventDefault(); app.go(`printer/${to.id}`); }
  }
});
/** The pages in menu order, for the number keys. */
const menuPages = () => menuOrder(Object.entries(PAGES).filter(([, p]) => !p.hidden), tab).slice(0, 9);
function keysDialog() {
  const k = (keys, what) => h('tr', null, h('td', null, keys.map((x, i) => [i > 0 && ' or ', h('kbd', null, x)])), h('td', null, what));
  show('Keyboard shortcuts', h('div', { class: 'tablewrap' }, h('table', { class: 'keys' }, h('tbody', null,
    k(['Ctrl K', '/'], 'Search, and jump anywhere'), k(['?'], 'These shortcuts'),
    menuPages().map(([, p], i) => k([String(i + 1)], p.label)),
    k([','], 'Settings'), k(['u'], 'Add files'), k(['['], 'Menu wide or narrow'), k(['← →'], 'Previous or next printer, on a printer\'s page'), k(['Esc'], 'Close a window')))),
  h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));
}
let baseTitle = 'Print Bench';
/** While something prints, the browser tab shows how far it is and how long is left, so it can be followed from another tab. */
function tabTitle(p) {
  const on = app.data.printers.filter(x => ['printing', 'paused'].includes(x.status.state));
  const x = (p && on.includes(p) && p) || [...on].sort((a, b) => (a.status.remaining ?? 1e9) - (b.status.remaining ?? 1e9))[0];
  if (!x) return baseTitle;
  const pct = Math.round(x.status.progress || 0), left = x.status.remaining > 0 ? ` · ${time(x.status.remaining)} left` : '';
  return `${x.status.state === 'paused' ? 'Paused' : `${pct}%`}${left}${on.length > 1 && !p ? ` (+${on.length - 1})` : ''} · ${baseTitle}`;
}
function drawHead(p) {
  const page = PAGES[tab], pr = tab === 'projects' && app.data.projects.find(x => x.id === only), title = p?.name || pr?.name || page.label, sub = p ? app.data.models[p.model].name : pr ? pr.customer || 'Project' : summary(), key = JSON.stringify([tab, only, title, app.data.printers.map(x => [x.id, x.name]), app.data.spools.length > 0]);
  // The text changes every minute while printing. Buttons are left alone then, so nobody loses their place.
  if (key !== headKey) {
    headKey = key;
    document.body.dataset.page = tab === 'printer' || tab === 'check' ? 'printers' : tab; // each part of the app has its own accent color
    baseTitle = `${title} · Print Bench`;
    const all = app.data.printers, at = p ? all.findIndex(x => x.id === p.id) : 0, hop = (pic, word, by) => { const to = all[(at + by + all.length) % all.length]; return iconButton(pic, `${word}: ${to.name}`, () => app.go(`printer/${to.id}`), { small: true, cls: 'bare' }); };
    $('#title').replaceChildren(...[(p || pr) && iconButton('back', p ? 'Back to printers' : 'Back to projects', () => app.go(p ? 'printers' : 'projects'), { small: true }), p && all.length > 1 && [hop('left', 'Previous printer', -1), hop('right', 'Next printer', 1)], h('div', { class: 'grow' }, h('div', { class: 'row' }, !p && !pr && h('span', { class: 'ticon', 'aria-hidden': 'true' }, icon(tab)), h('h1', null, title), p && app.me.admin && iconButton('edit', `Rename ${p.name}`, () => renameDialog(p), { small: true })), h('p', { class: 'dim', id: 'sub' }))].flat().filter(Boolean));
    $('#actions').replaceChildren(...[...(p || pr ? [] : [tab === 'printers' && app.data.printers.length > 1 && iconButton('all', 'All printers', allDialog), tab === 'filament' && runs() && h('button', { class: 'with', onclick: () => startScan() }, icon('scan'), 'Scan'), tab === 'filament' && app.data.spools.length > 0 && iconButton('label', 'Labels', () => labelDialog(app.data.spools)),
      page.add && (runs() || (tab === 'files' && app.me.role === 'member')) && (!page.admin || app.me.admin) && iconButton('plus', page.add[0], page.add[1], { cls: 'primary' })])].filter(Boolean));
  }
  if ($('#sub').textContent !== sub) $('#sub').textContent = sub;
  const t = tabTitle(p); if (document.title !== t) { document.title = t; if (native) { const on = app.data.printers.filter(x => x.status.state === 'printing' || x.status.state === 'paused').sort((a, b) => (a.status.remaining || 1e9) - (b.status.remaining || 1e9))[0]; tell({ do: 'progress', value: on ? Math.round(on.status.progress || 0) : -1, held: on?.status.state === 'paused', title: t }); } }
}

// ---- drawing. Only what changed is replaced, and never in the middle of a click or while something is being filled in.
let drawn = new Map(), drawnTab, held = false, lastPage = '';
const typing = el => { const a = document.activeElement; return a?.matches('input:not([type=checkbox]), select') && el.contains(a); };
/** Makes wrap hold exactly these items, in order, leaving unchanged ones alone. */
function sync(wrap, items, force) {
  const old = drawn.get(wrap) || new Map(), next = new Map();
  items.forEach((item, i) => {
    const was = old.get(item.id), keep = was && !force && (was.key === item.key || typing(was.el)), el = keep ? was.el : item.draw();
    next.set(item.id, { key: keep ? was.key : item.key, el });
    if (was && was.el !== el && was.el.parentNode === wrap) {
      const inside = e => [...e.querySelectorAll('button, input, select')], at = was.el.contains(document.activeElement) ? inside(was.el).indexOf(document.activeElement) : -1;
      was.el.replaceWith(el);
      if (at >= 0) inside(el)[at]?.focus({ preventScroll: true });
    } else if (wrap.children[i] !== el) wrap.insertBefore(el, wrap.children[i] || null);
  });
  for (const [id, o] of old) if (!next.has(id)) o.el.remove();
  drawn.set(wrap, next);
}
function render(force) {
  const { data } = app;
  if (!data || (!force && held)) return;
  const p = tab === 'printer' ? data.printers.find(x => x.id === only) : null;
  if (tab === 'projects' && only && !data.projects.some(x => x.id === only)) { only = 0; history.replaceState(null, '', '#projects'); }
  if (tab === 'printer' && !p) { tab = 'printers'; only = 0; history.replaceState(null, '', '#printers'); }
  $('#notice').textContent = data.notice; $('#notice').hidden = !data.notice;
  const now = `${tab}/${only}`, page = PAGES[tab];
  if (drawnTab !== now) { drawnTab = now; forgetViews(); drawn = new Map(); lastPage = ''; main.replaceChildren(); drawNav(); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) main.animate?.([{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 200, easing: 'ease-out' }); const wall = tab === 'wall'; if (document.body.classList.toggle('wall', wall) || !wall) stayAwake(wall); }
  drawHead(p); drawBadges();
  const into = (parent, cls) => parent.querySelector(`:scope > .${cls.replaceAll(' ', '.')}`) || parent.appendChild(h('div', { class: cls }));
  if (p) {
    const wrap = into(main, 'detail');
    printerPanels(p).forEach((list, i) => sync(into(wrap, ['colA', 'colB', 'colC'][i]), list, force));
  } else if (page.items && data.printers.length) {
    if (lastPage) { main.replaceChildren(); lastPage = ''; }
    if (page.top) sync(into(main, 'top'), page.top(), force);
    const cls = page.wrap(), other = [...main.children].find(e => e.className !== 'top' && e.className !== cls);
    if (other) { drawn.delete(other); other.remove(); }
    sync(into(main, cls), page.items(), force);
  } else {
    const key = page.items ? 'empty' : JSON.stringify(page.key());
    if ((key === lastPage || typing(main)) && !force && main.childElementCount) return;
    lastPage = key; drawn = new Map();
    main.replaceChildren(...[page.items ? page.empty() : page.page()].flat()); page.after?.();
  }
  if (scanned) { const s = data.spools.find(x => x.id === scanned); scanned = 0; if (s) spoolDialog(data, s); else toast('That spool is no longer in your list.'); }
  if (part) { const id = part; part = 0; passportDialog(id); }
}
app.render = render;
app.menu = () => { drawNav(); drawBadges(); };
app.pages = () => Object.entries(PAGES).filter(([, p]) => !p.hidden).map(([k, p]) => [k, p.label]);
app.go = to => { if (location.hash.slice(1) === to) render(true); else location.hash = to; };
navigator.serviceWorker?.addEventListener('message', e => { if (typeof e.data?.go === 'string') app.go(e.data.go); }); // an alert was tapped
addEventListener('hashchange', () => { readHash(); if (dialog.open) dialog.close(); render(true); scrollTo(0, 0); });
addEventListener('pointerdown', () => { held = true; });
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => setTimeout(() => { held = false; render(); }, 50));
addEventListener('focusout', () => setTimeout(render, 0));

// ---- adding files
async function addFiles(list, printer) {
  if (!app.data) return;
  const into = tab === 'files' ? files.folder : null;
  let n = 0, last, same = [];
  for (const f of list) {
    toast(`Adding ${f.name}…`);
    try { last = await api('POST', `/api/files?name=${encodeURIComponent(f.name)}${into ? `&folder=${encodeURIComponent(into)}` : ''}`, f); n++; if (last.same) same.push(`${f.name} is the same file as ${last.same.name}${last.same.folder ? ` in ${last.same.folder}` : ''}, which was already in Files.`); } catch (e) { toast(`${f.name}: ${e.message}`); return; }
  }
  if (n) { toast(same.length ? same.join(' ') : n === 1 ? 'File added' : `${n} files added`); files.kind = last.shape ? 'models' : 'sliced'; files.folder = into; files.q = ''; if (!printer) app.go('files'); }
  if (printer && last) return printArrived(last, 'print', printer);
  if (n === 1 && list.length === 1 && runs() && matchMedia('(max-width: 760px)').matches) printArrived(last); // on a phone, straight on to printing, like Bambu Handy
}
picker.addEventListener('change', () => { addFiles([...picker.files]); picker.value = ''; });
// One file dropped on a printer goes on to printing there. Anywhere else, files are only added.
let over = null;
const aim = el => { if (over === el) return; over?.classList.remove('aimed'); over = el; over?.classList.add('aimed'); };
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); aim(runs() && app.data && e.target.closest?.('[data-printer]') || null); });
addEventListener('dragleave', e => { if (!e.relatedTarget) { document.body.classList.remove('dragging'); aim(null); } });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('dragging'); const on = +over?.dataset.printer; aim(null); const list = [...e.dataTransfer.files]; if (list.length) addFiles(list, list.length === 1 ? app.data?.printers.find(p => p.id === on) : null); });

// ---- signing in and staying connected
let events, retry, heard = false;
/** The first message holds everything. Later ones hold only what changed. */
function fold(old, news) {
  if (!old || !news.order) return { ...old, ...news };
  const { order, printers, ...rest } = news, known = new Map([...old.printers, ...printers].map(p => [p.id, p]));
  return { ...old, ...rest, printers: order.map(id => known.get(id)) };
}
let version;
async function start() {
  clearTimeout(retry);
  events?.close();
  try { app.me = await api('GET', '/api/me'); } catch { $('#lost').hidden = false; retry = setTimeout(start, 3000); return; }
  // Print Bench was updated while this page was open: load the new page, unless something is being filled in.
  version ??= app.me.version;
  if (app.me.version && version !== app.me.version && !dialog.open) { location.reload(); return; }
  $('#lost').hidden = true;
  document.body.classList.toggle('out', !app.me.signedIn);
  if (!app.me.signedIn) {
    app.data = null; drawnTab = null; headKey = ''; document.body.classList.remove('wall');
    if (dialog.open) dialog.close();
    $('#title').replaceChildren(); $('#actions').replaceChildren(); bar.replaceChildren();
    main.replaceChildren(signInForm(start, app.me.setup));
    return;
  }
  quality.local = app.me.local; hooks.look = !runs(); headKey = ''; drawBar(); loadSlicers();
  let first = true;
  events = new EventSource('/api/events');
  events.onmessage = e => { app.data = fold(first ? null : app.data, JSON.parse(e.data)); first = false; $('#lost').hidden = true; render(); if (native && !heard) { heard = true; onShare(fromApp); listenForAlerts(); scanReady(); } if (shared) { shared = false; takeShared().catch(x => toast(x.message)); } };
  events.onerror = () => { events.close(); $('#lost').hidden = false; clearTimeout(retry); retry = setTimeout(start, 3000); };
}
hooks.signedOut = start;
// Phones drop the connection while the app is in the background, so catch up at once on return.
// After half a minute out of sight the connection is closed to save data and battery. Alerts still arrive.
let away;
document.addEventListener('visibilitychange', () => {
  clearTimeout(away);
  if (document.hidden) away = setTimeout(() => { clearTimeout(retry); events?.close(); }, 30000);
  else if (app.me?.signedIn && events?.readyState !== 1) start();
});
history.scrollRestoration = 'manual'; // pages are drawn after the browser would restore an old position
readHash();
start();
