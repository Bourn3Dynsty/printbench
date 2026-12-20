// Models that still have to be sliced: kept next to the sliced files, and handed to a slicer with one click.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readZip, NotSliced, hashFile } from './files.js';
import { UserError } from './errors.js';

const LINK_MS = 10 * 60000;
export const SHAPES = /\.(stl|step|stp|obj|3mf)$/i, SLICED = /\.(3mf|gcode|gco|g)$/i;
const short = (v, max) => String(v ?? '').trim().slice(0, max);

export const shapes = {
  shapePath(id) { return path.join(this.dir, 'models', String(id)); },
  shapeList() { return this.db.all('SELECT * FROM shapes ORDER BY added DESC, id DESC'); },
  shape(id) { return this.row('shapes', id, 'model'); },

  /** Adds whatever it is: a sliced file, or a model that still has to be sliced. */
  async addAny(tmp, rawName, folder) {
    const name = String(rawName || '').split(/[\\/]/).pop();
    if (SLICED.test(name) || !SHAPES.test(name)) {
      try { const id = await this.addFile(tmp, name, folder, true), same = this.db.get("SELECT name, folder FROM files WHERE hash = (SELECT hash FROM files WHERE id = ?) AND hash <> '' AND id <> ? ORDER BY id LIMIT 1", id, id); return { id, ...(same && { same }) }; } catch (e) { if (!(e instanceof NotSliced)) throw e; }
    }
    const id = await this.addShape(tmp, name, folder); this.everyNew(id);
    const same = this.db.get("SELECT name, folder FROM shapes WHERE hash = (SELECT hash FROM shapes WHERE id = ?) AND hash <> '' AND id <> ? ORDER BY id LIMIT 1", id, id);
    return { id, shape: true, ...(same && { same }) };
  },
  async addShape(tmp, rawName, folder = '') {
    const name = rawName.trim().slice(-150), size = fs.statSync(tmp).size;
    try {
      if (!size) throw new UserError('That file is empty.');
      let picture = null;
      if (/\.3mf$/i.test(name)) {
        const { names, data } = await readZip(tmp, n => /^Metadata\/(thumbnail|plate_1)\.png$/.test(n)).catch(e => { throw new UserError(e.message); });
        if (![...names].some(n => /\.model$/i.test(n))) throw new UserError('There is no model in this file.');
        picture = data.get('Metadata/plate_1.png') || data.get('Metadata/thumbnail.png');
      }
      const id = Number(this.db.run('INSERT INTO shapes (name, size, added, folder, thumb, hash) VALUES (?, ?, ?, ?, ?, ?)', name, size, Date.now(), short(folder, 40), picture ? 1 : 0, await hashFile(tmp)).lastInsertRowid);
      fs.mkdirSync(path.join(this.dir, 'models'), { recursive: true });
      fs.renameSync(tmp, this.shapePath(id));
      if (picture) fs.writeFileSync(`${this.shapePath(id)}.png`, picture);
      this.changed();
      return id;
    } finally { fs.rmSync(tmp, { force: true }); }
  },
  editShape(id, { folder, note }) { this.shape(id); this.db.run('UPDATE shapes SET folder = ?, note = ? WHERE id = ?', short(folder, 40), short(note, 300), id); this.changed(); },
  /** A picture the page drew of a model that came without one, such as an STL. The first one stays. */
  pictureShape(id, png) {
    if (this.shape(id).thumb) return;
    if (png.length < 100 || png.readUInt32BE(0) !== 0x89504e47 || png.toString('latin1', 12, 16) !== 'IHDR' || png.readUInt32BE(16) > 1024 || png.readUInt32BE(20) > 1024) throw new UserError('That is not a small PNG picture.');
    fs.writeFileSync(`${this.shapePath(id)}.png`, png);
    this.db.run('UPDATE shapes SET thumb = 1 WHERE id = ?', id); this.pictureOld(); this.changed();
  },
  deleteShape(id) {
    this.shape(id); this.db.run('DELETE FROM shapes WHERE id = ?', id);
    for (const end of ['', '.png']) fs.rmSync(this.shapePath(id) + end, { force: true });
    this.changed();
  },

  /** A slicer can't sign in, so it gets an address that works for ten minutes and opens this one model only. */
  shapeLink(id) {
    const s = this.shape(id), now = Date.now(), token = randomBytes(18).toString('base64url');
    this.links ??= new Map();
    for (const [k, l] of this.links) if (l.until < now) this.links.delete(k);
    this.links.set(token, { id, until: now + LINK_MS });
    const end = path.extname(s.name).toLowerCase(), stem = s.name.slice(0, -end.length).normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'model';
    return `/open/${token}/${stem}${end}`;
  },
  linked(token) {
    const l = this.links?.get(token);
    return l && l.until > Date.now() ? this.db.get('SELECT * FROM shapes WHERE id = ?', l.id) || null : null;
  },
};
