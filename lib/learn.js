// Learning from failures. When the same thing keeps failing on a printer, or a filament does, one setting is changed, the
// print is tried again, and the change is kept only if that print comes out well. One change at a time, because otherwise
// nobody knows which one helped. Mixed into the Manager.
import fs from 'node:fs';
import { MODELS } from './models.js';
import { thingOf } from './everywhere.js';
import { isCheckPrint } from './checks.js';
import { family } from '../public/match.js';
import { failurePatterns } from '../public/patterns.js';
import { UserError } from './errors.js';

const DAY = 864e5, SINCE = 180 * DAY;
/** Reasons that no slicer setting can do anything about. */
const NOT_SETTINGS = new Set(['Ran out of filament', 'Power or network', 'Changed my mind', 'Wrong file or settings']);
const BED = 'Came off the bed', SPAG = 'Spaghetti', CLOG = 'Clogged nozzle', SHIFT = 'Shifted layers', POOR = 'Poor quality';
const PLATES = { 'Textured PEI Plate': 'textured_plate_temp', 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp' };
const first = v => { const n = parseFloat(Array.isArray(v) ? v[0] : v); return Number.isFinite(n) ? n : null; };
const slower = (key, what, by) => c => { const v = first(c.set[key]); return v > 10 ? { title: `${what} at ${Math.round(v * by)} mm/s instead of ${Math.round(v)}`, data: { own: { [key]: String(Math.round(v * by)) } } } : null; };
const hotter = by => c => {
  const v = first(c.set.nozzle_temperature), to = v + by; if (!v || !c.single || to > MODELS[c.model].max.nozzle || to < 170) return null;
  return { title: `Nozzle at ${to}° instead of ${v}°`, data: { fil: { nozzle_temperature: [String(to)], nozzle_temperature_initial_layer: [String(to)] } } };
};
/** In the order they are tried. c: what the failed print was sliced with. Each gives nothing when it would change nothing. */
const CHANGES = [
  { id: 'brim', for: [BED, SPAG, ''], why: 'A brim holds the edges down.', make: c => (c.b?.brim === 'wide' ? null : { title: 'A wide brim', data: { brim: 'wide' } }) },
  { id: 'support', for: [SPAG, ''], why: 'Something may have been printed in the air.', make: c => (c.b && c.b.support !== 'none') || String(c.set.enable_support) === '1' ? null : { title: 'Tree supports', data: { support: 'tree' } } },
  { id: 'bed', for: [BED], why: 'Most filaments hold better on a slightly warmer bed.', make: c => {
    const key = PLATES[c.set.curr_bed_type] || 'textured_plate_temp', v = first(c.set[key]), to = v + 5; if (!v || !c.single || to > MODELS[c.model].max.bed) return null;
    return { title: `Bed at ${to}° instead of ${v}°`, data: { fil: { [key]: [String(to)], [`${key}_initial_layer`]: [String(to)] } } };
  } },
  { id: 'first', for: [BED, ''], why: 'The first layer gets more time to stick.', make: slower('initial_layer_speed', 'First layer', 0.6) },
  { id: 'hot', for: [CLOG], why: 'Filament that is too cold for its speed jams.', make: hotter(10) },
  { id: 'travel', for: [SHIFT], why: 'Gentler moves pull less on the belts.', make: slower('travel_speed', 'Travel moves', 0.6) },
  { id: 'walls', for: [POOR, SHIFT], why: 'Slower outer walls come out smoother.', make: slower('outer_wall_speed', 'Outer walls', 0.6) },
  { id: 'cool', for: [POOR], why: 'Cooler filament strings and sags less.', make: hotter(-5) },
];
const read = (t, d) => { try { return JSON.parse(t) || d; } catch { return d; } };

export const learn = {
  /** What a file was sliced with here, if it was. */
  madeOf(fileId) { return read(this.db.get('SELECT made FROM files WHERE id = ?', fileId)?.made, null); },
  /** Kept with every file sliced here, so that the same print can be tried again with one thing changed. */
  noteMade(fileId, shapeId, b, lessons) { this.db.run('UPDATE files SET made = ? WHERE id = ?', JSON.stringify({ shape: shapeId, b, lessons }), fileId); this.pictureMade(fileId, shapeId); },
  /** A slicer without a screen puts no picture into its files. Then the one of the model is shown, when it all is on one plate. */
  pictureMade(fileId, shapeId) {
    const f = this.db.get('SELECT meta FROM files WHERE id = ?', fileId), plates = f ? JSON.parse(f.meta).plates : [], from = `${this.shapePath(Number(shapeId))}.png`;
    if (plates.length !== 1 || fs.existsSync(this.thumbPath(fileId, plates[0].index)) || !fs.existsSync(from)) return false;
    fs.copyFileSync(from, this.thumbPath(fileId, plates[0].index)); this.files = null; return true;
  },
  /** The same for what was sliced before this was done. */
  pictureOld() { let n = 0; for (const f of this.db.all("SELECT id, made FROM files WHERE made <> ''")) try { if (this.pictureMade(f.id, JSON.parse(f.made).shape)) n++; } catch { /* the next one */ } if (n) this.changed(); return n; },

  /** Lays what helped before over a new slicing. Returns the settings, and which lessons they hold. canOwn: whether the slicer there takes settings of our own. */
  withLessons(b, shape, p, canOwn = true) {
    if (b.tuned === false || b.test) return { b, used: [] };
    const thing = thingOf(shape.name), kinds = (b.filaments || []).map(f => family(this.drivers.get(p.id)?.status?.slots?.find(s => s.id === f?.slot)?.type || ''));
    const list = this.db.all("SELECT * FROM trials WHERE printer_id = ? AND (state = 'kept' OR id = ?) ORDER BY id", p.id, Number(b.trial) || 0).filter(t => t.id === b.trial || t.thing === thing || (t.thing.startsWith('~') && kinds.includes(t.thing.slice(1))));
    const used = [];
    for (const t of list) {
      const d = read(t.data, {}); if ((d.own || d.fil) && !canOwn && t.id !== b.trial) continue;
      const only = t.thing.startsWith('~') ? t.thing.slice(1) : '';
      b = { ...b, ...(d.brim && { brim: d.brim }), ...(d.support && (b.support || 'none') === 'none' && { support: d.support }), ...(d.own && { own: { ...b.own, ...d.own } }),
        ...(d.fil && { filaments: (b.filaments || []).map((f, i) => (only && kinds[i] !== only && t.id !== b.trial ? f : { ...f, own: { ...f.own, ...d.fil } })) }) };
      used.push(t.id);
    }
    return { b, used };
  },

  /** Why this model can be sliced again here, or null when it isn't here. */
  shapeFor(thing, made) { const list = this.shapeList(); return (made && list.find(s => s.id === made.shape)) || list.find(s => thingOf(s.name) === thing && !isCheckPrint(s.name)) || null; },
  /** The next change worth trying for prints that keep failing. */
  learnIdeas(now = Date.now()) {
    const rows = this.db.all("SELECT id, printer_id, file_id, name, plate, status, reason, ended FROM jobs WHERE ended > ? AND status IN ('done', 'failed') ORDER BY ended DESC, id DESC LIMIT 3000", now - SINCE).filter(j => !isCheckPrint(j.name));
    const groups = Map.groupBy(rows, j => `${j.printer_id}/${thingOf(j.name)}`), tried = this.db.all('SELECT * FROM trials'), out = [], names = this.printerNames(), done = new Set();
    const propose = (thing, label, what, list, n, reason) => {
      const j = list[0], p = this.db.get('SELECT * FROM printers WHERE id = ?', j.printer_id), mine = tried.filter(t => t.thing === thing && t.printer_id === j.printer_id); if (!p || mine.some(t => t.state === 'trying')) return;
      const file = j.file_id && this.fileList().find(f => f.id === j.file_id); if (!file?.meta) return; // without the file nobody knows what it was sliced with
      const made = this.madeOf(file.id), real = thingOf(j.name), shape = this.shapeFor(real, made), plate = file.meta.plates.find(x => x.index === j.plate);
      const c = { set: file.meta.settings || {}, b: made?.b, model: p.model, single: (plate?.filaments.length || 1) === 1 }, past = new Set(mine.map(t => t.change));
      for (const x of CHANGES) {
        if (!x.for.includes(reason) || past.has(x.id)) continue;
        const m = x.make(c); if (!m) continue;
        out.push({ key: `${j.printer_id}/${thing}/${x.id}`, thing, name: label, what, printer: p.id, n, reason, change: x.id, title: m.title, why: x.why, data: m.data, file: file.id, job: j.id, shape: shape?.id || null, can: !!shape && this.sliceModels().includes(p.model), tries: mine.length });
        done.add(`${j.printer_id}/${j.file_id}`); return;
      }
    };
    for (const list of groups.values()) {
      let n = 0; while (list[n]?.status === 'failed') n++;
      const bad = list.slice(0, n).filter(j => !NOT_SETTINGS.has(j.reason)); if (bad.length < 2) continue;
      const reason = bad.find(j => j.reason && j.reason !== 'Other')?.reason || '';
      propose(thingOf(list[0].name), list[0].name, 'file', bad, bad.length, reason);
    }
    for (const g of failurePatterns(this.pastRows(), { days: 180 }, names, now).list) {
      if (g.what !== 'pair' || !g.reason || NOT_SETTINGS.has(g.reason)) continue;
      const bad = rows.filter(j => j.printer_id === g.p && j.status === 'failed' && j.reason === g.reason && j.file_id && this.fileList().find(f => f.id === j.file_id)?.meta.plates.find(x => x.index === j.plate)?.filaments.some(f => family(f.type) === family(g.m)));
      if (bad.length && !done.has(`${g.p}/${bad[0].file_id}`)) propose(`~${family(g.m)}`, g.name, 'filament', bad, g.f, g.reason);
    }
    return out.slice(0, 6);
  },
  trialView() {
    const names = this.printerNames(), files = new Map(this.fileList().map(f => [f.id, f.name]));
    return { ideas: (this.learned || []).map(({ data: _, ...x }) => x), list: this.db.all('SELECT * FROM trials ORDER BY id DESC LIMIT 40').filter(t => t.state !== 'skipped').map(t => ({ id: t.id, name: t.thing.startsWith('~') ? `${t.thing.slice(1)} on ${names.get(t.printer_id) || ''}` : t.thing, all: t.thing.startsWith('~'), printer: t.printer_id, title: t.title, reason: t.reason, state: t.state, at: t.at, ended: t.ended, file: t.file_id && files.has(t.file_id) ? t.file_id : null })) };
  },
  ideaOf(key) { const x = this.learnIdeas().find(i => i.key === key); if (!x) throw new UserError('That suggestion is out of date. Look at the page again.', { status: 409 }); return x; },

  /** Slices it again with the one change, and puts it first in that printer's queue. */
  async startTrial(key) {
    const x = this.ideaOf(key), p = this.printer(x.printer);
    if (!x.can) throw new UserError(x.shape ? 'Nothing here can slice for this printer right now. Start Print Bench Desktop on your PC.' : 'The model is not in Print Bench. Change this setting in your slicer, or add the model under Files.', { status: 409 });
    const made = this.madeOf(x.file), base = made?.b || await this.usualSlice(x.shape, p, {});
    const id = Number(this.db.run('INSERT INTO trials (shape_id, thing, printer_id, reason, change, title, data, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', x.shape, x.thing, p.id, x.reason, x.change, x.title, JSON.stringify(x.data), Date.now()).lastInsertRowid);
    try {
      const slice = await this.startSlice(x.shape, { ...base, printerId: p.id, trial: id }, { name: 'One change', done: fileId => {
        this.db.run('UPDATE trials SET file_id = ? WHERE id = ?', fileId, id);
        this.enqueue({ fileId, printerId: p.id, plate: this.file(fileId).meta.plates[0].index, front: true });
      } });
      // Slicing that fails says nothing about the change.
      this.slices.get(slice).ready.then(() => { if (!this.closed && this.slices.get(slice)?.state === 'failed') { this.db.run('DELETE FROM trials WHERE id = ?', id); this.learnKey = ''; } });
      this.learned = this.learnIdeas(); this.changed();
      return { id, slice };
    } catch (e) { this.db.run('DELETE FROM trials WHERE id = ?', id); throw e; }
  },
  skipIdea(key) {
    const x = this.ideaOf(key);
    this.db.run("INSERT INTO trials (shape_id, thing, printer_id, reason, change, title, data, state, at, ended) VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped', ?, ?)", x.shape, x.thing, x.printer, x.reason, x.change, x.title, JSON.stringify(x.data), Date.now(), Date.now());
    this.learned = this.learnIdeas(); this.changed();
  },
  /** No longer used for new slicings. It is not suggested again. */
  dropTrial(id) { this.row('trials', id, 'change'); this.db.run("UPDATE trials SET state = 'dropped', ended = ? WHERE id = ?", Date.now(), id); this.learnKey = ''; this.changed(); },

  /** Looks how tried changes came out, and for new failures to learn from. Only does something when a print ended or was judged. */
  async learnTick() {
    const r = this.db.get("SELECT COUNT(*) AS n, MAX(ended) AS e, SUM(status = 'failed') AS f, SUM(status = 'done') AS d, SUM(LENGTH(reason)) AS w FROM jobs WHERE ended IS NOT NULL"), t = this.db.get('SELECT COUNT(*) AS n, SUM(LENGTH(state)) AS s FROM trials');
    const key = JSON.stringify([r, t, this.fileList().length, this.shapeList().length, this.sliceModels()]); if (key === this.learnKey) return;
    for (const x of this.db.all("SELECT * FROM trials WHERE state IN ('trying', 'kept')")) {
      const p = this.db.get('SELECT name FROM printers WHERE id = ?', x.printer_id), own = x.file_id && this.db.get("SELECT status, reason, ended FROM jobs WHERE file_id = ? AND ended IS NOT NULL AND status IN ('done', 'failed') ORDER BY ended DESC, id DESC LIMIT 1", x.file_id);
      let to = '', say = '';
      if (own && NOT_SETTINGS.has(own.reason)) continue;
      if (own?.status === 'failed') { to = 'dropped'; say = x.state === 'kept' ? 'It failed again, so the change is no longer used.' : 'It failed again, so the change is dropped.'; } else if (own?.status === 'done' && x.state === 'trying') { to = 'kept'; say = 'It came out well, so the change is used from now on. One good print is a good sign, not proof: if it fails again, the change goes.'; } else if (x.state === 'kept') {
        const later = this.db.all("SELECT j.reason, f.made FROM jobs j JOIN files f ON f.id = j.file_id WHERE j.printer_id = ? AND j.status = 'failed' AND j.ended > ? AND f.made <> ''", x.printer_id, x.ended || 0).find(j => !NOT_SETTINGS.has(j.reason) && read(j.made, {}).lessons?.includes(x.id));
        if (later) { to = 'dropped'; say = 'A later print with it failed too, so it is no longer used.'; }
      }
      if (!to) continue;
      this.db.run('UPDATE trials SET state = ?, good = ?, ended = ? WHERE id = ?', to, to === 'kept' ? 1 : 0, Date.now(), x.id);
      this.emit('alert', 'tips', `${x.title}: ${to === 'kept' ? 'it helped' : 'it didn\'t help'}`, `${x.thing.startsWith('~') ? `${x.thing.slice(1)} on ${p?.name}` : `"${x.thing}" on ${p?.name}`}. ${say}`, x.printer_id);
    }
    const was = JSON.stringify(this.learned || []); this.learned = this.learnIdeas();
    const now = this.db.get('SELECT COUNT(*) AS n, SUM(LENGTH(state)) AS s FROM trials');
    this.learnKey = JSON.stringify([r, now, this.fileList().length, this.shapeList().length, this.sliceModels()]);
    if (was !== JSON.stringify(this.learned) || JSON.stringify(now) !== JSON.stringify(t)) this.changed();
  },
};
