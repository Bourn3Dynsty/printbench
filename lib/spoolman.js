// Spoolman (https://github.com/Donkie/Spoolman), if you run it: your AMS slots kept in step with its spools, and the
// filament each print used taken off the spool that fed it. Bambu Lab spools are found by the tag the AMS reads;
// any other spool can be put in a slot by hand. Print Bench's own filament list carries on as before beside it.
import { UserError } from './errors.js';

const short = (v, max) => String(v ?? '').trim().slice(0, max);
const setting = `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
// Spoolman wants a density for every filament. Typical values; it only uses them to turn length into weight.
const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21, PA: 1.14, PC: 1.2, PVA: 1.23, HIPS: 1.04, PET: 1.38 };
const densityOf = type => DENSITY[Object.keys(DENSITY).find(k => String(type).toUpperCase().startsWith(k))] || 1.24;
const SYNC_MS = 60000;

/** Talks to one Spoolman server over its REST API (/api/v1). */
export class SpoolmanClient {
  constructor({ url, key = '', get = fetch }) {
    let u; try { u = new URL(url); } catch { throw new UserError('Type the address of your Spoolman, for example http://192.168.1.50:7912'); }
    if (!/^https?:$/.test(u.protocol)) throw new UserError('The Spoolman address starts with http:// or https://');
    Object.assign(this, { base: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, key, get });
  }
  async call(method, where, body) {
    let r;
    try {
      r = await this.get(`${this.base}/api/v1${where}`, { method, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(this.key && { Authorization: `Bearer ${this.key}` }) }, body: body && JSON.stringify(body) });
    } catch { throw new UserError("Spoolman can't be reached. Check the address and that it is running.", { status: 502, away: true }); }
    if (r.status === 401 || r.status === 403) throw new UserError('Spoolman (or the proxy in front of it) refused the key.', { status: 502 });
    let data = null; try { data = await r.json(); } catch { /* none */ }
    if (!r.ok) throw new UserError(`Spoolman: ${short(data?.message || data?.detail?.[0]?.msg || r.statusText || r.status, 160)}`, { status: 502 });
    return data;
  }
  info() { return this.call('GET', '/info'); }
  spools() { return this.call('GET', '/spool?allow_archived=false'); }
  patch(id, body) { return this.call('PATCH', `/spool/${id}`, body); }
  use(id, grams) { return this.call('PUT', `/spool/${id}/use`, { use_weight: Math.round(grams * 100) / 100 }); }
  /** Spoolman refuses extra values it doesn't know, so the "tag" field is made once. Yours is left alone if it is there. */
  async tagField() {
    if (this.hasTag) return;
    const list = await this.call('GET', '/field/spool');
    if (!(Array.isArray(list) && list.some(f => f.key === 'tag'))) await this.call('POST', '/field/spool/tag', { name: 'Tag', field_type: 'text' });
    this.hasTag = true;
  }
  async vendor(name) {
    const all = await this.call('GET', '/vendor');
    return (Array.isArray(all) && all.find(v => v.name?.toLowerCase() === name.toLowerCase())) || this.call('POST', '/vendor', { name });
  }
  /** The filament for a slot: the same maker, material and color if Spoolman has it, otherwise a new one. */
  async filament({ vendor, material, color, name, weight }) {
    const v = await this.vendor(vendor), hex = String(color || '').replace('#', '').slice(0, 6).toUpperCase();
    const all = await this.call('GET', `/filament?vendor.id=${v.id}`);
    const same = Array.isArray(all) && all.find(f => f.material?.toUpperCase() === material.toUpperCase() && (f.color_hex || '').toUpperCase() === hex && (!name || f.name === name));
    return same || this.call('POST', '/filament', { name: name || material, vendor_id: v.id, material, color_hex: hex || undefined, density: densityOf(material), diameter: 1.75, weight: weight || 1000 });
  }
}

/** A tag value as Spoolman keeps extra fields: JSON text. Read either way, since people also type them in by hand. */
const tagOf = s => { const v = s?.extra?.tag; if (!v) return ''; try { return String(JSON.parse(v)).toUpperCase(); } catch { return String(v).replace(/"/g, '').toUpperCase(); } };
export const spoolLine = s => ({
  id: s.id, name: [s.filament?.vendor?.name, s.filament?.name].filter(Boolean).join(' ') || `Spool ${s.id}`, material: s.filament?.material || '', color: s.filament?.color_hex ? `#${s.filament.color_hex.slice(0, 6)}` : null,
  remaining: Math.round(Number(s.remaining_weight) || 0), total: Math.round(Number(s.initial_weight || s.filament?.weight) || 0), location: s.location || '', tag: tagOf(s),
});

