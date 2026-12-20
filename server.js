import http from 'node:http';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import { Manager } from './lib/manager.js';
import { UserError } from './lib/errors.js';
import { Access, Tailscale, Autostart, asking } from './lib/access.js';
import { cleanReport } from './lib/report.js';
import { Launcher } from './lib/launch.js';
import { Slicer } from './lib/slice.js';
import { linkSidecar } from './lib/sidecar.js';
import { Meanings } from './lib/meanings.js';
import { Firmware } from './lib/firmware.js';
import { MakerWorld } from './lib/makerworld.js';
import { Printables, readModelLink, fetchModelFile } from './lib/sites.js';
import { metricsText, metricsAllowed } from './lib/metrics.js';
import { HomeAssistant } from './lib/homeassistant.js';
import { BambuCloud } from './lib/bambucloud.js';
import { Stores, orderPlan, openShortLink } from './lib/stores.js';
import { downloadsFolder } from './lib/downloads.js';
import { KINDS, Push, cleanOptions, isQuiet } from './lib/alerts.js';
import { Hooks } from './lib/hooks.js';
import { openWithRescue } from './lib/backup.js';
import { kit, kitVersion } from './lib/kit.js';
import { packUp, unpackHere, approve, settleIn, daysKept, backToDay } from './lib/move.js';
import { forPrograms } from './lib/slicers.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const POLICY = "default-src 'self'; img-src 'self' data: blob: https://makerworld.bblmw.com https://public-cdn.bblmw.com https://media.printables.com https://cdn.shopify.com https://store.bblcdn.com https://store.bblcdn.eu; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
const MAX_UPLOAD = 2 * 1024 ** 3;
// The secure name only works over HTTPS. On a home network without it, a plain cookie is used instead.
const COOKIE = '__Host-print-bench', PLAIN = 'print-bench';

const upTo = (most, size = 0) => new Transform({ transform(c, _e, cb) { size += c.length; cb(size > most ? new UserError(most < 1e9 ? 'That file is too large.' : 'That file is over 2 GB.', { status: 413 }) : null, c); } });
// The apps for Windows and Android. apps/ready is filled by "npm run apps".
const APPS = { windows: { file: 'Print-Bench.exe', type: 'application/vnd.microsoft.portable-executable' }, android: { file: 'Print-Bench.apk', type: 'application/vnd.android.package-archive' },
  // Not as Firefox's own type: Firefox refuses to install straight from a plain http address, but takes a downloaded file.
  firefox: { file: 'Print-Bench-cart.xpi', type: 'application/octet-stream' } };
