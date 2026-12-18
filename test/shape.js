/** A planter in two colors as a 3MF: a wavy pot and its saucer, the rim painted in the second color. */
export function planter3mf() {
  const ring = 96, rows = 44, V = [], T = [], tri = (a, b, c, p) => T.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${p ? ' paint_color="8"' : ''}/>`);
  const wall = (r, zs) => { const base = V.length; zs.forEach((z, k) => { for (let i = 0; i < ring; i++) { const a = i / ring * 2 * Math.PI, q = r(a, z, k); V.push([q * Math.cos(a), q * Math.sin(a), z]); } }); return base; };
  const skin = (b, n, flip, p) => { for (let k = 0; k < n; k++) for (let i = 0; i < ring; i++) { const j = (i + 1) % ring, A = b + k * ring + i, B = b + k * ring + j, C = A + ring, D = B + ring; flip ? (tri(A, D, B, p(k)), tri(A, C, D, p(k))) : (tri(A, B, D, p(k)), tri(A, D, C, p(k))); } };
  const up = Array.from({ length: rows + 1 }, (_, k) => k * 70 / rows), shape = (a, z) => 30 + z * 0.22 + 2.2 * Math.sin(10 * a + z * 0.09) * Math.min(1, z / 8);
  const out = wall(shape, up), inn = wall((a, z) => shape(a, z) - 3, up.map(z => Math.max(3, z)));
  skin(out, rows, false, k => k > rows - 8); skin(inn, rows, true, k => k > rows - 8);
  for (let i = 0; i < ring; i++) { const j = (i + 1) % ring, t = rows * ring; tri(out + t + i, out + t + j, inn + t + j, 1); tri(out + t + i, inn + t + j, inn + t + i, 1); }
  for (const [b, flip] of [[out, true], [inn, false]]) { V.push([0, 0, V[b][2]]); const c = V.length - 1; for (let i = 0; i < ring; i++) { const j = (i + 1) % ring; flip ? tri(c, b + j, b + i) : tri(c, b + i, b + j); } }
  const object = (id, v, t) => `<object id="${id}" type="model"><mesh><vertices>${v.map(p => `<vertex x="${p[0].toFixed(3)}" y="${p[1].toFixed(3)}" z="${p[2].toFixed(3)}"/>`).join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`, pot = object(1, V, T);
  V.length = T.length = 0;
  const s = wall((a, z, k) => [44, 50, 47, 42][k], [0, 9, 9, 3]); skin(s, 3, false, () => 0);
  for (const [k, flip] of [[0, true], [3, false]]) { V.push([0, 0, V[s + k * ring][2]]); const c = V.length - 1; for (let i = 0; i < ring; i++) { const j = (i + 1) % ring; flip ? tri(c, s + k * ring + j, s + k * ring + i) : tri(c, s + k * ring + i, s + k * ring + j); } }
  return { model: `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${pot}${object(2, V, T)}</resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 80 128 0"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 185 128 0"/></build></model>`,
    settings: '<?xml version="1.0" encoding="UTF-8"?><config><object id="1"><metadata key="name" value="Planter"/><metadata key="extruder" value="1"/></object><object id="2"><metadata key="name" value="Saucer"/><metadata key="extruder" value="2"/></object><plate><metadata key="plater_id" value="1"/><model_instance><metadata key="object_id" value="1"/></model_instance><model_instance><metadata key="object_id" value="2"/></model_instance></plate></config>' };
}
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
