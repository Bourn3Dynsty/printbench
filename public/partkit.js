// Parts made of simple shapes that are added or cut away, with sizes you can change. A design is plain data:
// { name, sizes: [{ id, label, value, min, max }], pieces: [{ op, shape, ..., at, turn, repeat }] }, where every number may be a
// sum with the sizes in it, like "pipe/2 + wall". Used by the page for the preview and by the server for the file; no imports.
const MOST = 80;
export class DesignError extends Error {}
const no = t => { throw new DesignError(t); };

/** Works out "wall*2 + 3". Only numbers, the sizes, + - * / ( ) and min, max, sqrt. */
export function calc(text, vars = {}) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : no('A size is not a number.');
  const s = String(text ?? ''), marks = s.match(/\d+\.?\d*|\.\d+|[a-z_]\w*|[-+*/(),]|\S/gi) || [];
  if (s.length > 200) no('A sum is too long.');
  let i = 0;
  const FN = { min: Math.min, max: Math.max, sqrt: Math.sqrt };
  const sum = () => { let v = product(); while (marks[i] === '+' || marks[i] === '-') v = marks[i++] === '+' ? v + product() : v - product(); return v; };
  const product = () => { let v = one(); while (marks[i] === '*' || marks[i] === '/') v = marks[i++] === '*' ? v * one() : v / one(); return v; };
  const one = () => {
    const m = marks[i++];
    if (m === '-') return -one();
    if (m === '(') { const v = sum(); if (marks[i++] !== ')') no(`"${s}" can't be worked out.`); return v; }
    if (/^[\d.]/.test(m || '')) return Number(m);
    if (Object.hasOwn(FN, m ?? '') && marks[i] === '(') { const list = []; do { i++; list.push(sum()); } while (marks[i] === ','); if (marks[i++] !== ')') no(`"${s}" can't be worked out.`); return FN[m](...list); }
    if (Object.hasOwn(vars, m ?? '')) return vars[m];
    return no(`"${s}" can't be worked out.`);
  };
  const v = sum();
  if (i < marks.length || !Number.isFinite(v)) no(`"${s}" can't be worked out.`);
  return v;
}

