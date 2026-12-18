// Everything in one file, to take Print Bench from a PC to a server or back: printers, files, history and timelapses.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import yauzl from 'yauzl';
import { openDb } from './db.js';
import { UserError } from './errors.js';

const FOLDERS = ['files', 'models', 'films', 'thumbs', 'photos'], DB = 'printbench.db';
const WANTED = /^(printbench\.db|(files|models|films|thumbs|photos)\/[\w-][\w.-]*(\/[\w-][\w.-]*)?)$/;

/** A stream with a zip of the data folder. The database is copied first, so it is whole while the app keeps running. */
export function packUp(db, dataDir) {
  const tmp = path.join(dataDir, `move-${randomUUID()}.db`), zip = new yazl.ZipFile();
  db.run('VACUUM INTO ?', tmp);
  const add = (dir, deep) => {
    if (!fs.existsSync(path.join(dataDir, dir))) return;
    for (const e of fs.readdirSync(path.join(dataDir, dir), { withFileTypes: true })) {
      const at = `${dir}/${e.name}`;
      if (e.isDirectory() && !deep) add(at, true);
      else if (e.isFile() && WANTED.test(at) && !e.name.startsWith('upload-')) zip.addFile(path.join(dataDir, at), at, { compress: false });
    }
  };
  zip.addFile(tmp, DB);
  for (const d of FOLDERS) add(d);
  zip.end();
  zip.on('error', e => zip.outputStream.destroy(e)); // a file that went away meanwhile
  const done = () => fs.rmSync(tmp, { force: true });
  zip.outputStream.on('close', done).on('end', done).on('error', done);
  return zip.outputStream;
}

