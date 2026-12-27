// Slice once for every printer: one model becomes a print file for each kind of printer you have, one after another in the
// background, with that printer's usual quality and the filament that is loaded there. Mixed into the Manager.
import { MODELS, compareModel, shortName } from './models.js';
import { family, pickFilament } from '../public/match.js';
import { stem } from './cleanup.js';
import { UserError } from './errors.js';

const KEY = 'everywhere', SUPPORTS = ['none', 'tree', 'normal'];
const SHORT = Object.keys(MODELS).map(shortName).sort((a, b) => b.length - a.length), PRINTER = new RegExp(`\\s*\\((${SHORT.join('|')}), [^()]*\\)(?=\\.|$)`, 'i');
/** A name without the printer it was sliced for: "Bracket (H2C, 0.2 mm)" and "Bracket X1C" are both "bracket". */
export const thingOf = n => stem(String(n || '').replace(PRINTER, '')).replace(/\b(a1 mini|h2d pro|x1 carbon)\b/g, '').split(' ').filter(w => !/^(u1|x1c?|x1e|x2d|p1s|p1p|p2s|p3c|a1|a1m|a1mini|a2l|h2c|h2d|h2dpro|h2s|h3c)$/.test(w)).filter(Boolean).join(' ');
const far = (a, b) => [1, 3, 5].reduce((t, i) => t + (parseInt(String(a).slice(i, i + 2), 16) - parseInt(String(b).slice(i, i + 2), 16)) ** 2, 0);

export const everywhere = {
  everyConf() { try { return { auto: false, support: 'none', ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = '${KEY}'`)?.value || '{}') }; } catch { return { auto: false, support: 'none' }; } },
  everyView() { return { ...this.everyConf(), left: this.everyLeft || 0, note: this.everyNote || '' }; },
  setEvery(b) {
    const c = this.everyConf();
    if (typeof b.auto === 'boolean') c.auto = b.auto;
    if (b.support !== undefined) { if (!SUPPORTS.includes(b.support)) throw new UserError('Choose whether to add supports.'); c.support = b.support; }
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(c));
    this.changed();
  },
  /** One printer for each kind: one that is switched on and free, if there is. */
  everyPrinters() {
    const best = new Map(), rate = p => { const s = this.drivers.get(p.id)?.status || {}; return (s.online ? 2 : 0) + (['idle', 'finished'].includes(s.state) ? 1 : 0); };
    for (const p of this.db.all('SELECT * FROM printers WHERE is_out = 0 ORDER BY id')) if (!best.has(p.model) || rate(p) > rate(best.get(p.model))) best.set(p.model, p);
    return [...best.values()];
  },
  /** The material most printers have loaded. */
  everyMaterial() {
    const n = new Map();
    for (const p of this.everyPrinters()) for (const t of new Set((this.drivers.get(p.id)?.status.slots || []).map(s => s.type).filter(Boolean))) n.set(t, (n.get(t) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || 'PLA';
  },
  /** Puts a model in line for every kind of printer. Says at once for which, and why not for the others. */
  sliceEvery(shapeId, b = {}) {
    const s = this.shape(shapeId), can = this.sliceModels(), todo = [], not = [], thing = thingOf(s.name);
    if (!/\.(stl|obj|3mf)$/i.test(s.name)) throw new UserError('Only STL, OBJ and 3MF models can be sliced here. Open this one in your slicer.');
    if (b.support !== undefined && !SUPPORTS.includes(b.support)) throw new UserError('Choose whether to add supports.');
    for (const p of this.everyPrinters()) {
      const name = MODELS[p.model].name;
      if (!can.includes(p.model)) not.push({ name, why: `needs ${MODELS[p.model].driver === 'bambu' ? 'Bambu Studio' : 'Snapmaker Orca'} on the server or a connected desktop` });
      else if (!b.again && this.fileList().some(f => thingOf(f.name) === thing && compareModel(p.model, f.meta.printerModel) === 'match')) not.push({ name, why: 'already sliced' });
      else todo.push(p);
    }
    if (!this.db.get('SELECT 1 FROM printers')) throw new UserError('Add a printer first.');
    this.everyLeft = (this.everyLeft || 0) + todo.length;
    this.everyRun = (this.everyRun || Promise.resolve()).then(async () => {
      for (const p of todo) {
        try { if (!this.closed) await this.everyOne(shapeId, p, b); } catch (e) { this.everyNote = `${s.name} for ${MODELS[p.model].name}: ${e instanceof UserError ? e.message : 'slicing failed.'}`; if (!(e instanceof UserError)) console.error(e); }
        this.everyLeft--; if (!this.closed) this.changed();
      }
    });
    this.everyNote = ''; this.changed();
    return { started: todo.map(p => MODELS[p.model].name), not };
  },
  /** The usual settings for a model on a printer: its quality, and the filament that is loaded there. */
  async usualSlice(shapeId, p, b) {
    const st = this.driver(p.id).status, nozzle = ['0.2', '0.4', '0.6', '0.8'].includes(String(st.nozzleDiameter)) ? String(st.nozzleDiameter) : '0.4';
    const offer = await this.sliceChoices(p.model, nozzle), look = await this.sliceLook(shapeId), made = look.made?.set || {};
    // The material the model was made for, when this printer has it loaded.
    const asked = look.made && look.colors[0]?.type, type = String(b.material || ((st.slots || []).some(s => s.type && asked && family(s.type) === family(asked)) ? asked : this.everyMaterial())).toUpperCase();
    const quality = offer.qualities.find(q => q.usual) || offer.qualities.find(q => /^0\.20mm Standard/.test(q.label)) || offer.qualities[0];
    if (!quality) throw new UserError('The slicer has no quality for this printer.');
    const slots = (st.slots || []).filter(s => s.type && family(s.type) === family(type)), parts = look.colors.length ? look.colors : [{ color: b.color || null }];
    const filaments = parts.map(c => {
      const slot = [...slots].sort((x, y) => (c.color ? far(x.color, c.color) - far(y.color, c.color) : (y.loaded ? 1 : 0) - (x.loaded ? 1 : 0)))[0];
      const f = pickFilament(slot || { type }, offer.filaments);
      if (!f || family(f.type) !== family(type)) throw new UserError(`The slicer has no ${type} settings for this printer.`);
      return { name: f.name, color: slot?.color || c.color || '#808080', ...(slot && { slot: slot.id }) };
    });
    return { printerId: p.id, nozzle, quality: look.made ? 'model' : quality.name, support: b.support || (made.support !== 'none' && made.support) || this.everyConf().support, brim: made.brim || 'auto', bed: 'Textured PEI Plate', infill: b.infill ?? made.infill ?? 15, walls: b.walls ?? made.walls ?? 2, copies: b.copies ?? 1, scale: 100, turn: b.turn === true, plate: b.plate ?? 1, filaments };
  },
  async everyOne(shapeId, p, b) {
    const id = await this.startSlice(shapeId, await this.usualSlice(shapeId, p, b));
    await this.slices.get(id).ready;
  },
  /** A model that was just added, when that is switched on. Never stops the adding. */
  everyNew(shapeId) { try { if (this.everyConf().auto && this.sliceModels().length) this.sliceEvery(shapeId); } catch (e) { if (!(e instanceof UserError)) console.error(e); } },
};
