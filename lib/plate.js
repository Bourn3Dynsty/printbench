// The plate editor's side here: reads a model into the parts on its plate, and writes the layout chosen on the page
// into a 3MF that the slicer prints as it is, without moving anything.
// A 3MF places each part with twelve numbers: nine that turn and size it, three for where it is (row vectors:
// x' = x*m0 + y*m3 + z*m6 + m9, and so on).
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import yazl from 'yazl';
import { plan3mf, plateIn, readTags, attrs, matrix, ONE } from './plan3mf.js';
import { UserError } from './errors.js';

const MOST = 4e6; // triangles: more would not draw smoothly on a phone
/** a, then b. */
const then = (a, b) => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  a[9] * b[0] + a[10] * b[3] + a[11] * b[6] + b[9], a[9] * b[1] + a[10] * b[4] + a[11] * b[7] + b[10], a[9] * b[2] + a[10] * b[5] + a[11] * b[8] + b[11],
];

/** Corners that are the same point become one, so the slicer sees a closed shape. */
class Builder {
  constructor() { this.v = []; this.t = []; this.c = []; this.seen = new Map(); }
  at(x, y, z) {
    const k = `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
    let i = this.seen.get(k);
    if (i === undefined) { i = this.v.length / 3; this.v.push(x, y, z); this.seen.set(k, i); }
    return i;
  }
  /** tint: which filament prints it, counted from 0. */
  tri(a, b, c, tint = 0) { if (a !== b && b !== c && a !== c) { this.t.push(a, b, c); this.c.push(tint); } if (this.t.length / 3 > MOST) throw new UserError('This model has too many triangles to arrange here. Use your slicer for it.'); }
  done() { return { verts: new Float32Array(this.v), tris: new Uint32Array(this.t), ...(this.c.some(Boolean) && { tint: Uint8Array.from(this.c) }) }; }
}

/** The filament a triangle was painted with, counted from 1, or 0 for the part's own. A triangle painted in several colors
 *  is cut into smaller ones in a tree written back to front, one hex digit at a time; the color with the largest share wins. */
export function paintOf(code) {
  if (!/^[0-9a-f]+$/i.test(code || '')) return 0;
  let at = code.length - 1;
  const share = new Map(), next = () => (at >= 0 ? parseInt(code[at--], 16) : 0);
  const walk = (size, depth) => {
    const n = next(), cuts = n & 3;
    if (cuts && depth < 12) { for (let i = 0; i <= cuts; i++) walk(size / (cuts + 1), depth + 1); return; }
    const f = n >> 2 === 3 ? next() + 3 : n >> 2;
    share.set(f, (share.get(f) || 0) + size);
  };
  walk(1, 0);
  const best = [...share].sort((a, b) => b[1] - a[1])[0][0];
  return best <= 16 ? best : 0;
}

export function readStl(buf) {
  const b = new Builder();
  if (buf.length >= 84 && buf.length === 84 + buf.readUInt32LE(80) * 50) {
    for (let at = 84; at < buf.length; at += 50) {
      const p = i => b.at(buf.readFloatLE(at + i), buf.readFloatLE(at + i + 4), buf.readFloatLE(at + i + 8));
      b.tri(p(12), p(24), p(36));
    }
    return b.done();
  }
  let corners = [];
  for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
    corners.push(b.at(+m[1], +m[2], +m[3]));
    if (corners.length === 3) { b.tri(...corners); corners = []; }
  }
  return b.done();
}

export function readObj(text) {
  const b = new Builder(), pts = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) { const [, x, y, z] = line.trim().split(/\s+/); pts.push([+x, +y, +z]); continue; }
    if (!line.startsWith('f ')) continue;
    const ids = line.trim().split(/\s+/).slice(1).map(w => { const n = parseInt(w, 10); return n < 0 ? pts.length + n : n - 1; }).filter(n => pts[n]);
    const c = ids.map(n => b.at(...pts[n]));
    for (let i = 1; i + 1 < c.length; i++) b.tri(c[0], c[i], c[i + 1]);
  }
  return b.done();
}

const num = (t, k) => { const i = t.indexOf(k); if (i < 0) return NaN; const a = i + k.length; return +t.slice(a, t.indexOf('"', a)); };
const tooMany = () => new UserError('This model has too many triangles to show here. It can still be sliced.');

/** The parts on one plate of a 3MF: [{ name, id, place, verts, tris, tint }], each in its own coordinates, its place counted
 *  from the corner of its plate. tint says which filament prints each triangle, and is only there when some use another than the first. */
export async function read3mf(file, plate = 1) {
  const plan = await plan3mf(file), { main, settings } = plan, { items } = plateIn(plan, plate);
  // Only what this plate needs is read: a project can hold a dozen plates of large models.
  const inMain = new Set(), files = new Set(), need = (id, depth = 0) => {
    if (inMain.has(id) || depth > 8) return;
    inMain.add(id);
    for (const c of plan.objects.get(id)?.parts || []) if (c.file === main) need(c.id, depth + 1); else files.add(c.file);
  };
  for (const i of items) need(i.id);
  files.add(main);
  const objects = new Map(); let o = null, at = '', total = 0; // `${file}#${id}` -> { name, v, t, parts }
  await readTags(file, n => files.has(n), (from, t) => {
    if (from !== at) { at = from; o = null; }
    if (t.startsWith('vertex ')) { if (o) o.v.push(num(t, ' x="'), num(t, ' y="'), num(t, ' z="')); }
    else if (t.startsWith('triangle ')) {
      if (!o) return;
      const paint = /(?:paint_color|slic3rpe:mmu_segmentation)="([^"]*)"/.exec(t);
      o.t.push(num(t, ' v1="'), num(t, ' v2="'), num(t, ' v3="'), paint ? paintOf(paint[1]) : 0);
      if (++total > MOST) throw tooMany();
    } else if (/^object\s/.test(t)) {
      const q = attrs(t); o = null;
      if (from !== main || inMain.has(q.id)) objects.set(`${from}#${q.id}`, o = { name: q.name || '', v: [], t: [], parts: [] });
    } else if (o && /^component\s/.test(t)) { const q = attrs(t), to = (q['p:path'] || q.path || '').replace(/^\//, ''); o.parts.push({ ref: `${to || from}#${q.objectid}`, id: q.objectid, m: matrix(q.transform) }); }
    else if (t === '/object') o = null;
  });
  // What the project says about each object: its name, its filament, and each piece of it that has its own.
  const extruder = s => Number(/<metadata key="extruder" value="(\d+)"/.exec(s)?.[1]) || 0;
  const told = new Map([...settings.matchAll(/<object id="(\d+)">([\s\S]*?)<\/object>/g)].map(m => [m[1], {
    name: attrs(/<metadata key="name" value="[^"]*"/.exec(m[2])?.[0] || '').value, own: extruder(m[2].split('<part ')[0]),
    parts: new Map([...m[2].matchAll(/<part id="(\d+)"[^>]*>([\s\S]*?)<\/part>/g)].map(x => [x[1], extruder(x[2])])),
    cut: new Set([...m[2].matchAll(/<part id="(\d+)" subtype="(?:negative_part|modifier_part|support_blocker|support_enforcer)"/g)].map(x => x[1])), // not printed themselves
  }]));
  const parts = [], made = new Map();
  for (const { id, place } of items) {
    const given = told.get(id), top = objects.get(`${main}#${id}`);
    if (!made.has(id)) {
      const v = [], t = [], tint = [];
      const add = (ref, mat, depth, spool) => {
        const x = objects.get(ref);
        if (!x || depth > 8) return;
        const first = v.length / 3, count = x.v.length / 3;
        for (let i = 0; i < x.v.length; i += 3) {
          const a = x.v[i], b = x.v[i + 1], c = x.v[i + 2];
          v.push(a * mat[0] + b * mat[3] + c * mat[6] + mat[9], a * mat[1] + b * mat[4] + c * mat[7] + mat[10], a * mat[2] + b * mat[5] + c * mat[8] + mat[11]);
        }
        for (let i = 0; i < x.t.length; i += 4) {
          const a = x.t[i], b = x.t[i + 1], c = x.t[i + 2];
          if (a < count && b < count && c < count && a !== b && b !== c && a !== c) { t.push(first + a, first + b, first + c); tint.push((x.t[i + 3] || spool) - 1); }
        }
        if (t.length / 3 > MOST) throw tooMany();
        for (const c of x.parts) if (depth || !given?.cut.has(c.id)) add(c.ref, then(c.m, mat), depth + 1, (!depth && given?.parts.get(c.id)) || spool);
      };
      add(`${main}#${id}`, ONE, 0, given?.own || 1);
      made.set(id, { v, t, tint });
    }
    const { v, t, tint } = made.get(id);
    if (t.length) parts.push({ name: given?.name || top?.name || `Part ${parts.length + 1}`, id, place, verts: new Float32Array(v), tris: new Uint32Array(t), ...(tint.some(Boolean) && { tint: Uint8Array.from(tint) }) });
  }
  if (!parts.length) throw new UserError('The shapes on that plate could not be read.');
  return parts;
}

/** The parts of any model the editor can arrange. */
export async function readParts(file, name, plate = 1) {
  const end = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  if (end === '3mf') return read3mf(file, plate);
  if (fs.statSync(file).size > 6e8) throw new UserError('This model is too large to arrange here. Use your slicer for it.');
  const mesh = end === 'stl' ? readStl(fs.readFileSync(file)) : end === 'obj' ? readObj(fs.readFileSync(file, 'utf8')) : null;
  if (!mesh) throw new UserError('Only STL, OBJ and 3MF models can be arranged here.');
  if (!mesh.tris.length) throw new UserError('There is no shape in this file.');
  return [{ name: name.replace(/\.\w+$/, ''), id: '1', place: ONE, ...mesh }];
}

/** For the page: a short header, then each part's corners (32-bit floats) and triangles (32-bit whole numbers),
 *  and for a part in several colors the filament of each triangle (bytes, filled up to a multiple of four). */
export function packParts(parts) {
  const head = Buffer.from(JSON.stringify({ parts: parts.map(p => ({ name: p.name, place: p.place, verts: p.verts.length / 3, tris: p.tris.length / 3, ...(p.tint && { tint: true }) })) }));
  const pad = (4 - ((4 + head.length) % 4)) % 4, len = Buffer.alloc(4); len.writeUInt32LE(head.length + pad);
  return Buffer.concat([len, head, Buffer.alloc(pad, 32), ...parts.flatMap(p => [Buffer.from(p.verts.buffer, p.verts.byteOffset, p.verts.byteLength), Buffer.from(p.tris.buffer, p.tris.byteOffset, p.tris.byteLength), ...(p.tint ? [Buffer.from(p.tint), Buffer.alloc((4 - p.tint.length % 4) % 4)] : [])])]);
}

/** What the page may ask for: which part goes where, at most 200 of them. */
export function checkLayout(v) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || !v.length || v.length > 200) throw new UserError('Put between 1 and 200 parts on the plate.');
  return v.map(x => {
    const part = Number(x?.part), m = Array.isArray(x?.m) ? x.m.map(Number) : [];
    if (!Number.isInteger(part) || part < 0 || part > 999 || m.length !== 12 || !m.every(Number.isFinite) || m.slice(0, 9).some(n => Math.abs(n) > 20) || m.slice(9).some(n => Math.abs(n) > 5000)) throw new UserError('That layout could not be read.');
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if (Math.abs(det) < 1e-6) throw new UserError('A part was made too small to print.');
    return { part, m: m.map(n => +n.toFixed(6)) };
  });
}

