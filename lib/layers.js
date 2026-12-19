// Reads the paths a print will take, layer by layer, so they can be looked at. Mixed into the Manager.
// The result is kept in two files: a list of layers, and the points themselves, so one layer can be sent at a time.
import fs from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import { UserError } from './errors.js';

export const UNIT = 0.02; // mm per step: fine enough for a nozzle, and a 350 mm bed still fits in 16 bits
const BREAK = -32768, MAX_BYTES = 3 * 1024 ** 3, MAX_LAYERS = 20000;
/** What a line is for. The slicers use slightly different words. */
export const KINDS = ['Inner wall', 'Outer wall', 'Infill', 'Surface', 'Support', 'Other'];
const kindOf = t => (/outer.?wall|wall.outer|(external|outer) perimeter/i.test(t) ? 1 : /support/i.test(t) ? 4 : /overhang/i.test(t) ? 1 : /surface|bridge|ironing|skin|solid layer/i.test(t) ? 3 : /infill|fill/i.test(t) ? 2 : /wall|perimeter/i.test(t) ? 0 : 5);

export function plateStream(file, plate) {
  return new Promise((ok, no) => yauzl.open(file, { lazyEntries: true }, (err, zip) => {
    if (err) return no(err);
    const want = `Metadata/plate_${plate}.gcode`;
    zip.on('error', no);
    zip.on('end', () => no(new UserError('This plate has no printing paths in it.', { status: 404 })));
    zip.on('entry', e => { if (e.fileName !== want) return zip.readEntry(); zip.openReadStream(e, (er, s) => { if (er) return no(er); s.on('close', () => zip.close()); ok(s); }); });
    zip.readEntry();
  }));
}