// ---- solids: every piece is convex. { v: [[x, y, z]], f: [[corner, ...]] }, faces counterclockwise from outside.
const ring = (n, r, from = 0) => Array.from({ length: n }, (_, i) => { const a = from + i * 2 * Math.PI / n; return [r * Math.cos(a), r * Math.sin(a)]; });
function loft(low, high, h) {
  const n = low.length, v = [...low.map(([x, y]) => [x, y, 0]), ...high.map(([x, y]) => [x, y, h])];
  return { v, f: [low.map((_, i) => n - 1 - i), high.map((_, i) => n + i), ...low.map((_, i) => [i, (i + 1) % n, n + (i + 1) % n, n + i])] };
}
function rounded(x, y, r) {
  if (!(r > 0)) return [[-x / 2, -y / 2], [x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2]];
  r = Math.min(r, x / 2 - 0.01, y / 2 - 0.01);
  return [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]].flatMap(([a, b, q]) => Array.from({ length: 9 }, (_, i) => { const t = (q + i / 8) * Math.PI / 2; return [a * (x / 2 - r) + r * Math.cos(t), b * (y / 2 - r) + r * Math.sin(t)]; }));
}
const spin = ([x, y, z], [rx, ry, rz]) => {
  let c = Math.cos(rx), s = Math.sin(rx); [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(ry); s = Math.sin(ry); [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rz); s = Math.sin(rz); return [x * c - y * s, x * s + y * c, z];
};
const SHAPES = {
  box: { need: ['x', 'y', 'z'], make: s => loft(rounded(s.x, s.y, s.r), rounded(s.x, s.y, s.r), s.z) },
  cylinder: { need: ['d', 'h'], make: s => { const n = Math.max(24, Math.min(96, Math.round(Math.max(s.d, s.d2 || 0) * 1.6))); return loft(ring(n, s.d / 2), ring(n, (s.d2 > 0 ? s.d2 : s.d) / 2), s.h); } },
  prism: { need: ['sides', 'd', 'h'], make: s => { const n = Math.max(3, Math.min(24, Math.round(s.sides))), r = s.d / 2 / Math.cos(Math.PI / n); return loft(ring(n, r, Math.PI / n), ring(n, r, Math.PI / n), s.h); } }, // d is across the flats, as a wrench measures it
  wedge: { need: ['x', 'y', 'z'], make: s => { const t = [[-s.x / 2, 0], [s.x / 2, 0], [-s.x / 2, s.z]], b = loft(t, t, s.y); return { f: b.f, v: b.v.map(([x, y, z]) => [x, s.y / 2 - z, y]) }; } }, // a ramp: full height at the low x end
};
export const SHAPE_NAMES = Object.keys(SHAPES);

/** The sizes of a design with the values someone chose, kept inside their limits. */
export function valuesOf(design, chosen = {}) {
  const out = {};
  for (const s of design?.sizes || []) { const v = Number(chosen?.[s.id] ?? s.value); out[s.id] = Math.min(Number(s.max), Math.max(Number(s.min), Number.isFinite(v) ? v : Number(s.value))); }
  return out;
}
/** Checks what came from outside, so only plain, sensible data is kept. */
export function cleanDesign(d) {
  const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n), sum = v => (typeof v === 'number' ? v : text(v, 200));
  if (!d || typeof d !== 'object' || !Array.isArray(d.pieces) || !d.pieces.length) no('There are no shapes in this design.');
  if (d.pieces.length > MOST) no(`${MOST} shapes is the most.`);
  const sizes = (Array.isArray(d.sizes) ? d.sizes : []).slice(0, 12).map(s => {
    const id = text(s?.id, 30), value = Number(s?.value), min = Number(s?.min), max = Number(s?.max);
    if (!/^[a-z_]\w*$/i.test(id) || /^(min|max|sqrt)$/.test(id) || ![value, min, max].every(Number.isFinite) || min > max) no('A size of this design is not right.');
    return { id, label: text(s.label, 40) || id, value, min, max };
  });
  const pieces = d.pieces.map(p => {
    if (!Object.hasOwn(SHAPES, p?.shape ?? '')) no('This design uses a shape that is not known.');
    const out = { op: p.op === 'cut' ? 'cut' : 'add', shape: p.shape, name: text(p.name, 40) };
    for (const k of ['x', 'y', 'z', 'r', 'd', 'd2', 'h', 'sides']) if (p[k] !== undefined && p[k] !== null && p[k] !== '') out[k] = sum(p[k]);
    for (const k of ['at', 'turn']) if (Array.isArray(p[k])) out[k] = [0, 1, 2].map(i => sum(p[k][i] ?? 0));
    if (p.repeat?.count !== undefined && Array.isArray(p.repeat.step)) out.repeat = { count: sum(p.repeat.count), step: [0, 1, 2].map(i => sum(p.repeat.step[i] ?? 0)) };
    return out;
  });
  return { name: text(d.name, 60) || 'Part', note: text(d.note, 300), sizes, pieces };
}

