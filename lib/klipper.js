// What only Klipper printers can do, such as the Snapmaker U1: macros, a console, the bed mesh, fine height while printing,
// and an emergency stop. Also the files that are already on any printer. Mixed into the Manager.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACTIVE } from './models.js';
import { UserError } from './errors.js';

const late = t => new UserError(t, { status: 409 });
const MAX = 2e9;
export const KEPT = /\.(gcode|gco|g|3mf)$/i;
/** A path inside the printer's own storage, never outside it. */
const safe = v => { const p = String(v || ''); if (!p || p.length > 300 || /[\\\0-\x1f]/.test(p) || p.split('/').some(x => !x || x === '.' || x === '..') || !KEPT.test(p)) throw new UserError('That is not a file to print.'); return p; };

export const klipper = {
  klipperOf(id) {
    const d = this.driver(id);
    if (!d.macros) throw late('This printer does not have that.');
    if (!d.status.online) throw late(`${this.printer(id).name} is offline.`);
    return d;
  },
  async macroList(id) { return this.klipperOf(id).macros(); },
  async consoleLines(id) { return this.klipperOf(id).console(); },
  async bedMesh(id) { return this.klipperOf(id).mesh(); },
  async machineFacts(id) { return this.klipperOf(id).facts(); },

  /** { name, values: { KEY: 'value' }, bed: 'clear' }. Only macros the printer really has, and plain values. */
  async runMacro(id, b) {
    const d = this.klipperOf(id), m = (await d.macros()).find(x => x.name === b?.name);
    if (!m) throw new UserError('The printer has no macro with that name.');
    const given = Object.entries(b.values || {}).filter(([, v]) => v !== '');
    if (given.some(([k, v]) => !m.params.some(p => p.name === k) || !/^[\w.+-]{1,40}$/.test(String(v)))) throw new UserError('Values can only have letters, numbers, dots and dashes.');
    await this.moving(id, d, 'raw', { bed: b.bed, text: [m.name, ...given.map(([k, v]) => `${k}=${v}`)].join(' ') });
  },
  async runLine(id, b) {
    const text = String(b?.text ?? '').trim(), d = this.klipperOf(id);
    if (!text || text.length > 500 || /[^\x20-\x7e]/.test(text)) throw new UserError('Type one line of G-code. Plain letters only.');
    await this.moving(id, d, 'raw', { bed: b.bed, text });
  },

  // ---- files already on a printer
  async keptList(id) {
    const { d, done } = await this.tapeLine(id, 'kept');
    try { return (await d.kept()).filter(f => KEPT.test(f.name)).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)).slice(0, 500); }
    catch (e) { throw new UserError(`The printer did not give its list of files: ${e.message}`, { status: 502 }); } finally { done(); }
  },
  /** Copies one here, where it is read like any other file, so a print of it gets the same checks. Returns the file's id. */
  async fetchKept(id, name) {
    const at = safe(name), { d, done } = await this.tapeLine(id, 'kept'), tmp = path.join(this.dir, 'files', `upload-${randomUUID()}`);
    try {
      try { await d.fetchKept(at, tmp, MAX); } catch (e) { throw e instanceof UserError ? e : new UserError(`The printer did not send it: ${e.message}`, { status: 502 }); }
      const size = fs.statSync(tmp).size, base = at.split('/').pop(), same = this.fileList().find(f => f.name === base && f.size === size);
      if (same) return same.id; // it came from here, or was fetched before
      return await this.addFile(tmp, base);
    } finally { done(); fs.rmSync(tmp, { force: true }); }
  },
  async dropKept(id, name) {
    const at = safe(name), st = this.driver(id).status;
    if (ACTIVE.has(st.state)) throw late('Wait until the print has finished.');
    const { d, done } = await this.tapeLine(id, 'kept');
    try { await d.dropKept(at); } catch (e) { throw new UserError(`The printer did not delete it: ${e.message}`, { status: 502 }); } finally { done(); }
  },
};