/** Turns G-code into layers: [{ z, at, size }] plus the points. write(buffer) receives the points as they are ready. */
export async function readLayers(stream, write) {
  let layers = [], cur = null, offset = 0, marked = false, rest = '', bytes = 0;
  let x = 0, y = 0, z = 0, e = 0, absolute = true, absoluteE = true, tool = 0, kind = 5, line = null;
  const box = [Infinity, Infinity, -Infinity, -Infinity], tools = new Set();
  const step = v => Math.max(-32767, Math.min(32767, Math.round(v / UNIT)));
  const flush = () => {
    if (!cur) return;
    const b = Buffer.from(Int16Array.from(cur.pts).buffer);
    if (b.length) { layers.push({ z: +cur.z.toFixed(3), at: offset, size: b.length }); offset += b.length; write(b); }
    cur = null; line = null;
    if (layers.length > MAX_LAYERS) throw new UserError('This file has too many layers to show.');
  };
  const begin = h => { cur = { z: h, pts: [] }; line = null; };
  // One run of points: BREAK, kind and filament, then x and y until the next BREAK.
  const draw = (tx, ty) => {
    const { pts } = cur, key = kind * 64 + tool;
    if (line?.key !== key || line.x !== x || line.y !== y) { pts.push(BREAK, key, step(x), step(y)); line = { key, n: 0, sx: x, sy: y }; }
    const long = Math.hypot(tx - line.sx, ty - line.sy);
    if (long >= 0.08 || line.n === 0) { pts.push(step(tx), step(ty)); line.n++; line.sx = tx; line.sy = ty; } else { pts[pts.length - 2] = step(tx); pts[pts.length - 1] = step(ty); } // points closer than that can't be told apart
    line.x = tx; line.y = ty; tools.add(tool);
    if (tx < box[0]) box[0] = tx; if (ty < box[1]) box[1] = ty; if (tx > box[2]) box[2] = tx; if (ty > box[3]) box[3] = ty;
  };
  const word = (s, l) => { const i = s.indexOf(l, 2); return i < 0 ? null : parseFloat(s.slice(i + 1)); };
  /** The slicer says a layer begins. What came before the first one was the printer getting ready. */
  const change = h => {
    if (!marked) { marked = true; layers = []; cur = null; tools.clear(); box.splice(0, 4, Infinity, Infinity, -Infinity, -Infinity); if (offset) { offset = 0; write(null); } }
    flush(); begin(h);
  };
  const read = raw => {
    const s = raw.trimEnd(), c = s.charCodeAt(0);
    if (c === 59) { // a comment
      if (/^; ?(CHANGE_LAYER|LAYER_CHANGE|LAYER:-?\d|layer \d+, Z)/.test(s)) {
        return change(z);
      } else if (cur && /^; ?Z(_HEIGHT)?: ?[\d.]/.test(s)) { cur.z = parseFloat(s.slice(s.indexOf(':') + 1)); cur.told = true; }
      else if (/^; ?(FEATURE:|TYPE:|feature )/.test(s)) kind = kindOf(s);
      return;
    }
    if (c === 84) { const n = parseInt(s.slice(1)); if (n >= 0 && n < 32) { tool = n; line = null; } return; }
    if (c === 77) { if (s.startsWith('M83')) absoluteE = false; else if (s.startsWith('M82')) absoluteE = true; return; }
    if (c !== 71) return;
    const code = parseInt(s.slice(1)), cut = s.indexOf(';'), g = cut < 0 ? s : s.slice(0, cut);
    if (code === 90) absolute = true; else if (code === 91) absolute = false;
    else if (code === 92) { const v = word(g, 'E'); if (v !== null) e = v; } else if (code >= 0 && code <= 3 && g.charCodeAt(2) === 32) {
      const X = word(g, 'X'), Y = word(g, 'Y'), Z = word(g, 'Z'), E = word(g, 'E'), go = (v, now) => (v === null || Number.isNaN(v) ? now : absolute ? v : now + v);
      const tx = go(X, x), ty = go(Y, y), tz = go(Z, z), whole = absolute && absoluteE, push = E === null ? 0 : whole ? E - e : E; // filament counts up only when both say so, as in the slicers
      if (E !== null) e = whole ? E : e + E;
      z = tz;
      const arc = code > 1, I = arc && word(g, 'I') || 0, J = arc && word(g, 'J') || 0;
      if (push > 0 && (tx !== x || ty !== y || (arc && (I || J)))) {
        if (!marked && (!cur || z > cur.z + 0.01)) { flush(); begin(z); }
        if (cur) {
          if (!cur.told) { cur.z = z; cur.told = true; } // not every slicer writes the height down
          if (arc && (I || J)) {
            const cx = x + I, cy = y + J, r = Math.hypot(I, J), a0 = Math.atan2(y - cy, x - cx); let sweep = Math.atan2(ty - cy, tx - cx) - a0;
            if (code === 2 && sweep >= -1e-9) sweep -= 2 * Math.PI; if (code === 3 && sweep <= 1e-9) sweep += 2 * Math.PI;
            const n = Math.min(180, Math.max(1, Math.ceil(Math.abs(sweep) * r / 0.6)));
            for (let i = 1; i < n; i++) { const a = a0 + sweep * i / n, px = cx + r * Math.cos(a), py = cy + r * Math.sin(a); draw(px, py); x = px; y = py; }
          }
          draw(tx, ty);
        }
      }
      x = tx; y = ty;
    }
  };
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw new UserError('This file is too large to show.');
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop();
    if (rest.length > 1e6) rest = '';
    for (const l of lines) if (l.length > 1) read(l);
    await new Promise(r => setImmediate(r)); // a large file must not hold up everything else
  }
  if (rest) read(rest);
  flush();
  return { layers, box: layers.length ? box.map(v => +v.toFixed(2)) : null, tools: [...tools].sort((a, b) => a - b), kinds: KINDS, unit: UNIT };
}

