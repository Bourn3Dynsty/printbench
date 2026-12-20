// Your own slicer settings: quality and filament profiles saved in OrcaSlicer or Bambu Studio, and recipes, which are a
// whole set of slicing choices under one name. Mixed into the Manager. Only the settings themselves are kept: lines of
// G-code, programs to run and addresses are left out when a profile comes in, and again right before slicing.
import fs from 'node:fs';
import { MODELS } from './models.js';
import { readZip } from './files.js';
import { cleanOwn, checkWant } from './slice.js';
import { UserError } from './errors.js';

const MOST = 300, KINDS = { process: 'quality', filament: 'filament' };
const label = n => String(n || '').split(' @')[0].trim().toLowerCase(), one = v => (Array.isArray(v) ? v[0] : v);
const word = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

/** What a profile is for. Newer files say it, older ones show it by what is in them. */
function kindOf(o) {
  if (Object.hasOwn(KINDS, o.type ?? '') || o.type === 'machine') return o.type;
  if (o.printer_settings_id || o.printable_area) return 'machine';
  if (o.filament_settings_id || o.filament_type || o.nozzle_temperature) return 'filament';
  return o.print_settings_id || o.layer_height || o.wall_loops || o.sparse_infill_density ? 'process' : null;
}

/** Every profile in an exported file: one .json, or a bundle (.orca_filament, .bbscfg, .bbsflmt, .zip). */
export async function readProfiles(file, name) {
  let texts;
  if (/\.json$/i.test(name)) {
    if (fs.statSync(file).size > 4e6) throw new UserError('That file is too large for a slicer profile.');
    texts = [fs.readFileSync(file, 'utf8')];
  } else if (/\.(orca_filament|orca_printer|bbscfg|bbsflmt|zip)$/i.test(name)) {
    let n = 0;
    const { data } = await readZip(file, x => /\.json$/i.test(x) && !x.endsWith('bundle_structure.json') && ++n <= 1000).catch(() => { throw new UserError('That file could not be opened. Export it from the slicer again.'); });
    texts = [...data.values()].filter(b => b.length < 4e6).map(b => b.toString('utf8'));
  } else throw new UserError('Choose a profile exported from OrcaSlicer or Bambu Studio: .json, .orca_filament, .bbscfg, .bbsflmt or .zip.');
  const out = [];
  for (const t of texts) {
    let o; try { o = JSON.parse(t.replace(/^\uFEFF/, '')); } catch { continue; }
    const kind = o && typeof o === 'object' && !Array.isArray(o) ? kindOf(o) : null, title = word(o?.name || one(o?.filament_settings_id) || o?.print_settings_id, 100);
    if (kind && title) out.push({ kind, name: title, base: word(one(o.inherits), 120), type: word(one(o.filament_type), 20).toUpperCase(), settings: cleanOwn(o) });
  }
  return out;
}

/** The slicer's own profile that one of yours builds on for this printer. null when it doesn't suit the printer. */
export function baseFor(p, list) {
  const same = p.base && (list.find(x => x.name === p.base) || list.find(x => label(x.name) === label(p.base)));
  if (same) return same;
  if (p.kind === 'process') { // without a known base, only when its layers suit this nozzle
    const h = Number(one(p.settings.layer_height));
    return !p.base && h > 0 && h <= Math.max(0, ...list.map(x => x.layer)) ? list.find(x => x.usual) || list[0] || null : null;
  }
  const kin = list.filter(x => x.type === p.type && p.type);
  return kin.find(x => /^generic/i.test(x.label)) || kin[0] || null;
}

