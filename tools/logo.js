// Draws the Print Bench logo: a P sliced into print layers, standing on an orange build plate.
// Run with: node tools/logo.js   It writes public/logo.svg and the app icons (PNG), with no extra packages.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

// The shapes, on a 512 square. The same numbers draw the SVG and the PNGs.
// Each layer is a rounded bar [x, y, width]; all are 26 high with round ends.
export const L = {
  back: '#2f7df6', ink: '#ffffff', hot: '#ff8a3d', h: 26,
  layers: [[160, 112, 170], [160, 146, 58], [290, 146, 60], [160, 180, 58], [298, 180, 58], [160, 214, 58], [290, 214, 60], [160, 248, 170], [160, 282, 58], [160, 316, 58], [160, 350, 58]],
  plate: [128, 398, 256, 18],
};

// ---- signed distance to a rounded bar (negative inside)
const bar = (px, py, x, y, w, h) => { const r = h / 2, ax = x + r, bx = x + w - r, cy = y + r, t = Math.max(ax, Math.min(bx, px)); return Math.hypot(px - t, py - cy) - r; };

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** One pixel of the full square icon (phones round the corners themselves). */
function shade(px, py) {
  if (L.layers.some(([x, y, w]) => bar(px, py, x, y, w, L.h) <= 0)) return hex(L.ink);
  if (bar(px, py, ...L.plate) <= 0) return hex(L.hot);
  return hex(L.back);
}
export function raster(size, ss = 4) {
  const out = Buffer.alloc(size * size * 4), k = 512 / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0];
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const c = shade((x + (i + 0.5) / ss) * k, (y + (j + 0.5) / ss) * k); sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]; }
    const o = (y * size + x) * 4;
    out[o] = Math.round(sum[0] / ss / ss); out[o + 1] = Math.round(sum[1] / ss / ss); out[o + 2] = Math.round(sum[2] / ss / ss); out[o + 3] = 255;
  }
  return out;
}

// ---- a plain PNG writer
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
export function png(size, rgba) {
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** The same logo as an SVG with rounded corners, for inside the app. */
export function svg() {
  const [px, py, pw, ph] = L.plate, rows = L.layers.map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="${L.h}" rx="${L.h / 2}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>Print Bench</title>
<rect width="512" height="512" rx="116" fill="${L.back}"/>
<g fill="${L.ink}">${rows}</g>
<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${ph / 2}" fill="${L.hot}"/>
</svg>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = new URL('../public/', import.meta.url);
  fs.writeFileSync(new URL('logo.svg', dir), svg());
  for (const size of [512, 192, 180, 32]) fs.writeFileSync(new URL(size === 32 ? 'favicon.png' : `icon-${size}.png`, dir), png(size, raster(size)));
  console.log('Wrote logo.svg, icon-512.png, icon-192.png, icon-180.png and favicon.png.');
}
