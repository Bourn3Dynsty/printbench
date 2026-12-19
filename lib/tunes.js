// Filament that tunes itself, and parts that fit. Small test prints find the best temperature, flow and (on the U1) pressure
// advance of one filament on one printer, and a test piece measured with calipers finds how much it shrinks. What was found is
// kept and put into the slicer's settings every time that filament is sliced for that printer. Mixed into the Manager.
import path from 'node:path';
import { MODELS } from './models.js';
import { family, pickFilament } from '../public/match.js';
import { build, digits } from '../public/partkit.js';
import { write3mf } from './make3mf.js';
import { stepFile } from './steps.js';
import { jpegBlock } from './askai.js';
import { UserError } from './errors.js';

const DAY = 864e5;
// Hottest first, so the tower starts with the layers that stick best.
const HEAT = { PLA: [230, 220, 210, 200, 190], PETG: [260, 250, 240, 230, 220], ABS: [270, 260, 250, 240, 230], ASA: [270, 260, 250, 240, 230], TPU: [240, 230, 220, 210, 200], PC: [290, 280, 270, 260, 250], PA: [300, 290, 280, 270, 260], PAHT: [300, 290, 280, 270, 260], PPA: [300, 290, 280, 270, 260], PET: [300, 290, 280, 270, 260] };
const FLOW = [0.91, 0.94, 0.97, 1, 1.03, 1.06, 1.09], PRESSURE = [0, 0.02, 0.04, 0.06, 0.08], STEP = 9;
export const PIECE = { long: 100, wide: 40, hole: 20 };
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

/** The test prints as designs. The number on each step says which one it is. */
export function testDesign(kind, levels) {
  const solid = pieces => build({ pieces }).solids;
  if (kind === 'heat') return [{ name: 'Temperature tower', solids: solid([
    { op: 'add', shape: 'box', name: 'Foot', x: 44, y: 22, z: 1 },
    ...levels.flatMap((_, i) => { const z = 1 + i * STEP; return [ // two posts, a bridge between them and a slope to each side
      { op: 'add', shape: 'box', name: 'Post', x: 10, y: 12, z: STEP, at: [-12, 0, z] }, { op: 'add', shape: 'box', name: 'Post', x: 10, y: 12, z: STEP, at: [12, 0, z] },
      { op: 'add', shape: 'box', name: 'Bridge', x: 34, y: 12, z: 1.4, at: [0, 0, z + STEP - 1.4] }, { op: 'add', shape: 'cylinder', name: 'Slope', d: 1, d2: 9, h: STEP - 2.4, at: [17, 0, z + 1] },
      ...digits(i + 1, { x: -12, y: -6, z: z + 4, s: 4.6, face: 'front' })]; })]) }];
  if (kind === 'flow') return levels.map((v, i) => ({ name: `Flow ${i + 1}`, at: [(i % 4) * 38, Math.floor(i / 4) * 52], set: { print_flow_ratio: String(v) }, solids: solid([
    { op: 'add', shape: 'box', name: 'Tile', x: 32, y: 32, z: 2, r: 2 }, { op: 'add', shape: 'box', name: 'Tab', x: 14, y: 12, z: 1.2, at: [0, -21, 0] }, ...digits(i + 1, { x: 0, y: -21, z: 1.2, s: 7 })]) }));
  if (kind === 'pressure') return [{ name: 'Pressure tower', solids: solid([{ op: 'add', shape: 'box', name: 'Tower', x: 46, y: 46, z: levels.length * STEP }, ...levels.flatMap((_, i) => digits(i + 1, { x: 0, y: -23, z: i * STEP + STEP / 2, s: 5, face: 'front' }))]) }];
  return [{ name: 'Measuring piece', solids: solid([{ op: 'add', shape: 'box', name: 'Bar', x: PIECE.long, y: PIECE.wide, z: 8 }, { op: 'cut', shape: 'cylinder', name: 'Hole', d: PIECE.hole, h: 10, at: [0, 0, -1] }, { op: 'add', shape: 'box', name: 'Notch mark', x: 6, y: 2, z: 0.8, at: [-38, 0, 7.8] }]) }];
}

