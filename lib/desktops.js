// Your own desktop, when Print Bench runs on a server: a small helper there keeps a line open to this app, so a click
// here can open a model in a slicer there. The helper always calls the server, so the desktop opens no port.
// It can only be asked for a few fixed things, and it decides itself which programs those may start.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { NAMES } from './launch.js';
import { MODELS } from './models.js';
import { SIDECAR } from './sidecar.js';
import { UserError } from './errors.js';

const BEAT_MS = 20000, OPEN_MS = 90000;
const short = (v, max) => String(v ?? '').trim().slice(0, max);

export const desktops = {
  desks: null, // key -> { res, state, asked: what it still has to answer }
  /** The slicer container on the server counts as one, but there is nobody in front of it: ask for it with all. */
  desktopView(all) {
    return this.keyList().filter(k => k.kind === 'desktop').map(k => {
      const d = this.desks?.get(k.id);
      return { id: k.id, name: k.name, online: !!d, seen: k.seen, slicers: d?.state.slicers || [], slices: d?.state.slices || [], service: !!d?.state.service || k.name === SIDECAR, alerts: !!d?.state.alerts, backups: !!d?.state.backups, kept: d?.state.kept || '', downloads: !!d?.state.downloads, move: !!d?.state.move, bad: d?.state.bad || [] };
    }).filter(v => all || !v.service);
  },
  /** What only the owner sees: where its folder is, and whether it starts by itself. */
  desktopList() {
    return this.desktopView(true).map(v => { const s = this.desks?.get(v.id)?.state; return { ...v, folder: s?.folder || '', folders: s?.folders ?? null, autostart: s?.autostart ?? null, version: s?.version || '' }; });
  },
  dropDesktop(id) { const d = this.desks?.get(id); if (d) { this.desks.delete(id); clearInterval(d.beat); d.res.destroy(); for (const a of d.asked.values()) a.no(new UserError('Your desktop went offline.', { status: 503 })); } },

  /** Asks a desktop for something and waits for its answer. */
  tellDesktop(id, what, ms = 15000) {
    const d = this.desks?.get(id);
    if (!d) throw new UserError("That desktop isn't connected. Check that it is on and that Print Bench Desktop is running there.", { status: 503 });
    const ref = randomUUID();
    return new Promise((ok, no) => {
      const t = setTimeout(() => d.asked.get(ref)?.no(new UserError('Your desktop did not answer in time.', { status: 504 })), ms);
      const end = fn => v => { clearTimeout(t); d.asked.delete(ref); fn(v); };
      d.asked.set(ref, { ok: end(ok), no: end(no) });
      d.res.write(`${JSON.stringify({ ...what, ref })}\n`);
    });
  },
  /** Alerts on the desktops that show them: a print finished or failed, or something needs you. Nobody answers these. */
  alertDesktops(kind, title, body) {
    if (!['done', 'problem', 'ask', 'care'].includes(kind)) return;
    for (const d of this.desks?.values() || []) if (d.state.alerts && !d.state.service) d.res.write(`${JSON.stringify({ do: 'alert', kind, title: short(title, 120), body: short(body, 300) })}\n`);
  },
  async openOnDesktop(id, shapeId, which) {
    const s = this.shape(shapeId), name = NAMES[which];
    if (!name) throw new UserError('Choose a slicer.');
    await this.tellDesktop(id, { do: 'open', with: which, name: s.name, path: this.shapeLink(shapeId) }, OPEN_MS);
    return name;
  },

  /** Answers the helper. It shows its own key with every request. */
  async answerDesktop(req, res, url, max) {
    const say = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    const key = this.keyOf(/^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1]), at = p => req.method === 'POST' && url.pathname === p;
    if (key?.kind !== 'desktop') { req.resume(); return say(403, { error: 'This desktop is no longer connected to Print Bench.' }); }
    if (at('/desktop/file')) {
      const tmp = path.join(this.dir, 'files', `upload-${randomUUID()}`), q = k => url.searchParams.get(k) || '';
      let size = 0;
      const cap = new Transform({ transform(c, _e, cb) { size += c.length; cb(size > max ? new UserError('That file is over 2 GB.', { status: 413 }) : null, c); } });
      try {
        await pipeline(req, cap, fs.createWriteStream(tmp));
        if (q('from') === 'slice') this.takeSlice(tmp, q('job'), key.id);
        else if (['download', 'watched'].includes(q('from'))) await this.bringIn(tmp, q('name'), q('folder'), q('site'), q('from'));
        else await this.takeSliced(tmp, q('name'), q('folder'));
      } finally { fs.rmSync(tmp, { force: true }); }
      return say(200, { ok: true });
    }
    let text = '';
    for await (const c of req) { text += c; if (text.length > 5e5) return say(413, { error: 'Too much data.' }); }
    let b; try { b = JSON.parse(text || '{}') || {}; } catch { return say(400, { error: 'That request could not be read.' }); }
    const d = this.desks?.get(key.id);
    if (at('/desktop/done')) {
      const a = d?.asked.get(String(b.ref));
      if (a) { if (b.error) a.no(Object.assign(new UserError(short(b.error, 300), { status: 502 }), b.detail && { detail: short(b.detail, 1500) })); else a.ok(b.result); }
      return say(200, { ok: true });
    }
    const state = {
      slicers: (Array.isArray(b.slicers) ? b.slicers : []).filter(x => Object.hasOwn(NAMES, x)).slice(0, 10).map(id => ({ id, name: NAMES[id] })),
      slices: (Array.isArray(b.slices) ? b.slices : []).filter(x => Object.hasOwn(MODELS, x)).slice(0, 10),
      service: b.service === true, own: b.own === true, tune: b.tune === true, downloads: !!b.downloads, move: b.move === true, alerts: b.alerts === true, backups: b.backups === true, kept: short(b.kept, 40), folder: short(b.folder, 300), version: short(b.version, 40), autostart: typeof b.autostart === 'boolean' ? b.autostart : null,
      folders: Array.isArray(b.folders) ? b.folders.slice(0, 20).map(x => ({ path: short(x?.path, 400), desktop: x?.desktop === true, here: x?.here !== false })) : null, // null: an older helper that can't
      bad: (Array.isArray(b.bad) ? b.bad : []).slice(0, 20).map(x => ({ name: short(x?.name, 150), why: short(x?.why, 300) })),
    };
    if (at('/desktop/backup')) { // the newest daily copy of the data, unless the desktop has it already
      const dir = path.join(this.dir, 'backups'), name = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^printbench-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().pop() : null;
      if (!name || (Array.isArray(b.have) && b.have.includes(name))) { res.writeHead(204); return res.end(); }
      const file = path.join(dir, name);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'X-Name': name, 'Cache-Control': 'no-store' });
      return pipeline(fs.createReadStream(file), res).catch(() => res.destroy());
    }
    if (at('/desktop/state')) { if (d) { d.state = state; this.changed(); } return say(200, { ok: true }); }
    if (!at('/desktop/wait')) return say(404, { error: 'Not found' });

    this.desks ??= new Map();
    if (d) { d.res.write('{"do":"replaced"}\n'); d.res.end(); clearInterval(d.beat); for (const a of d.asked.values()) a.no(new UserError('Your desktop connected again. Try once more.', { status: 503 })); }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('{"do":"hello"}\n');
    const mine = { res, state, asked: new Map(), beat: setInterval(() => res.write('\n'), BEAT_MS) };
    this.desks.set(key.id, mine);
    res.on('error', () => {});
    res.on('close', () => { clearInterval(mine.beat); if (this.desks.get(key.id) === mine) { this.dropDesktop(key.id); if (!this.closed) this.changed(); } });
    this.changed();
  },
};
