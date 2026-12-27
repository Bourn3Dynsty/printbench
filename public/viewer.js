// Looks inside a sliced file: the whole print in 3D, or one layer at a time from above. During a print it can follow along.
import { h, api, show, dialog, toast } from './ui.js';
import { app, choices, icon, iconButton } from './common.js';
import { bedOfModel, printView } from './stage.js';

const BREAK = -32768, LINE = 0.4; // how wide a line is drawn, in mm
// Fixed colors for each kind of line, checked to stay apart for color-blind readers. The legend names them too.
const TYPES = { light: ['#2a78d6', '#1baf7a', '#eda100', '#4a3aa7', '#e34948', '#8a8f98'], dark: ['#3987e5', '#199e70', '#c98500', '#9085e9', '#e66767', '#8a8f98'] };
const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };

/** live returns the layer being printed right now, or 0. */
export async function layerDialog(f, plate = 1, live) {
  if (!f) return toast('That file is no longer here.');
  show(f.name, layerView(f, plate, { live }), h('button', { onclick: () => dialog.close() }, 'Close'));
  dialog.className = 'wide look';
}
const plateFor = (f, [x0, y0, x1, y1]) => { const m = Object.entries(app.data.models).find(([, x]) => x.name === f.meta.printerModel)?.[0] || (/\.gcode$/i.test(f.name) ? 'u1' : ''); return bedOfModel(m) || { x0: Math.min(0, x0), y0: Math.min(0, y0), x1: Math.max(256, x1), y1: Math.max(256, y1) }; };

