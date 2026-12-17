// The plate editor: a model's parts on the build plate of one of your printers, in 3D. Drag them around, turn them,
// put a face down, size them, add copies, then slice exactly that. Works with a mouse and with fingers.
import { h, api, toast } from './ui.js';
import { app, icon, iconButton } from './common.js';

const GAP = 5; // mm between parts when they are laid out
// Used until the slicer says how large the plate is.
const PLATES = { u1: { x0: 0, y0: 0, x1: 270, y1: 270, height: 270 }, x1c: { x0: 0, y0: 0, x1: 256, y1: 256, height: 250 }, h2c: { x0: 0, y0: 0, x1: 325, y1: 320, height: 325 }, h3c: { x0: 0, y0: 0, x1: 325, y1: 320, height: 325 } };
const saved = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const keep = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private window */ } };
/** A color of the page's look, as plain rgb(): the look's colors switch with light and dark. */
const css = name => { const probe = h('i', { hidden: true, style: `color: var(${name})` }); document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return /^rgba?\(/.test(c) ? c.replace(/^rgba\(([^,]+,[^,]+,[^,]+),[^)]*\)/, 'rgb($1)') : '#888888'; };
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Reads the parts the server sends: a short header, then each part's corners and triangles. */
async function partsOf(s, plate) {
  const r = await fetch(`/api/shapes/${s.id}/parts?plate=${plate}`).catch(() => null);
  if (!r) throw new Error("Can't reach Print Bench.");
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The model could not be read.');
  const buf = await r.arrayBuffer(), n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)).trim());
  let at = 4 + n;
  return head.parts.map(p => {
    const verts = new Float32Array(buf, at, p.verts * 3); at += p.verts * 12;
    const tris = new Uint32Array(buf, at, p.tris * 3); at += p.tris * 12;
    return { ...p, verts, tris };
  });
}

