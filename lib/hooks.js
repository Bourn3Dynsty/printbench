// Posts alerts to a chat channel or another program, at an address the owner sets up.
// The address works like a password, so it is never sent back to a browser.
import { KINDS, cleanOptions, isQuiet } from './alerts.js';
import { UserError } from './errors.js';
import { sendMail, serverFor, EMAIL, HOST } from './mail.js';

const STYLES = {
  discord: text => ({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }), // a print's name can't ping anyone
  slack: text => ({ text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }),
  json: (text, a) => a,
  // The ntfy app on a phone. The topic is the last part of the address, and the message goes to the server itself.
  // Gotify, often on a home server. The address carries the app token: https://gotify.example.com/message?token=...
  gotify: (text, a) => ({ title: a.title, message: a.message || a.title, priority: { problem: 8, progress: 2 }[a.kind] ?? 5, ...(a.link && { extras: { 'client::notification': { click: { url: a.link } } } }) }),
  ntfy: (text, a, url) => ({ topic: url.pathname.slice(1), title: a.title, message: a.message || a.title, priority: { problem: 5, progress: 2 }[a.kind] || 3, tags: [{ problem: 'warning', done: 'white_check_mark' }[a.kind] || 'printer'], ...(a.link && { click: a.link }) }),
};

// Text messages go through Twilio. Its account id and token are kept here like the addresses: never sent back to a browser.
const SID = /^AC[0-9a-f]{32}$/, TOKEN = /^[0-9a-f]{32}$/, PHONE = /^\+[1-9]\d{7,14}$/;
// Pushover: a user key and an app token, both 30 letters and numbers, and a sound chosen on the phone's behalf.
const KEY30 = /^[A-Za-z0-9]{30}$/;
export const SOUNDS = ['pushover', 'bike', 'bugle', 'cashregister', 'classical', 'cosmic', 'falling', 'gamelan', 'incoming', 'intermission', 'magic', 'mechanical', 'pianobar', 'siren', 'spacealarm', 'tugboat', 'alien', 'climb', 'persistent', 'echo', 'updown', 'vibrate', 'none'];
// Telegram: a bot of your own, made with @BotFather, writes to you or to a group it is in.
const BOT = /^\d{5,20}:[\w-]{30,60}$/, CHAT = /^(-?\d{3,20}|@\w{4,40})$/;
const extraOf = h => JSON.parse(h.extra || '{}');
const phone = v => String(v ?? '').replace(/[\s().-]/g, '');

