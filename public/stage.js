// The 3D stage: a build plate with a model on it, or a finished print made of its own lines. Drag to turn it, scroll or
// pinch to zoom. The model previews, the pictures on the model cards, the sliced view and the plate editor use it.
import { h, api, show, dialog, toast } from './ui.js';
import { app, icon, iconButton } from './common.js';

// Used until the slicer says how large the plate is.
export const PLATES = { u1: { x0: 0, y0: 0, x1: 270, y1: 270, height: 270 }, x1c: { x0: 0, y0: 0, x1: 256, y1: 256, height: 250 }, h2c: { x0: 0, y0: 0, x1: 325, y1: 320, height: 325 }, h3c: { x0: 0, y0: 0, x1: 325, y1: 320, height: 325 } };
const BLUE = '#3b82f6', GAP = 5;
/** A color of the page's look, as plain rgb(): the look's colors switch with light and dark. */
export const css = name => { const probe = h('i', { hidden: true, style: `color: var(${name})` }); document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return /^rgba?\(/.test(c) ? c.replace(/^rgba\(([^,]+,[^,]+,[^,]+),[^)]*\)/, 'rgb($1)') : '#888888'; };
/** Black filament would be a hole in the picture, so the darkest ones are drawn a little lighter. */
export const seen = hex => { const c = /^#[0-9a-f]{6}/i.test(hex || '') ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : [136, 136, 136], top = Math.max(...c); return top >= 58 ? `rgb(${c})` : `rgb(${c.map(v => v + 58 - top)})`; };

/** Reads the parts the server sends: a short header, then each part's corners, triangles, and the filament of each. */
export async function partsOf(s, plate = 1) {
  if (s.parts) return s.parts; // made on this page, like a design that is not saved yet
  const r = await fetch(`/api/shapes/${s.id}/parts?plate=${plate}`).catch(() => null);
  if (!r) throw new Error("Can't reach Print Bench.");
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The model could not be read.');
  const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)).trim());
  let at = 4 + n;
  return head.parts.map(p => {
    const verts = new Float32Array(buf, at, p.verts * 3); at += p.verts * 12;
    const tris = new Uint32Array(buf, at, p.tris * 3); at += p.tris * 12;
    const tint = p.tint ? new Uint8Array(buf, at, p.tris) : null; if (tint) at += Math.ceil(p.tris / 4) * 4;
    return { ...p, verts, tris, tint };
  });
}

/** A printer's plate: its surface, a 10 mm grid, the front edge in blue, and the edges of what it can print. */
export function bedOf(T, { x0, y0, x1, y1, height }) {
  const g = new T.Group(), w = x1 - x0, d = y1 - y0, line = css('--line'), mark = css('--dim'), accent = css('--accent');
  const top = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ color: css('--panel') }));
  top.position.set(x0 + w / 2, y0 + d / 2, -0.4);
  const lines = (pts, color, opacity) => new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(pts, 3)), new T.LineBasicMaterial({ color, transparent: true, opacity }));
  const grid = [], major = [];
  for (let x = Math.ceil(x0 / 10) * 10; x <= x1; x += 10) (x % 50 ? grid : major).push(x, y0, 0, x, y1, 0);
  for (let y = Math.ceil(y0 / 10) * 10; y <= y1; y += 10) (y % 50 ? grid : major).push(x0, y, 0, x1, y, 0);
  const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], edge = [], rim = [];
  box.forEach(([a, b], i) => { const [p, q] = box[(i + 1) % 4]; rim.push(a, b, 0, p, q, 0); if (height) edge.push(a, b, height, p, q, height, a, b, 0, a, b, height); });
  const front = new T.Mesh(new T.PlaneGeometry(w, 2.4), new T.MeshBasicMaterial({ color: accent }));
  front.position.set(x0 + w / 2, y0 - 1.6, -0.4);
  g.add(top, front, lines(grid, line, 0.7), lines(major, accent, 0.28), lines(rim, mark, 0.6), lines(edge, mark, 0.14));
  return g;
}

