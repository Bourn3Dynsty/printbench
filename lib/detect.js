// Failure detection: while a printer prints, its camera picture goes to your own Obico ML server (the "ml_api"
// container of a self-hosted Obico), which marks spaghetti and other failures. Several bad looks in a row send an
// alert, and pause the print if you want. The picture never leaves your network: Obico fetches it from Print Bench
// with a link that works once, for a minute.
import { randomBytes } from 'node:crypto';
import { UserError } from './errors.js';

const KEY = 'detect', EVERY_MS = 20000, LINK_MS = 60000;
// How high the smoothed score must go, and for how many looks in a row, before it counts.
const LEVELS = { low: [0.6, 3], medium: [0.45, 2], high: [0.3, 2] };
const setting = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value';
const short = (v, n) => String(v ?? '').trim().slice(0, n);
const cleanUrl = (v, what) => {
  let u; try { u = new URL(short(v, 300)); } catch { throw new UserError(`Type ${what}, starting with http:// or https://`); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new UserError(`Type ${what}, starting with http:// or https://`);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
};

export const detect = {
  detConf() { try { return { on: false, url: '', sees: '', level: 'medium', pause: false, printers: [], ...JSON.parse(this.db.get(`SELECT value FROM settings WHERE key = '${KEY}'`)?.value || '{}') }; } catch { return { on: false, printers: [] }; } },
  detectView() { const c = this.detConf(); return { on: c.on, url: c.url, sees: c.sees, level: c.level, pause: c.pause, printers: c.printers }; },
  /** What the snapshot shows on a printer while it is watched. */
  watchOf(id) { const w = this.detState?.get(id); return w && this.detConf().on ? { score: Math.round(w.ema * 100), flagged: !!w.flagged, at: w.at } : null; },
  setDetect(b) {
    const c = this.detConf();
    if (typeof b.on === 'boolean') c.on = b.on;
    if (b.url !== undefined) c.url = b.url ? cleanUrl(b.url, "the Obico ML server's address") : '';
    if (b.sees !== undefined) c.sees = b.sees ? cleanUrl(b.sees, "Print Bench's address") : '';
    if (b.level !== undefined) { if (!LEVELS[b.level]) throw new UserError('Choose how sensitive.'); c.level = b.level; }
    if (typeof b.pause === 'boolean') c.pause = b.pause;
    if (Array.isArray(b.printers)) c.printers = b.printers.map(Number).filter(id => this.db.get('SELECT 1 FROM printers WHERE id = ?', id)).slice(0, 50);
    if (c.on && !(c.url && c.sees)) throw new UserError("Fill in both addresses first.");
    this.db.run(setting, KEY, JSON.stringify(c));
    if (!c.on) this.detState?.clear();
    this.changed();
  },
  /** Asks the ML server whether it is there. */
  async testDetect(b = {}) {
    const url = cleanUrl(b.url ?? this.detConf().url, "the Obico ML server's address");
    let r;
    try { r = await (this.detectGet || fetch)(`${url}/hc/`, { signal: AbortSignal.timeout(8000), redirect: 'error' }); } catch { throw new UserError("The Obico ML server can't be reached at that address.", { status: 502 }); }
    if (!r.ok) throw new UserError(`The Obico ML server answered ${r.status}. Check the address: it is the ml_api container, usually on port 3333.`, { status: 502 });
    return { ok: true };
  },
  /** The picture behind a one-time link, for Obico to fetch. */
  detectPicture(token) {
    const p = this.detLinks?.get(String(token));
    if (!p || p.until < Date.now()) return null;
    this.detLinks.delete(String(token));
    return p.buf;
  },
  async detectTick(now = Date.now()) {
    const c = this.detConf();
    if (!c.on || !c.url || !c.sees || this.closed) return;
    this.detState ??= new Map(); this.detLinks ??= new Map();
    for (const [k, v] of this.detLinks) if (v.until < now) this.detLinks.delete(k);
    for (const { id, name } of this.db.all('SELECT id, name FROM printers ORDER BY id')) {
      const d = this.drivers.get(id), st = d?.status;
      if (!st?.online || st.state !== 'printing' || (c.printers.length && !c.printers.includes(id)) || !d.nextFrame) { this.detState.delete(id); continue; }
      const w = this.detState.get(id) || { ema: 0, hits: 0, flagged: false, next: 0, busy: false };
      this.detState.set(id, w);
      if (w.busy || now < w.next) continue;
      w.busy = true; w.next = now + EVERY_MS;
      this.detectLook(id, name, w, c).catch(() => { /* no picture or no answer this time; the next look may work */ }).finally(() => { w.busy = false; });
    }
  },
  async detectLook(id, name, w, c) {
    const { buf } = await this.drivers.get(id).nextFrame(0, 'large'), token = randomBytes(18).toString('base64url');
    this.detLinks.set(token, { buf, until: Date.now() + LINK_MS });
    const img = `${c.sees}/detect/${token}.jpg`;
    let found;
    try {
      const r = await (this.detectGet || fetch)(`${c.url}/p/?img=${encodeURIComponent(img)}`, { signal: AbortSignal.timeout(30000), redirect: 'error' });
      if (!r.ok) throw new Error(String(r.status));
      found = (await r.json())?.detections;
    } finally { this.detLinks.delete(token); }
    if (!Array.isArray(found)) return;
    const look = this.eyeConf().rescue ? await this.markedObjects(id, buf, found).catch(() => null) : null;
    if (look) found = look.found; // what was left out already stays on the bed, and looks just as bad
    // Obico gives each failure it sees a confidence; together they say how bad this look is.
    const score = Math.min(found.reduce((t, x) => t + (Number(x?.[1]) || 0), 0), 1.5);
    const [limit, times] = LEVELS[c.level] || LEVELS.medium;
    w.ema = w.ema * 0.6 + score * 0.4; w.at = Date.now();
    w.hits = w.ema >= limit ? w.hits + 1 : 0;
    if (w.flagged && w.ema < limit / 2) w.flagged = false;
    if (w.hits >= times && !w.flagged && this.drivers.get(id)?.status.state === 'printing') {
      w.flagged = true;
      if (look?.j && look.hit[0]?.[0] != null && await this.rescue(this.printer(id), look.j, [look.hit[0][0]], 'The camera saw it fail.')) { w.hits = 0; w.ema = 0; w.flagged = false; this.changed(); return; }
      let paused = false;
      if (c.pause) { try { await this.control(id, 'pause'); paused = true; this.note('Failure detection', `Paused the print on ${name}`); } catch { /* the alert still goes */ } }
      this.emit('alert', 'problem', `${name} may be failing`, `The camera looks like spaghetti or a failed print (${Math.round(w.ema * 100)}%). ${paused ? 'The print is paused. ' : ''}Check the camera.`, id);
    }
    this.changed();
  },
};
export const DETECT_MS = EVERY_MS;
