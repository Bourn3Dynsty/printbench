// Reads the barcode on a box (EAN-13, UPC-A and EAN-8) from a picture. Made here because most browsers can't do it, and
// because a page without https may not use the camera directly, but may ask for a photo.

// How wide the four bars and gaps of each digit are, in units of the thinnest bar.
const WIDTHS = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map(w => [...w].map(Number));
// The first digit of an EAN-13 is not printed: it shows in which of the six left digits are mirrored.
const FIRST = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010'];

export const checks = code => { const d = [...code].map(Number), last = d.pop(); return (10 - d.reverse().reduce((a, x, i) => a + x * (i % 2 ? 1 : 3), 0) % 10) % 10 === last; };

/** The digit whose bars look most like these four, as [digit, mirrored], or null when none is close. */
function digit(runs, i, both) {
  const sum = runs[i] + runs[i + 1] + runs[i + 2] + runs[i + 3]; let best = null, off = 1.3;
  for (let d = 0; d < 10; d++) for (let m = 0; m < (both ? 2 : 1); m++) {
    let far = 0; for (let k = 0; k < 4; k++) far += Math.abs(runs[i + k] / sum * 7 - WIDTHS[d][m ? 3 - k : k]);
    if (far < off) { off = far; best = [d, m]; }
  }
  return best;
}
const thin = (runs, i, n, unit) => { for (let k = i; k < i + n; k++) if (runs[k] < unit * 0.4 || runs[k] > unit * 1.8) return false; return true; };

/** runs: lengths of light and dark in turn, starting with light. Looks for a whole barcode anywhere in them. */
export function readRuns(runs) {
  for (let s = 1; s + 43 <= runs.length; s += 2) for (const [each, units] of [[6, 95], [4, 67]]) {
    const n = 11 + each * 8; if (s + n > runs.length) continue;
    let all = 0; for (let k = s; k < s + n; k++) all += runs[k];
    const unit = all / units;
    if (runs[s - 1] < unit * 4 || !thin(runs, s, 3, unit) || !thin(runs, s + 3 + each * 4, 5, unit) || !thin(runs, s + n - 3, 3, unit)) continue;
    let left = '', sides = '', right = '';
    for (let k = 0; k < each; k++) {
      const a = digit(runs, s + 3 + k * 4, each === 6), b = digit(runs, s + 8 + each * 4 + k * 4, false); if (!a || !b) break;
      left += a[0]; sides += a[1]; right += b[0];
    }
    if (right.length !== each) continue;
    const head = each === 6 ? FIRST.indexOf(sides) : 0; if (head < 0) continue;
    const code = (each === 6 ? head : '') + left + right;
    if (checks(code)) return code;
  }
  return '';
}

// Code 128, which some makers print next to or instead of the shop barcode. Six bars and gaps for each of 103 signs and three starts.
export const SIGNS = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'.split(' ').map(w => [...w].map(Number));
function sign(runs, i) {
  let sum = 0; for (let k = i; k < i + 6; k++) sum += runs[k];
  let best = -1, off = 1.5;
  for (let s = 0; s < SIGNS.length; s++) { let far = 0; for (let k = 0; k < 6 && far < off; k++) far += Math.abs(runs[i + k] / sum * 11 - SIGNS[s][k]); if (far < off) { off = far; best = s; } }
  return [best, sum];
}
/** Like readRuns, for Code 128. Its last sign is a checksum over all the others. */
export function read128(runs) {
  for (let s = 1; s + 25 <= runs.length; s += 2) {
    const [start, wide] = sign(runs, s); if (start < 103 || runs[s - 1] < wide / 11 * 4) continue;
    const got = [start]; let i = s + 6;
    while (i + 7 <= runs.length) {
      let sum = 0; for (let k = i; k < i + 7; k++) sum += runs[k];
      if (got.length > 2 && Math.abs(sum / wide * 11 - 13) < 1.5 && [2, 3, 3, 1, 1, 1, 2].every((w, k) => Math.abs(runs[i + k] / sum * 13 - w) < 0.7)) { i = -1; break; }
      const [x, w] = sign(runs, i); if (x < 0 || x > 102 || Math.abs(w / wide - 1) > 0.25) break;
      got.push(x); i += 6;
    }
    if (i !== -1) continue;
    const check = got.pop(); if (got.reduce((a, x, k) => a + x * (k || 1), 0) % 103 !== check) continue;
    let set = 'ABC'[start - 103], out = '', once = '';
    for (const x of got.slice(1)) {
      const now = once || set; once = '';
      if (now === 'C') { if (x < 100) out += String(x).padStart(2, '0'); else if (x === 100) set = 'B'; else if (x === 101) set = 'A'; }
      else if (x < 96) out += x < 64 || now === 'B' ? String.fromCharCode(x + 32) : '';
      else if (x === 98) once = now === 'A' ? 'B' : 'A';
      else if (x === 99) set = 'C';
      else if (x === 100 && now === 'A') set = 'B';
      else if (x === 101 && now === 'B') set = 'A';
    }
    if (out.length > 3) return out;
  }
  return '';
}

