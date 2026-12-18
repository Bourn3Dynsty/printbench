// Picks up models you download from any website, if you turn it on. It copies what is new in the Downloads folder,
// and with "move" on it then moves the file out of Downloads into Print Bench\From Downloads. It never deletes anything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { SHAPES } from './shapes.js';
import { UserError } from './errors.js';

const SETTLE_MS = 3000, MOST = 40, BIGGEST = 500 * 1024 * 1024, ALL = 1024 * 1024 * 1024;
export const WANTED = /\.(stl|step|stp|obj|3mf|gcode|zip)$/i;
const SITES = [['MakerWorld', /makerworld|bblmw/i], ['Printables', /printables/i], ['Thangs', /thangs/i], ['Thingiverse', /thingiverse/i], ['Snapmaker', /snapmaker/i], ['Cults', /cults3d/i], ['MyMiniFactory', /myminifactory/i]];

/** Where Windows keeps one of your folders: people move them to another drive, or OneDrive does. */
export function shellFolder(key, name) {
  const usual = path.join(os.homedir(), name);
  if (process.platform !== 'win32') return Promise.resolve(usual);
  return new Promise(done => execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', key], { windowsHide: true, timeout: 4000 }, (e, out) => {
    const at = e ? '' : /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(out)?.[1] || '';
    const full = at.replace(/%([^%]+)%/g, (_, k) => process.env[k] || '');
    done(full && fs.existsSync(full) ? full : usual);
  }));
}
export const downloadsFolder = () => shellFolder('{374DE290-123F-4565-9164-39C4925E467B}', 'Downloads');

/** Windows notes which site a file came from. Only the name of a known model site is kept. */
export function siteOf(file) {
  if (process.platform !== 'win32') return '';
  try {
    const urls = [...fs.readFileSync(`${file}:Zone.Identifier`, 'utf8').matchAll(/^(?:HostUrl|ReferrerUrl)=https?:\/\/([^/\s]+)/gm)].map(m => m[1]);
    return SITES.find(([, r]) => urls.some(u => r.test(u)))?.[0] || '';
  } catch { return ''; }
}

/** Takes the models out of a zip, into files of their own. Names inside are never used as paths. */
export async function unpackModels(file, makeTmp) {
  const zip = await new Promise((ok, no) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (e, z) => (e ? no(e) : ok(z)))), out = [];
  try {
    let total = 0;
    await new Promise((ok, no) => {
      zip.on('error', no); zip.on('end', ok);
      zip.on('entry', e => (async () => {
        const name = e.fileName.split(/[\\/]/).pop();
        if (out.length < MOST && SHAPES.test(name) && !/^[._]/.test(name) && !/__MACOSX/.test(e.fileName) && e.uncompressedSize <= BIGGEST && (total += e.uncompressedSize) <= ALL) {
          const tmp = makeTmp(); out.push({ name, tmp });
          await pipeline(await new Promise((y, n) => zip.openReadStream(e, (er, s) => (er ? n(er) : y(s)))), fs.createWriteStream(tmp));
        }
        zip.readEntry();
      })().catch(no));
      zip.readEntry();
    });
    return out;
  } catch (e) { for (const { tmp } of out) fs.rmSync(tmp, { force: true }); throw e; } finally { zip.close(); }
}

/** Whether two files of the same size hold the same bytes. */
function alike(a, b) {
  let x, y;
  try {
    x = fs.openSync(a, 'r'); y = fs.openSync(b, 'r');
    const p = Buffer.alloc(1 << 20), q = Buffer.alloc(1 << 20);
    for (;;) { const n = fs.readSync(x, p), k = fs.readSync(y, q); if (n !== k || p.compare(q, 0, k, 0, n)) return false; if (!n) return true; }
  } catch { return false; } finally { if (x !== undefined) fs.closeSync(x); if (y !== undefined) fs.closeSync(y); }
}

