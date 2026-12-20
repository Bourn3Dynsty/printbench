import { fixer } from './fixer.js';
import { ideas } from './ideas.js';
import { brief } from './brief.js';
import { nozzles } from './nozzles.js';
import { codes } from './codes.js';
import { foryou } from './foryou.js';
import { slicefix } from './slicefix.js';
import { dismiss } from './dismiss.js';
import { boxes } from './boxes.js';
import { power } from './power.js';
import { cleanup } from './cleanup.js';
import { forecast } from './forecast.js';
import { quotes } from './quotes.js';
import { advisor } from './advisor.js';
import { day } from './day.js';
import { passport } from './passport.js';
import { askai } from './askai.js';
import { everywhere } from './everywhere.js';
import { tunes } from './tunes.js';
import { designs } from './designs.js';
import { eyes } from './eyes.js';
import { orders } from './orders.js';
import { clearbed } from './clearbed.js';
import { checks } from './checks.js';
import { updater } from './updater.js';
import { waste } from './waste.js';
import { drying } from './drying.js';
import { learn } from './learn.js';
import { oracle } from './oracle.js';
import { plates } from './plates.js';
import { digest } from './digest.js';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { openWithRescue, backUp } from './backup.js';
import { findPrinters } from './discover.js';
import { parseFile, startPlan, NotSliced, hashFile, readZip } from './files.js';
import { activity } from './activity.js';
import { MODELS, ACTIVE, READY, compareModel, isOther, baseName, printOptions } from './models.js';
import { BambuDriver } from './drivers/bambu.js';
import { NotStarted } from './drivers/bambu-start.js';
import { MoonrakerDriver } from './drivers/moonraker.js';
import { Watcher } from './alerts.js';
import { UserError } from './errors.js';
import { controls } from './control.js';
import { workshop } from './workshop.js';
import { projects, dueOf } from './projects.js';
import { films } from './film.js';
import { previews } from './layers.js';
import { slicers } from './slicers.js';
import { own } from './own.js';
import { shelf } from './shelf.js';
import { shapes } from './shapes.js';
import { slicing } from './slicing.js';
import { klipper } from './klipper.js';
import { inbox } from './inbox.js';
import { downloads } from './downloads.js';
import { worldImports } from './makerworld.js';
import { spoolman } from './spoolman.js';
import { system } from './system.js';
import { assistant } from './assistant.js';
import { detect } from './detect.js';
import { pace } from './pace.js';
import { autoprint } from './autoprint.js';
import { desktops } from './desktops.js';
import { tapes } from './tapes.js';
import { stock } from './stock.js';
import { wants, REGIONS } from './wants.js';
import { Catalog } from './catalog.js';
import { audit } from './audit.js';
import { deals } from './deals.js';
import { Scout } from './scout.js';
import { coach } from './coach.js';
import { friends } from './friends.js';
import { updates } from './firmware.js';
import { plugs } from './plugs.js';
import { wled } from './wled.js';
import { loaded } from './loaded.js';

export { UserError };

const START_WAIT_MS = 10 * 60000;
const PREFS = { heatOff: 30, price: 0, currency: '$', kwh: 0, labor: 0, markup: 0, machines: {}, film: true, inbox: 'files', region: 'us', lowSpool: 200, presets: [['PLA', 220, 60], ['PETG', 250, 70], ['ABS / ASA', 260, 100]] };

const text = (v, label, max = 80) => {
  v = String(v ?? '').trim();
  if (!v || v.length > max) throw new UserError(`${label} is missing or too long.`);
  return v;
};
const family = t => String(t || '').toUpperCase().split(/[\s-]/)[0];


/** The maker a spool's name starts with, such as "Polymaker PLA", as it is written in the brand list. */
const brandIn = name => ['Bambu Lab', 'Polymaker', 'MarsWork', 'Snapmaker', 'eSUN', 'SUNLU', 'Overture', 'Hatchbox', 'Prusament'].find(b => name.toLowerCase().startsWith(`${b.toLowerCase()} `)) || (/^bambu (?!lab)/i.test(name) ? 'Bambu Lab' : '');

