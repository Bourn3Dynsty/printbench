// Smart plugs on the home network: Tasmota and Shelly (first generation and Plus/Pro).
// Print Bench can switch a printer's power, show what it draws, and turn it off a while
// after a print once the nozzle and the bed have cooled down.
import { UserError } from './errors.js';

export const PLUG_KINDS = { tasmota: 'Tasmota', shelly: 'Shelly (first generation)', shelly2: 'Shelly Plus, Pro or Gen3' };
const COOL = 45; // °C: below this the printer may lose power without harm to the hotend
const ASK_MS = 4000;

/** A host name or address on the home network, with an optional port, and nothing else. */
export function plugHost(v) {
  const host = String(v || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/i.test(host)) throw new UserError('Type the plug\'s address, such as 10.0.0.70 or tasmota-printer.local.');
  return host;
}

/** The address to call for a kind of plug: to read it (on undefined), or to switch it. */
export function plugUrl(kind, host, on) {
  const base = `http://${host}`;
  if (kind === 'tasmota') return `${base}/cm?cmnd=${on === undefined ? 'Status%200' : on ? 'Power%20On' : 'Power%20Off'}`;
  if (kind === 'shelly') return on === undefined ? `${base}/status` : `${base}/relay/0?turn=${on ? 'on' : 'off'}`;
  if (kind === 'shelly2') return on === undefined ? `${base}/rpc/Switch.GetStatus?id=0` : `${base}/rpc/Switch.Set?id=0&on=${on}`;
  throw new UserError('Choose the kind of plug.');
}

/** What a plug says, as { on, watts }. */
export function plugRead(kind, j) {
  if (kind === 'tasmota') {
    const power = j.POWER ?? j.POWER1 ?? j.Status?.Power;
    return { on: power === 'ON' || power === 1 || power === '1', watts: j.StatusSNS?.ENERGY?.Power ?? null };
  }
  if (kind === 'shelly') return { on: !!j.relays?.[0]?.ison, watts: j.meters?.[0]?.power ?? null };
  return { on: !!j.output, watts: j.apower ?? null };
}

export const plugs = {
  plugOf(id) {
    const row = this.db.get('SELECT plug FROM printers WHERE id = ?', id);
    try { return row?.plug ? JSON.parse(row.plug) : null; } catch { return null; }
  },
  async askPlug(kind, host, on) {
    const r = await (this.plugFetch || fetch)(plugUrl(kind, host, on), { signal: AbortSignal.timeout(ASK_MS) });
    if (!r.ok) throw new UserError(`The plug answered ${r.status}.`);
    return plugRead(kind, await r.json());
  },
  async savePlug(id, b) {
    this.printer(id);
    if (!b || !b.kind) { this.db.run("UPDATE printers SET plug = '' WHERE id = ?", id); this.plugSeen?.delete(id); this.changed(); return; }
    if (!PLUG_KINDS[b.kind]) throw new UserError('Choose the kind of plug.');
    const host = plugHost(b.host), minutes = Math.round(Number(b.minutes ?? 10));
    if (!(minutes >= 0 && minutes <= 240)) throw new UserError('Check how long to wait before turning it off.');
    let seen;
    try { seen = await this.askPlug(b.kind, host); } catch (e) { throw new UserError(`Print Bench could not reach the plug at ${host}: ${e.message}`); }
    this.db.run('UPDATE printers SET plug = ? WHERE id = ?', JSON.stringify({ kind: b.kind, host, autoOff: !!b.autoOff, minutes }), id);
    (this.plugSeen ??= new Map()).set(id, { ...seen, at: Date.now() });
    this.changed();
  },
  async switchPlug(id, on) {
    const plug = this.plugOf(id);
    if (!plug) throw new UserError('This printer has no smart plug.');
    const s = this.drivers.get(id)?.status;
    if (!on && ['printing', 'paused'].includes(s?.state)) throw new UserError('It is printing. Stop the print before turning the power off.');
    const seen = await this.askPlug(plug.kind, plug.host, !!on);
    (this.plugSeen ??= new Map()).set(id, { ...seen, on: !!on, at: Date.now() });
    this.plugOffAt?.delete(id);
    this.changed();
  },
  /** Watt-hours measured during the print that just ended, once. */
  takeEnergy(id) { const e = this.plugEnergy?.get(id); this.plugEnergy?.delete(id); return e > 0 ? Math.round(e * 10) / 10 : null; },
  /** For the snapshot: the plug and what it last said. */
  plugView(id) {
    const plug = this.plugOf(id);
    if (!plug) return null;
    const seen = this.plugSeen?.get(id), offAt = this.plugOffAt?.get(id);
    return { ...plug, on: seen?.on ?? null, watts: seen?.watts ?? null, reached: !!seen && Date.now() - seen.at < 120000, offAt: offAt || null };
  },
  /** Called with each status: notices when a print ends, to turn the power off later. */
  plugWatch(id, s) {
    this.plugState ??= new Map();
    const was = this.plugState.get(id);
    this.plugState.set(id, s.state);
    const plug = this.plugOf(id);
    if (!plug?.autoOff) return;
    if (['printing', 'paused', 'preparing'].includes(s.state)) { this.plugOffAt?.delete(id); if (!['printing', 'paused'].includes(was)) this.plugEnergy?.delete(id); return; }
    if (['printing', 'paused'].includes(was)) (this.plugOffAt ??= new Map()).set(id, Date.now() + plug.minutes * 60000);
  },
  /** Every half minute: reads the plugs and turns off the ones whose wait is over and whose printer has cooled. */
  async plugTick(now = Date.now()) {
    for (const { id } of this.db.all("SELECT id FROM printers WHERE plug != ''")) {
      const plug = this.plugOf(id);
      if (!plug) continue;
      try {
        const seen = await this.askPlug(plug.kind, plug.host);
        const before = this.plugSeen?.get(id);
        (this.plugSeen ??= new Map()).set(id, { ...seen, at: now });
        // Adds up the energy used while printing, for the print's cost.
        const st = this.drivers.get(id)?.status?.state;
        if (['printing', 'paused'].includes(st) && seen.watts !== null && before?.at && now - before.at < 120000) {
          const e = (this.plugEnergy ??= new Map()).get(id) || 0;
          this.plugEnergy.set(id, e + ((before.watts ?? seen.watts) + seen.watts) / 2 * (now - before.at) / 3600000);
        }
        if (before?.on !== seen.on || Math.round(before?.watts ?? -1) !== Math.round(seen.watts ?? -1)) this.changed();
      } catch { /* shown as not reached */ }
      const at = this.plugOffAt?.get(id);
      if (!at || now < at) continue;
      const s = this.drivers.get(id)?.status || {};
      if (['printing', 'paused', 'preparing'].includes(s.state)) { this.plugOffAt.delete(id); continue; }
      const hot = Math.max(s.bed?.temp || 0, ...(s.nozzles || []).map(n => n.temp || 0));
      if (hot >= COOL) continue; // waits until it has cooled
      this.plugOffAt.delete(id);
      try {
        await this.switchPlug(id, false);
        this.emit('alert', 'done', `${this.printer(id).name} was turned off`, `Its smart plug switched it off ${plug.minutes} minutes after the print, once it had cooled.`, id);
      } catch (e) { console.error(`Plug of printer ${id}:`, e.message); }
    }
  },
};