/** Checks and unpacks such a file next to the current data. It takes its place at the next start. */
export async function unpackHere(file, dataDir, db) {
  const inc = path.join(dataDir, 'incoming'), wrong = () => new UserError('This file was not made by Print Bench, or it is damaged.');
  fs.rmSync(inc, { recursive: true, force: true }); fs.mkdirSync(inc);
  try {
    const zip = await new Promise((ok, no) => yauzl.open(file, { lazyEntries: true }, (e, z) => (e ? no(wrong()) : ok(z))));
    await new Promise((ok, no) => {
      const bad = e => { zip.close(); no(e.code === 'ENOSPC' ? new UserError('There is not enough room on the server.') : e instanceof UserError ? e : wrong()); };
      zip.on('error', bad); zip.on('end', ok);
      zip.on('entry', e => (async () => {
        if (!WANTED.test(e.fileName)) throw wrong();
        const to = path.join(inc, e.fileName); fs.mkdirSync(path.dirname(to), { recursive: true });
        await pipeline(await new Promise((y, n) => zip.openReadStream(e, (er, s) => (er ? n(er) : y(s)))), fs.createWriteStream(to));
        zip.readEntry();
      })().catch(bad));
      zip.readEntry();
    });
    if (!fs.existsSync(path.join(inc, DB))) throw wrong();
    let next; try { next = openDb(path.join(inc, DB)); } catch { throw wrong(); }
    try {
      if (next.get('PRAGMA quick_check(1)').quick_check !== 'ok') throw wrong();
      // This server's password and desktops stay. Devices sign in again, because their address changed.
      next.run('DELETE FROM sessions'); next.run('DELETE FROM pushes'); next.run("DELETE FROM settings WHERE key IN ('password', 'twostep', 'downloads')"); next.run("DELETE FROM keys WHERE kind = 'desktop'");
      next.run("INSERT INTO settings (key, value) VALUES ('password', ?)", db.get("SELECT value FROM settings WHERE key = 'password'").value);
      const second = db.get("SELECT value FROM settings WHERE key = 'twostep'"); if (second) next.run("INSERT INTO settings (key, value) VALUES ('twostep', ?)", second.value);
      for (const k of db.all("SELECT * FROM keys WHERE kind = 'desktop'")) next.run('INSERT INTO keys (name, kind, token, created, seen) VALUES (?, ?, ?, ?, ?)', k.name, k.kind, k.token, k.created, k.seen);
      const n = t => next.get(`SELECT COUNT(*) AS n FROM ${t}`).n, found = { printers: n('printers'), jobs: n('jobs'), files: n('files') + n('shapes') };
      next.run('PRAGMA wal_checkpoint(TRUNCATE)');
      return found;
    } finally { next.close(); }
  } catch (e) { fs.rmSync(inc, { recursive: true, force: true }); throw e; }
}
/** The daily copies, newest first: [{ day, size }]. */
export const daysKept = dataDir => { const dir = path.join(dataDir, 'backups'); return fs.existsSync(dir) ? fs.readdirSync(dir).map(f => /^printbench-(\d{4}-\d\d-\d\d)\.db$/.exec(f)).filter(Boolean).map(m => ({ day: m[1], size: fs.statSync(path.join(dir, m[0])).size })).sort((a, b) => b.day.localeCompare(a.day)) : []; };
/** Puts a daily copy in place at the next start. Files stay as they are, and so do this app's password, sign-ins and people's keys. */
export function backToDay(day, dataDir, db) {
  if (!daysKept(dataDir).some(x => x.day === day)) throw new UserError('That copy is no longer there.', { status: 404 });
  const inc = path.join(dataDir, 'incoming'), file = path.join(inc, DB);
  fs.rmSync(inc, { recursive: true, force: true }); fs.mkdirSync(inc);
  try {
    fs.copyFileSync(path.join(dataDir, 'backups', `printbench-${day}.db`), file);
    const next = openDb(file);
    try {
      if (next.get('PRAGMA quick_check(1)').quick_check !== 'ok') throw new UserError('That copy is damaged. Choose another day.');
      // Going back in time must not bring back an old password, a device that was signed out or a key that was taken away.
      next.run('PRAGMA foreign_keys = OFF'); // people leave and come back in a moment, what they asked for stays theirs
      for (const t of ['pushes', 'sessions', 'keys', 'users']) next.run(`DELETE FROM ${t}`);
      for (const t of ['users', 'sessions', 'pushes', 'keys']) for (const r of db.all(`SELECT * FROM ${t}`)) {
        if (t === 'keys' && r.printer_id && !next.get('SELECT 1 FROM printers WHERE id = ?', r.printer_id)) r.printer_id = null;
        const k = Object.keys(r); next.run(`INSERT INTO ${t} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`, ...Object.values(r));
      }
      next.run('UPDATE waiting SET user_id = NULL WHERE user_id NOT IN (SELECT id FROM users)');
      next.run("DELETE FROM settings WHERE key IN ('password', 'twostep')");
      for (const s of db.all("SELECT key, value FROM settings WHERE key IN ('password', 'twostep')")) next.run('INSERT INTO settings (key, value) VALUES (?, ?)', s.key, s.value);
      next.run('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { next.close(); }
    for (const d of FOLDERS) fs.writeFileSync(path.join(inc, `${d}.done`), ''); // the folders are left where they are
  } catch (e) { fs.rmSync(inc, { recursive: true, force: true }); throw e; }
  approve(dataDir);
}
/** From here on, the next start uses it. */
export const approve = dataDir => fs.writeFileSync(path.join(dataDir, 'incoming', 'ready'), `before-move-${Date.now()}`);

/** At the start, before anything is opened. What was there is set aside, not deleted. Safe to run again if it was cut off. */
export function settleIn(dataDir) {
  const inc = path.join(dataDir, 'incoming'), mark = path.join(inc, 'ready');
  if (!fs.existsSync(mark)) return false;
  const aside = path.join(dataDir, path.basename(fs.readFileSync(mark, 'utf8').trim())); fs.mkdirSync(aside, { recursive: true });
  const away = n => { const from = path.join(dataDir, n), to = path.join(aside, n); if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); };
  if (fs.existsSync(path.join(inc, DB))) {
    for (const end of ['-wal', '-shm']) away(DB + end);
    away(DB); fs.rmSync(path.join(dataDir, DB), { force: true }); fs.renameSync(path.join(inc, DB), path.join(dataDir, DB));
  }
  for (const d of FOLDERS) {
    if (fs.existsSync(path.join(inc, `${d}.done`))) continue;
    if (fs.existsSync(path.join(dataDir, d))) away(d); else fs.mkdirSync(path.join(aside, d), { recursive: true });
    if (fs.existsSync(path.join(inc, d))) fs.renameSync(path.join(inc, d), path.join(dataDir, d));
    fs.writeFileSync(path.join(inc, `${d}.done`), '');
  }
  fs.rmSync(inc, { recursive: true, force: true });
  return true;
}
