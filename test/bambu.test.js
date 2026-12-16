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

test('print options pass only real choices', () => {
  assert.deepEqual(printOptions({ level: false, timelapse: true, flow: 'yes', other: true }), { level: false, timelapse: true });
  assert.deepEqual(printOptions(undefined), {});
});
