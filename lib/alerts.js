// Decides when something is worth an alert, and delivers alerts to phones and browsers.
import * as webpush from 'web-push';
import { ACTIVE, baseName } from './models.js';
import { UserError } from './errors.js';

export const KINDS = ['done', 'problem', 'start', 'layer', 'progress', 'care', 'ask', 'tips', 'deals', 'digest'];
const STEPS = [25, 50, 75];
const left = s => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
// Alerts only ever go to the browser makers' own delivery services, encrypted for the device.
const SERVICES = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

/** Watches printer reports and calls send(kind, title, body, printerId). */
export class Watcher {
  constructor(send, { lostMs = 120000, repeatMs = 30 * 60000, whoFor = () => '' } = {}) { this.send = send; this.whoFor = whoFor; this.lostMs = lostMs; this.repeatMs = repeatMs; this.seen = new Map(); }

  /** Call when someone pauses or stops a print from the app, so they are not told what they just did. */
  expect(id) { const w = this.seen.get(id); if (w) w.quietUntil = Date.now() + 60000; }
  forget(id) { clearTimeout(this.seen.get(id)?.timer); this.seen.delete(id); }

  update(p, st) {
    let w = this.seen.get(p.id);
    if (!st.online) {
      if (w && ACTIVE.has(w.state) && !w.timer && !w.lost) {
        w.timer = setTimeout(() => { w.timer = null; w.lost = true; this.send('problem', `Lost contact with ${p.name}`, `${w.name || 'A print'} was running. It may still be printing.`, p.id); }, this.lostMs);
      }
      return;
    }
    const name = baseName(st.jobName), errors = st.errors || [], dry = new Map((st.dryers || []).filter(d => d.left > 0).map(d => [d.name, d.left]));
    if (!w) { this.seen.set(p.id, { dry, layer: st.layer || 0, step: st.progress || 0, state: st.state, name, told: new Map(errors.map(e => [e, Date.now()])), quietUntil: 0 }); return; } // the first report is not news
    clearTimeout(w.timer); w.timer = null; w.lost = false;
    const was = w.state, quiet = Date.now() < w.quietUntil, now = Date.now();
    // Printers can clear and repeat the same warning many times; each one is news once in a while, not every time.
    const fresh = errors.filter(e => !(now - w.told.get(e) < this.repeatMs));
    for (const e of errors) w.told.set(e, now);
    for (const [e, t] of w.told) if (now - t > this.repeatMs) w.told.delete(e);
    const who = this.whoFor(p.id), job = `${name || w.name || 'The print'}${who ? `, sent by ${who}` : ''}`;
    if (st.state !== was) {
      if (st.state === 'finished' && ACTIVE.has(was)) this.send('done', `${p.name} finished`, job, p.id);
      else if (['failed', 'cancelled'].includes(st.state) && ACTIVE.has(was)) { if (!quiet) this.send('problem', `${p.name} stopped`, [`${job} did not finish.`, ...fresh].join(' '), p.id); }
      else if (st.state === 'paused') { if (!quiet || fresh.length) this.send('problem', `${p.name} paused and needs you`, [job, ...fresh].join('. '), p.id); }
      else if (st.state === 'error') this.send('problem', `${p.name} needs attention`, errors.join(' '), p.id);
      else if (fresh.length && ACTIVE.has(st.state)) this.send('problem', `${p.name} reports a problem`, fresh.join(' '), p.id);
    } else if (fresh.length && ACTIVE.has(st.state)) this.send('problem', `${p.name} reports a problem`, fresh.join(' '), p.id);
    if (ACTIVE.has(st.state) && !ACTIVE.has(was)) { Object.assign(w, { layer: 0, step: 0, fresh: true }); this.send('start', `${p.name} started a print`, job, p.id); }
    if (st.state === 'printing') {
      // A printer can still show the last print's numbers for a moment, so a new one counts from its own first layer.
      if (w.fresh && (st.layer || 0) <= 1 && (st.progress || 0) < 25) w.fresh = false;
      if (!w.fresh) {
        if (w.layer === 1 && st.layer >= 2) this.send('layer', `${p.name}: first layer is done`, `${job}. Check that it sticks.`, p.id);
        const step = STEPS.findLast(x => st.progress >= x && w.step < x);
        if (step && st.progress < 100) this.send('progress', `${p.name} is at ${st.progress}%`, [job, st.remaining > 0 && `about ${left(st.remaining)} left`].filter(Boolean).join(', '), p.id);
        w.layer = st.layer || 0; w.step = Math.max(w.step, st.progress || 0);
      }
    }
    // The time runs down to nothing. If it ends much earlier, it was stopped.
    for (const [box, min] of w.dry) if (!dry.has(box) && !quiet) this.send('done', min <= 10 ? `${p.name}: drying is done` : `${p.name}: drying stopped early`, box, p.id);
    Object.assign(w, { dry, state: st.state, name: name || w.name });
  }
  close() { for (const id of [...this.seen.keys()]) this.forget(id); }
}

