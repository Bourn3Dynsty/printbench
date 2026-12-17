// Spool weight: what you type or weigh, and what prints take off it, however they were started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-weight-'));
// The printers are never reached here: their status is handed in by the test.
const m = new Manager({ dataDir: dir, driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const U1 = m.savePrinter({ model: 'u1', name: 'U1', host: '127.0.0.1' });
const X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1weigh', secret: '12345678' });
const spool = (pid, slot, more = {}) => { m.saveSpool({ name: `S${pid}-${slot}`, material: 'PLA', color: '#ff0000', total: 1000, remaining: 800, empty: 180, printerId: pid, slot, ...more }); return m.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = ?', pid, slot); };
const left = id => m.db.get('SELECT remaining FROM spools WHERE id = ?', id).remaining;
const slots = (n, loaded = -1) => Array.from({ length: n }, (_, i) => ({ id: i, label: `Head ${i + 1}`, type: 'PLA', color: '#FF0000', remain: null, loaded: i === loaded }));
const u1 = (state, progress, tool, grams = 100) => ({ online: true, state, jobName: 'outside.gcode', progress, tool, slots: slots(4), fileUse: { grams, type: 'PLA' } });

test('a U1 print started elsewhere takes its weight off the heads that printed it', () => {
  const a = spool(U1, 0), b = spool(U1, 1);
  m.track(U1, u1('printing', 0, 0));
  const j = m.db.get("SELECT * FROM jobs WHERE printer_id = ? AND status = 'printing'", U1);
  assert.equal(j.grams, 100);
  for (let p = 1; p <= 50; p++) m.track(U1, u1('printing', p, p <= 25 ? 0 : 1)); // half the print on each head
  // Shown going down while it prints.
  const live = Object.fromEntries(m.snapshot().spools.filter(s => s.using).map(s => [s.id, s.using]));
  assert.deepEqual(live, { [a.id]: 25, [b.id]: 25 });
  for (let p = 51; p <= 100; p++) m.track(U1, u1('printing', p, 1));
  m.track(U1, u1('finished', 100, 1));
  assert.equal(m.db.get('SELECT status FROM jobs WHERE id = ?', j.id).status, 'done');
  assert.equal(left(a.id), 775); assert.equal(left(b.id), 725);
  assert.equal(m.db.get('SELECT SUM(grams) g FROM uses WHERE job_id = ?', j.id).g, 100, 'kept for statistics too');
  assert.equal(m.snapshot().spools.find(s => s.id === a.id).using, undefined, 'nothing in use once it ended');
});

test('weighing a spool sets what is left, also while it prints', () => {
  const a = m.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = 0', U1);
  m.weighSpool(a.id, 680, 180);
  assert.equal(left(a.id), 500);
  assert.throws(() => m.weighSpool(a.id, 150, 180), /no more than the empty spool/);
  assert.throws(() => m.weighSpool(a.id, 0), /what the scale shows/);
  // Halfway through a 40 g print: the 20 g used so far comes off at the end, so it is not taken twice.
  m.track(U1, u1('printing', 0, 0, 40));
  for (let p = 1; p <= 50; p++) m.track(U1, u1('printing', p, 0, 40));
  m.weighSpool(a.id, 660); // the empty spool weight is kept from last time
  assert.equal(left(a.id), 500);
  for (let p = 51; p <= 100; p++) m.track(U1, u1('printing', p, 0, 40));
  m.track(U1, u1('finished', 100, 0, 40));
  assert.equal(left(a.id), 460);
});

test('a Bambu Lab spool with a tag: the AMS reading is believed between prints, never during one, and never adds weight', () => {
  const s = spool(X1, 0, { remaining: 900 });
  const st = (state, remain, extra = {}) => ({ online: true, state, jobName: '', progress: 0, slots: [{ id: 0, label: 'A1', type: 'PLA', color: '#FF0000', remain, loaded: false, tagged: true, ...extra }] });
  m.amsWeigh(X1, st('printing', 60));
  assert.equal(left(s.id), 900, 'not during a print');
  m.amsWeigh(X1, st('idle', 89));
  assert.equal(left(s.id), 900, '89% rounded down agrees with 900 g');
  m.amsWeigh(X1, st('idle', 60));
  assert.equal(left(s.id), 605);
  m.amsWeigh(X1, st('idle', 90));
  assert.equal(left(s.id), 605, 'never adds weight back');
  m.amsWeigh(X1, st('idle', 30, { size: 500 }));
  assert.equal(left(s.id), 605, 'a different size of spool is not this one');
  m.amsWeigh(X1, st('idle', 30, { tagged: false }));
  assert.equal(left(s.id), 605, 'without a tag the AMS only guesses');
});