/** The scene on a canvas. small: it sits inside a page that scrolls, so it takes less of the wheel and the fingers. */
export async function stage3d(canvas, { small = false, fixed = null } = {}) {
  const T = await import('./three.js');
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch { throw new Error('This browser can\'t show 3D.'); }
  renderer.setPixelRatio(fixed ? 1 : Math.min(devicePixelRatio, 2)); renderer.localClippingEnabled = true;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, 2, 6000), lamp = new T.DirectionalLight(0xffffff, 2.1), fill = new T.DirectionalLight(0xbfd4ff, 0.5);
  camera.up.set(0, 0, 1); camera.add(lamp, fill); lamp.position.set(-0.5, 0.8, 0.9); fill.position.set(1, -0.2, 0.5);
  scene.add(camera, new T.HemisphereLight(0xffffff, 0x5b6472, 1.25));
  const orbit = { theta: -1.05, phi: 1.02, r: 400, target: new T.Vector3() };
  let frame = 0, ended = false, spin = 0, last = 0, bed = null, span = 100, live = false;
  const place = () => {
    const { theta, phi, r, target } = orbit;
    camera.position.set(target.x + r * Math.sin(phi) * Math.cos(theta), target.y + r * Math.sin(phi) * Math.sin(theta), target.z + r * Math.cos(phi));
    camera.lookAt(target);
  };
  const now = () => { place(); renderer.render(scene, camera); };
  const draw = () => { if (!frame && !ended) frame = requestAnimationFrame(t => {
    frame = 0;
    if (canvas.isConnected) live = true; else if (live) return stop();
    if (spin > 0) { const by = last ? Math.min(0.05, (t - last) * 0.00042) : 0; orbit.theta += by; spin -= by; last = t; draw(); }
    now();
  }); };
  const sized = new ResizeObserver(() => { if (!canvas.isConnected && live) return stop(); const { width, height } = canvas.getBoundingClientRect(); if (!width || !height) return; renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); fit(); draw(); });
  const stop = () => {
    if (ended) return;
    ended = true; sized.disconnect(); cancelAnimationFrame(frame);
    scene.traverse(o => { o.geometry?.dispose(); for (const m of [o.material].flat()) m?.dispose(); });
    renderer.dispose(); renderer.forceContextLoss();
  };
  if (fixed) { renderer.setSize(...fixed, false); camera.aspect = fixed[0] / fixed[1]; camera.updateProjectionMatrix(); } else sized.observe(canvas);

  // ---- looking around
  let moved = false;
  const touched = () => { spin = 0; moved = true; };
  /** As far back as the whole thing needs, also on a narrow phone. */
  const fit = () => { if (!moved) { const half = Math.tan(16 * Math.PI / 180); orbit.r = span / 2 / Math.sin(Math.atan(half * Math.min(1, camera.aspect))) * 1.02; } };
  const zoom = k => { touched(); orbit.r = Math.min(3000, Math.max(8, orbit.r / k)); draw(); };
  const turn = (a, b) => { orbit.theta -= a; orbit.phi = Math.min(1.54, Math.max(0.001, orbit.phi - b)); draw(); };
  const pan = (dx, dy) => { place(); camera.updateMatrixWorld(); const k = orbit.r * 0.0013, e = camera.matrixWorld.elements; orbit.target.addScaledVector(new T.Vector3(e[0], e[1], e[2]), -dx * k).addScaledVector(new T.Vector3(e[4], e[5], e[6]), dy * k); };
  const fingers = new Map();
  let apart = 0, mid = null, woke = !small;
  const measure = () => { const [a, b] = [...fingers.values()]; return [Math.hypot(a.x - b.x, a.y - b.y), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]; };
  if (!fixed) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => { woke = true; touched(); canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey }); if (fingers.size === 2) [apart, mid] = measure(); });
    canvas.addEventListener('pointermove', e => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY;
      if (fingers.size === 2) { const [d, m] = measure(); orbit.r = Math.min(3000, Math.max(8, orbit.r * apart / Math.max(1, d))); pan(m.x - mid.x, m.y - mid.y); [apart, mid] = [d, m]; draw(); } else if (f.pan) { pan(dx, dy); draw(); } else turn(dx * 0.009, dy * 0.009);
    });
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, e => fingers.delete(e.pointerId));
    canvas.addEventListener('pointerleave', () => { woke = !small; });
    canvas.addEventListener('wheel', e => { if (!woke && !e.ctrlKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
    canvas.addEventListener('keydown', e => { const k = { ArrowLeft: [0.15, 0], ArrowRight: [-0.15, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key]; if (k) { e.preventDefault(); touched(); turn(...k); } else if (e.key === '+' || e.key === '-') { e.preventDefault(); zoom(e.key === '+' ? 1.2 : 1 / 1.2); } });
  }

  // A flat copy of a shape on the plate, pushed away from the light. It ends where the plate ends.
  let walls = [];
  const down = new T.Matrix4().set(1, 0, 0.32, 0, 0, 1, 0.22, 0, 0, 0, 0, -0.2, 0, 0, 0, 1);
  return {
    T, scene, canvas, draw, now, stop, zoom, get ended() { return ended; },
    setBed(area) {
      if (bed) { bed.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); scene.remove(bed); }
      bed = bedOf(T, area); scene.add(bed);
      walls.splice(0, 4, new T.Plane(new T.Vector3(1, 0, 0), -area.x0), new T.Plane(new T.Vector3(-1, 0, 0), area.x1), new T.Plane(new T.Vector3(0, 1, 0), -area.y0), new T.Plane(new T.Vector3(0, -1, 0), area.y1)); draw();
    },
    shadow(mesh) {
      const dark = new T.MeshBasicMaterial({ color: new T.Color(css('--panel')).multiplyScalar(0.55), clippingPlanes: walls }), s = new T.Mesh(mesh.geometry, dark);
      s.matrixAutoUpdate = false; s.matrix.copy(down).multiply(mesh.matrix); s.frustumCulled = false; return s;
    },
    /** Looks at a box: [x0, y0, z0, x1, y1, z1]. Once someone has turned the view, it stays where they put it. */
    look([a, b, c, d, e, f], again) { if (again) moved = false; if (moved) return; orbit.target.set((a + d) / 2, (b + e) / 2, (c + f) / 2); span = Math.max(12, Math.hypot(d - a, e - b, f - c)); fit(); draw(); },
    view(kind) { spin = 0; moved = false; Object.assign(orbit, { top: { theta: -Math.PI / 2, phi: 0.001 }, front: { theta: -Math.PI / 2, phi: 1.5 }, '3d': { theta: -1.05, phi: 1.02 } }[kind]); fit(); draw(); },
    /** Once around, slowly, until someone takes over. Not for people who asked for less motion. */
    spin() { if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !moved) { spin = Math.PI * 2; last = 0; draw(); } },
  };
}