/** The solids of a design, standing on z = 0: { solids: [{ op, name, v, f }], box, warn }. */
export function build(design, chosen) {
  const vars = valuesOf(design, chosen), solids = [], tidy = n => Math.round(n * 1e4) / 1e4;
  for (const p of design.pieces) {
    const kind = SHAPES[p.shape] || no('This design uses a shape that is not known.'), s = {};
    for (const k of ['x', 'y', 'z', 'r', 'd', 'd2', 'h', 'sides']) if (p[k] !== undefined) s[k] = calc(p[k], vars);
    for (const k of kind.need) if (!(s[k] > 0)) no(`${p.name || `A ${p.shape}`} has no size left. Change a measure.`);
    if (kind.need.some(k => s[k] > 1000)) no(`${p.name || `A ${p.shape}`} is larger than a meter.`);
    const base = kind.make(s), turn = (p.turn || [0, 0, 0]).map(v => calc(v, vars) * Math.PI / 180), at = (p.at || [0, 0, 0]).map(v => calc(v, vars));
    const count = p.repeat ? Math.max(0, Math.min(60, Math.round(calc(p.repeat.count, vars)))) : 1, step = p.repeat ? p.repeat.step.map(v => calc(v, vars)) : [0, 0, 0];
    for (let i = 0; i < count; i++) {
      solids.push({ op: p.op, name: p.name || p.shape, f: base.f, v: base.v.map(c => spin(c, turn).map((n, k) => tidy(n + at[k] + step[k] * i))) });
      if (solids.length > 300) no('This design has too many shapes.');
    }
  }
  const adds = solids.filter(s => s.op === 'add');
  if (!adds.length) no('Nothing is left of this design.');
  const low = Math.min(...adds.flatMap(s => s.v.map(c => c[2])));
  for (const s of solids) { s.v = s.v.map(([x, y, z]) => [x, y, tidy(z - low)]); s.box = boxOf(s.v); }
  const box = boxOf(adds.flatMap(s => s.v));
  return { solids, box, size: [0, 1, 2].map(i => tidy(box[i + 3] - box[i])), warn: loose(adds) ? 'Some shapes don\'t touch the rest, so this would print as separate pieces.' : '' };
}
const boxOf = v => [0, 1, 2].map(i => Math.min(...v.map(c => c[i]))).concat([0, 1, 2].map(i => Math.max(...v.map(c => c[i]))));
function loose(adds) {
  const seen = new Set([0]), line = [0], touch = (a, b) => [0, 1, 2].every(i => a[i] <= b[i + 3] + 0.01 && b[i] <= a[i + 3] + 0.01);
  while (line.length) { const a = adds[line.pop()]; adds.forEach((b, i) => { if (!seen.has(i) && touch(a.box, b.box)) { seen.add(i); line.push(i); } }); }
  return seen.size < adds.length;
}

// ---- what is left after cutting, as flat faces, for the picture on the page
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const planeOf = p => { for (let i = 2; i < p.length; i++) { const n = cross(sub(p[i - 1], p[0]), sub(p[i], p[0])), l = Math.hypot(...n); if (l > 1e-9) { const u = n.map(x => x / l); return { n: u, w: dot(u, p[0]) }; } } return null; };
function split(poly, { n, w }, eps = 1e-5) {
  const d = poly.map(p => dot(n, p) - w);
  if (d.every(x => x <= eps)) return [null, poly];
  if (d.every(x => x >= -eps)) return [poly, null];
  const out = [], inn = [];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length, a = d[i], b = d[j];
    if (a >= -eps) out.push(p); if (a <= eps) inn.push(p);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) { const t = a / (a - b), q = p.map((x, k) => x + (poly[j][k] - x) * t); out.push(q); inn.push(q); }
  });
  return [out.length > 2 ? out : null, inn.length > 2 ? inn : null];
}
const outside = (polys, planes) => polys.flatMap(p => { const keep = []; let rest = p; for (const pl of planes) { const [o, i] = split(rest, pl); if (o) keep.push(o); rest = i; if (!rest) break; } return keep; });
const inside = (polys, planes) => polys.flatMap(p => { let rest = p; for (const pl of planes) { rest = split(rest, pl)[1]; if (!rest) return []; } return [rest]; });
/** Triangles of the finished part: a flat list of x, y, z, nine numbers each. */
export function carve(solids) {
  const full = solids.map(s => { const polys = s.f.map(f => f.map(i => s.v[i])).filter(planeOf); return { op: s.op, box: s.box || boxOf(s.v), polys, planes: polys.map(planeOf) }; });
  const meet = (a, b) => [0, 1, 2].every(i => a[i] < b[i + 3] && b[i] < a[i + 3]), out = [];
  for (const a of full.filter(x => x.op === 'add')) {
    const cuts = full.filter(x => x.op === 'cut' && meet(a.box, x.box));
    let faces = a.polys;
    for (const c of cuts) faces = outside(faces, c.planes);
    for (const c of cuts) { let walls = inside(c.polys, a.planes); for (const o of cuts) if (o !== c) walls = outside(walls, o.planes); faces = faces.concat(walls.map(p => [...p].reverse())); }
    for (const p of faces) for (let i = 2; i < p.length; i++) out.push(...p[0], ...p[i - 1], ...p[i]);
  }
  return out;
}
/** Cubic millimeters inside a closed list of triangles. */
export const volume = t => { let v = 0; for (let i = 0; i < t.length; i += 9) v += dot(t.slice(i, i + 3), cross(t.slice(i + 3, i + 6), t.slice(i + 6, i + 9))) / 6; return v; };

