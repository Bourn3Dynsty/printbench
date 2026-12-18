// A right click on a card or a row opens a small menu with everything its buttons do, right where the pointer is.
import { h } from './ui.js';

const ITEM = '.card, .prow, .queue > li, .spools > li, tbody tr', OWN = 'a[href], input, select, textarea, video, canvas, dialog, [contenteditable]';
let box = null, from = null;
function shut(back) { if (!box) return; box.remove(); box = null; if (back) from?.focus?.(); }
const nameOf = b => (b.getAttribute('aria-label') || b.innerText || b.title || '').replace(/\s+/g, ' ').trim();

/** What the card offers, each thing once. Buttons that can't be used now stay out. */
function actions(card) {
  const seen = new Set();
  return [...card.querySelectorAll('button:not(.link):not(.chip), a.button')].filter(b => {
    const t = nameOf(b); if (!t || b.disabled || seen.has(t) || !b.getClientRects().length) return false;
    seen.add(t); return true;
  }).slice(0, 16);
}
addEventListener('contextmenu', e => {
  shut();
  // Shift gives the browser's own menu, and so do links, fields, pictures of a camera and selected text.
  const card = !e.shiftKey && !e.target.closest?.(OWN) && String(getSelection()) === '' && e.target.closest?.(ITEM), list = card ? actions(card) : [];
  if (!list.length) return;
  e.preventDefault(); from = document.activeElement;
  box = h('div', { class: 'ctx', role: 'menu', 'aria-label': card.getAttribute('aria-label') || 'Actions' }, list.map(b => {
    const pic = b.querySelector('svg')?.cloneNode(true), title = b.classList.contains('title');
    return h('button', { role: 'menuitem', class: b.classList.contains('danger') ? 'danger' : null, onclick: () => { shut(); b.click(); } }, h('span', { class: 'ctxpic' }, pic), title ? `Open ${nameOf(b)}` : nameOf(b));
  }));
  document.body.append(box);
  box.style.left = `${Math.max(8, Math.min(e.clientX, innerWidth - box.offsetWidth - 8))}px`; box.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - box.offsetHeight - 8))}px`;
  box.firstChild.focus({ preventScroll: true });
});
addEventListener('pointerdown', e => { if (box && !box.contains(e.target)) shut(); }, true);
addEventListener('scroll', e => { if (box && !box.contains(e.target)) shut(); }, true); addEventListener('resize', () => shut()); addEventListener('hashchange', () => shut());
addEventListener('keydown', e => {
  if (!box) return;
  const all = [...box.children], i = all.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
  if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); shut(true); } else if (to !== undefined) { e.preventDefault(); all[to % all.length].focus(); }
}, true);
