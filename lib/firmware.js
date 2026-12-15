// Firmware: what is installed, what is newest, and the two official ways to update. A printer in LAN Only mode is not told
// about new versions, so the newest one is read from Bambu's public release notes about once a day. Nothing about your printers is sent.
// Print Bench never downloads or changes firmware itself: the printer does that, or you bring Bambu's own file and it is passed on as it is.
import fs from 'node:fs';
import { MODELS } from './models.js';
import { UserError } from './errors.js';
import { saveTo } from './save.js';

const NOTES = {
  x1c: 'https://wiki.bambulab.com/en/x1/manual/X1-X1C-firmware-release-history',
  h2c: 'https://wiki.bambulab.com/en/h2c/manual/h2c-firmware-release-history',
  h3c: 'https://wiki.bambulab.com/en/h3c/manual/firmware-release-history',
};
export const DOWNLOADS = 'https://bambulab.com/en/support/firmware-download/all';
const DAY = 86400000, HOUR = 3600000, VERSION = /\b(\d{2}\.\d{2}\.\d{2}\.\d{2})\b/g;
const NAMES = /(?:^|[^a-z0-9])(x1c|x1e|x1|x2d|p1p|p1s|p1|p2s|a1mini|a1m|a1|a2l|h2dpro|h2d|h2s|h2c|h3c|h3d|h3s|u1)(?=$|[^a-z0-9])/gi;

/** -1, 0 or 1, for versions written 01.02.03.04. */
export const compare = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1; return 0; };

/** The newest version named in a heading of the release notes. */
export function newest(html) {
  const found = [...String(html).matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)].map(m => m[1].replace(/<[^>]*>/g, ' ')).filter(t => !/beta|\bams\b|accessor/i.test(t)).flatMap(t => [...t.matchAll(VERSION)].map(v => v[1]));
  return found.sort(compare).at(-1) || '';
}

export class Firmware {
  constructor(file, { get = fetch, now = Date.now } = {}) {
    Object.assign(this, { file, get, now, latest: {}, tried: {} });
    try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); if (v && typeof v === 'object') this.latest = v; } catch { /* not read yet */ }
  }
  /** Reads the notes of the models in use when they are older than a day. Returns whether anything changed. */
  async refresh(models) {
    let changed = false;
    for (const m of new Set(models)) {
      if (!NOTES[m] || this.now() - (this.latest[m]?.at || 0) < DAY || this.now() - (this.tried[m] || 0) < HOUR) continue;
      this.tried[m] = this.now();
      try {
        const r = await this.get(NOTES[m], { signal: AbortSignal.timeout(20000) }), version = r.ok ? newest(await r.text()) : '';
        if (!version) continue;
        changed ||= this.latest[m]?.version !== version;
        this.latest[m] = { version, at: this.now() };
        saveTo(this.file, JSON.stringify(this.latest));
      } catch { /* offline: tried again in an hour */ }
    }
    return changed;
  }
  of(model) { return NOTES[model] ? { latest: /^[\d.]{11}$/.test(this.latest[model]?.version) ? this.latest[model].version : '', notes: NOTES[model], downloads: DOWNLOADS } : null; }
}

const late = t => new UserError(t, { status: 409 });
export const updates = {
  learnFirmware() { this.firmware?.refresh(this.db.all('SELECT model FROM printers').map(p => p.model)).then(c => { if (c && !this.closed) this.changed(); }); },
  readyToUpdate(id) {
    const p = this.printer(id), d = this.drivers.get(id);
    if (!d.install) throw new UserError('Update this printer on its own screen.');
    if (!d.status.online) throw late(`${p.name} is offline.`);
    this.mustBeIdle(id, d.status);
    if (d.status.controlLocked) throw late('Turn on Developer Mode on the printer first. It is refusing commands from other software.');
    return { p, d };
  },
  /** Tells the printer to go ahead with an update it is offering itself. */
  async installUpdate(id, sure) {
    const { p, d } = this.readyToUpdate(id);
    if (!d.status.updateReady) throw late(`${p.name} is not offering an update. Put Bambu's update file on its USB stick instead.`);
    if (sure !== 'update') throw new UserError('Confirm the update first.', { status: 409, confirm: 'update' });
    this.endPreheat(id);
    await d.install();
  },
  /** Passes Bambu's own update file on to the stick in the printer, unchanged. Installing it is then done on the printer's screen. */
  async sendUpdate(id, tmp, name) {
    const { p, d } = this.readyToUpdate(id), model = MODELS[p.model];
    name = String(name || '');
    if (!/^[\w .()+-]{4,120}\.(zip|bin|sig)$/i.test(name) || name.startsWith('.')) throw new UserError("Choose the update file as you downloaded it from Bambu. Don't rename or unpack it.");
    const named = [...name.toLowerCase().replaceAll('_', '-').matchAll(NAMES)].map(m => m[1]), mine = p.model === 'x1c' ? ['x1c', 'x1'] : [p.model];
    if (named.length && !named.some(n => mine.includes(n))) throw new UserError(`That file looks like it is for another printer (${named[0].toUpperCase()}). ${p.name} is a ${model.name}.`);
    if (!named.length) throw new UserError(`That file's name does not say it is for a ${model.name}. Copy it to the stick yourself if you are sure.`);
    const { size } = fs.statSync(tmp), head = Buffer.alloc(4), f = fs.openSync(tmp, 'r');
    try { fs.readSync(f, head, 0, 4, 0); } finally { fs.closeSync(f); }
    if (size < 1e5 || (/\.zip$/i.test(name) && head.readUInt32LE(0) !== 0x04034b50)) throw new UserError('That file is incomplete or is not an update. Download it again.');
    if (d.status.noStick) throw late(`${p.name} has no ${p.model === 'x1c' ? 'memory card' : 'USB stick'} in it. Put one in, then try again.`);
    if ((this.taping ??= new Set()).has(id)) throw late(`${p.name} is busy with another file. Try again in a moment.`);
    this.busy.add(id); this.changed();
    try { await d.upload(tmp, name, size); } catch (e) { throw new UserError(e.message, { status: 502 }); } finally { this.busy.delete(id); this.changed(); }
  },
};
