import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

const num = v => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);
const unxml = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map(m => [m[1], unxml(m[2])]));
const hex = c => (/^#?[0-9a-f]{6}/i.test(c || '') ? '#' + c.replace('#', '').slice(0, 6).toUpperCase() : null);

const ENTRY_LIMIT = 32 * 1024 * 1024; // settings and thumbnails are far smaller than this

/** A 3MF that holds a model but no printing paths yet. */
export class NotSliced extends Error {}

// The slicer settings that matter most when a print goes wrong. Kept small: the rest stays in the file.
const KEY = ['layer_height', 'initial_layer_print_height', 'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'enable_support', 'support_type', 'brim_type', 'brim_width', 'curr_bed_type', 'nozzle_temperature', 'nozzle_temperature_initial_layer', 'hot_plate_temp', 'textured_plate_temp', 'cool_plate_temp', 'eng_plate_temp', 'outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'initial_layer_speed', 'travel_speed', 'fan_max_speed', 'fan_min_speed', 'close_fan_the_first_x_layers', 'filament_type', 'filament_settings_id', 'print_settings_id', 'nozzle_diameter', 'filament_max_volumetric_speed', 'enable_prime_tower', 'seam_position', 'z_hop', 'retraction_length', 'ironing_type', 'chamber_temperatures'];
export function keySettings(all) {
  const out = {};
  for (const k of KEY) {
    const v = all?.[k];
    if (v === undefined || v === null) continue;
    const list = (Array.isArray(v) ? v : [v]).map(x => String(x).slice(0, 60)).slice(0, 8);
    if (list.length) out[k] = list.length === 1 ? list[0] : list;
  }
  return out;
}

export function readZip(path, wanted, limit = ENTRY_LIMIT) {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(new Error('This file is damaged or is not a 3MF file.'));
      const names = new Set(), data = new Map();
      zip.on('error', reject);
      zip.on('end', () => resolve({ names, data }));
      zip.on('entry', e => {
        names.add(e.fileName);
        if (!wanted(e.fileName) || e.uncompressedSize > limit) return zip.readEntry();
        zip.openReadStream(e, (er, s) => {
          if (er) return reject(er);
          const parts = [];
          s.on('data', d => parts.push(d));
          s.on('error', reject);
          s.on('end', () => { data.set(e.fileName, Buffer.concat(parts)); zip.readEntry(); });
        });
      });
      zip.readEntry();
    });
  });
}

export async function parse3mf(path) {
  const { names, data } = await readZip(path, n =>
    /^Metadata\/(slice_info\.config|project_settings\.config|plate_\d+\.png)$/.test(n));
  const sliced = [...names].map(n => /^Metadata\/plate_(\d+)\.gcode$/.exec(n)).filter(Boolean).map(m => +m[1]);
  if (!sliced.length) {
    throw new NotSliced('This 3MF has not been sliced. In Bambu Studio choose File > Export > Export plate sliced file.');
  }
  let settings = {};
  try { settings = JSON.parse(data.get('Metadata/project_settings.config') || '{}'); } catch { /* optional */ }
  const info = String(data.get('Metadata/slice_info.config') || '');
  const plates = [], thumbs = {};
  for (const [, body] of info.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const meta = {};
    for (const [tag] of body.matchAll(/<metadata\b[^>]*>/g)) { const a = attrs(tag); meta[a.key] = a.value; }
    const index = parseInt(meta.index);
    if (!sliced.includes(index)) continue;
    plates.push({
      index, seconds: num(meta.prediction), grams: num(meta.weight),
      nozzle: num(String(meta.nozzle_diameters || '').split(',')[0]) || null,
      filaments: [...body.matchAll(/<filament\b[^>]*>/g)].map(([tag]) => {
        const a = attrs(tag);
        return { id: parseInt(a.id), type: a.type || '', color: hex(a.color), grams: num(a.used_g) };
      }).filter(f => f.id > 0),
      objects: [...body.matchAll(/<object\b[^>]*>/g)].map(([tag]) => { const a = attrs(tag); return { id: parseInt(a.identify_id), name: a.name || 'Object' }; }).filter(o => o.id > 0),
    });
  }
  for (const index of sliced) {
    if (!plates.some(p => p.index === index)) plates.push({ index, seconds: 0, grams: 0, nozzle: null, filaments: [] });
    const png = data.get(`Metadata/plate_${index}.png`);
    if (png) thumbs[index] = png;
  }
  plates.sort((a, b) => a.index - b.index);
  const ids = plates.flatMap(p => p.filaments.map(f => f.id));
  const projectCount = Array.isArray(settings.filament_colour) ? settings.filament_colour.length : 0;
  return {
    meta: { kind: '3mf', printerModel: settings.printer_model || '', ...(settings.print_settings_id && { profile: String(settings.print_settings_id).slice(0, 80) }), plates, filamentCount: Math.max(projectCount, 0, ...ids), settings: keySettings(settings) },
    thumbs,
  };
}