/** A part's triangles, put in order of their filament, so each filament gets its own color. */
export function shapeOf(T, p) {
  const g = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(p.verts, 3));
  if (!p.tint) return g.setIndex(new T.BufferAttribute(p.tris, 1)).addGroup(0, p.tris.length, 0), g;
  const n = new Array(16).fill(0), out = new Uint32Array(p.tris.length);
  for (const t of p.tint) n[t]++;
  const at = []; let sum = 0;
  n.forEach((c, i) => { at.push(sum); if (c) g.addGroup(sum * 3, c * 3, i); sum += c; });
  for (let i = 0; i < p.tint.length; i++) out.set(p.tris.subarray(i * 3, i * 3 + 3), at[p.tint[i]]++ * 3);
  g.setIndex(new T.BufferAttribute(out, 1));
  return g;
}

/** Puts a model on a stage. Returns what can be changed about it afterwards. */
export function putModel(st, parts, { colors, area = null, scale = 1, copies = 1 }) {
  const { T } = st, mats = Array.from({ length: 16 }, () => new T.MeshStandardMaterial({ flatShading: true, roughness: 0.62, metalness: 0.02 })), lot = new T.Group(); st.scene.add(lot);
  const tris = parts.reduce((t, p) => t + p.tris.length / 3, 0), geo = parts.map(p => shapeOf(T, p)), rims = tris < 90000 ? geo.map(g => new T.EdgesGeometry(g, 32)) : null, rim = new T.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 });
  const own = parts.map(p => { const m = p.place; return new T.Matrix4().set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1); });
  // How far the lot reaches, as the file places it.
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  parts.forEach((p, k) => { const e = own[k].elements, v = p.verts; for (let i = 0; i < v.length; i += 3) for (let a = 0; a < 3; a++) { const q = e[a] * v[i] + e[4 + a] * v[i + 1] + e[8 + a] * v[i + 2] + e[12 + a]; if (q < b[a]) b[a] = q; if (q > b[a + 3]) b[a + 3] = q; } });
  const size = () => [0, 1, 2].map(i => (b[i + 3] - b[i]) * scale);
  const paint = list => { mats.forEach((m, i) => m.color.set(seen(list[i] || list[0]))); st.draw(); };
  let fits = true;
  const lay = again => {
    const [w, l, t] = size(), bw = area ? area.x1 - area.x0 : 1e9, bl = area ? area.y1 - area.y0 : 1e9, most = Math.max(1, Math.floor((bw + GAP) / (w + GAP)));
    let cols = Math.min(copies, most, Math.max(1, Math.round(Math.sqrt(copies * (l + GAP) / (w + GAP)))));
    if (Math.ceil(copies / cols) * (l + GAP) - GAP > bl) cols = Math.min(copies, most);
    const rows = Math.ceil(copies / cols), wide = cols * (w + GAP) - GAP, deep = rows * (l + GAP) - GAP, cx = area ? (area.x0 + area.x1) / 2 : 0, cy = area ? (area.y0 + area.y1) / 2 : 0;
    fits = wide <= bw + 0.01 && deep <= bl + 0.01 && (!area?.height || t <= area.height + 0.01);
    for (const o of [...lot.children]) { if (o.userData.dark) o.material.dispose(); lot.remove(o); }
    const drawn = Math.min(copies, Math.max(1, Math.floor(4e6 / tris))); // more would not turn smoothly
    for (let i = 0; i < drawn; i++) {
      const x = cx - wide / 2 + (i % cols) * (w + GAP) + w / 2, y = cy + deep / 2 - Math.floor(i / cols) * (l + GAP) - l / 2;
      const to = new T.Matrix4().set(scale, 0, 0, x - scale * (b[0] + b[3]) / 2, 0, scale, 0, y - scale * (b[1] + b[4]) / 2, 0, 0, scale, -scale * b[2], 0, 0, 0, 1);
      geo.forEach((g, k) => {
        const m = new T.Mesh(g, mats); m.matrixAutoUpdate = false; m.matrix.copy(to).multiply(own[k]); lot.add(m);
        if (rims) { const e = new T.LineSegments(rims[k], rim); e.matrixAutoUpdate = false; e.matrix.copy(m.matrix); lot.add(e); }
        if (area && tris * drawn < 1.5e6) { const s = st.shadow(m); s.userData.dark = true; lot.add(s); }
      });
    }
    st.look([cx - wide / 2, cy - deep / 2, 0, cx + wide / 2, cy + deep / 2, t], again); st.draw();
  };
  paint(colors); lay(true);
  return { tris, size, paint, get fits() { return fits; }, set(v) { if (v.area) area = v.area; scale = v.scale ?? scale; copies = v.copies ?? copies; lay(v.again); } };
}

