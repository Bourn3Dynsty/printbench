// Reads the printer, quality and filament profiles that come with Bambu Studio, OrcaSlicer and Snapmaker Orca.
// They are written as small files that build on each other. Slicing without the slicer's window needs them in one piece.
import fs from 'node:fs';
import path from 'node:path';

const VENDOR = { u1: 'Snapmaker', x1c: 'BBL', h2c: 'BBL', h3c: 'BBL' };
const MACHINE = { u1: 'Snapmaker U1', x1c: 'Bambu Lab X1 Carbon', h2c: 'Bambu Lab H2C', h3c: 'Bambu Lab H3C' };
const machineName = (model, nozzle) => (model === 'u1' ? `Snapmaker U1 (${nozzle} nozzle)` : `${MACHINE[model]} ${nozzle} nozzle`);
const KINDS = { machine: 'machine_list', process: 'process_list', filament: 'filament_list' };
const first = v => (Array.isArray(v) ? v[0] : v);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));

export class Profiles {
  /** root is the slicer's "resources/profiles" folder. */
  constructor(root) { this.root = root; this.books = new Map(); this.whole = new Map(); }

  /** The vendor's own list says which file holds which profile. */
  book(vendor) {
    if (this.books.has(vendor)) return this.books.get(vendor);
    let list = {}; try { list = readJson(path.join(this.root, `${vendor}.json`)); } catch { /* not shipped with this slicer */ }
    const book = Object.fromEntries(Object.entries(KINDS).map(([k, key]) => [k, new Map((list[key] || []).map(x => [x.name, x.sub_path]))]));
    this.books.set(vendor, book);
    return book;
  }
  has(model) { return this.book(VENDOR[model]).machine.has(machineName(model, '0.4')); }

  raw(vendor, kind, name) {
    const at = this.book(vendor)[kind].get(name);
    if (at) return readJson(path.join(this.root, vendor, at));
    if (vendor !== 'OrcaFilamentLibrary' && kind === 'filament' && this.book('OrcaFilamentLibrary').filament.has(name)) return this.raw('OrcaFilamentLibrary', kind, name);
    throw new Error(`The slicer has no ${kind} profile named ${name}.`);
  }
  /** One profile with everything it builds on filled in. */
  full(vendor, kind, name, depth = 0) {
    const key = `${vendor}/${kind}/${name}`;
    if (this.whole.has(key)) return this.whole.get(key);
    if (depth > 12) throw new Error('The slicer\'s profiles refer to each other in a circle.');
    const own = this.raw(vendor, kind, name), out = own.inherits ? { ...this.full(vendor, kind, own.inherits, depth + 1) } : {};
    for (const part of [own.include || []].flat()) { const { name: _n, instantiation: _i, type: _t, inherits: _h, ...more } = this.full(vendor, kind, part, depth + 1); Object.assign(out, more); }
    Object.assign(out, own);
    delete out.include;
    this.whole.set(key, out);
    return out;
  }

  machine(model, nozzle) { return this.full(VENDOR[model], 'machine', machineName(model, nozzle)); }
  nozzles(model) { return ['0.2', '0.4', '0.6', '0.8'].filter(n => this.book(VENDOR[model]).machine.has(machineName(model, n))); }

  fitting(model, nozzle, kind) {
    const vendor = VENDOR[model], on = machineName(model, nozzle), key = `${kind}/${on}`;
    this.lists ??= new Map();
    if (this.lists.has(key)) return this.lists.get(key);
    const out = [];
    for (const name of this.book(vendor)[kind].keys()) {
      const own = this.raw(vendor, kind, name);
      if (own.instantiation !== 'true') continue;
      const p = this.full(vendor, kind, name);
      if ([p.compatible_printers || []].flat().includes(on)) out.push(p);
    }
    this.lists.set(key, out);
    return out;
  }
  /** The qualities to choose from: [{ name, label, layer }]. */
  qualities(model, nozzle) {
    const usual = this.machine(model, nozzle).default_print_profile;
    return this.fitting(model, nozzle, 'process').map(p => ({ name: p.name, label: p.name.split(' @')[0], layer: Number(p.layer_height) || 0, usual: p.name === usual }))
      .sort((a, b) => a.layer - b.layer || a.label.localeCompare(b.label));
  }
  /** The filaments to choose from: [{ name, label, type, usual }]. */
  filaments(model, nozzle) {
    const usual = [this.machine(model, nozzle).default_filament_profile || []].flat()[0];
    return this.fitting(model, nozzle, 'filament').map(p => ({ name: p.name, label: p.name.split(' @')[0], type: String(first(p.filament_type) || '').toUpperCase(), code: first(p.filament_id) || '', usual: p.name === usual }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }
  process(model, nozzle, name) { return this.pick(model, nozzle, 'process', name); }
  filament(model, nozzle, name) { return this.pick(model, nozzle, 'filament', name); }
  pick(model, nozzle, kind, name) {
    const p = this.fitting(model, nozzle, kind).find(x => x.name === name);
    if (!p) throw new Error(`The slicer has no ${kind === 'process' ? 'quality' : 'filament'} named ${name} for this printer.`);
    return p;
  }
}