/** Which nozzles one plate needs, and which filament uses each. Only read when a print is about to start. */
export async function startPlan(path, plate) {
  const { data } = await readZip(path, n => /^Metadata\/(slice_info\.config|filament_sequence\.json)$/.test(n));
  const body = [...String(data.get('Metadata/slice_info.config') || '').matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map(m => m[1])
    .find(b => [...b.matchAll(/<metadata\b[^>]*>/g)].some(([t]) => { const a = attrs(t); return a.key === 'index' && parseInt(a.value) === plate; })) || '';
  const tags = name => [...body.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'g'))].map(([t]) => attrs(t)), ints = s => String(s || '').split(/[\s,]+/).filter(x => /^\d+$/.test(x)).map(Number);
  const dynamic = tags('metadata').find(a => a.key === 'enable_filament_dynamic_map')?.value === 'true';
  const nozzles = tags('nozzle').map(a => ({ id: parseInt(a.id), extruder: parseInt(a.extruder_id), side: a.extruder_id === '1' ? 'left' : 'right', size: Math.round(num(a.nozzle_diameter) * 100) / 100, flow: /^(Standard|High Flow|TPU High Flow|TPU285|E3D High Flow)$/.test(a.volume_type || '') ? a.volume_type : '' })).filter(n => n.id >= 0 && n.size > 0);
  const filaments = tags('filament').map(a => ({ id: parseInt(a.id), groups: ints(a.group_id) })).filter(f => f.id > 0);
  const said = k => tags('metadata').find(a => a.key === k)?.value || '', maps = ints(said('filament_maps')), sizes = said('nozzle_diameters').split(',').map(v => Math.round(num(v) * 100) / 100).filter(v => v > 0);
  let order = [];
  try { const s = JSON.parse(data.get('Metadata/filament_sequence.json'))[`plate_${plate}`]; order = (s.filament_sequence || s.sequence || []).filter(Number.isInteger); } catch { /* older files leave it out */ }
  if (!order.length) order = filaments.map(f => f.id);
  return { dynamic, nozzles, filaments, order, maps, sizes };
}

/** Grams in a length of 1.75 mm filament, for slicers that only give the length. */
const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, PC: 1.2, PA: 1.14, PVA: 1.23, HIPS: 1.04 };
const weigh = (mm, type) => mm * Math.PI * 0.875 ** 2 / 1000 * (DENSITY[String(type || '').toUpperCase().split(/[\s-]/)[0]] || 1.24);
const SLICERS = [['Snapmaker Orca', /Snapmaker[ _]Orca/i], ['OrcaSlicer', /OrcaSlicer/i], ['Bambu Studio', /BambuStudio/i], ['PrusaSlicer', /PrusaSlicer/i], ['SuperSlicer', /SuperSlicer/i], ['Cura', /Cura_SteamEngine/i], ['Simplify3D', /Simplify3D/i], ['ideaMaker', /ideaMaker/i], ['Kiri:Moto', /Kiri:?Moto/i], ['Slic3r', /Slic3r/i]];

const duration = s => [...String(s || '').matchAll(/(\d+)\s*([dhms])/gi)]
  .reduce((t, [, n, u]) => t + n * { d: 86400, h: 3600, m: 60, s: 1 }[u.toLowerCase()], 0);