/** The three ways to look at it, and zooming. */
const looks = st => h('div', { class: 'looks3' }, [['3d', '3D'], ['front', 'Front'], ['top', 'Top']].map(([v, t]) => h('button', { type: 'button', class: 'small', onclick: () => st()?.view(v) }, t)),
  iconButton('plus', 'Zoom in', () => st()?.zoom(1.3), { small: true, type: 'button' }), iconButton('minus', 'Zoom out', () => st()?.zoom(1 / 1.3), { small: true, type: 'button' }));
const mm = n => (n >= 100 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, ''));

/** A model in 3D, with its size. set() changes the plate, the colors, the size or the number of copies while it is shown. */
export function modelView(s, { area = null, colors = [BLUE], plate = 1, small = false } = {}) {
  let st = null, model = null, want = { area, scale: 1, copies: 1 }, turn = 0;
  const canvas = h('canvas', { tabindex: '0', role: 'img', 'aria-label': `${s.name} in 3D. Arrow keys turn it.` }), says = h('p', { class: 'says3 small', role: 'status' }, 'Reading the model…'), facts = h('p', { class: 'facts3 num' });
  const el = h('div', { class: `view3${small ? ' small' : ''}` }, canvas, facts, says, looks(() => st));
  const tell = () => {
    const [w, l, t] = model.size();
    facts.replaceChildren(h('span', null, `${mm(w)} × ${mm(l)} × ${mm(t)} mm`), h('span', { class: 'dim' }, `${model.tris.toLocaleString()} triangles`));
    says.textContent = model.fits ? '' : want.copies > 1 ? 'These copies don\'t all fit on one plate.' : 'This is larger than the plate.'; says.classList.toggle('bad', !model.fits);
  };
  const load = async n => {
    const mine = ++turn;
    try {
      const parts = await partsOf(s, n);
      if (mine !== turn) return;
      st ??= await stage3d(canvas, { small });
      if (mine !== turn || st.ended) return;
      for (const o of st.scene.children.filter(x => x.userData.model)) { o.traverse(x => x.geometry?.dispose()); st.scene.remove(o); }
      if (want.area) st.setBed(want.area);
      const before = new Set(st.scene.children);
      model = putModel(st, parts, { ...want, colors });
      for (const o of st.scene.children) if (!before.has(o)) o.userData.model = true;
      tell(); st.spin();
    } catch (e) { says.textContent = e.message; el.classList.add('off'); }
  };
  load(plate);
  return { el, load, set(v) {
    if (v.colors) { colors = v.colors; model?.paint(colors); }
    const rest = Object.fromEntries(['area', 'scale', 'copies'].filter(k => v[k] && v[k] !== want[k]).map(k => [k, v[k]]));
    if (!Object.keys(rest).length) return;
    want = { ...want, ...rest };
    if (model) { if (rest.area) st.setBed(rest.area); model.set({ ...rest, again: !!rest.area }); tell(); }
  } };
}

