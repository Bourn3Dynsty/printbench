// What Print Bench runs on, for the Settings page and for asking for help: no keys, passwords or addresses in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { hashFile } from './files.js';

const PKG = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const started = Date.now();
const sizeOf = f => { try { return fs.statSync(f).size; } catch { return 0; } };
function folderSize(dir) {
  let n = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) n += sizeOf(path.join(e.parentPath ?? e.path, e.name)); } catch { /* none */ }
  return n;
}

export const system = {
  systemInfo() {
    const count = t => { try { return this.db.get(`SELECT COUNT(*) AS n FROM ${t}`).n; } catch { return 0; } };
    let free = null;
    try { const s = fs.statfsSync(this.dir); free = s.bavail * s.bsize; } catch { /* older systems */ }
    const db = ['', '-wal'].reduce((a, end) => a + sizeOf(path.join(this.dir, `printbench.db${end}`)), 0);
    return {
      version: PKG.version, node: process.versions.node, system: `${os.type()} ${os.release()} (${os.arch()})`, docker: fs.existsSync('/.dockerenv'),
      started, memory: process.memoryUsage().rss, cpus: os.cpus().length, load: os.loadavg()[0],
      disk: { database: db, files: folderSize(path.join(this.dir, 'files')), models: folderSize(path.join(this.dir, 'models')), films: folderSize(path.join(this.dir, 'films')), backups: folderSize(path.join(this.dir, 'backups')), free },
      counts: { printers: count('printers'), files: count('files'), prints: count('jobs'), spools: count('spools'), projects: count('projects') },
      printers: this.db.all('SELECT id, model FROM printers').map(p => { const s = this.drivers.get(p.id)?.status; return { model: p.model, online: !!s?.online, state: s?.state || '', firmware: s?.firmware || '' }; }),
    };
  },
  /** Files added before files had fingerprints get theirs, a few at a time. */
  async fingerprintOld() {
    for (const f of this.db.all("SELECT id FROM files WHERE hash = '' LIMIT 500")) {
      if (this.closed) return;
      try { this.db.run('UPDATE files SET hash = ? WHERE id = ?', await hashFile(this.filePath(f.id)), f.id); } catch { /* the file is gone */ }
    }
    for (const s of this.db.all("SELECT id FROM shapes WHERE hash = '' LIMIT 2000")) {
      if (this.closed) return;
      try { this.db.run('UPDATE shapes SET hash = ? WHERE id = ?', await hashFile(this.shapePath(s.id)), s.id); } catch { /* the model is gone */ }
    }
    if (this.closed) return;
    this.files = null; this.changed();
  },
};
