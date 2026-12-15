// Posts alerts to a chat channel or another program, at an address the owner sets up.
// The address works like a password, so it is never sent back to a browser.
import { KINDS } from './alerts.js';
import { UserError } from './errors.js';

const STYLES = {
  discord: text => ({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }), // a print's name can't ping anyone
  slack: text => ({ text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }),
  json: (text, a) => a,
  // The ntfy app on a phone. The topic is the last part of the address, and the message goes to the server itself.
  ntfy: (text, a, url) => ({ topic: url.pathname.slice(1), title: a.title, message: a.message || a.title, priority: { problem: 5, progress: 2 }[a.kind] || 3, tags: [{ problem: 'warning', done: 'white_check_mark' }[a.kind] || 'printer'], ...(a.link && { click: a.link }) }),
};

// Text messages go through Twilio. Its account id and token are kept here like the addresses: never sent back to a browser.
const SID = /^AC[0-9a-f]{32}$/, TOKEN = /^[0-9a-f]{32}$/, PHONE = /^\+[1-9]\d{7,14}$/;
const phone = v => String(v ?? '').replace(/[\s().-]/g, '');

export class Hooks {
  constructor(db, post, home = () => '', form) {
    this.db = db;
    this.form = form || ((url, body, auth) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(auth).toString('base64')}` }, body, redirect: 'error', signal: AbortSignal.timeout(15000) }));
    this.home = home; // where this app is on a phone, if known
    this.post = post || ((url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(10000) }));
  }

  list() { return this.db.all('SELECT * FROM hooks ORDER BY id').map(h => ({ id: h.id, name: h.name, style: h.style, kinds: h.kinds.split(',').filter(Boolean), host: h.style === 'sms' ? `text to …${JSON.parse(h.extra).to.slice(-4)}` : new URL(h.url).host })); }

  add(b) {
    if (b.style === 'sms') return this.addText(b);
    const name = String(b.name || '').trim().slice(0, 40), kinds = KINDS.filter(k => b.kinds?.includes(k));
    let url;
    try { url = new URL(String(b.url).trim()); } catch { /* refused below */ }
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.href.length > 500) throw new UserError('Paste the whole address, starting with https://.');
    if (!Object.hasOwn(STYLES, b.style ?? '')) throw new UserError('Choose where the messages go.');
    if (b.style === 'ntfy' && !/^\/[\w-]{1,64}$/.test(url.pathname)) throw new UserError('An ntfy address looks like https://ntfy.sh/your-topic.');
    if (!['json', 'ntfy'].includes(b.style) && url.protocol !== 'https:') throw new UserError('That address should start with https://.');
    if (!name) throw new UserError('Give it a name.');
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hooks').n >= 10) throw new UserError('Ten is the most. Remove one first.');
    this.db.run('INSERT INTO hooks (name, url, style, kinds) VALUES (?, ?, ?, ?)', name, url.href, b.style, kinds.join(','));
  }
  /** Texts to a phone, sent from your own Twilio number. */
  addText(b) {
    const name = String(b.name || '').trim().slice(0, 40) || 'Text messages', kinds = KINDS.filter(k => b.kinds?.includes(k)), sid = String(b.sid ?? '').trim(), token = String(b.token ?? '').trim(), from = phone(b.from), to = phone(b.to);
    if (!SID.test(sid)) throw new UserError('The Account SID is on the Twilio console and starts with AC.');
    if (!TOKEN.test(token)) throw new UserError('The Auth Token is the 32 letters and numbers under the Account SID.');
    if (!PHONE.test(from)) throw new UserError('Give your Twilio number with its country code, like +15551234567.');
    if (!PHONE.test(to)) throw new UserError('Give your mobile number with its country code, like +15551234567.');
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hooks').n >= 10) throw new UserError('Ten is the most. Remove one first.');
    this.db.run('INSERT INTO hooks (name, url, style, kinds, extra) VALUES (?, ?, ?, ?, ?)', name, `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, 'sms', kinds.join(','), JSON.stringify({ sid, token, from, to }));
  }
  remove(id) { this.db.run('DELETE FROM hooks WHERE id = ?', id); }

  async say(h, alert) {
    let r;
    if (h.style === 'sms') {
      const x = JSON.parse(h.extra), body = `${alert.title}\n${alert.message}`.trim().slice(0, 450);
      try { r = await this.form(h.url, new URLSearchParams({ To: x.to, From: x.from, Body: body }).toString(), `${x.sid}:${x.token}`); } catch { throw new UserError(`${h.name} could not be reached.`); }
      if (!r.ok) throw new UserError(r.status === 401 ? `Twilio did not accept the Account SID and token of ${h.name}.` : `Twilio refused the text for ${h.name} (${r.status}).`);
      return;
    }
    const url = new URL(h.url), ntfy = h.style === 'ntfy', home = this.home(), what = ntfy ? { ...alert, link: home && `${home}/#${alert.printer ? `printer/${alert.printer}` : 'home'}` } : alert;
    try { r = await this.post(ntfy ? `${url.origin}/` : h.url, JSON.stringify(STYLES[h.style](`${alert.title}\n${alert.message}`, what, url))); } catch { throw new UserError(`${h.name} could not be reached.`); } // never repeats the address
    if (!r.ok) throw new UserError(`${h.name} refused the message (${r.status}).`);
  }
  async test(id) {
    const h = this.db.get('SELECT * FROM hooks WHERE id = ?', id);
    if (!h) throw new UserError('That no longer exists.', { status: 404 });
    await this.say(h, { kind: 'test', title: 'Print Bench is connected', message: 'Messages about your printers will show up here.', printer: null, at: new Date().toISOString() });
  }
  async send(kind, title, message, printer) {
    const to = this.db.all('SELECT * FROM hooks').filter(h => h.kinds.split(',').includes(kind)), alert = { kind, title, message: String(message || '').slice(0, 400), printer: printer ?? null, at: new Date().toISOString() };
    for (const r of await Promise.allSettled(to.map(h => this.say(h, alert)))) if (r.reason) console.error(r.reason.message);
  }
}