const appsHere = () => {
  let made = {}; try { made = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'ready', 'versions.json'), 'utf8')); } catch { /* came without them */ }
  return Object.fromEntries(Object.entries(APPS).filter(([k, a]) => made[k] && fs.existsSync(path.join(ROOT, 'apps', 'ready', a.file))).map(([k, a]) => [k, { version: String(made[k]), size: fs.statSync(path.join(ROOT, 'apps', 'ready', a.file)).size, link: `/app/${k}`,
    ...(k === 'firefox' && { signed: fs.readFileSync(path.join(ROOT, 'apps', 'ready', a.file)).includes('META-INF/mozilla.rsa') }) }]));
};
const deviceName = ua => {
  if (/PrintBenchApp\//.test(ua || '')) return /Android/.test(ua) ? 'Android, Print Bench app' : 'Windows, Print Bench app';
  const os = /iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(ua || '')?.[0].replace('Macintosh', 'Mac') || 'Device';
  const app = /Edg|OPR|Firefox|FxiOS|CriOS|Chrome|Safari/.exec(ua || '')?.[0];
  return app ? `${os}, ${{ Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox', CriOS: 'Chrome' }[app] || app}` : os;
};

/**
 * Web servers over one app:
 *  - local:  for this PC only. No sign-in, and the only place where setup can be changed.
 *  - remote: what Tailscale passes other devices to. Everything needs a signed-in device.
 * Both listen on this PC only, so nothing on the home network can reach either one directly.
 *  - web:    for a home server or Docker. Open to the network, so everything needs a sign-in,
 *            and a signed-in device can change setup.
 */
export function createApp(manager, { remotePort = 8486, tailscale = new Tailscale(remotePort), autostart = new Autostart(ROOT), launcher = new Launcher(), makerworld = new MakerWorld(), printables = new Printables(), fetchFile = fetchModelFile, cloud = new BambuCloud({ dir: manager.dir }), home = new HomeAssistant({ manager }), stores = new Stores(), deliver, post, form, restart = () => {} } = {}) {
  const misses = new Map(); // wrong friend links, by address
  const STATIC = new Map(fs.readdirSync(path.join(ROOT, 'public')).map(f => {
    const body = fs.readFileSync(path.join(ROOT, 'public', f)), type = TYPES[path.extname(f)] || 'application/octet-stream';
    return ['/' + f, { body, type, zipped: /text|json/.test(type) ? zlib.gzipSync(body, { level: 9 }) : null, etag: `"${createHash('sha256').update(body).update(POLICY).digest('base64url').slice(0, 20)}"` }];
  }));
  const VERSION = createHash('sha256').update([...STATIC].map(([k, f]) => k + f.etag).join()).digest('base64url').slice(0, 12); // of the page
  const access = new Access(manager.db), push = new Push(manager.db, access, deliver), hooks = new Hooks(manager.db, post, () => access.get('phone_url') || '', form);
  // A picture for an alert. Phones fetch it without signing in, so its address can't be guessed and stops working after a day.
  const shots = new Map();
  const shoot = async id => {
    const d = manager.drivers.get(id);
    if (!d?.status.online) return null;
    let t;
    const f = await Promise.race([d.nextFrame(0, 'small'), new Promise(r => { t = setTimeout(() => r(null), 5000); })]).catch(() => null);
    clearTimeout(t);
    if (!f) return null;
    for (const [k, s] of shots) if (s.until < Date.now() || shots.size >= 40) shots.delete(k);
    const name = `/shot/${randomUUID()}.jpg`;
    shots.set(name, { buf: f.buf, until: Date.now() + 86400000 });
    return name;
  };
  const alertPhones = async (kind, title, body, id) => {
    if (!push.listeners(kind, id).length) return;
    const image = id && ['done', 'problem', 'layer'].includes(kind) ? await shoot(id) : null;
    await push.send(kind, title, body, id, undefined, { ...(image && { image }), ...(manager.drivers.get(id)?.status.state === 'printing' && { pause: true }) });
  };
  // The apps for Windows and Android keep one line open for alerts, since web push doesn't work inside an app.
  const lines = new Set(), lately = []; let lastId = 0; // the last alerts, for an app that was away for a moment
  const alertApps = (kind, title, body, printerId, only) => {
    const a = { id: lastId = Math.max(Date.now(), lastId + 1), kind, title: String(title).slice(0, 120), body: String(body ?? '').slice(0, 400), printerId: printerId ?? null, ...(manager.drivers.get(printerId)?.status.state === 'printing' && { pause: true }) };
    if (!only) { lately.push(a); if (lately.length > 60) lately.shift(); }
    for (const l of lines) if (only ? l.sid === only.sid : wants(l, a)) tellApp(l, a);
  };
  const wants = (l, a) => l.kinds.includes(a.kind) && (!a.printerId || !l.options.printers || l.options.printers.includes(a.printerId));
  // What the printers are doing goes along with the line: at once when one starts, stops or needs someone, otherwise every 25 seconds.
  // So an app knows a print was running when the server goes quiet, and the widget on a phone has something to show.
  const nowLine = () => ({ id: Math.max(lastId, Date.now() - 1), now: manager.briefly() });
  let gist = '';
  manager.on('change', () => {
    if (!lines.size) return;
    const g = JSON.stringify(manager.briefly().map(p => [p.id, p.name, p.state, p.needs]));
    if (g === gist) return;
    gist = g; const t = `${JSON.stringify(nowLine())}\n`; for (const l of lines) { l.res.write(t); l.said = t.replace(/^\{"id":\d+/, ''); }
  });
  const tellApp = (l, a) => l.res.write(`${JSON.stringify({ ...a, silent: a.kind === 'progress' || (a.kind !== 'problem' && isQuiet(l.options.quiet)) })}\n`);
  const clients = new Map(); // response -> { sid: session id or null on this PC, out: where to write, behind }
  let pending, sent = {};
  manager.on('change', () => {
    pending ??= setTimeout(() => {
      pending = null;
      if (!clients.size) return;
      // Only what changed is sent: each printer by itself, and the other lists whole.
      const all = manager.snapshot(), news = {}, now = {};
      for (const [k, v] of Object.entries(all)) {
        if (k === 'printers') continue;
        now[k] = JSON.stringify(v);
        if (now[k] !== sent[k]) news[k] = v;
      }
      const fresh = all.printers.filter(p => (now[`p${p.id}`] = JSON.stringify(p)) !== sent[`p${p.id}`]);
      const order = now.order = all.printers.map(p => p.id).join();
      if (fresh.length || order !== sent.order) Object.assign(news, { printers: fresh, order: all.printers.map(p => p.id) });
      sent = now;
      const some = Object.keys(news).length > 0;
      for (const [res, c] of clients) {
        if (res.writableLength > 1e6) c.behind = true; // a stalled phone skips updates, then gets everything
        else if (c.behind) { c.behind = false; c.say(all); } else if (some) c.say(news);
      }
    }, 300);
  });
  manager.on('alert', (...a) => { manager.alertDesktops(...a); alertApps(...a); alertPhones(...a).catch(e => console.error(e.message)); hooks.send(...a).catch(e => console.error(e.message)); });
  const dropClients = test => { for (const l of lines) if (l.sid !== null && test(l.sid)) l.res.destroy(); for (const [res, { sid }] of clients) if (sid !== null && test(sid)) res.destroy(); };

  const json = (res, status, body, headers) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  const body = async (req, most) => { const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > most) throw new UserError('That is too large.', { status: 413 }); parts.push(c); } return Buffer.concat(parts); };
  const readJson = async req => {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 1e5) throw new UserError('Too much data.', { status: 413 }); }
    try { const v = s ? JSON.parse(s) : {}; if (v && typeof v === 'object') return req.said = v; } catch { /* below */ }
    throw new UserError('That request could not be read.');
  };

  const qr = async url => `data:image/svg+xml,${encodeURIComponent(await QRCode.toString(url, { type: 'svg', margin: 2 }))}`;
  const zips = req => /\bgzip\b/.test(req.headers['accept-encoding'] || '');

  async function route(req, res, door) {
    const local = door === 'local', web = door === 'web';
    const url = new URL(req.url, 'http://x'), { pathname } = url, { method } = req;
    // These two checks stop other websites from reaching this app through the browser.
    if (local && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return json(res, 403, { error: 'Open the app at http://localhost.' });
    if (pathname.startsWith('/detect/') && method === 'GET') { // the Obico ML server fetching one camera picture, with a link that works once
      const buf = manager.detectPicture(pathname.slice(8).replace(/\.jpg$/, ''));
      if (!buf) return json(res, 404, { error: 'This link has expired.' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'no-store' }); return res.end(buf);
    }
    if (pathname === '/mcp') return manager.answerAssistant(req, res); // AI assistants, with a key made for them
    if (forPrograms(pathname)) return manager.answerProgram(req, res, pathname, MAX_UPLOAD); // slicers show a key, which a website can't send from a browser
    if (pathname.startsWith('/desktop/')) return manager.answerDesktop(req, res, url, MAX_UPLOAD); // the same goes for the helper on a desktop
    if (pathname.startsWith('/open/') && (method === 'GET' || method === 'HEAD')) { // a slicer fetching one model
      const [, , token, name] = pathname.split('/'), s = manager.linked(token), file = s && manager.shapePath(s.id);
      if (!s || !fs.existsSync(file)) return json(res, 404, { error: 'This link has expired. Open the model from Print Bench again.' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '')}"`, 'Cache-Control': 'no-store' });
      return method === 'HEAD' ? res.end() : pipeline(fs.createReadStream(file), res).catch(() => {});
    }
    if (method === 'GET' && pathname.startsWith('/shot/')) {
      const s = shots.get(pathname);
      if (!s || s.until < Date.now()) return json(res, 404, { error: 'That picture is gone.' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': s.buf.length, 'Cache-Control': 'private, max-age=86400' });
      return res.end(s.buf);
    }
    // A phone shared something before the page's own helper was running: nothing is kept, the files page opens.
    if (method === 'POST' && pathname === '/share') { req.resume(); res.writeHead(303, { Location: '/#files' }); return res.end(); }
    if (method !== 'GET' && !(method === 'HEAD' && pathname.startsWith('/app/')) && req.headers['x-print-bench'] !== '1') return json(res, 403, { error: 'Request blocked.' });

    // A friend's own link: their requests and the print menu, nothing else. No sign-in, so a wrong link is slowed down.
    if (pathname.startsWith('/fapi/')) {
      const [, , token, what, a, b2] = pathname.split('/'), ip = req.socket.remoteAddress || '', miss = misses.get(ip);
      if (miss && miss.n >= 20 && Date.now() - miss.at < 600000) return json(res, 429, { error: 'Too many wrong links. Try again later.' });
      const friend = manager.friendBy(token);
      if (!friend) { misses.set(ip, { n: (miss && Date.now() - miss.at < 600000 ? miss.n : 0) + 1, at: Date.now() }); return json(res, 404, { error: 'This link does not work any more. Ask for a new one.' }); }
      const picture = file => {
        if (!file || !fs.existsSync(file)) return json(res, 404, { error: 'No picture.' });
        res.writeHead(200, { 'Content-Type': file.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
        return pipeline(fs.createReadStream(file), res).catch(() => {});
      };
      if (method === 'GET' && !what) return json(res, 200, manager.friendView(friend));
      if (method === 'GET' && what === 'thumb') return picture(manager.friendThumb(friend, Number(a), Number(b2) || 1));
      if (method === 'GET' && what === 'photo') return picture(manager.friendPhoto(friend, Number(a)));
      if (method === 'POST' && what === 'ask') { manager.friendAsk(friend, await readJson(req)); return json(res, 200, { ok: true }); }
      if (method === 'DELETE' && what === 'ask' && ['ask', 'wish'].includes(a)) { manager.friendTakeBack(friend, a, Number(b2)); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'Not found' });
    }
    if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/app/')) { // the apps themselves, open to anyone like the page is
      const a = APPS[pathname.slice(5)], file = a && path.join(ROOT, 'apps', 'ready', a.file);
      if (!file || !fs.existsSync(file)) return json(res, 404, { error: 'This copy of Print Bench came without that app.' });
      res.writeHead(200, { 'Content-Type': a.type, 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename="${a.file}"`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return method === 'HEAD' ? res.end() : pipeline(fs.createReadStream(file), res).catch(() => {});
    }
    if (method === 'GET' && !pathname.startsWith('/api/') && pathname !== '/metrics') { // the page itself holds nothing private
      const file = STATIC.get(pathname === '/' ? '/index.html' : /^\/f\/[\w-]+$/.test(pathname) ? '/friend.html' : pathname);
      if (!file) return json(res, 404, { error: 'Not found' });
      if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, { ETag: file.etag, 'Cache-Control': 'no-cache' }); return res.end(); }
      const zip = file.zipped && zips(req);
      res.writeHead(200, {
        ...(zip && { 'Content-Encoding': 'gzip' }), Vary: 'Accept-Encoding', ETag: file.etag,
        'Content-Type': file.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': POLICY,
      });
      return res.end(zip ? file.zipped : file.body);
    }

    const https = !web || req.headers['x-forwarded-proto'] === 'https', jar = https ? COOKIE : PLAIN, flags = `HttpOnly; ${https ? 'Secure; ' : ''}SameSite=Strict`;
    const token = new RegExp(`(?:^|; )${jar}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
    const session = local ? null : access.session(token);
    const role = local ? 'owner' : session ? session.role || (session.user_id ? 'viewer' : 'owner') : null, admin = role === 'owner' && (local || web);
    if (method === 'GET' && pathname === '/api/me') return json(res, 200, { local, web, admin, signedIn: !!role, setup: web && !!access.setupCode(), ...(role && { version: VERSION, role, person: session?.person || null, id: session?.user_id ?? null }) });
    if (!local && method === 'POST' && (pathname === '/api/signin' || (web && pathname === '/api/first'))) {
      const b = await readJson(req);
      if (pathname === '/api/first') await access.firstPassword(b.code, b.password);
      const fresh = await access.signIn(b.password, deviceName(req.headers['user-agent']), pathname === '/api/first' ? '' : b.person, b.code2);
      manager.note(String(b.person || '').trim() || 'Owner', `Signed in on ${deviceName(req.headers['user-agent'])}`);
      return json(res, 200, { ok: true }, { 'Set-Cookie': `${jar}=${fresh}; Path=/; Max-Age=${90 * 86400}; ${flags}` });
    }
    if (method === 'GET' && pathname === '/metrics') {
      if (!local && !session && !metricsAllowed(req.headers.authorization)) { res.writeHead(401, { 'Content-Type': 'text/plain', 'WWW-Authenticate': 'Bearer' }); return res.end('Set PRINT_BENCH_METRICS_TOKEN on the server and send it as a Bearer token.\n'); }
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(metricsText(manager));
    }
    if (!local && !session) return json(res, 401, { error: 'Sign in first.', signIn: true });

    const [, , kind, idText, action] = pathname.split('/');
    const id = /^\d+$/.test(idText || '') ? Number(idText) : null;
    const is = (m, k, a) => method === m && kind === k && id !== null && action === a;
    const at = (m, p) => method === m && pathname === p;
    const ok = () => json(res, 200, { ok: true });
    const onlyHere = () => { if (!admin) throw new UserError(role === 'owner' ? 'You can only change this in Print Bench on your PC.' : 'Only the owner can change this.', { status: 403 }); };
    const asks = role === 'member';
    const giveKit = async link => {
      onlyHere();
      const zip = await kit(link);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="Print Bench Desktop.zip"' });
      return res.end(zip);
    };
    if ((role === 'viewer' || (asks && !asking(method, pathname))) && method !== 'GET' && !/^\/api\/(signout|password|two-step\/\w+|alerts(\/(off|test))?)$/.test(pathname)) throw new UserError(asks ? 'Ask someone who runs the printers to do this.' : 'You can look at everything, but not change it.', { status: 403 });

    const done = method !== 'GET' && manager.watch(method, pathname);
    if (done) { const end = res.end; res.end = (...a) => { if (res.statusCode < 300) try { done(session?.person || (local ? 'This computer' : 'Owner'), req.said); } catch { /* closing */ } return end.apply(res, a); }; }
    if (at('GET', '/api/log')) { onlyHere(); return json(res, 200, { rows: manager.logList() }); }
    if (at('GET', '/api/buttons')) { onlyHere(); return json(res, 200, { buttons: manager.buttonList() }); }
    if (is('GET', 'printers', 'photo')) {
      const p = manager.readPhoto(id);
      res.writeHead(200, { 'Content-Type': p.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' });
      return res.end(p.body);
    }
    if (at('GET', '/api/events')) {
      const zip = zips(req) && zlib.createGzip();
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...(zip && { 'Content-Encoding': 'gzip' }) });
      if (zip) zip.pipe(res);
      const write = s => { if (zip) { zip.write(s); zip.flush(zlib.constants.Z_SYNC_FLUSH); } else res.write(s); };
      const say = v => write(`data: ${JSON.stringify(v)}\n\n`);
      say(manager.snapshot());
      clients.set(res, { sid: session?.id ?? null, say, behind: false });
      const beat = setInterval(() => write(':\n\n'), 25000);
      return res.on('close', () => { clearInterval(beat); clients.delete(res); if (zip) zip.destroy(); });
    }
    if (at('GET', '/api/alerts/live')) {
      let want; try { want = JSON.parse(url.searchParams.get('want') || '{}'); } catch { throw new UserError('That request could not be read.'); }
      if (lines.size >= 100) throw new UserError('Too many apps are listening.', { status: 503 });
      const since = Number(url.searchParams.get('since')) || 0, l = { res, sid: session?.id ?? null, kinds: KINDS.filter(k => Array.isArray(want?.kinds) && want.kinds.includes(k)), options: cleanOptions(want?.options) };
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write(`${JSON.stringify({ id: Math.max(lastId, Date.now()) })}\n`); // where to go on from
      if (since) for (const a of lately) if (a.id > since && Date.now() - a.id < 12 * 3600000 && wants(l, a)) tellApp(l, a);
      const say = () => { const t = `${JSON.stringify(nowLine())}\n`, what = t.replace(/^\{"id":\d+/, ''); res.write(what === l.said ? '\n' : t); l.said = what; };
      say(); lines.add(l); const beat = setInterval(() => { if (res.writableLength > 1e5) res.destroy(); else say(); }, 25000);
      return res.on('close', () => { clearInterval(beat); lines.delete(l); });
    }
    if (is('GET', 'printers', 'camera')) {
      let frame;
      const next = manager.driver(id).nextFrame(Number(url.searchParams.get('after')) || 0, url.searchParams.has('small') ? 'small' : 'large');
      // A short answer of "nothing yet" keeps browser connections free for buttons like Stop.
      try { frame = await Promise.race([next, new Promise(r => setTimeout(r, 3000))]); } catch (e) { throw new UserError(e.message, { status: 503 }); }
      if (!frame) { res.writeHead(204); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Frame': String(frame.n) });
      return res.end(frame.buf);
    }
    if (is('GET', 'files', 'thumb')) {
      const file = manager.thumbPath(id, parseInt(url.searchParams.get('plate')) || 1);
      if (!fs.existsSync(file)) return json(res, 404, { error: 'No preview' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' }); // file numbers are never reused
      return res.end(fs.readFileSync(file));
    }
    if (is('GET', 'files', 'pick')) { // the plate from above, for tapping on its objects
      const png = await manager.pickPicture(id, parseInt(url.searchParams.get('plate')) || 1, !!url.searchParams.get('top'));
      if (!png) return json(res, 404, { error: 'This file has no such picture.' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' }); return res.end(png);
    }
    if (is('GET', 'printers', 'pieces')) return json(res, 200, await manager.pieces(id));
    if (is('GET', 'slices', 'guide')) return json(res, 200, await manager.sliceGuideOf(id));
    if (is('GET', 'files', 'layers')) return json(res, 200, await manager.layerIndex(id, Number(url.searchParams.get('plate')) || 1));
    if (is('GET', 'files', 'layer')) {
      const body = await manager.layerBytes(id, Number(url.searchParams.get('plate')) || 1, Number(url.searchParams.get('n')) || 0);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' });
      return res.end(body);
    }
    if (is('GET', 'files', 'solid')) { // every layer at once, for the 3D view
      const body = await manager.layerSolid(id, Number(url.searchParams.get('plate')) || 1, Math.max(20000, Math.min(1500000, Number(url.searchParams.get('most')) || 300000))), zip = zips(req);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=86400', ...(zip && { 'Content-Encoding': 'gzip' }) });
      return res.end(zip ? await promisify(zlib.gzip)(body, { level: 3 }) : body);
    }
    if (is('GET', 'jobs', 'photo') || is('GET', 'jobs', 'film')) {
      const file = manager.filmFile(id, action === 'photo' ? 'photo.jpg' : 'film.mp4');
      if (!file) return json(res, 404, { error: 'There is no picture of this print.' });
      // Phones ask for a video in pieces and refuse to play it otherwise.
      const { size } = fs.statSync(file), r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), head = { 'Content-Type': action === 'photo' ? 'image/jpeg' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
      if (!r || (!r[1] && !r[2])) { res.writeHead(200, { ...head, 'Content-Length': size }); return pipeline(fs.createReadStream(file), res).catch(() => {}); }
      const from = r[1] ? Number(r[1]) : Math.max(0, size - Number(r[2])), to = r[1] && r[2] ? Math.min(size - 1, Number(r[2])) : size - 1;
      if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Length': to - from + 1, 'Content-Range': `bytes ${from}-${to}/${size}` });
      return pipeline(fs.createReadStream(file, { start: from, end: to }), res).catch(() => {});
    }
    // Starting a program is only for the browser on this PC, never for a phone or another computer.
    if (at('GET', '/api/slicers')) return json(res, 200, { slicers: local ? (await launcher.list()).map(({ id: key, name }) => ({ id: key, name })) : [] });
    if (is('GET', 'printers', 'report')) {
      onlyHere();
      const p = manager.printer(id), d = manager.driver(id);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${p.model}-report.json"` });
      return res.end(JSON.stringify(cleanReport({ model: p.model, status: d.status, reported: d.report?.() ?? null }, [p.serial, p.secret, p.host, p.name]), null, 1));
    }
    if (is('GET', 'printers', 'kept')) return json(res, 200, { files: await manager.keptList(id) });
    if (is('GET', 'printers', 'mesh')) return json(res, 200, { mesh: await manager.bedMesh(id) });
    if (is('GET', 'printers', 'facts')) return json(res, 200, await manager.machineFacts(id));
    if (is('GET', 'printers', 'macros')) { onlyHere(); return json(res, 200, { macros: await manager.macroList(id) }); }
    if (is('GET', 'printers', 'console')) { onlyHere(); return json(res, 200, { lines: await manager.consoleLines(id) }); }
    if (is('GET', 'printers', 'tapes')) return json(res, 200, { tapes: await manager.tapeList(id) });
    if (is('GET', 'printers', 'tape')) {
      const name = url.searchParams.get('name') || '';
      return await manager.sendTape(id, name, res, size => res.writeHead(200, { 'Content-Type': /\.mp4$/i.test(name) ? 'video/mp4' : 'video/x-msvideo', 'Content-Length': size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}` }));
    }
    if (at('GET', '/api/goods')) return json(res, 200, manager.catalog.search(Object.fromEntries(url.searchParams)));
    if (is('GET', 'files', 'waste')) return json(res, 200, await manager.wasteFor(id, Number(url.searchParams.get('plate')) || 1));
    if (is('GET', 'files', 'printers')) return json(res, 200, manager.adviceFor(id, Number(url.searchParams.get('plate')) || 1));
    if (is('GET', 'jobs', 'passport')) return json(res, 200, manager.partPassport(id));
    if (at('GET', '/api/day')) return json(res, 200, manager.dayPlan());
    if (is('GET', 'jobs', 'advice')) return json(res, 200, { advice: manager.adviceOf(id) });
    if (at('GET', '/api/deals')) return json(res, 200, manager.dealsView());
    if (at('GET', '/api/goods/twins')) return json(res, 200, { twins: manager.amazonTwins(url.searchParams.get('shop'), url.searchParams.get('sku')) });
    if (at('GET', '/api/goods/item')) return json(res, 200, manager.catalog.item(url.searchParams.get('shop'), url.searchParams.get('handle')));
    if (at('GET', '/api/shop')) return json(res, 200, await stores.search({ ...Object.fromEntries(url.searchParams), region: manager.prefs.region }));
    if (at('GET', '/api/shop/item')) return json(res, 200, await stores.item({ ...Object.fromEntries(url.searchParams), region: manager.prefs.region }));
    const person = session?.person || '';
    if (at('GET', '/api/makerworld')) { const r = await makerworld.search(Object.fromEntries(url.searchParams)); if (!Number(url.searchParams.get('page')) && !url.searchParams.get('quiet')) manager.noteSearch(person, 'search', url.searchParams.get('q')); return json(res, 200, r); }
    if (at('GET', '/api/makerworld/categories')) return json(res, 200, { list: await makerworld.categories() });
    if (at('GET', '/api/makerworld/following')) { const makers = manager.following(person); return json(res, 200, { makers, ...(makers.length ? await makerworld.newest(makers.map(x => x.id), url.searchParams.get('page') || 0) : { models: [], more: false }) }); }
    if (is('GET', 'makerworld', 'reviews')) return json(res, 200, await makerworld.reviews(id, Object.fromEntries(url.searchParams)));
    if (is('GET', 'makerworld', 'replies')) return json(res, 200, { list: await makerworld.replies(id, !!url.searchParams.get('rated')) });
    if (is('GET', 'makerworld', 'maker')) return json(res, 200, { ...await makerworld.maker(id, url.searchParams.get('page') || 0), followed: manager.following(person).some(x => x.id === id) });
    if (is('GET', 'makerworld', 'collection')) return json(res, 200, await makerworld.collection(id, url.searchParams.get('page') || 0));
    if (at('GET', '/api/foryou')) return json(res, 200, await manager.picksFor(person, url.searchParams.get('page') || 0, makerworld));
    // What to print next, from your colors and searches. Only this person's history is used and shown.
    if (at('GET', '/api/ideas')) return json(res, 200, { last: manager.lastIdeas(person), colors: manager.colorsOnHand(), history: manager.searchHistory(person).length });
    // Your Bambu Lab account, only for MakerWorld downloads. Signing in and out is for the owner.
    if (at('GET', '/api/bambu')) return json(res, 200, cloud.view());
    if (at('GET', '/api/homeassistant')) { onlyHere(); return json(res, 200, { mqtt: home.view() }); }
    if (at('GET', '/api/printables')) { const r = await printables.search(Object.fromEntries(url.searchParams)); if (!Number(url.searchParams.get('page'))) manager.noteSearch(person, 'search', url.searchParams.get('q')); return json(res, 200, r); }
    if (is('GET', 'printables')) { const m = await printables.model(id); manager.noteSearch(person, 'model', m.title); return json(res, 200, m); }
    if (at('GET', '/api/system')) { onlyHere(); return json(res, 200, manager.systemInfo()); }
    if (at('GET', '/api/spoolman/spools')) return json(res, 200, { spools: await manager.spoolmanSpools() });
    if (at('GET', '/api/makerworld/recent')) return json(res, 200, { list: manager.mwRecent(url.searchParams.get('n')) });
    if (is('GET', 'makerworld')) {
      const m = await makerworld.model(id); manager.noteSearch(person, 'model', m.title);
      return json(res, 200, { ...m, imported: Object.fromEntries(m.profiles.map(x => [x.id, manager.mwFound(id, x.id)]).filter(([, x]) => x).map(([k, x]) => [k, { id: x.id, shape: x.shape }])), account: { signedIn: cloud.view().signedIn, expired: cloud.view().expired } });
    }
    if (at('GET', '/api/orders')) return json(res, 200, manager.orderView());
    if (at('POST', '/api/orders/import')) return json(res, 200, manager.importOrders((await body(req, 5e6)).toString('utf8')));
    if (is('GET', 'designs')) return json(res, 200, manager.design(id));
    if (at('POST', '/api/designs')) { // the design, and the picture the page drew of it
      let b; try { b = JSON.parse((await body(req, 3e6)).toString('utf8')); if (!b || typeof b !== 'object') throw 0; } catch (e) { if (e instanceof UserError) throw e; throw new UserError('That request could not be read.'); }
      const png = Buffer.from(String(b.picture || ''), 'base64');
      return json(res, 200, await manager.saveDesign(b, png.length > 100 && png.subarray(1, 4).toString() === 'PNG' ? png : null));
    }
    if (at('GET', '/api/boxes')) return json(res, 200, await manager.findBox(url.searchParams.get('code')));
    if (at('GET', '/api/boxes/articles')) return json(res, 200, manager.articles());
    if (at('POST', '/api/boxes/read')) return json(res, 200, await manager.readBox(await body(req, 5e6)));
    if (is('POST', 'tests', 'photo')) return json(res, 200, await manager.readTest(id, await body(req, 5e6)));
    if (is('DELETE', 'tests')) { manager.dropTest(id); return ok(); }
    if (is('DELETE', 'orders')) { manager.deleteOrder(id); return ok(); }
    if (is('GET', 'printers', 'clearbed')) { onlyHere(); return json(res, 200, { ...manager.clearConf(id), photo: manager.clearOf(id)?.photo || false }); }
    if (is('GET', 'printers', 'activity')) return json(res, 200, { rows: manager.recentActivity(id) });
    if (is('GET', 'printers', 'temps')) return json(res, 200, { rows: manager.recentTemps(id) });
    if (at('GET', '/api/people')) { onlyHere(); return json(res, 200, { people: access.people() }); }
    if (at('GET', '/api/slice')) return json(res, 200, await manager.sliceOffer(url.searchParams.get('model'), url.searchParams.get('nozzle') || '0.4'));
    if (is('GET', 'shapes', 'slice')) return json(res, 200, await manager.sliceLook(id));
    if (is('GET', 'shapes', 'plate')) { // the slicer's picture of one plate
      const png = await manager.platePicture(id, Math.max(1, Math.min(60, parseInt(url.searchParams.get('n')) || 1)));
      if (!png) return json(res, 404, { error: 'There is no picture of that plate.' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' }); return res.end(png);
    }
    if (at('GET', '/api/brief')) return json(res, 200, { now: manager.briefly() });
    if (at('GET', '/api/cleanup')) return json(res, 200, manager.cleanupList());
    if (at('GET', '/api/business')) return json(res, 200, manager.business());
    if (at('GET', '/api/queue/next')) return json(res, 200, { printers: manager.queuePlan() });
    if (is('GET', 'shapes', 'parts')) { // for the plate editor
      const body = await manager.shapeParts(id, Math.max(1, Math.min(60, Number(url.searchParams.get('plate')) || 1))), zip = zips(req) && body.length > 1000;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=300', ...(zip && { 'Content-Encoding': 'gzip' }) });
      return res.end(zip ? await promisify(zlib.gzip)(body, { level: 4 }) : body);
    }
    if (at('GET', '/api/desktops')) { onlyHere(); return json(res, 200, { desktops: manager.desktopList(), version: kitVersion() }); }
    if (at('GET', '/api/desktops/kit')) return giveKit(null);
    if (at('GET', '/api/apps')) return json(res, 200, appsHere());
    if (at('GET', '/api/two-step')) { const t = access.twoStep(session?.user_id); return json(res, 200, { on: !!t, left: t?.codes.length || 0 }); }
    if (at('GET', '/api/backups')) { onlyHere(); return json(res, 200, { days: daysKept(manager.dir) }); }
    if (at('GET', '/api/move')) {
      onlyHere();
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="print-bench-${new Date().toISOString().slice(0, 10)}.zip"` });
      return pipeline(packUp(manager.db, manager.dir), res).catch(e => { console.error(e.message); res.destroy(); });
    }
    if (at('POST', '/api/move')) {
      onlyHere();
      if (!web) throw new UserError('This only works on a server.');
      if (manager.busy.size) throw new UserError('Wait until the file has finished sending to the printer.', { status: 409 });
      const tmp = path.join(manager.dir, 'files', `upload-${randomUUID()}`);
      try {
        await pipeline(req, fs.createWriteStream(tmp));
        const found = await unpackHere(tmp, manager.dir, manager.db);
        approve(manager.dir); json(res, 200, found);
      } finally { fs.rmSync(tmp, { force: true }); }
      setTimeout(restart, 500); // it starts again with the new data
      return;
    }
    if (at('GET', '/api/keys')) { onlyHere(); return json(res, 200, { keys: manager.keyList().filter(k => k.kind !== 'desktop'), folder: manager.inboxDir }); }
    if (is('GET', 'shapes', 'thumb') || is('GET', 'shapes', 'get')) {
      const s = manager.shape(id), file = manager.shapePath(id) + (action === 'thumb' ? '.png' : '');
      if (!fs.existsSync(file)) return json(res, 404, { error: 'That file is gone.' });
      res.writeHead(200, { 'Content-Type': action === 'thumb' ? 'image/png' : 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', ...(action === 'get' && { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(s.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}` }) });
      return pipeline(fs.createReadStream(file), res).catch(() => {});
    }
    if (at('GET', '/api/hooks')) { onlyHere(); return json(res, 200, { hooks: hooks.list() }); }
    if (at('GET', '/api/qr')) {
      const text = url.searchParams.get('text') || '';
      if (!text || text.length > 300) throw new UserError('That is too long for a label.');
      return json(res, 200, { qr: await qr(text) });
    }
    if (at('GET', '/api/stats')) return json(res, 200, { rows: manager.stats() });
    if (at('GET', '/api/setup')) {
      const sub = url.searchParams.get('endpoint') || '', alerts = { key: push.keys.publicKey, kinds: push.kinds(sub), options: push.options(sub) };
      if (web) {
        const host = /^[a-z0-9.-]+(:\d+)?$/i.test(req.headers.host || '') ? req.headers.host : '', url = host && `${https ? 'https' : 'http'}://${host}`;
        if (web && https && admin && url && access.get('phone_url') !== url) access.set('phone_url', url); // the encrypted address, to show on the others
        const phoneUrl = access.get('phone_url') || '';
        return json(res, 200, { web, alerts, https, phoneUrl, phoneQr: phoneUrl && await qr(phoneUrl), url, port: Number(host.split(':')[1]) || req.socket.localPort, sessions: access.sessions().filter(s => admin || s.id === session.id).map(s => ({ ...s, me: s.id === session.id })), qr: url && await qr(url) });
      }
      if (!local) return json(res, 200, { local, alerts });
      const phone = await tailscale.status();
      return json(res, 200, {
        local, alerts, phone, hasPassword: access.hasPassword, sessions: access.sessions(), autostart: autostart.file ? autostart.on : null,
        qr: phone.on ? await qr(phone.url) : null,
      });
    }
    if (is('GET', 'printers', 'calibrations')) return json(res, 200, await manager.calibrationsOf(id));
    if (at('GET', '/api/profiles')) return json(res, 200, { profiles: manager.ownView() });
    if (at('POST', '/api/profiles')) { // a profile or bundle exported from a slicer
      const tmp = path.join(manager.dir, 'files', `upload-${randomUUID()}`);
      try { await pipeline(req, upTo(64e6), fs.createWriteStream(tmp)); return json(res, 200, await manager.importOwn(tmp, url.searchParams.get('name') || '')); } finally { fs.rmSync(tmp, { force: true }); }
    }
    if (at('POST', '/api/files')) {
      const tmp = path.join(manager.dir, 'files', `upload-${randomUUID()}`);
      try { await pipeline(req, upTo(MAX_UPLOAD), fs.createWriteStream(tmp)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      return json(res, 200, await manager[url.searchParams.get('import') ? 'takeFile' : 'addAny'](tmp, url.searchParams.get('name'), url.searchParams.get('folder')));
    }
    if (is('POST', 'printers', 'update-file')) {
      onlyHere();
      manager.readyToUpdate(id);
      const tmp = path.join(manager.dir, 'files', `upload-${randomUUID()}`);
      try { await pipeline(req, upTo(MAX_UPLOAD), fs.createWriteStream(tmp)); await manager.sendUpdate(id, tmp, url.searchParams.get('name')); } finally { fs.rmSync(tmp, { force: true }); }
      return ok();
    }
    if (is('POST', 'printers', 'photo')) {
      const parts = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 6e6) throw new UserError('Choose a JPEG or PNG picture of at most 5 MB.', { status: 413 }); parts.push(c); }
      manager.savePhoto(id, Buffer.concat(parts)); return ok();
    }
    if (is('POST', 'shapes', 'thumb')) { // drawn by the page
      const parts = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 1e6) throw new UserError('That picture is too large.', { status: 413 }); parts.push(c); }
      manager.pictureShape(id, Buffer.concat(parts)); return ok();
    }
    if (is('DELETE', 'printers', 'checks')) { onlyHere(); manager.forgetChecks(id); return ok(); }
    if (is('DELETE', 'printers', 'photo')) { manager.dropPhoto(id); return ok(); }
    if (is('DELETE', 'stock')) { manager.deleteStock(id); return ok(); }
    if (is('DELETE', 'wants')) { manager.dropWant(id); return ok(); }
    if (is('DELETE', 'hunts')) { manager.dropHunt(id); return ok(); }
    if (is('DELETE', 'buttons')) { onlyHere(); manager.deleteButton(id); return ok(); }
    if (is('DELETE', 'files')) { manager.deleteFile(id); return ok(); }
    if (is('DELETE', 'slices')) { manager.forgetSlice(id); return ok(); }
    if (is('DELETE', 'recipes')) { manager.deleteRecipe(id); return ok(); }
    if (is('DELETE', 'profiles')) { manager.deleteOwn(id); return ok(); }
    if (is('DELETE', 'shapes')) { manager.deleteShape(id); return ok(); }
    if (is('DELETE', 'keys')) { onlyHere(); manager.removeKey(id); return ok(); }
    if (is('DELETE', 'people')) { onlyHere(); const gone = new Set(manager.db.all('SELECT id FROM sessions WHERE user_id = ?', id).map(s => s.id)); access.removePerson(id); dropClients(s => gone.has(s)); return ok(); }
    if (is('DELETE', 'printers')) { onlyHere(); manager.deletePrinter(id); return ok(); }
    if (is('DELETE', 'jobs')) { manager.removeJob(id); return ok(); }
    if (is('DELETE', 'jobs', 'film')) { manager.job(id); manager.forgetFilm(id); manager.changed(); return ok(); }
    if (is('DELETE', 'projects', 'quote')) { manager.dropQuote(id); return ok(); }
    if (is('DELETE', 'projects')) { manager.deleteProject(id); return ok(); }
    if (is('DELETE', 'parts')) { manager.deletePart(id); return ok(); }
    if (is('DELETE', 'friends')) { onlyHere(); manager.removeFriend(id); return ok(); }
    if (is('DELETE', 'wishes')) { manager.removeWish(id); return ok(); }
    if (is('DELETE', 'asks')) { manager.removeAsk(id, asks ? session.user_id : null); return ok(); }
    if (is('DELETE', 'queue')) { manager.removeWaiting(id); return ok(); }
    if (is('DELETE', 'care')) { manager.deleteCare(id); return ok(); }
    if (is('DELETE', 'hooks')) { onlyHere(); hooks.remove(id); return ok(); }
    if (is('DELETE', 'spools')) { manager.deleteSpool(id); return ok(); }
    if (at('DELETE', '/api/bambu')) { onlyHere(); cloud.signOut(); return ok(); }
    if (at('DELETE', '/api/homeassistant')) { onlyHere(); home.save(null); return ok(); }
    if (is('DELETE', 'sessions')) { onlyHere(); access.signOut(id); dropClients(s => s === id); return ok(); }
    if (method === 'POST') {
      const b = await readJson(req);
      // Printer addresses and access codes can't be changed remotely: a new address would be sent the saved code.
      if (at('POST', '/api/printers')) { onlyHere(); return json(res, 200, { id: manager.savePrinter(b) }); }
      if (at('POST', '/api/printers/find')) { onlyHere(); return json(res, 200, { found: await manager.find() }); }
      if (is('POST', 'printers', 'check')) { onlyHere(); return json(res, 200, { steps: await manager.check(id) }); }
      if (is('POST', 'printers')) { onlyHere(); manager.savePrinter(b, id, web); return ok(); }
      if (at('POST', '/api/printers/all')) return json(res, 200, await manager.controlAll(b.action, b.value, b.ids));
      if (is('POST', 'printers', 'update')) { onlyHere(); await manager.installUpdate(id, b.confirm); return ok(); }
      if (at('POST', '/api/prefs')) { onlyHere(); manager.savePrefs(b); return ok(); }
      if (is('POST', 'printers', 'macro')) { onlyHere(); await manager.runMacro(id, b); return ok(); }
      if (is('POST', 'printers', 'console')) { onlyHere(); await manager.runLine(id, b); return ok(); }
      if (is('POST', 'printers', 'fetch')) return json(res, 200, { id: await manager.fetchKept(id, b.name) });
      if (is('POST', 'printers', 'drop')) { await manager.dropKept(id, b.name); return ok(); }
      if (is('POST', 'printers', 'control')) { await manager.control(id, b.action, b.value); return ok(); }
      if (at('POST', '/api/homeassistant')) { onlyHere(); home.save(b); return ok(); }
      if (is('POST', 'printers', 'wled')) { onlyHere(); await manager.saveWled(id, b); return ok(); }
      if (is('POST', 'printers', 'plug')) { onlyHere(); await manager.savePlug(id, b); return ok(); }
      if (is('POST', 'printers', 'power')) { await manager.switchPlug(id, !!b.on); return ok(); }
      if (at('POST', '/api/jobs/many')) return json(res, 200, manager.startMany(b, session?.person || ''));
      if (is('POST', 'asks')) { manager.answerAsk(id, b); return ok(); }
      if (is('POST', 'wishes')) { manager.answerWish(id, b); return ok(); }
      if (at('POST', '/api/friends')) { onlyHere(); return json(res, 200, { ...manager.addFriend(b), base: access.get('phone_url') || '' }); }
      if (is('POST', 'friends', 'link')) { onlyHere(); return json(res, 200, { ...manager.newFriendLink(id), base: access.get('phone_url') || '' }); }
      if (is('POST', 'friends', 'pause')) { onlyHere(); manager.pauseFriend(id, b.on); return ok(); }
      if (is('POST', 'files', 'merge')) { manager.mergeFile(id, b.into); return ok(); }
      if (is('POST', 'files', 'offer')) { manager.offerFile(id, b.on); return ok(); }
      if (is('POST', 'printers', 'tags')) { manager.setTags(id, b.tags); return ok(); }
      if (at('POST', '/api/jobs')) { if (asks) manager.ask(b, { id: session.user_id, name: session.person }); else if (b.printerId) manager.enqueue({ fileId: b.fileId, printerId: b.printerId, plate: b.plate, copies: b.copies, due: b.due }); else manager.addWaiting(b); return ok(); }
      const who = () => manager.db.run('UPDATE jobs SET who = ? WHERE id = ?', session?.person || '', id);
      if (is('POST', 'jobs', 'plan')) { await manager.checkNozzles(id, b); manager.planJob(id, b); who(); return ok(); }
      if (is('POST', 'jobs', 'unplan')) { manager.unplanJob(id); return ok(); }
      if (is('POST', 'shapes')) { manager.editShape(id, b); return ok(); }
      if (is('POST', 'shapes', 'slice')) { if (Array.isArray(b.plates)) return json(res, 200, { ids: await manager.startSlices(id, b) }); return json(res, 200, { id: await manager.startSlice(id, b) }); }
      if (is('POST', 'shapes', 'recipe')) return json(res, 200, { id: await manager.runRecipe(Number(b.recipe), id, Number.isInteger(b.plate) ? b.plate : 1) });
      if (at('POST', '/api/recipes')) { manager.saveRecipe(b); return ok(); }
      if (is('POST', 'shapes', 'open') && b.desktop) return json(res, 200, { name: await manager.openOnDesktop(Number(b.desktop), id, b.with) });
      if (is('POST', 'shapes', 'open')) { if (!local) throw new UserError('This only works in Print Bench on the PC it runs on.', { status: 403 }); const s = manager.shape(id); return json(res, 200, { name: await launcher.open(b.with, manager.shapePath(id), s.name) }); }
      if (at('POST', '/api/downloads')) { if (!local) throw new UserError('You can only change this in Print Bench on the PC it runs on.', { status: 403 }); manager.watchDownloads(!!b.on, Date.now(), { move: typeof b.move === 'boolean' ? b.move : undefined, all: b.all === true }); return ok(); }
      if (is('POST', 'shapes', 'link')) return json(res, 200, { path: manager.shapeLink(id) });
      if (at('POST', '/api/desktops')) { // a key made for one desktop, inside the program it is for
        onlyHere();
        let home; try { home = new URL(b.url); } catch { /* below */ }
        if (!home || !/^https?:$/.test(home.protocol)) throw new UserError('That address could not be read.');
        return await giveKit({ url: home.origin, key: manager.addKey({ name: b.name, kind: 'desktop' }) });
      }
      if (is('POST', 'desktops')) {
        onlyHere();
        if (b.do === 'folders') { // choosing happens in a window on that PC, so this can take a while
          if (!['desktop', 'pick', 'remove', 'all'].includes(b.op)) throw new UserError('Choose what to change.');
          await manager.tellDesktop(id, { do: 'folders', op: b.op, on: !!b.on, path: String(b.path || '').slice(0, 400) }, b.op === 'pick' ? 180000 : 15000); return ok();
        }
        if (!['downloads', 'autostart', 'alerts', 'backups'].includes(b.do)) throw new UserError('Choose what to change.');
        await manager.tellDesktop(id, { do: b.do, on: !!b.on, ...(b.do === 'downloads' && { move: typeof b.move === 'boolean' ? b.move : undefined, all: b.all === true }) }); return ok();
      }
      if (at('POST', '/api/keys')) { onlyHere(); if (b.kind === 'desktop') throw new UserError('Choose what it is for.'); return json(res, 200, { key: manager.addKey(b) }); }
      if (at('POST', '/api/people') || is('POST', 'people')) {
        onlyHere();
        const gone = id ? new Set(manager.db.all('SELECT id FROM sessions WHERE user_id = ?', id).map(s => s.id)) : new Set();
        await access.savePerson(b, id ?? undefined); dropClients(s => gone.has(s)); return ok();
      }
      if (/^\/api\/two-step\/(start|on|off)$/.test(pathname) && method === 'POST') { // each person sets up their own
        const who = session?.user_id ?? null; if (!who) onlyHere();
        if (!access.hasPassword) throw new UserError('Set a password first.');
        if (pathname.endsWith('/on')) return json(res, 200, { codes: access.finishTwoStep(who, b.code) });
        if (!local) await access.ownCheck(who, b.password);
        if (pathname.endsWith('/off')) { access.keepTwoStep(who, null); return ok(); }
        const { secret, link } = access.startTwoStep(who, session?.person || 'Owner'); return json(res, 200, { secret, qr: await qr(link) });
      }
      if (at('POST', '/api/backups/back')) {
        onlyHere(); if (web) await access.check(b.password);
        if (manager.busy.size) throw new UserError('Wait until the file has finished sending to the printer.', { status: 409 });
        backToDay(String(b.day), manager.dir, manager.db); ok(); setTimeout(restart, 500); return;
      }
      if (at('POST', '/api/password') && session?.user_id) { await access.ownPassword(session, b.current, b.password); const left = new Set(access.sessions().map(s => s.id)); dropClients(s => !left.has(s)); return ok(); }
      if (is('POST', 'projects', 'quote')) return json(res, 200, b.mark ? (manager.markQuote(id, b.mark), { ok: true }) : manager.saveQuote(id, b));
      if (at('POST', '/api/projects')) return json(res, 200, { id: manager.saveProject(b) });
      if (is('POST', 'projects')) { manager.saveProject(b, id); return ok(); }
      if (is('POST', 'projects', 'close')) { manager.closeProject(id, b.closed); return ok(); }
      if (is('POST', 'projects', 'queue')) return json(res, 200, { added: manager.queueProject(id) });
      if (is('POST', 'projects', 'part')) { manager.savePart(id, b); return ok(); }
      if (is('POST', 'parts')) { manager.savePart(null, b, id); return ok(); }
      if (at('POST', '/api/queue/sort')) { manager.sortWaiting(); return ok(); }
      if (is('POST', 'jobs', 'hand')) return json(res, 200, { job: manager.handJob(id, b.printerId) });
      if (is('POST', 'jobs', 'release')) { manager.releaseJob(id); return ok(); }
      if (is('POST', 'jobs', 'judge')) { manager.judgeJob(id, b); return ok(); }
      if (is('POST', 'queue')) { manager.editWaiting(id, b); return ok(); }
      if (is('POST', 'queue', 'move')) { manager.moveWaiting(id, b.dir); return ok(); }
      if (is('POST', 'queue', 'assign')) return json(res, 200, { job: manager.assignWaiting(id, b.printerId) });
      if (is('POST', 'files')) { manager.fileInto(id, b.folder); return ok(); }
      if (is('POST', 'printers', 'out')) { manager.setOut(id, !!b.out, b.note); return ok(); }
      if (at('POST', '/api/detect')) { onlyHere(); manager.setDetect(b); return ok(); }
      if (at('POST', '/api/follow')) { onlyHere(); manager.setFollow(b.on); return ok(); }
      if (at('POST', '/api/everywhere')) { onlyHere(); manager.setEvery(b); return ok(); }
      if (is('POST', 'shapes', 'everywhere')) return json(res, 200, manager.sliceEvery(id, { again: b.again === true, support: b.support }));
      if (at('POST', '/api/eyes')) { onlyHere(); manager.setEyes(b); return ok(); }
      if (at('POST', '/api/tests')) return json(res, 200, await manager.startTest(b));
      if (is('POST', 'tests')) return json(res, 200, manager.endTest(id, b));
      if (at('POST', '/api/tunes/forget')) { manager.dropTune(b.printerId, b.key); return ok(); }
      if (at('POST', '/api/designs/describe')) return json(res, 200, await manager.describePart(b.text, b.design));
      if (at('POST', '/api/orders')) { onlyHere(); await manager.setOrders(b); return ok(); }
      if (at('POST', '/api/orders/fetch')) return json(res, 200, { added: await manager.fetchOrders() });
      if (at('POST', '/api/orders/queue')) return json(res, 200, { added: manager.queueOrders((Array.isArray(b.ids) ? b.ids : []).map(Number)) });
      if (is('POST', 'orders')) { manager.moveOrder(id, b.state); return ok(); }
      if (is('POST', 'lines')) { manager.linkWare(id, b); return ok(); }
      if (at('POST', '/api/queue/order')) { manager.orderQueue(Number(b.printerId) || 0, b.ids); return ok(); }
      if (at('POST', '/api/drying')) { onlyHere(); manager.setDrying(b); return ok(); }
      if (at('POST', '/api/trials')) return json(res, 200, await manager.startTrial(String(b.key || '')));
      if (at('POST', '/api/trials/skip')) { manager.skipIdea(String(b.key || '')); return ok(); }
      if (is('POST', 'trials', 'drop')) { manager.dropTrial(id); return ok(); }
      if (at('POST', '/api/update')) { onlyHere(); manager.askUpdate(b.what); return ok(); }
      if (is('POST', 'printers', 'checks')) { onlyHere(); manager.answerCheck(id, b); return ok(); }
      if (is('POST', 'printers', 'checks-run')) { onlyHere(); manager.startCheck(id, b.step, b); return ok(); }
      if (is('POST', 'printers', 'clearbed')) { onlyHere(); manager.setClear(id, b); return ok(); }
      if (is('POST', 'printers', 'clearbed-run')) { onlyHere(); if (b.sure !== true) throw new UserError('Check the bed first.'); await manager.runClear(id); return ok(); }
      if (is('POST', 'printers', 'clearbed-photo')) { onlyHere(); await manager.keepEmpty(id); return ok(); }
      if (at('POST', '/api/day')) { manager.setDay(b); return ok(); }
      if (at('POST', '/api/ask')) return json(res, 200, await manager.askWorkshop(b.text, { tz: String(b.tz || 'UTC') }));
      if (is('POST', 'jobs', 'passport')) { manager.stampPart(id); return ok(); }
      if (at('POST', '/api/cheap')) { onlyHere(); manager.setCheap(b); return ok(); }
      if (at('POST', '/api/codes')) return json(res, 200, b.forget ? (manager.dropCode(b.code), { ok: true }) : { code: manager.saveCode(b) });
      if (is('POST', 'printers', 'nozzle')) { manager.saveNozzle(id, b.tool, b); return ok(); }
      if (at('POST', '/api/stagger')) { onlyHere(); manager.setStagger(b); return ok(); }
      if (at('POST', '/api/queue/start')) return json(res, 200, b.cheap ? manager.planNext(b.printers, session?.person || '') : manager.startNext(b.printers, session?.person || ''));
      if (at('POST', '/api/detect/test')) { onlyHere(); return json(res, 200, await manager.testDetect(b)); }
      if (at('POST', '/api/spoolman')) { onlyHere(); await manager.setSpoolman(b); return ok(); }
      if (at('POST', '/api/spoolman/test')) { onlyHere(); const c = { ...manager.smConf(), ...(typeof b.url === 'string' && { url: b.url }), ...(typeof b.key === 'string' && b.key && { key: b.key }) }; return json(res, 200, await manager.testSpoolman(c)); }
      if (at('POST', '/api/spoolman/sync')) return json(res, 200, await manager.syncSpoolman());
      if (at('POST', '/api/spoolman/assign')) { await manager.assignSpoolman(b.printerId, b.slot, b.spoolId ? Number(b.spoolId) : null); return ok(); }
      if (at('POST', '/api/spoolman/add')) return json(res, 200, await manager.addToSpoolman(b.printerId, b.slot));
      if (is('POST', 'printers', 'hold')) { manager.holdPrinter(id, { who: b.who, until: b.until, note: b.note }); return ok(); }
      if (at('POST', '/api/care')) { manager.saveCare(b); return ok(); }
      if (is('POST', 'care')) { manager.saveCare(b, id); return ok(); }
      if (is('POST', 'care', 'done')) { manager.careDone(id, b.note, b.part); return ok(); }
      if (is('POST', 'hooks', 'when')) { onlyHere(); hooks.change(id, b); return ok(); }
      if (at('POST', '/api/hooks')) { onlyHere(); await hooks.add(b); return ok(); }
      if (is('POST', 'hooks', 'test')) { onlyHere(); await hooks.test(id); return ok(); }
      if (is('POST', 'jobs', 'move')) { manager.moveJob(id, b.dir); return ok(); }
      if (is('POST', 'jobs', 'start')) { await manager.checkNozzles(id, b); manager.startJob(id, b).catch(e => console.error(e)); who(); return ok(); }
      if (at('POST', '/api/stock')) { manager.saveStock(b); return ok(); }
      if (is('POST', 'stock')) { manager.saveStock(b, id); return ok(); }
      if (is('POST', 'stock', 'move')) { manager.moveStock(id, b.by); return ok(); }
      if (at('POST', '/api/hunts')) { manager.addHunt(b); return ok(); }
      if (is('POST', 'hunts')) { manager.editHunt(id, b); return ok(); }
      if (at('POST', '/api/ai/key')) { onlyHere(); manager.scout.setKey(b.key); if (b.key) setTimeout(() => manager.scout.lookIfDue(() => manager.scoutTargets()), 6000).unref(); return ok(); } // the first look starts right away
      if (at('POST', '/api/ai/tips')) { onlyHere(); manager.scout.setTips(b.on); return ok(); }
      if (at('POST', '/api/ideas')) return json(res, 200, await manager.suggestPrints(session?.person || '', { wish: b.wish, colors: Array.isArray(b.colors) ? b.colors.slice(0, 40).map(String) : [] }, makerworld));
      if (at('POST', '/api/foryou/model')) { manager.pickModel(session?.person || '', b); return ok(); }
      if (at('POST', '/api/foryou/maker')) { manager.followMaker(session?.person || '', b); return ok(); }
      if (at('POST', '/api/foryou/topic')) { manager.pickTopic(session?.person || '', b); return ok(); }
      if (at('POST', '/api/ideas/forget')) { manager.forgetSearches(session?.person || ''); return ok(); }
      if (is('POST', 'printers', 'plate')) { onlyHere(); await manager.savePlate(id, !!b.other); return ok(); }
      if (is('POST', 'printers', 'rename')) { onlyHere(); manager.renamePrinter(id, b.name); return ok(); }
      if (is('POST', 'printers', 'dismiss')) return json(res, 200, await manager.dismissErrors(id, { error: b.error === undefined ? undefined : String(b.error), on: b.on !== false }));
      if (is('POST', 'slices', 'guide')) return json(res, 200, await manager.writeGuide(id, b.question));
      if (is('POST', 'slices', 'again')) return json(res, 200, { id: await manager.againSlice(id, b.what) });
      if (at('POST', '/api/ai/slicefix')) { onlyHere(); manager.scout.keep({ slicefix: !!b.on }); return ok(); }
      if (is('POST', 'printers', 'errorhelp')) return json(res, 200, await manager.helpWithError(id, b.error, { again: !!b.again, question: b.question }));
      if (is('POST', 'jobs', 'advice')) return json(res, 200, await manager.advise(id, { question: b.question }));
      if (at('POST', '/api/ai/daily')) { onlyHere(); manager.scout.setDaily(b.on, b.every, b.cap); return ok(); }
      if (at('POST', '/api/ai/brands')) { onlyHere(); manager.scout.setBrands(b.brands); return ok(); }
      if (at('POST', '/api/ai/look')) { manager.scout.look(manager.scoutTargets()).catch(e => console.error(`Filament deals: ${e.message}`)); return ok(); }
      if (at('POST', '/api/goods/refresh')) { manager.catalog.again(); return ok(); }
      if (at('POST', '/api/goods/watch')) { manager.catalog.watch(b.shop, b.sku, b.on !== false); return ok(); }
      if (at('POST', '/api/bambu/signin')) { onlyHere(); return json(res, 200, await cloud.signIn(b)); }
      if (at('POST', '/api/bambu/code')) { onlyHere(); return json(res, 200, await cloud.sendCode(b.account)); }
      // A pasted or shared link: a file is fetched and added, a model page is said what it is, so the page can open it.
      if (at('POST', '/api/models/link')) {
        const what = readModelLink(b.link);
        if (what.kind !== 'file') return json(res, 200, what);
        if (asks) throw new UserError('Ask someone who runs the printers to print it.', { status: 403 });
        fs.mkdirSync(path.join(manager.dir, 'files'), { recursive: true });
        const tmp = path.join(manager.dir, 'files', `upload-link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        try { const name = await fetchFile(what.url, tmp); return json(res, 200, { kind: 'file', added: await manager.addAny(tmp, name, 'Downloads') }); } finally { fs.rmSync(tmp, { force: true }); }
      }
      if (at('POST', '/api/makerworld/get')) {
        if (asks) throw new UserError('Ask someone who runs the printers to print it.', { status: 403 });
        fs.mkdirSync(path.join(manager.dir, 'files'), { recursive: true });
        const tmp = path.join(manager.dir, 'files', `upload-makerworld-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        const design = Number.isInteger(b.design) && b.design > 0 ? b.design : 0, instance = Number(b.instance), profile = Number.isInteger(b.profile) && b.profile > 0 ? b.profile : 0;
        const had = design && manager.mwFound(design, instance);
        if (had && b.again !== true) return json(res, 200, { id: had.id, shape: had.shape, already: true }); // already in Files
        const folder = String(b.folder ?? 'MakerWorld').replace(/[\\/]+/g, ' ').trim().slice(0, 40);
        try {
          const name = await cloud.download(instance, tmp, { profileId: profile, modelId: typeof b.model === 'string' ? b.model : '' }), added = await manager.addAny(tmp, name, folder);
          if (design) manager.mwNote({ design, instance, profile, title: String(b.title || '').slice(0, 120), profileTitle: String(b.profileTitle || '').slice(0, 80), name, id: added.id, shape: !!added.shape, at: Date.now(), source: `https://makerworld.com/en/models/${design}${profile ? `#profileId-${profile}` : ''}` });
          return json(res, 200, added);
        } finally { fs.rmSync(tmp, { force: true }); }
      }
      if (at('POST', '/api/goods/best')) return json(res, 200, manager.wantBest(b.text, b.count));
      if (at('POST', '/api/goods/want')) { manager.wantGoods(b.shop, b.sku, b.count); return ok(); }
      if (at('POST', '/api/goods/amazon')) {
        // A share link from the Amazon app (a.co, amzn.to) is followed to the product, so its number is known and it fills the Amazon cart.
        if (typeof b.link === 'string') { const m = /https?:\/\/\S+/i.exec(b.link); if (m) b.link = await openShortLink(m[0]); }
        const sku = manager.catalog.keepAmazon(b), want = Math.round(Number(b.want)) || 0;
        if (want > 0) manager.wantGoods('amazon', sku, Math.min(99, want));
        return json(res, 200, { sku });
      }
      if (at('POST', '/api/goods/amazon/drop')) { manager.catalog.dropAmazon(b.sku); return ok(); }
      if (is('POST', 'spools', 'again')) return json(res, 200, manager.wantSpool(id));
      if (is('POST', 'spools', 'amazon')) return json(res, 200, manager.amazonFor(id));
      if (is('POST', 'spools', 'opened')) { manager.openSpool(id); return ok(); }
      if (is('POST', 'spools', 'place')) { manager.placeSpool(id, b); return ok(); }
      if (at('POST', '/api/wants')) { if (typeof b.link === 'string') b.link = await openShortLink(b.link.trim()); manager.addWant(b); return ok(); }
      if (at('POST', '/api/wants/ordered')) { manager.orderWants(b.ids, b.on !== false); return ok(); }
      if (at('POST', '/api/wants/plan')) return json(res, 200, { groups: orderPlan(manager.wantList().filter(w => w.state === 0 && (!Array.isArray(b.ids) || b.ids.includes(w.id)))) });
      if (at('POST', '/api/wants/cart')) {
        return json(res, 200, { url: stores.cart(manager.wantList().filter(w => w.state === 0 && Array.isArray(b.ids) && b.ids.includes(w.id))) });
      }
      if (is('POST', 'wants')) { manager.editWant(id, b); return ok(); }
      if (is('POST', 'wants', 'arrived')) { manager.takeWant(id, b); return ok(); }
      if (at('POST', '/api/buttons')) { onlyHere(); manager.saveButton(b); return ok(); }
      if (is('POST', 'buttons')) { onlyHere(); manager.saveButton(b, id); return ok(); }
      if (is('POST', 'spools', 'weigh')) { manager.weighSpool(id, b.scale, b.empty); return ok(); }
      if (is('POST', 'spools', 'dried')) { manager.driedSpool(id, b.done !== false); return ok(); }
      if (at('POST', '/api/places')) return json(res, 200, { count: manager.renamePlace(b.from, b.to) });
      if (at('POST', '/api/spools/import')) return json(res, 200, { count: manager.importSpools(b.rows) });
      if (at('POST', '/api/spools')) { manager.addSpools(b); return ok(); }
      if (is('POST', 'spools')) { manager.saveSpool(b, id); return ok(); }
      if (at('POST', '/api/alerts')) { push.subscribe(b.sub, b.kinds, session?.id ?? null, b.options); return ok(); }
      if (at('POST', '/api/alerts/off')) { push.unsubscribe(b.endpoint); return ok(); }
      if (at('POST', '/api/alerts/test') && b.app) { alertApps('test', 'Alerts are working', 'You will hear from Print Bench here.', null, { sid: session?.id ?? null }); return ok(); }
      if (at('POST', '/api/alerts/test')) { await push.send('test', 'Alerts are working', 'You will hear from Print Bench here.', null, String(b.endpoint)); return ok(); }
      if (at('POST', '/api/signout') && session) {
        access.signOut(session.id); dropClients(s => s === session.id);
        return json(res, 200, { ok: true }, { 'Set-Cookie': `${jar}=; Path=/; Max-Age=0; ${flags}` });
      }
      if (at('POST', '/api/setup/password')) { onlyHere(); if (web) await access.check(b.current); await access.setPassword(b.password); dropClients(() => true); return ok(); }
      if (at('POST', '/api/setup/phone') && !web) {
        onlyHere();
        if (b.on && !access.hasPassword) throw new UserError('Set a password first.');
        await (b.on ? tailscale.turnOn() : tailscale.turnOff());
        return ok();
      }
      if (at('POST', '/api/setup/autostart') && !web) { onlyHere(); autostart.turn(!!b.on); return ok(); }
    }
    json(res, 404, { error: 'Not found' });
  }

  const serve = door => http.createServer({ requestTimeout: 0 }, (req, res) => route(req, res, door).catch(e => {
    if (res.headersSent) return res.destroy();
    const mine = e instanceof UserError;
    if (!mine) console.error(e.message);
    json(res, mine ? e.status : 502, { error: e.message, confirm: e.confirm, link: e.link, command: e.command, second: e.second });
  }));
  return { local: serve('local'), remote: serve('remote'), web: serve('web'), access, push, home };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = process.env.PRINT_BENCH_SERVER === '1', dataDir = process.env.PRINT_BENCH_DATA || path.join(ROOT, 'data');
  if (process.argv.includes('--reset-password')) {
    const { db } = openWithRescue(dataDir);
    new Access(db).forgetPassword(); db.close();
    console.log('The password was removed and every device was signed out. Open Print Bench to set a new one.');
    process.exit(0);
  }
  const port = Number(process.env.PORT) || 8484, remotePort = Number(process.env.REMOTE_PORT) || 8486;
  const listen = (s, p) => new Promise(ok => {
    s.on('error', e => {
      console.error(e.code === 'EADDRINUSE' ? `Print Bench is already running, or port ${p} is taken.` : e.message);
      process.exit(2); // the launcher does not retry this one
    });
    s.listen(p, server ? process.env.HOST || undefined : '127.0.0.1', ok);
  });
  fs.mkdirSync(dataDir, { recursive: true });
  // Claim the ports before opening printers and data, so a second copy can't disturb the first.
  const ports = server ? [port] : [port, remotePort], claims = ports.map(() => http.createServer());
  for (const [i, c] of claims.entries()) await listen(c, ports[i]);
  if (settleIn(dataDir)) console.log('Print Bench now uses what you brought over. What was here before is in the data folder, in before-move.');
  const work = path.join(dataDir, 'slicing'); fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work); // what a shutdown left behind
  const manager = new Manager({ dataDir, shops: { get: fetch }, slicer: new Slicer({ launcher: new Launcher(), temp: work }), inboxDir: process.env.PRINT_BENCH_INBOX, downloadsDir: server ? null : await downloadsFolder(), meanings: new Meanings(path.join(dataDir, 'alert-codes.json')), firmware: new Firmware(path.join(dataDir, 'firmware.json')) });
  // Docker starts it again. Run any other way, whatever keeps it running has to.
  const app = createApp(manager, { remotePort, restart: () => { console.log('Starting again with the data you brought over.'); manager.close(); process.exit(0); } });
  for (const c of claims) await new Promise(r => { c.close(r); c.closeAllConnections(); }); // a page that asked too early asks again
  for (const [i, s] of (server ? [app.web] : [app.local, app.remote]).entries()) await listen(s, ports[i]);
  if (server) {
    console.log(`Print Bench is running on port ${port}.`);
    app.access.setupCode();
    linkSidecar(manager, process.env.PRINT_BENCH_SLICER_LINK, port);
    for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { app.home.close(); manager.close(); process.exit(0); });
  } else console.log(`Print Bench is running at http://localhost:${port}\nKeep this window open. Closing it stops the app, but prints keep going.`);
}
