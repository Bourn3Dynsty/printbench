// Keeps your spool list in step with what the printers say is loaded. Mixed into the Manager.
// A Bambu Lab spool with its tag is known for sure, in any slot of any printer. Others are matched by material and color.
// Only a change the printer reports moves a spool off a slot, so a spool you put somewhere yourself stays there.

const STEADY_MS = 15000, KEEP = 30;
const family = t => String(t || '').toUpperCase().trim().split(/[\s-]/)[0];
const rgb = c => (/^#?[0-9a-f]{6}/i.test(c || '') ? [0, 2, 4].map(i => parseInt(c.replace('#', '').slice(i, i + 2), 16)) : null);
/** How far apart two colors are, 0 to about 440. Under 60 looks the same on a spool. */
export const colorGap = (a, b) => { const x = rgb(a), y = rgb(b); return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : Infinity; };
/** Whether a spool fits what a slot reports. */
export const fits = (spool, s) => family(spool.material) === family(s.type) && colorGap(spool.color, s.color) < 60;
const signOf = s => (!s.type ? 'empty' : s.uuid ? `tag:${s.uuid}` : `${family(s.type)}|${String(s.color || '').slice(0, 7).toUpperCase()}`);

export const loaded = {
  followConf() { return { on: true, ...JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'follow'")?.value || '{}') }; },
  setFollow(on) {
    this.db.run("INSERT INTO settings (key, value) VALUES ('follow', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ on: !!on }));
    this.changed();
  },
  /** What was moved lately, newest first, so it can be seen and put right. */
  swapView() { return (this.swaps || []).slice(0, KEEP); },
  swapped(text, spoolId) { (this.swaps ??= []).unshift({ at: Date.now(), text, spool: spoolId ?? null }); this.swaps.length = Math.min(this.swaps.length, KEEP); },

  /** Called with every report. Acts on a slot once it has read the same for a few seconds. */
  slotWatch(pid, st, now = Date.now()) {
    if (!st.online || !Array.isArray(st.slots) || !this.followConf().on) return;
    this.slotSeen ??= new Map();
    const p = this.db.get('SELECT name FROM printers WHERE id = ?', pid);
    for (const s of st.slots) {
      if (s.unknown) continue; // the printer doesn't say what is there
      const key = `${pid}:${s.id}`, sign = signOf(s), seen = this.slotSeen.get(key);
      if (!seen || seen.sign !== sign) { this.slotSeen.set(key, { sign, since: now, done: seen?.done ?? null }); continue; }
      if (seen.done === sign || now - seen.since < STEADY_MS) continue;
      // The first steady reading after a start only fills gaps; a later different one is a swap.
      const swap = seen.done !== null;
      seen.done = sign;
      this.settleSlot(pid, p?.name || 'the printer', s, swap);
    }
  },

  settleSlot(pid, printer, s, swap) {
    const here = this.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = ?', pid, s.id), where = `${printer} ${s.label}`;
    const off = (sp, why) => { this.db.run('UPDATE spools SET printer_id = NULL, slot = NULL WHERE id = ?', sp.id); this.swapped(`${sp.name} ${why} ${where}.`, sp.id); };
    const put = (sp, why) => {
      if (here && here.id !== sp.id) off(here, 'was taken out of');
      this.db.run('UPDATE spools SET printer_id = ?, slot = ?, tag = CASE WHEN ? <> \'\' THEN ? ELSE tag END WHERE id = ?', pid, s.id, s.uuid || '', s.uuid || '', sp.id);
      this.swapped(`${sp.name} ${why} ${where}.`, sp.id);
    };
    // A spool from the shelf that fits: the same name first, then one already opened, then the oldest. Tagged spools are found by their tag.
    const fromShelf = () => {
      const shelf = this.db.all('SELECT * FROM spools WHERE printer_id IS NULL AND remaining > 0 AND tag = \'\' ORDER BY id').filter(x => fits(x, s)), name = String(s.name || '').toLowerCase();
      return shelf.sort((a, b) => (name && b.name.toLowerCase().includes(name)) - (name && a.name.toLowerCase().includes(name)) || (b.remaining < b.total) - (a.remaining < a.total))[0];
    };
    let changed = true, best;
    if (!s.type) {
      if (here && swap) off(here, 'was taken out of'); else changed = false;
    } else if (s.uuid) {
      const known = this.db.get('SELECT * FROM spools WHERE tag = ?', s.uuid);
      if (known) { if (known.id !== here?.id) put(known, known.printer_id ? 'moved to' : 'is in'); else changed = false; }
      else if (here && !here.tag && fits(here, s)) { this.db.run('UPDATE spools SET tag = ? WHERE id = ?', s.uuid, here.id); } // now known by its tag
      else if (here && (swap || here.tag)) { off(here, 'was taken out of'); if ((best = fromShelf())) put(best, 'is in'); } // another tagged spool is there now
      else if (!here && (best = fromShelf())) put(best, 'is in');
      else changed = false; // listed under Loaded but not tracked
    } else if (here && fits(here, s)) {
      changed = false;
    } else if (here && !swap) {
      changed = false; // you put it there; the printer may just describe it differently
    } else {
      if ((best = fromShelf())) put(best, 'is in');
      else if (here) off(here, 'was taken out of');
      else changed = false;
    }
    if (changed) this.changed();
  },
};
