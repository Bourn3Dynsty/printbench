import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BambuCloud } from '../lib/bambucloud.js';
import { printOptions } from '../lib/models.js';

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const place = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-cloud-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('signing in keeps only the token, and asks for an e-mailed code when Bambu Lab wants one', async t => {
  const dir = place(t), sent = [];
  const get = async (url, o) => { const b = JSON.parse(o.body || '{}'); sent.push([String(url), b]);
    if (String(url).endsWith('/sendemail/code')) return reply(200, {});
    if (b.password === 'right') return reply(200, { accessToken: 'tok-1', refreshToken: 'r', expiresIn: 7776000 });
    if (b.password === 'mail') return reply(200, { loginType: 'verifyCode' });
    if (b.code === '123456') return reply(200, { accessToken: 'tok-2', expiresIn: 7776000 });
    return reply(400, { error: 'no' }); };
  const c = new BambuCloud({ dir, get });
  assert.equal(c.view().signedIn, false);
  await assert.rejects(c.signIn({ account: 'me@example.com', password: 'wrong' }), /did not accept/);
  assert.deepEqual(await c.signIn({ account: 'me@example.com', password: 'right' }), { done: true });
  const kept = fs.readFileSync(path.join(dir, 'bambu-account.json'), 'utf8');
  assert.ok(kept.includes('tok-1') && !kept.includes('right'), 'the password is never kept');
  assert.equal(c.view().signedIn, true); assert.equal(c.view().account, 'm•••@example.com');
  c.signOut(); assert.equal(c.view().signedIn, false);
  assert.deepEqual(await c.signIn({ account: 'me@example.com', password: 'mail' }), { step: 'code' });
  assert.ok(sent.some(([u, b]) => u.endsWith('/sendemail/code') && b.email === 'me@example.com'));
  assert.deepEqual(await c.signIn({ account: 'me@example.com', code: '123456' }), { done: true });
  assert.equal(c.token(), 'tok-2');
});

test('a MakerWorld print profile is fetched with the sign-in, only from their own file hosts', async t => {
  const dir = place(t);
  let link = 'https://makerworld.bblmw.com/files/x.3mf';
  const get = async (url, o) => {
    if (String(url).includes('/f3mf')) { assert.equal(o.headers.Authorization, 'Bearer tok'); return reply(200, { name: 'Benchy.3mf', url: link }); }
    return reply(200, 'zip bytes');
  };
  const c = new BambuCloud({ dir, get }), tmp = path.join(dir, 'dl');
  assert.throws(() => c.token(), /Sign in/);
  fs.writeFileSync(path.join(dir, 'bambu-account.json'), JSON.stringify({ account: 'me@example.com', token: 'tok', until: Date.now() + 1e6 }));
  assert.equal(await c.download(42, tmp), 'Benchy.3mf');
  assert.equal(fs.readFileSync(tmp, 'utf8'), 'zip bytes');
  link = 'https://evil.example.net/x.3mf';
  await assert.rejects(c.download(42, tmp), /does not trust/);
  await assert.rejects(c.download(-1, tmp), /Choose/);
});

