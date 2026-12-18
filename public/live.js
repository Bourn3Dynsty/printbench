// Live cameras. Each view asks for the next picture only after showing the last one, and says so
// when the picture is old. It stops by itself once it leaves the page or the app is hidden.
import { h, dialog } from './ui.js';

// Browsers allow about six requests at once to one address. Cameras share three, so buttons always get through.
let free = 3;
const line = [];
async function inTurn(fn) {
  if (free > 0) free--; else await new Promise(ok => line.push(ok));
  try { return await fn(); } finally { const next = line.shift(); if (next) next(); else free++; }
}
const wait = ms => new Promise(ok => setTimeout(ok, ms));

/** On this PC pictures are free, so they are always large. Elsewhere, cards use small ones to save mobile data. */
export const quality = { local: true };

export function liveView(p, small = false) {
  const img = h('img', { alt: `Live view of ${p.name}`, hidden: true }), note = h('figcaption', null, 'Opening the camera…');
  const el = h('figure', { class: 'camera' }, img, note);
  let last = 0, problem = '';
  const tell = () => {
    const old = last > 0 && Date.now() - last > 6000;
    el.classList.toggle('stale', !!problem || old);
    note.textContent = problem || (old ? `Not live. Last picture ${Math.round((Date.now() - last) / 1000)} s ago` : last ? 'Live' : 'Opening the camera…');
  };
  (async () => {
    const clock = setInterval(tell, 1000);
    let after = 0, shown = '';
    await wait(0);
    while (el.isConnected) {
      if (document.hidden) { await wait(500); continue; }
      try {
        const [n, blob] = await inTurn(async () => {
          const r = await fetch(`/api/printers/${p.id}/camera?after=${after}${small && !quality.local ? '&small=1' : ''}`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No picture from the camera.');
          return r.status === 204 ? [] : [Number(r.headers.get('X-Frame')), await r.blob()];
        });
        if (!blob) continue;
        after = n;
        const next = URL.createObjectURL(blob);
        img.src = next;
        await img.decode().catch(() => {});
        if (shown) URL.revokeObjectURL(shown);
        shown = next; last = Date.now(); problem = ''; img.hidden = false;
        tell();
      } catch (e) {
        problem = e instanceof TypeError ? "Can't reach Print Bench." : e.message;
        tell();
        await wait(3500);
      }
    }
    clearInterval(clock);
    if (shown) URL.revokeObjectURL(shown);
  })();
  return el;
}

function bigView(p) {
  dialog.className = 'wide';
  dialog.replaceChildren(h('div', { class: 'row between' }, h('h2', null, p.name), h('button', { onclick: () => dialog.close() }, 'Close')), liveView(p));
  if (!dialog.open) dialog.showModal();
}

// Views are kept between redraws so the picture doesn't restart.
const views = new Map();
export function keptView(p, place) {
  let v = views.get(p.id);
  if (!v || v.place !== place) {
    const el = liveView(p, true);
    el.append(h('button', { class: 'zoom', onclick: () => bigView(p) }, 'Enlarge'));
    views.set(p.id, v = { place, el });
  }
  return v.el;
}

// Every camera shows until you hide it. Which ones are hidden is remembered on this device.
const hidden = new Set(JSON.parse(localStorage.getItem('camsoff') || '[]'));
export const camOpen = p => !hidden.has(p.id);
export function toggleCam(p) {
  if (hidden.has(p.id)) hidden.delete(p.id); else { hidden.add(p.id); views.delete(p.id); }
  localStorage.setItem('camsoff', JSON.stringify([...hidden]));
}
/** Drops views from a tab that is no longer showing, so they start fresh when it opens again. */
export const forgetViews = () => views.clear();
