// Print Bench Desktop: runs on the PC where you slice, while Print Bench itself runs on a server.
// It opens models in your slicer when you ask for it in Print Bench, sends what you save in one folder, and, if you
// turn it on, copies the models you download. It calls the server and opens no port of its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Launcher } from '../lib/launch.js';
import { inbox } from '../lib/inbox.js';
import { downloads, downloadsFolder } from '../lib/downloads.js';
import { SHAPES } from '../lib/shapes.js';
import { Autostart } from '../lib/startup.js';
import { Slicer } from '../lib/slice.js';
import { UserError } from '../lib/errors.js';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), SILENCE_MS = 60000;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** The server can't be reached right now. The file stays where it is and is tried again. */
const later = () => Object.assign(new Error('Print Bench is not reachable.'), { again: true });

export class Desktop {
  constructor({ home = path.join(os.homedir(), '.print-bench'), folder = path.join(os.homedir(), 'Print Bench'), downloadsDir, app = APP, launcher = new Launcher(), slicer, autostart = new Autostart(path.join(app, '..'), undefined, { name: 'Print Bench Desktop.cmd', run: 'Print Bench Desktop.cmd' }), say = console.log, waitMs = 5000, service = false } = {}) {
    Object.assign(this, { service, slicer: slicer || new Slicer({ launcher }), home, app, launcher, autostart, say, waitMs, downloadsDir, sendDir: folder, dir: path.join(home, 'work'), file: path.join(home, 'desktop.json') });
    fs.rmSync(this.dir, { recursive: true, force: true }); // half-finished copies from last time
    fs.mkdirSync(path.join(this.dir, 'files'), { recursive: true });
    this.version = (() => { try { return fs.readFileSync(path.join(app, 'version.txt'), 'utf8').trim(); } catch { return ''; } })();
    const first = path.join(app, 'connect.json'), link = readJson(first);
    this.config = { ...readJson(this.file) };
    if (link?.url && link?.key) { Object.assign(this.config, { url: link.url, key: link.key }); this.save(); fs.rmSync(first, { force: true }); } // the key is kept in one place only
    this.openInbox(folder);
  }
  save() { const t = `${this.file}.tmp`; fs.writeFileSync(t, JSON.stringify(this.config, null, 1), { mode: 0o600 }); fs.renameSync(t, this.file); }

