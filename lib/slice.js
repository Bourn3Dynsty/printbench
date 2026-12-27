// Turns a model into a print file by running Bambu Studio or Snapmaker Orca without its window, with the profiles those
// come with. Used by Print Bench where a slicer is installed next to it, and by the helper on your desktop.
// Only choices from fixed lists reach the slicer, and a 3MF loses its own settings first: those can name programs to run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { Profiles } from './profiles.js';
import { MODELS, BAMBUS, shortName } from './models.js';
import { readZip, parse3mf } from './files.js';
import { UserError } from './errors.js';
import { checkLayout, readParts, layoutShape, layout3mf } from './plate.js';
import { plan3mf, plateIn } from './plan3mf.js';

const ENGINES = [
  { id: 'bambu', name: 'Bambu Studio', models: BAMBUS, env: 'PRINT_BENCH_BAMBU_STUDIO', ext: '.gcode.3mf' },
  { id: 'snapmaker', name: 'Snapmaker Orca', models: ['u1'], env: 'PRINT_BENCH_SNAPMAKER_ORCA', ext: '.gcode' },
];
/** Which printers each slicer can be asked about. */
export const ENGINE_MODELS = Object.fromEntries(ENGINES.map(e => [e.id, e.models]));
const LIMIT_MS = 15 * 60000;
export const PLATES = ['Textured PEI Plate', 'High Temp Plate', 'Cool Plate', 'Engineering Plate'];
const SUPPORT = { none: { enable_support: '0' }, tree: { enable_support: '1', support_type: 'tree(auto)' }, normal: { enable_support: '1', support_type: 'normal(auto)' } };
const BRIM = { auto: 'auto_brim', none: 'no_brim', wide: 'outer_only' };
const whole = (v, low, high, what) => { v = Number(v); if (!Number.isInteger(v) || v < low || v > high) throw new UserError(`${what} has to be between ${low} and ${high}.`); return v; };
const oneOf = (list, v, what) => { if (!Object.hasOwn(list, v)) throw new UserError(`Choose ${what}.`); return list[v]; };