/** From three measures to three corrections: how much it shrinks, and how far walls and holes are off whatever the size. */
export function fitFrom({ long, wide, hole }) {
  const L = Number(long), W = Number(wide), H = Number(hole);
  if (![L, W, H].every(v => v > 0)) throw new UserError('Fill in all three measures, in millimeters.');
  if (Math.abs(L - PIECE.long) > 3 || Math.abs(W - PIECE.wide) > 1.5 || Math.abs(H - PIECE.hole) > 1.5) throw new UserError(`These are far from ${PIECE.long}, ${PIECE.wide} and ${PIECE.hole} mm. Measure again: the long side, the short side and across the hole.`);
  const s = (L - W) / (PIECE.long - PIECE.wide), wall = (L - s * PIECE.long) / 2, gap = (PIECE.hole * s - H) / 2;
  if (s < 0.97 || s > 1.01) throw new UserError('That would be more than filament shrinks. Measure both sides again, at mid height and not at the bottom edge.');
  if (Math.abs(wall) > 0.5 || Math.abs(gap) > 0.6) throw new UserError('The walls or the hole are too far off for a correction. Tune the flow first, then print this piece again.');
  return { shrink: round(s * 100, 2), wall: round(-wall, 3), hole: round(gap, 3) };
}

const PICK = { type: 'object', additionalProperties: false, required: ['best', 'sure', 'why', 'seen'], properties: { best: { type: 'integer', description: 'The number printed on the best step, or 0 when the picture does not show it well enough.' }, sure: { type: 'string', enum: ['high', 'medium', 'low'] }, why: { type: 'string', description: 'One or two plain sentences.' }, seen: { type: 'string', description: 'What you can see on the neighbouring steps.' } } };
const LOOK = {
  heat: 'The steps are printed at different nozzle temperatures. The best one has clean bridges without sagging, sharp slopes, few strings, an even surface and no signs of weak layers. When two look alike, prefer the hotter one, since its layers hold together better.',
  flow: 'The tiles are printed with different flow. Judge only the flat top of the large square tile. The best one is closed, without gaps between the lines, and without ridges or raised edges from too much filament.',
  pressure: 'The steps are printed with different pressure advance. The best one has sharp corners that neither bulge out nor are rounded with gaps, and even lines before and after each corner.',
};

