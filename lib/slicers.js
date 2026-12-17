// Lets slicers send files here. They already know how to send to OctoPrint or Moonraker, so the few
// requests they make are answered the same way. Sending never starts a printer: "print" means "add to the queue".
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { baseName, ACTIVE } from './models.js';
import { UserError } from './errors.js';

const hash = t => createHash('sha256').update(t).digest('hex');
const ROUTES = /^\/(api\/(version|settings|printerprofiles|printer|job|login|connection|status|files\/(local|sdcard)(\/[^/]*)?)|server\/(info|files\/upload))$/;
export const forPrograms = pathname => ROUTES.test(pathname);

/** Reads an upload form: short text fields, and one file that goes straight to disk. */
export async function readForm(req, file, max) {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(req.headers['content-type'] || '');
  if (!boundary) throw new UserError('That upload could not be read.');
  const end = Buffer.from(`\r\n--${boundary[1] ?? boundary[2]}`), fields = {}, out = await fs.promises.open(file, 'w');
  let buf = Buffer.from('\r\n'), mode = 'body', part = null, name = null, size = 0, count = 0;
  const take = async b => {
    if (!b.length || !part) return;
    if (part.file) { size += b.length; if (size > max) throw new UserError('That file is over 2 GB.', { status: 413 }); await out.write(b); } else {
      part.text += b.toString('utf8'); if (part.text.length > 4000) throw new UserError('That upload could not be read.');
    }
  };
  const close = () => { if (part && !part.file) fields[part.name] = part.text; part = null; };
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) { // so that a refusal still reaches the slicer
      if (mode === 'done') continue;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      for (;;) {
        if (mode === 'body') {
          const i = buf.indexOf(end);
          if (i < 0) { const safe = Math.max(0, buf.length - end.length); await take(buf.subarray(0, safe)); buf = buf.subarray(safe); break; }
          await take(buf.subarray(0, i)); close(); buf = buf.subarray(i + end.length); mode = 'next';
        }
        if (mode === 'next') {
          if (buf.length < 2) break;
          if (buf[0] === 45 && buf[1] === 45) { mode = 'done'; break; }
          mode = 'head';
        }
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) { if (buf.length > 16384) throw new UserError('That upload could not be read.'); break; }
        const head = buf.subarray(0, i).toString('utf8'), line = /^content-disposition:(.*)$/im.exec(head)?.[1] || '';
        const what = /[; ]name="([^"]*)"/i.exec(line)?.[1] || '', star = /filename\*=UTF-8''([^;\s]+)/i.exec(line)?.[1], plain = /filename="((?:\\.|[^"\\])*)"/i.exec(line)?.[1];
        if (++count > 40) throw new UserError('That upload could not be read.');
        if ((star ?? plain) === undefined) part = { name: what, text: '' };
        else if (name === null) { try { name = star ? decodeURIComponent(star) : plain.replace(/\\(.)/g, '$1'); } catch { name = plain || ''; } part = { file: true }; }
        else throw new UserError('Send one file at a time.');
        buf = buf.subarray(i + 4); mode = 'body';
      }
    }
  } finally { await out.close(); }
  if (mode !== 'done') throw new UserError('The upload was cut off. Send it again.');
  return { fields, name, size };
}

