// What the first layer of a print should look like on the bed, object by object, and whether a camera picture shows it.
// Nothing here talks to a printer; eyes.js does.
import { through } from '../public/plane.js';

const CELL = 1; // mm
const key = (x, y) => (x + 1000) * 4096 + (y + 1000), unkey = k => [Math.floor(k / 4096) - 1000, k % 4096 - 1000];

/** Reads G-code up to the second layer: [{ id, cells: Set }]. Bambu files number their objects, Klipper files name them. */
export async function firstLayer(stream) {
  const found = new Map();
  let layers = 0, id = null, x = 0, y = 0, e = 0, absE = true, rest = '', done = false;
  const word = (s, l) => { const m = new RegExp(`${l}(-?[\\d.]+)`).exec(s); return m ? Number(m[1]) : null; };
  const mark = (ax, ay, bx, by) => {
    const set = found.get(id) || found.set(id, new Set()).get(id), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
    for (let i = 0; i <= n; i++) set.add(key(Math.floor(ax + (bx - ax) * i / n), Math.floor(ay + (by - ay) * i / n)));
  };
  const read = raw => {
    const s = raw.trim();
    if (/^; ?(CHANGE_LAYER|LAYER_CHANGE|LAYER:\d)/.test(s)) { if (++layers > 1) done = true; return; }
    let m = /^; start printing object, unique label id: (\d+)/.exec(s); if (m) { id = Number(m[1]); return; }
    if (/^; stop printing object/.test(s)) { id = null; return; }
    m = /^EXCLUDE_OBJECT_START\s+NAME=(\S+)/.exec(s); if (m) { id = m[1]; return; }
    if (s.startsWith('EXCLUDE_OBJECT_END')) { id = null; return; }
    if (s.startsWith('M83')) absE = false; else if (s.startsWith('M82')) absE = true;
    else if (s.startsWith('G92')) { const v = word(s, 'E'); if (v !== null) e = v; } else if (/^G[0-3] /.test(s)) {
      const g = s.split(';')[0], tx = word(g, 'X') ?? x, ty = word(g, 'Y') ?? y, E = word(g, 'E'), push = E === null ? 0 : absE ? E - e : E;
      if (E !== null) e = absE ? E : e + E;
      if (layers === 1 && push > 0 && id !== null && (tx !== x || ty !== y)) {
        const I = word(g, 'I'), J = word(g, 'J');
        if ((g[1] === '2' || g[1] === '3') && (I || J)) {
          const cx = x + (I || 0), cy = y + (J || 0), r = Math.hypot(x - cx, y - cy), a = Math.atan2(y - cy, x - cx); let turn = Math.atan2(ty - cy, tx - cx) - a;
          if (g[1] === '2' && turn >= 0) turn -= 2 * Math.PI; if (g[1] === '3' && turn <= 0) turn += 2 * Math.PI;
          const n = Math.max(2, Math.ceil(Math.abs(turn) * r)); let px = x, py = y;
          for (let i = 1; i <= n; i++) { const qx = cx + r * Math.cos(a + turn * i / n), qy = cy + r * Math.sin(a + turn * i / n); mark(px, py, qx, qy); px = qx; py = qy; }
        } else mark(x, y, tx, ty);
      }
      x = tx; y = ty;
    }
  };
  for await (const chunk of stream) {
    const lines = (rest + chunk.toString('latin1')).split('\n'); rest = lines.pop();
    for (const l of lines) { read(l); if (done) break; }
    if (done) break;
    await new Promise(r => setImmediate(r));
  }
  stream.destroy?.();
  return [...found].filter(([, c]) => c.size > 4).map(([k, cells]) => ({ id: k, cells }));
}