// ---- numbers made of bars, to tell the steps of a test apart
const BARS = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
/** Raised digits lying on a top face, or standing on the front (face = 'front') of something at y. s is their height. */
export function digits(text, { x, y, z, s = 5, up = 0.6, face = 'top' }) {
  const w = s * 0.55, t = Math.max(0.8, s * 0.16), gap = w + t * 1.6, out = [], all = [...String(text)];
  const bar = { a: [0, s / 2, w, t], d: [0, -s / 2, w, t], g: [0, 0, w, t], f: [-w / 2, s / 4, t, s / 2 + t], b: [w / 2, s / 4, t, s / 2 + t], e: [-w / 2, -s / 4, t, s / 2 + t], c: [w / 2, -s / 4, t, s / 2 + t] };
  all.forEach((ch, i) => { for (const k of BARS[ch] || '') {
    const [bx, by, bw, bh] = bar[k], cx = x + (i - (all.length - 1) / 2) * gap + bx;
    out.push(face === 'front' ? { op: 'add', shape: 'box', name: 'Number', x: bw, y: up + 0.2, z: bh, at: [cx, y - up / 2 + 0.1, z + by - bh / 2] } : { op: 'add', shape: 'box', name: 'Number', x: bw, y: bh, z: up + 0.2, at: [cx, y + by, z - 0.2] });
  } });
  return out;
}

