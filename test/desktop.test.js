// Print Bench on a server, and the helper on a desktop: two real programs, as they run at home.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { pipeline } from 'node:stream/promises';
import { openDb } from '../lib/db.js';
import { packUp, settleIn } from '../lib/move.js';
import { makeGcode } from './sims.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-desk-'));
let helper;
const running = new Set(), wait = ms => new Promise(r => setTimeout(r, ms));
after(async () => { helper?.close(); for (const p of running) p.kill(); await wait(300); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });
const until = async (fn, what, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(100); } assert.fail(`timed out waiting for ${what}`); };
const start = (file, env) => {
  const p = spawn(process.execPath, [file], { env: { ...process.env, ...env } }); p.log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', c => { p.log += c; });
  running.add(p); p.on('exit', code => { running.delete(p); p.code = code; });
  return p;
};
const unzip = async (buf, to) => {
  const f = path.join(dir, `z${Date.now()}.zip`); fs.writeFileSync(f, buf);
  const zip = await new Promise((ok, no) => yauzl.open(f, { lazyEntries: true }, (e, z) => (e ? no(e) : ok(z))));
  await new Promise((ok, no) => { zip.on('end', ok).on('error', no).on('entry', e => zip.openReadStream(e, async (er, s) => { if (er) return no(er); const at = path.join(to, e.fileName); fs.mkdirSync(path.dirname(at), { recursive: true }); await pipeline(s, fs.createWriteStream(at)); zip.readEntry(); })); zip.readEntry(); });
};
const stl = n => `solid ${n}\nendsolid ${n}\n`;

