// Keeps a daily copy of the app's data for a week, and goes back to the newest good one if the data is damaged.
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.js';

const KEEP = 7, DAMAGED = new Set([11, 26]); // SQLite's codes for a broken file and for not being a database at all
const copies = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^printbench-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().reverse() : []);

function open(file) {
  const db = openDb(file);
  if (db.get('PRAGMA quick_check(1)').quick_check === 'ok') return db;
  db.close();
  throw Object.assign(new Error('damaged'), { errcode: 11 });
}

/** Returns { db, notice }. Any other problem, such as a full disk, is passed on untouched. */
export function openWithRescue(dataDir) {
  const file = path.join(dataDir, 'printbench.db'), dir = path.join(dataDir, 'backups');
  try { return { db: open(file), notice: '' }; } catch (e) { if (!DAMAGED.has(e.errcode & 0xff)) throw e; }
  const aside = path.join(dataDir, `damaged-${Date.now()}`);
  fs.mkdirSync(aside);
  for (const end of ['', '-wal', '-shm']) if (fs.existsSync(file + end)) fs.renameSync(file + end, path.join(aside, 'printbench.db' + end));
  for (const name of copies(dir)) {
    try {
      fs.copyFileSync(path.join(dir, name), file);
      return { db: open(file), notice: `Print Bench's data was damaged, so it went back to the copy from ${name.slice(11, 21)}. Anything after that is missing.` };
    } catch { for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true }); }
  }
  return { db: open(file), notice: "Print Bench's data was damaged and there was no copy to go back to. Please add your printers again." };
}

/** Makes today's copy if there isn't one yet. */
export function backUp(db, dataDir, now = new Date()) {
  const dir = path.join(dataDir, 'backups'), two = n => String(n).padStart(2, '0');
  const file = path.join(dir, `printbench-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.db`);
  if (fs.existsSync(file)) return;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + '.tmp';
  fs.rmSync(tmp, { force: true });
  db.run('VACUUM INTO ?', tmp);
  fs.renameSync(tmp, file); // a copy cut off halfway never counts
  for (const old of copies(dir).slice(KEEP)) fs.rmSync(path.join(dir, old), { force: true });
}
