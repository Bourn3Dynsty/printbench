// Who may use the app from another device, and how that device reaches this PC.
import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';
import { newSecret, stepOf, backupCodes, passes, linkFor } from './twostep.js';

const derive = promisify(scrypt);
const hash = t => createHash('sha256').update(t).digest('hex');
const SESSION_MS = 90 * 86400000;
/** What people besides the owner may do. The owner signs in without a name. */
export const ROLES = ['operator', 'member', 'viewer'];
/** What someone who may only ask can send, besides what everyone can. Anything new stays closed until it is listed here. */
export const asking = (method, pathname) => (method === 'POST' && ['/api/files', '/api/jobs'].includes(pathname)) || (method === 'DELETE' && /^\/api\/asks\/\d+$/.test(pathname));
const seal = async password => { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`; };
const opens = async (password, stored) => { const [salt, want] = stored.split(':').map(x => Buffer.from(x, 'hex')); return timingSafeEqual(await derive(String(password ?? '').slice(0, 200), salt, 32), want); };
const good = p => { if (typeof p !== 'string' || p.length < 10 || p.length > 200) throw new UserError('Use at least 10 characters.'); return p; };

export class Access {
  constructor(db) { this.db = db; this.fails = 0; this.lockedUntil = 0; }

  get(key) { return this.db.get('SELECT value FROM settings WHERE key = ?', key)?.value; }
  set(key, value) { this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value); }
  get hasPassword() { return !!this.get('password'); }

  /** A new password signs every device out. */
  async setPassword(password) {
    this.set('password', await seal(good(password)));
    this.db.run('DELETE FROM sessions');
  }

  /** On a server, the first visitor proves it is theirs with a code that only the server's log shows. */
  setupCode(tell = console.log) {
    if (this.hasPassword) return this.code = null;
    if (!this.code) {
      const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', pick = () => Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join('');
      this.code = `${pick()}-${pick()}`;
      tell(`\n  Open Print Bench in your browser and enter this setup code: ${this.code}\n`);
    }
    return this.code;
  }
  async firstPassword(code, password) {
    const want = this.setupCode();
    if (!want) throw new UserError('A password is already set. Sign in with it.', { status: 409 });
    this.guess();
    if (!timingSafeEqual(Buffer.from(hash(String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''))), Buffer.from(hash(want.replace('-', ''))))) throw new UserError("That setup code is not right. It is in the server's log.", { status: 401 });
    this.fails = 0; this.lockedUntil = 0;
    await this.setPassword(password);
    this.code = null;
  }
  forgetPassword() { this.db.run("DELETE FROM settings WHERE key IN ('password', 'twostep')"); this.db.run('DELETE FROM sessions'); }

  /** Counted before checking, so that many guesses sent at once can't slip past the limit. */
  guess() {
    if (Date.now() < this.lockedUntil) throw new UserError('Too many wrong tries. Wait a few minutes and try again.', { status: 429 });
    if (++this.fails >= 5) this.lockedUntil = Date.now() + Math.min(60, 2 ** (this.fails - 5)) * 60000;
  }
  async check(password, stored = this.get('password')) {
    if (!stored) throw new UserError('Set a password in Print Bench on your PC first.', { status: 403 });
    this.guess();
    if (!await opens(password, stored)) throw new UserError('That password is not right.', { status: 401 });
    this.fails = 0; this.lockedUntil = 0;
  }

  // ---- other people
  people() { return this.db.all('SELECT id, name, role, created, LENGTH(twostep) > 0 AS twostep, (SELECT MAX(seen) FROM sessions WHERE user_id = users.id) AS seen FROM users ORDER BY name'); }
  async savePerson({ name, role, password }, id) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw new UserError('Give a name.');
    if (!ROLES.includes(role)) throw new UserError('Choose what they may do.');
    if (id && !this.db.get('SELECT 1 FROM users WHERE id = ?', id)) throw new UserError('That person is no longer listed.', { status: 404 });
    if (this.db.get('SELECT 1 FROM users WHERE name = ? AND id IS NOT ?', name, id ?? null)) throw new UserError('Someone with that name is already listed.', { status: 409 });
    if (!id && this.people().length >= 50) throw new UserError('Fifty people is the most.');
    const sealed = password || !id ? await seal(good(password)) : null;
    if (!id) return this.db.run('INSERT INTO users (name, role, password, created) VALUES (?, ?, ?, ?)', name, role, sealed, Date.now());
    this.db.run('UPDATE users SET name = ?, role = ?, password = COALESCE(?, password) WHERE id = ?', name, role, sealed, id);
    this.db.run('DELETE FROM sessions WHERE user_id = ?', id); // signs in again, with what they may do now
  }
  removePerson(id) { this.db.run('DELETE FROM users WHERE id = ?', id); }
  async ownPassword(session, current, password) {
    good(password);
    await this.check(current, this.db.get('SELECT password FROM users WHERE id = ?', session.user_id).password);
    this.db.run('UPDATE users SET password = ? WHERE id = ?', await seal(password), session.user_id);
    this.db.run('DELETE FROM sessions WHERE user_id = ?', session.user_id);
  }

  // ---- two-step sign-in. user is a person's number, or null for the owner.
  twoStep(user) { const v = user ? this.db.get('SELECT twostep FROM users WHERE id = ?', user)?.twostep : this.get('twostep'); return v ? JSON.parse(v) : null; }
  keepTwoStep(user, v) { const text = v ? JSON.stringify(v) : ''; if (user) this.db.run('UPDATE users SET twostep = ? WHERE id = ?', text, user); else this.set('twostep', text); }
  /** Nothing changes until a code from the app proves that it was set up right. */
  startTwoStep(user, name) { const secret = newSecret(); (this.pending ??= new Map()).set(user || 0, { secret, until: Date.now() + 15 * 60000 }); return { secret, link: linkFor(secret, name) }; }
  finishTwoStep(user, code) {
    const p = this.pending?.get(user || 0);
    if (!p || p.until < Date.now()) throw new UserError('That took too long. Start again.', { status: 409 });
    const used = stepOf(p.secret, code);
    if (used === null) throw new UserError('That code is not right. Check that the clock on your phone sets itself, and type the newest code.');
    const { codes, kept } = backupCodes();
    this.keepTwoStep(user, { secret: p.secret, used, codes: kept }); this.pending.delete(user || 0);
    return codes;
  }
  ownCheck(user, password) { return this.check(password, user ? this.db.get('SELECT password FROM users WHERE id = ?', user)?.password : undefined); }

  async signIn(password, name, person, code) {
    person = String(person || '').trim();
    let user = null;
    if (person) {
      user = this.db.get('SELECT id, password FROM users WHERE name = ?', person.slice(0, 40));
      // A name that isn't listed takes as long and says the same as a wrong password.
      try { await this.check(password, user?.password ?? `${'00'.repeat(16)}:${'00'.repeat(32)}`); } catch (e) { throw e.status === 401 ? new UserError('That name or password is not right.', { status: 401 }) : e; }
    } else await this.check(password);
    const second = this.twoStep(user?.id);
    if (second) {
      if (!String(code ?? '').trim()) throw new UserError('Now the code from your authenticator app.', { status: 401, second: true });
      // Counted apart from passwords: a right password clears that count, and must not buy more guesses here.
      const key = user?.id || 0, miss = (this.misses ??= new Map()).get(key) || { n: 0, until: 0 };
      if (Date.now() < miss.until) throw new UserError('Too many wrong codes. Wait a few minutes and try again.', { status: 429 });
      this.misses.set(key, { n: miss.n + 1, until: miss.n + 1 >= 5 ? Date.now() + Math.min(60, 2 ** (miss.n - 4)) * 60000 : 0 });
      const next = passes(second, code);
      if (!next) throw new UserError('That code is not right, or it was used already. Wait for the next one, or use a backup code.', { status: 401, second: true });
      this.misses.delete(key); this.keepTwoStep(user?.id, next);
    }
    const token = randomBytes(32).toString('base64url'), now = Date.now();
    this.db.run('INSERT INTO sessions (token, name, created, seen, user_id) VALUES (?, ?, ?, ?, ?)', hash(token), name, now, now, user?.id ?? null);
    return token;
  }

  session(token) {
    const s = token && this.db.get('SELECT s.*, u.name AS person, u.role FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.token = ?', hash(token));
    if (!s) return null;
    const now = Date.now();
    if (now - s.seen > SESSION_MS) { this.signOut(s.id); return null; }
    if (now - s.seen > 60000) this.db.run('UPDATE sessions SET seen = ? WHERE id = ?', now, s.id);
    return s;
  }
  sessions() { return this.db.all('SELECT s.id, s.name, s.created, s.seen, u.name AS person FROM sessions s LEFT JOIN users u ON u.id = s.user_id ORDER BY s.seen DESC'); }
  signOut(id) { this.db.run('DELETE FROM sessions WHERE id = ?', id); }
}

/** Tailscale gives your own devices a private, encrypted address for this PC. It is never made public. */
export class Tailscale {
  constructor(port, run) { this.port = port; this.run = run || runTailscale; }

  async status() {
    let st, serve;
    try { st = JSON.parse(await this.run(['status', '--json'])); } catch (e) { return { installed: e.code !== 'ENOENT', running: false }; }
    const name = (st.Self?.DNSName || '').replace(/\.$/, '');
    if (st.BackendState !== 'Running' || !name) return { installed: true, running: false };
    try { serve = JSON.parse(await this.run(['serve', 'status', '--json']) || '{}') || {}; } catch { serve = {}; }
    const site = `${name}:443`, root = serve.Web?.[site]?.Handlers?.['/'];
    const on = !!root?.Proxy && new RegExp(`:${this.port}/?$`).test(root.Proxy);
    return { installed: true, running: true, url: `https://${name}`, on, taken: !!root && !on, public: on && !!serve.AllowFunnel?.[site] };
  }

  async turnOn() {
    const s = await this.status();
    if (!s.running) throw new UserError('Install Tailscale on this PC and sign in to it first.', { status: 409 });
    if (s.taken) throw new UserError('Tailscale on this PC is already sharing something else at this address, so it was left alone.', { status: 409 });
    if (s.on) return;
    try { await this.run(['serve', '--bg', String(this.port)]); } catch (e) {
      const out = `${e.stdout || ''}${e.stderr || ''}`, link = /https:\/\/login\.tailscale\.com\/\S+/.exec(out)?.[0];
      if (link) throw Object.assign(new UserError('Tailscale needs you to turn on HTTPS for your network once. Open the link, approve it, then try again.', { status: 409 }), { link });
      throw Object.assign(new UserError('Tailscale did not allow it. Run this command in a terminal opened as administrator:', { status: 409 }), { command: `tailscale serve --bg ${this.port}` });
    }
  }
  async turnOff() {
    if ((await this.status()).on) await this.run(['serve', '--https=443', 'off']);
  }
}

function runTailscale(args) {
  const usual = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  return new Promise((resolve, reject) => execFile(fs.existsSync(usual) ? usual : 'tailscale', args, { timeout: 15000, windowsHide: true }, (e, stdout, stderr) =>
    (e ? reject(Object.assign(e, { stdout, stderr })) : resolve(stdout))));
}

export { Autostart } from './startup.js';
