// Simple drawings of the printers, for cards and pages where no print has its own picture. The screen glows while a printer is online.
const NS = 'http://www.w3.org/2000/svg';
const SPOOLS = ['#e5484d', '#f5a524', '#2f9e5b', '#2f7de1'];
const box = (x, y, w, h, r, fill, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;
/** The filament changer that sits on top of the Bambu printers. */
const feeder = (x, y, w) => `${box(x, y, w, 25, 6, '#34383f')}${box(x + 4, y + 4, w - 8, 14, 4, '#1c1f24')}${SPOOLS.map((c, i) => { const s = (w - 12) / 4; return box(x + 6 + i * s + 1, y + 5, s - 2, 12, 3, c); }).join('')}${box(x + 4, y + 4, w - 8, 5, 3, '#fff', 'opacity=".18"')}`;
const plate = (x, y, w) => `${box(x, y, w, 4, 1.5, '#7d848f')}<path d="M${x + w / 2 - 9} ${y}v-9l9-5 9 5v9z" fill="#f59f45"/><path d="M${x + w / 2} ${y - 14}l9 5v9h-9z" fill="#d97f24"/>`;
const tip = x => `<path d="M${x} 69h5l-2.500 5z" fill="#c9ced6"/>`;
/** A cube with a glass door. top: what hangs from the ceiling inside. */
const cube = (body, frame, tips = tip(58), top = '') => `${feeder(27, 6, 66)}${box(22, 31, 76, 82, 6, body)}${box(26, 35, 68, 10, 3, frame)}${box(62, 37, 28, 6, 1.5, 'var(--screen)')}${box(29, 49, 62, 58, 4, '#1b1e23')}${top}<path d="M33 61h54" stroke="#8b929d" stroke-width="2"/>${box(53, 56, 15, 13, 2, '#3f444c')}${tips}${plate(37, 96, 46)}<path d="M33 103 60 51h14L47 103z" fill="#fff" opacity=".06"/>`;
/** The wide body of the H2 models. */
const wide = (body, tips) => `${feeder(31, 4, 58)}${box(14, 29, 92, 86, 6, body)}${box(18, 33, 84, 78, 4, '#3b4048')}${box(22, 37, 76, 62, 3, '#1b1e23')}${box(22, 102, 76, 6, 2, '#2a2e34')}${box(64, 103, 30, 4, 1.5, 'var(--screen)')}<path d="M26 49h68" stroke="#8b929d" stroke-width="2"/>${box(50, 43, 20, 14, 2, '#4b515b')}<path d="${tips}" fill="#c9ced6"/>${plate(34, 90, 52)}<path d="M26 97 56 39h16L42 97z" fill="#fff" opacity=".06"/>`;
/** No walls: a bed that slides, one arch over it, and four spools on a stand beside it. l, r and t: where the arch is. */
const slinger = (l, r, t) => `${SPOOLS.map((c, i) => `<circle cx="${i % 2 ? 23 : 9}" cy="${i > 1 ? 74 : 46}" r="8.500" fill="${c}"/><circle cx="${i % 2 ? 23 : 9}" cy="${i > 1 ? 74 : 46}" r="3" fill="#e9ecf0"/>`).join('')}${box(14, 36, 4, 74, 2, '#8b929d')}${box(l, t, r - l, 7, 3, '#d9dde3')}${box(l, t, 7, 106 - t, 3, '#d9dde3')}${box(r - 7, t, 7, 106 - t, 3, '#d9dde3')}${box(l + 3, t + 24, r - l - 6, 5, 2, '#5b626d')}${box((l + r) / 2 - 8, t + 17, 16, 19, 3, '#3f444c')}<path d="M${(l + r) / 2 - 3} ${t + 36}h6l-3 5z" fill="#c9ced6"/>${plate(l + 11, 94, r - l - 22)}${box(l - 3, 102, r - l + 6, 11, 4, '#b6bcc6')}${box(r - 24, 104, 20, 6, 1.5, 'var(--screen)')}`;
const TWO = `${tip(55)}${tip(61)}`, RACK = [0, 1, 2, 3, 4, 5].map(i => `<path d="M${33 + i * 9.500} 51h4.500v3.500l-2.250 2-2.250-2z" fill="#c9ced6"/>`).join('');
const ART = {
  x1: cube('#565c66', '#2a2e34'), x1e: cube('#3e434b', '#1f2227'), p1s: cube('#6f7681', '#3b4048'), p2s: cube('#8d949f', '#3b4048'),
  x2d: cube('#6a707b', '#2a2e34', TWO), p3c: cube('#b6bcc6', '#4b515b', tip(58), RACK),
  // The P1P comes without side panels, a door or a lid.
  p1p: `${feeder(27, 6, 66)}${box(22, 31, 76, 9, 4, '#6f7681')}${box(22, 31, 7, 82, 3, '#6f7681')}${box(91, 31, 7, 82, 3, '#6f7681')}${box(22, 102, 76, 11, 4, '#6f7681')}${box(28, 104, 22, 6, 1.5, 'var(--screen)')}<path d="M29 55h62" stroke="#8b929d" stroke-width="3"/>${box(53, 49, 15, 16, 2, '#3f444c')}<path d="M58 65h5l-2.500 5z" fill="#c9ced6"/>${plate(37, 92, 46)}`,
  a1mini: slinger(42, 104, 34), a1: slinger(36, 114, 20), a2l: slinger(34, 116, 12),
  h2s: wide('#d9dde3', 'M57.500 57h5l-2.500 5z'), h2d: wide('#aeb4be', 'M53 57h5l-2.500 5z M62 57h5l-2.500 5z'), h2dpro: wide('#5b626d', 'M53 57h5l-2.500 5z M62 57h5l-2.500 5z'),
  // A dark cube with a glass door.
  x1c: `${feeder(27, 6, 66)}${box(22, 31, 76, 82, 6, '#565c66')}${box(26, 35, 68, 10, 3, '#2a2e34')}${box(62, 37, 28, 6, 1.5, 'var(--screen)')}${box(29, 49, 62, 58, 4, '#1b1e23')}<path d="M33 61h54" stroke="#8b929d" stroke-width="2"/>${box(54, 56, 13, 13, 2, '#3f444c')}<path d="M58 69h5l-2.500 5z" fill="#c9ced6"/>${plate(37, 96, 46)}<path d="M33 103 60 51h14L47 103z" fill="#fff" opacity=".06"/>`,
  // Wider, with a light frame and two nozzles.
  h2c: `${feeder(31, 4, 58)}${box(14, 29, 92, 86, 6, '#c3c8d0')}${box(18, 33, 84, 78, 4, '#3b4048')}${box(22, 37, 76, 62, 3, '#1b1e23')}${box(22, 102, 76, 6, 2, '#2a2e34')}${box(64, 103, 30, 4, 1.5, 'var(--screen)')}<path d="M26 49h68" stroke="#8b929d" stroke-width="2"/>${box(50, 43, 20, 14, 2, '#4b515b')}<path d="M53 57h5l-2.500 5z M62 57h5l-2.500 5z" fill="#c9ced6"/>${plate(34, 90, 52)}<path d="M26 97 56 39h16L42 97z" fill="#fff" opacity=".06"/>`,
  // The same body with a rack of nozzles along the top.
  h3c: `${feeder(31, 4, 58)}${box(14, 29, 92, 86, 6, '#8d949f')}${box(18, 33, 84, 78, 4, '#2a2e34')}${box(22, 37, 76, 62, 3, '#1b1e23')}${[0, 1, 2, 3, 4, 5].map(i => `<path d="M${29 + i * 11} 39h6v5l-3 3-3-3z" fill="#c9ced6"/>`).join('')}${box(22, 102, 76, 6, 2, '#1b1e23')}${box(26, 103, 30, 4, 1.5, 'var(--screen)')}<path d="M26 57h68" stroke="#8b929d" stroke-width="2"/>${box(53, 51, 14, 13, 2, '#4b515b')}<path d="M57 64h6l-3 5z" fill="#c9ced6"/>${plate(34, 90, 52)}`,
  // Open at the front, with four heads in a row and spools on both sides.
  u1: `${[0, 1].map(i => [2, 102].map((x, k) => `<circle cx="${x + 8}" cy="${50 + i * 30}" r="12" fill="${SPOOLS[i * 2 + k]}"/><circle cx="${x + 8}" cy="${50 + i * 30}" r="4.500" fill="#e9ecf0"/>`).join('')).join('')}${box(18, 16, 84, 98, 7, '#d9dde3')}${box(25, 24, 70, 78, 4, '#23272d')}${[0, 1, 2, 3].map(i => `${box(29 + i * 16, 27, 13, 14, 2, '#5b626d')}<path d="M${33 + i * 16} 41h5l-2.500 5z" fill="#c9ced6"/>`).join('')}<path d="M27 54h66" stroke="#8b929d" stroke-width="2"/>${plate(36, 92, 48)}${box(44, 105, 32, 6, 2, 'var(--screen)')}`,
};
/** A picture of this printer model. */
export function printerArt(model, on = true) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', on ? 'art' : 'art off');
  svg.innerHTML = ART[model] || ART.x1c; // fixed drawings from this file only
  return svg;
}
/** A spool in its own color, seen from the front. The less is left, the more of the hub shows. */
export function spoolArt(color, part = 100) {
  const svg = document.createElementNS(NS, 'svg'), c = /^#[0-9a-f]{6}$/i.test(color) ? color : '#8e9089', r = 20 + 30 * Math.sqrt(Math.max(0, Math.min(100, Number(part) || 0)) / 100);
  svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'spoolart');
  const rings = [0.82, 0.64].map(k => 18 + (r - 18) * k).map(x => `<circle cx="60" cy="60" r="${x.toFixed(1)}" fill="none" stroke="#000" stroke-opacity=".13"/>`).join('');
  svg.innerHTML = `<circle cx="60" cy="60" r="56" fill="var(--rim)"/><circle cx="60" cy="60" r="51" fill="var(--rim2)"/><circle cx="60" cy="60" r="${r.toFixed(1)}" fill="${c}" stroke="#7d848f" stroke-opacity=".5"/>${rings}<path d="M${(60 - r * 0.7).toFixed(1)} ${(60 - r * 0.6).toFixed(1)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${(60 + r * 0.1).toFixed(1)} ${(60 - r * 0.9).toFixed(1)}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3" stroke-linecap="round"/><circle cx="60" cy="60" r="18" fill="var(--rim)"/><circle cx="60" cy="60" r="9" fill="var(--panel)"/>${[0, 120, 240].map(a => `<circle cx="60" cy="46.500" r="2" fill="var(--panel)" transform="rotate(${a} 60 60)"/>`).join('')}`;
  return svg;
}