/** The cells to look at: those of each object, and the bare bed around it. */
export function watchCells(objects, [x0, y0, x1, y1]) {
  const taken = new Set(objects.flatMap(o => [...o.cells]));
  const near = (set, x, y, r) => { for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) if (set.has(key(x + dx, y + dy))) return true; return false; };
  return objects.map(o => {
    const around = new Set(), all = [...o.cells].map(unkey);
    for (const [x, y] of all) for (let a = -7; a <= 7; a += 1) for (const [dx, dy] of [[a, -7], [a, 7], [-7, a], [7, a]]) {
      const X = x + dx, Y = y + dy;
      if (X >= x0 && Y >= y0 && X < x1 && Y < y1 && !taken.has(key(X, Y))) around.add(key(X, Y));
    }
    const bare = [...around].map(unkey).filter(([x, y]) => !near(taken, x, y, 2)), thin = (l, n) => (l.length <= n ? l : l.filter((_, i) => i % Math.ceil(l.length / n) === 0));
    return { id: o.id, area: all.length, on: thin(all, 2500), off: thin(bare, 1200) };
  });
}

const middle = l => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
/** The color at bed spots in several pictures taken after each other. The middle one wins, so a head passing by doesn't count. */
export function colorsAt(pictures, h, spots) {
  return spots.map(([x, y]) => {
    const [u, v] = through(h, x + CELL / 2, y + CELL / 2), seen = [];
    for (const p of pictures) { const px = Math.round(u * p.w - 0.5), py = Math.round(v * p.h - 0.5); if (px >= 0 && py >= 0 && px < p.w && py < p.h) { const i = (py * p.w + px) * 3; seen.push([p.data[i], p.data[i + 1], p.data[i + 2]]); } }
    return seen.length ? [0, 1, 2].map(k => middle(seen.map(c => c[k]))) : null;
  });
}
/** Compares each object's place with the bare bed right around it: { verdict: 'ok' | 'missing' | 'unsure', parts: [{ id, filled }] }. */
export function judge(pictures, h, watch) {
  const parts = watch.map(w => {
    const bed = colorsAt(pictures, h, w.off).filter(Boolean), on = colorsAt(pictures, h, w.on).filter(Boolean);
    if (bed.length < 20 || on.length < w.on.length * 0.6) return { id: w.id, filled: null }; // partly outside the picture
    const base = [0, 1, 2].map(k => middle(bed.map(c => c[k]))), far = c => Math.hypot(c[0] - base[0], c[1] - base[1], c[2] - base[2]);
    const limit = Math.max(22, middle(bed.map(far)) * 3.5);
    return { id: w.id, filled: on.filter(c => far(c) > limit).length / on.length };
  });
  const known = parts.filter(p => p.filled !== null), good = known.filter(p => p.filled >= 0.6);
  // Only when other objects stand out clearly does an empty place mean something. Otherwise the filament may just look like the bed.
  const missing = good.length ? known.filter(p => p.filled < 0.3).map(p => p.id) : [];
  return { verdict: missing.length ? 'missing' : good.length === parts.length && parts.length ? 'ok' : 'unsure', missing, parts };
}

/** Which object a mark in the picture lies on: the one with most of its spots inside. null when that is not clear. */
export function objectUnder(h, objects, { x, y, w, h: tall }, spare = 0.15) {
  const x0 = x - w * (0.5 + spare), x1 = x + w * (0.5 + spare), y0 = y - tall * (0.5 + spare), y1 = y + tall * (0.5 + spare);
  const hits = objects.map(o => { const all = [...o.cells]; let n = 0; for (const k of all) { const [a, b] = unkey(k), [u, v] = through(h, a + 0.5, b + 0.5); if (u >= x0 && u <= x1 && v >= y0 && v <= y1) n++; } return { id: o.id, n, part: n / all.length }; }).sort((a, b) => b.n - a.n);
  const sum = hits.reduce((t, o) => t + o.n, 0);
  return sum && hits[0].n / sum >= 0.65 && hits[0].n >= 5 ? hits[0].id : null;
}
export const middleOf = cells => { let x = 0, y = 0; for (const k of cells) { const [a, b] = unkey(k); x += a + 0.5; y += b + 0.5; } return [x / cells.size, y / cells.size]; };

/** How many pixels a JPEG has. */
export function jpegSize(b) {
  for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += m === 0xff ? 1 : 2 + b.readUInt16BE(i + 2); }
  return null;
}
