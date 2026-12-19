// Cheap hours for electricity: when the next ones start, and what power costs at a given time. Mixed into the Manager.
import { UserError } from './errors.js';

const KEY = 'cheap', EMPTY = { on: false, from: '22:00', to: '06:00', weekend: false, price: 0, tz: 'UTC' }, MIN = 60000;
const clocks = new Map();
const clock = tz => clocks.get(tz) || clocks.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })).get(tz);
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** Is power cheap at this moment? The hours are read in the time zone of whoever set them, as a server often runs in UTC. */
export function isCheap(c, at) {
  const p = Object.fromEntries(clock(c.tz).formatToParts(at).map(x => [x.type, x.value])), now = Number(p.hour) * 60 + Number(p.minute), a = mins(c.from), b = mins(c.to);
  if (c.weekend && (p.weekday === 'Sat' || p.weekday === 'Sun')) return true;
  return a < b ? now >= a && now < b : now >= a || now < b;
}
/** The next moment it changes to want, to the minute, or null when that is more than three days away. */
export function nextTurn(c, from, want) {
  let t = Math.ceil(from / MIN) * MIN;
  if (isCheap(c, t) === want) return t;
  for (const end = t + 3 * 864e5; t < end; t += MIN) if (isCheap(c, t) === want) return t;
  return null;
}

export const power = {
  cheapConf() { try { return { ...EMPTY, ...JSON.parse(this.db.get('SELECT value FROM settings WHERE key = ?', KEY)?.value || '{}') }; } catch { return { ...EMPTY }; } },
  /** For the page: the setting, whether it is cheap now, and when the next cheap hours start and end. */
  cheapView(now = Date.now()) {
    const c = this.cheapConf(), key = `${Math.floor(now / MIN)} ${JSON.stringify(c)}`;
    if (!c.on) return c;
    if (this.cheapSeen?.key !== key) {
      const is = isCheap(c, now), starts = is ? null : nextTurn(c, now, true);
      this.cheapSeen = { key, view: { now: is, starts, ends: is ? nextTurn(c, now, false) : starts && nextTurn(c, starts, false) } };
    }
    return { ...c, ...this.cheapSeen.view };
  },
  setCheap(b) {
    const c = this.cheapConf();
    for (const k of ['from', 'to']) if (b[k] !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k])) throw new UserError('Fill in both times.'); c[k] = b[k]; }
    if (b.tz !== undefined) { try { clock(String(b.tz)); } catch { throw new UserError('This device did not say which time zone it is in.'); } c.tz = String(b.tz); }
    if (b.price !== undefined) { c.price = Number(b.price) || 0; if (!(c.price >= 0 && c.price <= 100)) throw new UserError('Check the electricity price.'); }
    for (const k of ['on', 'weekend']) if (typeof b[k] === 'boolean') c[k] = b[k];
    if (c.on && c.from === c.to) throw new UserError('The cheap hours have to start and end at different times.');
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(c));
    this.changed();
  },
  /** The prices to count a print with: electricity at the mix of cheap and other hours it ran in. */
  pricesFor(from, to) {
    const c = this.cheapConf();
    if (!c.on || !(c.price > 0) || !(to > from)) return this.prefs;
    const n = Math.max(1, Math.min(400, Math.round((to - from) / (5 * MIN)))), step = (to - from) / n; let low = 0;
    for (let i = 0; i < n; i++) if (isCheap(c, from + step * (i + 0.5))) low++;
    return { ...this.prefs, kwh: (c.price * low + this.prefs.kwh * (n - low)) / n };
  },
  /** The next print on each printer whose bed is empty, set to start when the cheap hours begin. */
  planNext(ids, who = '') {
    const v = this.cheapView(), started = [], failed = [], want = new Set((Array.isArray(ids) ? ids : []).map(Number));
    if (!v.on || v.now || !v.starts) throw new UserError(v.now ? 'Power is cheap now, so they can start right away.' : 'Set the cheap hours under Settings first.', { status: 409 });
    if (!want.size) throw new UserError('Tick the printers whose bed is empty.');
    for (const x of this.queuePlan().filter(y => want.has(y.id))) {
      const p = this.printer(x.id); let job = x.job, made = false;
      if (x.why) { failed.push({ name: p.name, error: `Not planned: ${x.why}.` }); continue; }
      try {
        if (!job) { job = this.assignWaiting(x.waiting, p.id); made = true; }
        this.db.run('UPDATE jobs SET who = ? WHERE id = ?', who, job);
        this.planJob(job, { at: Math.max(v.starts, Date.now() + 90000), mapping: x.mapping, confirm: ['bed'] });
        started.push(`${p.name}: ${x.name}`);
      } catch (e) { if (made) this.releaseJob(job); if (!(e instanceof UserError)) throw e; failed.push({ name: p.name, error: e.message }); }
    }
    this.changed();
    return { started, failed, at: v.starts };
  },
};
