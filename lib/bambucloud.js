// Your Bambu Lab account, for MakerWorld downloads, the way Bambu Handy gets them: a model's print profile is fetched
// with your own sign-in, so it can be printed from here. The password goes to Bambu Lab once and is never kept;
// only the sign-in token Bambu Lab hands back is kept, in the data folder next to the printers' access codes.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { UserError } from './errors.js';

const API = 'https://api.bambulab.com/v1', TFA = 'https://bambulab.com/api/sign-in/tfa';
const MOST_BYTES = 400 * 1024 * 1024;
// Where MakerWorld keeps its files. A download link anywhere else is not followed.
const FILE_HOSTS = /(^|\.)(bblmw\.com|bambulab\.com|amazonaws\.com|aliyuncs\.com|cloudfront\.net)$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const hide = a => a.replace(/^(.)[^@]*(@.*)$/, '$1•••$2');

export class BambuCloud {
  constructor({ dir, get = fetch, now = Date.now } = {}) { Object.assign(this, { file: dir && path.join(dir, 'bambu-account.json'), get, now }); }

  read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; } }
  keep(v) { fs.writeFileSync(this.file, JSON.stringify(v), { mode: 0o600 }); }
  view() { const c = this.read(), live = !!c?.token && c.until > this.now(); return { signedIn: live, account: c?.account ? hide(c.account) : '', until: live ? c.until : 0, expired: !!c?.token && !live }; }
  signOut() { fs.rmSync(this.file, { force: true }); }

  async call(url, body, headers = {}) {
    let r;
    try { r = await this.get(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'PrintBench', ...headers }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch { throw new UserError("Bambu Lab's sign-in can't be reached right now.", { status: 502 }); }
    let data = {}; try { data = await r.json(); } catch { /* no body */ }
    return { r, data };
  }
  saved(account, data, cookie) {
    const token = data.accessToken || cookie;
    if (!token) return false;
    const days = Number(data.expiresIn) > 0 ? Number(data.expiresIn) * 1000 : 80 * 86400000;
    this.keep({ account, token: String(token), refresh: String(data.refreshToken || ''), until: this.now() + days });
    return true;
  }

  /**
   * One step of signing in. First with account and password; Bambu Lab may then e-mail a code (step "code"),
   * or ask for the code from an authenticator app (step "tfa"). Each answer says what comes next.
   */
  async signIn({ account, password, code, tfaKey }) {
    account = String(account || '').trim();
    if (tfaKey) {
      if (!/^\d{6}$/.test(String(code || ''))) throw new UserError('Type the 6 numbers from your authenticator app.');
      const { r, data } = await this.call(TFA, { tfaKey: String(tfaKey), tfaCode: String(code) });
      const cookie = /(?:^|[;,]\s*)token=([^;]+)/.exec(r.headers.get('set-cookie') || '')?.[1];
      if (!r.ok || !this.saved(account, data, cookie)) throw new UserError('That code was not accepted. Try a new one.', { status: 401 });
      return { done: true };
    }
    if (!EMAIL.test(account)) throw new UserError('Type the e-mail address of your Bambu Lab account.');
    if (code) {
      if (!/^\d{4,8}$/.test(String(code))) throw new UserError('Type the code from the e-mail.');
      const { r, data } = await this.call(`${API}/user-service/user/login`, { account, code: String(code) });
      if (!r.ok || !this.saved(account, data)) throw new UserError('That code was not accepted. Ask for a new one.', { status: 401 });
      return { done: true };
    }
    if (!password) throw new UserError('Type your password, or ask for a code by e-mail.');
    const { r, data } = await this.call(`${API}/user-service/user/login`, { account, password: String(password), apiError: '' });
    if (this.saved(account, data)) return { done: true };
    if (data.loginType === 'verifyCode') { await this.sendCode(account); return { step: 'code' }; }
    if (data.loginType === 'tfa' && data.tfaKey) return { step: 'tfa', tfaKey: String(data.tfaKey) };
    throw new UserError(r.status === 400 || r.status === 401 || r.status === 403 ? 'Bambu Lab did not accept that e-mail and password.' : `Bambu Lab's sign-in said no (${r.status}). Try again later.`, { status: 401 });
  }
  /** Signing in with a code from an e-mail instead of the password. */
  async sendCode(account) {
    account = String(account || '').trim();
    if (!EMAIL.test(account)) throw new UserError('Type the e-mail address of your Bambu Lab account.');
    const { r } = await this.call(`${API}/user-service/user/sendemail/code`, { email: account, type: 'codeLogin' });
    if (!r.ok) throw new UserError('Bambu Lab could not send a code just now. Try again in a minute.', { status: 502 });
    return { step: 'code' };
  }

  token() {
    const c = this.read();
    if (!c?.token) throw new UserError('Sign in to your Bambu Lab account under Settings first, so MakerWorld files can be fetched.', { status: 409, signIn: true });
    if (c.until <= this.now()) throw new UserError('Your Bambu Lab sign-in has run out. Sign in again under Settings.', { status: 409, signIn: true });
    return c.token;
  }

  /**
   * Fetches one print profile of a MakerWorld model as a 3MF into tmp. Returns its name.
   * With the profile's number and the model's letters-and-digits id it asks the way Bambu Handy does, which isn't behind
   * MakerWorld's browser check; otherwise, or if that is refused, the older download address.
   */
  async download(instanceId, tmp, { profileId = 0, modelId = '' } = {}) {
    if (!Number.isInteger(instanceId) || instanceId <= 0) throw new UserError('Choose one of the print profiles.');
    const auth = { Authorization: `Bearer ${this.token()}`, 'User-Agent': 'PrintBench', Accept: 'application/json' };
    let r;
    if (Number.isInteger(profileId) && profileId > 0 && /^[A-Za-z0-9]{4,40}$/.test(modelId)) {
      try { r = await this.get(`${API}/iot-service/api/user/profile/${profileId}?model_id=${modelId}`, { headers: auth, redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch { r = null; }
      if (r?.status === 401) r = null; // tried again below, which says clearly if the sign-in is gone
      else if (r?.ok) { const data = await r.json().catch(() => ({})); if (data?.url) return this.fetchFile(data, instanceId, tmp); }
    }
    try { r = await this.get(`${API}/design-service/instance/${instanceId}/f3mf?type=download`, { headers: auth, redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch (e) { if (e instanceof UserError) throw e; throw new UserError("MakerWorld can't be reached right now.", { status: 502 }); }
    let data = {}; try { data = await r.json(); } catch { /* no body */ }
    if (r.status === 401) { this.signOut(); throw new UserError('Bambu Lab no longer accepts your sign-in. Sign in again under Settings.', { status: 409, signIn: true }); }
    if (!r.ok || !data.url) throw new UserError(data.error ? `MakerWorld: ${String(data.error).slice(0, 160)}` : /captcha|robot/i.test(JSON.stringify(data)) ? 'Bambu Lab wants to check that you are not a robot, which only works in a browser. Open the model on MakerWorld and add the file yourself; this usually clears within a few hours.' : 'MakerWorld would not hand over that file.', { status: 502 });
    return this.fetchFile(data, instanceId, tmp);
  }
  /** The short-lived link MakerWorld hands out, fetched as it is: its signature covers the exact address. */
  async fetchFile(data, instanceId, tmp) {
    let link; try { link = new URL(data.url); } catch { link = null; }
    if (!link || link.protocol !== 'https:' || !FILE_HOSTS.test(link.hostname)) throw new UserError('MakerWorld sent a download link Print Bench does not trust, so it was not followed.', { status: 502 });
    let f;
    try { f = await this.get(String(data.url), { redirect: 'follow', signal: AbortSignal.timeout(10 * 60000) }); } catch { throw new UserError('The download from MakerWorld stopped. Try again.', { status: 502 }); }
    if (!f.ok || !f.body) throw new UserError('The download from MakerWorld did not work. Try again.', { status: 502 });
    if (Number(f.headers.get('content-length')) > MOST_BYTES) throw new UserError('That file is too big.', { status: 413 });
    let seen = 0;
    const cap = new Transform({ transform(chunk, _e, done) { seen += chunk.length; done(seen > MOST_BYTES ? new UserError('That file is too big.', { status: 413 }) : null, chunk); } });
    await pipeline(Readable.fromWeb(f.body), cap, fs.createWriteStream(tmp));
    const name = String(data.name || `makerworld-${instanceId}.3mf`).split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim().slice(-150) || `makerworld-${instanceId}.3mf`;
    return /\.3mf$/i.test(name) ? name : `${name}.3mf`;
  }
}