/** Checks every choice, so that nothing else can reach the slicer. */
export function checkWant(w) {
  const model = ENGINES.some(e => e.models.includes(w?.model)) ? w.model : null;
  if (!model) throw new UserError('Choose a printer.');
  if (!['0.2', '0.4', '0.6', '0.8'].includes(w.nozzle)) throw new UserError('Choose the nozzle size.');
  oneOf(SUPPORT, w.support, 'whether to add supports'); oneOf(BRIM, w.brim, 'whether to add a brim');
  if (!PLATES.includes(w.bed)) throw new UserError('Choose the build plate.');
  const filaments = Array.isArray(w.filaments) ? w.filaments.slice(0, 16) : [];
  if (!filaments.length) throw new UserError('Choose a filament.');
  return {
    model, nozzle: w.nozzle, support: w.support, brim: w.brim, bed: w.bed, quality: String(w.quality || '').slice(0, 120),
    infill: whole(w.infill, 0, 100, 'Infill'), walls: whole(w.walls, 1, 10, 'The number of walls'), copies: whole(w.copies, 1, 50, 'The number of copies'),
    scale: whole(w.scale, 10, 1000, 'The size in percent'), turn: w.turn === true, plate: whole(w.plate ?? 1, 1, 60, 'The plate'),
    layout: checkLayout(w.layout), ...(w.own && { own: cleanOwn(w.own) }),
    filaments: filaments.map(f => ({ name: String(f?.name || '').slice(0, 120), color: /^#[0-9a-f]{6}$/i.test(f?.color) ? f.color.toUpperCase() : '#808080', side: f?.side === 'right' ? 'right' : 'left', ...(f?.own && { own: cleanOwn(f.own) }), ...(f?.flow >= 0.7 && f.flow <= 1.3 && { flow: Number(f.flow) }) })),
  };
}

// Settings of your own profiles. What names a profile, ties it to printers or could run something stays with the slicer's.
const NOT_OWN = /gcode|g_code|post_process|script|host|url|path|password|apikey|notes|cert|^(name|from|type|inherits.*|include|instantiation|version|is_custom_defined|setting_id|base_id|filament_id|curr_bed_type|different_settings.*|.*_settings_id|.*compatible_p.*)$/i;
export function cleanOwn(o) {
  const text = v => typeof v === 'string' && v.length <= 2000, out = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const [k, v] of Object.entries(o).slice(0, 1000)) if (/^[a-z]\w{0,79}$/.test(k) && !NOT_OWN.test(k) && (text(v) || (Array.isArray(v) && v.length > 0 && v.length <= 64 && v.every(text)))) out[k] = v;
  return out;
}
/** Lays your settings over the slicer's. Printers with two nozzles have a value for each, so yours is used for all of them. */
export function overlay(base, own) {
  const out = { ...base };
  for (const [k, v] of Object.entries(own || {})) {
    const was = base[k];
    out[k] = Array.isArray(was) ? Array.from({ length: Math.max(1, was.length) }, (_, i) => (Array.isArray(v) ? v[i] ?? v[0] : v)) : typeof was === 'string' && Array.isArray(v) ? v[0] : v;
  }
  return out;
}

/** A tuned flow counts on top of what the slicer has for the filament. */
const flowing = (f, by) => (by && Array.isArray(f.filament_flow_ratio) ? { ...f, filament_flow_ratio: f.filament_flow_ratio.map(v => (Number(v) ? String(+(Number(v) * by).toFixed(4)) : v)) } : f);

/** What a 3MF holds: its plates, and the colors it was painted or put together with. */
export async function look3mf(file) {
  const plan = await plan3mf(file), { names, data } = await readZip(file, n => n === 'Metadata/project_settings.config');
  let s = {}; try { s = JSON.parse(data.get('Metadata/project_settings.config') || '{}'); } catch { /* another program made it */ }
  const colors = (Array.isArray(s.filament_colour) ? s.filament_colour : []).slice(0, 16).map(c => (/^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7).toUpperCase() : '#808080'));
  const types = (Array.isArray(s.filament_type) ? s.filament_type : []).slice(0, 16).map(t => String(t).slice(0, 20));
  const list = plan.plates.slice(0, 60).map((p, i) => ({ n: i + 1, name: p.name, parts: p.items.length, picture: names.has(`Metadata/plate_${i + 1}.png`) }));
  return { own: tidy(data.get('Metadata/project_settings.config')?.toString('utf8') || ''), plan, list, colors: colors.map((color, i) => ({ color, type: types[i] || '' })), plates: list.length };
}

/** A copy with the shapes, parts and painted colors only. settings is what tidy() left. */
export function plain3mf(from, to, settings, scale = 1, edits = {}) {
  const keep = n => /^(\[Content_Types\]\.xml|_rels\/\.rels|3D\/.*\.(model|rels)|Metadata\/model_settings\.config)$/i.test(n) && !n.includes('..');
  return new Promise((ok, no) => yauzl.open(from, { lazyEntries: true }, (err, zip) => {
    if (err) return no(new UserError('This file is damaged or is not a 3MF file.'));
    const out = new yazl.ZipFile(), end = fs.createWriteStream(to), fail = e => { zip.close(); no(e); };
    let size = 0;
    if (settings) out.addBuffer(Buffer.from(JSON.stringify(settings)), 'Metadata/project_settings.config');
    out.outputStream.pipe(end); end.on('close', ok); end.on('error', fail); zip.on('error', fail);
    const seen = new Set();
    zip.on('end', () => { try { for (const [name, edit] of Object.entries(edits)) if (!seen.has(name)) out.addBuffer(Buffer.from(edit('')), name); out.end(); } catch (x) { fail(x); } });
    zip.on('entry', e => {
      seen.add(e.fileName);
      if (!keep(e.fileName)) return zip.readEntry();
      if ((size += e.uncompressedSize) > 2e9) return fail(new UserError('That model is too large to slice here.'));
      zip.openReadStream(e, (er, s) => { 
        if (er) return fail(er);
        s.on('error', fail); s.on('end', () => zip.readEntry());
        const edit = edits[e.fileName];
        const scaled = scale !== 1 && e.fileName === '3D/3dmodel.model';
        if (!edit && (scale === 1 || e.fileName !== '3D/3dmodel.model')) return out.addReadStream(s, e.fileName);
        const all = []; let got = 0;
        s.on('data', d => { got += d.length; if (got > 4e8) { s.destroy(); fail(new UserError('That model is too large to change its size here.')); } else all.push(d); });
        s.on('end', () => { try { const text = Buffer.concat(all).toString('utf8'); out.addBuffer(Buffer.from(scaled ? scaleItems(edit ? edit(text) : text, scale) : edit(text)), e.fileName); } catch (x) { fail(x); } });
      });
    });
    zip.readEntry();
  }));
}

/** How many things a sliced file prints. The slicer leaves out what does not fit without saying so. */
async function countOut(file) {
  if (/\.3mf$/i.test(file)) return (await parse3mf(file)).meta.plates.reduce((a, p) => a + (p.objects?.length || 0), 0);
  let n = 0; for await (const l of readline.createInterface({ input: fs.createReadStream(file) })) if (l.startsWith('EXCLUDE_OBJECT_DEFINE ')) n++;
  return n;
}

/** Each thing on the plate has a matrix that places it: nine numbers for its shape, three for where it is. */
export function scaleItems(xml, by) {
  return xml.replace(/<item\b[^>]*>/g, tag => {
    const m = /\btransform="([^"]*)"/.exec(tag), v = m ? m[1].trim().split(/\s+/).map(Number) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    if (v.length !== 12 || !v.every(Number.isFinite)) throw new UserError('This 3MF places its parts in a way that can\'t be resized here.');
    const t = `transform="${v.map(x => +(x * by).toFixed(6)).join(' ')}"`;
    return m ? tag.replace(m[0], t) : tag.replace(/\/?>$/, end => ` ${t}${end}`);
  });
}
/** The same for models without a matrix: every corner moves away from the middle. */
export function scaleShape(buf, end, by) {
  const n = x => +(Number(x) * by).toFixed(5);
  if (end === '.stl' && buf.length >= 84 && buf.length === 84 + buf.readUInt32LE(80) * 50) {
    const out = Buffer.from(buf);
    for (let at = 84; at < out.length; at += 50) for (let i = 12; i < 48; i += 4) out.writeFloatLE(buf.readFloatLE(at + i) * by, at + i);
    return out;
  }
  const line = end === '.stl' ? /^(\s*vertex\s+)(\S+)\s+(\S+)\s+(\S+)/gim : /^(v\s+)(\S+)\s+(\S+)\s+(\S+)/gm;
  return Buffer.from(buf.toString('utf8').replace(line, (_, a, x, y, z) => `${a}${n(x)} ${n(y)} ${n(z)}`));
}
/** The file's own project settings, which Bambu Studio needs to read its colors, without anything that could be run or sent to the printer.
 *  Our printer, quality and filaments are loaded over them, so what is left only fills gaps. */