  // ---- talking to the server
  async call(where, body, more = {}) {
    let r;
    try { r = await fetch(this.config.url + where, { method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${this.config.key}` }, body, ...more }); } catch { throw later(); }
    if (r.ok) return r;
    const why = (await r.json().catch(() => ({}))).error;
    if (r.status === 403) { this.refused = true; throw later(); }
    if (r.status >= 500 || !why) throw later();
    throw new UserError(why);
  }
  async send(tmp, query) {
    await this.call(`/desktop/file?${new URLSearchParams(query)}`, await fs.openAsBlob(tmp));
    this.say(`Sent ${query.name}`);
  }
  async state() {
    return JSON.stringify({ service: this.service, slicers: (await this.launcher.list()).map(s => s.id), slices: await this.slicer.models().catch(() => []), downloads: !!this.dl().since, move: !!this.dl().move, folder: this.sendDir, bad: this.inboxView().bad, version: this.version, autostart: this.autostart.file ? this.autostart.on : null });
  }
  changed() { if (this.online) this.state().then(s => this.call('/desktop/state', s)).catch(() => {}); }

  /** Keeps one line open and does what comes in over it. Ends when the line does. */
  async listen() {
    const stop = new AbortController(); this.stop = stop;
    let quiet; const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => stop.abort(), SILENCE_MS); };
    heard();
    try {
      const r = await this.call('/desktop/wait', await this.state(), { signal: stop.signal });
      let text = '';
      for await (const c of r.body.pipeThrough(new TextDecoderStream())) {
        heard(); text += c;
        const lines = text.split('\n'); text = lines.pop();
        for (const l of lines) if (l.trim()) this.take(JSON.parse(l));
      }
    } catch (e) { if (!e.again && e.name !== 'AbortError' && e.name !== 'TypeError') this.say(e.message); } finally { clearTimeout(quiet); stop.abort(); this.online = false; }
  }
  take(m) {
    if (m.do === 'hello') { this.online = true; this.told = false; this.say(`Connected to ${this.config.url}`); return; }
    if (m.do === 'replaced') { this.replaced = true; return; }
    this.act(m).then(result => this.call('/desktop/done', JSON.stringify({ ref: m.ref, result })), e => this.call('/desktop/done', JSON.stringify({ ref: m.ref, error: e.again ? 'The model could not be fetched.' : e.message }))).catch(() => {});
  }
  async act(m) {
    if (this.service && !['slice', 'choices'].includes(m.do)) throw new UserError('The slicer on the server only slices.');
    if (m.do === 'downloads') return this.watchDownloads(!!m.on, Date.now(), { move: m.move, all: m.all === true });
    if (m.do === 'autostart') { this.autostart.turn(!!m.on); return this.changed(); }
    if (m.do === 'choices') return this.slicer.choices(m.model, m.nozzle);
    if (!['open', 'slice'].includes(m.do)) throw new UserError('Update Print Bench Desktop to do this.');
    const name = String(m.name || '');
    if (!SHAPES.test(name) || !/^\/open\/[\w-]+\/[\w.-]+$/.test(m.path)) throw new UserError('That is not a model.');
    const tmp = path.join(this.dir, 'files', randomUUID());
    try {
      let r; try { r = await fetch(this.config.url + m.path, { redirect: 'error' }); } catch { throw later(); }
      if (!r.ok) throw later();
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
      if (m.do === 'slice') return await this.slice(m, tmp, name);
      this.say(`Opening ${name} in ${await this.launcher.open(m.with, tmp, name)}`);
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  /** Slices without a window and sends the result back. Every choice is checked again here, so the server can't make a slicer do anything else. */
  async slice(m, tmp, name) {
    this.say(`Slicing ${name}`);
    const { file, ext } = await this.slicer.slice(tmp, name, m.want);
    try { await this.send(file, { name, from: 'slice', job: String(m.job) }); } finally { fs.rmSync(file, { force: true }); }
    return { ext };
  }

  // ---- files going to the server
  dl() { return this.dlState ??= { since: 0, done: [], ...this.config.downloads }; }
  saveDl() { this.config.downloads = this.dl(); this.save(); }
  async bringIn(tmp, name, folder, site) { await this.send(tmp, { name, folder, site, from: 'download' }); }
  async takeSliced(tmp, name, folder) { await this.send(tmp, { name, folder, from: 'folder' }); }
  skips(folder) { return folder === 'Sent' || folder === 'From Downloads'; }
  /** What was sent is kept, out of the way. */
  putAway(file, name) {
    const dir = path.join(this.sendDir, 'Sent'); fs.mkdirSync(dir, { recursive: true });
    let to = path.join(dir, name);
    for (let n = 2; fs.existsSync(to); n++) to = path.join(dir, name.replace(/(\.gcode)?\.[^.]+$/i, end => ` (${n})${end}`));
    fs.renameSync(file, to);
  }
  async sweep(now) {
    if (!this.online || this.service) return;
    for (const f of ['sweepInbox', 'sweepDownloads']) await this[f](now).catch(e => { if (!e.again) this.say(e.message); });
  }

  async run() {
    this.clock = setInterval(() => this.sweep(), 4000);
    while (!this.closed) {
      this.refused = this.replaced = false;
      await this.listen();
      if (this.closed) return 0;
      if (this.refused) { this.say('This desktop was disconnected in Print Bench. To connect it again, open Settings there and choose Connect a desktop.'); return 2; }
      if (this.replaced) { this.say('Another copy of Print Bench Desktop took over this connection, so this one stops.'); return 2; }
      if (!this.told) this.say(`Can't reach Print Bench at ${this.config.url}. Trying again until it answers.`);
      this.told = true;
      await new Promise(r => { setTimeout(r, this.waitMs); });
    }
    return 0;
  }
  close() { this.closed = true; clearInterval(this.clock); this.stop?.abort(); }
}
Object.assign(Desktop.prototype, Object.fromEntries(Object.entries({ ...inbox, ...downloads }).filter(([k]) => !Object.hasOwn(Desktop.prototype, k))));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = net.createServer(), pipe = process.platform === 'win32' ? `\\\\.\\pipe\\print-bench-desktop-${createHash('sha256').update(os.homedir().toLowerCase()).digest('hex').slice(0, 16)}` : null;
  if (pipe) await new Promise(ok => { only.on('error', () => { console.log('Print Bench Desktop is already running.'); process.exit(2); }); only.listen(pipe, ok); });
  const d = new Desktop({ downloadsDir: await downloadsFolder() });
  if (!d.config.url) { console.log('This copy is not connected yet. In Print Bench, open Settings and choose Connect a desktop.'); process.exit(2); }
  console.log(`Print Bench Desktop\nAnything you save in ${d.sendDir} is sent to Print Bench.\nKeep this window open, or minimize it.\n`);
  process.exit(await d.run());
}
