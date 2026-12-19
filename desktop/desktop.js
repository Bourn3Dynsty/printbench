// Print Bench Desktop: runs on the PC where you slice, while Print Bench itself runs on a server.
// It opens models in your slicer when you ask for it in Print Bench, sends what you save in one folder, and, if you
// turn it on, copies the models you download or put in folders you choose. It calls the server and opens no port of its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Launcher } from '../lib/launch.js';
import { inbox } from '../lib/inbox.js';
import { downloads, downloadsFolder } from '../lib/downloads.js';
import { watched, desktopFolder, pickFolder } from '../lib/watched.js';
import { SHAPES } from '../lib/shapes.js';
import { Autostart } from '../lib/startup.js';
import { Slicer } from '../lib/slice.js';
import { UserError } from '../lib/errors.js';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), SILENCE_MS = 60000;
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** The server can't be reached right now. The file stays where it is and is tried again. */
const later = () => Object.assign(new Error('Print Bench is not reachable.'), { again: true });

export class Desktop {
  constructor({ home = path.join(os.homedir(), '.print-bench'), folder = path.join(os.homedir(), 'Print Bench'), downloadsDir, desktopDir, pick = pickFolder, app = APP, launcher = new Launcher(), slicer, autostart = new Autostart(path.join(app, '..'), undefined, { name: 'Print Bench Desktop.cmd', run: 'Print Bench Desktop.cmd' }), say = console.log, waitMs = 5000, service = false } = {}) {
    Object.assign(this, { service, slicer: slicer || new Slicer({ launcher }), home, app, launcher, autostart, say, waitMs, downloadsDir, desktopDir, pick, sendDir: folder, dir: path.join(home, 'work'), file: path.join(home, 'desktop.json') });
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
    return JSON.stringify({ service: this.service, own: true, tune: true, slicers: (await this.launcher.list()).map(s => s.id), slices: await this.slicer.models().catch(() => []), downloads: !!this.dl().since, move: !!this.dl().move, alerts: this.config.alerts !== false, backups: this.config.backups !== false, kept: this.newestKept() || '', folder: this.sendDir, folders: this.foldersView(), bad: this.inboxView().bad, version: this.version, autostart: this.autostart.file && !process.env.PRINT_BENCH_APP ? this.autostart.on : null });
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
    if (m.do === 'alert') { if (!process.env.PRINT_BENCH_APP && (this.config.alerts !== false && !this.service)) this.notify(String(m.title || 'Print Bench'), String(m.body || '')); return; }
    this.act(m).then(result => this.call('/desktop/done', JSON.stringify({ ref: m.ref, result })), e => this.call('/desktop/done', JSON.stringify({ ref: m.ref, error: e.again ? 'The model could not be fetched.' : e.message, ...(e.detail && { detail: e.detail }) }))).catch(() => {});
  }
  async act(m) {
    if (this.service && !['slice', 'choices'].includes(m.do)) throw new UserError('The slicer on the server only slices.');
    if (m.do === 'downloads') return this.watchDownloads(!!m.on, Date.now(), { move: m.move, all: m.all === true });
    if (m.do === 'folders') { await this.changeFolders(m); await this.call('/desktop/state', await this.state()).catch(() => {}); return; }
    if (m.do === 'autostart') { this.autostart.turn(!!m.on); return this.changed(); }
    if (m.do === 'alerts' || m.do === 'backups') { this.config[m.do] = !!m.on; this.save(); if (m.do === 'backups' && m.on) this.nextBackup = 0; return this.changed(); }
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
  async bringIn(tmp, name, folder, site, from = 'download') { await this.send(tmp, { name, folder, site, from }); }
  async takeSliced(tmp, name, folder) { await this.send(tmp, { name, folder, from: 'folder' }); }
  skips(folder) { return folder === 'Sent' || folder === 'From Downloads' || folder === 'Backups'; }
  /** What was sent is kept, out of the way. */
  putAway(file, name) {
    const dir = path.join(this.sendDir, 'Sent'); fs.mkdirSync(dir, { recursive: true });
    let to = path.join(dir, name);
    for (let n = 2; fs.existsSync(to); n++) to = path.join(dir, name.replace(/(\.gcode)?\.[^.]+$/i, end => ` (${n})${end}`));
    fs.renameSync(file, to);
  }
  async sweep(now) {
    if (!this.online || this.service) return;
    for (const f of ['sweepInbox', 'sweepDownloads', 'sweepFolders', 'keepBackup']) await this[f](now).catch(e => { if (!e.again) this.say(e.message); });
  }

  // ---- a copy of the server's data on this PC, in case the server's disk fails
  backupDir() { return path.join(this.sendDir, 'Backups'); }
  keptBackups() { try { return fs.readdirSync(this.backupDir()).filter(f => /^printbench-\d{4}-\d\d-\d\d\.db$/.test(f)).sort(); } catch { return []; } }
  newestKept() { return this.keptBackups().pop()?.slice(11, 21); }
  /** Every few hours: fetches the server's newest daily copy if this PC doesn't have it, and keeps the last 14. */
  async keepBackup(now = Date.now()) {
    if (this.config.backups === false || now < (this.nextBackup || 0)) return;
    this.nextBackup = now + 6 * 3600000;
    const r = await this.call('/desktop/backup', JSON.stringify({ have: this.keptBackups() }));
    if (r.status === 204) return;
    const name = r.headers.get('x-name') || '';
    if (!/^printbench-\d{4}-\d\d-\d\d\.db$/.test(name)) { await r.body?.cancel(); return; }
    fs.mkdirSync(this.backupDir(), { recursive: true });
    const tmp = path.join(this.backupDir(), `${name}.part`);
    try { await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp)); fs.renameSync(tmp, path.join(this.backupDir(), name)); } finally { fs.rmSync(tmp, { force: true }); }
    for (const old of this.keptBackups().slice(0, -14)) fs.rmSync(path.join(this.backupDir(), old), { force: true });
    this.say(`Kept a copy of Print Bench's data from ${name.slice(11, 21)}`); this.changed();
  }

  /** A notification on this PC. The words go as environment values, never into a command line. */
  notify(title, body) {
    if (this.notifier) return this.notifier(title, body);
    const env = { ...process.env, PB_TITLE: title.slice(0, 120), PB_BODY: body.slice(0, 300) };
    let p;
    if (process.platform === 'win32') {
      const ps = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $x = $t.GetElementsByTagName('text'); $x.Item(0).AppendChild($t.CreateTextNode($env:PB_TITLE)) > $null; $x.Item(1).AppendChild($t.CreateTextNode($env:PB_BODY)) > $null; [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($t))";
      p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { env, windowsHide: true, stdio: 'ignore' });
    } else if (process.platform === 'darwin') p = spawn('osascript', ['-e', 'display notification (system attribute "PB_BODY") with title (system attribute "PB_TITLE")'], { env, stdio: 'ignore' });
    else p = spawn('notify-send', ['-a', 'Print Bench', title, body], { env, stdio: 'ignore' });
    p.on('error', () => this.say(`${title}: ${body}`));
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
Object.assign(Desktop.prototype, Object.fromEntries(Object.entries({ ...inbox, ...downloads, ...watched }).filter(([k]) => !Object.hasOwn(Desktop.prototype, k))));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = net.createServer(), pipe = process.platform === 'win32' ? `\\\\.\\pipe\\print-bench-desktop-${createHash('sha256').update(os.homedir().toLowerCase()).digest('hex').slice(0, 16)}` : null;
  if (pipe) await new Promise(ok => { only.on('error', () => { console.log('Print Bench Desktop is already running.'); process.exit(2); }); only.listen(pipe, ok); });
  const d = new Desktop({ downloadsDir: await downloadsFolder(), desktopDir: await desktopFolder() });
  if (!d.config.url) { console.log('This copy is not connected yet. In Print Bench, open Settings and choose Connect a desktop.'); process.exit(2); }
  console.log(`Print Bench Desktop\nAnything you save in ${d.sendDir} is sent to Print Bench.\nKeep this window open, or minimize it.\n`);
  process.exit(await d.run());
}
