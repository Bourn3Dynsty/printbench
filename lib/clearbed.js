// Automatic bed clearing, for printers with a plate changer or another way to push a print off. After a print it waits until
// the bed is cool, runs the command that clears it, and then looks: only when the camera shows the same empty bed as on the
// picture someone took does the next print start. Anything else stops it and asks a person. Mixed into the Manager.
import fs from 'node:fs';
import path from 'node:path';
import { READY } from './models.js';
import { pixels } from './eyes.js';
import { BEDS, through } from '../public/plane.js';
import { UserError } from './errors.js';

const WORDS = { on: false, code: '', cool: 35, most: 5, wait: 60, note: '' }, FRESH = 6 * 36e5;
/** How much of the bed looks different from the empty one, 0 to 1. The overall brightness may differ, so that is evened out first. */
export function differs(now, empty, h, [x0, y0, x1, y1]) {
  const a = [], b = [], at = (p, i) => [p.data[i], p.data[i + 1], p.data[i + 2]];
  for (let x = x0 + 6; x < x1 - 5; x += 3) for (let y = y0 + 6; y < y1 - 5; y += 3) {
    const [u, v] = through(h, x, y), px = Math.round(u * now.w), py = Math.round(v * now.h);
    if (px < 1 || py < 1 || px >= now.w - 1 || py >= now.h - 1) continue;
    const i = (py * now.w + px) * 3; a.push(at(now, i)); b.push(at(empty, i));
  }
  if (a.length < 200) return 1;
  const shift = [0, 1, 2].map(k => { const d = a.map((c, i) => c[k] - b[i][k]).sort((p, q) => p - q); return d[d.length >> 1]; });
  if (shift.some(s => Math.abs(s) > 60)) return 1; // another light altogether
  return a.filter((c, i) => Math.hypot(...c.map((v, k) => v - b[i][k] - shift[k])) > 45).length / a.length;
}