export function tidy(text) {
  let all; try { all = JSON.parse(text); } catch { return null; }
  if (!all || typeof all !== 'object' || Array.isArray(all)) return null;
  const plain = v => typeof v === 'string' || (Array.isArray(v) && v.every(x => typeof x === 'string'));
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => /^[\w]{1,80}$/.test(k) && plain(v) && !/gcode|g_code|post_process|script|host|url|path|password|apikey|notes|cert/i.test(k)));
}

const WHY = [
  [/fully inside|is empty/i, 'The model does not fit on this printer. Make it smaller, or turn it.'],
  [/outside|exceed|too (large|big|high)|build volume|partly/i, 'The model does not fit on this printer. Make it smaller.'],
  [/no object|nothing to be sliced|empty/i, 'There is nothing to slice on that plate.'],
  [/compatible/i, 'The slicer says these settings do not go together.'],
];

/** The part of the bed the printer can print on, from its own settings: { x0, y0, x1, y1, height } in mm. */
export function areaOf(machine) {
  const pts = (Array.isArray(machine?.printable_area) ? machine.printable_area : []).map(p => String(p).split('x').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
  if (pts.length < 3) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), height = Number(machine.printable_height);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), height: Number.isFinite(height) && height > 0 ? height : null };
}

export class Slicer {
  constructor({ launcher, run = spawn, temp = os.tmpdir(), env = process.env, limitMs = LIMIT_MS } = {}) { Object.assign(this, { launcher, run, temp, env, limitMs }); this.books = new Map(); this.line = Promise.resolve(); }