test('a server and a desktop: connect, open a model there, send files, and stay within what is allowed', async () => {
  const port = await new Promise(r => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const data = path.join(dir, 'data'), env = { PRINT_BENCH_SERVER: '1', PRINT_BENCH_DATA: data, PORT: String(port) }, base = `http://127.0.0.1:${port}`;
  let server = start(path.join(ROOT, 'server.js'), env), cookie = '';
  const call = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1', Cookie: cookie }, body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body) }); const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf); } catch { /* a file */ } return { status: r.status, body: json, buf, cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
  const snapshot = async () => { const stop = new AbortController(), r = await fetch(`${base}/api/events`, { headers: { Cookie: cookie }, signal: stop.signal }); let t = ''; for await (const c of r.body.pipeThrough(new TextDecoderStream())) { t += c; if (t.includes('\n\n')) break; } stop.abort(); return JSON.parse(t.slice(6, t.indexOf('\n\n'))); };
  const code = (await until(() => /setup code: (\S+)/.exec(server.log), 'the setup code'))[1];
  assert.equal((await call('POST', '/api/desktops', { name: 'x', url: base })).status, 401); assert.equal((await call('GET', '/api/move')).status, 401);
  cookie = (await call('POST', '/api/first', { code, password: 'correct horse' })).cookie;

  // The download is complete: it runs from its own folder, with nothing installed.
  const made = await call('POST', '/api/desktops', { name: 'Main desktop', url: `${base}/#setup` }); assert.equal(made.status, 200);
  const kit = path.join(dir, 'kit'), top = path.join(kit, 'Print Bench Desktop'), home = path.join(dir, 'home'); fs.mkdirSync(path.join(home, 'Downloads'), { recursive: true });
  await unzip(made.buf, kit); assert.ok(fs.existsSync(path.join(top, 'Print Bench Desktop.cmd')));
  const { key, url } = JSON.parse(fs.readFileSync(path.join(top, 'app/connect.json'), 'utf8')); assert.equal(url, base);
  assert.equal((await call('GET', '/api/desktops')).body.desktops[0].online, false);
  const first = start(path.join(top, 'app/desktop/desktop.js'), { HOME: home, USERPROFILE: home });
  await until(async () => (await call('GET', '/api/desktops')).body.desktops[0].online, 'the desktop').catch(e => { throw new Error(`${e.message}\n${first.log}`); });
  assert.ok(!fs.existsSync(path.join(top, 'app/connect.json'))); // the key is kept in the home folder only
  let seen = (await call('GET', '/api/desktops')).body; assert.equal(seen.desktops[0].version, seen.version); assert.equal(seen.desktops[0].folder, path.join(home, 'Print Bench'));
  // A sliced file and a model saved in its folder arrive, and are kept under Sent.
  const g = path.join(home, 'Print Bench', 'part.gcode'); fs.mkdirSync(path.join(home, 'Print Bench', 'Gifts')); makeGcode(g); fs.writeFileSync(path.join(home, 'Print Bench', 'Gifts', 'cube.stl'), stl('cube')); fs.writeFileSync(path.join(home, 'Print Bench', 'broken.gcode.3mf'), 'nothing');
  let all = await until(async () => { const s = await snapshot(); return s.files.length && s.shapes.length && s.desktops[0].bad.length && s; }, 'the files', 30000).catch(e => { throw new Error(`${e.message}\n${first.log}\n${server.log}`); });
  assert.equal(all.files[0].name, 'part.gcode'); assert.deepEqual([all.shapes[0].name, all.shapes[0].folder], ['cube.stl', 'Gifts']); assert.equal(all.desktops[0].bad[0].name, 'broken.gcode.3mf');
  assert.deepEqual(fs.readdirSync(path.join(home, 'Print Bench', 'Sent')).sort(), ['cube.stl', 'part.gcode']); assert.ok(fs.existsSync(path.join(home, 'Print Bench', 'broken.gcode.3mf')));
  assert.ok(!JSON.stringify(all.desktops).includes('Print Bench\\\\')); // where its folder is stays with the owner
  first.kill(); await until(async () => !(await snapshot()).desktops[0].online, 'the desktop to be gone');

  // The same helper again, with a stand-in for the slicers.
  const { Desktop } = await import(pathToFileURL(path.join(top, 'app/desktop/desktop.js'))), opened = [], said = [];
  const launcher = { list: async () => [{ id: 'bambu' }, { id: 'evil' }], open: async (w, f, n) => { if (w === 'orca') throw new Error('not here'); opened.push([w, n, fs.readFileSync(f, 'utf8')]); return 'Bambu Studio'; } };
  const starts = { file: 'x', on: false, turn(on) { this.on = on; } };
  const d = new Desktop({ home: path.join(home, '.print-bench'), folder: path.join(home, 'Print Bench'), downloadsDir: path.join(home, 'Downloads'), desktopDir: path.join(home, 'Desktop'), pick: async () => picked, app: path.join(top, 'app'), launcher, autostart: starts, say: t => said.push(t), waitMs: 300 });
  let picked = ''; helper = d;
  const ends = d.run(); await until(() => d.online, 'the line');
  all = await snapshot(); const desk = all.desktops[0].id, shape = all.shapes[0].id; assert.deepEqual(all.desktops[0].slicers, [{ id: 'bambu', name: 'Bambu Studio' }]);
  assert.deepEqual((await call('POST', `/api/shapes/${shape}/open`, { with: 'bambu', desktop: desk })).body, { name: 'Bambu Studio' }); assert.deepEqual(opened, [['bambu', 'cube.stl', stl('cube')]]);
  assert.match((await call('POST', `/api/shapes/${shape}/open`, { with: 'orca', desktop: desk })).body.error, /not here/);
  assert.equal((await call('POST', `/api/shapes/${shape}/open`, { with: 'evil', desktop: desk })).status, 400); assert.equal((await call('POST', `/api/shapes/${shape}/open`, { with: 'bambu' })).status, 403);
  await assert.rejects(d.act({ do: 'open', with: 'bambu', name: 'evil.exe', path: '/open/x/y.stl' }), /not a model/); await assert.rejects(d.act({ do: 'open', with: 'bambu', name: 'a.stl', path: '//elsewhere/a.stl' }), /not a model/); await assert.rejects(d.act({ do: 'run' }), /Update/);
  assert.equal((await call('POST', `/api/desktops/${desk}`, { do: 'autostart', on: true })).status, 200); assert.equal(starts.on, true); assert.equal((await call('POST', `/api/desktops/${desk}`, { do: 'run', on: true })).status, 400);

  // Downloads: only once switched on, and nothing is lost while the server is away.
  fs.writeFileSync(path.join(home, 'Downloads', 'old.stl'), stl('old')); await wait(30);
  assert.equal((await call('POST', `/api/desktops/${desk}`, { do: 'downloads', on: true })).status, 200); await until(async () => (await snapshot()).desktops[0].downloads, 'the switch'); await wait(30);
  server.kill(); await until(() => !d.online, 'the line to drop'); clearInterval(d.clock);
  fs.writeFileSync(path.join(home, 'Downloads', 'new.stl'), stl('new'));
  d.online = true; await d.sweep(Date.now()); await d.sweep(Date.now() + 5000); d.online = false; assert.equal(d.dl().done.length, 0); // could not be sent, so it isn't ticked off
  server = start(path.join(ROOT, 'server.js'), env); await until(() => d.online, 'the line again');
  await d.sweep(Date.now() + 10000); assert.deepEqual((await snapshot()).shapes.map(s => s.name).sort(), ['cube.stl', 'new.stl']); assert.equal(d.dl().done.length, 1);

  // Watched folders: what was there stays out, new and re-saved files come in, the originals stay, and the server can't name a folder.
  const top2 = path.join(home, 'Desktop'), parts = path.join(dir, 'Parts'), put = (at, text) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
  put(path.join(top2, 'before.stl'), stl('before')); put(path.join(top2, 'notes.txt'), 'x'); fs.mkdirSync(parts);
  const folders = b => call('POST', `/api/desktops/${desk}`, { do: 'folders', ...b }), listed = async () => (await call('GET', '/api/desktops')).body.desktops[0].folders, names = async () => (await snapshot()).shapes.map(s => `${s.folder}/${s.name}`).sort();
  clearInterval(d.clock); let t = Date.now(); const step = async () => { await d.sweepFolders(t += 5000); await d.sweepFolders(t += 5000); };
  assert.equal((await folders({ op: 'desktop', on: true })).status, 200); assert.deepEqual(await listed(), [{ path: top2, desktop: true, here: true }]);
  const had = await names(); await step(); assert.deepEqual(await names(), had);
  put(path.join(top2, 'bracket.stl'), stl('aa')); put(path.join(top2, 'Gifts', 'star.stl'), stl('star')); put(path.join(top2, 'bad.stl'), ''); await step();
  assert.deepEqual(await names(), [...had, '/bracket.stl', 'Gifts/star.stl'].sort()); await step(); assert.equal((await names()).length, had.length + 2);
  await wait(30); put(path.join(top2, 'bracket.stl'), stl('bb')); await step(); assert.equal((await names()).filter(n => n === '/bracket.stl').length, 2); // saved again, the same size
  assert.equal((await folders({ op: 'all', path: top2 })).status, 200); await step(); assert.ok((await names()).includes('/before.stl')); assert.equal((await names()).length, had.length + 4);
  assert.deepEqual(fs.readdirSync(top2).sort(), ['Gifts', 'bad.stl', 'before.stl', 'bracket.stl', 'notes.txt']);
  picked = parts; assert.equal((await folders({ op: 'pick' })).status, 200); put(path.join(parts, 'gear.stl'), stl('gear')); await step(); assert.ok((await names()).includes('Parts/gear.stl'));
  assert.match((await folders({ op: 'pick' })).body.error, /already on the list/); picked = ''; assert.equal((await folders({ op: 'pick' })).status, 200);
  for (const p of [home, path.parse(home).root, path.join(home, 'Print Bench', 'Gifts'), path.join(home, 'Downloads'), path.join(home, 'gone')]) { picked = p; const os2 = await folders({ op: 'pick' }); if (p !== home) assert.equal(os2.status, 502, p); else if (os2.status === 200) await folders({ op: 'remove', path: home }); }
  assert.match((await folders({ op: 'all', path: home })).body.error, /no longer on the list/); assert.equal((await folders({ op: 'add', path: home })).status, 400);
  assert.ok(!JSON.stringify((await snapshot()).desktops).includes('Parts')); // which folders stays with the owner
  assert.equal((await folders({ op: 'remove', path: parts })).status, 200); await folders({ op: 'desktop', on: false }); assert.deepEqual(await listed(), []);
  put(path.join(top2, 'later.stl'), stl('later')); await step(); assert.ok(!(await names()).includes('/later.stl'));
  d.clock = setInterval(() => d.sweep(), 4000);

  // What its key can't do, and what others can't do with it.
  const bearer = { Authorization: `Bearer ${key}`, 'X-Api-Key': key, 'X-Print-Bench': '1' };
  for (const at of ['/api/events', '/api/desktops', '/api/move', '/api/files/1/thumb']) assert.equal((await fetch(base + at, { headers: bearer })).status, 401, at);
  for (const at of ['/api/version', '/api/status']) assert.equal((await fetch(base + at, { headers: bearer })).status, 403, at);
  const { key: slicer } = (await call('POST', '/api/keys', { name: 'Orca', kind: 'slicer' })).body; assert.equal((await fetch(`${base}/desktop/state`, { method: 'POST', headers: { Authorization: `Bearer ${slicer}` }, body: '{}' })).status, 403);
  assert.deepEqual((await call('GET', '/api/keys')).body.keys.map(k => k.name), ['Orca']);
  await call('POST', '/api/people', { name: 'Kid', role: 'member', password: 'long enough 1' }); const owner = cookie; cookie = (await call('POST', '/api/signin', { person: 'Kid', password: 'long enough 1' })).cookie;
  for (const [m, u, b] of [['POST', `/api/shapes/${shape}/open`, { with: 'bambu', desktop: desk }], ['POST', '/api/desktops', { name: 'x', url: base }], ['GET', '/api/desktops'], ['GET', '/api/desktops/kit'], ['GET', '/api/move'], ['POST', '/api/move', Buffer.from('x')]]) assert.equal((await call(m, u, b)).status, 403, u);
  cookie = owner;

  // Bringing everything over from a PC. The password and the desktop stay, the rest is replaced and the old is set aside.
  const pc = path.join(dir, 'pc'); for (const f of ['files', 'models', 'films/7']) fs.mkdirSync(path.join(pc, f), { recursive: true });
  const db = openDb(path.join(pc, 'printbench.db')); db.run("INSERT INTO printers (name, model, host, serial, secret) VALUES ('From PC', 'u1', '127.0.0.1', '', '')"); db.run("INSERT INTO jobs (id, printer_id, name, status, created, started, ended, progress, film) VALUES (7, 1, 'Boat', 'done', 1, 1, 2, 100, 2)"); db.run("INSERT INTO settings (key, value) VALUES ('password', 'old')"); db.run("INSERT INTO shapes (name, size, added) VALUES ('mine.stl', 5, 1)");
  fs.writeFileSync(path.join(pc, 'models/1'), 'hello'); fs.writeFileSync(path.join(pc, 'films/7/film.mp4'), 'film'); fs.writeFileSync(path.join(pc, 'files/upload-x'), 'half');
  const packed = path.join(dir, 'move.zip'); await pipeline(packUp(db, pc), fs.createWriteStream(packed)); db.close(); assert.deepEqual(fs.readdirSync(pc).filter(f => f.startsWith('move-')), []);
  const bad = new yazl.ZipFile(); bad.addBuffer(Buffer.from('x'), 'incoming/ready'); bad.end(); const bits = []; for await (const c of bad.outputStream) bits.push(c);
  for (const b of [Buffer.from('not a zip'), Buffer.concat(bits)]) { const r = await call('POST', '/api/move', b); assert.equal(r.status, 400); assert.match(r.body.error, /not made by Print Bench/); }
  assert.deepEqual((await call('POST', '/api/move', fs.readFileSync(packed))).body, { printers: 1, jobs: 1, files: 1 });
  await until(() => server.code !== undefined, 'the server to stop'); assert.equal(server.code, 0);
  server = start(path.join(ROOT, 'server.js'), env); await until(() => d.online && /running/.test(server.log), 'the server and the desktop');
  assert.equal((await call('GET', '/api/keys')).status, 401); cookie = (await call('POST', '/api/signin', { password: 'correct horse' })).cookie;
  all = await snapshot(); assert.deepEqual([all.printers.map(p => p.name), all.shapes.map(s => s.name), all.desktops.map(x => [x.name, x.online])], [['From PC'], ['mine.stl'], [['Main desktop', true]]]);
  assert.equal((await call('GET', '/api/shapes/1/get')).buf.toString(), 'hello'); assert.equal(fs.readFileSync(path.join(data, 'films/7/film.mp4'), 'utf8'), 'film'); assert.ok(!fs.existsSync(path.join(data, 'incoming')));
  const aside = path.join(data, fs.readdirSync(data).find(f => f.startsWith('before-move-'))); assert.equal(fs.readdirSync(path.join(aside, 'models')).length, 7); assert.equal(settleIn(data), false);
  const copy = await call('GET', '/api/move'); assert.equal(copy.status, 200); assert.equal(copy.buf.subarray(0, 2).toString(), 'PK');

  // Removed here, it stops there and says why.
  await call('DELETE', `/api/keys/${all.desktops[0].id}`); assert.equal(await ends, 2); assert.match(said.join('\n'), /disconnected in Print Bench/); d.close();
});