export const tunes = {
  /** Which filament this is, whatever its color: the brand and kind of the spool in that slot, or what the printer says. */
  tuneKey(printerId, slotId) {
    const s = this.db.get('SELECT brand, material, name FROM spools WHERE printer_id = ? AND slot = ?', printerId, slotId), x = (this.drivers.get(printerId)?.status.slots || []).find(y => y.id === slotId);
    if (!s && !x?.type) return null;
    const brand = s?.brand || (s ? '' : x.name) || '', material = s?.material || x.type;
    return { key: `${brand}|${material}`.toLowerCase(), label: brand && !material.toLowerCase().startsWith(brand.toLowerCase()) ? (brand.toUpperCase().includes(material.toUpperCase()) ? brand : `${brand} ${material}`) : material, material, color: s ? '' : x.color };
  },
  tuneOf(printerId, slotId) { const k = Number.isInteger(slotId) && this.tuneKey(printerId, slotId); return k ? this.db.get('SELECT * FROM tunes WHERE printer_id = ? AND key = ?', printerId, k.key) || null : null; },
  tuneView() {
    return { found: this.db.all('SELECT * FROM tunes ORDER BY label'), tests: this.db.all('SELECT * FROM tests ORDER BY id DESC LIMIT 30').map(t => ({ ...t, levels: JSON.parse(t.levels) })) };
  },
  /** Slicer settings for a filament that was tuned here. not: a test must not be sliced with what it is there to find. */
  tunedFilament(t, not = '') {
    const own = {};
    if (t.heat && not !== 'heat') own.nozzle_temperature = own.nozzle_temperature_initial_layer = [String(t.heat)];
    if (t.pressure !== null && not !== 'pressure') { own.enable_pressure_advance = ['1']; own.pressure_advance = [String(t.pressure)]; }
    if (t.shrink && not !== 'size') own.filament_shrink = [`${t.shrink}%`];
    return { own, flow: t.flow && not !== 'flow' ? t.flow : undefined };
  },
  /** Called for every slicing: adds what was found for each filament on that printer. */
  withTunes(b, p) {
    if (b.tuned === false) return b;
    let first = null;
    const filaments = (b.filaments || []).map(f => {
      const t = this.tuneOf(p.id, f?.slot); if (!t) return f;
      first ??= t;
      const x = this.tunedFilament(t, b.test);
      return { ...f, ...(x.flow && { flow: x.flow }), ...(Object.keys(x.own).length && { own: { ...f.own, ...x.own } }) };
    });
    const fit = first && b.test !== 'size' && (first.wall || first.hole) ? { xy_contour_compensation: String(first.wall || 0), xy_hole_compensation: String(first.hole || 0) } : null;
    return { ...b, filaments, ...(fit && { own: { ...b.own, ...fit } }) };
  },

  /** Slices a test for the filament in a slot. The file lands in Files and, if asked, first in that printer's queue. */
  async startTest({ kind, printerId, slot, queue }) {
    const p = this.printer(printerId), st = this.driver(p.id).status, k = this.tuneKey(p.id, slot), x = (st.slots || []).find(y => y.id === slot);
    if (!['heat', 'flow', 'pressure', 'size'].includes(kind)) throw new UserError('Choose a test.');
    if (!k || !x?.type) throw new UserError('Choose a slot with filament in it.');
    if (kind === 'pressure' && MODELS[p.model].driver === 'bambu') throw new UserError('Bambu printers measure this themselves: switch on flow dynamics calibration when you start a print.');
    const levels = kind === 'heat' ? (HEAT[family(k.material)] || HEAT.PETG).filter(t => t <= MODELS[p.model].max.nozzle) : kind === 'flow' ? FLOW : kind === 'pressure' ? PRESSURE : [];
    const nozzle = ['0.2', '0.4', '0.6', '0.8'].includes(String(st.nozzleDiameter)) ? String(st.nozzleDiameter) : '0.4', offer = await this.sliceChoices(p.model, nozzle);
    const f = pickFilament(x, offer.filaments), quality = offer.qualities.find(q => q.usual) || offer.qualities.find(q => /^0\.20mm Standard/.test(q.label)) || offer.qualities[0];
    if (!f || !quality) throw new UserError('The slicer has no settings for this filament on this printer.');
    const NAME = { heat: 'Temperature test', flow: 'Flow test', pressure: 'Pressure advance test', size: 'Size test' }[kind], name = `${NAME}, ${k.label}.3mf`.replace(/[\\/:*?"<>|]/g, ' ');
    const tmp = path.join(this.dir, 'files', `upload-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await write3mf(tmp, testDesign(kind, levels));
    const shape = await this.addShape(tmp, name, 'Tests');
    const id = Number(this.db.run('INSERT INTO tests (kind, printer_id, key, label, material, levels, created) VALUES (?, ?, ?, ?, ?, ?, ?)', kind, p.id, k.key, k.label, k.material, JSON.stringify(levels), Date.now()).lastInsertRowid);
    const steps = kind === 'heat' ? levels.map((t, i) => ({ z: i ? 1 + i * STEP : 0.5, line: `M104 S${t} ; Print Bench: step ${i + 1}` })) : kind === 'pressure' ? levels.map((v, i) => ({ z: i ? i * STEP : 0.1, line: `SET_PRESSURE_ADVANCE ADVANCE=${v} ; Print Bench: step ${i + 1}` })) : null;
    let slice;
    try {
      slice = await this.startSlice(shape, { printerId: p.id, nozzle, quality: quality.name, support: 'none', brim: kind === 'heat' ? 'wide' : 'auto', bed: 'Textured PEI Plate', infill: kind === 'pressure' ? 0 : 15, walls: kind === 'pressure' ? 2 : 3, copies: 1, scale: 100, test: kind, filaments: [{ name: f.name, color: x.color, slot }] }, {
        name: NAME, edit: steps && (file => stepFile(file, steps)), done: fileId => {
          this.db.run('UPDATE tests SET file_id = ? WHERE id = ?', fileId, id);
          if (queue) this.enqueue({ fileId, printerId: p.id, plate: this.file(fileId).meta.plates[0].index, front: true });
        } });
    } catch (e) { this.db.run('DELETE FROM tests WHERE id = ?', id); throw e; } finally { this.slices?.get(slice)?.ready.finally(() => { try { this.deleteShape(shape); } catch { /* gone already */ } }); if (!slice) this.deleteShape(shape); }
    return { id, slice };
  },
  test(id) { const t = this.row('tests', id, 'test'); return { ...t, levels: JSON.parse(t.levels) }; },
  /** What came out best: the number on a step, or three measures. */
  endTest(id, b) {
    const t = this.test(id); let set;
    if (t.kind === 'size') set = fitFrom(b);
    else {
      const n = Number(b.best);
      if (!Number.isInteger(n) || n < 1 || n > t.levels.length) throw new UserError('Choose the number of the best step.');
      const v = t.levels[n - 1], was = this.db.get('SELECT * FROM tunes WHERE printer_id = ? AND key = ?', t.printer_id, t.key);
      set = { [t.kind]: t.kind === 'flow' ? round(v, 3) : v };
      if (t.kind === 'flow' && (n === 1 || n === t.levels.length)) set.note = 'The best tile was the last one in the row, so the right flow may lie further out. Check the filament\'s settings in the slicer.';
      if (was && t.kind === 'heat' && was.flow) set.note = 'The flow was tuned at another temperature. Run the flow test once more.';
    }
    const { note = '', ...found } = set;
    this.db.run('INSERT INTO tunes (printer_id, key, label, material, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(printer_id, key) DO UPDATE SET at = excluded.at, label = excluded.label', t.printer_id, t.key, t.label, t.material, Date.now());
    for (const [k, v] of Object.entries(found)) this.db.run(`UPDATE tunes SET ${k} = ? WHERE printer_id = ? AND key = ?`, v, t.printer_id, t.key); // k is one of our own names
    this.db.run('UPDATE tests SET result = ?, ended = ? WHERE id = ?', t.kind === 'size' ? `${b.long} × ${b.wide}, hole ${b.hole}` : String(b.best), Date.now(), id);
    this.changed();
    return { ...found, note };
  },
  dropTest(id) { this.row('tests', id, 'test'); this.db.run('DELETE FROM tests WHERE id = ?', id); this.changed(); },
  dropTune(printerId, key) { this.db.run('DELETE FROM tunes WHERE printer_id = ? AND key = ?', Number(printerId), String(key)); this.changed(); },
  /** A photo of the printed test, for Claude to say which step is best. Nothing is saved until you agree. */
  async readTest(id, jpeg) {
    const t = this.test(id);
    if (t.kind === 'size') throw new UserError('This one is measured with calipers.');
    if (jpeg.length < 200 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new UserError('Send a JPEG photo.');
    if (jpeg.length > 4.5e6) throw new UserError('That photo is too large.');
    const { data, cost } = await this.askAi({ system: `You judge 3D printing test pieces from a photo. ${LOOK[t.kind]} Each step has its number, from 1 to ${t.levels.length}, next to it. Answer with 0 when the picture is blurred, too dark or doesn't show the steps. Never guess.`, schema: PICK,
      content: [jpegBlock(jpeg), { type: 'text', text: `${t.label}. ${t.levels.map((v, i) => `Step ${i + 1}: ${t.kind === 'heat' ? `${v} °C` : t.kind === 'flow' ? `${Math.round((v - 1) * 100)}% flow` : `pressure advance ${v}`}`).join(', ')}. Which step is best?` }] });
    const best = Number.isInteger(data.best) && data.best >= 1 && data.best <= t.levels.length ? data.best : 0;
    return { best, sure: best ? data.sure : 'low', why: String(data.why || '').slice(0, 400), seen: String(data.seen || '').slice(0, 400), cost };
  },
  /** Tests without a result after two weeks are forgotten. */
  tidyTests(now = Date.now()) { this.db.run('DELETE FROM tests WHERE ended IS NULL AND created < ?', now - 14 * DAY); },
};
