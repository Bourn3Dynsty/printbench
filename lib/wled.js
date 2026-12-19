// WLED light strips that show a printer's state: blue filling up with the progress while it
// prints, yellow when paused, green when done, red when it needs someone, dim white when ready.
import { UserError } from './errors.js';
import { plugHost } from './plugs.js';

const PERCENT = 98; // WLED's "Percent" effect: the intensity is how much of the strip is lit
const COLORS = { printing: [0, 110, 255], paused: [255, 170, 0], finished: [0, 200, 70], failed: [255, 30, 20], error: [255, 30, 20], idle: [255, 240, 220] };

/** What to send to WLED for a printer's status, or null when nothing should change. */
export function wledState(s = {}, bri = 128) {
  if (!s.online) return { on: false };
  const state = s.errors?.length || s.message ? 'error' : ['printing', 'paused', 'finished', 'failed'].includes(s.state) ? s.state : 'idle';
  const col = [COLORS[state], [0, 0, 0], [0, 0, 0]];
  if (state === 'printing') return { on: true, bri, seg: [{ id: 0, fx: PERCENT, ix: Math.max(1, Math.min(100, Math.round(s.progress || 0))), col }] };
  return { on: true, bri: state === 'idle' ? Math.round(bri / 3) : bri, seg: [{ id: 0, fx: 0, col }] };
}

export const wled = {
  wledOf(id) {
    const row = this.db.get('SELECT wled FROM printers WHERE id = ?', id);
    try { return row?.wled ? JSON.parse(row.wled) : null; } catch { return null; }
  },
  async sendWled(host, body) {
    const r = await (this.plugFetch || fetch)(`http://${host}/json/state`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new UserError(`The light answered ${r.status}.`);
  },
  async saveWled(id, b) {
    this.printer(id);
    this.wledSent?.delete(id);
    if (!b?.host) { this.db.run("UPDATE printers SET wled = '' WHERE id = ?", id); this.changed(); return; }
    const host = plugHost(b.host), bri = Math.round(Number(b.bri ?? 128));
    if (!(bri >= 1 && bri <= 255)) throw new UserError('Check the brightness.');
    try { await this.sendWled(host, wledState(this.shownStatus(id, this.drivers.get(id)?.status), bri)); } catch (e) { throw new UserError(`Print Bench could not reach the light at ${host}: ${e.message}`); }
    this.db.run('UPDATE printers SET wled = ? WHERE id = ?', JSON.stringify({ host, bri }), id);
    this.changed();
  },
  /** Called with each status. Sends only what changed. */
  wledWatch(id, s) {
    const w = this.wledOf(id);
    if (!w) return;
    const body = JSON.stringify(wledState(this.shownStatus(id, s), w.bri));
    this.wledSent ??= new Map();
    if (this.wledSent.get(id) === body) return;
    this.wledSent.set(id, body);
    this.sendWled(w.host, JSON.parse(body)).catch(() => this.wledSent.delete(id)); // tried again with the next status
  },
};