  /** The slicers that can be used here: [{ id, name, models, file }]. */
  async engines() {
    if (this.known && Date.now() - this.at < 60000) return this.known;
    const here = await this.launcher?.list() || [];
    this.known = ENGINES.map(e => ({ ...e, file: this.env[e.env] || here.find(x => x.id === e.id)?.file })).filter(e => e.file && fs.existsSync(e.file) && this.rootOf(e.file))
      .map(e => ({ ...e, models: e.models.filter(k => this.book(e.file).has(k)) })); // an older slicer doesn't know the newest printers
    this.at = Date.now();
    return this.known;
  }
  rootOf(exe) { return [path.join(path.dirname(exe), 'resources', 'profiles'), path.join(path.dirname(exe), '..', 'resources', 'profiles')].find(d => fs.existsSync(d)) || null; }
  async models() { return (await this.engines()).flatMap(e => e.models); }
  async engine(model) {
    const e = (await this.engines()).find(x => x.models.includes(model));
    const maker = ENGINES.find(x => x.models.includes(model));
    if (!e && (await this.engines()).some(x => x.id === maker?.id)) throw new UserError(`The ${maker.name} there does not know the ${shortName(model)} yet. Update it, then try again.`, { status: 409 });
    if (!e) throw new UserError(`${maker?.name || 'A slicer'} is not installed there.`, { status: 409 });
    return { ...e, book: this.book(e.file) };
  }
  /** Profiles are read again after the slicer was updated. */
  book(exe) {
    const root = this.rootOf(exe), stamp = fs.statSync(exe).mtimeMs, was = this.books.get(exe);
    if (was?.stamp === stamp) return was.book;
    const book = new Profiles(root); this.books.set(exe, { stamp, book });
    return book;
  }
  async choices(model, nozzle = '0.4') {
    const { book, name } = await this.engine(model), nozzles = book.nozzles(model);
    if (!nozzles.includes(nozzle)) throw new UserError(`${name} has no settings for that nozzle.`);
    return { slicer: name, nozzles, nozzle, qualities: book.qualities(model, nozzle), filaments: book.filaments(model, nozzle), area: areaOf(book.machine(model, nozzle)) };
  }

  /** The three kinds of settings, in full, with the choices put in. */
  settings(book, w, count) {
    // A finer choice of the same kind stays: supports only where they were painted, or another sort of brim.
    const kind = [w.own?.support_type].flat()[0], brim = [w.own?.brim_type].flat()[0], support = { ...SUPPORT[w.support], ...(w.support !== 'none' && new RegExp(`^${w.support}\\((auto|manual)\\)$`).test(kind) && { support_type: kind }) };
    const process = { ...overlay(book.process(w.model, w.nozzle, w.quality), w.own), ...support, brim_type: w.brim === 'wide' && /^(outer_and_inner|inner_only|brim_ears|painted)$/.test(brim) ? brim : BRIM[w.brim], sparse_infill_density: `${w.infill}%`, wall_loops: String(w.walls), curr_bed_type: w.bed };
    if (process.wipe_tower_filament === '0') delete process.wipe_tower_filament; // 0 is what it means anyway, and Snapmaker Orca stops on it
    for (const k of ['post_process']) delete process[k];
    const all = Array.from({ length: count }, (_, i) => w.filaments[i] || w.filaments[0]);
    return { machine: book.machine(w.model, w.nozzle), process, sides: MODELS[w.model].two ? all.map(f => (f.side === 'right' ? '2' : '1')).join(',') : '', filaments: all.map(f => flowing({ ...overlay(book.filament(w.model, w.nozzle, f.name), f.own), filament_colour: [f.color] }, f.flow)) };
  }