/** Large, with the colors you have loaded to try on it. slice and arrange go on from there. */
export async function modelDialog(s, { slice, arrange }) {
  const { printers, sliceModels } = app.data, first = printers.find(p => sliceModels.includes(p.model)) || printers[0], look = /\.3mf$/i.test(s.name) ? await api('GET', `/api/shapes/${s.id}/slice`).catch(() => null) : null;
  const own = (look?.colors || []).map(c => c.color), view = modelView(s, { area: PLATES[first?.model] || PLATES.x1c, colors: own.length ? own : [BLUE] });
  const loaded = new Map(printers.flatMap(p => (p.status.slots || []).filter(x => x.type && x.color).map(x => [x.color.toUpperCase(), `${x.name || x.type}, in ${p.name}`]))), chips = h('div', { class: 'tries3', role: 'group', 'aria-label': 'Try a color' });
  const pick = (c, b) => { view.set({ colors: c }); for (const x of chips.children) x.setAttribute?.('aria-pressed', String(x === b)); };
  const chip = (c, title, list) => { const b = h('button', { type: 'button', class: 'try3', color: c, title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => pick(list || [c], b) }); return b; };
  chips.append(h('span', { class: 'dim small' }, 'Try a color'), ...(own.length > 1 ? [h('button', { type: 'button', class: 'small', 'aria-pressed': 'true', onclick: e => pick(own, e.currentTarget) }, 'Its own colors')] : [chip(own[0] || BLUE, own.length ? 'Its own color' : 'Blue')]), ...[...loaded].slice(0, 16).map(([c, t]) => chip(c, t)));
  const where = printers.length > 1 && h('select', { 'aria-label': 'Plate of', onchange: e => view.set({ area: PLATES[printers.find(p => p.id === +e.target.value).model] || PLATES.x1c }) }, printers.map(p => h('option', { value: p.id }, `On ${p.name}'s plate`)));
  if (where && first) where.value = first.id;
  const plates = look?.plates > 1 && h('select', { 'aria-label': 'Plate', onchange: e => view.load(+e.target.value) }, Array.from({ length: look.plates }, (_, i) => h('option', { value: i + 1 }, `Plate ${i + 1}`)));
  show(s.name, h('div', { class: 'stack' }, view.el, h('div', { class: 'row between wrap' }, chips, h('div', { class: 'row' }, plates, where))),
    h('button', { onclick: () => dialog.close() }, 'Close'), arrange && h('button', { onclick: () => { dialog.close(); arrange(); } }, 'Arrange'), slice && h('button', { class: 'primary', onclick: () => { dialog.close(); slice(); } }, 'Slice'));
  dialog.className = 'wide look preview3';
}