export class Hooks {
  constructor(db, post, home = () => '', form, mail = sendMail) {
    this.db = db; this.mail = mail;
    this.form = form || ((url, body, auth) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(auth).toString('base64')}` }, body, redirect: 'error', signal: AbortSignal.timeout(15000) }));
    this.home = home; // where this app is on a phone, if known
    this.post = post || ((url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(10000) }));
  }

  list() { return this.db.all('SELECT * FROM hooks ORDER BY id').map(h => ({ id: h.id, name: h.name, style: h.style, kinds: h.kinds.split(',').filter(Boolean), options: extraOf(h).when || {}, host: h.style === 'sms' ? `text to …${JSON.parse(h.extra).to.slice(-4)}` : h.style === 'email' ? `email to …${JSON.parse(h.extra).to.replace(/^.*@/, '@')}` : h.style === 'pushover' ? 'Pushover' : h.style === 'telegram' ? `Telegram, chat …${extraOf(h).chat.slice(-4)}` : new URL(h.url).host })); }

  add(b) {
    if (b.style === 'sms') return this.addText(b);
    if (b.style === 'pushover') return this.addPushover(b);
    if (b.style === 'email') return this.addEmail(b);
    if (b.style === 'telegram') return this.addTelegram(b);
    const name = String(b.name || '').trim().slice(0, 40), kinds = KINDS.filter(k => b.kinds?.includes(k));
    let url;
    try { url = new URL(String(b.url).trim()); } catch { /* refused below */ }
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.href.length > 500) throw new UserError('Paste the whole address, starting with https://.');
    if (!Object.hasOwn(STYLES, b.style ?? '')) throw new UserError('Choose where the messages go.');
    if (b.style === 'ntfy' && !/^\/[\w-]{1,64}$/.test(url.pathname)) throw new UserError('An ntfy address looks like https://ntfy.sh/your-topic.');
    if (b.style === 'gotify' && (!/\/message$/.test(url.pathname) || !url.searchParams.get('token'))) throw new UserError('A Gotify address looks like https://gotify.example.com/message?token= and then the app token.');
    if (!['json', 'ntfy', 'gotify'].includes(b.style) && url.protocol !== 'https:') throw new UserError('That address should start with https://.');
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
  addPushover(b) {
    const name = String(b.name || '').trim().slice(0, 40) || 'Pushover', kinds = KINDS.filter(k => b.kinds?.includes(k)), user = String(b.user ?? '').trim(), token = String(b.token ?? '').trim(), sound = SOUNDS.includes(b.sound) ? b.sound : 'pushover';
    if (!KEY30.test(user)) throw new UserError('Your user key is on the Pushover website after you sign in: 30 letters and numbers.');
    if (!KEY30.test(token)) throw new UserError('Make an application on the Pushover website and copy its API token: 30 letters and numbers.');
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hooks').n >= 10) throw new UserError('Ten is the most. Remove one first.');
    this.db.run('INSERT INTO hooks (name, url, style, kinds, extra) VALUES (?, ?, ?, ?, ?)', name, 'https://api.pushover.net/1/messages.json', 'pushover', kinds.join(','), JSON.stringify({ user, token, sound }));
  }
  /** Email through your own mail account. The password (an app password for Gmail and the like) is kept like the others: never sent back. */
  async addEmail(b) {
    const name = String(b.name || '').trim().slice(0, 40) || 'Email', kinds = KINDS.filter(k => b.kinds?.includes(k)), user = String(b.user ?? '').trim(), pass = String(b.pass ?? '').replace(/\s+/g, ''), to = String(b.to ?? '').trim() || user;
    const known = serverFor(user), host = String(b.host ?? '').trim().toLowerCase() || known?.host || '', port = Number(b.port) || known?.port || 465;
    if (!EMAIL.test(user)) throw new UserError('Give the email address you send from.');
    if (!EMAIL.test(to)) throw new UserError('Give the address the emails go to.');
    if (!pass || pass.length > 200) throw new UserError('Give the password for that address. Gmail, Outlook, iCloud and Yahoo need an app password.');
    if (!HOST.test(host)) throw new UserError('Give the mail server, like smtp.example.com. It is in your mail provider\'s help pages.');
    if (![465, 587].includes(port)) throw new UserError('Use port 465 or 587.');
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hooks').n >= 10) throw new UserError('Ten is the most. Remove one first.');
    const extra = { host, port, user, pass, to };
    // Tried once first, so a wrong password shows up now and not when a print fails.
    try { await this.mail({ ...extra, from: user, subject: 'Print Bench is connected', text: 'Emails about your printers will come from here.' }); }
    catch (e) { throw new UserError(/mail server/i.test(e.message) || /That mail server/.test(e.message) ? e.message : `Could not reach ${host} on port ${port}.`); }
    this.db.run('INSERT INTO hooks (name, url, style, kinds, extra) VALUES (?, ?, ?, ?, ?)', name, `smtp://${host}:${port}`, 'email', kinds.join(','), JSON.stringify(extra));
  }
  /** The chat can be left out: then it is the last one that wrote to the bot. */
  async addTelegram(b) {
    const name = String(b.name || '').trim().slice(0, 40) || 'Telegram', kinds = KINDS.filter(k => b.kinds?.includes(k)), token = String(b.token ?? '').trim(); let chat = String(b.chat ?? '').trim();
    if (!BOT.test(token)) throw new UserError('The token is in the message from @BotFather and looks like 123456789:AA….');
    if (chat && !CHAT.test(chat)) throw new UserError('A chat is a number, or @ and the name of a channel. Leave it empty to find yours.');
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    if (this.db.get('SELECT COUNT(*) AS n FROM hooks').n >= 10) throw new UserError('Ten is the most. Remove one first.');
    if (!chat) {
      let r; try { r = await this.post(`https://api.telegram.org/bot${token}/getUpdates`, '{}'); } catch { throw new UserError('Telegram could not be reached.'); }
      if (!r.ok) throw new UserError('Telegram did not accept that token.');
      const last = ((await r.json().catch(() => ({}))).result || []).map(u => (u.message || u.channel_post || u.my_chat_member)?.chat?.id).filter(Boolean).pop();
      if (!last) throw new UserError('Nobody has written to your bot yet. Open it in Telegram, press Start or send it any message, then try again.');
      chat = String(last);
    }
    this.db.run('INSERT INTO hooks (name, url, style, kinds, extra) VALUES (?, ?, ?, ?, ?)', name, 'https://api.telegram.org/', 'telegram', kinds.join(','), JSON.stringify({ token, chat }));
  }
  /** What it sends, for which printers, and when it stays quiet. */
  change(id, b) {
    const h = this.db.get('SELECT * FROM hooks WHERE id = ?', id), kinds = KINDS.filter(k => b.kinds?.includes(k));
    if (!h) throw new UserError('That no longer exists.', { status: 404 });
    if (!kinds.length) throw new UserError('Choose at least one kind of message.');
    this.db.run('UPDATE hooks SET kinds = ?, extra = ? WHERE id = ?', kinds.join(','), JSON.stringify({ ...extraOf(h), when: cleanOptions(b.options) }), id);
  }
  remove(id) { this.db.run('DELETE FROM hooks WHERE id = ?', id); }

