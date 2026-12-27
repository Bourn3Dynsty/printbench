// What the camera sees on the bed. After the first layer it checks that every object is there, and when a print fails it finds
// out which object it was, leaves only that one out and queues it again. Works from four bed corners someone marked once in
// the picture. The check is done here; Claude is only asked when it can't tell, and only when that is switched on.
import fs from 'node:fs';
import { ffmpeg } from './camera.js';
import { plateStream } from './layers.js';
import { shortName } from './models.js';
import { BEDS, toPicture, through, goodCorners } from '../public/plane.js';
import { firstLayer, watchCells, judge, objectUnder, middleOf, jpegSize } from './firstlayer.js';
import { jpegBlock } from './askai.js';
import { UserError } from './errors.js';

const KEY = 'eyes', W = 960, H = 540, LOOKS = 5, AI_A_DAY = 20, DO = ['off', 'tell', 'pause', 'skip'];
const SEEN = { type: 'object', additionalProperties: false, required: ['verdict', 'what'], properties: { verdict: { type: 'string', enum: ['good', 'problem', 'cant_tell'] }, what: { type: 'string', description: 'One plain sentence about what you see.' } } };
const keepSetting = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value';

/** A JPEG as plain pixels, always the same size. */
export const pixels = jpeg => new Promise((ok, no) => {
  const p = ffmpeg(['-f', 'image2pipe', '-c:v', 'mjpeg', '-i', 'pipe:0', '-vf', `scale=${W}:${H}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], ['pipe', 'pipe', 'ignore']), out = [];
  p.on('error', () => no(new UserError('The video tool is missing, so pictures can\'t be read.'))); p.stdin.on('error', () => {});
  p.stdout.on('data', d => out.push(d)); p.on('close', () => { const data = Buffer.concat(out); if (data.length < W * H * 3) no(new UserError('The camera picture could not be read.')); else ok({ w: W, h: H, data }); });
  p.stdin.end(jpeg);
});

export const eyes = {
  eyeConf() { const none = { first: 'off', rescue: false, ai: false, views: {} }; try { return { ...none, ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = '${KEY}'`)?.value || '{}') }; } catch { return none; } },
  eyeView() { const { first, rescue, ai, views } = this.eyeConf(); return { first, rescue, ai, views }; },
  eyeOf(id) { const e = this.eyeSeen?.get(id); return e ? { job: e.job, at: e.at, verdict: e.verdict, text: e.text } : null; },
  setEyes(b) {
    const c = this.eyeConf();
    if (b.first !== undefined) { if (!DO.includes(b.first)) throw new UserError('Choose what to do.'); c.first = b.first; }
    for (const k of ['rescue', 'ai']) if (typeof b[k] === 'boolean') c[k] = b[k];
    if (b.view) {
      const p = this.printer(Number(b.view.printerId));
      if (b.view.corners === null) delete c.views[p.id];
      else {
        if (!BEDS[p.model]) throw new UserError(`The bed of the ${shortName(p.model)} moves back and forth while it prints, so its camera can't compare the layer with the file.`);
        if (!goodCorners(b.view.corners) || !toPicture(BEDS[p.model], b.view.corners)) throw new UserError('Put the four points on the corners of the bed, going around it.');
        c.views[p.id] = b.view.corners.map(q => q.map(v => Math.round(v * 1e4) / 1e4));
      }
    }
    this.db.run(keepSetting, KEY, JSON.stringify(c));
    this.changed();
  },
  matrixOf(p) { const v = this.eyeConf().views[p.id]; return v && BEDS[p.model] ? toPicture(BEDS[p.model], v) : null; },
  /** Where each object of a plate lies, from its first layer. Read once for each file. */
  async layout(fileId, plate) {
    this.layouts ??= new Map(); const key = `${fileId}/${plate}`;
    if (!this.layouts.has(key)) {
      const f = this.file(fileId), go = (async () => firstLayer(f.meta.kind === '3mf' ? await plateStream(this.filePath(fileId), plate) : fs.createReadStream(this.filePath(fileId))))();
      this.layouts.set(key, go); go.catch(() => this.layouts.delete(key));
      if (this.layouts.size > 20) this.layouts.delete(this.layouts.keys().next().value);
    }
    return this.layouts.get(key);
  },
  /** The same, with the names the printer uses: Klipper writes them in capitals. */
  async laidOut(j) {
    const list = new Map(this.objects(j.printer_id).map(o => [String(o.id).toUpperCase(), o.id]));
    return (await this.layout(j.file_id, j.plate)).map(o => ({ ...o, id: list.get(String(o.id).toUpperCase()) ?? o.id }));
  },
  async lookAt(id, n = LOOKS, gap = this.eyeGap ?? 2500) {
    const out = []; let after = 0, last = null;
    for (let i = 0; i < n; i++) { if (i) await new Promise(r => setTimeout(r, gap)); const f = await this.driver(id).nextFrame(after, 'large'); after = f.n; last = f.buf; out.push(await pixels(f.buf)); }
    return { pictures: out, last };
  },

  /** Every few seconds: prints that just finished their first layer, and prints of which only some pieces are wanted. */
  async eyeTick() {
    this.eyeSeen ??= new Map(); this.onlyTold ??= new Map();
    const c = this.eyeConf();
    for (const j of this.db.all("SELECT * FROM jobs WHERE status = 'printing' AND file_id IS NOT NULL")) {
      const st = this.drivers.get(j.printer_id)?.status;
      if (!st?.online || st.state !== 'printing') continue;
      if (j.only) await this.leaveOut(j).catch(() => { /* tried again at the next look */ });
      if (c.first === 'off' || !c.views[j.printer_id] || !(st.layer >= 2 && st.layer <= 6) || this.eyeSeen.get(j.printer_id)?.job === j.id) continue;
      this.eyeSeen.set(j.printer_id, { job: j.id, at: Date.now(), verdict: 'looking', text: 'Looking at the first layer' }); this.changed();
      this.checkLayer(j).catch(e => { this.eyeSeen.set(j.printer_id, { job: j.id, at: Date.now(), verdict: 'unsure', text: `The first layer could not be checked: ${e.message}` }); if (!(e instanceof UserError)) console.error(`First layer: ${e.message}`); }).finally(() => { if (!this.closed) this.changed(); });
    }
  },
  async checkLayer(j) {
    const p = this.printer(j.printer_id), c = this.eyeConf(), h = this.matrixOf(p), objects = await this.laidOut(j);
    const list = this.objects(p.id), out = new Set(list.filter(o => o.skipped).map(o => o.id)), names = new Map(list.map(o => [o.id, o.name]));
    const want = objects.filter(o => !out.has(o.id)), set = (verdict, text) => { this.eyeSeen.set(p.id, { job: j.id, at: Date.now(), verdict, text }); };
    const { pictures, last } = await this.lookAt(p.id), r = h && want.length ? judge(pictures, h, watchCells(want, BEDS[p.model])) : { verdict: 'unsure', missing: [] };
    if (this.drivers.get(p.id)?.status.state !== 'printing') return set('unsure', 'The print stopped while the camera was looking.');
    if (r.verdict === 'ok') return set('ok', `The first layer looks complete${want.length > 1 ? `, all ${want.length} objects` : ''}.`);
    if (r.verdict === 'missing') {
      const lost = r.missing.map(id => names.get(id) || 'An object').join(', '), text = `${lost} ${r.missing.length === 1 ? 'is' : 'are'} missing on the bed after the first layer.`;
      set('missing', text);
      if (c.first === 'skip' && await this.rescue(p, j, r.missing, text)) return undefined;
      return this.holdPrint(p, c.first !== 'tell', `Check the first layer on ${p.name}`, text);
    }
    if (!c.ai || !this.scout.view().ready || this.aiLooks() >= AI_A_DAY) return set('unsure', 'The camera can\'t tell the first layer from the bed, for example because both have the same color.');
    const where = h ? want.slice(0, 20).map((o, i) => { const [x, y] = through(h, ...middleOf(o.cells)); return `${i + 1}: ${names.get(o.id) || 'object'} at ${Math.round(x * 100)}% from the left and ${Math.round(y * 100)}% from the top`; }).join('; ') : '';
    this.db.run(keepSetting, 'eyesAi', JSON.stringify({ day: new Date().toDateString(), n: this.aiLooks() + 1 }));
    const { data } = await this.askAi({ system: 'You check the first layer of a 3D print from the printer\'s camera. Say "problem" only for something you can clearly see: an object that is missing, filament that curls up, hangs in strings or is dragged along. The print head may cover part of the bed. If the picture is too dark, blurred or covered, say "cant_tell".', schema: SEEN, effort: 'low',
      content: [jpegBlock(last), { type: 'text', text: `The first layer was just finished.${where ? ` There should be ${want.length} flat ${want.length === 1 ? 'shape' : 'shapes'} on the bed. In the picture: ${where}.` : ''}` }] });
    const what = String(data.what || '').slice(0, 300);
    if (data.verdict === 'good') return set('ok', `Claude looked at it: ${what}`);
    if (data.verdict !== 'problem') return set('unsure', `Claude can't tell: ${what}`);
    set('missing', `Claude looked at it: ${what}`);
    return this.holdPrint(p, c.first !== 'tell', `Check the first layer on ${p.name}`, what); // nothing is left out on an AI's word alone
  },
  aiLooks() { try { const v = JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'eyesAi'")?.value || '{}'); return v.day === new Date().toDateString() ? v.n : 0; } catch { return 0; } },
  async holdPrint(p, pause, title, text) {
    let held = false;
    if (pause) { try { await this.control(p.id, 'pause'); held = true; this.note('Camera', `Paused the print on ${p.name}`); } catch { /* the alert still goes */ } }
    this.emit('alert', 'problem', title, `${text} ${held ? 'The print is paused. ' : ''}Check the camera.`, p.id);
  },

  // ---- leaving one object out
  /** Leaves objects out of a running print and queues just those again. False when that is not possible. */
  async rescue(p, j, ids, why) {
    const left = this.objects(p.id).filter(o => !o.skipped), lost = left.filter(o => ids.includes(o.id));
    if (!lost.length || lost.length >= left.length || !this.worksOn(p.id, 'skip')) return false;
    try { await this.control(p.id, 'skip', lost.map(o => o.id)); } catch { return false; }
    const list = lost.map(o => o.name).join(', ');
    this.againOnly(j, lost.map(o => o.id));
    this.note('Camera', `Left ${list} out of the print on ${p.name}`);
    this.emit('alert', 'problem', `${p.name}: one part left out, the rest goes on`, `${why} ${list} was left out and waits in the queue to be printed again.`, p.id);
    return true;
  },
  /** One waiting print for the pieces lost from a print. More lost pieces of the same print join it. */
  againOnly(j, ids) {
    const all = this.objects(j.printer_id).length, was = this.db.get('SELECT * FROM waiting WHERE rescued = ?', j.id);
    const only = [...new Set([...(was?.only ? JSON.parse(was.only) : []), ...ids])], note = `Only ${only.length} of ${all} pieces. The rest of the plate is left out by itself.`;
    if (was) this.db.run('UPDATE waiting SET only = ?, note = ? WHERE id = ?', JSON.stringify(only), note, was.id);
    else {
      this.addWaiting({ fileId: j.file_id, plate: j.plate, copies: 1, note, due: j.due });
      this.db.run('UPDATE waiting SET only = ?, rescued = ?, order_line = ? WHERE id = (SELECT MAX(id) FROM waiting)', JSON.stringify(only), j.id, j.order_line);
    }
    this.changed();
  },
  /** A print of single pieces that failed goes back in line, like any lost piece. */
  piecesAgain(j) {
    this.addWaiting({ fileId: j.file_id, plate: j.plate, copies: 1, note: 'Printed again: the last try failed', due: j.due }, j.part_id);
    this.db.run('UPDATE waiting SET only = ?, order_line = ? WHERE id = (SELECT MAX(id) FROM waiting)', j.only, j.order_line);
  },
  /** A print of which only some pieces are wanted: the rest is left out as soon as the printer lists its objects. */
  async leaveOut(j) {
    const want = new Set(JSON.parse(j.only)), here = this.objects(j.printer_id), rest = here.filter(o => !want.has(o.id) && !o.skipped), t = this.onlyTold.get(j.id) || { n: 0, at: 0 };
    if (!here.some(o => want.has(o.id)) || !rest.length || Date.now() - t.at < (this.eyeAgain ?? 15000)) return;
    t.at = Date.now(); t.n++; this.onlyTold.set(j.id, t);
    if (t.n === 9) { const p = this.printer(j.printer_id); await this.holdPrint(p, true, `${p.name} would print everything again`, 'Only some pieces of this plate are wanted, but the printer did not leave the others out.'); }
    if (t.n < 9) await this.control(j.printer_id, 'skip', rest.map(o => o.id));
  },
  /** How much of a plate is printed when only some of its pieces are wanted. */
  shareOf(only, plate) { const all = plate?.objects?.length || plate?.pieces || 0; return only && all ? Math.min(1, JSON.parse(only).length / all) : 1; },

  /** For failure detection: what it marked, without marks on objects that were left out already, and which object is under each. */
  async markedObjects(id, buf, found) {
    const j = this.db.get("SELECT * FROM jobs WHERE printer_id = ? AND status = 'printing' AND file_id IS NOT NULL", id), h = this.matrixOf(this.printer(id)), size = jpegSize(buf);
    if (!j || !h || !size) return { found, j: null, hit: [] };
    const objects = await this.laidOut(j), out = new Set(this.objects(id).filter(o => o.skipped).map(o => o.id)), keep = [], hit = new Map();
    for (const f of found) {
      const [x, y, w, t] = Array.isArray(f?.[2]) ? f[2].map(Number) : [];
      if (![x, y, w, t].every(Number.isFinite)) { keep.push(f); continue; }
      const under = objectUnder(h, objects, { x: x / size.w, y: y / size.h, w: w / size.w, h: t / size.h });
      if (under !== null && out.has(under)) continue;
      keep.push(f); hit.set(under, (hit.get(under) || 0) + (Number(f[1]) || 0));
    }
    return { found: keep, j, hit: [...hit].sort((a, b) => b[1] - a[1]) };
  },
};