export async function plateEditor(s, { printerId } = {}) {
  const [T, look] = await Promise.all([import('./three.js'), /\.3mf$/i.test(s.name) ? api('GET', `/api/shapes/${s.id}/slice`).catch(() => ({ plates: 1 })) : { plates: 1 }]), plates = look.plates || 1;
  const { sliceDialog } = await import('./slicer.js');
  const printers = app.data.printers, can = p => app.data.sliceModels.includes(p.model);
  if (!printers.length) return toast('Add a printer first.');
  const was = saved(`plate-${s.id}`) || {};
  let printer = printers.find(p => p.id === printerId) || printers.find(p => p.id === was.printerId) || printers.find(can) || printers[0];
  let touched = false, plate = Math.min(plates, was.plate || 1), area = PLATES[printer.model] || PLATES.x1c, parts = [], items = [], chosen = null, flat = false, frame = 0;

  // ---- the page around it
  const canvas = h('canvas', { class: 'stage', 'aria-label': `${s.name} on the plate. Drag a part to move it.` });
  const note = h('p', { class: 'small', role: 'status' }), side = h('div', { class: 'side stack' }), list = h('ul', { class: 'parts' });
  const where = h('select', { 'aria-label': 'Printer', onchange: () => { printer = printers.find(p => p.id === +where.value); bed(); } }, printers.map(p => h('option', { value: p.id }, p.name)));
  where.value = printer.id;
  const plateSel = plates > 1 && h('select', { 'aria-label': 'Plate', onchange: () => load(+plateSel.value) }, Array.from({ length: plates }, (_, i) => h('option', { value: i + 1 }, `Plate ${i + 1}`)));
  if (plateSel) plateSel.value = plate;
  const slice = h('button', { class: 'primary', onclick: () => go() }, 'Slice');
  const dlg = h('dialog', { class: 'plateed', 'aria-label': `Arrange ${s.name}` },
    h('header', { class: 'row' }, h('h2', { class: 'grow clip' }, s.name), iconButton('close', 'Close', () => dlg.close(), { small: true })),
    h('div', { class: 'row tools' }, where, plateSel,
      iconButton('all', 'Arrange', () => { arrange(); }, { title: 'Lay every part out on the plate' }),
      iconButton('up', 'Top', () => view('top'), { small: true }), iconButton('projects', '3D', () => view('3d'), { small: true })),
    h('div', { class: 'work' }, h('div', { class: 'view' }, canvas, h('p', { class: 'hint small' }, matchMedia('(pointer: coarse)').matches ? 'Drag a part to move it. Drag the plate to look around, pinch to zoom.' : 'Drag a part to move it. Drag the plate to look around, right-drag to pan, scroll to zoom.')), side),
    h('footer', { class: 'row' }, h('div', { class: 'grow' }, note), slice));
  document.body.append(dlg);
  dlg.addEventListener('close', () => { stop(); dlg.remove(); });
  dlg.showModal();

  // ---- the 3D scene. Z is up, as on the printer; millimeters throughout.
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); // the page's own background shows through
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, 1, 1, 5000), lamp = new T.DirectionalLight(0xffffff, 1.6);
  camera.up.set(0, 0, 1); camera.add(lamp); lamp.position.set(-0.4, 0.6, 1);
  scene.add(camera, new T.HemisphereLight(0xffffff, 0x6b7280, 1.4));
  const bedGroup = new T.Group(), shown = new T.Group(); scene.add(bedGroup, shown);
  const orbit = { theta: -Math.PI / 2, phi: 0.95, r: 500, target: new T.Vector3() };
  const ray = new T.Raycaster(), floor = new T.Plane(new T.Vector3(0, 0, 1), 0);
  const colors = () => ({ part: css('--dim'), chosen: css('--accent'), bad: css('--bad'), bed: css('--panel'), line: css('--line'), mark: css('--dim') });

  const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); renderer.render(scene, camera); }); };
  const place = () => {
    const { theta, phi, r, target } = orbit;
    camera.position.set(target.x + r * Math.sin(phi) * Math.cos(theta), target.y + r * Math.sin(phi) * Math.sin(theta), target.z + r * Math.cos(phi));
    camera.lookAt(target);
  };
  const fit = new ResizeObserver(() => { const { width, height } = canvas.getBoundingClientRect(); if (!width || !height) return; renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); draw(); });
  fit.observe(canvas);
  const stop = () => { fit.disconnect(); cancelAnimationFrame(frame); for (const p of parts) p.geo?.dispose(); renderer.dispose(); renderer.forceContextLoss(); };

  /** The plate of the chosen printer: its surface, a 10 mm grid and the edge of what it can print. */
  function bed() {
    keep(`plate-${s.id}`, { ...saved(`plate-${s.id}`), printerId: printer.id });
    area = PLATES[printer.model] || PLATES.x1c;
    slice.disabled = !can(printer); slice.title = can(printer) ? '' : 'Slicing needs Bambu Studio or Snapmaker Orca for this printer, on the server or your desktop.';
    if (can(printer)) fetch(`/api/slice?model=${printer.model}&nozzle=0.4`).then(r => (r.ok ? r.json() : null)).then(c => { const a = c?.area; if (a && [a.x0, a.y0, a.x1, a.y1].every(Number.isFinite) && a.x1 - a.x0 > 50 && a.y1 - a.y0 > 50) { area = { ...a, height: a.height || area.height }; build(); } }).catch(() => {});
    build();
  }
  function build() {
    const c = colors(), { x0, y0, x1, y1, height } = area, w = x1 - x0, d = y1 - y0;
    for (const o of [...bedGroup.children]) { o.geometry.dispose(); bedGroup.remove(o); }
    const top = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ color: c.bed }));
    top.position.set(x0 + w / 2, y0 + d / 2, -0.05);
    const lines = (pts, color, opacity = 1) => new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(pts, 3)), new T.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
    const grid = [], major = [];
    for (let x = Math.ceil(x0 / 10) * 10; x <= x1; x += 10) (x % 50 ? grid : major).push(x, y0, 0, x, y1, 0);
    for (let y = Math.ceil(y0 / 10) * 10; y <= y1; y += 10) (y % 50 ? grid : major).push(x0, y, 0, x1, y, 0);
    const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], edge = [];
    box.forEach(([a, b], i) => { const [p, q] = box[(i + 1) % 4]; edge.push(a, b, 0, p, q, 0, a, b, height, p, q, height, a, b, 0, a, b, height); });
    bedGroup.add(top, lines(grid, c.line, 0.7), lines(major, c.mark, 0.5), lines(edge, c.mark, 0.18));
    if (check().off && !touched) arrange(true); // the slicer's plate can be a little smaller than the one guessed
    draw();
  }

  // ---- each part on the plate. turn and flat turn it, size scales it, x and y are where the middle of its footprint is.
  function mat(it) {
    const z = it.turn * Math.PI / 180, c = Math.cos(z), si = Math.sin(z);
    const rz = new T.Matrix3().set(c, -si, 0, si, c, 0, 0, 0, 1);
    return rz.multiply(it.flat.clone()).multiplyScalar(it.size);
  }
  /** Where the part reaches, once turned and sized, before it is moved. */
  function reach(it) {
    const e = mat(it).elements, v = parts[it.part].verts, b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2], X = e[0] * x + e[3] * y + e[6] * z, Y = e[1] * x + e[4] * y + e[7] * z, Z = e[2] * x + e[5] * y + e[8] * z;
      if (X < b[0]) b[0] = X; if (X > b[1]) b[1] = X; if (Y < b[2]) b[2] = Y; if (Y > b[3]) b[3] = Y; if (Z < b[4]) b[4] = Z; if (Z > b[5]) b[5] = Z;
    }
    it.lin = e; it.reach = b;
  }
  /** Its footprint on the plate and its height. */
  const box = it => { const [a, b, c, d, , f] = it.reach, w = b - a, l = d - c; return { x0: it.x - w / 2, x1: it.x + w / 2, y0: it.y - l / 2, y1: it.y + l / 2, w, l, height: f - it.reach[4] }; };
  /** The twelve numbers a 3MF places it with. */
  const numbers = it => { const e = it.lin, [a, b, c, d, z] = it.reach; return [...e, it.x - (a + b) / 2, it.y - (c + d) / 2, -z].map(n => round(n, 5)); };
  function move(it) {
    const m = numbers(it);
    it.mesh.matrix.set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1);
    it.mesh.matrixWorldNeedsUpdate = true;
  }
  function make(part, from = {}) {
    const p = parts[part];
    p.geo ??= new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(p.verts, 3)).setIndex(new T.BufferAttribute(p.tris, 1));
    const mesh = new T.Mesh(p.geo, new T.MeshStandardMaterial({ color: colors().part, flatShading: true, roughness: 0.75, metalness: 0 }));
    mesh.matrixAutoUpdate = false;
    const it = { part, turn: 0, size: 1, x: 0, y: 0, ...from, flat: from.flat ? from.flat.clone() : new T.Matrix3(), mesh };
    mesh.userData.it = it; shown.add(mesh);
    reach(it); move(it);
    return it;
  }
  /** How the file itself places a part: its own turn and size are kept. */
  function start(part) {
    const q = parts[part].place, L = new T.Matrix3().fromArray(q.slice(0, 9)), size = Math.cbrt(Math.abs(L.determinant())) || 1;
    const it = make(part, { flat: L.multiplyScalar(1 / size), size, size0: size });
    it.x = q[9] + (it.reach[0] + it.reach[1]) / 2; it.y = q[10] + (it.reach[2] + it.reach[3]) / 2;
    move(it);
    return it;
  }
  const remove = it => { shown.remove(it.mesh); it.mesh.material.dispose(); items = items.filter(x => x !== it); if (chosen === it) chosen = null; };

  // ---- what is wrong with the layout
  function check() {
    const c = colors(), bad = new Set(), says = [];
    const boxes = items.map(box);
    items.forEach((it, i) => {
      const b = boxes[i];
      if (b.x0 < area.x0 - 0.01 || b.x1 > area.x1 + 0.01 || b.y0 < area.y0 - 0.01 || b.y1 > area.y1 + 0.01) { bad.add(it); says.push(`${label(it)} is not fully on the plate.`); }
      else if (area.height && b.height > area.height + 0.01) { bad.add(it); says.push(`${label(it)} is taller than ${printer.name} can print (${round(area.height, 0)} mm).`); }
      for (let j = i + 1; j < items.length; j++) {
        const o = boxes[j];
        if (b.x0 < o.x1 - 0.2 && o.x0 < b.x1 - 0.2 && b.y0 < o.y1 - 0.2 && o.y0 < b.y1 - 0.2) { bad.add(it); bad.add(items[j]); says.push(`${label(it)} and ${label(items[j])} may touch.`); }
      }
    });
    for (const it of items) it.mesh.material.color.set(bad.has(it) ? c.bad : it === chosen ? c.chosen : c.part);
    const off = says.some(x => /not fully|taller/.test(x));
    note.className = `small ${says.length ? 'warn-text' : 'dim'}`;
    note.textContent = says.length ? `${says.slice(0, 2).join(' ')}${says.length > 2 ? ` And ${says.length - 2} more.` : ''}` : `${items.length} ${items.length === 1 ? 'part' : 'parts'} on ${printer.name}'s plate. Ready to slice.`;
    slice.dataset.off = off ? '1' : '';
    return { off, says };
  }
  const label = it => { const same = items.filter(x => x.part === it.part); return same.length > 1 ? `${parts[it.part].name} ${same.indexOf(it) + 1}` : parts[it.part].name; };

  /** Puts every part down in rows, the tallest footprints first, and centers the lot on the plate. */
  function arrange(quiet) {
    const w = area.x1 - area.x0, all = items.map(it => ({ it, b: box(it) })).sort((a, b) => b.b.l - a.b.l || b.b.w - a.b.w);
    let x = 0, y = 0, row = 0, wide = 0, lost = 0;
    for (const a of all) {
      if (x && x + a.b.w > w) { y += row + GAP; x = 0; row = 0; }
      a.at = [x + a.b.w / 2, y + a.b.l / 2]; x += a.b.w + GAP; row = Math.max(row, a.b.l); wide = Math.max(wide, x - GAP);
    }
    const tall = y + row, dx = area.x0 + (w - wide) / 2, dy = area.y0 + ((area.y1 - area.y0) - tall) / 2;
    if (tall > area.y1 - area.y0 || wide > w) lost = 1;
    for (const a of all) { a.it.x = round(a.at[0] + Math.max(dx, area.x0), 2); a.it.y = round(a.at[1] + Math.max(dy, area.y0), 2); move(a.it); }
    save(); show(); check(); draw();
    if (lost && !quiet) toast('Not everything fits on one plate. Remove a copy or make the parts smaller.');
  }
  /** A free place for one more copy, as near the original as there is. */
  function spot(it, near) {
    const b = box(it), others = items.filter(x => x !== it).map(box), free = (x, y) => x - b.w / 2 >= area.x0 && x + b.w / 2 <= area.x1 && y - b.l / 2 >= area.y0 && y + b.l / 2 <= area.y1 && others.every(o => x - b.w / 2 >= o.x1 + GAP - 0.01 || x + b.w / 2 <= o.x0 - GAP + 0.01 || y - b.l / 2 >= o.y1 + GAP - 0.01 || y + b.l / 2 <= o.y0 - GAP + 0.01);
    let best = null;
    for (let y = area.y0 + b.l / 2; y <= area.y1 - b.l / 2; y += 2) for (let x = area.x0 + b.w / 2; x <= area.x1 - b.w / 2; x += 2) {
      if (!free(x, y)) continue;
      const d = (x - near.x) ** 2 + (y - near.y) ** 2;
      if (!best || d < best[2]) best = [x, y, d];
    }
    return best;
  }

  // ---- the panel beside the plate
  const num = (value, min, max, step, set, label) => h('input', { type: 'number', value: String(value), min: String(min), max: String(max), step: String(step), 'aria-label': label, inputmode: 'decimal', onchange: e => { const v = +e.target.value; if (Number.isFinite(v)) set(Math.min(max, Math.max(min, v))); } });
  function changed(it) { touched = true; reach(it); move(it); save(); check(); draw(); }
  function show() {
    list.replaceChildren(...items.map(it => h('li', null, h('button', { class: `line${it === chosen ? ' on' : ''}`, onclick: () => pick(it) }, label(it)))));
    if (!chosen) {
      side.replaceChildren(h('p', { class: 'dim small' }, 'Tap a part to move, turn or size it.'), list);
      return;
    }
    const it = chosen, b = box(it), same = items.filter(x => x.part === it.part).length;
    const turn = by => { it.turn = ((it.turn + by) % 360 + 360) % 360; changed(it); show(); };
    side.replaceChildren(
      h('h3', { class: 'clip' }, label(it)), h('p', { class: 'dim small num' }, `${round(b.w)} × ${round(b.l)} × ${round(b.height)} mm`),
      h('div', { class: 'pair' }, h('label', { class: 'field' }, 'X (mm)', num(round(it.x), -9999, 9999, 0.1, v => { it.x = v; changed(it); }, 'X')), h('label', { class: 'field' }, 'Y (mm)', num(round(it.y), -9999, 9999, 0.1, v => { it.y = v; changed(it); }, 'Y'))),
      h('label', { class: 'field' }, 'Turn (°)', num(round(it.turn), 0, 359.9, 1, v => { it.turn = v; changed(it); show(); }, 'Turn in degrees')),
      h('div', { class: 'row wrap' }, [-90, -15, 15, 90].map(by => h('button', { type: 'button', class: 'small', onclick: () => turn(by) }, `${by > 0 ? '+' : '−'}${Math.abs(by)}°`))),
      h('button', { type: 'button', class: flat ? 'primary' : '', 'aria-pressed': String(flat), onclick: () => { flat = !flat; canvas.classList.toggle('picking', flat); show(); } }, flat ? 'Now tap the face to put down…' : 'Put a face down'),
      h('label', { class: 'field' }, 'Size (%)', num(round(it.size / (it.size0 || 1) * 100), 1, 1000, 1, v => { it.size = (it.size0 || 1) * v / 100; changed(it); show(); }, 'Size in percent')),
      h('div', { class: 'row between' }, h('span', null, 'Copies of this part'), h('div', { class: 'row' },
        h('button', { type: 'button', class: 'square', 'aria-label': 'One copy less', disabled: same < 2, onclick: () => { const last = items.filter(x => x.part === it.part).pop(); remove(last); pick(items.find(x => x.part === it.part) || null); } }, icon('minus')),
        h('span', { class: 'num', 'aria-live': 'polite' }, String(same)),
        h('button', { type: 'button', class: 'square', 'aria-label': 'One copy more', onclick: () => copy(it) }, icon('plus')))),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { it.flat = it.flat0.clone(); it.turn = 0; it.size = it.size0 || 1; changed(it); show(); } }, 'Undo turns and size'),
        h('button', { type: 'button', class: 'danger', disabled: items.length < 2, onclick: () => { remove(it); show(); check(); save(); draw(); } }, 'Remove')),
      list);
  }
  function copy(it) {
    const n = make(it.part, { turn: it.turn, size: it.size, size0: it.size0, flat: it.flat, flat0: it.flat0, x: it.x, y: it.y });
    items.push(n);
    const at = spot(n, it);
    if (at) { n.x = at[0]; n.y = at[1]; move(n); pick(n); save(); } else { arrange(); pick(n); }
  }
  function pick(it) { chosen = it; flat = false; canvas.classList.remove('picking'); show(); check(); draw(); }

  /** Remembered for next time, for this model. */
  function save() {
    keep(`plate-${s.id}`, { printerId: printer.id, plate, seen: true, parts: parts.length, items: items.map(it => ({ part: it.part, turn: it.turn, size: it.size, x: it.x, y: it.y, flat: it.flat.toArray() })) });
  }

  // ---- looking around and moving parts, with a mouse or fingers
  function view(kind) {
    if (kind === 'top') { orbit.phi = 0.001; orbit.theta = -Math.PI / 2; } else { orbit.phi = 0.95; orbit.theta = -Math.PI / 2; }
    orbit.r = Math.max(area.x1 - area.x0, area.y1 - area.y0) * 1.75; orbit.target.set((area.x0 + area.x1) / 2, (area.y0 + area.y1) / 2, 0); draw();
  }
  const pointers = new Map(), pt = new T.Vector2(), hitAt = e => {
    const r = canvas.getBoundingClientRect(); pt.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    place(); camera.updateMatrixWorld(); ray.setFromCamera(pt, camera);
  };
  const onFloor = () => ray.ray.intersectPlane(floor, new T.Vector3());
  let drag = null;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; drag = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; return; }
    if (pointers.size > 2) return;
    hitAt(e);
    const hit = e.button === 0 ? ray.intersectObjects(shown.children, false)[0] : null, it = hit?.object.userData.it;
    if (it && flat && it === chosen) { putDown(it, hit); drag = null; return; }
    if (it) { const p = onFloor(); if (chosen !== it) pick(it); drag = { kind: 'part', it, off: p ? { x: it.x - p.x, y: it.y - p.y } : null, x: e.clientX, y: e.clientY, moved: false }; return; }
    drag = { kind: e.button === 2 || e.shiftKey ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, moved: false };
  });
  canvas.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId) || !drag) return;
    const last = pointers.get(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    if (Math.hypot(e.clientX - (drag.x ?? e.clientX), e.clientY - (drag.y ?? e.clientY)) > 4) drag.moved = true;
    if (drag.kind === 'pinch' && pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      orbit.r = Math.min(3000, Math.max(40, orbit.r * drag.d / Math.max(d, 1))); pan(mid.x - drag.mid.x, mid.y - drag.mid.y);
      drag.d = d; drag.mid = mid; draw(); return;
    }
    if (drag.kind === 'part' && drag.off) { hitAt(e); const p = onFloor(); if (p) { drag.it.x = round(p.x + drag.off.x, 2); drag.it.y = round(p.y + drag.off.y, 2); move(drag.it); check(); draw(); } return; }
    if (drag.kind === 'orbit') { orbit.theta -= dx * 0.008; orbit.phi = Math.min(1.5, Math.max(0.001, orbit.phi - dy * 0.008)); draw(); }
    if (drag.kind === 'pan') { pan(dx, dy); draw(); }
  });
  const up = e => {
    pointers.delete(e.pointerId);
    if (drag?.kind === 'part') { if (drag.moved) touched = true; save(); show(); }
    else if (drag && !drag.moved && drag.kind === 'orbit' && chosen) pick(null);
    drag = pointers.size === 1 && drag?.kind === 'pinch' ? { kind: 'orbit', moved: true } : null;
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); orbit.r = Math.min(3000, Math.max(40, orbit.r * Math.exp(e.deltaY * 0.0012))); draw(); }, { passive: false });
  /** Slides the view with the pointer, along the screen. */
  function pan(dx, dy) {
    place(); camera.updateMatrixWorld();
    const k = orbit.r * 0.0016, e = camera.matrixWorld.elements;
    orbit.target.addScaledVector(new T.Vector3(e[0], e[1], e[2]), -dx * k).addScaledVector(new T.Vector3(e[4], e[5], e[6]), dy * k);
  }
  /** Turns the part so the face that was tapped lies on the plate. */
  function putDown(it, hit) {
    const n = hit.face.normal.clone().applyMatrix3(new T.Matrix3().getNormalMatrix(it.mesh.matrix)).normalize();
    const q = new T.Quaternion().setFromUnitVectors(n, new T.Vector3(0, 0, -1)), R = new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(q));
    const z = it.turn * Math.PI / 180, c = Math.cos(z), si = Math.sin(z);
    it.flat = R.multiply(new T.Matrix3().set(c, -si, 0, si, c, 0, 0, 0, 1)).multiply(it.flat); it.turn = 0;
    flat = false; canvas.classList.remove('picking'); changed(it); show();
  }
  dlg.addEventListener('keydown', e => {
    if (!chosen || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const step = e.shiftKey ? 10 : 1, k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (k) { e.preventDefault(); chosen.x += k[0]; chosen.y += k[1]; changed(chosen); show(); }
    else if (e.key === 'Delete' && items.length > 1) { remove(chosen); show(); check(); save(); draw(); }
    else if (e.key === 'r') { chosen.turn = (chosen.turn + (e.shiftKey ? 90 : 15)) % 360; changed(chosen); show(); }
  });

  // ---- slicing exactly this
  function go() {
    if (check().off) return toast('Move every part fully onto the plate first.');
    sliceDialog(s, printer.id, 'print', { model: printer.model, plate, layout: items.map(it => ({ part: it.part, m: numbers(it) })), started: () => dlg.close() });
  }

  // ---- reading the model
  async function load(n) {
    plate = n; note.textContent = 'Reading the model…'; slice.disabled = true;
    for (const it of [...items]) remove(it);
    for (const p of parts) p.geo?.dispose();
    try { parts = await partsOf(s, plate); } catch (e) { note.textContent = e.message; return; }
    const mine = saved(`plate-${s.id}`);
    if (mine?.plate === plate && mine.parts === parts.length && mine.items?.length) {
      touched = true;
      items = mine.items.filter(x => parts[x.part]).map(x => { const it = start(x.part); it.flat0 = it.flat.clone(); Object.assign(it, { turn: x.turn, size: x.size, x: x.x, y: x.y, flat: new T.Matrix3().fromArray(x.flat) }); reach(it); move(it); return it; });
    } else items = parts.map((p, i) => { const it = start(i); it.flat0 = it.flat.clone(); return it; });
    bed(); show();
    const { off, says } = check();
    if ((off || says.length) && !(mine?.plate === plate && mine.items?.length)) arrange(true);
    view('3d');
    save(); slice.disabled = !can(printer);
  }
  await load(plate);
}