/** Whether it is night for this device. Times are whole hours in its own time zone, and may run past midnight. */
export function isQuiet(q, now = new Date()) {
  if (!q) return false;
  const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: q.tz }).format(now));
  return q.from < q.to ? h >= q.from && h < q.to : h >= q.from || h < q.to;
}
export function cleanOptions(o) {
  const hour = v => Number.isInteger(v) && v >= 0 && v < 24, out = {};
  if (Array.isArray(o?.printers)) out.printers = o.printers.filter(Number.isInteger).slice(0, 100);
  if (o?.quiet) {
    const { from, to, tz } = o.quiet;
    try { new Intl.DateTimeFormat('en-US', { timeZone: String(tz) }); } catch { throw new UserError('This device did not say which time zone it is in.'); }
    if (!hour(from) || !hour(to) || from === to) throw new UserError('Choose when the quiet time starts and ends.');
    out.quiet = { from, to, tz: String(tz) };
  }
  return out;
}

export class Push {
  constructor(db, access, deliver) {
    this.db = db;
    this.deliver = deliver || ((sub, text, opts) => webpush.sendNotification(sub, text, opts));
    let keys = access.get('vapid');
    if (!keys) { keys = JSON.stringify(webpush.generateVAPIDKeys()); access.set('vapid', keys); }
    this.keys = JSON.parse(keys);
  }

  subscribe(sub, kinds, sessionId, options) {
    let host = '';
    try { const u = new URL(sub?.endpoint); if (u.protocol === 'https:') host = u.hostname; } catch { /* refused below */ }
    if (!SERVICES.test(host) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string') throw new UserError('This browser cannot receive alerts from Print Bench.');
    kinds = KINDS.filter(k => kinds?.includes(k));
    const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
    this.db.run('INSERT INTO pushes (endpoint, sub, kinds, session_id, options) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET sub = excluded.sub, kinds = excluded.kinds, session_id = excluded.session_id, options = excluded.options',
      sub.endpoint, JSON.stringify(clean), kinds.join(','), sessionId, JSON.stringify(cleanOptions(options)));
  }
  unsubscribe(endpoint) { this.db.run('DELETE FROM pushes WHERE endpoint = ?', String(endpoint)); }
  kinds(endpoint) { return this.db.get('SELECT kinds FROM pushes WHERE endpoint = ?', String(endpoint))?.kinds.split(',').filter(Boolean) ?? null; }

  options(endpoint) { return JSON.parse(this.db.get('SELECT options FROM pushes WHERE endpoint = ?', String(endpoint))?.options || '{}'); }
  listeners(kind, printerId) {
    return this.db.all('SELECT * FROM pushes').map(p => ({ ...p, options: JSON.parse(p.options || '{}') }))
      .filter(p => p.kinds.split(',').includes(kind) && (!printerId || !p.options.printers || p.options.printers.includes(printerId)));
  }

  /** Sends to everyone who wants this kind, or to one device for a test. more: { image, pause } for what can be shown with it. */
  async send(kind, title, body, printerId, only, more = {}) {
    // Progress never makes a sound. At night only problems do.
    const textFor = p => JSON.stringify({ kind, title, body: String(body).slice(0, 400), printerId: printerId ?? null, ...more, silent: kind === 'progress' || (kind !== 'problem' && isQuiet(p.options.quiet)) });
    const to = only ? this.db.all('SELECT * FROM pushes WHERE endpoint = ?', only).map(p => ({ ...p, options: {} })) : this.listeners(kind, printerId);
    const results = await Promise.allSettled(to.map(async p => {
      try {
        await this.deliver(JSON.parse(p.sub), textFor(p), { TTL: kind === 'progress' ? 1800 : 6 * 3600, urgency: kind === 'progress' ? 'normal' : 'high', timeout: 15000,
          vapidDetails: { subject: 'mailto:alerts@example.com', publicKey: this.keys.publicKey, privateKey: this.keys.privateKey } });
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) this.unsubscribe(p.endpoint); // the device turned alerts off
        else console.error(`An alert could not be delivered (${e.statusCode || e.code || 'unknown error'}).`);
        throw e;
      }
    }));
    if (only && !results.some(r => r.status === 'fulfilled')) throw new UserError('The test alert could not be delivered. Turn alerts off and on again.');
  }
}
