// Draws the Print Bench logo: a bold P made of print layers, with a nozzle laying the next layer in orange.
// Run with: node tools/logo.js   It writes public/logo.svg and the app icons (PNG), with no extra packages.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

// The shapes, on a 512 square. The same numbers draw the SVG and the PNGs.
export const L = {
  top: '#2f6bff', bottom: '#1737b5', ink: '#ffffff', hot: '#ff8a3d',
  stem: { x: 180, y1: 132, y2: 348, r: 28 },
  bowl: { cx: 254, cy: 212, r: 80, w: 56 }, // a half ring on the right of the stem, from the top bar to the middle bar
  lines: { from: 152, every: 46, gap: 7 },  // thin gaps across the P, so it reads as printed layers
  bead: { x1: 152, x2: 340, y: 404, r: 11 },
  nozzle: { x: 340, top: 318, body: 32, half: 27, tip: 396 },
};

// ---- signed distances (negative inside)
const capsule = (px, py, ax, ay, bx, by, r) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy) - r;
};
const halfRing = (px, py, cx, cy, r, w) => (px >= cx ? Math.abs(Math.hypot(px - cx, py - cy) - r) - w / 2 : Math.min(Math.hypot(px - cx, py - (cy - r)), Math.hypot(px - cx, py - (cy + r))) - w / 2);
const box = (px, py, x1, y1, x2, y2, rr) => { const qx = Math.abs(px - (x1 + x2) / 2) - (x2 - x1) / 2 + rr, qy = Math.abs(py - (y1 + y2) / 2) - (y2 - y1) / 2 + rr; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr; };
const inTriangle = (px, py, [a, b, c]) => { const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]), d1 = s([px, py], a, b), d2 = s([px, py], b, c), d3 = s([px, py], c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };

function letter(px, py) {
  const { stem, bowl, lines } = L;
  const inside = Math.min(capsule(px, py, stem.x, stem.y1, stem.x, stem.y2, stem.r), capsule(px, py, stem.x, bowl.cy - bowl.r, bowl.cx, bowl.cy - bowl.r, bowl.w / 2),
    capsule(px, py, stem.x, bowl.cy + bowl.r, bowl.cx, bowl.cy + bowl.r, bowl.w / 2), halfRing(px, py, bowl.cx, bowl.cy, bowl.r, bowl.w)) <= 0;
  const gap = py >= lines.from && ((py - lines.from) % lines.every) < lines.gap;
  return inside && !gap;
}
const nozzle = (px, py) => { const n = L.nozzle; return box(px, py, n.x - n.half, n.top, n.x + n.half, n.top + n.body, 7) <= 0 || inTriangle(px, py, [[n.x - n.half + 6, n.top + n.body - 1], [n.x + n.half - 6, n.top + n.body - 1], [n.x, n.tip]]); };
const bead = (px, py) => capsule(px, py, L.bead.x1, L.bead.y, L.bead.x2, L.bead.y, L.bead.r) <= 0;

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** One pixel of the full square icon (phones round the corners themselves). */
function shade(px, py) {
  const t = py / 512, [a, b] = [hex(L.top), hex(L.bottom)];
  if (nozzle(px, py) || letter(px, py)) return hex(L.ink);
  if (bead(px, py)) return hex(L.hot);
  return a.map((v, i) => v + (b[i] - v) * t);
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
  const { stem: s, bowl: b, lines: l, bead: d, nozzle: n } = L, cuts = [];
  for (let y = l.from; y < 440; y += l.every) cuts.push(`<rect x="0" y="${y}" width="512" height="${l.gap}"/>`);
  const top = b.cy - b.r, bot = b.cy + b.r;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>Print Bench</title>
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.top}"/><stop offset="1" stop-color="${L.bottom}"/></linearGradient>
<mask id="m"><rect width="512" height="512" fill="#fff"/><g fill="#000">${cuts.join('')}</g></mask></defs>
<rect width="512" height="512" rx="116" fill="url(#g)"/>
<g mask="url(#m)" fill="none" stroke="${L.ink}" stroke-linecap="round"><path d="M${s.x} ${s.y2}V${s.y1}" stroke-width="${s.r * 2}"/><path d="M${s.x} ${top}H${b.cx}A${b.r} ${b.r} 0 0 1 ${b.cx} ${bot}H${s.x}" stroke-width="${b.w}"/></g>
<path d="M${d.x1} ${d.y}H${d.x2}" stroke="${L.hot}" stroke-width="${d.r * 2}" stroke-linecap="round"/>
<rect x="${n.x - n.half}" y="${n.top}" width="${n.half * 2}" height="${n.body}" rx="7" fill="${L.ink}"/><path d="M${n.x - n.half + 6} ${n.top + n.body - 1}H${n.x + n.half - 6}L${n.x} ${n.tip}Z" fill="${L.ink}"/>
</svg>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = new URL('../public/', import.meta.url);
  fs.writeFileSync(new URL('logo.svg', dir), svg());
  for (const size of [512, 192, 180, 32]) fs.writeFileSync(new URL(size === 32 ? 'favicon.png' : `icon-${size}.png`, dir), png(size, raster(size)));
  console.log('Wrote logo.svg, icon-512.png, icon-192.png, icon-180.png and favicon.png.');
}