export class Manager extends EventEmitter {
  constructor({ dataDir, inboxDir, findOptions, driverOptions = {}, alertOptions, preheatMs, meanings, firmware, downloadsDir, slicer, shops, ai = {} }) {
    super();
    this.dir = dataDir;
    this.driverOptions = driverOptions;
    this.findOptions = findOptions;
    for (const d of ['files', 'thumbs']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    const { db, notice } = openWithRescue(dataDir);
    this.db = db;
    this.notice = notice;
    const copy = () => { try { backUp(db, dataDir); } catch (e) { console.error(`Could not back up: ${e.message}`); } };
    copy();
    this.copies = setInterval(() => { copy(); this.learnCodes(); this.learnFirmware(); this.findSlicers(); this.catalog.refreshIfOld(); this.scout.lookIfDue(() => this.scoutTargets()); try { this.dailyDigest(); } catch (e) { console.error(`Evening summary: ${e.message}`); } this.dailyDeals().catch(e => console.error(`Daily deals: ${e.message}`)); try { this.forecastWatch(); } catch (e) { console.error(`Filament forecast: ${e.message}`); } }, 3600000).unref();
    this.meanings = meanings;
    this.firmware = firmware;
    for (const f of fs.readdirSync(path.join(dataDir, 'files'))) if (f.startsWith('upload-')) fs.rmSync(path.join(dataDir, 'files', f), { force: true }); // cut off by a shutdown
    this.db.run(`UPDATE jobs SET status = 'queued', note = 'The app closed while this was being sent.' WHERE status = 'sending'`);
    this.prefs = { ...PREFS, ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = 'prefs'`)?.value || '{}') };
    this.catalog = new Catalog({ db, ...shops, region: () => this.prefs.region, changed: () => this.changed(), alert: (title, body) => this.emit('alert', 'care', title, body, null), after: () => this.tellDeals() });
    this.scout = new Scout({ db, catalog: this.catalog, region: () => this.prefs.region, changed: () => this.changed(), after: promos => this.tellDeals(promos), ...ai });
    this.firstLook = setTimeout(() => this.scout.lookIfDue(() => this.scoutTargets()), 90000).unref(); // a key that was saved earlier doesn't wait for the next morning
    this.drivers = new Map();
    setTimeout(() => this.fingerprintOld().catch(e => console.error(e.message)), 5000).unref();
    // Spools a printer named "Polymaker PLA" were kept without a brand before 0.55. This is done once.
    if (!this.db.get("SELECT 1 FROM settings WHERE key = 'brandsread'")) { for (const s of this.db.all("SELECT id, name FROM spools WHERE brand = ''")) if (brandIn(s.name)) this.db.run('UPDATE spools SET brand = ? WHERE id = ?', brandIn(s.name), s.id); this.db.run("INSERT INTO settings (key, value) VALUES ('brandsread', '1')"); }
    this.pictureOld();
    this.plugClock = setInterval(() => this.plugTick().catch(e => console.error(`Smart plugs: ${e.message}`)), 30000);
    this.inMotion = new Set();
    this.busy = new Set();
    this.sendProgress = new Map();
    this.preheats = new Map();
    this.preheatMs = preheatMs;
    this.sweepFilms();
    this.openInbox(inboxDir);
    this.downloadsDir = downloadsDir || null;
    // Alerts about a print say who sent it, when someone signed in did.
    this.watcher = new Watcher((...a) => this.emit('alert', ...a), { ...alertOptions, whoFor: id => this.db.get("SELECT who FROM jobs WHERE printer_id = ? AND started IS NOT NULL AND (ended IS NULL OR ended > ?) ORDER BY started DESC LIMIT 1", id, Date.now() - 600000)?.who || '' });
    for (const p of this.db.all('SELECT * FROM printers')) this.attach(p);
    this.learnFirmware();
    this.slicer = slicer || null; this.findSlicers();
    this.startClocks();
  }

  /** Keeps the list of what Bambu's alert codes mean, only for those who have such a printer. */
  learnCodes() { if ([...this.drivers.values()].some(d => d instanceof BambuDriver)) this.meanings?.refresh(); }

  changed() { this.emit('change'); }
  row(table, id, what) {
    const r = this.db.get(`SELECT * FROM ${table} WHERE id = ?`, id ?? 0);
    if (!r) throw new UserError(`That ${what} no longer exists.`, { status: 404 });
    return r;
  }
  printer(id) { return this.row('printers', id, 'printer'); }
  job(id) { return this.row('jobs', id, 'job'); }
  file(id) { const f = this.row('files', id, 'file'); return { ...f, meta: JSON.parse(f.meta) }; }
  driver(id) { this.printer(id); return this.drivers.get(id); }
  filePath(id) { return path.join(this.dir, 'files', String(id)); }
  thumbPath(id, plate) { return path.join(this.dir, 'thumbs', `${id}-${plate}.png`); }

  // ---- printers
  attach(p) {
    const type = MODELS[p.model].driver;
    const d = new (type === 'bambu' ? BambuDriver : MoonrakerDriver)(p, this.driverOptions[type]);
    this.drivers.set(p.id, d);
    if (d.relay) d.relay.onLive = on => this.cameraLight(p.id, on);
    if (type === 'bambu') this.meanings?.refresh();
    let shown = '';
    d.on('status', s => {
      if (s.errors?.length && this.meanings) s.errors = s.errors.map(e => this.meanings.explain(e));
      try { this.hushWatch(p.id, s); } catch (e) { console.error(e); }
      try { for (const e of this.noteErrors(p.id, s.errors || [])) this.helpAfterError(p.id, e); } catch (e) { console.error(e); }
      try { this.logState(p.id, s); this.track(p.id, s); this.watcher.update(p, s); this.plugWatch(p.id, s); this.wledWatch(p.id, s); this.plateWatch(p.id, s); this.dampWatch(p.id, s); this.amsWeigh(p.id, s); this.slotWatch(p.id, s); } catch (e) { console.error(e); }
      const text = JSON.stringify(s);
      if (text !== shown) { shown = text; this.changed(); }
    });
    d.connect();
  }

  detach(id) {
    const d = this.drivers.get(id);
    if (!d) return;
    d.removeAllListeners();
    d.close();
    this.drivers.delete(id);
    this.marks?.delete(id); this.hushed?.delete(id);
    this.watcher.forget(id);
    this.endPreheat(id);
  }

  /** careful: a saved access code is not sent to a new address unless the printer was really found there. */
  /** A friendly name, like "Garage X1C" or "Big Bertha". Only the name changes; the connection stays as it is. */
  renamePrinter(id, name) {
    const p = this.printer(id);
    name = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!name) throw new UserError('Give it a name.');
    if (name.length > 40) throw new UserError('Keep the name to 40 letters or fewer.');
    if (this.db.get('SELECT id FROM printers WHERE name = ? COLLATE NOCASE AND id <> ?', name, p.id)) throw new UserError('Another printer already has that name.', { status: 409 });
    this.db.run('UPDATE printers SET name = ? WHERE id = ?', name, p.id);
    const d = this.drivers.get(p.id); if (d?.cfg) d.cfg.name = name;
    this.changed();
  }
  savePrinter(b, id, careful = false) {
    const old = id ? this.printer(id) : null;
    if (id && this.busy.has(id)) throw new UserError('Wait until the file has finished sending.', { status: 409 });
    const model = old ? old.model : b.model;
    if (!Object.hasOwn(MODELS, model ?? '')) throw new UserError('Choose a printer model.');
    const bambu = MODELS[model].driver === 'bambu';
    const name = text(b.name, 'Name', 40), host = text(b.host, 'IP address', 100);
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host)) throw new UserError('Enter just the IP address, for example 192.168.1.50.');
    const serial = bambu ? text(b.serial, 'Serial number', 40).toUpperCase() : '';
    if (bambu && !/^[A-Z0-9]+$/.test(serial)) throw new UserError('The serial number should only have letters and numbers.');
    const secret = String(b.secret || '').trim() || old?.secret || '';
    if (careful && old?.secret && host !== old.host && !String(b.secret || '').trim() && !this.seenAt?.has(`${serial}@${host}`)) {
      throw new UserError(`The address changed, so enter the ${bambu ? 'access code' : 'API key'} again too.`);
    }
    if (bambu && !secret) throw new UserError('Enter the access code shown on the printer.');
    if (old) {
      this.db.run('UPDATE printers SET name = ?, host = ?, serial = ?, secret = ? WHERE id = ?', name, host, serial, secret, id);
      this.detach(id);
    } else {
      id = Number(this.db.run('INSERT INTO printers (name, model, host, serial, secret) VALUES (?, ?, ?, ?, ?)', name, model, host, serial, secret).lastInsertRowid);
    }
    this.attach(this.printer(id));
    this.changed();
    return id;
  }

  deletePrinter(id) {
    this.printer(id);
    if (this.busy.has(id)) throw new UserError('Wait until the file has finished sending.', { status: 409 });
    this.detach(id);
    this.db.run('DELETE FROM printers WHERE id = ?', id);
    fs.rmSync(this.photoPath(id), { force: true });
    this.changed();
  }

  /** Looks for printers, and says which ones are already here or have changed address. */
  async find() {
    this.finding ??= findPrinters(this.findOptions).finally(() => { this.finding = null; });
    const saved = this.db.all('SELECT id, name, model, host, serial FROM printers');
    const found = await this.finding;
    this.seenAt = new Set(found.map(f => `${f.serial}@${f.host}`));
    return found.map(f => {
      const known = saved.find(p => (f.serial ? p.serial === f.serial : p.model === f.model && p.host === f.host));
      return { ...f, id: known?.id, saved: known?.name, state: !known ? 'new' : known.host === f.host ? 'added' : 'moved' };
    });
  }
  check(id) { return this.driver(id).check(); }

  /** The objects in the running print: from the printer if it lists them, otherwise from the file. */
  objects(id) {
    const st = this.drivers.get(id).status;
    if (!ACTIVE.has(st.state)) return [];
    let list = st.objects;
    if (!list) {
      const j = this.db.get(`SELECT * FROM jobs WHERE printer_id = ? AND status = 'printing' AND file_id IS NOT NULL`, id);
      const plate = j && this.file(j.file_id).meta.plates.find(p => p.index === j.plate);
      list = (plate?.objects || []).map(o => ({ ...o, skipped: st.skipped?.includes(o.id) || false }));
    }
    const count = {}, total = {};
    for (const o of list) total[o.name] = (total[o.name] || 0) + 1;
    return list.map(o => ({ ...o, name: total[o.name] > 1 ? `${o.name} (${count[o.name] = (count[o.name] || 0) + 1})` : o.name }));
  }
  /** Where the objects lie on the plate: the sliced file that shows them, or their outlines in mm from the printer. */
  async pieces(id) {
    if (!this.objects(id).length) throw new UserError('Nothing is printing that has separate objects.', { status: 404 });
    const own = (this.drivers.get(id).outlines || []).filter(o => Array.isArray(o.polygon) && o.polygon.length > 2);
    if (own.length) return { shapes: Object.fromEntries(own.slice(0, 400).map(o => [o.name, o.polygon.slice(0, 500).map(p => [Number(p?.[0]) || 0, Number(p?.[1]) || 0])])) };
    const j = this.db.get("SELECT file_id, plate FROM jobs WHERE printer_id = ? AND status = 'printing' AND file_id IS NOT NULL", id);
    return j && await this.pickPicture(j.file_id, j.plate) ? { file: j.file_id, plate: j.plate } : {};
  }
  /** The slicer's picture of a plate from above, or the one in which each object has its own color. Null if the file has none. */
  async pickPicture(id, plate, top = false) {
    if (this.file(id).meta.kind !== '3mf') return null;
    const name = `Metadata/${top ? 'top' : 'pick'}_${plate}.png`, { data } = await readZip(this.filePath(id), n => n === name, 8e6), png = data.get(name);
    return png?.subarray(1, 4).toString() === 'PNG' ? png : null;
  }
  async skipObjects(id, d, ids) {
    const left = this.objects(id).filter(o => !o.skipped);
    if (!Array.isArray(ids) || !ids.length || !ids.every(x => left.some(o => o.id === x))) throw new UserError('Choose objects that are still printing.');
    if (new Set(ids).size >= left.length) throw new UserError('That is everything that is left. Stop the print instead.');
    await d.skip([...new Set(ids)]);
  }

  // ---- choices that apply to the whole app
  /** With the setting on, the chamber light is switched on while someone watches the camera, and off again after if it was off. */
  cameraLight(id, on) {
    this.litForCamera ??= new Set();
    const d = this.drivers.get(id);
    if (!d?.setLight || !d.status?.online) return;
    if (on && this.prefs.camLight && d.status.light === false) { this.litForCamera.add(id); d.setLight(true).catch(() => this.litForCamera.delete(id)); }
    else if (!on && this.litForCamera.delete(id) && d.status.light === true) d.setLight(false).catch(() => {});
  }
  savePrefs(b) {
    const has = k => Object.hasOwn(b, k), heatOff = Number(b.heatOff ?? this.prefs.heatOff), price = Number(b.price ?? this.prefs.price), next = { ...this.prefs };
    for (const [k, max, what] of [['kwh', 100, 'the electricity price'], ['labor', 10000, 'the price of your time'], ['markup', 1000, 'the markup']]) {
      if (!has(k)) continue;
      next[k] = Number(b[k]);
      if (!(next[k] >= 0 && next[k] <= max)) throw new UserError(`Check ${what}.`);
    }
    if (has('machines')) {
      next.machines = {};
      for (const { id } of this.db.all('SELECT id FROM printers')) {
        const [watts, hourly] = (b.machines?.[id] || [0, 0]).map(Number);
        if (!(watts >= 0 && watts <= 5000 && hourly >= 0 && hourly <= 1000)) throw new UserError("Check the printers' power and cost per hour.");
        if (watts || hourly) next.machines[id] = [watts, hourly];
      }
    }
    if (has('presets')) {
      if (!Array.isArray(b.presets) || b.presets.length > 10) throw new UserError('Ten presets is the most.');
      next.presets = b.presets.map(x => {
        const [name, nozzle, bed] = Array.isArray(x) ? x : [];
        if (!(Number.isInteger(nozzle) && nozzle >= 0 && nozzle <= 350 && Number.isInteger(bed) && bed >= 0 && bed <= 120)) throw new UserError('Check the preset temperatures: up to 350° for the nozzle and 120° for the bed.');
        return [text(name, 'The name of a preset', 20), nozzle, bed];
      });
    }
    if (has('region')) { if (!REGIONS.includes(b.region)) throw new UserError('Choose a region from the list.'); next.region = b.region; }
    if (has('lowSpool')) { next.lowSpool = Number(b.lowSpool); if (!(next.lowSpool >= 0 && next.lowSpool <= 5000)) throw new UserError('Check when a filament counts as low.'); }
    if (has('film')) next.film = !!b.film;
    if (has('camLight')) next.camLight = !!b.camLight;
    if (has('inbox')) { if (!['files', 'shared'].includes(b.inbox)) throw new UserError('Choose what happens to files in the watched folder.'); next.inbox = b.inbox; }
    if (![15, 30, 60, 120].includes(heatOff)) throw new UserError('Choose one of the listed times.');
    if (!(price >= 0 && price <= 10000)) throw new UserError('Check the filament price.');
    this.prefs = { ...next, heatOff, price, currency: String(b.currency ?? this.prefs.currency).trim().slice(0, 4) || '$' };
    this.db.run(`INSERT INTO settings (key, value) VALUES ('prefs', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, JSON.stringify(this.prefs));
    if (has('region')) this.catalog.refreshIfOld(); // other prices
    this.changed();
  }

  /** Every ended print in short form, for the statistics page to add up in the reader's own time zone. */
  stats() {
    const plates = new Map(this.fileList().map(f => [f.id, f.meta.plates])), meta = new Map(this.fileList().map(f => [f.id, f.meta]));
    return this.db.all(`SELECT printer_id, file_id, plate, name, status, started, ended, progress, grams, materials, reason, cost, who, energy, profile, colors FROM jobs
      WHERE ended IS NOT NULL AND status IN ('done', 'failed', 'cancelled', 'unknown') ORDER BY ended`).map(j => {
      const part = j.progress / 100, plan = plates.get(j.file_id)?.find(p => p.index === j.plate)?.filaments;
      // Prints from before this was recorded are worked out from their file, if it is still here.
      const materials = j.materials ? JSON.parse(j.materials) : (plan || []).map(f => [f.type || '', f.grams * part]);
      return { p: j.printer_id, n: j.name, s: j.status, t: j.ended, d: Math.max(0, Math.round((j.ended - (j.started ?? j.ended)) / 1000)), g: j.grams === null ? null : j.grams * part, m: materials, c: this.costOf(j), ...(j.reason && { r: j.reason }), ...(j.who && { w: j.who }), ...(j.energy && { e: j.energy }), ...((j.profile || meta.get(j.file_id)?.profile) && { f: j.profile || meta.get(j.file_id).profile }), ...(j.colors && { k: JSON.parse(j.colors) }) };
    });
  }

  // ---- files
  async addFile(tmpPath, rawName, folder = '', kind = false) {
    const name = String(rawName || '').split(/[\\/]/).pop().trim().slice(-150).replace(/\.(gco|g)$/i, '.gcode');
    let keep = false;
    try {
      if (!/\.(3mf|gcode)$/i.test(name)) throw new UserError(/\.ufp$/i.test(name) ? 'Print Bench can\'t read .ufp files. In Cura, save or send as G-code instead.' : /\.bgcode$/i.test(name) ? 'This is binary G-code. In the slicer, turn off "Binary G-code" in the printer settings and export again.' : 'Add a sliced file (.gcode or .gcode.3mf) or a model (.stl, .3mf, .step or .obj).');
      let parsed;
      try { parsed = await parseFile(tmpPath, name); } catch (e) { if (kind && e instanceof NotSliced) { keep = true; throw e; } throw new UserError(e.message); }
      const id = Number(this.db.run('INSERT INTO files (name, size, added, meta, folder, hash) VALUES (?, ?, ?, ?, ?, ?)',
        name, fs.statSync(tmpPath).size, Date.now(), JSON.stringify(parsed.meta), String(folder || '').trim().slice(0, 40), await hashFile(tmpPath)).lastInsertRowid);
      fs.renameSync(tmpPath, this.filePath(id));
      for (const [plate, png] of Object.entries(parsed.thumbs)) fs.writeFileSync(this.thumbPath(id, plate), png);
      this.files = null;
      this.changed();
      return id;
    } finally { if (!keep) fs.rmSync(tmpPath, { force: true }); }
  }

  deleteFile(id) {
    const f = this.file(id);
    if (this.db.get(`SELECT 1 FROM jobs WHERE file_id = ? AND status IN ('queued', 'sending', 'sent', 'starting', 'printing')`, id) || this.db.get('SELECT 1 FROM waiting WHERE file_id = ? AND approved >= 0', id)) {
      throw new UserError('This file is in a queue or printing. Remove it from the queue first.', { status: 409 });
    }
    const part = this.db.get('SELECT pr.name FROM parts p JOIN projects pr ON pr.id = p.project_id WHERE p.file_id = ? AND pr.closed IS NULL', id);
    if (part) throw new UserError(`This file belongs to the project ${part.name}. Remove it there first.`, { status: 409 });
    this.db.run('DELETE FROM files WHERE id = ?', id);
    this.forgetLayers(id);
    this.files = null;
    fs.rmSync(this.filePath(id), { force: true });
    for (const p of f.meta.plates) fs.rmSync(this.thumbPath(id, p.index), { force: true });
    this.changed();
  }

  // ---- queue
  enqueue({ fileId, printerId, plate, copies = 1, front = false, due = null, part = null, asked = '', friend = null, only = '', orderLine = null }) {
    due = dueOf(due);
    const f = this.file(fileId), p = this.printer(printerId), pl = f.meta.plates.find(x => x.index === plate);
    const model = MODELS[p.model];
    if (!pl) throw new UserError('That plate is not in this file.');
    if (!f.name.toLowerCase().endsWith(model.ext)) throw new UserError(`${model.name} needs a ${model.ext} file.`);
    if (compareModel(p.model, f.meta.printerModel) === 'mismatch') {
      throw new UserError(`This file was sliced for ${f.meta.printerModel}, not ${model.name}. Slice it again for this printer.`);
    }
    if (!Number.isInteger(copies) || copies < 1 || copies > 50) throw new UserError('Choose between 1 and 50 copies.');
    let last, pos = front ? this.db.get('SELECT COALESCE(MIN(position), 1) - 2 AS m FROM jobs WHERE printer_id = ?', printerId).m
      : this.db.get('SELECT COALESCE(MAX(position), 0) AS m FROM jobs WHERE printer_id = ?', printerId).m;
    for (let i = 0; i < copies; i++) {
      last = this.db.run(`INSERT INTO jobs (printer_id, file_id, name, plate, status, position, created, grams, due, part_id, asked, friend_id, only, order_line) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        printerId, fileId, baseName(f.name), plate, ++pos, Date.now(), pl.grams * this.shareOf(only, pl), due, part, asked, friend, only, orderLine);
    }
    this.changed();
    return Number(last.lastInsertRowid);
  }

  removeJob(id) {
    const j = this.job(id);
    if (['sending', 'starting', 'printing'].includes(j.status)) throw new UserError('This job is running. Stop the print instead.', { status: 409 });
    this.db.run('DELETE FROM jobs WHERE id = ?', id);
    this.forgetFilm(id);
    this.changed();
  }

  moveJob(id, dir) {
    const j = this.job(id), up = dir < 0;
    const other = this.db.get(`SELECT * FROM jobs WHERE printer_id = ? AND status = 'queued' AND position ${up ? '<' : '>'} ?
      ORDER BY position ${up ? 'DESC' : 'ASC'} LIMIT 1`, j.printer_id, j.position);
    if (j.status !== 'queued' || !other) return;
    this.db.run('UPDATE jobs SET position = ? WHERE id = ?', other.position, j.id);
    this.db.run('UPDATE jobs SET position = ? WHERE id = ?', j.position, other.id);
    this.changed();
  }

  checkReady(p, st) {
    if (!st.online) throw new UserError(`${p.name} is offline.`, { status: 409 });
    if (!READY.has(st.state)) throw new UserError(`${p.name} is not ready for a new print.`, { status: 409 });
    if (st.working) throw new UserError(`${p.name} is busy: ${st.doing.toLowerCase()}. Wait until it is done.`, { status: 409 });
    if (this.db.get(`SELECT 1 FROM jobs WHERE printer_id = ? AND status IN ('starting', 'printing')`, p.id)) {
      throw new UserError(`${p.name} is still busy with another job.`, { status: 409 });
    }
  }

  checkMapping(plate, mapping, slots, confirmed, required) {
    const clean = {}, wrong = [];
    for (const f of plate.filaments) {
      const slot = slots.find(s => s.id === mapping?.[f.id]);
      if (!slot) {
        if (required) throw new UserError(`Choose where ${f.type || 'filament'} ${f.id} comes from.`);
        continue;
      }
      clean[f.id] = slot.id;
      if (!required) continue;
      // The external spool holder can't sense filament, so an unnamed one is allowed there after a check.
      if (!slot.type && !(slot.id >= 247) && !slot.unknown) throw new UserError(`${slot.label} is empty. Load filament or choose another.`);
      if (family(slot.type) !== family(f.type) && !confirmed.has('material')) {
        wrong.push(`Filament ${f.id} was sliced for ${f.type || 'an unknown material'}, but ${slot.label} has ${slot.type || 'an unknown material'}.`);
      }
    }
    if (wrong.length) throw new UserError(wrong.join(' '), { status: 409, confirm: 'material' });
    return clean;
  }

  /** Everything that must be right before a job may start. Throws at the first thing that isn't. */
  checkStart(id, { mapping, confirm = [], sendOnly = false }) {
    const ask = (message, name) => { throw new UserError(message, { status: 409, confirm: name }); };
    const j = this.job(id), p = this.printer(j.printer_id), d = this.drivers.get(p.id), model = MODELS[p.model], confirmed = new Set(confirm);
    if (!['queued', 'sent'].includes(j.status) || !j.file_id) throw new UserError('This job was already started.', { status: 409 });
    if (this.busy.has(p.id)) throw new UserError('A file is already being sent to this printer.', { status: 409 });
    if (p.is_out) throw new UserError(`${p.name} is out of service. Put it back in service first.`, { status: 409 });
    const held = this.heldOf(p);
    if (held && held.by.toLowerCase() !== String(j.who || '').toLowerCase() && !confirmed.has('held')) ask(`${p.name} is reserved for ${held.by} until ${new Date(held.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Only continue if that is fine with them.`, 'held');
    const f = this.file(j.file_id), plate = f.meta.plates.find(x => x.index === j.plate), st = d.status;
    const fit = compareModel(p.model, f.meta.printerModel);
    if (fit === 'mismatch') throw new UserError(`This file was sliced for ${f.meta.printerModel}.`);
    if (fit === 'unknown' && !confirmed.has('model')) ask(f.meta.machine ? `This file was sliced for a printer called "${f.meta.machine}". Only continue if that is your ${model.name}.` : `The file does not say which printer it was sliced for. Only continue if it was ${model.name}.`, 'model');
    const go = model.remoteStart && !sendOnly; // or only send the file, to start it on the printer's screen
    if (go) {
      this.checkReady(p, st);
      if (st.controlLocked) throw new UserError('Turn on Developer Mode on the printer first. It is refusing commands from other software.', { status: 409 });
      if (isOther(p.model, d.product)) throw new UserError(`This was added as a ${model.name}, but the printer says it is a ${d.product}. Remove it and add it again with the right model.`, { status: 409 });
      if (!confirmed.has('bed')) ask('Check that the bed is empty first.', 'bed');
      if (st.nozzleDiameter && plate.nozzle && st.nozzleDiameter !== plate.nozzle && !confirmed.has('nozzle')) {
        ask(`The file was sliced for a ${plate.nozzle} mm nozzle, but the printer has ${st.nozzleDiameter} mm.`, 'nozzle');
      }
      if (!plate.filaments.length && !confirmed.has('filament')) ask('The file does not list its filaments. It will print from the first filament slot.', 'filament');
    } else if (!st.online) throw new UserError(`${p.name} is offline.`, { status: 409 });
    if (st.noStick) throw new UserError(`${p.name} has no ${p.model === 'x1c' ? 'memory card' : 'USB stick'} in it. It can only take files over the network with one. Put one in, then try again.`, { status: 409 });
    const slots = st.slots || [];
    const clean = this.checkMapping(plate, mapping, slots, confirmed, go);
    if (go && !confirmed.has('spool')) {
      const need = {};
      for (const x of plate.filaments) need[clean[x.id]] = (need[clean[x.id]] || 0) + (x.grams || 0);
      const short = this.db.all('SELECT * FROM spools WHERE printer_id = ?', p.id).filter(s => need[s.slot] > s.remaining)
        .map(s => `${s.name} has about ${Math.round(s.remaining)} g left, but this print needs ${Math.ceil(need[s.slot])} g.`);
      if (short.length) ask(short.join(' '), 'spool');
    }
    if (go && !confirmed.has('hardened')) { const soft = this.softNozzle(p, plate, clean); if (soft) ask(soft, 'hardened'); }
    if (go && !plate.filaments.length) clean[1] = slots[0]?.id ?? 0;
    return { j, p, d, f, model, clean, go };
  }

  /** The nozzle check on its own, so that its answer shows before anything is sent. */
  async checkNozzles(id, choices) {
    const { j, d, f, model, clean, go } = this.checkStart(id, choices);
    if (go && model.nozzles) try { d.checkPlan(await startPlan(this.filePath(f.id), j.plate), clean); } catch (e) { throw new UserError(e.message, { status: 409 }); }
  }

  /** Checks now, then sends (and for models with remote start, starts) the job. Throws at once if a check fails. */
  startJob(id, choices) {
    const { j, p, d, f, clean, go } = this.checkStart(id, choices), options = printOptions(choices.options);

    const stem = baseName(f.name).normalize('NFKD').replace(/[^A-Za-z0-9._ -]/g, '').trim().replace(/\s+/g, '_').replace(/^[._-]+/, '').slice(0, 60) || 'print';
    const remoteName = `${stem}-${f.id}${f.meta.plates.length > 1 && go ? `p${j.plate}` : ''}${f.meta.kind === '3mf' ? '.gcode.3mf' : '.gcode'}`;
    this.db.run(`UPDATE jobs SET status = 'sending', mapping = ?, remote_name = ?, note = '', start_at = NULL, start_with = '' WHERE id = ?`, JSON.stringify(clean), remoteName, id);
    this.busy.add(p.id);
    this.sendProgress.set(id, 0);
    this.changed();
    return this.deliver(j, p, d, f, clean, remoteName, go, options).finally(() => {
      this.busy.delete(p.id);
      this.sendProgress.delete(id);
      this.changed();
    });
  }

  async deliver(j, p, d, f, mapping, remoteName, go, options = {}) {
    const model = MODELS[p.model];
    try {
      const plan = go && model.nozzles ? await startPlan(this.filePath(f.id), j.plate) : null;
      if (plan) d.checkPlan(plan, mapping);
      await d.upload(this.filePath(f.id), remoteName, f.size, frac => { this.sendProgress.set(j.id, Math.min(1, frac)); this.changed(); });
      if (!go) { this.db.run(`UPDATE jobs SET status = 'sent' WHERE id = ?`, j.id); return; }
      await this.waitTurn(j.id); // with staggered starts, after the printer before it has heated
      this.checkReady(p, d.status); // someone may have started a print at the printer meanwhile
      this.db.run(`UPDATE jobs SET status = 'starting', started = ? WHERE id = ?`, Date.now(), j.id);
      await this.beforeStart(p.id);
      await d.start({ remoteName, plate: j.plate, mapping, filamentCount: Math.max(1, f.meta.filamentCount), plan, options });
    } catch (e) {
      if (e instanceof NotStarted) { this.db.run(`UPDATE jobs SET status = 'sent', started = NULL, note = ? WHERE id = ? AND status = 'starting'`, e.message, j.id); return; }
      // If the printer has already begun, tracking has moved the job on and must win.
      this.db.run(`UPDATE jobs SET status = 'queued', started = NULL, note = ? WHERE id = ? AND status IN ('sending', 'starting')`, e.message, j.id);
    }
  }

  // ---- following prints, however they were started
  track(pid, st) {
    if (!st.online) return;
    const now = Date.now(), name = baseName(st.jobName);
    const mine = j => baseName(j.remote_name || j.name) === name;
    let cur = this.db.get(`SELECT * FROM jobs WHERE printer_id = ? AND status IN ('starting', 'printing') ORDER BY id DESC LIMIT 1`, pid);

    if (cur?.status === 'starting' && !(ACTIVE.has(st.state) && mine(cur))) {
      // Until it reports this job, the printer is still showing the previous one.
      if (now - cur.started > START_WAIT_MS) {
        this.db.run(`UPDATE jobs SET status = 'queued', started = NULL, note = 'The printer never reported that this print started. Check its screen.' WHERE id = ?`, cur.id);
      }
      return;
    }
    if (ACTIVE.has(st.state)) {
      if (!name) return;
      if (cur?.status === 'printing' && !mine(cur)) { this.finish(cur, 'unknown', cur.progress); cur = null; }
      cur ??= this.db.all(`SELECT * FROM jobs WHERE printer_id = ? AND status = 'sent' ORDER BY position`, pid).find(mine);
      if (!cur) {
        this.db.run(`INSERT INTO jobs (printer_id, name, remote_name, status, created, started, progress, grams, note)
          VALUES (?, ?, ?, 'printing', ?, ?, ?, ?, 'Started outside this app')`, pid, name, st.jobName, now, now, st.progress, st.fileUse?.grams ?? null);
      } else if (cur.status !== 'printing') {
        this.db.run(`UPDATE jobs SET status = 'printing', started = ?, progress = ? WHERE id = ?`, now, st.progress, cur.id);
      } else if (cur.progress !== st.progress) {
        this.feedWatch(cur, st);
        this.db.run('UPDATE jobs SET progress = ? WHERE id = ?', st.progress, cur.id);
      }
    } else if (cur && READY.has(st.state)) {
      const same = !name || mine(cur);
      let result = 'unknown';
      if (same && st.state === 'finished') result = 'done';
      else if (cur.stopping || (same && st.state === 'cancelled')) result = 'cancelled';
      else if (same && st.state === 'failed') result = 'failed';
      this.finish(cur, result, result === 'done' ? 100 : cur.progress);
    }
  }

  finish(j, status, progress) {
    const now = Date.now(), plate = this.plateOfJob(j), mapping = JSON.parse(j.mapping || '{}');
    const uses = this.usesOf(j, progress, plate, mapping).map(u => ({ ...u, spool: this.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = ?', j.printer_id, u.slot) }));
    // What the printer said when it ended, explained, so a failure can be looked at later.
    const said = status === 'done' ? '' : (this.drivers.get(j.printer_id)?.status.errors || []).join(' ').slice(0, 600);
    const wh = this.takeEnergy(j.printer_id) ?? undefined;
    this.db.run('UPDATE jobs SET status = ?, progress = ?, ended = ?, cost = ?, errors = ?, energy = ? WHERE id = ?', status, progress, now, this.costAtEnd(j, (now - (j.started ?? now)) / 1000, (j.grams || 0) * progress / 100, uses, wh), said, wh ?? null, j.id);
    // The last picture comes first, so the AI can look at it.
    this.endFilm(j).catch(e => console.error(`A timelapse could not be saved: ${e.message}`)).finally(() => { if (status === 'failed' && !this.closed) this.adviseAfterFailure(j.id); });
    // Kept with the print, so statistics stay right after the file is deleted.
    const use = list => this.db.run('UPDATE jobs SET materials = ? WHERE id = ?', JSON.stringify(list), j.id);
    if (!j.file_id) {
      const known = this.drivers.get(j.printer_id)?.status.fileUse;
      if (uses.length) use(uses.map(u => [u.spool?.material || known?.type || '', u.grams]));
      else if (j.grams && known?.grams === j.grams) use([[known.type, j.grams * progress / 100]]);
    } else use((plate?.filaments || []).map(f => [f.type || '', f.grams * progress / 100]));
    const slots = this.drivers.get(j.printer_id)?.status.slots || [], colors = [...new Set(uses.map(u => u.spool?.color || slots.find(s => s.id === u.slot)?.color).filter(Boolean))];
    this.db.run('UPDATE jobs SET profile = ?, colors = ? WHERE id = ?', j.file_id ? this.file(j.file_id).meta.profile || '' : '', colors.length ? JSON.stringify(colors) : '', j.id);
    this.noteWear(j, uses, progress, j.started ? (now - j.started) / 3600000 : 0).catch(e => console.error(`Nozzle wear: ${e.message}`));
    if (j.only && status === 'failed') this.piecesAgain(j);
    if (j.order_line && status === 'done') this.orderDone(j.order_line);
    this.spoolmanUse(j, uses, status).catch(e => console.error(`Spoolman: ${e.message}`));
    for (const u of uses) {
      this.db.run('UPDATE spools SET remaining = MAX(0, remaining - ?) WHERE printer_id = ? AND slot = ?', u.grams, j.printer_id, u.slot);
      // What the filament cost: from what the spool cost, otherwise from the price per kilogram in Setup.
      const cost = u.spool?.price > 0 && u.spool.total > 0 ? u.grams / u.spool.total * u.spool.price : this.prefs.price > 0 ? u.grams / 1000 * this.prefs.price : null;
      if (u.spool && u.grams > 0) this.db.run('INSERT INTO uses (at, spool_id, brand, name, material, color, grams, printer_id, job_id, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', now, u.spool.id, u.spool.brand, u.spool.name, u.spool.material, u.spool.color, u.grams, j.printer_id, j.id, cost === null ? null : Math.round(cost * 100) / 100);
    }
  }

  /** The plate a job prints, with the weight of just the pieces that are wanted from it. */
  plateOfJob(j) {
    const plate = j.file_id && this.file(j.file_id).meta.plates.find(p => p.index === j.plate), part = this.shareOf(j.only, plate);
    return part < 1 ? { ...plate, filaments: plate.filaments.map(f => ({ ...f, grams: f.grams * part })) } : plate;
  }
  /** Two nozzles: the file says which side each filament went through. */
  async noteWear(j, uses, progress, hours) {
    const p = this.printer(j.printer_id);
    if (j.file_id && MODELS[p.model].nozzles && uses.length) {
      const plan = await startPlan(this.filePath(j.file_id), j.plate).catch(() => null);
      if (this.closed) return;
      uses = uses.map(u => { const g = plan?.filaments.find(f => f.id === u.id)?.groups || []; return { ...u, side: plan?.nozzles.find(n => g.includes(n.id))?.side }; });
    }
    this.wearNozzles({ ...j, progress }, uses, hours);
    this.changed();
  }

  /**
   * What a print took from each slot by the given percent. Started here: the file's weight per filament, in the slots it was sent to.
   * Started elsewhere: the weight the printer gave for the file, shared out by which slot was feeding while it went.
   */
  usesOf(j, progress, plate, mapping) {
    if (plate) return (plate.filaments || []).filter(f => mapping[f.id] !== undefined).map(f => ({ grams: f.grams * progress / 100, slot: mapping[f.id], id: f.id, type: f.type }));
    const feed = JSON.parse(j.feed || '{}'), all = Object.values(feed).reduce((a, b) => a + b, 0);
    if (!(j.grams > 0) || !(all > 0)) return [];
    return Object.entries(feed).map(([slot, part]) => ({ grams: j.grams * progress / 100 * part / all, slot: Number(slot) })).filter(u => u.grams > 0);
  }
  /** For a print started elsewhere: the slot (or head) feeding now gets the percent just printed. */
  feedWatch(j, st) {
    if (j.file_id || !(st.progress > j.progress)) return;
    const loaded = (st.slots || []).filter(s => s.loaded).map(s => s.id);
    const now = Number.isInteger(st.tool) && (st.slots || []).some(s => s.id === st.tool) ? [st.tool] : loaded;
    if (!now.length) return;
    const feed = JSON.parse(j.feed || '{}'), step = (st.progress - j.progress) / now.length;
    for (const s of now) feed[s] = Math.round(((feed[s] || 0) + step) * 100) / 100;
    this.db.run('UPDATE jobs SET feed = ? WHERE id = ?', JSON.stringify(feed), j.id);
  }
  /** What each spool in a printer has used so far in the print going on now, so its weight can be shown going down. */
  liveUse() {
    const out = {};
    for (const j of this.db.all("SELECT * FROM jobs WHERE status = 'printing'")) {
      let plate = null;
      try { plate = this.plateOfJob(j); } catch { continue; }
      for (const u of this.usesOf(j, j.progress, plate, JSON.parse(j.mapping || '{}'))) out[`${j.printer_id}:${u.slot}`] = (out[`${j.printer_id}:${u.slot}`] || 0) + u.grams;
    }
    return out;
  }
  /**
   * A Bambu Lab spool with its tag tells the AMS how full it is. Between prints, when that says less than Print Bench thinks,
   * the AMS is believed: something was printed that Print Bench didn't know the weight of. It never adds weight back.
   */
  amsWeigh(pid, st) {
    if (ACTIVE.has(st.state) || !Array.isArray(st.slots)) return;
    for (const x of st.slots) {
      if (!x.tagged || !Number.isFinite(x.remain) || x.remain < 0 || x.remain > 100) continue;
      const s = this.db.get('SELECT id, total, remaining FROM spools WHERE printer_id = ? AND slot = ?', pid, x.id);
      if (!s || (x.size > 0 && Math.abs(x.size - s.total) > 1)) continue;
      // The AMS gives whole percent, rounded down: anything up to the next percent agrees with it.
      if (s.remaining > s.total * Math.min(100, x.remain + 1) / 100 + 0.5) {
        this.db.run('UPDATE spools SET remaining = ? WHERE id = ?', Math.round(s.total * (x.remain + 0.5) / 100), s.id);
        this.changed();
      }
    }
  }

  // ---- filament
  saveSpool(b, id) {
    const name = text(b.name, 'Name', 60), material = text(b.material, 'Material', 20).toUpperCase();
    const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color.toUpperCase() : '#888888';
    const total = Number(b.total), remaining = Number(b.remaining);
    if (!(total > 0 && total <= 20000) || !(remaining >= 0 && remaining <= total)) {
      throw new UserError('Check the weights: what is left cannot be more than the full spool.');
    }
    const brand = String(b.brand || '').trim().slice(0, 40) || (id ? '' : brandIn(name)), empty = Number(b.empty) || 0;
    if (empty < 0 || empty > 20000) throw new UserError('Check the weight of the empty spool.');
    const price = Number(b.price) || 0;
    if (price < 0 || price > 10000) throw new UserError('Check what the spool cost.');
    const temp = v => (/^\d{1,3}(-\d{1,3})?$/.test(v) ? v : '');
    if (id) this.row('spools', id, 'spool');
    const slot = b.printerId && Number.isInteger(b.slot) ? b.slot : null;
    const pid = slot === null ? null : this.printer(b.printerId).id;
    if (slot !== null) this.db.run('UPDATE spools SET printer_id = NULL, slot = NULL WHERE printer_id = ? AND slot = ?', pid, slot);
    const v = [name, material, color, total, remaining, pid, slot, brand, empty, temp(b.nozzle), temp(b.bed), price, String(b.place || '').trim().slice(0, 40), String(b.note || '').trim().slice(0, 200)];
    if (id) this.db.run('UPDATE spools SET name = ?, material = ?, color = ?, total = ?, remaining = ?, printer_id = ?, slot = ?, brand = ?, empty = ?, nozzle = ?, bed = ?, price = ?, place = ?, note = ? WHERE id = ?', ...v, id);
    else id = Number(this.db.run('INSERT INTO spools (name, material, color, total, remaining, printer_id, slot, brand, empty, nozzle, bed, price, place, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ...v).lastInsertRowid), b.sealed === true && slot === null && this.db.run('UPDATE spools SET sealed = 1 WHERE id = ?', id);
    // Put in a slot that holds a tagged Bambu Lab spool: from now on it is known by that tag, wherever it goes.
    const uuid = slot !== null && this.drivers.get(pid)?.status.slots?.find(x => x.id === slot)?.uuid;
    if (uuid) { this.db.run("UPDATE spools SET tag = '' WHERE tag = ? AND id <> ?", uuid, id); this.db.run('UPDATE spools SET tag = ? WHERE id = ?', uuid, id); }
    this.changed();
  }
  /** The same spool several times, for a box of them. Only the first can be in a printer. */
  addSpools(b) {
    const n = b.count === undefined ? 1 : b.count;
    if (!Number.isInteger(n) || n < 1 || n > 20) throw new UserError('Add between 1 and 20 spools at a time.');
    // A new Bambu Lab or Polymaker spool without a price takes the shop's price, when it is in your currency.
    if (!(Number(b.price) > 0) && b.brand) {
      const g = this.catalog.like({ brand: b.brand, name: b.name || '', material: b.material || '', color: b.color || '', total: Number(b.total) || 1000 }), sign = { USD: '$', CAD: '$', AUD: '$', EUR: '€', GBP: '£' };
      if (g && g.size === (Number(b.total) || 1000) && (sign[g.currency] === this.prefs.currency || g.currency === this.prefs.currency)) b = { ...b, price: g.price };
    }
    for (let i = 0; i < n; i++) this.saveSpool(i ? { ...b, printerId: null, slot: null } : b);
  }
  /**
   * What a scale says, less the empty spool, is what is left. During a print the part already used comes off when it ends,
   * so it is added back here and not counted twice.
   */
  weighSpool(id, scale, empty) {
    const s = this.row('spools', id, 'spool'), w = Number(scale), e = empty === undefined || empty === '' ? s.empty : Number(empty);
    if (!(w > 0 && w <= 25000)) throw new UserError('Type what the scale shows, in grams.');
    if (!(e >= 0 && e < w)) throw new UserError(e >= w ? 'The scale shows no more than the empty spool weighs. Check both weights.' : 'Check the weight of the empty spool.');
    const using = this.liveUse()[`${s.printer_id}:${s.slot}`] || 0;
    this.db.run('UPDATE spools SET remaining = ?, empty = ? WHERE id = ?', Math.round(Math.min(s.total, w - e + using) * 10) / 10, e, id);
    this.changed();
  }
  /** Notes the day a spool was dried, or clears it. */
  driedSpool(id, done) { this.row('spools', id, 'spool'); this.db.run(`UPDATE spools SET dried = ?${done ? `, air = 0, air_at = ${Date.now()}` : ''} WHERE id = ?`, done ? Date.now() : null, id); this.changed(); }
  deleteSpool(id) { this.db.run('DELETE FROM spools WHERE id = ?', id); this.changed(); }

  /** Files change rarely, so the list is kept rather than rebuilt for every printer report. */
  fileList() {
    return this.files ??= this.db.all('SELECT * FROM files ORDER BY added DESC, id DESC').map(({ made: _, ...f }) => {
      const meta = JSON.parse(f.meta);
      for (const p of meta.plates) p.thumb = fs.existsSync(this.thumbPath(f.id, p.index));
      return { ...f, meta };
    });
  }

  // ---- everything the dashboard shows. Access codes are never included.
  snapshot() {
    const live = `'queued', 'sending', 'sent', 'starting', 'printing'`;
    return {
      notice: this.notice,
      prefs: this.prefs,
      models: Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { name: m.name, remoteStart: m.remoteStart, nozzles: !!m.nozzles, ext: m.ext, bambu: m.driver === 'bambu' }])),
      printers: this.db.all('SELECT id, name, model, host, serial, is_out, out_note, tags, photo, plate, held_by, held_until, held_note FROM printers ORDER BY id').map(({ held_by, held_until, held_note, ...p }) => {
        const d = this.drivers.get(p.id);
        return { ...p, held: this.heldOf({ held_by, held_until, held_note }), watch: this.watchOf(p.id), eye: this.eyeOf(p.id), clear: this.clearOf(p.id), checks: { ...this.checkOf(p.id), said: this.checkNotes?.get(p.id)?.text || '' }, pace: this.paceOf(p.id), tags: p.tags ? p.tags.split(',') : [], status: this.shownStatus(p.id, this.worksOn(p.id, 'light') ? d.status : { ...d.status, light: null }), since: this.since(p.id), objects: this.worksOn(p.id, 'skip') ? this.objects(p.id) : [], max: MODELS[p.model].max, update: this.firmware?.of(p.model) || null, plug: this.plugView(p.id), wled: this.wledOf(p.id) };
      }),
      jobs: this.db.all(`SELECT * FROM jobs WHERE status IN (${live}) ORDER BY position, id`)
        .map(({ start_with: _, passport: __, ...j }) => ({ ...j, mapping: JSON.parse(j.mapping), sendProgress: this.sendProgress.get(j.id) ?? null })),
      files: this.fileList(),
      ...this.workshopView(),
      projects: this.projectList(),
      shapes: this.shapeList(),
      inbox: this.inboxView(),
      downloads: this.downloadsView(),
      spoolman: this.spoolmanView(),
      detect: this.detectView(), stagger: this.staggerConf(), cheap: this.cheapView(), day: this.dayConf(), nozzles: this.nozzleList(), codes: this.codeList(), forecast: this.forecastList(),
      desktops: this.desktopView(),
      checkSteps: this.checkView(), update: this.updateView(), drying: this.dryView(), trials: this.trialView(),
      everywhere: this.everyView(), eyes: this.eyeView(), tunes: this.tuneView(), designs: this.designView(), orders: this.orderBrief(),
      slices: this.sliceView(), sliceModels: this.sliceModels(), recipes: this.recipeView(),
      stock: this.db.all('SELECT * FROM stock ORDER BY name'),
      wants: this.wantList(), spend: this.spendView(),
      goods: this.catalog.view(),
      ai: { ...this.scout.view(), advising: [...this.advising || []] },
      uses: this.db.all('SELECT name, material, color, SUM(grams) AS grams, SUM(cost) AS cost, MIN(at) AS since FROM uses WHERE at > ? GROUP BY name, material, color', Date.now() - 30 * 864e5),
      buttons: this.db.all('SELECT id, name, model FROM buttons ORDER BY name'),
      follow: this.followConf(), swaps: this.swapView(),
      spools: (live => this.db.all('SELECT * FROM spools ORDER BY name').map(({ air: _, air_at: __, ...s }) => (live[`${s.printer_id}:${s.slot}`] > 0 ? { ...s, using: Math.round(live[`${s.printer_id}:${s.slot}`] * 10) / 10 } : s)))(this.liveUse()),
      history: this.db.all(`SELECT j.*, p.name AS printer, (SELECT COUNT(*) FROM advice a WHERE a.job_id = j.id) AS advised FROM jobs j JOIN printers p ON p.id = j.printer_id
        WHERE j.status NOT IN (${live}) ORDER BY j.ended DESC LIMIT 200`).map(({ start_with: _, passport: __, ...j }) => ({ ...j, cost: this.costOf(j) })),
    };
  }

  /** Takes a spool out of its slot, or puts it into another. */
  placeSpool(id, b) {
    const s = this.row('spools', id, 'spool'), slot = b.printerId && Number.isInteger(b.slot) ? b.slot : null, pid = slot === null ? null : this.printer(b.printerId).id;
    if (pid !== null && !this.drivers.get(pid).status.slots?.some(x => x.id === slot)) throw new UserError('That printer has no such slot.');
    if (pid !== null) this.db.run('UPDATE spools SET printer_id = NULL, slot = NULL WHERE printer_id = ? AND slot = ?', pid, slot);
    this.db.run('UPDATE spools SET printer_id = ?, slot = ?, place = ? WHERE id = ?', pid, slot, b.place === undefined ? s.place : String(b.place).trim().slice(0, 40), id);
    this.changed();
  }

  close() { this.closed = true; clearInterval(this.plugClock); clearTimeout(this.firstLook); for (const t of this.turns || []) clearTimeout(t); this.catalog.close(); for (const id of [...this.desks?.keys() || []]) this.dropDesktop(id); clearInterval(this.copies); this.stopClocks(); this.watcher.close(); for (const id of [...this.drivers.keys()]) this.detach(id); this.db.close(); }
}

Object.assign(Manager.prototype, foryou, slicefix, dismiss, boxes, own, shelf, fixer, ideas, plates, digest, controls, workshop, activity, projects, films, previews, slicers, shapes, slicing, klipper, inbox, downloads, desktops, tapes, updates, stock, wants, audit, deals, coach, friends, plugs, wled, worldImports, spoolman, system, assistant, detect, pace, autoprint, loaded, brief, nozzles, codes, power, cleanup, forecast, quotes, advisor, day, passport, oracle, askai, everywhere, tunes, designs, eyes, orders, clearbed, checks, updater, waste, drying, learn);
