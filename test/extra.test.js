// Two-step sign-in, going back to a daily copy, Telegram and quiet hours, spool lists, calibrations, and the calendar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Access, Tailscale } from '../lib/access.js';
import { Hooks } from '../lib/hooks.js';
import { codeAt, stepOf, passes, backupCodes } from '../lib/twostep.js';
import { backToDay, daysKept, settleIn } from '../lib/move.js';
import { openDb } from '../lib/db.js';
import { calendar, records, tally } from '../public/tally.js';
import { readTable, spoolsFrom } from '../public/csv.js';
import { bambuSim, u1Sim, FRAMES } from './sims.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-extra-')), tmp = n => path.join(dir, n);
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail(`timed out waiting for ${what}`); };
let x1, u1, m, app, base, X1, U1;
const call = async (method, url, body, more = {}) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1', ...more }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null), headers: r.headers }; };
before(async () => {
  fs.mkdirSync(tmp('sd'));
  x1 = await bambuSim({ serial: 'X1S', secret: '12345678', frame: FRAMES.x1c, uploads: tmp('sd'), product: 'Bambu Lab X1 Carbon' }); u1 = await u1Sim();
  m = new Manager({ dataDir: tmp('data'), driverOptions: { bambu: { mqttPort: x1.mqttPort, ftpPort: x1.ftpPort, rtspPort: x1.rtspPort, ackMs: 1500 }, moonraker: { port: u1.port, pollMs: 50 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') }); await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`;
  X1 = m.savePrinter({ model: 'x1c', name: 'X1', host: '127.0.0.1', serial: 'X1S', secret: '12345678' }); U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' });
  for (const id of [X1, U1]) await until(() => m.drivers.get(id).status.online, 'the printers');
});
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); x1.close(); u1.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

test('codes are those every authenticator app shows, and work once', () => {
  const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // the example key of RFC 6238, with its answers
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(codeAt(key, Math.floor(t / 30)), code);
  const now = 1234567890e3, step = Math.floor(now / 30000);
  assert.equal(stepOf(key, '005 924', 0, now), step); assert.equal(stepOf(key, '005924', step, now), null, 'not twice');
  assert.equal(stepOf(key, codeAt(key, step - 1), 0, now), step - 1); assert.equal(stepOf(key, codeAt(key, step - 2), 0, now), null); for (const bad of ['', null, '12345', 'abcdef', '1234567']) assert.equal(stepOf(key, bad, 0, now), null);
  const { codes, kept } = backupCodes(); assert.equal(new Set(codes).size, 8); assert.ok(!JSON.stringify(kept).includes(codes[0]));
  const next = passes({ secret: key, used: 0, codes: kept }, ` ${codes[3].toUpperCase().replace('-', ' ')}`, now); assert.equal(next.codes.length, 7); assert.equal(passes(next, codes[3], now), null);
});

test('two-step sign-in: set up with a code, asked after the password, guesses counted', async () => {
  const a = new Access(m.db); await a.setPassword('a long password');
  const ask = async (pw, code, person) => { try { return await a.signIn(pw, 'Phone', person, code); } catch (e) { return e; } };
  assert.equal(typeof await ask('a long password'), 'string');
  const { secret, link } = a.startTwoStep(null, 'Owner'); assert.match(link, /^otpauth:\/\/totp\/Print%20Bench%3AOwner\?secret=[A-Z2-7]{32}&issuer=/);
  assert.throws(() => a.finishTwoStep(null, '000'), /not right/); assert.equal(a.twoStep(null), null, 'nothing is on yet');
  const now = Math.floor(Date.now() / 30000), codes = a.finishTwoStep(null, codeAt(secret, now - 1));
  let e = await ask('a long password'); assert.deepEqual([e.status, e.second], [401, true]);
  e = await ask('wrong password', codeAt(secret, now)); assert.ok(!e.second, 'a wrong password says nothing about the code');
  assert.equal(typeof await ask('a long password', codeAt(secret, now)), 'string'); assert.equal((await ask('a long password', codeAt(secret, now))).second, true, 'a used code');
  assert.equal(typeof await ask('a long password', codes[0]), 'string'); assert.equal((await ask('a long password', codes[0])).second, true);
  for (let i = 0; i < 4; i++) await ask('a long password', '111111'); e = await ask('a long password', codes[1]); assert.equal(e.status, 429, 'locked after five wrong codes, though each password was right');
  a.misses.clear();
  const uid = m.db.run("INSERT INTO users (name, role, password, created) VALUES ('Sam', 'operator', (SELECT value FROM settings WHERE key = 'password'), 1)").lastInsertRowid;
  assert.equal(typeof await ask('a long password', '', 'Sam'), 'string', 'each person has their own'); assert.equal(a.people().find(p => p.id === Number(uid)).twostep, 0);
  const r = await call('POST', '/api/two-step/start', {}); assert.match(r.body.qr, /^data:image/); assert.equal((await call('GET', '/api/two-step')).body.on, true); assert.equal((await call('GET', '/api/two-step')).body.left, 7);
  assert.equal((await call('POST', '/api/two-step/off', {})).status, 200); assert.equal((await call('GET', '/api/two-step')).body.on, false);
  assert.ok(!JSON.stringify(m.snapshot()).includes(secret)); m.db.run('DELETE FROM users'); m.db.run('DELETE FROM sessions');
});

test('going back to a daily copy brings the lists back, but no old password or key', async () => {
  const box = tmp('back'); fs.mkdirSync(path.join(box, 'backups'), { recursive: true }); for (const d of ['files', 'models']) { fs.mkdirSync(path.join(box, d)); fs.writeFileSync(path.join(box, d, 'kept.txt'), 'x'); }
  const old = openDb(path.join(box, 'backups', 'printbench-2026-12-10.db')); old.run("INSERT INTO settings (key, value) VALUES ('password', 'OLD'), ('twostep', 'OLD'), ('prefs', '{\"currency\":\"old\"}')"); old.run("INSERT INTO keys (name, kind, token, created) VALUES ('taken away', 'slicer', 'h1', 1)"); old.run('PRAGMA wal_checkpoint(TRUNCATE)'); old.close();
  fs.writeFileSync(path.join(box, 'backups', 'other.db'), 'x');
  const db = openDb(path.join(box, 'printbench.db')); db.run("INSERT INTO settings (key, value) VALUES ('password', 'NEW'), ('prefs', '{\"currency\":\"new\"}')"); db.run("INSERT INTO keys (name, kind, token, created) VALUES ('mine', 'slicer', 'h2', 1)");
  assert.deepEqual(daysKept(box).map(d => d.day), ['2026-12-10']); for (const bad of ['2026-12-11', '../x', '']) assert.throws(() => backToDay(bad, box, db), /no longer there/);
  backToDay('2026-12-10', box, db); db.close(); await settleIn(box);
  const now = openDb(path.join(box, 'printbench.db')), get = k => now.get('SELECT value FROM settings WHERE key = ?', k)?.value;
  assert.deepEqual([get('password'), get('twostep'), get('prefs')], ['NEW', undefined, '{"currency":"old"}']); assert.deepEqual(now.all('SELECT name FROM keys').map(k => k.name), ['mine']); now.close();
  for (const d of ['files', 'models']) assert.equal(fs.readFileSync(path.join(box, d, 'kept.txt'), 'utf8'), 'x'); assert.ok(daysKept(box).length, 'the copies stay');
});

test('Telegram finds its chat, and each message service has its own hours and printers', async () => {
  const token = `123456789:${'A'.repeat(35)}`, sent = []; let updates = [], status = 200;
  const hooks = new Hooks(m.db, async (url, body) => { sent.push([url, JSON.parse(body)]); return { ok: status === 200, status, json: async () => ({ result: updates }) }; }, () => 'https://bench.example');
  const add = b => hooks.add({ style: 'telegram', token, kinds: ['done', 'problem'], ...b });
  await assert.rejects(add({ token: 'x' }), /BotFather/); await assert.rejects(add({ chat: 'a b' }), /number/); await assert.rejects(add({}), /Nobody has written/);
  updates = [{ message: { chat: { id: 5 } } }, { message: { chat: { id: -100777 } } }]; await add({}); const h = hooks.list()[0]; assert.equal(h.host, 'Telegram, chat …0777'); assert.ok(!JSON.stringify(hooks.list()).includes(token));
  const fire = async (kind, printer) => { sent.length = 0; hooks.send(kind, 'Hook is done', 'On X1', printer); await new Promise(r => setTimeout(r, 30)); return sent.length; };
  assert.equal(await fire('done', X1), 1); assert.equal(sent[0][0], `https://api.telegram.org/bot${token}/sendMessage`); assert.equal(sent[0][1].chat_id, '-100777'); assert.match(sent[0][1].text, /^Hook is done\nOn X1\nhttps:\/\/bench\.example\/#printer\//);
  hooks.change(h.id, { kinds: ['done', 'problem'], options: { printers: [X1] } }); assert.deepEqual([await fire('done', X1), await fire('done', U1), await fire('problem', U1)], [1, 0, 0]);
  const hour = new Date().getUTCHours(); hooks.change(h.id, { kinds: ['done', 'problem'], options: { quiet: { from: hour, to: (hour + 2) % 24, tz: 'UTC' } } }); assert.deepEqual([await fire('done', X1), await fire('problem', X1)], [0, 1]);
  assert.equal(hooks.list()[0].host, 'Telegram, chat …0777', 'the token survives a change'); assert.throws(() => hooks.change(h.id, { kinds: [] }), /at least one/); hooks.remove(h.id);
});

test('spool lists from other programs, all or nothing, and places', async () => {
  const csv = '\uFEFFVendor;Material;"Color Hex";Net Weight;Used Weight;Location;Comment\r\nBambu Lab;PLA;1F6FEBFF;1000;250,5;Box 1;"says ""hi""; ok"\r\nPolymaker;TPU 95A;#FF0000;750;;Box 2;\r\n';
  const rows = spoolsFrom(readTable(csv)); assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].name, rows[0].color, rows[0].total, rows[0].remaining, rows[0].place, rows[0].note], ['Bambu Lab PLA', '#1F6FEB', 1000, 749.5, 'Box 1', 'says "hi"; ok']); assert.deepEqual([rows[1].color, rows[1].remaining], ['#FF0000', 750]);
  assert.equal(spoolsFrom(readTable('Name,Material,Full (g)\nA,PLA,"1,000"'))[0].total, 1000); assert.equal(spoolsFrom(readTable("Name,Material,Note\nA,PLA,'=1+1"))[0].note, '=1+1'); assert.throws(() => spoolsFrom(readTable('a,b\n1,2')), /Material/);
  const n = () => m.db.get('SELECT COUNT(*) AS n FROM spools').n, was = n();
  const bad = await call('POST', '/api/spools/import', { rows: [rows[0], { ...rows[1], color: 'red', name: 'Broken', total: -5 }] }); assert.equal(bad.status, 400); assert.match(bad.body.error, /^Spool 2 \(Broken\)/); assert.equal(n(), was, 'none of them');
  assert.equal((await call('POST', '/api/spools/import', { rows })).body.count, 2); assert.equal(n(), was + 2);
  assert.equal((await call('POST', '/api/places', { from: 'Box 1', to: 'Box 2' })).body.count, 1); assert.equal(m.snapshot().spools.filter(s => s.place === 'Box 2').length, 2); assert.equal((await call('POST', '/api/places', { from: 'Box 1', to: 'x' })).status, 404);
});

test('K values are read from a Bambu printer, and a tag only when it is idle', async () => {
  x1.push({ ams: { ams: [{ id: '0', tray: [{ id: '0', tray_type: 'PLA', tray_color: 'FF0000FF', cali_idx: 12 }, { id: '1', tray_type: 'PETG', tray_color: '00FF00FF', cali_idx: -1 }] }], tray_now: '255' } });
  await until(() => m.drivers.get(X1).status.slots.find(s => s.cali === 12), 'the slot'); assert.equal(m.drivers.get(X1).status.slots.find(s => s.label === 'A2').cali, undefined);
  x1.cali = [{ cali_idx: 12, filament_id: 'GFA00', name: 'My PLA', k_value: '0.020000', nozzle_diameter: '0.4', extruder_id: 0 }, { cali_idx: 3, name: 'None', k_value: '0' }];
  const r = (await call('GET', `/api/printers/${X1}/calibrations`)).body; assert.deepEqual(r, { said: true, rows: [{ code: 'GFA00', name: 'My PLA', k: 0.02, size: 0.4, nozzle: 0, slots: ['A1'] }] });
  assert.equal((await call('GET', `/api/printers/${U1}/calibrations`)).status, 400);
  const tag = v => call('POST', `/api/printers/${X1}/control`, { action: 'retag', value: v }); assert.equal((await tag(0)).status, 200); const c = x1.commands.at(-1); assert.deepEqual([c.command, c.ams_id, c.slot_id], ['ams_get_rfid', 0, 0]); assert.equal((await tag(254)).status, 400);
  x1.push({ gcode_state: 'RUNNING' }); await until(() => m.drivers.get(X1).status.state === 'printing', 'the print'); assert.equal((await tag(0)).status, 409); x1.push({ gcode_state: 'IDLE' });
});

test('the calendar, records and success by length', () => {
  const at = (d, h = 12) => new Date(2026, 11, d, h).getTime(), p = (t, s, d, more) => ({ t, s, d, g: 10, c: 1, e: 0, p: 1, n: 'A', m: [['PLA', 10]], w: '', r: '', ...more });
  const rows = [p(at(1), 'done', 1000), p(at(1, 15), 'done', 50000, { g: 400, n: 'Big' }), p(at(2), 'failed', 5000), p(at(16), 'done', 2000, { p: 2 })], now = at(17);
  const days = calendar(rows, { weeks: 4, now }); assert.equal(days.length, 3 * 7 + 4); assert.equal(days[0].at.getDay(), 1); assert.equal(days.at(-1).at.getDate(), 17); assert.equal(days.reduce((a, d) => a + d.prints, 0), 4); assert.equal(calendar(rows, { weeks: 4, now, printer: 2 }).filter(d => d.prints).length, 1);
  const r = records(rows); assert.deepEqual([r.longest.n, r.heaviest.g, r.day.prints, r.row, r.rowNow], ['Big', 400, 2, 2, 1]); assert.equal(records([]).longest, null);
  assert.deepEqual(tally(rows, { days: 30, now }).lengthRates.map(x => [x.name, x.prints]), [['Under 1 hour', 2], ['1 to 4 hours', 1], ['Over 12 hours', 1]]);
});
