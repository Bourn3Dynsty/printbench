// Spare parts, saved commands and printer photos. Mixed into the Manager.
import fs from 'node:fs';
import path from 'node:path';
import { MODELS } from './models.js';
import { UserError } from './errors.js';

const short = (v, max) => String(v ?? '').trim().slice(0, max);
const named = (v, what) => { v = short(v, 60); if (!v) throw new UserError(`Give the ${what} a name.`); return v; };
const whole = (v, label) => { v = v === null || v === undefined || v === '' ? 0 : Number(v); if (!Number.isInteger(v) || v < 0 || v > 99999) throw new UserError(`${label} has to be a whole number.`); return v; };
const KINDS = [[Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'], [Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png']];
export const MOST = 5 * 1024 * 1024;

export const stock = {
  // ---- spare parts
  saveStock(b, id) {
    const link = short(b.link, 500);
    if (link && !/^https?:\/\/\S+$/i.test(link)) throw new UserError('The shop link has to start with https://');
    if (id) this.row('stock', id, 'part');
    const v = [named(b.name, 'part'), whole(b.count, 'How many there are'), whole(b.low, 'The lowest number'), short(b.place, 60), link, short(b.note, 200)];
    if (id) this.db.run('UPDATE stock SET name = ?, count = ?, low = ?, place = ?, link = ?, note = ? WHERE id = ?', ...v, id);
    else this.db.run('INSERT INTO stock (name, count, low, place, link, note) VALUES (?, ?, ?, ?, ?, ?)', ...v);
    this.changed();
  },
  /** Takes some out, or puts some back. Says so once when it reaches the number to reorder at. */
  moveStock(id, by) {
    const s = this.row('stock', id, 'part');
    if (!Number.isInteger(by) || !by || Math.abs(by) > 999) throw new UserError('Say how many.');
    if (s.count + by < 0) throw new UserError(`There ${s.count === 1 ? 'is' : 'are'} only ${s.count} of ${s.name}.`, { status: 409 });
    this.db.run('UPDATE stock SET count = ? WHERE id = ?', s.count + by, id);
    if (by < 0 && s.count > s.low && s.count + by <= s.low) this.emit('alert', 'care', `${s.name} is running low`, `${s.count + by} left. Time to order more.`, null);
    this.changed();
  },
  deleteStock(id) { this.db.run('DELETE FROM stock WHERE id = ?', id); this.changed(); },

  // ---- saved commands. Only the owner writes them, because a wrong one can do real damage.
  saveButton(b, id) {
    const code = String(b.code ?? '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean).join('\n');
    if (!Object.hasOwn(MODELS, b.model ?? '')) throw new UserError('Choose the printer model it is for.');
    if (!code || code.length > 2000 || /[^\x20-\x7e\n]/.test(code)) throw new UserError('Write the G-code, one command per line. Plain letters only, at most 2000.');
    if (id) this.row('buttons', id, 'command');
    const v = [named(b.name, 'command'), b.model, code];
    if (id) this.db.run('UPDATE buttons SET name = ?, model = ?, code = ? WHERE id = ?', ...v, id);
    else this.db.run('INSERT INTO buttons (name, model, code) VALUES (?, ?, ?)', ...v);
    this.changed();
  },
  deleteButton(id) { this.db.run('DELETE FROM buttons WHERE id = ?', id); this.changed(); },
  buttonList() { return this.db.all('SELECT * FROM buttons ORDER BY name'); },

  // ---- a photo of the printer
  photoPath(id) { return path.join(this.dir, 'photos', String(id)); },
  savePhoto(id, buf) {
    this.printer(id);
    if (!buf.length || buf.length > MOST || !KINDS.some(([m]) => buf.subarray(0, m.length).equals(m))) throw new UserError('Choose a JPEG or PNG picture of at most 5 MB.');
    fs.mkdirSync(path.join(this.dir, 'photos'), { recursive: true });
    fs.writeFileSync(this.photoPath(id), buf);
    this.db.run('UPDATE printers SET photo = ? WHERE id = ?', Date.now(), id);
    this.changed();
  },
  dropPhoto(id) { fs.rmSync(this.photoPath(id), { force: true }); this.db.run('UPDATE printers SET photo = 0 WHERE id = ?', id); this.changed(); },
  readPhoto(id) {
    this.printer(id);
    let body; try { body = fs.readFileSync(this.photoPath(id)); } catch { throw new UserError('There is no photo.', { status: 404 }); }
    return { body, type: KINDS.find(([m]) => body.subarray(0, m.length).equals(m))?.[1] || 'application/octet-stream' };
  },
};