export const spoolman = {
  smConf() { try { return { on: false, url: '', key: '', auto: true, keepWeight: false, partial: true, addUnknown: true, slots: {}, ...JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'spoolman'")?.value || '{}') }; } catch { return { on: false, slots: {} }; } },
  smKeep(c) { this.db.run(setting, 'spoolman', JSON.stringify(c)); this.changed(); },
  smClient(c = this.smConf()) { return new SpoolmanClient({ url: c.url, key: c.key, get: this.spoolmanGet || fetch }); },
  /** For the page: never the key itself. */
  spoolmanView() {
    const { key, ...c } = this.smConf();
    return { ...c, hasKey: !!key, state: this.smState || null };
  },
  /** Settings. A key left out stays as it was; an empty one removes it. */
  async setSpoolman(b) {
    const c = this.smConf();
    for (const k of ['on', 'auto', 'keepWeight', 'partial', 'addUnknown']) if (typeof b[k] === 'boolean') c[k] = b[k];
    if (b.url !== undefined) c.url = short(b.url, 300);
    if (typeof b.key === 'string') c.key = short(b.key, 300);
    if (c.on) await this.testSpoolman(c);
    this.smKeep(c);
    if (c.on && c.auto) this.syncSpoolman().catch(() => {});
  },
  async testSpoolman(c = this.smConf()) {
    const info = await this.smClient(c).info();
    if (!info?.version) throw new UserError('That address answers, but not as Spoolman.', { status: 502 });
    return { version: String(info.version).slice(0, 20) };
  },
  async spoolmanSpools() {
    const c = this.smConf();
    if (!c.on) return [];
    return (await this.smClient(c).spools()).map(spoolLine);
  },
  /** Where a slot is in Spoolman's words: "X1 Carbon - AMS A Slot 1". */
  smWhere(p, slot) { return `${p.name} - ${/^[A-D]\d$/.test(slot.label) ? `AMS ${slot.label[0]} Slot ${slot.label[1]}` : slot.label}`; },

  /**
   * Brings Spoolman in step with what is loaded. A Bambu Lab spool is found by its tag (and added if it is new and you allow it),
   * and gets its place and, unless you turned it off, the weight the AMS reads. An emptied slot lets its spool go, except while printing.
   */
  async syncSpoolman() {
    const c = this.smConf();
    if (!c.on) throw new UserError('Turn on Spoolman first.');
    if (this.smBusy) return this.smState?.last;
    this.smBusy = true;
    const api = this.smClient(c), out = { at: Date.now(), synced: 0, added: 0, skipped: [], errors: [] };
    try {
      const spools = await api.spools(), byTag = new Map(spools.map(s => [tagOf(s), s]).filter(([t]) => t));
      for (const p of this.db.all('SELECT id, name FROM printers ORDER BY id')) {
        const st = this.drivers.get(p.id)?.status;
        if (!st?.online || !st.slots) continue;
        const printing = ['printing', 'paused', 'preparing'].includes(st.state);
        for (const slot of st.slots) {
          const k = `${p.id}:${slot.id}`, where = this.smWhere(p, slot), linked = c.slots[k] && spools.find(s => s.id === c.slots[k]);
          try {
            if (!slot.type) { // empty: its spool is free again
              if (printing) continue;
              if (linked && linked.location === where) await api.patch(linked.id, { location: '' });
              if (c.slots[k]) delete c.slots[k];
              continue;
            }
            if (!slot.uuid) {
              if (linked) { if (linked.location !== where) await api.patch(linked.id, { location: where }); out.synced++; } else out.skipped.push({ printer: p.name, slot: slot.label, color: slot.color, why: 'Not a Bambu Lab spool with a tag. Put a Spoolman spool in this slot by hand.' });
              continue;
            }
            let s = byTag.get(slot.uuid);
            if (!s && linked && !printing) delete c.slots[k]; // another spool went straight in
            if (!s) {
              if (!c.addUnknown) { out.skipped.push({ printer: p.name, slot: slot.label, color: slot.color, why: 'New Bambu Lab spool. Adding by itself is off, so add it here.', add: true, printerId: p.id, slotId: slot.id }); continue; }
              s = await this.smAdd(api, p, slot, where); byTag.set(slot.uuid, s); out.added++;
            } else {
              const change = {};
              if (s.location !== where) change.location = where;
              const size = Number(s.initial_weight || s.filament?.weight) || 0;
              if (!c.keepWeight && slot.remain !== null && slot.remain !== undefined && size > 0) {
                const g = Math.round(size * slot.remain / 100);
                // The printer rounds down to whole percent: a weight inside that step is kept.
                if (Math.abs(g - Number(s.remaining_weight)) >= size / 100) change.remaining_weight = g;
              }
              if (Object.keys(change).length) await api.patch(s.id, change);
            }
            c.slots[k] = s.id; out.synced++;
          } catch (e) { out.errors.push(`${p.name} ${slot.label}: ${e.message}`); if (e.away) throw e; }
        }
      }
    } catch (e) { out.errors.push(e.message); } finally {
      this.smBusy = false;
      const now = this.smConf(); now.slots = c.slots; this.db.run(setting, 'spoolman', JSON.stringify(now));
      this.smState = { last: out }; this.changed();
    }
    return out;
  },
  /** A Bambu Lab spool Spoolman doesn't have yet, made from what the AMS reads off its tag. */
  async smAdd(api, p, slot, where) {
    if (slot.uuid) await api.tagField();
    const size = slot.size > 0 ? slot.size : 1000, f = await api.filament({ vendor: 'Bambu Lab', material: slot.type, color: slot.color, name: slot.name || slot.type, weight: size });
    return api.call('POST', '/spool', { filament_id: f.id, initial_weight: size, remaining_weight: slot.remain !== null && slot.remain !== undefined ? Math.round(size * slot.remain / 100) : size, location: where, ...(slot.uuid && { extra: { tag: JSON.stringify(slot.uuid) } }) });
  },
  /** You add the spool in a slot yourself, when adding by itself is off. */
  async addToSpoolman(printerId, slotId) {
    const c = this.smConf(), p = this.printer(printerId), slot = this.drivers.get(p.id)?.status.slots?.find(x => x.id === Number(slotId));
    if (!c.on) throw new UserError('Turn on Spoolman first.');
    if (!slot?.type) throw new UserError('That slot is empty.');
    const api = this.smClient(c), s = await this.smAdd(api, p, slot, this.smWhere(p, slot));
    c.slots[`${p.id}:${slot.id}`] = s.id; this.smKeep(c);
    return { id: s.id };
  },
  /** Puts a Spoolman spool in a slot by hand, or takes it out (spoolId null). */
  async assignSpoolman(printerId, slotId, spoolId) {
    const c = this.smConf(), p = this.printer(printerId), slot = this.drivers.get(p.id)?.status.slots?.find(x => x.id === Number(slotId));
    if (!c.on) throw new UserError('Turn on Spoolman first.');
    if (!slot) throw new UserError('That printer has no such slot.');
    const k = `${p.id}:${slot.id}`, api = this.smClient(c), old = c.slots[k];
    if (old && old !== spoolId) await api.patch(old, { location: '' }).catch(() => {});
    if (spoolId) { await api.patch(Number(spoolId), { location: this.smWhere(p, slot) }); c.slots[k] = Number(spoolId); } else delete c.slots[k];
    this.smKeep(c);
  },
  /**
   * When a print ends: what each filament used, off the spool in its slot. A failed or stopped print counts the share it
   * got through, if you want that. Spoolman has to answer now; if it doesn't, this print's use is not sent later, and that is shown.
   */
  async spoolmanUse(j, uses, status) {
    const c = this.smConf();
    if (!c.on || (status !== 'done' && !c.partial)) return;
    const api = this.smClient(c), sent = [], missed = [];
    for (const u of uses) {
      const id = c.slots[`${j.printer_id}:${u.slot}`];
      if (!id || !(u.grams > 0)) continue;
      try { await api.use(id, u.grams); sent.push(id); } catch (e) { missed.push(`${u.grams.toFixed(1)} g for spool ${id}: ${e.message}`); }
    }
    if (missed.length) { this.smState = { last: { ...(this.smState?.last || {}), at: Date.now(), errors: [`Not sent to Spoolman for "${j.name || 'a print'}": ${missed.join('; ')}. Correct those spools in Spoolman.`] } }; this.changed(); }
    return { sent, missed };
  },
  spoolmanTick() {
    const c = this.smConf();
    if (c.on && c.auto && !this.closed) this.syncSpoolman().catch(() => {});
  },
};
export const SPOOLMAN_SYNC_MS = SYNC_MS;
