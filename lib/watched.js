// Folders on your PC that Print Bench Desktop keeps an eye on: your Windows Desktop, or any folder you pick on that PC.
// New and re-saved models and sliced files in them are copied to Print Bench. Nothing in these folders is moved or changed.
// The server can't name a folder itself: it can only ask for the Desktop, or for a window on the PC where you choose one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { WANTED, shellFolder } from './downloads.js';
import { UserError } from './errors.js';

const SETTLE_MS = 3000, MOST = 10, SUBS = 200;
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const within = (dir, top) => { const r = path.relative(top, dir); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** Where Windows keeps the Desktop: OneDrive often moves it. */
export const desktopFolder = () => shellFolder('Desktop', 'Desktop');

/** The Windows window for choosing a folder, on this PC. Empty when it is closed without choosing. */
export function pickFolder() {
  if (process.platform !== 'win32') return Promise.reject(new UserError('Choosing a folder works on Windows only.'));
  const ps = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose a folder Print Bench should add models from'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog($o) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }";
  return new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 170000, encoding: 'utf8' }, (e, out) => (e ? no(new UserError(e.killed ? 'No folder was chosen in time.' : 'The window for choosing a folder could not open on that PC.')) : ok(out.trim()))));
}

/** Every file worth adding, in the folder and one level of folders inside it. A null when the folder can't be read. */
function look(top, skip) {
  const out = [], read = (dir, sub) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (/^[.~$]/.test(e.name)) continue;
      const at = path.join(dir, e.name);
      if (e.isFile() && WANTED.test(e.name)) {
        let st; try { st = fs.statSync(at); } catch { continue; }
        const rel = sub ? `${sub}/${e.name}` : e.name;
        out.push({ file: at, name: e.name, sub, size: st.size, id: `${rel}|${st.size}|${Math.round(st.mtimeMs)}` });
      } else if (e.isDirectory() && !sub && !skip(at)) subs.push([at, e.name]);
    }
  }, subs = [];
  try { read(top, ''); } catch { return null; }
  for (const [at, name] of subs.slice(0, SUBS)) try { read(at, name); } catch { /* not ours to read */ }
  return out;
}

export const watched = {
  folderList() { return this.config.folders ??= []; },
  foldersView() { return this.folderList().map(f => ({ path: f.path, desktop: !!f.desktop, here: fs.existsSync(f.path) })); },
  /** Folders with their own way in, so a file isn't sent twice. */
  ownFolder(at) { return [this.sendDir, this.downloadsDir, ...this.folderList().map(f => f.path)].some(x => x && same(path.resolve(x), path.resolve(at))); },
  addFolder(dir, { desktop = false } = {}) {
    const at = path.resolve(dir), list = this.folderList();
    if (list.some(f => same(f.path, at))) throw new UserError('That folder is already on the list.');
    if (list.length >= MOST) throw new UserError(`That is the most it can watch: ${MOST} folders.`);
    if (within(at, this.sendDir)) throw new UserError('What you save in the Print Bench folder is sent already.');
    if (this.downloadsDir && same(path.resolve(this.downloadsDir), at)) throw new UserError('Use the switch for your downloads.');
    if (path.dirname(at) === at || within(os.homedir(), at)) throw new UserError('Choose a smaller folder, not a whole drive or your whole user folder.');
    const now = look(at, x => this.ownFolder(x));
    if (!now) throw new UserError("Print Bench Desktop can't read that folder.");
    list.push({ path: at, ...(desktop && { desktop: true }), done: now.map(x => x.id) }); // what is there already stays out, unless you ask for it
    this.save();
  },
  /** op: desktop (on or off), pick, remove, all. A path only ever points at a folder that is on the list. */
  async changeFolders({ op, on, path: at }) {
    const list = this.folderList(), one = list.find(f => f.path === at);
    if (op === 'desktop') {
      if (on && !list.some(f => f.desktop)) { if (!this.desktopDir) throw new UserError("Your Desktop folder wasn't found."); this.addFolder(this.desktopDir, { desktop: true }); }
      if (!on) this.config.folders = list.filter(f => !f.desktop);
    } else if (op === 'pick') { const dir = await this.pick(); if (dir) this.addFolder(dir); }
    else if (!one) throw new UserError('That folder is no longer on the list.');
    else if (op === 'remove') this.config.folders = list.filter(f => f !== one);
    else if (op === 'all') one.done = [];
    else throw new UserError('Update Print Bench Desktop to do this.');
    this.save();
  },

  async sweepFolders(now = Date.now()) {
    if (this.foldersBusy || this.closed || !this.folderList().length) return;
    this.foldersBusy = true;
    try {
      this.folderSeen ??= new Map();
      for (const f of [...this.folderList()]) {
        const all = look(f.path, x => this.ownFolder(x));
        if (!all) continue; // on a drive that is away
        const done = new Set(f.done), here = new Set(all.map(x => x.id));
        for (const x of all) {
          const key = `${f.path}|${x.id}`, since = this.folderSeen.get(key);
          if (done.has(x.id)) continue;
          if (!since) { this.folderSeen.set(key, now); continue; } // new, or still being written
          if (now - since < SETTLE_MS || !x.size) continue;
          const folder = x.sub || (f.desktop ? '' : path.basename(f.path).slice(0, 40));
          try { await this.takeDownload(x.file, x.name, () => path.join(this.dir, 'files', `upload-${randomUUID()}`), folder, 'watched'); } catch (e) { if (e.again) return; /* not a model after all, or damaged */ }
          if (!this.folderList().includes(f)) break; // taken off the list meanwhile
          this.folderSeen.delete(key); f.done.push(x.id); this.save();
        }
        const keep = f.done.filter(id => here.has(id));
        if (keep.length !== f.done.length) { f.done = keep; this.save(); }
      }
      // forget files that went away before they were sent
      if (this.folderSeen.size > 2000) this.folderSeen.clear();
    } finally { this.foldersBusy = false; }
  },
};
