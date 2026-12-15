// A timelapse and a last picture of every print, made from the camera by this app. Mixed into the Manager.
// Pictures are taken while printing and turned into one small video at the end.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './camera.js';

const EVERY_MS = 30000, MANY = 240, KEEP = 100;
const frameName = n => `f${String(n).padStart(5, '0')}.jpg`;
const framesIn = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^f\d{5}\.jpg$/.test(f)).sort() : []);

/** Frames become an MP4 that phones and browsers can play. */
export function encode(dir, out) {
  return new Promise((ok, no) => {
    const p = ffmpeg(['-y', '-framerate', '15', '-i', 'f%05d.jpg', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], 'ignore', dir);
    p.on('error', no);
    p.on('close', code => (code === 0 ? ok() : no(new Error('the video tool stopped early'))));
  });
}

export const films = {
  filmDir(id) { return path.join(this.dir, 'films', String(id)); },
  filmFile(id, name) { this.job(id); const f = path.join(this.filmDir(id), name); return fs.existsSync(f) ? f : null; },
  forgetFilm(id) {
    this.reels?.delete(id);
    fs.rmSync(this.filmDir(id), { recursive: true, force: true });
    if (this.db.get('SELECT 1 FROM jobs WHERE id = ? AND film > 0', id)) this.db.run('UPDATE jobs SET film = 0 WHERE id = ?', id);
  },
  /** Drops films whose print is gone, unfinished leftovers, and the oldest beyond the limit. */
  sweepFilms() {
    const root = path.join(this.dir, 'films');
    fs.mkdirSync(root, { recursive: true });
    const keep = new Set(this.db.all(`SELECT id FROM jobs WHERE film > 0 ORDER BY id DESC LIMIT ${KEEP}`).map(j => j.id)), busy = new Set(this.db.all(`SELECT id FROM jobs WHERE ended IS NULL`).map(j => j.id));
    for (const f of fs.readdirSync(root)) if (!keep.has(Number(f)) && !busy.has(Number(f)) && !this.reels?.get(Number(f))?.ending) this.forgetFilm(Number(f));
  },

  /** Takes a picture of every running print whose turn it is. */
  async filmTick(now = Date.now()) {
    if (!this.prefs.film) return;
    this.reels ??= new Map();
    const running = this.db.all(`SELECT id, printer_id FROM jobs WHERE status = 'printing'`).filter(j => this.drivers.get(j.printer_id)?.status.state === 'printing');
    await Promise.all(running.map(async j => {
      let r = this.reels.get(j.id);
      if (!r) this.reels.set(j.id, r = { gap: EVERY_MS, next: 0, busy: false, ending: false });
      if (r.busy || r.ending || now < r.next) return;
      r.busy = true; r.next = now + r.gap;
      try { await this.shoot(j, r); } catch { /* no camera right now; the next turn may work */ } finally { r.busy = false; }
    }));
  },
  async shoot(j, r) {
    const { buf } = await this.drivers.get(j.printer_id).nextFrame(0, 'large'), dir = this.filmDir(j.id);
    if (r.ending) return;
    fs.mkdirSync(dir, { recursive: true });
    let have = framesIn(dir);
    fs.writeFileSync(path.join(dir, frameName(have.length)), buf);
    if (have.length + 1 < MANY) return;
    // Long prints: keep every second picture and take them half as often, so any length fits in one short film.
    have = framesIn(dir);
    have.forEach((f, i) => { if (i % 2) fs.rmSync(path.join(dir, f)); else if (i) fs.renameSync(path.join(dir, f), path.join(dir, frameName(i / 2))); });
    r.gap *= 2;
  },
  /** Called when a print ends: one last picture, then the film. */
  async endFilm(j) {
    const dir = this.filmDir(j.id), r = this.reels?.get(j.id);
    if (!r && !framesIn(dir).length) return;
    const reel = r || { gap: EVERY_MS }; (this.reels ??= new Map()).set(j.id, reel);
    for (let i = 0; i < 50 && reel.busy; i++) await new Promise(ok => setTimeout(ok, 200));
    let timer;
    try { await Promise.race([this.shoot(j, reel), new Promise((_, no) => { timer = setTimeout(() => no(new Error('late')), 15000); })]); } catch { /* the last one taken will do */ } finally { clearTimeout(timer); }
    reel.ending = true;
    const frames = framesIn(dir);
    if (!frames.length) { this.reels.delete(j.id); return; }
    fs.copyFileSync(path.join(dir, frames.at(-1)), path.join(dir, 'photo.jpg'));
    let film = 1;
    if (frames.length > 5) try { await encode(dir, 'film.mp4'); film = 2; } catch (e) { console.error(`A timelapse could not be made: ${e.message}`); fs.rmSync(path.join(dir, 'film.mp4'), { force: true }); }
    for (const f of frames) fs.rmSync(path.join(dir, f), { force: true });
    this.reels.delete(j.id);
    if (this.closed) return;
    this.db.run('UPDATE jobs SET film = ? WHERE id = ?', film, j.id); // 1 is a picture, 2 a picture and a film
    this.sweepFilms();
    this.changed();
  },
};