export const slicers = {
  // ---- keys: what a program shows instead of a password. Only a fingerprint is kept.
  keyList() { return this.db.all('SELECT id, name, kind, printer_id, created, seen FROM keys ORDER BY id'); },
  addKey({ name, kind, printerId }) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw new UserError('Give it a name.');
    if (!['slicer', 'read', 'desktop', 'assistant', 'assistant-control'].includes(kind)) throw new UserError('Choose what it is for.');
    if (this.keyList().length >= 50) throw new UserError('Fifty is the most. Remove one first.');
    const key = randomBytes(16).toString('hex'), printer = kind === 'slicer' && printerId ? this.printer(printerId).id : null;
    this.db.run('INSERT INTO keys (name, kind, token, printer_id, created) VALUES (?, ?, ?, ?, ?)', name, kind, hash(key), printer, Date.now());
    return key;
  },
  removeKey(id) { this.db.run('DELETE FROM keys WHERE id = ?', id); this.lastSent?.delete(id); this.dropDesktop(id); this.changed(); },
  keyOf(text) {
    const k = text && this.db.get('SELECT id, name, kind, printer_id, seen FROM keys WHERE token = ?', hash(String(text).trim()));
    if (k && Date.now() - (k.seen || 0) > 60000) this.db.run('UPDATE keys SET seen = ? WHERE id = ?', Date.now(), k.id);
    return k || null;
  },

  /** A file that arrived from a slicer joins a queue if the slicer asked to print it. */
  queueSent(key, id, plateText) {
    const { meta } = this.file(id), plate = meta.plates.find(p => p.index === parseInt(plateText)) || meta.plates[0];
    try {
      if (key.printer_id) this.enqueue({ fileId: id, printerId: key.printer_id, plate: plate.index }); else this.addWaiting({ fileId: id, plate: plate.index, note: `From ${key.name}` });
    } catch (e) { throw new UserError(`Saved under Files, but not queued. ${e.message}`, { status: 422 }); }
  },

  /** For dashboards such as Home Assistant: what each printer is doing, and nothing that could control it. */
  shortStatus() {
    return { printers: this.db.all('SELECT id, name, model FROM printers ORDER BY id').map(p => {
      const s = this.drivers.get(p.id).status, busy = ACTIVE.has(s.state), t = x => (x ? { now: Math.round(x.temp), target: Math.round(x.target || 0) } : null);
      return { id: p.id, name: p.name, model: p.model, online: !!s.online, state: s.state, print: busy ? baseName(s.jobName) : null, progress: busy ? s.progress : null, minutes_left: busy && s.remaining > 0 ? Math.round(s.remaining / 60) : null, nozzle: t(s.nozzles?.[s.tool] || s.nozzles?.[0]), bed: t(s.bed), problems: (s.errors || []).map(e => e.text || e.message || String(e)) };
    }), waiting: this.db.get('SELECT COALESCE(SUM(copies), 0) AS n FROM waiting').n };
  },

  /** Answers one request from a slicer or another program. */
  async answerProgram(req, res, pathname, max) {
    const say = (status, body, headers) => { res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const { method } = req, key = this.keyOf(req.headers['x-api-key'] || /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1]);
    const refuse = (status, text) => { req.resume(); say(status, text); };
    if (!key) return refuse(403, 'Print Bench does not know this key. Make one under Settings, Slicers and other programs.');
    if (pathname === '/api/status') return method !== 'GET' ? refuse(405, 'Only reading is possible here.') : key.kind === 'read' ? say(200, this.shortStatus()) : refuse(403, 'This key is not for reading the status. Make one for a dashboard.');
    if (key.kind !== 'slicer') return refuse(403, 'This key is not for a slicer. Make one for a slicer.');
    if (method === 'GET') {
      const st = key.printer_id ? this.drivers.get(key.printer_id)?.status : null;
      if (pathname === '/api/version') return say(200, { api: '0.1', server: '1.10.0', text: 'OctoPrint 1.10.0 (Print Bench)' }); // slicers insist on that first word
      if (pathname === '/server/info') return say(200, { result: { moonraker_version: 'Print Bench', klippy_connected: true, klippy_state: 'ready', components: ['file_manager'], registered_directories: ['gcodes'], warnings: [], api_version: [1, 5, 0], api_version_string: '1.5.0' } });
      if (pathname === '/api/settings') return say(200, { feature: { sdSupport: false }, webcam: { webcamEnabled: false }, plugins: {} });
      if (pathname === '/api/printerprofiles') return say(200, { profiles: { _default: { id: '_default', name: key.name, model: 'Print Bench', current: true, default: true } } });
      // Always ready: a slicer may send at any time, because nothing starts by itself.
      if (pathname === '/api/printer') return say(200, { temperature: {}, sd: { ready: false }, state: { text: 'Operational', flags: { operational: true, ready: true, printing: false, paused: false, pausing: false, cancelling: false, error: false, closedOrError: false, sdReady: false } }, ...(st?.online && { printbench: st.state }) });
      if (pathname === '/api/job') return say(200, { job: { file: { name: '' } }, progress: { completion: null, printTime: null, printTimeLeft: null }, state: 'Operational' });
      return refuse(404, 'Not found');
    }
    if (method !== 'POST') return refuse(404, 'Not found');
    if (pathname === '/api/login') { req.resume(); return say(200, { name: key.name, active: true, groups: [] }); }
    if (pathname === '/api/connection') { req.resume(); res.writeHead(204); return res.end(); }
    this.lastSent ??= new Map();
    const moon = pathname === '/server/files/upload';
    if (!moon && pathname.split('/').length > 4) { // "now print what I just sent"
      let text = ''; for await (const c of req) { text += c; if (text.length > 1e4) return refuse(413, 'Too much data.'); }
      let b; try { b = JSON.parse(text); } catch { b = {}; }
      const last = this.lastSent.get(key.id);
      if (b.command === 'select' && (b.print === true || b.print === 'true')) {
        if (!last || decodeURIComponent(pathname.split('/').pop()) !== last.slug) return say(404, 'Send the file again.');
        try { this.queueSent(key, last.id); } catch (e) { return say(e.status || 400, e.message); }
        this.lastSent.delete(key.id);
      }
      res.writeHead(204); return res.end();
    }
    if (!moon && !/\/(local|sdcard)$/.test(pathname)) return refuse(404, 'Not found');
    const tmp = path.join(this.dir, 'files', `upload-${randomUUID()}`);
    try {
      const { fields, name } = await readForm(req, tmp, max);
      if (name === null) throw new UserError('There was no file in that upload.');
      const folder = String(fields.path || '').split(/[\\/]/).filter(x => x && x !== '.').pop() || '', made = await this.addAny(tmp, name, folder), wants = fields.print === 'true';
      const slug = `${made.id}-${name.split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]+/g, '_')}`;
      if (made.shape && wants) throw new UserError('Saved under Models. Slice it first, then print.', { status: 422 });
      if (!made.shape) { this.lastSent.set(key.id, { id: made.id, slug }); if (wants) this.queueSent(key, made.id, fields.plateindex); }
      if (moon) return say(201, { item: { path: slug, root: 'gcodes' }, print_started: false, print_queued: wants, action: 'create_file' });
      const url = `http://${/^[\w.:[\]-]+$/.test(req.headers.host || '') ? req.headers.host : 'localhost'}/api/files/local/${slug}`;
      return say(201, { files: { local: { name: slug, path: slug, origin: 'local', refs: { resource: url } } }, done: true, effectivePrint: false, effectiveSelect: false }, { Location: url });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return refuse(e.status === 409 ? 422 : e.status, e.message);
    } finally { fs.rmSync(tmp, { force: true }); }
  },
};