// ---- pictures for the model cards, drawn here once and kept on the server
const tried = new Set(); let line = Promise.resolve();
export function pictureOf(s) {
  if (tried.has(s.id) || s.size > 4e7) return;
  tried.add(s.id);
  line = line.then(async () => {
    let st;
    try {
      const parts = await partsOf(s), own = /\.3mf$/i.test(s.name) ? (await api('GET', `/api/shapes/${s.id}/slice`).catch(() => ({ colors: [] }))).colors.map(c => c.color) : [];
      st = await stage3d(h('canvas'), { fixed: [480, 360] });
      putModel(st, parts, { colors: own.length ? own : [BLUE] }); st.now();
      const png = await new Promise(ok => st.canvas.toBlob(ok, 'image/png'));
      if (png) await fetch(`/api/shapes/${s.id}/thumb`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: png });
    } catch { /* it keeps its plain icon */ } finally { st?.stop(); }
  });
}

// ---- a sliced print, made of its own lines
const BREAK = -32768;
/** Turns lines into beads of plastic. layers: [[number, top, height, how many numbers]]. Each point becomes three corners: left, top, right. */
export function beads(T, pts, layers, { unit, width = 0.45 }) {
  let np = 0, ns = 0;
  for (let i = 0; i < pts.length;) { let e = i + 4; while (e < pts.length && pts[e] !== BREAK) e += 2; const n = (e - i - 2) / 2; np += n; ns += n - 1; i = e; }
  const pos = new Float32Array(np * 9), nor = new Int8Array(np * 12), col = new Uint8Array(np * 12).fill(255), tags = new Uint16Array(np), idx = new Uint32Array(ns * 12), ends = [];
  let at = 0, v = 0, k = 0;
  for (const [, z, high, len] of layers) {
    const stop = at + len, half = width / 2, low = z - high * 0.55;
    for (let i = at; i < stop;) {
      let e = i + 4; while (e < stop && pts[e] !== BREAK) e += 2;
      const a = i + 2, n = (e - a) / 2, key = pts[i + 1], round = n > 2 && pts[a] === pts[e - 2] && pts[a + 1] === pts[e - 1];
      for (let j = 0; j < n; j++) {
        const p = a + j * 2, q = j ? p - 2 : round ? e - 4 : p, r = j < n - 1 ? p + 2 : round ? a + 2 : p;
        let dx = pts[r] - pts[q], dy = pts[r + 1] - pts[q + 1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const x = pts[p] * unit, y = pts[p + 1] * unit, o = v * 9, m = v * 12;
        pos[o] = x - dy * half; pos[o + 1] = y + dx * half; pos[o + 2] = low; pos[o + 3] = x; pos[o + 4] = y; pos[o + 5] = z; pos[o + 6] = x + dy * half; pos[o + 7] = y - dx * half; pos[o + 8] = low;
        nor[m] = -dy * 122; nor[m + 1] = dx * 122; nor[m + 2] = 30; nor[m + 6] = 127; nor[m + 8] = dy * 122; nor[m + 9] = -dx * 122; nor[m + 10] = 30;
        tags[v] = key;
        if (j) { const s = v * 3, t = s - 3; idx.set([t, t + 1, s + 1, t, s + 1, s, t + 2, s + 2, s + 1, t + 2, s + 1, t + 1], k); k += 12; }
        v++;
      }
      i = e;
    }
    at = stop; ends.push(k);
  }
  const g = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(pos, 3)).setAttribute('normal', new T.BufferAttribute(nor, 4, true)).setAttribute('color', new T.BufferAttribute(col, 4, true)).setIndex(new T.BufferAttribute(idx, 1));
  return { g, ends, tags, paint(colorOf) {
    const known = new Map(), c = new T.Color();
    for (let i = 0; i < np; i++) {
      let q = known.get(tags[i]);
      if (!q) { c.set(seen(colorOf(tags[i]))); q = [c.r, c.g, c.b].map(x => Math.round(x * 255)); known.set(tags[i], q); }
      for (let j = 0; j < 12; j += 4) { const o = i * 12 + j; col[o] = q[0]; col[o + 1] = q[1]; col[o + 2] = q[2]; }
    }
    g.attributes.color.needsUpdate = true;
  } };
}

