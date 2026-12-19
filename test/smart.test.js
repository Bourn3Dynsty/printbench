// The day planner, part passports, using up leftovers, the check before a print, the best printer, and questions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { readTime, readQuestion } from '../lib/question.js';
import { homeSpans, planDay, wall, local, DAYCONF } from '../public/planday.js';
import { oddsOf, risksOf } from '../public/odds.js';
import { useUp, usable } from '../public/useup.js';
import { make3mf, makeGcode } from './sims.js';

const HOUR = 36e5, DAY = 864e5, TZ = 'America/New_York', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-smart-')), tmp = n => path.join(dir, n);
let m, app, base, web, U1, X1, H2, bracket, asked = 0, reply = null, alerts = [];
const call = async (method, url, body, at = base) => { const r = await fetch(at + url, { method, headers: { 'X-Print-Bench': '1' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const slots = (...types) => types.map((type, i) => ({ id: i, label: `Slot ${i + 1}`, type, color: '#222222', remain: null }));
const put = (id, st) => { Object.defineProperty(m.drivers.get(id), 'status', { get: () => st, set() {}, configurable: true }); return st; };
const idle = (...types) => ({ online: true, state: 'idle', slots: slots(...types), nozzles: [] });
const sliced = async (name, model, type, color, g, seconds, objects) => { const t = tmp('f'); await make3mf(t, { model, plates: [{ filaments: [{ id: 1, type, color, g }], seconds, objects }] }); return m.addFile(t, name); };
const ended = (printer, name, status, type, days, more = {}) => Number(m.db.run('INSERT INTO jobs (printer_id, name, status, created, started, ended, progress, grams, materials, reason) VALUES (?, ?, ?, ?, ?, ?, ?, 20, ?, ?)', printer, name, status, 1, Date.now() - days * DAY - HOUR, Date.now() - days * DAY, status === 'done' ? 100 : 20, JSON.stringify([[type, 20]]), more.reason || '').lastInsertRowid);
before(async () => {
  const ai = { env: { ANTHROPIC_API_KEY: 'x' }, sdk: async () => ({ default: class { constructor() { this.beta = { messages: { create: async r => { asked++; this.last = r; return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(reply) }] }; } } }; } static APIError = Error; } }) };
  m = new Manager({ dataDir: tmp('data'), ai, driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  for (const s of [app.local, app.web]) await new Promise(r => s.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.local.address().port}`; web = `http://127.0.0.1:${app.web.address().port}`;
  U1 = m.savePrinter({ model: 'u1', name: 'Snap', host: '127.0.0.1' }); X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1smart', secret: '12345678' }); H2 = m.savePrinter({ model: 'h2c', name: 'H2C', host: '127.0.0.1', serial: 'h2smart', secret: '12345678' });
  for (const id of [U1, X1, H2]) m.drivers.get(id).close();
  put(U1, idle('PLA')); put(X1, idle('PLA', 'PETG')); put(H2, idle('PETG'));
  bracket = await sliced('Shelf bracket.gcode.3mf', 'Bambu Lab X1 Carbon', 'PETG', '#111111', 62, 7200, [[1, 'Shelf bracket'], [2, 'Shelf bracket'], [3, 'Shelf bracket'], [4, 'Shelf bracket']]);
  await sliced('Shelf bracket v2.gcode.3mf', 'Bambu Lab H2C', 'PETG', '#111111', 60, 5400, [[1, 'Shelf bracket'], [2, 'Shelf bracket'], [3, 'Shelf bracket'], [4, 'Shelf bracket']]);
  m.on('alert', (kind, title, body) => alerts.push({ kind, title, body }));
});
after(async () => { for (const s of [app.local, app.web]) { s.closeAllConnections(); s.close(); } m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

// ---- the day planner
const clockOf = t => { const l = local(TZ, t); return `${l.d} ${String(l.h).padStart(2, '0')}:${String(l.min).padStart(2, '0')}`; };
test('hours at home: working days, weekends, late nights, today only and the days the clocks change', () => {
  const conf = { ...DAYCONF, on: true, tz: TZ }, from = wall(TZ, 2026, 12, 18, '12:00'), say = (c, days = 2) => homeSpans(c, from, from + days * DAY).map(s => s.map(clockOf).join(' to ')); // a Friday
  assert.deepEqual(say(conf), ['18 18:00 to 18 23:00', '19 07:00 to 19 23:00', '20 07:00 to 20 12:00']);
  assert.deepEqual(say({ ...conf, sleep: '00:30' }, 1), ['18 18:00 to 19 00:30', '19 07:00 to 19 12:00']);
  assert.deepEqual(say({ ...conf, today: { date: '2026-12-18', back: '20:00', sleep: '22:00' } }, 1), ['18 20:00 to 18 22:00', '19 07:00 to 19 12:00']);
  assert.deepEqual(say({ ...conf, today: { date: '2026-12-17', back: '20:00', sleep: '22:00' } }, 1)[0], '18 18:00 to 18 23:00', 'yesterday counts for nothing');
  assert.deepEqual(homeSpans({ ...conf, on: false }, 1, 9), [[1, 9]]);
  for (const [mo, d] of [[3, 8], [11, 1], [12, 31]]) assert.equal(clockOf(wall(TZ, 2026, mo, d, '18:00')), `${d} 18:00`);
  assert.equal(local(TZ, wall(TZ, 2026, 12, 33, '06:00')).m, 1, 'past the end of the month');
});
const at = (d, c) => wall(TZ, 2026, 12, d, c), way = (h, types = ['PLA'], ids = [1]) => [{ file: 1, plate: 1, seconds: h * 3600, types, fits: new Set(ids) }];
const printer = (id, more) => ({ id, name: `P${id}`, open: true, pace: 1, types: ['PLA'], bars: [], free: 0, bed: '', ...more });
const evening = { now: at(17, '18:00'), until: at(19, '18:00'), spans: homeSpans({ ...DAYCONF, on: true, tz: TZ }, at(17, '18:00'), at(19, '18:00')) }; // a Thursday evening
test('the plan prints short things while you are home and long ones overnight', () => {
  const p = planDay({ ...evening, printers: [printer(1)], pool: [{ key: 'a', name: 'Long', options: way(8) }, { key: 'b', name: 'Short', options: way(1), copies: 3 }] });
  assert.deepEqual(p.steps.map(s => s.name), ['Short', 'Short', 'Short', 'Long']); assert.equal(p.steps[3].away, true); assert.ok(p.steps[3].to < at(18, '08:00')); assert.equal(p.steps[0].clear, ''); assert.equal(p.steps[1].clear, 'Short');
  for (const s of p.steps) assert.ok(evening.spans.some(([a, b]) => s.at >= a && s.at < b), 'only when someone is home');
  const due = planDay({ ...evening, printers: [printer(1)], pool: [{ key: 'b', name: 'Short', options: way(1), copies: 3 }, { key: 'a', name: 'Long', options: way(8), due: at(18, '07:00') }] });
  assert.equal(due.steps[0].name, 'Long', 'a deadline goes first'); assert.equal(due.late.length, 0);
  const wait = planDay({ ...evening, printers: [printer(1)], pool: [{ key: 'b', name: 'Mid', options: way(3), due: at(18, '23:59') }, { key: 'a', name: 'Long', options: way(8) }], now: at(17, '22:00') });
  assert.deepEqual(wait.steps.map(s => [s.name, s.late]), [['Long', false], ['Mid', false]], 'the long one gets the night when the other can wait');
});
test('the plan waits for cheap power only when nothing is lost by it, and says what to load', () => {
  const cheap = { is: t => { const h = local(TZ, t).h; return h < 6; }, next: () => at(18, '00:00') }, one = (h, c = cheap) => planDay({ ...evening, printers: [printer(1)], pool: [{ key: 'a', name: 'A', options: way(h) }], cheap: c }).steps[0];
  assert.equal(one(6).hold, true); assert.equal(one(6).from, at(18, '00:00')); assert.equal(one(1).hold, false, 'done while you are there'); assert.equal(one(12).hold, false, 'that would miss the morning');
  const load = planDay({ ...evening, printers: [printer(1), printer(2, { types: ['PETG'], open: false })], pool: [{ key: 'a', name: 'A', options: way(2, ['PETG'], [1, 2]) }, { key: 'b', name: 'B', options: way(2, ['ABS']) }, { key: 'c', name: 'C', options: way(1, ['PLA'], [2]) }], have: t => t === 'PETG' });
  assert.deepEqual(load.steps.map(s => [s.name, s.load]), [['A', ['PETG']]]); assert.match(load.lost.find(x => x.name === 'B').why, /no ABS/); assert.match(load.lost.find(x => x.name === 'C').why, /no printer that is on/);
});
test('the plan from the real queue, its hours, and the reminder before you go', async () => {
  const now = at(17, '22:35'); m.saveSpool({ name: 'Black PETG', material: 'PETG', color: '#111111', total: 1000, remaining: 400 });
  assert.equal((await call('POST', '/api/day', { on: true, sleep: '25:00' })).status, 400); assert.equal((await call('POST', '/api/day', { on: true, tz: 'Moon/Base' })).status, 400);
  assert.equal((await call('POST', '/api/day', { on: true, remind: true, tz: TZ, work: [1, 2, 3, 4, 5], back: '18:00', sleep: '23:00' })).status, 200);
  m.remindDay(now); assert.equal(alerts.length, 0, 'nothing to start, nothing to say');
  m.addWaiting({ fileId: bracket, plate: 1, copies: 2 });
  const d = m.dayPlan(now); assert.equal(d.steps[0].printer, X1); assert.equal(d.steps[0].waiting, m.workshopView().waiting[0].id); assert.equal(d.steps[0].ready, true); assert.equal(d.steps.length, 2);
  m.remindDay(now); m.remindDay(now + 60000); assert.equal(alerts.length, 1, 'once an evening'); assert.match(alerts[0].body, /X1C: start Shelf bracket/);
  m.dayTold = 0; m.remindDay(at(17, '21:00')); assert.equal(alerts.length, 1, 'not two hours early');
  put(X1, { online: true, state: 'finished', jobName: 'Vase.gcode.3mf', slots: slots('PETG') }); assert.equal(m.dayPlan(now).steps[0].clear, 'Vase'); put(X1, { online: false, state: 'offline' }); assert.equal(m.dayPlan(now).lost[0].name, 'Shelf bracket'); put(X1, idle('PLA', 'PETG'));
  assert.equal((await call('GET', '/api/day')).status, 200); assert.equal((await call('POST', '/api/day', {}, web)).status, 401);
  m.db.run('DELETE FROM waiting'); await call('POST', '/api/day', { on: false });
});

// ---- leftovers
test('leftovers: the mix that uses the most of a spool, never more than is on it', () => {
  const o = (name, grams, type = 'PLA', color = '#FFFFFF') => ({ file: name, plate: 1, name, type, color, grams }), spool = r => ({ remaining: r, material: 'PLA', color: '#FFFFFF' });
  const u = useUp(spool(125), [o('Clip', 18), o('Hook', 44.2), o('Vase', 300), o('Ring', 25, 'PETG')]);
  assert.equal(u.room, 119); assert.equal(u.used, 117); assert.deepEqual(u.mix.map(x => [x.name, x.n]).sort(), [['Clip', 4], ['Hook', 1]]); assert.deepEqual(u.one.map(x => x.name), ['Hook', 'Clip']);
  assert.equal(useUp(spool(125), [o('Plate', 110), o('Tiny', 2)]).mix[0].name, 'Plate'); assert.equal(useUp(spool(125), [o('Plate', 110), o('Tiny', 2)]).mix.length, 1, 'two more grams are not worth another print');
  assert.deepEqual(useUp(spool(2), [o('Tiny', 2)]).mix, []); assert.equal(usable(0), 0);
  for (let r = 10; r < 250; r += 7) assert.ok(useUp(spool(r), [o('A', 11.3), o('B', 17.8), o('C', 40.1)]).mix.reduce((a, x) => a + x.n * x.grams, 0) <= r, `${r} g`);
});

// ---- the check before a print, and the best printer
test('odds lean on little history, and a risk is named only when there is a reason', () => {
  const now = Date.now(), r = (p, s, type, n = 'Other', why = '', d = 3600) => ({ p, s, t: now - DAY, m: [[type, 10]], n, r: why, d }), many = (k, ...a) => Array.from({ length: k }, () => r(...a));
  assert.equal(oddsOf([], { printer: 1, mats: ['PLA'] }, now).rate, 92); assert.ok(oddsOf([r(1, 'failed', 'PLA')], { printer: 1, mats: ['PLA'] }, now).rate > 70, 'one failure is not a pattern');
  const rows = [...many(30, 1, 'done', 'PLA'), ...many(4, 1, 'done', 'ABS'), ...many(6, 1, 'failed', 'ABS', 'Case', 'Came off the bed'), ...many(10, 2, 'done', 'ABS')], names = new Map([[1, 'One'], [2, 'Two']]);
  assert.ok(oddsOf(rows, { printer: 1, mats: ['ABS'] }, now).rate < 65); assert.ok(oddsOf(rows, { printer: 2, mats: ['ABS'] }, now).rate > 85);
  const boat = [...rows, ...many(6, 1, 'failed', 'PLA', 'Boat'), ...many(6, 1, 'done', 'PLA', 'Boat')], rate = (printer, file) => oddsOf(boat, { printer, mats: ['PLA'], file }, now).rate;
  assert.ok(rate(2, 'Boat') < 75, 'a file that fails elsewhere is a risk here too'); assert.ok(rate(2, 'Other') > 85);
  const bad = risksOf(rows, { printer: 1, mats: ['ABS'], file: 'New' }, names, now); assert.match(bad[0].title, /^ABS on One fails more often/); assert.match(bad[0].advice, /dish soap/);
  assert.deepEqual(risksOf(rows, { printer: 1, mats: ['PLA'], file: 'New' }, names, now), []); assert.deepEqual(risksOf(rows, { printer: 2, mats: ['ABS'], file: 'New' }, names, now), []);
  const twice = risksOf([r(1, 'failed', 'PLA', 'Boat', 'Spaghetti'), r(1, 'failed', 'PLA', 'Boat', 'Spaghetti')], { printer: 1, mats: ['PLA'], file: 'Boat' }, names, now); assert.match(twice[0].title, /failed the last 2 times on One/); assert.match(twice[0].advice, /brim/);
});
test('printers side by side: the same thing sliced for two, the rest says it is not sliced', async () => {
  let a = (await call('GET', `/api/files/${bracket}/printers?plate=1`)).body;
  assert.equal(a.best, H2); assert.match(a.why, /done soonest/i); assert.deepEqual(a.printers.map(p => [p.name, p.ok]), [['H2C', true], ['X1C', true], ['Snap', false]]); assert.equal(a.printers[0].other, true); assert.equal(a.printers[0].seconds, 5400);
  const ids = [1, 2, 3, 4, 5, 6, 7].map(() => ended(H2, 'Case', 'failed', 'PETG', 3, { reason: 'Came off the bed' })); for (let i = 0; i < 14; i++) ids.push(ended(X1, 'Case', 'done', 'PETG', 4));
  a = (await call('GET', `/api/files/${bracket}/printers?plate=1`)).body; assert.equal(a.best, X1, 'fails too often on the faster one'); assert.match(a.printers.find(p => p.id === H2).risks[0].title, /more often/); assert.deepEqual(a.printers.find(p => p.id === X1).risks, []);
  for (const id of ids) m.db.run('DELETE FROM jobs WHERE id = ?', id);
  m.saveSpool({ name: 'Old PETG', material: 'PETG', color: '#111111', total: 1000, remaining: 300, printerId: X1, slot: 1 }); const s = m.db.get("SELECT id FROM spools WHERE name = 'Old PETG'").id; m.db.run('UPDATE spools SET dried = ? WHERE id = ?', Date.now() - 60 * DAY, s);
  assert.match(m.adviceFor(bracket, 1).printers.find(p => p.id === X1).risks[0].title, /dried 60 days ago/); m.deleteSpool(s);
  const hook = await sliced('Wall hook X1C.gcode.3mf', 'Bambu Lab X1 Carbon', 'PETG', '#111111', 5, 600), alone = await sliced('H2C.gcode.3mf', 'Bambu Lab H2C', 'PETG', '#111111', 5, 600); await sliced('Wall_hook-H2C.gcode.3mf', 'Bambu Lab H2C', 'PETG', '#111111', 5, 500);
  assert.deepEqual(m.versionsOf(m.file(hook)).map(f => f.name), ['Wall hook X1C.gcode.3mf', 'Wall_hook-H2C.gcode.3mf'], 'the printer in the name does not count'); assert.equal(m.versionsOf(m.file(alone)).length, 1);
  assert.equal((await call('GET', '/api/files/999/printers')).status, 404);
});
test('a waiting print moves to the printer that suits it better', async () => {
  const t = await sliced('Only X1.gcode.3mf', 'Bambu Lab X1 Carbon', 'PLA', '#FFFFFF', 10, 600), j = m.enqueue({ fileId: t, printerId: X1, plate: 1 }), X2 = m.savePrinter({ model: 'x1c', name: 'Second', host: '127.0.0.1', serial: 'x1two', secret: '12345678' }); m.drivers.get(X2).close();
  assert.equal((await call('POST', `/api/jobs/${j}/hand`, { printerId: H2 })).status, 400); assert.equal(m.job(j).printer_id, X1, 'still there');
  const to = (await call('POST', `/api/jobs/${j}/hand`, { printerId: X2 })).body.job; assert.equal(m.job(to).printer_id, X2); assert.equal(m.db.get('SELECT COUNT(*) AS n FROM jobs WHERE id = ?', j).n, 0);
  m.db.run('DELETE FROM jobs WHERE id = ?', to); m.deletePrinter?.(X2) ?? m.db.run('DELETE FROM printers WHERE id = ?', X2);
});

// ---- part passports
test('a passport keeps what a part was made with after the file and the spool are gone', async () => {
  const f = await sliced('Knob.gcode.3mf', 'Bambu Lab X1 Carbon', 'PETG', '#111111', 12, 900, [[1, 'Knob'], [2, 'Knob']]), id = ended(X1, 'Knob', 'done', 'PETG', 1); m.db.run('UPDATE jobs SET file_id = ? WHERE id = ?', f, id);
  m.saveSpool({ name: 'Grip PETG', brand: 'Maker', material: 'PETG', color: '#111111', total: 1000, remaining: 500 }); const s = m.db.get("SELECT id FROM spools WHERE name = 'Grip PETG'").id;
  m.db.run("INSERT INTO uses (at, spool_id, brand, name, material, color, grams, printer_id, job_id) VALUES (?, ?, 'Maker', 'Grip PETG', 'PETG', '#111111', 12, ?, ?)", Date.now(), s, X1, id);
  let p = (await call('GET', `/api/jobs/${id}/passport`)).body; assert.equal(p.file.name, 'Knob.gcode.3mf'); assert.deepEqual(p.filaments.map(x => [x.name, x.grams, x.spool]), [['Grip PETG', 12, s]]); assert.deepEqual(p.objects, ['Knob', 'Knob']); assert.equal(p.printer, 'X1C');
  assert.equal((await call('POST', `/api/jobs/${id}/passport`, {})).status, 200); m.deleteFile(f); m.deleteSpool(s); m.db.run('DELETE FROM uses WHERE job_id = ?', id);
  p = (await call('GET', `/api/jobs/${id}/passport`)).body; assert.equal(p.file, null); assert.equal(p.filaments[0].name, 'Grip PETG'); assert.equal(p.objects.length, 2);
  assert.ok(!JSON.stringify(m.snapshot()).includes('"passport"'), 'not sent to every page all the time'); assert.equal((await call('GET', '/api/jobs/99999/passport')).status, 404); assert.equal((await call('GET', `/api/jobs/${id}/passport`, undefined, web)).status, 401);
  const open = m.enqueue({ fileId: bracket, printerId: X1, plate: 1 }); assert.equal((await call('POST', `/api/jobs/${open}/passport`, {})).status, 409); m.db.run('DELETE FROM jobs WHERE id = ?', open);
});

// ---- questions
test('reads deadlines the way people write them', () => {
  const now = at(16, '15:00'), read = t => { const r = readTime(t, TZ, now); return r && clockOf(r.at); }; // a Wednesday
  for (const [t, want] of [['by friday', '18 23:59'], ['by fri at 5 pm', '18 17:00'], ['tomorrow at 18:30', '17 18:30'], ['tonight', '16 23:59'], ['in 3 days', '19 23:59'], ['by wednesday', '16 23:59'], ['next wednesday', '23 23:59'], ['this weekend', '20 23:59'], ['by 24 dec', '24 23:59'], ['by December 24th', '24 23:59'], ['by 9 am', '17 09:00'], ['by noon tomorrow', '17 12:00'], ['in 2 hours', '16 17:00'], ['the day after tomorrow', '18 23:59']]) assert.equal(read(t), want, t);
  for (const t of ['12 brackets', 'sunny monitor stand', 'a 3 mm nozzle', 'may I print it']) assert.equal(read(t), null, t);
  assert.equal(local(TZ, readTime('by jan 5', TZ, now).at).y, 2027);
});
test('reads what a question is about', () => {
  const printers = [{ id: 7, name: 'X1 Carbon' }, { id: 8, name: 'X1 Carbon 2' }], ask = t => { const { kind, count, words, material, color, printer, by } = readQuestion(t, { tz: TZ, printers, now: at(16, '15:00') }); return [kind, count, words.join(' '), material, color, printer, !!by]; };
  assert.deepEqual(ask('Can I finish 12 brackets in black PETG by Friday?'), ['finish', 12, 'bracket', 'PETG', 'black', 0, true]);
  assert.deepEqual(ask('How much black PETG do I have?'), ['stock', 0, '', 'PETG', 'black', 0, false]);
  assert.deepEqual(ask('When is X1 Carbon 2 done?'), ['free', 0, '', '', '', 8, false]); assert.equal(ask('When is everything done?')[0], 'free');
  assert.equal(ask('What should I start next?')[0], 'next'); assert.deepEqual(ask('Which printer is best for the shelf bracket?').slice(0, 3), ['best', 0, 'shelf bracket']);
  assert.deepEqual(ask('What do two dragons cost?').slice(0, 3), ['cost', 2, 'dragon']); assert.equal(ask('What fails most often?')[0], 'fails'); assert.equal(ask('Tell me a joke')[0], '');
});
test('answers from the real queue and spools, and only asks the AI what it cannot work out', async () => {
  const ask = async (t, now) => (now ? m.askWorkshop(t, { tz: TZ }, now) : (await call('POST', '/api/ask', { text: t, tz: TZ })).body), now = at(16, '15:00');
  let a = await ask('Can I finish 12 brackets in black PETG by Friday?', now); assert.equal(a.yes, true); assert.match(a.title, /^Yes\. 12 × Shelf bracket can be done/); assert.match(a.lines[0], /3 prints of about 2 h 0 min, with 4 on each, on .*X1C/); assert.match(a.lines[1], /take 186 g\. You have 400 g of black PETG/); assert.equal(a.queue.reduce((n, q) => n + q.copies, 0), 3); assert.equal(a.queue.length, 2, 'each printer its own version'); assert.equal(a.queue[0].due, at(18, '23:59'));
  a = await ask('Can I finish 12 brackets by 4 pm?', now); assert.equal(a.yes, false); assert.match(a.title, /^No\. By then you would have 0 of 12/);
  a = await ask('Can I make 40 brackets in black petg by next month? by 30 dec', now); assert.equal(a.yes, false); assert.match(a.title, /not enough black PETG/);
  m.addWaiting({ fileId: bracket, plate: 1, copies: 5 }); a = await ask('How much black PETG do I have?'); assert.match(a.title, /You have 400 g of black PETG, on 1 spool/); assert.match(a.lines[0], /queue will use 310 g, which leaves 90 g/);
  a = await ask('Can I finish 8 brackets by Friday?', now); assert.match(a.lines.join(' '), /not enough for both/); m.db.run('DELETE FROM waiting');
  a = await ask('Can I print 4 brackets in TPU by Friday?', now); assert.match(a.lines.join(' '), /sliced for PETG\. Slice it again for TPU/); assert.equal(a.queue, undefined);
  put(X1, { online: true, state: 'printing', jobName: 'Vase', progress: 50, remaining: 3600, slots: slots('PETG') }); a = await ask('When is X1C done?', now); assert.equal(a.title, 'X1C finishes Vase today at 4:00 PM.'); put(X1, idle('PLA', 'PETG'));
  a = await ask('Which printer is best for the bracket?'); assert.match(a.title, /^H2C for/); a = await ask('What should I start next?'); assert.match(a.title, /Nothing is waiting/);
  a = await ask('What does 1 bracket cost?'); assert.match(a.title, /prices first/); m.savePrefs({ ...m.prefs, price: 20 }); a = await ask('What do 8 brackets cost?'); assert.match(a.title, /8 × Shelf bracket.* cost about \S*2\.\d\d/);
  assert.equal(asked, 0, 'no AI for any of those');
  reply = { kind: 'other', file: '', count: 0, material: '', color: '', by: '', answer: 'Mostly PETG.' }; a = await ask('Tell me what I like to print'); assert.deepEqual([a.title, a.ai, asked], ['Mostly PETG.', true, 1]);
  reply = { kind: 'finish', file: 'Shelf bracket.gcode.3mf', count: 4, material: '', color: '', by: '2026-12-18T17:00', answer: 'made up' }; a = await ask('Would a set of those L shaped things be there when Sam visits', now); assert.equal(asked, 2); assert.equal(a.yes, true); assert.ok(!JSON.stringify(a).includes('made up'), 'the app does the sums');
  reply = { kind: 'finish', file: 'Nothing.gcode', count: 4, material: '', color: '', by: '', answer: '' }; a = await ask('Can I print 3 unicorns by Friday?'); assert.match(a.title, /No file here matches "unicorn"/);
  assert.equal((await call('POST', '/api/ask', { text: '' })).status, 400); assert.equal((await call('POST', '/api/ask', { text: 'hello there' }, web)).status, 401);
});