// ---- parts to start from, which need no AI
const size = (id, label, value, min, max) => ({ id, label, value, min, max });
export const STARTERS = [
  { name: 'Wall hook for a pipe', note: 'Print it on its side for the strongest hook.', sizes: [size('pipe', 'Pipe', 32, 5, 120), size('wide', 'Width', 20, 8, 80), size('wall', 'Thickness', 5, 2, 15), size('screw', 'Screw hole', 4.5, 2, 10)], pieces: [
    { op: 'add', shape: 'box', name: 'Back plate', x: 'wide', y: 'wall', z: 'pipe + wall*2 + 34', r: 1, at: [0, 'wall/2', 0] },
    { op: 'add', shape: 'cylinder', name: 'Cradle', d: 'pipe + wall*2', h: 'wide', turn: [0, 90, 0], at: ['-wide/2', '-pipe/2', 'pipe/2 + wall'] },
    { op: 'cut', shape: 'cylinder', name: 'Pipe', d: 'pipe + 0.6', h: 'wide + 2', turn: [0, 90, 0], at: ['-wide/2 - 1', '-pipe/2', 'pipe/2 + wall'] },
    { op: 'cut', shape: 'box', name: 'Opening', x: 'wide + 2', y: 'pipe + 0.6', z: 'pipe + wall*2', at: [0, '-pipe/2', 'pipe/2 + wall'] },
    { op: 'cut', shape: 'cylinder', name: 'Screw holes', d: 'screw', h: 'wall + 2', turn: [90, 0, 0], at: [0, 'wall + 1', 'pipe + wall*2 + 8'], repeat: { count: 2, step: [0, 0, 18] } },
    { op: 'cut', shape: 'cylinder', name: 'Screw heads', d: 'screw*2', d2: 'screw', h: 'screw/2', turn: [-90, 0, 0], at: [0, -0.01, 'pipe + wall*2 + 8'], repeat: { count: 2, step: [0, 0, 18] } }] },
  { name: 'Open box', note: '', sizes: [size('long', 'Inside length', 80, 10, 240), size('wide', 'Inside width', 50, 10, 240), size('high', 'Inside height', 30, 5, 200), size('wall', 'Wall', 2, 0.8, 8), size('round', 'Corner', 4, 0, 20)], pieces: [
    { op: 'add', shape: 'box', name: 'Box', x: 'long + wall*2', y: 'wide + wall*2', z: 'high + wall', r: 'round' }, { op: 'cut', shape: 'box', name: 'Inside', x: 'long', y: 'wide', z: 'high + 1', r: 'max(0, round - wall)', at: [0, 0, 'wall'] }] },
  { name: 'Spacer or washer', note: '', sizes: [size('out', 'Outside', 20, 4, 200), size('hole', 'Hole', 8, 1, 180), size('high', 'Height', 10, 0.6, 150)], pieces: [{ op: 'add', shape: 'cylinder', name: 'Ring', d: 'max(out, hole + 1.6)', h: 'high' }, { op: 'cut', shape: 'cylinder', name: 'Hole', d: 'hole', h: 'high + 2', at: [0, 0, -1] }] },
  { name: 'Corner bracket', note: 'Print it on its side, so the layers run along both arms.', sizes: [size('arm', 'Arm length', 50, 15, 200), size('wide', 'Width', 20, 8, 100), size('wall', 'Thickness', 4, 2, 15), size('screw', 'Screw hole', 4.5, 2, 10)], pieces: [
    { op: 'add', shape: 'box', name: 'Lower arm', x: 'arm', y: 'wide', z: 'wall', at: ['arm/2', 0, 0] }, { op: 'add', shape: 'box', name: 'Upright arm', x: 'wall', y: 'wide', z: 'arm', at: ['wall/2', 0, 0] },
    { op: 'add', shape: 'wedge', name: 'Rib', x: 'arm*0.45', y: 'wall', z: 'arm*0.45', at: ['wall - 0.1 + arm*0.225', 0, 'wall - 0.1'] },
    { op: 'cut', shape: 'cylinder', name: 'Hole in the lower arm', d: 'screw', h: 'wall + 2', at: ['arm - max(8, screw*1.5)', 0, -1] }, { op: 'cut', shape: 'cylinder', name: 'Hole in the upright arm', d: 'screw', h: 'wall + 2', turn: [0, 90, 0], at: [-1, 0, 'arm - max(8, screw*1.5)'] }] },
  { name: 'Cable clip', note: '', sizes: [size('cable', 'Cable', 6, 2, 40), size('wide', 'Width', 10, 5, 40), size('wall', 'Thickness', 2.4, 1.2, 8), size('screw', 'Screw hole', 3.5, 2, 8)], pieces: [
    { op: 'add', shape: 'box', name: 'Foot', x: 'cable + wall*2 + screw*3', y: 'wide', z: 'wall', at: ['(screw*3)/2', 0, 0] }, { op: 'add', shape: 'cylinder', name: 'Loop', d: 'cable + wall*2', h: 'wide', turn: [90, 0, 0], at: [0, 'wide/2', 'cable/2 + wall'] },
    { op: 'cut', shape: 'cylinder', name: 'Cable', d: 'cable', h: 'wide + 2', turn: [90, 0, 0], at: [0, 'wide/2 + 1', 'cable/2 + wall'] }, { op: 'cut', shape: 'box', name: 'Opening', x: 'cable*0.75', y: 'wide + 2', z: 'cable', at: [0, 0, 'cable*0.8 + wall'] },
    { op: 'cut', shape: 'cylinder', name: 'Screw hole', d: 'screw', h: 'wall + 2', at: ['cable/2 + wall + screw*1.5', 0, -1] }] },
  { name: 'Hex key or bit holder', note: '', sizes: [size('bit', 'Bit across flats', 6.6, 2, 20), size('many', 'How many', 6, 1, 20), size('deep', 'Depth', 14, 4, 60), size('gap', 'Space between', 5, 2, 20)], pieces: [
    { op: 'add', shape: 'box', name: 'Block', x: '(bit + gap)*many + gap', y: 'bit + gap*2', z: 'deep + 3', r: 2 }, { op: 'cut', shape: 'prism', name: 'Holes', sides: 6, d: 'bit', h: 'deep + 1', at: ['-(bit + gap)*(many - 1)/2', 0, 3], repeat: { count: 'many', step: ['bit + gap', 0, 0] } }] },
];
