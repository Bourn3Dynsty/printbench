// Describe a part and print it: a sentence becomes a design of simple shapes with sizes you can change. The design is checked
// and built here; Claude only writes the plain data. Ready-made designs work without it. Mixed into the Manager.
import path from 'node:path';
import { build, carve, cleanDesign, valuesOf, DesignError, SHAPE_NAMES } from '../public/partkit.js';
import { write3mf } from './make3mf.js';
import { UserError } from './errors.js';

const num = d => ({ type: 'string', description: d }), three = d => ({ type: 'array', items: { type: 'string' }, description: d });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['ok', 'note', 'name', 'sizes', 'pieces'],
  properties: {
    ok: { type: 'boolean', description: 'false when this can\'t be made from these shapes.' },
    note: { type: 'string', description: 'One or two sentences for the person: what you assumed and how to lay it on the plate, or why it can\'t be done.' },
    name: { type: 'string' },
    sizes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'value', 'min', 'max'], properties: { id: { type: 'string' }, label: { type: 'string' }, value: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' } } } },
    pieces: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['op', 'shape', 'name', 'x', 'y', 'z', 'r', 'd', 'd2', 'h', 'sides', 'at', 'turn', 'repeat'], properties: {
      op: { type: 'string', enum: ['add', 'cut'] }, shape: { type: 'string', enum: SHAPE_NAMES }, name: { type: 'string' }, x: num('box, wedge: width'), y: num('box, wedge: depth'), z: num('box, wedge: height'), r: num('box: radius of the upright corners'), d: num('cylinder, prism: diameter'), d2: num('cylinder: diameter at the top, for a cone'), h: num('cylinder, prism: height'), sides: num('prism: how many sides'),
      at: three('x, y, z of the middle of its bottom'), turn: three('degrees around x, y, z'), repeat: { type: 'object', additionalProperties: false, required: ['count', 'step'], properties: { count: num('how many, 1 for one'), step: three('x, y, z to the next one') } } } } },
  },
};
const SYSTEM = `You design simple functional parts for 3D printing from a few solid shapes. Units are millimeters, z is up, and the part stands on z = 0.
Shapes, before turning: "box" is x by y by z, centered on x and y, with its bottom at z = 0; r rounds its four upright edges. "cylinder" has diameter d and height h, centered, bottom at z = 0; d2 is the top diameter for a cone. "prism" is like a cylinder with flat sides, d measured across the flats. "wedge" is a ramp x by y by z that is z high at its low-x end and 0 at its high-x end.
A shape is first turned around the origin, around x, then y, then z, in degrees, and then moved by "at". So a cylinder turned [0,90,0] runs along +x from its position, and one turned [90,0,0] runs along -y.
"add" shapes are joined together and "cut" shapes are then taken away from all of them. Let cuts stick out by 1 mm beyond the surface they go through. Let added shapes overlap each other, so the part is one piece.
Every number is text and may be a sum with the ids of the sizes in it, such as "pipe/2 + wall"; min(), max() and sqrt() work too. Leave fields a shape doesn't use empty (""), and use count "1" with step ["0","0","0"] for a single shape. Give the 2 to 8 measures a person would want to change as sizes, with sensible limits, and use them in the pieces so everything follows.
Make it printable: walls of at least 1.6 mm, 0.3 to 0.6 mm of play around anything that has to fit, a flat side on the plate, overhangs of 45 degrees or supported by a wedge where you can, and strong across the layers. Work out the positions carefully. If the person gives a design to change, keep what they didn't mention.
Organic shapes, figures, threads, gears and text can't be made this way: say so with ok = false. Parts whose failure could hurt someone (climbing, lifting people, brakes, pressure, mains voltage) and weapon parts also get ok = false with a short reason.`;

const friendly = fn => { try { return fn(); } catch (e) { if (e instanceof DesignError) throw new UserError(e.message); throw e; } };
const blank = p => { const out = { ...p }; for (const k of ['x', 'y', 'z', 'r', 'd', 'd2', 'h', 'sides']) if (out[k] === '') delete out[k]; if (out.repeat && String(out.repeat.count).trim() === '1') delete out.repeat; return out; };

export const designs = {
  async describePart(text, was = null) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (text.length < 5) throw new UserError('Say what the part should do, and its main measures.');
    const old = was ? friendly(() => cleanDesign(was)) : null;
    let said = '', cost = 0;
    for (let go = 0; go < 2; go++) { // a design that doesn't build goes back once, with the reason
      const r = await this.askAi({ system: SYSTEM, schema: SCHEMA, effort: 'high', content: `${old ? `The design so far:\n${JSON.stringify(old)}\n\nChange it: ` : 'Design this part: '}${text}${said}` });
      cost += r.cost;
      if (!r.data.ok) throw new UserError(String(r.data.note || 'That can\'t be made from simple shapes.').slice(0, 400), { status: 422 });
      try { const d = cleanDesign({ ...r.data, pieces: (r.data.pieces || []).map(blank) }); build(d); return { design: d, cost: Math.round(cost * 1000) / 1000 }; } catch (e) { if (!(e instanceof DesignError)) throw e; said = `\n\nYour last design could not be built: ${e.message} Correct it. It was: ${JSON.stringify(r.data).slice(0, 6000)}`; }
    }
    throw new UserError('The AI could not make a design that works. Describe it in simpler shapes, or start from a ready-made part.', { status: 422 });
  },
  /** Saves a design as a model. With id it replaces the model made from it before. png is the picture the page drew. */
  async saveDesign({ design, values, id, folder = 'My parts' }, png = null) {
    const d = friendly(() => cleanDesign(design)), v = valuesOf(d, values), made = friendly(() => build(d, v)), old = id ? this.row('designs', id, 'design') : null;
    if (made.size.some(s => s > 400)) throw new UserError('That is larger than any of these printers can print.');
    const tmp = path.join(this.dir, 'files', `upload-part-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await write3mf(tmp, [{ name: d.name, solids: made.solids }], png);
    const shape = await this.addShape(tmp, `${d.name.replace(/[\\/:*?"<>|]/g, ' ')}.3mf`, folder), data = JSON.stringify(d), vals = JSON.stringify(v);
    if (old) { if (old.shape_id && this.db.get('SELECT 1 FROM shapes WHERE id = ?', old.shape_id)) this.deleteShape(old.shape_id); this.db.run('UPDATE designs SET shape_id = ?, data = ?, vals = ?, at = ? WHERE id = ?', shape, data, vals, Date.now(), id); } else id = Number(this.db.run('INSERT INTO designs (shape_id, data, vals, at) VALUES (?, ?, ?, ?)', shape, data, vals, Date.now()).lastInsertRowid);
    this.changed();
    return { id, shape };
  },
  design(id) { const d = this.row('designs', id, 'design'); return { id: d.id, shape: d.shape_id, design: JSON.parse(d.data), values: JSON.parse(d.vals) }; },
  /** The shape with its holes cut, for showing it. The file itself leaves the cutting to the slicer. */
  designMesh(shapeId) {
    const d = this.db.get('SELECT data, vals FROM designs WHERE shape_id = ?', shapeId); if (!d) return null;
    const flat = Float32Array.from(carve(build(JSON.parse(d.data), JSON.parse(d.vals)).solids));
    return { verts: flat, tris: Uint32Array.from({ length: flat.length / 3 }, (_, i) => i) };
  },
  /** Which models can have their sizes changed: { model: design }. */
  designView() { return Object.fromEntries(this.db.all('SELECT d.id, d.shape_id FROM designs d JOIN shapes s ON s.id = d.shape_id').map(d => [d.shape_id, d.id])); },
};
