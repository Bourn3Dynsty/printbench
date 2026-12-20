// What the apps for Windows and Android need from the server: the downloads, and one open line for alerts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-apps-')), HEAD = { 'X-Print-Bench': '1' };
let m, app, base, web;
before(async () => {
  m = new Manager({ dataDir: path.join(dir, 'data') }); app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  for (const s of [app.local, app.web]) await new Promise(r => s.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.local.address().port}`; web = `http://127.0.0.1:${app.web.address().port}`;
});
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true }); });

/** Listens like an app does. next() gives the next alert. */
async function listen(want, since = 0) {
  const stop = new AbortController(), r = await fetch(`${base}/api/alerts/live?since=${since}&want=${encodeURIComponent(JSON.stringify(want))}`, { signal: stop.signal }), reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = ''; const got = []; // lines about what the printers do are left out
  const next = async () => { while (!got.length) { const { value, done } = await reader.read(); if (done) return null; text += value; const l = text.split('\n'); text = l.pop(); got.push(...l.filter(Boolean).map(x => JSON.parse(x)).filter(x => !x.now)); } return got.shift(); };
  const first = await next(); return { status: r.status, first, next, stop: () => stop.abort() };
}

test('the apps can be downloaded without signing in, and only they', { timeout: 20000 }, async () => {
  const list = await (await fetch(`${base}/api/apps`)).json(), made = JSON.parse(fs.readFileSync(new URL('../apps/ready/versions.json', import.meta.url), 'utf8')), version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  for (const [kind, start] of [['windows', 'MZ'], ['android', 'PK']]) {
    assert.equal(list[kind].version, made[kind]); assert.equal(made[kind], version, `the ${kind} app is older than the server: run npm run apps`);
    for (const at of [base, web]) {
      const r = await fetch(at + list[kind].link), b = Buffer.from(await r.arrayBuffer()); assert.equal(r.status, 200); assert.equal(b.length, list[kind].size); assert.equal(b.subarray(0, 2).toString(), start); assert.match(r.headers.get('content-disposition') || '', /Print-Bench\.(exe|apk)/);
      const h = await fetch(at + list[kind].link, { method: 'HEAD' }); assert.equal(h.status, 200); assert.equal(+h.headers.get('content-length'), list[kind].size);
    }
  }
  const fox = await fetch(web + list.firefox.link); assert.equal(fox.status, 200); assert.equal(Buffer.from(await fox.arrayBuffer()).subarray(0, 2).toString(), 'PK'); assert.match(fox.headers.get('content-disposition'), /Print-Bench-cart\.xpi/); assert.equal(typeof list.firefox.signed, 'boolean');
  for (const p of ['/app/', '/app/versions.json', '/app/..%2f..%2fpackage.json', '/app/windows/x']) assert.notEqual((await fetch(base + p)).status, 200, p);
  assert.equal((await fetch(`${web}/api/apps`)).status, 401); assert.equal((await fetch(`${base}/api/queue`, { method: 'HEAD' })).status, 403, 'other requests still need the header');
});

test('an app hears only the kinds it asked for, and what it missed', { timeout: 20000 }, async () => {
  const a = await listen({ kinds: ['done', 'nonsense'] }); assert.equal(a.status, 200); assert.ok(a.first.id > 0); assert.equal(a.first.title, undefined);
  m.emit('alert', 'problem', 'Not for this one', '', null); m.emit('alert', 'done', 'Boat is done', 'On Snap', 3);
  const one = await a.next(); assert.equal(one.title, 'Boat is done'); assert.equal(one.printerId, 3); assert.ok(one.id > a.first.id); a.stop();
  m.emit('alert', 'done', 'While away', '', null);
  const b = await listen({ kinds: ['done'] }, one.id); assert.equal((await b.next()).title, 'While away'); b.stop();
  const c = await listen({ kinds: ['done'] }); m.emit('alert', 'done', 'New', '', null); assert.equal((await c.next()).title, 'New', 'a new app does not get old ones'); c.stop();
});

test('the test button reaches the app, and signed out there is no line', { timeout: 20000 }, async () => {
  const a = await listen({ kinds: ['problem'] });
  assert.equal((await fetch(`${base}/api/alerts/test`, { method: 'POST', headers: HEAD, body: '{"app":true}' })).status, 200); assert.ok((await a.next()).title); a.stop();
  assert.equal((await fetch(`${web}/api/alerts/live`)).status, 401); assert.equal((await fetch(`${base}/api/alerts/live?want=%7Bbad`)).status, 400);
});
