// Slicing from a page or a phone: picks where it can be done (next to this app, or on a connected desktop), and turns
// the result into a file like any other. Mixed into the Manager. The slicing itself is in slice.js.
import { packParts } from './plate.js';
import { partsBeside } from './platework.js';
import fs from 'node:fs';
import path from 'node:path';
import { MODELS } from './models.js';
import { checkWant, look3mf } from './slice.js';
import { sidesOf } from './drivers/bambu-start.js';
import { UserError } from './errors.js';
import { cleanFixes } from './slicefix.js';
import { readZip } from './files.js';
import { madeWith, fitMade } from './modelset.js';

const TOO_LONG = 25 * 60000, KEEP_MS = 30 * 60000;
const choicesOf = c => { if (!Array.isArray(c?.qualities) || !Array.isArray(c.filaments) || !Array.isArray(c.nozzles)) throw new UserError('Update Print Bench Desktop on that PC first.'); return c; };
const CAN = /\.(stl|obj|3mf)$/i;

export const slicing = {
  slices: null, // id -> { id, shapeId, name, model, printerId, state: 'busy' | 'done' | 'failed', error, fileId, at, where, and what Claude did: fixing, fixed, why, advice, offer }
  sliceView() {
    if (!this.slices) return [];
    for (const [id, s] of this.slices) if (s.ended && Date.now() - s.ended > KEEP_MS) this.slices.delete(id);
    return [...this.slices.values()].map(({ ready, file, desk, ended, asked, detail, fit, guide, ...s }) => s); // how far it is, without where it is kept
  },
  /** Which printer models can be sliced for right now. */
  sliceModels() { return [...new Set([...(this.sliceHere || []), ...[...this.desks?.values() || []].flatMap(d => d.state.slices)])]; },
  /** Asked once at the start and now and then, because a slicer can be installed later. */
  async findSlicers() {
    if (!this.slicer) return;
    const now = await this.slicer.models().catch(() => []);
    if (JSON.stringify(now) !== JSON.stringify(this.sliceHere || [])) { this.sliceHere = now; if (!this.closed) this.changed(); }
  },
  placeFor(model) {
    if (this.sliceHere?.includes(model)) return { here: true, name: '' };
    for (const d of this.desktopView(true)) if (d.online && d.slices.includes(model)) return { desk: d.id, name: d.name };
    const which = MODELS[model].driver === 'bambu' ? 'Bambu Studio' : 'Snapmaker Orca';
    throw new UserError(`Slicing for this printer needs ${which}, on the server or on a connected desktop that is switched on.`, { status: 409 });
  },

  /** What the slicer offers for a printer, with your own profiles that suit it. */
  async sliceOffer(model, nozzle) { return this.withOwn(await this.sliceChoices(model, nozzle)); },
  async sliceChoices(model, nozzle = '0.4') {
    if (!Object.hasOwn(MODELS, model ?? '')) throw new UserError('Choose a printer.');
    if (!['0.2', '0.4', '0.6', '0.8'].includes(nozzle)) throw new UserError('Choose the nozzle size.');
    const at = this.placeFor(model);
    if (at.here) return { ...await this.slicer.choices(model, nozzle), where: at.name };
    const d = this.desks.get(at.desk), key = `${model}/${nozzle}`;
    d.choices ??= new Map();
    if (!d.choices.has(key)) d.choices.set(key, choicesOf(await this.tellDesktop(at.desk, { do: 'choices', model, nozzle }, 30000)));
    return { ...d.choices.get(key), where: at.name };
  },
  /** Colors and plates inside a 3MF, so each can get a filament. */
  /** The parts of a model, for arranging them on the plate. */
  async shapeParts(id, plate = 1) {
    const s = this.shape(id);
    if (!CAN.test(s.name)) throw new UserError('Only STL, OBJ and 3MF models can be arranged here. Open this one in your slicer.');
    const parts = await partsBeside(this.shapePath(id), s.name, plate), holes = this.designMesh(id);
    return packParts(holes && parts.length === 1 ? [{ ...parts[0], ...holes }] : parts);
  },
  async sliceLook(id) {
    const s = this.shape(id);
    if (!CAN.test(s.name)) throw new UserError('Only STL, OBJ and 3MF models can be sliced here. Open this one in your slicer.');
    if (!/\.3mf$/i.test(s.name)) return { colors: [], plates: 1 };
    const { colors, plates, list, own } = await look3mf(this.shapePath(id)), made = madeWith(own);
    return { colors, plates, list, ...(made && { made: { name: made.name, printer: made.printer, nozzle: made.nozzle, set: made.set, facts: made.facts, more: made.more } }) };
  },
  /** Turns the quality "model" into the slicer's nearest one plus what the model's maker changed. Without settings in the file it is the usual quality. */
  async fillMade(b, s, model) {
    if (b.quality !== 'model') return b;
    const { qualities } = await this.sliceChoices(model, b.nozzle), made = /\.3mf$/i.test(s.name) ? madeWith((await look3mf(this.shapePath(s.id))).own) : null;
    const fit = made && fitMade(made, qualities, b.nozzle), usual = qualities.find(q => q.usual) || qualities.find(q => /^0\.20mm Standard/.test(q.label)) || qualities[0];
    return { ...b, quality: (fit?.quality || usual?.name) ?? '', own: fit && Object.keys(fit.own).length ? fit.own : undefined };
  },

  /** The picture the slicer drew of one plate, or null. */
  async platePicture(id, plate) {
    const name = `Metadata/plate_${plate}.png`, s = this.shape(id);
    return /\.3mf$/i.test(s.name) ? (await readZip(this.shapePath(id), n => n === name)).data.get(name) || null : null;
  },

  /** Several plates of one model, sliced one after another into a file each. */
  async startSlices(id, b) {
    const plates = [...new Set((Array.isArray(b.plates) ? b.plates : []).map(Number))], { list = [] } = await this.sliceLook(id);
    if (!plates.length || plates.length > 60 || plates.some(n => !list.some(p => p.n === n && p.parts))) throw new UserError('Choose plates that have something on them.');
    const { plates: _, layout: __, ...rest } = b, ids = [];
    for (const plate of plates) ids.push(await this.startSlice(id, { ...rest, plate }, null, { after: ids.length ? this.slices.get(ids.at(-1)).ready : null, more: ids.length > 0 }));
    return ids;
  },

  /** Starts slicing and returns at once. What became of it is in the snapshot. */
  async startSlice(id, b, recipe = null, { fix = false, after = null, more = false } = {}) {
    const s = this.shape(id), p = this.printer(b.printerId), first = await this.readySlice(s, p, b), { at } = first;
    if (!more && this.sliceView().filter(x => x.state === 'busy').length >= 5) throw new UserError('Five models are waiting to be sliced already.', { status: 429 });
    this.slices ??= new Map();
    const n = this.sliceCount = (this.sliceCount || 0) + 1, job = { id: n, shapeId: id, name: s.name, model: p.model, printerId: p.id, state: 'busy', error: '', fileId: null, at: Date.now(), where: at.name, desk: at.desk, ...(recipe && { recipe: recipe.name }) };
    if (!recipe && !b.test && b.tuned !== false) job.asked = b; // tests and tries with one change stay exactly as they were meant
    this.slices.set(n, job); this.changed();
    if (/\.3mf$/i.test(s.name) && (b.plate > 1 || more || after)) job.plate = first.want.plate;
    const run = () => this.sliceOrFix(s, p, b, first, job, recipe, fix);
    job.ready = (after ? after.then(() => { if (this.closed) throw new UserError('Print Bench was closed.'); return run(); }) : run()).then(() => { job.state = 'done'; }).catch(e => {
      job.state = 'failed'; job.error = e instanceof UserError ? e.message : 'Slicing failed.'; job.detail = e.detail;
      if (!(e instanceof UserError)) console.error('Slicing failed:', e);
    }).then(() => { delete job.fixing; job.ended = Date.now(); if (!this.closed) this.changed(); });
    return n;
  },
  /** Slices, and when the slicer refuses it, lets Claude change settings and tries again. */
  async sliceOrFix(s, p, asked, first, job, recipe, fix) {
    const tries = []; let b = asked, ready = first, refused = null, bare = false;
    for (;;) {
      try {
        ready ??= await this.readySlice(s, p, b); job.desk = ready.at.desk; job.where = ready.at.name; job.file = undefined;
        const fileId = await this.runSlice(ready.at, s, ready.want, job, recipe?.edit), { trial: _, ...made } = b;
        this.noteMade(fileId, s.id, made, ready.learned.used); recipe?.done?.(fileId); job.fileId = fileId;
        if (bare) job.left = true;
        if (tries.length) Object.assign(job, { fixed: [...new Set(tries.flatMap(t => t.did))], advice: '', offer: null });
        return;
      } catch (e) {
        if (tries.length) tries.at(-1).error = e.message;
        refused ??= e;
        // A slicer can refuse something another one wrote. What was chosen in the window still goes, without the model's finer settings.
        if (b.quality === 'model' && ready?.want.own && !this.closed && /could not slice|^The slicer says/.test(e.message)) { b = { ...b, quality: ready.want.quality }; ready = null; bare = true; continue; }
        const next = job.asked && !this.closed ? await this.planFix(job, s, p, b, e, tries, fix) : null;
        if (!next || this.closed) { if (tries.length) job.tried = [...new Set(tries.flatMap(t => t.did))]; throw refused; } // what was wrong at first says the most
        b = next; ready = null;
      }
    }
  },
  /** Checks every choice, and works out where it can be sliced. */
  async readySlice(s, p, b) {
    const fixes = cleanFixes(b.fixes); b = await this.fillMade(await this.fillOwn(b, p.model), s, p.model);
    const where = this.placeFor(p.model), tuned = !where.desk || this.desks.get(where.desk).state.tune;
    if (!tuned && b.test) throw new UserError(`Update Print Bench Desktop on ${where.name} first: the one there can't slice tests yet.`, { status: 409 });
    if (tuned) b = this.withTunes(b, p);
    const learned = this.withLessons(b, s, p, !where.desk || !!this.desks.get(where.desk).state.own); b = learned.b;
    if (Object.keys(fixes).length) b = { ...b, own: { ...b.own, ...fixes } }; // what Claude changed to make it slice
    const st = this.driver(p.id).status, data = this.driver(p.id).data;
    if (!CAN.test(s.name)) throw new UserError('Only STL, OBJ and 3MF models can be sliced here. Open this one in your slicer.');
    const want = checkWant({ ...b, model: p.model, filaments: (Array.isArray(b.filaments) ? b.filaments : []).map(f => {
      // On an H2C each spool only reaches one of the two nozzles, so the spool decides which one prints.
      const side = p.model === 'h2c' && Number.isInteger(f?.slot) && st.online ? sidesOf(data, f.slot)[0] : undefined;
      return { name: f?.name, color: f?.color, side, own: f?.own, flow: f?.flow };
    }) });
    const at = this.placeFor(p.model);
    if (at.desk && (want.own || want.filaments.some(f => f.own)) && !this.desks.get(at.desk).state.own) throw new UserError(`Update Print Bench Desktop on ${at.name} first: the one there can't use your own profiles yet.`, { status: 409 });
    return { at, want, learned };
  },
  async runSlice(at, s, want, job, edit = null) {
    const stem = s.name.replace(/\.[^.]+$/, '').slice(0, 90), named = async () => { const many = /\.3mf$/i.test(s.name) && (await look3mf(this.shapePath(s.id))).plates > 1; return `${stem}${many ? ` plate ${want.plate}` : ''} (${MODELS[want.model].name.replace(/^(Bambu Lab|Snapmaker) /, '')}, ${/^[\d.]+ ?mm/.exec(want.quality)?.[0] || want.nozzle})`; };
    if (at.here) { const { file, ext } = await this.slicer.slice(this.shapePath(s.id), s.name, want); await edit?.(file); return this.addFile(file, await named() + ext, s.folder); }
    const said = await this.tellDesktop(at.desk, { do: 'slice', name: s.name, path: this.shapeLink(s.id), want, job: job.id }, TOO_LONG);
    const tmp = job.file;
    if (!tmp || !fs.existsSync(tmp)) throw new UserError('The desktop sliced the model, but the result did not arrive. Try again.');
    await edit?.(tmp);
    return this.addFile(tmp, await named() + (said?.ext === '.gcode' ? '.gcode' : '.gcode.3mf'), s.folder);
  },
  /** A finished file coming back from a desktop. Only taken for something that desktop was asked to do. */
  takeSlice(tmp, jobId, desk) {
    const job = this.slices?.get(Number(jobId));
    if (!job || job.state !== 'busy' || job.desk !== desk || job.file) throw new UserError('Nobody asked for that file.');
    const keep = path.join(this.dir, 'files', `upload-sliced-${job.id}-${Date.now()}`);
    fs.renameSync(tmp, keep); job.file = keep;
  },
  forgetSlice(id) { const s = this.slices?.get(id); if (s && s.state !== 'busy') { this.slices.delete(id); this.changed(); } },
};
