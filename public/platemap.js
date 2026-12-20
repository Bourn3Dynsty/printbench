// The plate from above, to point at the objects on it. Files from Bambu Studio and OrcaSlicer hold a picture in which every
// object has its own color, which says what was tapped. The U1 tells the outline of each object instead.
import { h, api } from './ui.js';
import { fromPick, fromOutlines, frame, hit } from './spots.js';

const SIZE = 512;
async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error();
  const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = new OffscreenCanvas(SIZE, SIZE).getContext('2d');
  c.imageSmoothingEnabled = false; c.drawImage(bitmap, 0, 0, SIZE, SIZE); return c.getImageData(0, 0, SIZE, SIZE).data;
}
/** A plate for this printer's print. objects: [{ id, skipped }]; isOn(i) says which are chosen; tapped(i) is called for a tap. */
export async function plateMap(printer, objects, isOn, tapped) {
  const from = await api('GET', `/api/printers/${printer}/pieces`), ids = objects.map(o => o.id); let map, top = null;
  if (from.file) { const url = `/api/files/${from.file}/pick?plate=${from.plate}`; const [a, b] = await Promise.all([pixels(url), pixels(`${url}&top=1`).catch(() => null)]); map = fromPick(a, ids); top = b; } else if (from.shapes) map = fromOutlines(from.shapes, ids); else return null;
  const f = frame(map, ids.length); if (!f) return null;
  const canvas = h('canvas', { class: 'platemap', width: SIZE, height: SIZE, role: 'img', 'aria-label': 'The plate from above. The objects are in the list below too.' }), g = canvas.getContext('2d'), layer = new OffscreenCanvas(SIZE, SIZE), lg = layer.getContext('2d');
  const draw = () => {
    const look = document.documentElement.dataset.theme, dark = look ? look === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches, px = lg.createImageData(SIZE, SIZE), d = px.data;
    for (let i = 0; i < map.length; i++) {
      const o = map[i], q = i * 4; if (!o) continue;
      const gone = objects[o - 1].skipped, on = isOn(o - 1), edge = map[i - 1] !== o || map[i + 1] !== o || map[i - SIZE] !== o || map[i + SIZE] !== o || map[i - 2] !== o || map[i + 2] !== o || map[i - 2 * SIZE] !== o || map[i + 2 * SIZE] !== o;
      const own = top && top[q + 3] > 200 ? [top[q], top[q + 1], top[q + 2]] : [150, 165, 185], [r, v, b] = gone ? (dark ? [70, 76, 86] : [214, 218, 224]) : on ? own.map((c, n) => c * 0.35 + [229, 72, 77][n] * 0.65) : own;
      const line = gone ? [140, 146, 156] : on ? [200, 30, 40] : [47, 125, 225];
      [d[q], d[q + 1], d[q + 2], d[q + 3]] = edge ? [...line, 255] : [r, v, b, 255];
    }
    lg.putImageData(px, 0, 0); g.clearRect(0, 0, SIZE, SIZE); g.imageSmoothingEnabled = true; g.drawImage(layer, f.x, f.y, f.side, f.side, 0, 0, SIZE, SIZE);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 20px system-ui, sans-serif';
    f.mid.forEach((m, i) => {
      if (!m) return; const x = (m[0] - f.x) * SIZE / f.side, y = (m[1] - f.y) * SIZE / f.side, on = isOn(i) || objects[i].skipped;
      g.beginPath(); g.arc(x, y, 16, 0, 7); g.fillStyle = objects[i].skipped ? '#6b7280' : on ? '#c81e28' : '#1f4f9c'; g.fill(); g.fillStyle = '#fff'; g.fillText(on ? '×' : String(i + 1), x, y + 1);
    });
  };
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect(), k = f.side / r.width, o = hit(map, f.x + (e.clientX - r.left) * k, f.y + (e.clientY - r.top) * k, Math.round(24 * k));
    if (o && !objects[o - 1].skipped) tapped(o - 1);
  });
  return { el: canvas, draw };
}