/** The view itself, to put on any page. small: inside a page that scrolls. */
export function layerView(f, plate = 1, o = {}) {
  const status = h('p', { class: 'dim', role: 'status' }, 'Reading the file. A large one can take a while the first time.'), body = h('div', { class: 'stack' }, status);
  fill(body, status, f, plate, o);
  return body;
}
async function fill(body, status, f, plate, { live, small = false }) {
  let ix;
  try { ix = await api('GET', `/api/files/${f.id}/layers?plate=${plate}`); } catch (e) { status.textContent = e.message; return; }
  if (!body.isConnected) return;

  const n = ix.layers.length, filaments = new Map((f.meta.plates.find(p => p.index === plate)?.filaments || []).map(x => [x.id - 1, x])), kept = new Map();
  const canvas = h('canvas', { role: 'img', tabindex: '0' }), info = h('p', { class: 'num' }), legend = h('div', { class: 'legend' }), slider = h('input', { type: 'range', min: '1', max: String(n), value: '1', 'aria-label': 'Layer' });
  const solid = h('canvas', { role: 'img', tabindex: '0', 'aria-label': `${f.name} in 3D. Arrow keys turn it.` }), wait = h('p', { class: 'says3 small', role: 'status' });
  let deep = read('layersAs', '3d') === '3d', view = null, opening = null;
  let by = read('layersBy', 'filament'), at = 0, follow = !!live?.(), zoom = 1, pan = [0, 0], playing = null, wanted = 0;
  const colorOf = key => (by === 'type' ? TYPES[isDark() ? 'dark' : 'light'][key >> 6] : filaments.get(key & 63)?.color || '#2a78d6');
  const load = i => {
    if (!kept.has(i)) {
      if (kept.size > 60) kept.delete(kept.keys().next().value);
      kept.set(i, fetch(`/api/files/${f.id}/layer?plate=${plate}&n=${i}`).then(r => { if (!r.ok) throw new Error('That layer could not be loaded.'); return r.arrayBuffer(); }).then(b => new Int16Array(b)).catch(e => { kept.delete(i); throw e; }));
    }
    return kept.get(i);
  };
  const paint = (c, pts, scale, faint) => {
    const runs = new Map(); // one stroke per color is far quicker than one per line
    for (let i = 0; i < pts.length;) {
      const color = faint || colorOf(pts[i + 1]);
      let path = runs.get(color);
      if (!path) runs.set(color, path = new Path2D());
      path.moveTo(pts[i + 2] * ix.unit, pts[i + 3] * ix.unit);
      for (i += 4; i < pts.length && pts[i] !== BREAK; i += 2) path.lineTo(pts[i] * ix.unit, pts[i + 1] * ix.unit);
    }
    c.lineWidth = Math.max(LINE, 1 / scale);
    for (const [color, path] of runs) { c.strokeStyle = color; c.stroke(path); }
  };
  const tell = (i, keys) => {
    info.textContent = `Layer ${i + 1} of ${n}, ${ix.layers[i].z} mm high${follow ? ', printing now' : ''}`;
    const used = new Set([...keys].map(k => (by === 'type' ? k >> 6 : k & 63)));
    legend.replaceChildren(...[...used].sort((a, b) => a - b).map(k => h('span', null, h('span', { class: 'dot', color: colorOf(by === 'type' ? k << 6 : k) }), by === 'type' ? ix.kinds[k] : `${filaments.get(k)?.type || 'Filament'} ${k + 1}`)));
  };
  /** The whole print, up to the layer chosen. A browser without 3D gets the flat view. */
  async function drawSolid() {
    if (!view) {
      wait.textContent = 'Building the print in 3D…';
      opening ??= printView(solid, f, plate, ix, { area: plateFor(f, ix.box), colorOf, layerOf: load, small });
      try { view = await opening; } catch (e) { opening = null; if (!body.isConnected) return; toast(e.message); deep = false; as(); return; }
      wait.textContent = '';
    }
    if (view.st.ended || !deep) return;
    view.to(at); tell(at, view.keys());
  }
  async function draw() {
    if (deep) return drawSolid();
    const mine = ++wanted, i = at;
    let pts, under;
    try { [pts, under] = await Promise.all([load(i), i ? load(i - 1) : null]); } catch (e) { info.textContent = e.message; return; }
    if (mine !== wanted || !canvas.isConnected) return;
    const dpr = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, t = canvas.clientHeight, [x0, y0, x1, y1] = ix.box;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(t * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(t * dpr); }
    const fit = Math.min(w / (x1 - x0 + 8), t / (y1 - y0 + 8)) * zoom, c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(fit * dpr, 0, 0, -fit * dpr, (w / 2 + pan[0] - (x0 + x1) / 2 * fit) * dpr, (t / 2 + pan[1] + (y0 + y1) / 2 * fit) * dpr);
    c.lineCap = c.lineJoin = 'round';
    if (under) paint(c, under, fit, isDark() ? 'rgb(255 255 255 / .12)' : 'rgb(0 0 0 / .12)');
    paint(c, pts, fit);
    canvas.setAttribute('aria-label', `The lines of layer ${i + 1} of ${n}`);
    const seen = new Set();
    for (let k = 0; k < pts.length - 1; k++) if (pts[k] === BREAK) seen.add(pts[k + 1]);
    tell(i, seen);
    if (i + 1 < n) load(i + 1).catch(() => {});
  }
  const go = v => { at = Math.max(0, Math.min(n - 1, v)); slider.value = String(at + 1); draw(); };
  const mine = v => { follow = false; now?.setAttribute('aria-pressed', 'false'); go(v); };
  const stop = () => { clearInterval(playing); playing = null; play.replaceChildren(icon('play')); play.title = 'Play'; play.setAttribute('aria-label', 'Play'); };
  const begin = () => {
    if (at >= n - 1) at = 0;
    play.replaceChildren(icon('pause')); play.title = 'Pause'; play.setAttribute('aria-label', 'Pause');
    playing = setInterval(() => { if (!body.isConnected || at >= n - 1) stop(); else mine(at + Math.max(1, Math.round(n / 240))); }, 70);
  };
  const play = iconButton('play', 'Play', () => (playing ? stop() : begin()), { small: true });
  const now = live?.() ? h('button', { 'aria-pressed': 'true', class: 'toggle', onclick: () => { stop(); follow = true; now.setAttribute('aria-pressed', 'true'); go(live() - 1); } }, 'Follow the print') : null;
  const as = () => { canvas.hidden = deep; solid.hidden = !deep; looks.hidden = !deep; wait.textContent = ''; draw(); };
  const looks = h('div', { class: 'looks3' }, [['3d', '3D'], ['front', 'Front'], ['top', 'Top']].map(([v, t]) => h('button', { type: 'button', class: 'small', onclick: () => view?.st.view(v) }, t)));
  const size = k => { if (deep) return view?.st.zoom(k); const was = zoom; zoom = Math.max(1, Math.min(30, zoom * k)); pan = zoom === 1 ? [0, 0] : pan.map(v => v * zoom / was); draw(); };
  slider.addEventListener('input', () => { stop(); mine(+slider.value - 1); });
  canvas.addEventListener('wheel', e => { e.preventDefault(); size(e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });
  canvas.addEventListener('keydown', e => { const k = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key]; if (k) { e.preventDefault(); stop(); mine(at + k); } });
  let from = null;
  canvas.addEventListener('pointerdown', e => { if (zoom > 1) { from = [e.clientX - pan[0], e.clientY - pan[1]]; canvas.setPointerCapture(e.pointerId); } });
  canvas.addEventListener('pointermove', e => { if (from) { pan = [e.clientX - from[0], e.clientY - from[1]]; draw(); } });
  for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { from = null; });
  body.replaceChildren(h('div', { class: 'row between wrap' }, info, h('div', { class: 'row' }, now, 
      choices('View', [['3d', '3D'], ['flat', 'Layer']], deep ? '3d' : 'flat', v => { deep = v === '3d'; try { localStorage.setItem('layersAs', v); } catch { /* private window */ } as(); }),
      choices('Color by', [['filament', 'Filament'], ['type', 'Line type']], by, v => { by = v; try { localStorage.setItem('layersBy', v); } catch { /* private window */ } view?.paint(colorOf); draw(); }))),
    h('div', { class: `stage${small ? ' small' : ''}` }, canvas, solid, wait, looks, h('div', { class: 'zooms' }, iconButton('plus', 'Zoom in', () => size(1.5), { small: true }), iconButton('minus', 'Zoom out', () => size(1 / 1.5), { small: true }))),
    h('div', { class: 'row layerbar' }, play, iconButton('down', 'One layer down', () => { stop(); mine(at - 1); }, { small: true }), slider, iconButton('up', 'One layer up', () => { stop(); mine(at + 1); }, { small: true })), legend);
  new ResizeObserver(() => canvas.isConnected && !deep && draw()).observe(canvas);
  canvas.hidden = deep; solid.hidden = looks.hidden = !deep;
  go(follow ? live() - 1 : deep ? n - 1 : Math.floor(n / 2));
  if (live) { const beat = setInterval(() => { if (!body.isConnected) { clearInterval(beat); return; } const l = live(); if (follow && l && l - 1 !== at) go(l - 1); }, 1000); }
}
