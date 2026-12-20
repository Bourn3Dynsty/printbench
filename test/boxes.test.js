// Adding filament from a closed box: the barcode list, Code 128, labels read by Claude, and spools that are still sealed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale } from '../lib/access.js';
import { inList } from '../lib/boxes.js';
import { readGray, SIGNS, checks } from '../public/barcode.js';
import { onBox } from '../public/viewfinder.js';

const HOUR = 36e5, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-boxes-'));
let m, app, base, X1, asked = [], answer = {};
const call = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Print-Bench': '1' }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(500)]);
before(async () => {
  m = new Manager({ dataDir: path.join(dir, 'data'), driverOptions: { bambu: { mqttPort: 1, ftpPort: 1, rtspPort: 1 } } });
  m.askAi = async q => { asked.push(q); return { data: answer, cost: 0.01 }; };
  app = createApp(m, { tailscale: new Tailscale(1, async () => '{}') });
  await new Promise(r => app.local.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.local.address().port}`;
  X1 = m.savePrinter({ model: 'x1c', name: 'X1C', host: '127.0.0.1', serial: 'x1box', secret: '12345678' }); m.drivers.get(X1).close();
  Object.defineProperty(m.drivers.get(X1), 'status', { get: () => ({ online: true, state: 'idle', slots: [{ id: 0, label: 'Slot 1', type: '', color: '' }] }), set() {}, configurable: true });
});
after(async () => { app.local.closeAllConnections(); app.local.close(); m.close(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

/** A picture of a Code 128, like the one for shop barcodes in nine.test.js. */
function photo(text, { scale = 3, blur = 1, noise = 14, turn = 0, spoil = false } = {}) {
  const digits = /^(\d\d)+$/.test(text), vals = digits ? [105, ...text.match(/../g).map(Number)] : [104, ...[...text].map(c => c.charCodeAt(0) - 32)];
  vals.push((vals.reduce((a, x, i) => a + x * (i || 1), 0) + (spoil ? 1 : 0)) % 103); const bars = [...vals.flatMap(v => SIGNS[v]), 2, 3, 3, 1, 1, 1, 2], wide = bars.reduce((a, b) => a + b) * scale, w = Math.round(wide + 120), h = 110;
  const line = new Float32Array(w).fill(225); let x = 60, dark = true, seed = 5; for (const b of bars) { if (dark) for (let i = 0; i < b * scale; i++) line[Math.round(x + i)] = 35; x += b * scale; dark = !dark; }
  const soft = line.map((_, i) => { let s = 0, n = 0; for (let k = -blur; k <= blur; k++) if (line[i + k] !== undefined) { s += line[i + k]; n++; } return s / n; });
  const g = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { seed = (seed * 16807) % 2147483647; g[y * w + i] = Math.max(0, Math.min(255, soft[i] * (1 - 0.4 * i / w) + seed % noise - noise / 2)); }
  return [turn ? g.reverse() : g, w, h];
}
test('Code 128 is read from a photo, but never made up', () => {
  for (const code of ['921128098885', '921072925240', '1430064', 'A00-K0-1.75']) for (const turn of [0, 180]) { const more = new Map(); assert.equal(readGray(...photo(code, { turn }), more), '', 'no shop barcode'); assert.deepEqual([...more.keys()], [code], `${code} turned ${turn}`); assert.ok(more.get(code) > 1); }
  const more = new Map(); readGray(...photo('921128098885', { spoil: true }), more); assert.equal(more.size, 0, 'the checksum has to fit');
  let seed = 9; const mess = new Uint8Array(900 * 90).map(() => (seed = (seed * 16807) % 2147483647) % 255); readGray(mess, 900, 90, more); assert.equal(more.size, 0);
});
test('the live scanner passes over batch numbers', () => {
  for (const c of ['921128098885', '0921128098885', '1430064']) assert.ok(onBox(c), c);
  for (const c of ['A00-K0-1.75', '20260113', 'DB41A9C0FF', '12345678901234567890']) assert.ok(!onBox(c), c);
  assert.ok(onBox('ab-1234', ['AB1234']), 'one you saved yourself');
});
test('the list that comes along is sound, and knows boxes nobody scanned', async () => {
  const rows = JSON.parse(fs.readFileSync(new URL('../lib/boxes.json', import.meta.url), 'utf8')); assert.ok(rows.length > 900);
  for (const [code, brand, name, material, hex, total] of rows) assert.ok(/^(\d{7}|\d{13}|[CFP][A-Z]\d{5}(\d{2})?)$/.test(code) && (/^([A-Z]|\d{7}$)/.test(code) || code.startsWith('09') || checks(code)) && ['Bambu Lab', 'Polymaker', 'MarsWork'].includes(brand) && name && material && /^([0-9A-F]{6})?$/.test(hex) && total > 0, `${code} ${name}`);
  const of = async c => (await call('GET', `/api/boxes?code=${encodeURIComponent(c)}`)).body;
  let r = await of('6975337030041'); assert.deepEqual([r.list.length, r.list[0].name, r.list[0].material, r.list[0].total], [1, 'Bambu Lab PLA Matte Ivory White', 'PLA', 1000]);
  r = await of('6938936710158'); assert.equal(r.list[0].name, 'Polymaker PolyLite ABS Black'); assert.equal((await of('921128098885')).list[0].material, 'ABS', 'twelve digits too');
  r = await of('6975337000006'); assert.deepEqual([r.list, r.maker], [[], 'Bambu Lab'], 'new, but the maker is clear'); assert.equal((await of('0850069227999')).maker, 'MarsWork'); assert.equal((await of('4006381333931')).maker, '');
});
test('a label is read, its barcode wins when the list has it, and nonsense is refused', async () => {
  const read = async a => { answer = { readable: true, brand: '', product: '', material: '', color: '', hex: '', grams: 0, refill: false, barcode: '', sure: 'high', ...a }; return call('POST', '/api/boxes/read', jpeg); };
  let r = (await read({ brand: 'MARSWORK', product: 'PLA Matte', material: 'PLA', color: 'Apple Green', hex: '#00FF00', grams: 1000, barcode: '0 850069 22799 9' })).body; const row = inList('MarsWork', 'PLA', 'PLA Matte', 'Apple Green').row;
  assert.deepEqual([r.from, r.code, r.sure, r.list[0].name, r.list[0].brand, r.list[0].color, r.list[0].empty], ['label', '0850069227999', 'high', 'MarsWork PLA Matte Apple Green', 'MarsWork', `#${row[1]}`, row[2][0][1]]); assert.match(row[0], /Matte/);
  r = (await read({ brand: 'Wrong', product: 'PLA', material: 'PLA', barcode: '6938936710158' })).body; assert.deepEqual([r.from, r.list[0].name], ['list', 'Polymaker PolyLite ABS Black']);
  r = (await read({ brand: 'Nobody', product: 'Super PETG', material: 'PETG', color: 'Moss', hex: 'javascript:', grams: 9e9, refill: true, barcode: 'x' })).body; assert.deepEqual([r.code, r.list[0].total, r.list[0].empty], ['', 1000, 0]); assert.match(r.list[0].color, /^#[0-9A-F]{6}$/i);
  assert.equal(inList('Bambu Lab', 'PLA', 'PLA Silk', 'Nonexistent color'), null);
  assert.equal((await read({ readable: false })).status, 400); const n = asked.length; assert.equal((await call('POST', '/api/boxes/read', Buffer.from('not a picture'))).status, 400); assert.equal(asked.length, n, 'not sent'); assert.equal(m.db.get('SELECT COUNT(*) AS n FROM spools').n, 0, 'nothing is added by reading');
});
test('a sealed spool does not get damp until it is opened', async () => {
  const f = { ...m.boxOf('6975337030041').list[0], remaining: 1000, count: 2, sealed: true }; assert.equal((await call('POST', '/api/spools', f)).status, 200);
  const [a, b] = m.db.all('SELECT * FROM spools ORDER BY id'), now = Date.now(), air = id => Math.round(m.db.get('SELECT air FROM spools WHERE id = ?', id).air); assert.deepEqual([a.sealed, b.sealed], [1, 1]);
  m.ageSpools(now); m.ageSpools(now + 10 * HOUR); assert.deepEqual([air(a.id), air(b.id)], [0, 0]);
  m.saveSpool({ ...a, total: a.total, note: 'x' }, a.id); assert.equal(m.db.get('SELECT sealed FROM spools WHERE id = ?', a.id).sealed, 1, 'editing does not open it');
  await call('POST', `/api/spools/${a.id}/opened`, {}); m.placeSpool(b.id, { printerId: X1, slot: 0 });
  m.ageSpools(now + 10 * HOUR); m.ageSpools(now + 20 * HOUR); assert.ok(air(a.id) >= 10 && air(b.id) >= 5); assert.equal(m.db.get('SELECT sealed FROM spools WHERE id = ?', b.id).sealed, 0, 'a printer has it, so it was opened');
  await call('POST', '/api/spools', { ...f, count: 1, printerId: X1, slot: 0 }); assert.equal(m.db.get('SELECT sealed FROM spools ORDER BY id DESC').sealed, 0, 'straight into a printer is not sealed');
});
test('Polymaker is found by its article number too, and what the list lacks is asked of their shop', async () => {
  const of = async c => (await call('GET', `/api/boxes?code=${encodeURIComponent(c)}`)).body;
  let r = await of('pa02054'); assert.deepEqual([r.list.length, r.list[0].name, r.list[0].material], [1, 'Polymaker PolyLite PLA Magenta', 'PLA']);
  assert.equal((await of('6938936719250')).list[0].name, 'Polymaker ABS Max Black', 'a box that was unknown before'); assert.match((await of('6938936716839')).list[0].name, /Basic PLA Black/);
  assert.ok(onBox('PA02054') && onBox('CA19006') && onBox('PM1020006') && !onBox('PA0205') && !onBox('XA02054'), 'the live scanner takes them');
  const many = (await call('GET', '/api/boxes/articles')).body; assert.ok(many.length > 700 && many.includes('PA02054') && many.every(c => /^[A-Z]{2}\d+$/.test(c)));
  const was = m.catalog.get, urls = []; let up = true;
  m.catalog.get = async url => { urls.push(url); if (!up) throw new Error('offline'); return { ok: true, status: 200, json: async () => (url.includes('/search/') ? { resources: { results: { products: [{ handle: 'new-pla' }] } } } : { title: 'Panchroma\u2122 New PLA', type: 'Panchroma Filament', variants: [{ title: 'Black / 2.85mm / 1kg', sku: 'CA99998', barcode: '1' }, { title: 'Teal / Refill / 1kg', sku: 'CA99999', barcode: '6938936799993' }] }) }; };
  try {
    r = await of('CA99999'); assert.deepEqual([r.list[0].name, r.list[0].material, r.list[0].total, r.list[0].empty], ['Polymaker Panchroma New PLA Teal', 'PLA', 1000, 0]); assert.ok(urls.every(u => u.startsWith('https://us.polymaker.com/')));
    const n = urls.length; await of('CA99999'); assert.equal(urls.length, n, 'asked only once'); await of('4006381333931'); assert.equal(urls.length, n, 'other makers are not asked about there');
    assert.deepEqual((await of('CA99998')).list, [], 'no 2.85 mm'); up = false; r = await of('CA88888'); assert.deepEqual([r.list, r.maker], [[], 'Polymaker'], 'without internet it just is not known');
  } finally { m.catalog.get = was; }
});
test('a spool named after its maker gets the brand', () => {
  for (const [name, brand] of [['Polymaker PLA', 'Polymaker'], ['Bambu Cyan TPU 75A', 'Bambu Lab'], ['PLA Black', '']]) { const id = m.saveSpool({ name, material: 'PLA', color: '#111111', total: 1000, remaining: 1000 }); const s = m.db.get("SELECT * FROM spools WHERE name = ? ORDER BY id DESC", name); assert.equal(s.brand, brand, name); }
});
test('a file sliced without a picture shows the one of its model', () => {
  const png = Buffer.alloc(200); png.writeUInt32BE(0x89504e47, 0); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(64, 16); png.writeUInt32BE(64, 20);
  const shape = Number(m.db.run("INSERT INTO shapes (name, size, added) VALUES ('a.stl', 1, 1)").lastInsertRowid), add = n => Number(m.db.run('INSERT INTO files (name, size, added, meta) VALUES (?, 1, 1, ?)', 'a.gcode', JSON.stringify({ plates: Array.from({ length: n }, (_, i) => ({ index: i + 1, filaments: [] })) })).lastInsertRowid);
  const one = add(1), two = add(2); m.noteMade(one, shape, {}, []); m.noteMade(two, shape, {}, []); assert.ok(!fs.existsSync(m.thumbPath(one, 1)));
  fs.mkdirSync(path.join(m.dir, 'models'), { recursive: true }); m.pictureShape(shape, png);
  assert.ok(fs.existsSync(m.thumbPath(one, 1))); assert.ok(!fs.existsSync(m.thumbPath(two, 1)), 'not for several plates');
});
