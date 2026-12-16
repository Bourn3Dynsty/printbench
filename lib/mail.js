// Email alerts through your own mail account (Gmail, Outlook, iCloud or your own server), with no extra package.
// It always talks to the mail server encrypted: straight away on port 465, or after STARTTLS on 587. A server that
// can't encrypt is refused, so the password never travels in the clear.
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

export const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;
export const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** Mail servers people use the most, filled in from the address. */
export const KNOWN = [
  [/@(gmail|googlemail)\.com$/i, 'smtp.gmail.com', 465],
  [/@(outlook|hotmail|live|msn)\.[a-z.]+$/i, 'smtp-mail.outlook.com', 587],
  [/@(icloud|me|mac)\.com$/i, 'smtp.mail.me.com', 587],
  [/@yahoo\.[a-z.]+$/i, 'smtp.mail.yahoo.com', 465],
  [/@(proton\.me|protonmail\.com)$/i, 'smtp.protonmail.ch', 587],
  [/@fastmail\.[a-z]+$/i, 'smtp.fastmail.com', 465],
];
export const serverFor = address => { const k = KNOWN.find(([re]) => re.test(address)); return k ? { host: k[1], port: k[2] } : null; };

const word = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const flat = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

/** The whole message, as text with CRLF line ends. The body is base64, so no line of it can end the message early. */
export function compose({ from, to, subject, text, now = new Date() }) {
  const body = Buffer.from(String(text ?? '').replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  return [`From: Print Bench <${from}>`, `To: <${to}>`, `Subject: ${word(flat(subject).slice(0, 200))}`, `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@print-bench>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', 'Auto-Submitted: auto-generated', '', body, ''].join('\r\n');
}

class Talk {
  constructor(socket, ms) { this.use(socket); this.ms = ms; }
  use(socket) {
    this.socket = socket; this.buf = ''; this.waiting = null; this.failed = null;
    socket.setEncoding?.('utf8');
    socket.on('data', d => { this.buf += d; this.check(); });
    socket.on('error', e => { this.failed = e; this.check(); });
    socket.on('close', () => { this.failed ??= new Error('The mail server hung up.'); this.check(); });
  }
  check() {
    if (!this.waiting) return;
    const m = /(?:^|\r?\n)(\d{3}) [^\n]*\r?\n/.exec(this.buf);
    if (m) { const reply = this.buf.slice(0, m.index + m[0].length); this.buf = this.buf.slice(m.index + m[0].length); const w = this.waiting; this.waiting = null; clearTimeout(w.timer); w.ok({ code: Number(m[1]), text: reply }); }
    else if (this.failed) { const w = this.waiting; this.waiting = null; clearTimeout(w.timer); w.no(this.failed); }
  }
  reply() {
    return new Promise((ok, no) => { this.waiting = { ok, no, timer: setTimeout(() => { this.waiting = null; no(new Error('The mail server did not answer.')); }, this.ms) }; this.check(); });
  }
  async say(line, want, why) {
    if (line != null) this.socket.write(`${line}\r\n`);
    const r = await this.reply();
    if (!want.includes(r.code)) { const e = new Error(why(r)); e.code = r.code; throw e; }
    return r;
  }
}

const defaults = {
  open: (host, port, secure) => new Promise((ok, no) => {
    const s = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    s.once(secure ? 'secureConnect' : 'connect', () => ok(s)); s.once('error', no);
  }),
  upgrade: (socket, host) => new Promise((ok, no) => { const s = tls.connect({ socket, servername: host }); s.once('secureConnect', () => ok(s)); s.once('error', no); }),
};

/** Sends one message. o: { host, port, user, pass, from, to, subject, text }. */
export async function sendMail(o, { open = defaults.open, upgrade = defaults.upgrade, ms = 20000 } = {}) {
  const port = Number(o.port) || 465, secure = port === 465;
  const socket = await open(o.host, port, secure);
  const talk = new Talk(socket, ms);
  try {
    await talk.say(null, [220], () => 'The mail server did not greet Print Bench.');
    let hello = await talk.say('EHLO print-bench', [250], () => 'The mail server refused to talk.');
    if (!secure) {
      if (!/STARTTLS/i.test(hello.text)) throw new Error('That mail server cannot encrypt the connection on this port. Use port 465 or 587.');
      await talk.say('STARTTLS', [220], () => 'The mail server would not encrypt the connection.');
      socket.removeAllListeners('data'); socket.removeAllListeners('error'); socket.removeAllListeners('close');
      talk.use(await upgrade(socket, o.host));
      hello = await talk.say('EHLO print-bench', [250], () => 'The mail server refused to talk.');
    }
    await talk.say(`AUTH PLAIN ${Buffer.from(`\0${o.user}\0${o.pass}`).toString('base64')}`, [235],
      r => (r.code === 534 || r.code === 535 ? 'The mail server did not accept the address and password. Gmail, Outlook, iCloud and Yahoo need an app password, not your usual one.' : `The mail server refused the sign-in (${r.code}).`));
    await talk.say(`MAIL FROM:<${o.from}>`, [250], r => `The mail server refused the sender (${r.code}).`);
    await talk.say(`RCPT TO:<${o.to}>`, [250, 251], r => `The mail server refused ${o.to} (${r.code}).`);
    await talk.say('DATA', [354], r => `The mail server refused the message (${r.code}).`);
    await talk.say(`${compose(o)}.`, [250], r => `The mail server refused the message (${r.code}).`);
    talk.socket.write('QUIT\r\n');
  } finally { setTimeout(() => talk.socket.destroy(), 200).unref?.(); }
}