/** A sliced file on a canvas: to(layer) shows it up to there, paint(colorOf) colors it. layerOf loads one whole layer. */
export async function printView(canvas, f, plate, ix, { area, colorOf, layerOf, small }) {
  const most = matchMedia('(pointer: coarse)').matches ? 250000 : 700000;
  const r = await fetch(`/api/files/${f.id}/solid?plate=${plate}&most=${most}`).catch(() => null);
  if (!r?.ok) throw new Error((await r?.json().catch(() => null))?.error || 'The print could not be loaded.');
  const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), { layers, whole } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)).trim());
  const st = await stage3d(canvas, { small }), { T } = st, b = beads(T, new Int16Array(buf, 4 + n), layers, ix), mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.02 });
  const mesh = new T.Mesh(b.g, mat), dark = st.shadow(mesh); mesh.frustumCulled = false;
  if (area) st.setBed(area);
  st.scene.add(mesh, dark); b.paint(colorOf);
  const [x0, y0, x1, y1] = ix.box; st.look([x0, y0, 0, x1, y1, ix.layers.at(-1).z], true); st.spin();
  let cap = null, at = -1;
  const off = () => { if (cap) { st.scene.remove(cap); cap.geometry.dispose(); cap = null; } };
  const to = i => {
    at = i; let k = 0; while (k < layers.length && layers[k][0] <= i) k++;
    b.g.setDrawRange(0, k ? b.ends[k - 1] : 0); off(); st.draw();
    // In a large print the inside is left out, so the layer on top is added whole.
    if (!whole && i < ix.layers.length - 1) layerOf(i).then(pts => { if (at !== i || st.ended) return; off(); const z = ix.layers[i].z, one = beads(T, pts, [[i, z + 0.02, Math.max(0.04, z - (ix.layers[i - 1]?.z || 0)), pts.length]], ix); one.paint(colorOf); cap = new T.Mesh(one.g, mat); cap.frustumCulled = false; st.scene.add(cap); st.draw(); }).catch(() => {});
  };
  return { st, to, keys: () => new Set(b.tags), paint(fn) { colorOf = fn; b.paint(fn); to(at); } };
}
