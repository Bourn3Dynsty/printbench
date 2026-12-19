// From the bed to the camera picture and back. On these printers the nozzle stays at one height and the bed goes down, so the
// layer being printed is always in the same plane for the camera: four corners, marked once, are enough. Pure; used by the
// page that marks the corners and by the server.

/** What each printer can reach, in mm. The same numbers the 3D view starts with. */
export const BEDS = { u1: [0, 0, 270, 270], x1c: [0, 0, 256, 256], h2c: [0, 0, 325, 320], h3c: [0, 0, 325, 320] };

/** The matrix that takes bed millimeters to picture parts (0 to 1). corners: front left, front right, back right, back left. */
export function toPicture([x0, y0, x1, y1], corners) {
  const from = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], m = [];
  from.forEach(([x, y], i) => { const [u, v] = corners[i]; m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
  for (let c = 0; c < 8; c++) {
    let best = c; for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    if (Math.abs(m[best][c]) < 1e-12) return null;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const k = m[r][c] / m[c][c]; for (let j = c; j < 9; j++) m[r][j] -= k * m[c][j]; }
  }
  return [...m.map((r, i) => r[8] / r[i]), 1];
}
export const through = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };
/** The way back: from the picture to the bed. */
export function back(h) {
  const [a, b, c, d, e, f, g, i, j] = h;
  return [e * j - f * i, c * i - b * j, b * f - c * e, f * g - d * j, a * j - c * g, c * d - a * f, d * i - e * g, b * g - a * i, a * e - b * d];
}
/** Four points in the picture that go around once, as the corners of a bed seen by a camera do. */
export function goodCorners(c) {
  if (!Array.isArray(c) || c.length !== 4 || !c.every(p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && v >= -0.5 && v <= 1.5))) return false;
  const side = c.map((p, i) => { const q = c[(i + 1) % 4], r = c[(i + 2) % 4]; return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]); });
  return side.every(s => s > 0.002) || side.every(s => s < -0.002);
}
