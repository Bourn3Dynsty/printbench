// Finds objects on a plate seen from above. Only sums, so it runs without a page.
const SIZE = 512;
/** Which object lies on each pixel, counted from 1, from the picture with a color for each. */
export function fromPick(px, ids) {
  const at = new Map(ids.map((id, i) => [Number(id), i + 1])), map = new Uint16Array(px.length / 4);
  for (let i = 0; i < map.length; i++) if (px[i * 4 + 3] === 255) map[i] = at.get(px[i * 4] + px[i * 4 + 1] * 256 + px[i * 4 + 2] * 65536) || 0;
  return map;
}
/** The same from outlines in mm. Print beds count up from the front, pictures count down from the top. */
export function fromOutlines(shapes, ids, size = SIZE) {
  const all = ids.flatMap(id => shapes[id] || []), map = new Uint16Array(size * size); if (!all.length) return map;
  const x0 = Math.min(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1])), wide = Math.max(...all.map(p => p[0])) - x0, deep = Math.max(...all.map(p => p[1])) - y0, k = (size - 40) / Math.max(wide, deep, 1);
  const left = (size - wide * k) / 2, low = (size + deep * k) / 2;
  ids.forEach((id, n) => {
    const s = (shapes[id] || []).map(([x, y]) => [left + (x - x0) * k, low - (y - y0) * k]); if (s.length < 3) return;
    for (let y = Math.max(0, Math.floor(Math.min(...s.map(p => p[1])))); y < Math.min(size, Math.ceil(Math.max(...s.map(p => p[1])))); y++) {
      const cuts = []; for (let i = 0, j = s.length - 1; i < s.length; j = i++) { const [a, b] = [s[i], s[j]], m = y + 0.5; if ((a[1] > m) !== (b[1] > m)) cuts.push(a[0] + (m - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
      cuts.sort((a, b) => a - b); for (let i = 0; i + 1 < cuts.length; i += 2) map.fill(n + 1, y * size + Math.max(0, Math.round(cuts[i])), y * size + Math.min(size, Math.round(cuts[i + 1])));
    }
  });
  return map;
}
/** The square that holds every object, with some room around it, and the middle of each. */
export function frame(map, n, size = SIZE) {
  let x0 = size, y0 = size, x1 = 0, y1 = 0; const sum = Array.from({ length: n + 1 }, () => [0, 0, 0]);
  for (let i = 0; i < map.length; i++) { const o = map[i]; if (!o) continue; const x = i % size, y = (i - x) / size; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); const s = sum[o]; s[0] += x; s[1] += y; s[2]++; }
  if (x1 < x0) return null;
  const side = Math.min(size, Math.max(x1 - x0, y1 - y0) + 48), fit = (a, b) => Math.max(0, Math.min(size - side, (a + b - side) / 2));
  return { x: fit(x0, x1), y: fit(y0, y1), side, mid: sum.slice(1).map(s => (s[2] ? [s[0] / s[2], s[1] / s[2]] : null)) };
}
/** The object at a point, or the nearest one within reach, so small parts can be hit with a finger. */
export function hit(map, x, y, reach, size = SIZE) {
  x = Math.round(x); y = Math.round(y); let best = 0, near = reach * reach + 1;
  for (let b = Math.max(0, y - reach); b <= Math.min(size - 1, y + reach); b++) for (let a = Math.max(0, x - reach); a <= Math.min(size - 1, x + reach); a++) {
    const o = map[b * size + a], d = (a - x) ** 2 + (b - y) ** 2; if (o && d < near) { near = d; best = o; }
  }
  return best;
}
