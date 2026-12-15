// A small wall hook as an STL, so there is something real to slice.
export function hookStl(thick = 14) {
  // Boxes side by side make the hook: a plate for the wall, an arm, and a tip. [x, y, z, width, depth, height]
  const boxes = [[0, 0, 0, 5, 60, thick], [5, 8, 0, 30, 6, thick], [35, 8, 0, 6, 20, thick]], tris = [];
  for (const [x, y, z, w, d, h] of boxes) {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map(i => [x + (i & 1 ? w : 0), y + (i & 2 ? d : 0), z + (i & 4 ? h : 0)]);
    for (const [a, b, e, f] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) tris.push([c[a], c[b], c[e]], [c[a], c[e], c[f]]);
  }
  const out = Buffer.alloc(84 + tris.length * 50); out.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.flat().forEach((v, k) => out.writeFloatLE(v, 84 + i * 50 + 12 + k * 4)));
  return out;
}