export const own = {
  ownList() { return this.db.all('SELECT * FROM profiles ORDER BY name COLLATE NOCASE').map(r => ({ ...r, settings: JSON.parse(r.settings) })); },
  ownView() {
    return this.ownList().map(p => ({ id: p.id, kind: p.kind, name: p.name, base: p.base, type: p.type, added: p.added, count: Object.keys(p.settings).length,
      facts: (p.kind === 'process' ? [['layer_height', 'Layer', ' mm'], ['wall_loops', 'Walls', ''], ['sparse_infill_density', 'Infill', ''], ['outer_wall_speed', 'Outer wall', ' mm/s']]
        : [['nozzle_temperature', 'Nozzle', '°'], ['hot_plate_temp', 'Bed', '°'], ['filament_flow_ratio', 'Flow', ''], ['filament_max_volumetric_speed', 'Fastest', ' mm³/s'], ['pressure_advance', 'K', '']])
        .filter(([k]) => one(p.settings[k]) !== undefined && one(p.settings[k]) !== '').map(([k, t, u]) => [t, `${one(p.settings[k])}${u}`]) }));
  },
  async importOwn(file, name) {
    const found = await readProfiles(file, name), mine = found.filter(p => p.kind !== 'machine'), had = new Map(this.ownList().map(p => [`${p.kind}/${p.name}`, p])), here = new Map(mine.map(p => [`${p.kind}/${p.name}`, p]));
    if (!found.length) throw new UserError('There is no slicer profile in that file.');
    if (!mine.length) throw new UserError('That file only has printer profiles. Print Bench uses the slicer\'s own settings for your printers.');
    // A profile can build on another one of yours. Those are put together here, down to one that came with the slicer.
    const whole = p => { let set = p.settings, base = p.base, type = p.type; for (let i = 0; i < 10; i++) { const up = base !== p.name && (here.get(`${p.kind}/${base}`) || had.get(`${p.kind}/${base}`)); if (!up) break; set = { ...up.settings, ...set }; type ||= up.type; base = up.base; } return { ...p, settings: set, base, type }; };
    const out = { added: [], updated: [], printers: found.length - mine.length };
    for (const p of [...here.values()].map(whole)) {
      const was = had.get(`${p.kind}/${p.name}`);
      if (was) this.db.run('UPDATE profiles SET base = ?, type = ?, settings = ?, added = ? WHERE id = ?', p.base, p.type, JSON.stringify(p.settings), Date.now(), was.id);
      else {
        if (this.db.get('SELECT COUNT(*) AS n FROM profiles').n >= MOST) throw new UserError(`${MOST} profiles is the most. Delete some first.`);
        this.db.run('INSERT INTO profiles (kind, name, base, type, settings, added) VALUES (?, ?, ?, ?, ?, ?)', p.kind, p.name, p.base, p.type, JSON.stringify(p.settings), Date.now());
      }
      out[was ? 'updated' : 'added'].push(p.name);
    }
    return out;
  },
  deleteOwn(id) { this.db.run('DELETE FROM profiles WHERE id = ?', id); },

  /** Yours next to the slicer's own choices. A value like "own:3" stands for one of yours. */
  withOwn(c) {
    const mine = this.ownList(), fit = (kind, list) => mine.filter(p => p.kind === kind).map(p => ({ p, b: baseFor(p, list) })).filter(x => x.b);
    const num = v => { const n = parseFloat(one(v)); return Number.isFinite(n) ? Math.round(n) : undefined; };
    return { ...c, own: {
      qualities: fit('process', c.qualities).map(({ p, b }) => { const s = p.settings, on = one(s.enable_support); return { name: `own:${p.id}`, label: p.name, on: b.label, set: { infill: num(s.sparse_infill_density), walls: num(s.wall_loops), support: on === undefined ? undefined : on === '1' ? (/tree/.test(one(s.support_type) || '') ? 'tree' : 'normal') : 'none' } }; }),
      filaments: fit('filament', c.filaments).map(({ p, b }) => ({ name: `own:${p.id}`, label: p.name, on: b.label, type: p.type || b.type })),
    } };
  },
  /** Turns "own:3" into the slicer's profile it builds on plus what you changed. Anything sent along under that name is dropped. */
  async fillOwn(b, model) {
    const is = v => /^own:\d+$/.test(String(v || '')), list = Array.isArray(b.filaments) ? b.filaments : [];
    const clean = { ...b, own: undefined, filaments: list.map(f => ({ ...f, own: undefined })) };
    if (!is(b.quality) && !list.some(f => is(f?.name))) return clean;
    const c = await this.sliceChoices(model, b.nozzle), mine = new Map(this.ownList().map(p => [`own:${p.id}`, p]));
    const look = (v, kind, all) => { const p = mine.get(v), at = p?.kind === kind && baseFor(p, all); if (!at) throw new UserError(p ? `${p.name} does not suit this printer and nozzle.` : 'That profile of yours is no longer there. Choose another.'); return { name: at.name, own: p.settings }; };
    if (is(b.quality)) { const q = look(b.quality, 'process', c.qualities); clean.quality = q.name; clean.own = q.own; }
    clean.filaments = clean.filaments.map(f => (is(f.name) ? { ...f, ...look(f.name, 'filament', c.filaments) } : f));
    return clean;
  },

  // ---- recipes
  recipeView() { return this.db.all('SELECT * FROM recipes ORDER BY name COLLATE NOCASE').map(r => ({ id: r.id, name: r.name, ...JSON.parse(r.data) })); },
  saveRecipe(b) {
    const name = word(b.name, 60), p = this.printer(b.printerId), then = ['queue', 'any', 'files'].includes(b.then) ? b.then : 'queue', set = b.set || {};
    if (!name) throw new UserError('Give the recipe a name.');
    const isOwn = v => /^own:\d+$/.test(String(v || '')), w = checkWant({ ...set, model: p.model, own: undefined, layout: undefined, plate: 1 });
    const data = { printerId: p.id, model: p.model, then, prints: Number.isInteger(b.prints) && b.prints >= 1 && b.prints <= 50 ? b.prints : 1,
      set: { nozzle: w.nozzle, quality: w.quality, support: w.support, brim: w.brim, bed: w.bed, infill: w.infill, walls: w.walls, copies: w.copies, scale: w.scale, turn: w.turn,
        filaments: w.filaments.map((f, i) => ({ name: isOwn(set.filaments[i].name) ? set.filaments[i].name : f.name, color: f.color, ...(Number.isInteger(set.filaments[i].slot) && { slot: set.filaments[i].slot }) })) } };
    const was = this.db.get('SELECT id FROM recipes WHERE name = ? COLLATE NOCASE', name);
    if (was) this.db.run('UPDATE recipes SET name = ?, data = ? WHERE id = ?', name, JSON.stringify(data), was.id);
    else { if (this.db.get('SELECT COUNT(*) AS n FROM recipes').n >= 50) throw new UserError('Fifty recipes is the most. Delete one first.'); this.db.run('INSERT INTO recipes (name, data) VALUES (?, ?)', name, JSON.stringify(data)); }
    this.changed();
  },
  deleteRecipe(id) { this.db.run('DELETE FROM recipes WHERE id = ?', id); this.changed(); },
  /** Slices a model the way a recipe says, and puts the result where it says. */
  async runRecipe(id, shapeId, plate = 1) {
    const r = this.recipeView().find(x => x.id === id);
    if (!r) throw new UserError('That recipe is no longer there.', { status: 404 });
    const p = this.db.get('SELECT * FROM printers WHERE id = ?', r.printerId);
    if (!p || p.model !== r.model) throw new UserError(`The printer of the recipe ${r.name} is gone. Save the recipe again with one you have.`, { status: 409 });
    // A 3MF with more colors than the recipe has filaments repeats the first one, which would print it in one color.
    const { colors, made } = await this.sliceLook(shapeId);
    if (colors.length > 1 && colors.length > r.set.filaments.length) throw new UserError(`This model has ${colors.length} colors and the recipe ${r.name} has ${r.set.filaments.length}. Slice it once by hand, so you can choose a filament for each.`);
    // "As the model was made" goes for its infill, walls, supports and brim too.
    const set = { ...r.set, ...(r.set.quality === 'model' && made && Object.fromEntries(Object.entries(made.set).filter(([, v]) => v !== undefined))) };
    return this.startSlice(shapeId, { ...set, printerId: p.id, plate }, { name: r.name, done: fileId => {
      if (r.then === 'files') return;
      const at = this.file(fileId).meta.plates[0].index;
      if (r.then === 'any') this.addWaiting({ fileId, plate: at, copies: r.prints, note: `Recipe: ${r.name}` }); else this.enqueue({ fileId, printerId: p.id, plate: at, copies: r.prints });
    } });
  },
};