test('a MakerWorld profile is asked for the way Bambu Handy does first, and its signed link fetched exactly as given', async t => {
  const dir = place(t), asked = [];
  const signed = 'https://s3.us-west-2.amazonaws.com/bucket/a%2Fb.3mf?at=1&exp=2&key=a%2Bb';
  let iot = 'ok';
  const get = async (url, o) => {
    asked.push(String(url));
    if (String(url).includes('/iot-service/')) { assert.equal(o.headers.Authorization, 'Bearer tok'); return iot === 'ok' ? reply(200, { name: 'Dragon plate.3mf', url: signed }) : reply(403, { error: 'no' }); }
    if (String(url).includes('/f3mf')) return iot === 'robot' ? reply(418, { message: 'Please complete the captcha' }) : reply(200, { name: 'Old way.3mf', url: 'https://makerworld.bblmw.com/x.3mf' });
    return reply(200, 'bytes');
  };
  const c = new BambuCloud({ dir, get }), tmp = path.join(dir, 'dl');
  fs.writeFileSync(path.join(dir, 'bambu-account.json'), JSON.stringify({ account: 'me@example.com', token: 'tok', until: Date.now() + 1e6 }));
  assert.equal(await c.download(42, tmp, { profileId: 777, modelId: 'US2bb73b106683e5' }), 'Dragon plate.3mf');
  assert.equal(asked[0], 'https://api.bambulab.com/v1/iot-service/api/user/profile/777?model_id=US2bb73b106683e5');
  assert.equal(asked[1], signed, 'the signed address is not changed');
  asked.length = 0; iot = 'no';
  assert.equal(await c.download(42, tmp, { profileId: 777, modelId: 'US2bb73b106683e5' }), 'Old way.3mf'); // falls back
  asked.length = 0;
  await c.download(42, tmp, { profileId: 777, modelId: 'bad/../id' }); assert.ok(!asked.some(u => u.includes('iot-service')), 'an odd model id is never put in the address');
  iot = 'robot'; await assert.rejects(c.download(42, tmp), /not a robot/);
});

test('print options pass only real choices', () => {
  assert.deepEqual(printOptions({ level: false, timelapse: true, flow: 'yes', other: true }), { level: false, timelapse: true });
  assert.deepEqual(printOptions(undefined), {});
});

test('MakerWorld profiles are saved to a folder once, and listed as recent imports', async t => {
  const { Manager } = await import('../lib/manager.js'), { createApp } = await import('../server.js'), { Autostart } = await import('../lib/startup.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-world-')), fetched = [];
  const cloud = { view: () => ({ signedIn: true, expired: false }), download: async (instance, tmp, o) => { fetched.push([instance, o]); fs.writeFileSync(tmp, `solid p${instance}\nendsolid p${instance}\n`); return `Hook ${instance}.stl`; } };
  const makerworld = { model: async id => ({ id, modelId: 'AB12cd34', title: 'Wall hook', profiles: [{ id: 5, profileId: 50, title: '0.4 mm' }, { id: 6, profileId: 60, title: 'Strong' }] }) };
  const m = new Manager({ dataDir: dir }), app = createApp(m, { autostart: new Autostart(dir, dir), cloud, makerworld });
  await new Promise(ok => app.local.listen(0, '127.0.0.1', ok));
  t.after(() => { app.local.closeAllConnections(); app.local.close(); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (u, b) => { const r = await fetch(`http://localhost:${app.local.address().port}${u}`, { method: b ? 'POST' : 'GET', headers: { 'x-print-bench': '1' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const get = b => call('/api/makerworld/get', { instance: 5, profile: 50, model: 'AB12cd34', design: 1234, title: 'Wall hook', profileTitle: '0.4 mm', ...b });
  const first = await get({ folder: 'Hooks/../x' });
  assert.equal(first.status, 200); assert.equal(first.body.shape, true);
  assert.deepEqual(fetched[0], [5, { profileId: 50, modelId: 'AB12cd34' }]);
  assert.equal(m.snapshot().shapes.find(s => s.id === first.body.id).folder, 'Hooks .. x', 'no slashes in a folder name');
  assert.deepEqual((await get()).body, { id: first.body.id, shape: true, already: true }); assert.equal(fetched.length, 1, 'not fetched twice');
  const model = (await call('/api/makerworld/1234')).body;
  assert.deepEqual(model.imported, { 5: { id: first.body.id, shape: true } }); assert.equal(model.account.signedIn, true);
  const recent = (await call('/api/makerworld/recent')).body.list;
  assert.deepEqual(recent.map(x => [x.title, x.profileTitle, x.source]), [['Wall hook', '0.4 mm', 'https://makerworld.com/en/models/1234#profileId-50']]);
  m.deleteShape(first.body.id); // gone from Files: fetched again, and no longer recent
  assert.equal((await call('/api/makerworld/recent')).body.list.length, 0);
  assert.equal((await get()).body.already, undefined); assert.equal(fetched.length, 2);
});