const zipTo = (to, entries) => new Promise((ok, no) => {
  const out = new yazl.ZipFile(), end = fs.createWriteStream(to);
  out.outputStream.pipe(end); end.on('close', ok); end.on('error', no);
  for (const [name, body] of entries) out.addBuffer(Buffer.isBuffer(body) ? body : Buffer.from(body), name);
  out.end();
});
const TYPES_XML = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

/** Bambu Studio and Snapmaker Orca list (and print) only what a plate names. Everything goes on plate 1. */
const plateOf = (ids, keep = []) => `  <plate>\n    <metadata key="plater_id" value="1"/>\n    <metadata key="plater_name" value=""/>\n    <metadata key="locked" value="false"/>\n${keep.map(([k, v]) => `    <metadata key="${k}" value="${v}"/>\n`).join('')}${ids.map((id, k) => `    <model_instance>\n      <metadata key="object_id" value="${id}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${1000 + k}"/>\n    </model_instance>\n`).join('')}  </plate>\n`;
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n</config>\n';

/** An STL or OBJ, placed as laid out: one shape, put down once for each copy. */
export async function layoutShape(mesh, layout, to, name = 'Model') {
  const v = [], t = [];
  for (let i = 0; i < mesh.verts.length; i += 3) v.push(`<vertex x="${mesh.verts[i]}" y="${mesh.verts[i + 1]}" z="${mesh.verts[i + 2]}"/>`);
  for (let i = 0; i < mesh.tris.length; i += 3) t.push(`<triangle v1="${mesh.tris[i]}" v2="${mesh.tris[i + 1]}" v3="${mesh.tris[i + 2]}"/>`);
  // Each copy is its own object with a name, so the slicer lists every one (and the printer can skip one).
  const esc = v => String(v).replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`), copies = layout.map((x, i) => `<object id="${i + 2}" name="${esc(name)}${layout.length > 1 ? ` ${i + 1}` : ''}" type="model"><components><component objectid="1"/></components></object>`).join('');
  const items = layout.map((x, i) => `<item objectid="${i + 2}" transform="${x.m.join(' ')}" printable="1"/>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>${copies}</resources><build>${items}</build></model>`;
  const settings = EMPTY.replace('</config>', `${layout.map((x, i) => `  <object id="${i + 2}">\n    <metadata key="name" value="${esc(name)}${layout.length > 1 ? ` ${i + 1}` : ''}"/>\n    <metadata key="extruder" value="1"/>\n  </object>\n`).join('')}${plateOf(layout.map((x, i) => i + 2))}</config>`);
  await zipTo(to, [['[Content_Types].xml', TYPES_XML], ['_rels/.rels', RELS], ['3D/3dmodel.model', xml], ['Metadata/model_settings.config', settings]]);
}

/**
 * The changes for a 3MF: its parts keep their shapes, paint and own settings, are put where the layout says, and
 * a part placed more than once becomes that many objects. Everything goes on one plate. ids are the plate's parts' object ids.
 */
export function layout3mf(ids, layout, how = []) {
  const used = new Set(), copies = new Map(); // new object id -> the one it copies
  const plan = layout.map((x, k) => {
    const old = ids[x.part];
    if (old === undefined) throw new UserError('That layout does not fit this model any more. Open the editor again.');
    const id = used.has(old) ? String(900000 + k) : old;
    if (id !== old) copies.set(id, old);
    used.add(old);
    return { id, m: x.m };
  });
  return {
    '3D/3dmodel.model': xml => {
      const uuid = /<build\b[^>]*>[\s\S]*?p:UUID/.test(xml), extra = [...copies].map(([id, old]) => {
        const body = new RegExp(`<object\\b[^>]*\\bid="${old}"[^>]*>[\\s\\S]*?<\\/object>`).exec(xml)?.[0];
        if (!body) throw new UserError('This 3MF is put together in a way that can\'t be copied here.');
        return body.replace(/\bid="\d+"/, `id="${id}"`).replace(/p:UUID="[^"]*"/, `p:UUID="${randomUUID()}"`);
      });
      const items = plan.map(x => `<item objectid="${x.id}"${uuid ? ` p:UUID="${randomUUID()}"` : ''} transform="${x.m.join(' ')}" printable="1"/>`);
      return xml.replace(/<\/resources>/, `${extra.join('\n')}</resources>`).replace(/(<build\b[^>]*>)[\s\S]*?(<\/build>)/, (_, a, b) => `${a}${items.join('\n')}${b}`);
    },
    'Metadata/model_settings.config': xml => { // made when the file had none
      const keep = new Set(plan.map(x => x.id));
      let out = (xml || EMPTY).replace(/<plate>[\s\S]*?<\/plate>\s*/g, '').replace(/<assemble>[\s\S]*?<\/assemble>\s*/g, '');
      const blocks = new Map([...out.matchAll(/<object id="(\d+)">[\s\S]*?<\/object>/g)].map(m => [m[1], m[0]]));
      out = out.replace(/<object id="(\d+)">[\s\S]*?<\/object>\s*/g, (all, id) => (keep.has(id) ? all : ''));
      const added = [...copies].map(([id, old]) => blocks.get(old)?.replace(/<object id="\d+">/, `<object id="${id}">`)).filter(Boolean);
      return out.replace(/<\/config>/, `${added.map(a => `${a}\n`).join('')}${plateOf(plan.map(x => x.id), how)}</config>`);
    },
  };
}