const setting = `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
export const downloads = {
  downloadsView() { return this.downloadsDir ? { since: this.dl().since, move: !!this.dl().move } : null; },
  /** since: when it was turned on, 0 for off (1 takes what was there already). done: files already looked at, so a restart doesn't add them twice. move: take them out of Downloads. */
  dl() { return this.dlState ??= { since: 0, done: [], move: false, ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = 'downloads'`)?.value || '{}') }; },
  saveDl() { this.db.run(setting, 'downloads', JSON.stringify(this.dl())); },
  watchDownloads(on, now = Date.now(), { move, all } = {}) {
    if (!this.downloadsDir) throw new UserError('This only works on the PC that runs Print Bench.');
    if (on) { try { fs.readdirSync(this.downloadsDir); } catch { throw new UserError("Print Bench can't read your Downloads folder."); } }
    const s = this.dl(), keep = typeof move === 'boolean' ? move : !!s.move;
    if (on && s.since) { s.move = keep; if (all) s.since = 1; this.saveDl(); this.changed(); return; }
    this.dlState = { since: on ? (all ? 1 : now) : 0, done: [], move: keep }; this.dlSeen = new Map();
    this.saveDl(); this.changed();
  },

  async sweepDownloads(now = Date.now()) {
    if (!this.downloadsDir || !this.dl().since || this.dlBusy || this.closed) return;
    this.dlBusy = true;
    const state = this.dl(), tmp = () => path.join(this.dir, 'files', `upload-${randomUUID()}`);
    try {
      this.dlSeen ??= new Map();
      let list; try { list = fs.readdirSync(this.downloadsDir, { withFileTypes: true }); } catch { return; } // on a drive that is away
      const here = new Set();
      for (const e of list) {
        if (!e.isFile() || !WANTED.test(e.name) || /^[.~]/.test(e.name)) continue;
        const file = path.join(this.downloadsDir, e.name);
        let st; try { st = fs.statSync(file); } catch { continue; }
        if (st.birthtimeMs < state.since) continue; // was there before
        const id = `${e.name}|${Math.round(st.birthtimeMs)}`, mark = `${st.size}/${st.mtimeMs}`, old = this.dlSeen.get(id);
        here.add(id);
        if (state.done.includes(id)) continue;
        if (old?.mark !== mark) { this.dlSeen.set(id, { mark, at: now }); continue; }
        if (now - old.at < SETTLE_MS || !st.size) continue;
        let took = false;
        try { await this.takeDownload(file, e.name, tmp); took = true; } catch (x) { if (x.again) return; /* otherwise not a model after all, or damaged */ }
        if (this.dl() !== state) return; // turned off meanwhile
        if (took && state.move) { try { await this.moveDownload(file, e.name); } catch { /* still open in another program: it stays, and is not added twice */ } }
        state.done.push(id); this.dlSeen.delete(id); this.saveDl();
      }
      const keep = state.done.filter(id => here.has(id));
      if (keep.length !== state.done.length) { state.done = keep; this.saveDl(); }
      for (const id of this.dlSeen.keys()) if (!here.has(id)) this.dlSeen.delete(id);
    } finally { this.dlBusy = false; }
  },

  async takeDownload(file, name, tmp, into = '', from) {
    const zip = /\.zip$/i.test(name), site = siteOf(file), folder = zip ? name.slice(0, -4).replace(/ \(\d+\)$/, '').trim().slice(0, 40) : into;
    const copy = async () => { const t = tmp(); await fs.promises.copyFile(file, t); return [{ name, tmp: t }]; };
    const list = zip ? await unpackModels(file, tmp) : await copy();
    try {
      for (const x of list) {
        try { await this.bringIn(x.tmp, x.name, folder, site, from); } catch (e) { if (e.again) throw e; /* this one isn't a model; the others may be */ }
      }
    } finally { for (const x of list) fs.rmSync(x.tmp, { force: true }); }
  },

  /** Where moved downloads go: Print Bench\From Downloads in your user folder (inside the folder Print Bench Desktop sends from). */
  keptDir() { return path.join(this.sendDir || path.join(os.homedir(), 'Print Bench'), 'From Downloads'); },
  async moveDownload(file, name) {
    const dir = this.keptDir(); await fs.promises.mkdir(dir, { recursive: true });
    let to = path.join(dir, name);
    for (let n = 2; fs.existsSync(to); n++) to = path.join(dir, name.replace(/(\.gcode)?\.[^.]+$/i, end => ` (${n})${end}`));
    try { await fs.promises.rename(file, to); } catch (e) {
      if (e.code !== 'EXDEV') throw e; // another drive: copy, then take the original away
      await fs.promises.copyFile(file, to); await fs.promises.unlink(file);
    }
  },
  /** Adds one, unless it is here already. From a watched folder it has to be the very same file: a model saved again often keeps its size. */
  async bringIn(tmp, rawName, folder, site, from) {
    // "dragon (1).stl" is usually the same download again.
    const less = n => n.replace(/ ?\(\d+\)(?=\.[^.]+$)/, ''), plain = less(String(rawName).split(/[\\/]/).pop()), { size } = fs.statSync(tmp);
    const twin = (s, at) => s.size === size && less(s.name) === plain && s.folder === folder && (from !== 'watched' || alike(tmp, at));
    if (this.shapeList().some(s => twin(s, this.shapePath(s.id))) || this.fileList().some(s => twin(s, this.filePath(s.id)))) return;
    const made = await this.addAny(tmp, rawName, folder);
    if (made.shape && SITES.some(([n]) => n === site)) this.editShape(made.id, { folder, note: `From ${site}` });
  },
};