export async function parseGcode(path) {
  const size = fs.statSync(path).size, chunk = 1024 * 1024;
  const fh = await fs.promises.open(path);
  let text;
  try {
    const read = async (pos, len) => { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.toString('utf8', 0, bytesRead); };
    text = await read(0, Math.min(chunk, size));
    if (size > chunk) text += '\n' + await read(Math.max(chunk, size - chunk), Math.min(chunk, size - chunk));
  } finally { await fh.close(); }
  if (text.startsWith('GCDE')) throw new Error('This is binary G-code, which these printers can\'t read. In the slicer, turn off "Binary G-code" in the printer settings and export again.');
  if (!/^\s*(;|[GMT]\d)/m.test(text)) throw new Error('This does not look like a G-code file.');
  const get = k => new RegExp(`^; *${k.replace(/[[\]()]/g, '\\$&')} *[=:] *(.*)$`, 'm').exec(text)?.[1].trim() || '';
  const list = (k, sep) => { const v = get(k); return v ? v.split(sep).map(x => x.trim().replace(/^"|"$/g, '')) : []; };
  const types = list('filament_type', ';'), colors = list('filament_colour', ';'), grams = list('filament used [g]', ',').map(num);
  let filaments = grams.map((g, i) => ({ id: i + 1, type: types[i] || '', color: hex(colors[i]), grams: g })).filter(f => f.grams > 0);
  // Each slicer writes these in its own way. What is not stated stays empty, so the app asks instead of guessing.
  let seconds = duration(get('estimated printing time (normal mode)')) || duration(get('total estimated time')) || num(get('TIME')) || num(get('Print Time')) || duration(/^; *Build time: *(.+)$/im.exec(text)?.[1]);
  if (!filaments.length) {
    const cura = /^;Filament used: *([\d.]+m(?:, *[\d.]+m)*)\s*$/m.exec(text)?.[1].split(',').map(v => weigh(num(v) * 1000, types[0]));
    const lengths = list('filament used [mm]', ',').map((v, i) => weigh(num(v), types[i])), idea = [...text.matchAll(/^;Material#(\d+) Used: *([\d.]+)/gm)].map(m => weigh(num(m[2]), '')), s3d = num(/^; *Plastic weight: *([\d.]+) *g/im.exec(text)?.[1]);
    const used = cura || (lengths.some(Boolean) && lengths) || (idea.length && idea) || (s3d && [s3d]) || [];
    filaments = used.map((g, i) => ({ id: i + 1, type: types[i] || '', color: hex(colors[i]), grams: Math.round(g * 100) / 100 })).filter(f => f.grams > 0);
  }
  if (!filaments.length && types.length === 1) filaments = [{ id: 1, type: types[0], color: hex(colors[0]), grams: 0 }];
  const thumbs = {};
  let best = 0;
  for (const m of text.matchAll(/^; thumbnail(?:_PNG)? begin (\d+)x\d+[^\n]*\n([\s\S]*?)^; thumbnail(?:_PNG)? end/gm)) {
    const png = Buffer.from(m[2].replace(/^; ?/gm, '').replace(/\s/g, ''), 'base64');
    if (+m[1] > best && png.subarray(1, 4).toString() === 'PNG') { best = +m[1]; thumbs[1] = png; }
  }
  const pieces = (text.match(/^EXCLUDE_OBJECT_DEFINE /gm) || []).length; // how many objects can be left out one by one
  const machine = get('TARGET_MACHINE.NAME') || /^; *(?:printerName|Machine name|Printer name)[,:] *(.+)$/im.exec(text)?.[1].trim() || '';
  return {
    meta: {
      kind: 'gcode', printerModel: get('printer_model'), slicer: SLICERS.find(([, r]) => r.test(text.slice(0, 4000)) || r.test(/^; *generated (?:by|with) .*$/im.exec(text)?.[0] || ''))?.[0] || '', ...(machine && { machine: machine.slice(0, 60) }), ...(get('print_settings_id') && { profile: get('print_settings_id').replace(/^"|"$/g, '').slice(0, 80) }), ...(get('layer_height') && { settings: keySettings(Object.fromEntries(KEY.map(k => [k, get(k)]).filter(([, v]) => v).map(([k, v]) => [k, /^[\d.]+(,[\d.]+)+$/.test(v) ? v.split(',') : v]))) }),
      plates: [{
        index: 1, seconds: Math.round(seconds),
        grams: Math.round(filaments.reduce((a, f) => a + f.grams, 0) * 100) / 100, nozzle: num(get('nozzle_diameter')) || null, filaments, ...(pieces > 1 && { pieces }),
      }],
      filamentCount: Math.max(types.length, 0, ...filaments.map(f => f.id)),
    },
    thumbs,
  };
}

export const parseFile = (path, name) => (/\.3mf$/i.test(name) ? parse3mf(path) : parseGcode(path));

export async function hashFile(file) {
  const h = createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}