  /** Slices one at a time. Resolves to { file, ext }, a file the caller has to move or delete. */
  slice(source, name, want) { const job = this.line.then(() => this.now(source, name, want)); this.line = job.catch(() => {}); return job; }
  async now(source, name, want) {
    const w = checkWant(want), e = await this.engine(w.model), end = path.extname(name).toLowerCase(), dir = path.join(this.temp, `print-bench-slice-${randomUUID()}`);
    if (!/^\.(stl|obj|3mf)$/.test(end)) throw new UserError('Only STL, OBJ and 3MF models can be sliced here. Slice this one on your desktop.');
    fs.mkdirSync(dir, { recursive: true });
    try {
      let own = null, count = 1, edits = {}, asMade = null, parts = end === '.stl' ? 1 : 0; // how many things should come out, 0 when the file does not say
      const lay = w.layout, model = path.join(dir, `model${lay ? '.3mf' : end}`);
      if (end === '.3mf') {
        const look = await look3mf(source);
        const plate = plateIn(look.plan, w.plate); // says so when it is empty
        count = Math.max(1, look.colors.length); own = look.own; parts = plate.items.length;
        // Only the chosen plate goes to the slicer, as plate 1. The others can't get in its way, whatever bed they were made for.
        if (lay || look.plates > 1) edits = layout3mf(plate.items.map(i => i.id), lay || plate.items.map((i, part) => ({ part, m: i.place })), lay ? [] : plate.keep);
        // A plate its maker filled to the edge can't always be arranged again. Then everything stays where they put it, moved to the middle of this bed.
        const from = areaOf(look.own), to = areaOf(e.book.machine(w.model, w.nozzle));
        if (!lay && w.copies === 1 && w.scale === 100 && !w.turn && from && to) {
          const by = [(to.x0 + to.x1 - from.x0 - from.x1) / 2, (to.y0 + to.y1 - from.y0 - from.y1) / 2];
          asMade = layout3mf(plate.items.map(i => i.id), plate.items.map((i, part) => ({ part, m: [...i.place.slice(0, 9), i.place[9] + by[0], i.place[10] + by[1], i.place[11]] })), plate.keep);
        }
      }
      const s = this.settings(e.book, w, count), put = (n, v) => { const f = path.join(dir, n); fs.writeFileSync(f, JSON.stringify(v)); return f; };
      if (end === '.3mf') {
        // Newer Bambu projects write 0 for "the usual filament", which Snapmaker Orca does not know.
        if (own && e.id === 'snapmaker') for (const k of Object.keys(own)) if (/_filament$/.test(k) && own[k] === '0') delete own[k];
        await plain3mf(source, model, own, lay ? 1 : w.scale / 100, edits);
      }
      else if (lay) await layoutShape((await readParts(source, name))[0], lay, model, name.replace(/\.\w+$/, ''));
      else if (w.scale === 100) fs.copyFileSync(source, model);
      else fs.writeFileSync(model, scaleShape(fs.readFileSync(source), end, w.scale / 100));
      const argsFor = arrange => ['--load-settings', `${put('machine.json', s.machine)};${put('process.json', s.process)}`, '--load-filaments', s.filaments.map((f, i) => put(`filament-${i + 1}.json`, f)).join(';'),
        '--orient', w.turn && !lay ? '1' : '0', '--arrange', arrange, ...(end === '.3mf' ? ['--allow-newer-file'] : []), ...(w.copies === 1 || lay ? [] : ['--clone-objects', Array(Math.max(1, parts)).fill(w.copies).join(',')]),
        ...(s.sides ? ['--filament-map-mode', 'Manual', '--filament-map', s.sides] : []),
        '--slice', '1', '--debug', '1', '--outputdir', dir, ...(e.id === 'bambu' ? ['--export-3mf', 'out.gcode.3mf'] : []), model];
      const find = () => { const f = e.id === 'bambu' ? path.join(dir, 'out.gcode.3mf') : fs.readdirSync(dir).filter(n => /^plate_\d+\.gcode$/.test(n)).map(n => path.join(dir, n))[0]; return f && fs.existsSync(f) ? f : ''; };
      let { code, log } = await this.start(e, argsFor(lay ? '0' : '1'), dir), made = find();
      if (asMade && (code !== 0 || !made || await countOut(made) < parts)) {
        const said = path.join(dir, 'result.json'), was = fs.existsSync(said) ? fs.readFileSync(said) : null;
        for (const f of [made, said]) if (f) fs.rmSync(f, { force: true });
        await plain3mf(source, model, own, 1, asMade);
        const again = await this.start(e, argsFor('0'), dir), got = find();
        if (again.code === 0 && got && await countOut(got) >= parts) ({ code, log } = again), made = got;
        else { made = ''; code ||= 1; if (was) fs.writeFileSync(said, was); } // what was wrong at first says the most
      }
      if (code !== 0 || !made) {
        let said = ''; try { said = String(JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).error_string || ''); } catch { /* it stopped before it could say */ }
        const why = WHY.find(([r]) => r.test(said))?.[1] || (said && said !== 'Success.' ? `The slicer says: ${said.slice(0, 250)}` : '');
        if (this.env.PRINT_BENCH_DEBUG) console.log(code, said, log);
        // For Claude, which can be asked to fix it: the slicer's own words, without where anything is on this computer.
        const detail = `${said}\n${log}`.replaceAll(dir, '').replace(/([A-Za-z]:)?[\\/][^\s"':]*[\\/]/g, '').replace(/[ \t]+/g, ' ').trim().slice(-1500);
        throw Object.assign(new UserError(why || `${e.name} could not slice this model. Open it in the slicer on your desktop to see why.`, { status: 422 }), { detail });
      }
      const out = await countOut(made), want2 = parts * w.copies;
      if (lay && out < lay.length) throw new UserError('The slicer left out a part that is not fully on the plate. Move it onto the plate and slice again.', { status: 422 });
      if (!lay && (parts ? out < want2 : out < w.copies || out % w.copies)) throw new UserError(w.copies > 1 ? `Only ${out} ${out === 1 ? 'fits' : 'fit'} on one plate. Choose fewer copies.` : 'Not everything on that plate fits on this printer. Slice this one on your desktop.', { status: 422 });
      const file = path.join(this.temp, `print-bench-sliced-${randomUUID()}`);
      fs.renameSync(made, file);
      return { file, ext: e.ext };
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }
  start(e, args, cwd) {
    return new Promise((ok, no) => {
      const child = this.run(e.file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '', late = false;
      const hear = d => { log = (log + d).slice(-4000); }, t = setTimeout(() => { late = true; child.kill('SIGKILL'); }, this.limitMs);
      child.stdout?.on('data', hear); child.stderr?.on('data', hear);
      child.once('spawn', () => { try { os.setPriority(child.pid, 10); } catch { /* it can have ended already */ } });
      child.once('error', x => { clearTimeout(t); no(new UserError(`${e.name} could not be started: ${x.message}`, { status: 502 })); });
      child.once('close', code => { clearTimeout(t); if (late) no(new UserError('Slicing took over 15 minutes, so it was stopped. Slice this one on your desktop.', { status: 504 })); else ok({ code, log }); });
    });
  }
}