export const previews = {
  layerPath(id, plate, end) { return path.join(this.dir, 'layers', `${id}-${plate}.${end}`); },
  async layerIndex(id, plate) {
    const f = this.file(id);
    if (!f.meta.plates.some(p => p.index === plate)) throw new UserError('That plate is not in this file.', { status: 404 });
    const json = this.layerPath(id, plate, 'json'), key = `${id}-${plate}`;
    if (!fs.existsSync(json)) {
      this.reading ??= new Map();
      if (!this.reading.has(key)) this.reading.set(key, this.makeLayers(f, plate).finally(() => this.reading.delete(key)));
      await this.reading.get(key);
    }
    return JSON.parse(fs.readFileSync(json, 'utf8'));
  },
  async makeLayers(f, plate) {
    const bin = this.layerPath(f.id, plate, 'bin'), tmp = `${bin}.tmp`, stream = f.meta.kind === '3mf' ? await plateStream(this.filePath(f.id), plate) : fs.createReadStream(this.filePath(f.id), { highWaterMark: 256 * 1024 });
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    const out = fs.openSync(tmp, 'w');
    let at = 0, made;
    try { made = await readLayers(stream, b => { if (b === null) at = 0; else { fs.writeSync(out, b, 0, b.length, at); at += b.length; } }); fs.ftruncateSync(out, at); } catch (e) { stream.destroy(); throw e; } finally { fs.closeSync(out); }
    if (!made.layers.length) { fs.rmSync(tmp, { force: true }); throw new UserError('No printing paths were found in this file.', { status: 404 }); }
    if (!this.db.get('SELECT 1 FROM files WHERE id = ?', f.id)) { fs.rmSync(tmp, { force: true }); throw new UserError('That file no longer exists.', { status: 404 }); }
    fs.renameSync(tmp, bin);
    fs.writeFileSync(this.layerPath(f.id, plate, 'json'), JSON.stringify(made)); // written last, so a half-made one never counts
  },
  async layerBytes(id, plate, n) {
    const l = (await this.layerIndex(id, plate)).layers[n];
    if (!l) throw new UserError('That layer does not exist.', { status: 404 });
    const fh = await fs.promises.open(this.layerPath(id, plate, 'bin'));
    try { const b = Buffer.alloc(l.size); await fh.read(b, 0, l.size, l.at); return b; } finally { await fh.close(); }
  },
  /** The whole print in one go, to look at in 3D: a short header, then the points layer after layer. most is how many points the
   *  page wants to draw. In a larger print the lines that can't be seen from outside go first, then every second layer or more. */
  async layerSolid(id, plate, most) {
    const ix = await this.layerIndex(id, plate), fh = await fs.promises.open(this.layerPath(id, plate, 'bin'));
    const runs = function* (p) { for (let i = 0; i < p.length;) { let e = i + 4; while (e < p.length && p[e] !== BREAK) e += 2; yield [i, e, p[i + 1] >> 6]; i = e; } };
    const read = async l => { const b = Buffer.alloc(l.size); await fh.read(b, 0, l.size, l.at); return new Int16Array(b.buffer, b.byteOffset, l.size / 2); };
    try {
      let keep = null, every = 1;
      if (ix.layers.reduce((t, l) => t + l.size, 0) / 4 > most) {
        const n = KINDS.map(() => 0);
        for (const l of ix.layers) for (const [i, e, kind] of runs(await read(l))) n[kind] += (e - i) / 2;
        keep = new Set([1, 3, 4, 5]);
        let left = most - [...keep].reduce((t, k) => t + n[k], 0);
        for (const k of [2, 0]) if (n[k] <= left) { keep.add(k); left -= n[k]; }
        if (left < 0) every = Math.ceil((most - left) / most);
      }
      const layers = [], out = [];
      let low = 0;
      for (let k = 0; k < ix.layers.length; k += 1) {
        if (every > 1 && k % every !== every - 1 && k !== ix.layers.length - 1) continue;
        const l = ix.layers[k], p = await read(l);
        let body = p;
        if (keep) { const some = []; for (const [i, e, kind] of runs(p)) if (keep.has(kind)) some.push(p.subarray(i, e)); body = new Int16Array(some.reduce((t, x) => t + x.length, 0)); let at = 0; for (const x of some) { body.set(x, at); at += x.length; } }
        layers.push([k, l.z, +Math.max(0.04, l.z - low).toFixed(3), body.length]); low = l.z;
        out.push(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
      }
      const head = Buffer.from(JSON.stringify({ layers, whole: !keep })), pad = head.length % 2, len = Buffer.alloc(4); len.writeUInt32LE(head.length + pad);
      return Buffer.concat([len, head, Buffer.alloc(pad, 32), ...out]);
    } finally { await fh.close(); }
  },
  forgetLayers(id) {
    const dir = path.join(this.dir, 'layers');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.startsWith(`${id}-`)) fs.rmSync(path.join(dir, f), { force: true });
  },
};