  async say(h, alert) {
    let r;
    if (h.style === 'email') {
      const x = JSON.parse(h.extra), home = this.home(), link = home && `${home}/#${alert.printer ? `printer/${alert.printer}` : 'home'}`;
      try { await this.mail({ ...x, from: x.user, subject: alert.title, text: [alert.message, link && `Open Print Bench: ${link}`, '', 'Choose which emails you get in Print Bench, under Settings.'].filter(v => v != null && v !== false).join('\n\n') }); }
      catch (e) { throw new UserError(`${h.name}: ${/mail server/i.test(e.message) ? e.message : 'the mail server could not be reached.'}`); }
      return;
    }
    if (h.style === 'sms') {
      const x = JSON.parse(h.extra), body = `${alert.title}\n${alert.message}`.trim().slice(0, 450);
      try { r = await this.form(h.url, new URLSearchParams({ To: x.to, From: x.from, Body: body }).toString(), `${x.sid}:${x.token}`); } catch { throw new UserError(`${h.name} could not be reached.`); }
      if (!r.ok) throw new UserError(r.status === 401 ? `Twilio did not accept the Account SID and token of ${h.name}.` : `Twilio refused the text for ${h.name} (${r.status}).`);
      return;
    }
    if (h.style === 'telegram') {
      const x = extraOf(h), home = this.home(), link = home && `${home}/#${alert.printer ? `printer/${alert.printer}` : 'home'}`;
      try { r = await this.post(`${h.url}bot${x.token}/sendMessage`, JSON.stringify({ chat_id: x.chat, text: [alert.title, alert.message, link].filter(Boolean).join('\n').slice(0, 4000), link_preview_options: { is_disabled: true }, disable_notification: alert.kind === 'progress' })); } catch { throw new UserError(`${h.name} could not be reached.`); }
      if (!r.ok) throw new UserError(r.status === 401 || r.status === 404 ? `Telegram did not accept the token of ${h.name}.` : r.status === 403 ? `The bot of ${h.name} was blocked or taken out of the chat.` : `Telegram refused the message for ${h.name} (${r.status}).`);
      return;
    }
    if (h.style === 'pushover') {
      const x = JSON.parse(h.extra), home = this.home(), link = home && `${home}/#${alert.printer ? `printer/${alert.printer}` : 'home'}`;
      const body = { token: x.token, user: x.user, title: alert.title.slice(0, 250), message: (alert.message || alert.title).slice(0, 1000), priority: alert.kind === 'problem' ? 1 : alert.kind === 'progress' ? -1 : 0, sound: x.sound, ...(link && { url: link, url_title: 'Open Print Bench' }) };
      try { r = await this.post(h.url, JSON.stringify(body)); } catch { throw new UserError(`${h.name} could not be reached.`); }
      if (!r.ok) throw new UserError(r.status === 400 ? `Pushover did not accept the user key or token of ${h.name}.` : `Pushover refused the message for ${h.name} (${r.status}).`);
      return;
    }
    const url = new URL(h.url), linked = h.style === 'ntfy' || h.style === 'gotify', home = this.home(), what = linked ? { ...alert, link: home && `${home}/#${alert.printer ? `printer/${alert.printer}` : 'home'}` } : alert;
    try { r = await this.post(h.style === 'ntfy' ? `${url.origin}/` : h.url, JSON.stringify(STYLES[h.style](`${alert.title}\n${alert.message}`, what, url))); } catch { throw new UserError(`${h.name} could not be reached.`); } // never repeats the address
    if (!r.ok) throw new UserError(`${h.name} refused the message (${r.status}).`);
  }
  async test(id) {
    const h = this.db.get('SELECT * FROM hooks WHERE id = ?', id);
    if (!h) throw new UserError('That no longer exists.', { status: 404 });
    await this.say(h, { kind: 'test', title: 'Print Bench is connected', message: 'Messages about your printers will show up here.', printer: null, at: new Date().toISOString() });
  }
  async send(kind, title, message, printer) {
    // In the quiet hours only problems get through.
    const now = new Date(), wants = h => { const o = extraOf(h).when || {}; return h.kinds.split(',').includes(kind) && (!printer || !o.printers || o.printers.includes(printer)) && (kind === 'problem' || !isQuiet(o.quiet, now)); };
    const to = this.db.all('SELECT * FROM hooks').filter(wants), alert = { kind, title, message: String(message || '').slice(0, 400), printer: printer ?? null, at: new Date().toISOString() };
    for (const r of await Promise.allSettled(to.map(h => this.say(h, alert)))) if (r.reason) console.error(r.reason.message);
  }
}