export const clearbed = {
  clearConf(id) { try { return { ...WORDS, ...JSON.parse(this.db.get('SELECT clear FROM printers WHERE id = ?', id)?.clear || '{}') }; } catch { return { ...WORDS }; } },
  clearOf(id) { const c = this.clearConf(id), r = this.clearRun?.get(id); return c.code ? { on: c.on, cool: c.cool, most: c.most, wait: c.wait, note: c.note, done: r?.n || 0, doing: r?.doing || '', photo: fs.existsSync(this.emptyPath(id)) } : null; },
  emptyPath(id) { return path.join(this.dir, 'thumbs', `empty-bed-${id}.jpg`); },
  keepClear(id, next) { this.db.run('UPDATE printers SET clear = ? WHERE id = ?', JSON.stringify({ ...this.clearConf(id), ...next }), id); this.changed(); },
  setClear(id, b) {
    const p = this.printer(id), c = this.clearConf(id);
    if (b.code !== undefined) {
      const code = String(b.code).replace(/\r/g, '').trim();
      if (code.length > 8000) throw new UserError('That is too long for a clearing command.');
      if (code !== c.code) { c.on = false; fs.rmSync(this.emptyPath(id), { force: true }); } // the bed may end up somewhere else now
      c.code = code;
    }
    for (const [k, low, high, what] of [['cool', 20, 60, 'The bed temperature'], ['most', 1, 30, 'The number of prints'], ['wait', 5, 900, 'The waiting time']]) {
      if (b[k] === undefined) continue;
      const v = Number(b[k]); if (!Number.isInteger(v) || v < low || v > high) throw new UserError(`${what} has to be between ${low} and ${high}.`);
      c[k] = v;
    }
    if (b.on === true) {
      if (b.sure !== true) throw new UserError('Confirm that this printer really clears its bed by itself.');
      if (!c.code) throw new UserError('Fill in the command that clears the bed first.');
      if (!BEDS[p.model]) throw new UserError('The bed of this printer moves back and forth, so the camera can\'t tell whether it is empty. Print Bench only clears beds it can check.');
      if (!this.matrixOf(p)) throw new UserError('Mark the corners of the bed first, under Settings, Camera checks.');
      if (!fs.existsSync(this.emptyPath(id))) throw new UserError('Run the command once and keep a picture of the empty bed first.');
      this.clearRun?.delete(id); c.on = true; c.note = '';
    } else if (b.on === false) c.on = false;
    this.db.run('UPDATE printers SET clear = ? WHERE id = ?', JSON.stringify(c), id);
    this.changed();
  },
  async runClear(id) {
    const d = this.driver(id), c = this.clearConf(id), bed = d.status.bed?.temp ?? 99;
    if (!c.code) throw new UserError('Fill in the command that clears the bed first.');
    if (!d.status.online || !READY.has(d.status.state) || d.status.working || this.busy.has(id)) throw new UserError('The printer is not free.', { status: 409 });
    if (bed > c.cool) throw new UserError(`The bed is still ${Math.round(bed)}°. It has to be ${c.cool}° or less.`, { status: 409 });
    await (d.script ? d.script(c.code, 900000) : d.gcode(c.code));
  },
  /** The picture every later look is compared with. Taken after the command ran, so that the bed is at the same height. */
  async keepEmpty(id) {
    const f = await this.driver(id).nextFrame(0, 'large');
    await pixels(f.buf); // so it is known to be readable
    fs.mkdirSync(path.dirname(this.emptyPath(id)), { recursive: true }); fs.writeFileSync(this.emptyPath(id), f.buf); this.changed();
  },
  async bedEmpty(id) {
    const p = this.printer(id), h = this.matrixOf(p), kept = this.emptyPath(id);
    if (!h || !fs.existsSync(kept)) return false;
    const f = await this.driver(id).nextFrame(Date.now(), 'large');
    return differs(await pixels(f.buf), await pixels(fs.readFileSync(kept)), h, BEDS[p.model]) < 0.015;
  },
  stopClear(id, why) {
    const p = this.printer(id); this.clearRun?.delete(id); this.keepClear(id, { on: false, note: why });
    this.emit('alert', 'problem', `${p.name} stopped clearing its bed`, `${why} Nothing more starts there by itself until you switch it on again.`, id);
  },

  async clearTick(now = Date.now()) {
    this.clearRun ??= new Map();
    for (const p of this.db.all("SELECT * FROM printers WHERE clear <> ''")) {
      const c = this.clearConf(p.id), st = this.drivers.get(p.id)?.status, r = this.clearRun.get(p.id) || { n: 0, doing: '', job: 0, busy: false };
      if (!c.on || !st?.online || r.busy) continue;
      this.clearRun.set(p.id, r);
      const say = t => { if (r.doing !== t) { r.doing = t; this.changed(); } };
      const last = this.db.get('SELECT id, status, ended FROM jobs WHERE printer_id = ? AND ended IS NOT NULL ORDER BY ended DESC, id DESC LIMIT 1', p.id);
      if (st.state === 'failed' || st.state === 'cancelled') { if (last && last.id !== r.job && now - last.ended < FRESH) this.stopClear(p.id, 'The last print did not finish, so something else may lie on the bed.'); continue; }
      // Only after a print this app saw finish, and only once for each.
      if (st.state !== 'finished' || st.working || !last || last.id === r.job || this.busy.has(p.id) || now - last.ended > FRESH) continue;
      if (last.status !== 'done') { this.stopClear(p.id, 'The last print did not finish well.'); continue; }
      if (st.errors?.length) { this.stopClear(p.id, 'The printer reports a problem.'); continue; }
      if (this.nextFor(p).why) { say(''); continue; } // nothing to print, so the part can stay where it is
      if (r.n >= c.most) { this.stopClear(p.id, `It cleared the bed ${r.n} ${r.n === 1 ? 'time' : 'times'}, as many as you allowed.`); continue; }
      if ((st.bed?.temp ?? 99) > c.cool) { say(`Waits until the bed is ${c.cool}°`); continue; }
      r.busy = true; r.job = last.id; say('Clearing the bed');
      this.clearAndGo(p, c, r).catch(e => { if (!(e instanceof UserError)) console.error(`Bed clearing: ${e.message}`); if (!this.closed) this.stopClear(p.id, e instanceof UserError ? e.message : 'Clearing the bed did not work.'); }).finally(() => { r.busy = false; r.doing = ''; if (!this.closed) this.changed(); });
    }
  },
  async clearAndGo(p, c, r) {
    const pause = ms => new Promise(ok => setTimeout(ok, this.clearWait ?? ms)), st = () => this.drivers.get(p.id)?.status || {};
    await this.runClear(p.id); await pause(c.wait * 1000);
    for (let i = 0; i < 60 && st().working; i++) await pause(5000);
    if (this.closed || !this.clearConf(p.id).on) return; // switched off meanwhile
    r.doing = 'Looking whether the bed is empty'; this.changed();
    if (!await this.bedEmpty(p.id)) { this.stopClear(p.id, 'The camera does not see an empty bed.'); return; }
    if (this.closed || !this.clearConf(p.id).on) return;
    if (!st().online || !READY.has(st().state) || st().errors?.length) { this.stopClear(p.id, 'The printer was not ready after clearing.'); return; }
    const { started, failed } = this.startNext([p.id], 'Print Bench');
    if (!started.length) { this.stopClear(p.id, failed[0]?.error || 'The next print could not start.'); return; }
    r.n++; this.note('Print Bench', `${p.name} cleared its bed and started the next print`);
  },
};