/** One line of brightness values as runs. Dark is what lies below the middle of the lightest and darkest point nearby, so a
 *  shadow does no harm. Where nothing nearby stands out, it is empty paper. Edges are placed between points. */
export function runsOf(line) {
  const n = line.length, size = Math.max(10, Math.round(n / 24)), count = Math.ceil(n / size), low = new Float64Array(count).fill(1e9), high = new Float64Array(count).fill(-1e9);
  for (let i = 0; i < n; i++) { const b = Math.floor(i / size); if (line[i] < low[b]) low[b] = line[i]; if (line[i] > high[b]) high[b] = line[i]; }
  let all = 0; for (let b = 0; b < count; b++) all = Math.max(all, high[b] - low[b]);
  const least = Math.max(20, all * 0.3), mid = new Float64Array(count);
  for (let b = 0; b < count; b++) { const lo = Math.min(low[b], low[b - 1] ?? 1e9, low[b + 1] ?? 1e9), hi = Math.max(high[b], high[b - 1] ?? -1e9, high[b + 1] ?? -1e9); mid[b] = hi - lo < least ? -1 : (lo + hi) / 2; }
  const out = []; let dark = false, from = 0, before = 0;
  for (let i = 0; i < n; i++) {
    const v = line[i] - mid[Math.floor(i / size)], is = v < 0;
    if (is !== dark) { const edge = i > 0 && before !== v ? i - Math.min(1, Math.max(0, v / (v - before))) : i; out.push(edge - from); from = edge; dark = is; }
    before = v;
  }
  out.push(n - from); return out;
}

/** gray: brightness of each point, w by h. Tries lines across the picture in both directions. Two have to agree.
 *  more: filled with the Code 128 codes seen on the way, and how often. */
export function readGray(gray, w, h, more = null) {
  const seen = new Map(), hit = line => {
    const runs = runsOf(line); let code = readRuns(runs);
    const back = code ? null : runsOf(line.slice().reverse()); if (back) code = readRuns(back);
    if (!code && more) { const x = read128(runs) || read128(back); if (x) more.set(x, (more.get(x) || 0) + 1); }
    if (!code) return '';
    seen.set(code, (seen.get(code) || 0) + 1); return seen.get(code) > 1 ? code : '';
  };
  const steps = 90, mid = k => 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) / steps; // from the middle outwards
  for (let k = 0; k < steps; k++) {
    const y = Math.floor(mid(k) * h), x = Math.floor(mid(k) * w), row = new Float32Array(w), col = new Float32Array(h);
    if (y >= 0 && y < h) { for (let i = 0; i < w; i++) row[i] = gray[y * w + i]; const c = hit(row); if (c) return c; }
    if (x >= 0 && x < w) { for (let i = 0; i < h; i++) col[i] = gray[i * w + x]; const c = hit(col); if (c) return c; }
  }
  return '';
}

let canvas;
/** from: a picture or a video. Returns the code, or ''. A Code 128 only counts when there is no shop barcode and takes says
 *  it is one, because boxes also carry batch numbers. */
export function readImage(from, width, height, sizes = [1600, 900, 2600], takes = () => true) {
  const more = new Map();
  canvas ??= document.createElement('canvas');
  for (const most of sizes) {
    const by = Math.min(1, most / Math.max(width, height)), w = canvas.width = Math.round(width * by), h = canvas.height = Math.round(height * by), c = canvas.getContext('2d', { willReadFrequently: true });
    c.drawImage(from, 0, 0, w, h);
    const px = c.getImageData(0, 0, w, h).data, gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
    const code = readGray(gray, w, h, more); if (code) return code;
    if (by === 1) break;
  }
  return [...more].filter(([c, n]) => n > 1 && takes(c)).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
