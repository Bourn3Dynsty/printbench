// The spool list follows what the printers say is loaded.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { fits, colorGap } from '../lib/loaded.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-loaded-'));
const m = new Manager({ dataDir: dir, driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1load', secret: '12345678' });
const H2 = m.savePrinter({ model: 'h2c', name: 'H2C', host: '127.0.0.1', serial: 'h2load', secret: '12345678' });
const U1 = m.savePrinter({ model: 'u1', name: 'U1', host: '127.0.0.1' });
const add = (name, material, color, more = {}) => { m.saveSpool({ name, material, color, total: 1000, remaining: 1000, ...more }); return m.db.get('SELECT * FROM spools ORDER BY id DESC LIMIT 1').id; };
const at = id => { const s = m.db.get('SELECT printer_id, slot, tag FROM spools WHERE id = ?', id); return [s.printer_id, s.slot]; };
const tagOf = id => m.db.get('SELECT tag FROM spools WHERE id = ?', id).tag;
const slot = (id, type, color, more = {}) => ({ id, label: `A${id + 1}`, type, color, name: '', remain: null, loaded: false, ...more });
let clock = 1e6;
/** The same report for long enough that it counts. */
const report = (pid, slots) => { const st = { online: true, state: 'idle', slots }; m.slotWatch(pid, st, clock); clock += 20000; m.slotWatch(pid, st, clock); clock += 1000; };

const UUID = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

test('colors and materials that fit', () => {
  assert.ok(fits({ material: 'PLA Matte', color: '#000000' }, { type: 'PLA', color: '#101010' }));
  assert.ok(!fits({ material: 'PETG', color: '#000000' }, { type: 'PLA', color: '#000000' }));
  assert.ok(!fits({ material: 'PLA', color: '#FF0000' }, { type: 'PLA', color: '#0000FF' }));
  assert.equal(colorGap('#000000', 'nope'), Infinity);
});

test('a tagged Bambu Lab spool is known by its tag wherever it goes', () => {
  const green = add('PLA Basic Green', 'PLA', '#00AE42');
  report(X1, [slot(0, 'PLA', '#00AE42', { uuid: UUID, tagged: true })]);
  assert.deepEqual(at(green), [X1, 0], 'taken from the shelf');
  assert.equal(tagOf(green), UUID);
  // Moved by hand to the H2C: found there by its tag, and the X1C slot is empty.
  report(X1, [slot(0, '', null)]);
  assert.deepEqual(at(green), [null, null]);
  report(H2, [slot(5, 'PLA', '#00AE42', { uuid: UUID, tagged: true })]);
  assert.deepEqual(at(green), [H2, 5]);
  // A second spool of the same color is a different spool with its own tag: not this one.
  const other = 'FFFF0000000000000000000000000001';
  report(X1, [slot(0, 'PLA', '#00AE42', { uuid: other, tagged: true })]);
  assert.deepEqual(at(green), [H2, 5]);
  assert.ok(m.swapView().some(x => /PLA Basic Green is in H2C A6/.test(x.text)));
});

test('other spools are matched by material and color, and swaps are followed', () => {
  const red = add('Generic PLA Red', 'PLA', '#E02020'), red2 = add('Generic PLA Red', 'PLA', '#E02020', { remaining: 400 }), blue = add('PETG Blue', 'PETG', '#2040D0');
  report(U1, [slot(0, 'PLA', '#E52222'), slot(1, '', null)]);
  assert.deepEqual(at(red2), [U1, 0], 'the opened one first');
  assert.deepEqual(at(red), [null, null]);
  // Swapped for the blue PETG.
  report(U1, [slot(0, 'PETG', '#2242D2'), slot(1, '', null)]);
  assert.deepEqual(at(blue), [U1, 0]); assert.deepEqual(at(red2), [null, null]);
  // Taken out.
  report(U1, [slot(0, '', null), slot(1, '', null)]);
  assert.deepEqual(at(blue), [null, null]);
  assert.match(m.snapshot().swaps[0].text, /PETG Blue was taken out of U1 A1/);
});

test('a spool you placed yourself stays where you put it until the printer reports a change', () => {
  const black = add('Silk Black', 'PLA', '#202020', { printerId: U1, slot: 2 });
  const fresh = new Manager({ dataDir: dir, driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 }, moonraker: { port: 1, pollMs: 60000 } } });
  try {
    // Just started, and the printer describes it as orange: left alone.
    const st = { online: true, state: 'idle', slots: [slot(2, 'PLA', '#FF8000')] };
    fresh.slotWatch(U1, st, 0); fresh.slotWatch(U1, st, 20000);
    assert.deepEqual(at(black), [U1, 2]);
    // A short flicker is not a change.
    fresh.slotWatch(U1, { ...st, slots: [slot(2, '', null)] }, 21000);
    fresh.slotWatch(U1, st, 22000); fresh.slotWatch(U1, st, 60000);
    assert.deepEqual(at(black), [U1, 2]);
  } finally { fresh.close(); }
});

test('it can be turned off', () => {
  const white = add('PLA White', 'PLA', '#FFFFFF');
  m.setFollow(false);
  report(X1, [slot(1, 'PLA', '#FAFAFA')]);
  assert.deepEqual(at(white), [null, null]);
  m.setFollow(true);
  report(X1, [slot(1, 'PLA', '#FAFAFA')]);
  assert.deepEqual(at(white), [X1, 1]);
});
