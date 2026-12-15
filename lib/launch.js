// Opens a model in a slicer on this PC. Used by Print Bench on the same PC, and by the helper on your desktop.
// A fixed list of programs, found where Windows says they are installed. Nothing from a web page chooses what runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { UserError } from './errors.js';

const FILES = process.env.ProgramFiles || 'C:\\Program Files';
const KNOWN = [
  { id: 'bambu', name: 'Bambu Studio', links: ['bambustudio'], exe: 'bambu-studio.exe', dirs: ['Bambu Studio'] },
  { id: 'orca', name: 'OrcaSlicer', links: ['orcaslicer'], exe: 'orca-slicer.exe', dirs: ['OrcaSlicer'] },
  { id: 'snapmaker', name: 'Snapmaker Orca', links: ['snapmaker-orca', 'Snapmaker_Orca'], exe: 'snapmaker-orca.exe', dirs: ['Snapmaker_Orca'] },
  { id: 'prusa', name: 'PrusaSlicer', links: ['prusaslicer'], exe: 'prusa-slicer.exe', dirs: ['Prusa3D\\PrusaSlicer'] },
  { id: 'cura', name: 'Cura', links: ['cura'], exe: 'UltiMaker-Cura.exe', dirs: [], opens: /\.(stl|3mf|obj)$/i },
];

export const NAMES = Object.fromEntries(KNOWN.map(k => [k.id, k.name]));
const registered = link => new Promise(done => execFile('reg', ['query', `HKCR\\${link}\\shell\\open\\command`, '/ve'], { windowsHide: true, timeout: 4000 },
  (e, out) => done(e ? null : /"([^"]+\.exe)"/i.exec(out)?.[1] || null)));

export class Launcher {
  constructor({ look = registered, run = spawn, platform = process.platform, temp = os.tmpdir() } = {}) { Object.assign(this, { look, run, platform, temp }); }

  /** The slicers installed here: [{ id, name, file }]. */
  async list() {
    if (this.platform !== 'win32') return [];
    if (this.found && Date.now() - this.at < 30000) return this.found;
    const found = await Promise.all(KNOWN.map(async k => {
      const places = [...await Promise.all(k.links.map(this.look)), ...k.dirs.map(d => path.join(FILES, d, k.exe))];
      const file = places.find(f => f && path.basename(f).toLowerCase() === k.exe.toLowerCase() && fs.existsSync(f));
      return file && { ...k, file };
    }));
    this.at = Date.now();
    return this.found = found.filter(Boolean);
  }

  /** Slicers go by the file's name, so the model is copied under its own name to a temporary folder first. */
  async open(which, source, name) {
    const s = (await this.list()).find(x => x.id === which);
    if (!s) throw new UserError('That slicer was not found on this PC.');
    if (s.opens && !s.opens.test(name)) throw new UserError(`${s.name} can't open this kind of file.`);
    if (!fs.existsSync(source)) throw new UserError('That file is gone.');
    const end = path.extname(name), stem = name.slice(0, name.length - end.length).replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '') || 'model';
    const root = path.join(this.temp, 'print-bench-open');
    fs.mkdirSync(root, { recursive: true });
    for (const d of fs.readdirSync(root)) { // copies from more than two days ago; one still open in a slicer stays
      const old = path.join(root, d);
      try { if (Date.now() - fs.statSync(old).mtimeMs > 2 * 86400000) fs.rmSync(old, { recursive: true }); } catch { /* in use */ }
    }
    const copy = path.join(fs.mkdtempSync(path.join(root, 'm-')), stem + end);
    fs.copyFileSync(source, copy);
    await new Promise((ok, no) => {
      const child = this.run(s.file, [copy], { detached: true, stdio: 'ignore', cwd: path.dirname(s.file) });
      child.once('spawn', () => { child.unref(); ok(); });
      child.once('error', e => no(new UserError(`${s.name} could not be started: ${e.message}`)));
    });
    return s.name;
  }
}
