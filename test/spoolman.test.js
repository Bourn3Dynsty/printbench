// Spoolman, with a stand-in for its REST API: slots synced by the Bambu tag, new spools added, emptied slots let go, and use sent when a print ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spoolman, SpoolmanClient } from '../lib/spoolman.js';

function fakeSpoolman() {
  const db = { spools: [], filaments: [], vendors: [], fields: [], uses: [], calls: [] };
  let next = 1;
  const get = async (url, o = {}) => {
    const u = new URL(url), m = o.method || 'GET', p = u.pathname.replace('/api/v1', ''), body = o.body ? JSON.parse(o.body) : null;
    db.calls.push(`${m} ${p}`);
    if (db.down) throw new TypeError('fetch failed');
    const ok = v => Response.json(v);
    if (p === '/info') return ok({ version: '0.22.1' });
    if (p === '/spool' && m === 'GET') return ok(db.spools);
    if (p === '/spool' && m === 'POST') { const f = db.filaments.find(x => x.id === body.filament_id); const s = { id: next++, filament: f, ...body, extra: body.extra || {} }; db.spools.push(s); return ok(s); }
    let r;
    if ((r = /^\/spool\/(\d+)$/.exec(p)) && m === 'PATCH') { const s = db.spools.find(x => x.id === +r[1]); Object.assign(s, body); return ok(s); }
    if ((r = /^\/spool\/(\d+)\/use$/.exec(p))) { const s = db.spools.find(x => x.id === +r[1]); s.remaining_weight -= body.use_weight; db.uses.push([s.id, body.use_weight]); return ok(s); }
    if (p === '/field/spool') return ok(db.fields);
    if (p === '/field/spool/tag') { db.fields.push({ key: 'tag', ...body }); return ok(db.fields); }
    if (p === '/vendor' && m === 'GET') return ok(db.vendors);
    if (p === '/vendor') { const v = { id: next++, ...body }; db.vendors.push(v); return ok(v); }
    if (p === '/filament' && m === 'GET') return ok(db.filaments.filter(f => f.vendor.id === +u.searchParams.get('vendor.id')));
    if (p === '/filament') { assert.ok(body.density > 0 && body.diameter === 1.75, 'Spoolman needs density and diameter'); const f = { id: next++, ...body, vendor: db.vendors.find(v => v.id === body.vendor_id) }; db.filaments.push(f); return ok(f); }
    return new Response('{}', { status: 404 });
  };
  return { db, get };
}

function rig(slots) {
  const raw = new DatabaseSync(':memory:');
  raw.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE printers (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO printers VALUES (1, 'X1 Carbon')");
  const db = { get: (q, ...a) => raw.prepare(q).get(...a), all: (q, ...a) => raw.prepare(q).all(...a), run: (q, ...a) => raw.prepare(q).run(...a) };
  const status = { online: true, state: 'idle', slots };
  const fake = fakeSpoolman();
  const m = Object.assign(Object.create(spoolman), { db, drivers: new Map([[1, { status }]]), changed() {}, printer: id => { if (id !== 1) throw new Error('no'); return { id: 1, name: 'X1 Carbon' }; }, spoolmanGet: fake.get });
  return { m, status, fake };
}
const UUID = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

test('a Spoolman address is checked, and a key is never shown again', async () => {
  assert.throws(() => new SpoolmanClient({ url: 'nope' }), /address/);
  const { m, fake } = rig([]);
  await m.setSpoolman({ on: true, url: 'http://spoolman.local:7912/', key: 'secret' });
  assert.deepEqual(await m.testSpoolman(), { version: '0.22.1' });
  assert.equal(m.spoolmanView().hasKey, true); assert.equal(JSON.stringify(m.spoolmanView()).includes('secret'), false);
  fake.db.down = true; await assert.rejects(m.setSpoolman({ url: 'http://other:1' }), /can't be reached/);
});

test('slots: Bambu spools found by tag or added, weights from the AMS, emptied slots let go, use sent at the end', async () => {
  const slots = [{ id: 0, label: 'A1', type: 'PLA', name: 'PLA Basic', color: '#FF0000', remain: 80, uuid: UUID, size: 1000 }, { id: 1, label: 'A2', type: 'PETG', name: '', color: '#00FF00', remain: null }];
  const { m, status, fake } = rig(slots);
  await m.setSpoolman({ on: true, url: 'http://spoolman.local:7912', auto: false });
  let r = await m.syncSpoolman();
  assert.equal(r.added, 1); assert.equal(r.skipped.length, 1); assert.match(r.skipped[0].why, /Not a Bambu Lab spool/);
  const s = fake.db.spools[0];
  assert.deepEqual([s.location, s.remaining_weight, s.initial_weight, JSON.parse(s.extra.tag), s.filament.vendor.name, s.filament.color_hex], ['X1 Carbon - AMS A Slot 1', 800, 1000, UUID, 'Bambu Lab', 'FF0000']);
  assert.equal(fake.db.fields[0].key, 'tag', 'the tag field is made for Spoolman');
  // Found again by its tag; a weight inside the printer's 1% step is kept.
  s.remaining_weight = 805; slots[0].remain = 80; r = await m.syncSpoolman(); assert.equal(r.added, 0); assert.equal(s.remaining_weight, 805);
  slots[0].remain = 60; await m.syncSpoolman(); assert.equal(s.remaining_weight, 600);
  await m.setSpoolman({ keepWeight: true }); slots[0].remain = 40; await m.syncSpoolman(); assert.equal(s.remaining_weight, 600, 'kept');
  // A spool of your own in A2, by hand.
  fake.db.spools.push({ id: 99, filament: { name: 'Galaxy', material: 'PETG', vendor: { name: 'Polymaker' } }, initial_weight: 1000, remaining_weight: 500, extra: {} });
  await m.assignSpoolman(1, 1, 99); assert.equal(fake.db.spools[1].location, 'X1 Carbon - AMS A Slot 2');
  // Use when a print ends: each filament off the spool in its slot. A stopped print only if that is on.
  await m.spoolmanUse({ printer_id: 1 }, [{ slot: 0, grams: 12.5 }, { slot: 1, grams: 3 }, { slot: 3, grams: 9 }], 'done');
  assert.deepEqual(fake.db.uses, [[s.id, 12.5], [99, 3]]);
  await m.setSpoolman({ partial: false }); await m.spoolmanUse({ printer_id: 1 }, [{ slot: 0, grams: 5 }], 'failed'); assert.equal(fake.db.uses.length, 2);
  fake.db.down = true; await m.setSpoolman({ partial: true }).catch(() => {}); fake.db.down = false; await m.setSpoolman({ partial: true });
  fake.db.down = true; await m.spoolmanUse({ printer_id: 1, name: 'Hook' }, [{ slot: 0, grams: 5 }], 'done'); fake.db.down = false;
  assert.match(m.spoolmanView().state.last.errors[0], /Not sent to Spoolman for "Hook"/);
  // Emptied: not while printing, then the spool is let go.
  slots[0] = { id: 0, label: 'A1', type: '', color: null, remain: null };
  status.state = 'printing'; await m.syncSpoolman(); assert.equal(s.location, 'X1 Carbon - AMS A Slot 1');
  status.state = 'idle'; await m.syncSpoolman(); assert.equal(s.location, ''); assert.equal(m.smConf().slots['1:0'], undefined);
});

test('with adding by itself off, a new Bambu spool waits to be added by hand', async () => {
  const { m, fake } = rig([{ id: 0, label: 'A1', type: 'PLA', name: 'PLA Matte', color: '#000000', remain: 100, uuid: UUID, size: 500 }]);
  await m.setSpoolman({ on: true, url: 'http://spoolman.local:7912', auto: false, addUnknown: false });
  const r = await m.syncSpoolman();
  assert.equal(fake.db.spools.length, 0); assert.equal(r.skipped[0].add, true);
  await m.addToSpoolman(1, 0);
  assert.deepEqual([fake.db.spools[0].initial_weight, fake.db.spools[0].remaining_weight], [500, 500]);
  assert.equal((await m.syncSpoolman()).added, 0, 'not added twice');
});

test('a Bambu spool reports its own number and size; a spool without a tag reports none', async () => {
  const { readSlots } = await import('../lib/drivers/bambu.js');
  const tray = (id, more) => ({ id: String(id), tray_type: 'PLA', tray_color: 'FF0000FF', remain: 50, ...more });
  const slots = readSlots({ gcode_state: 'IDLE', ams: { tray_now: '255', ams: [{ id: '0', tray: [tray(0, { tag_uid: '1234ABCD00000100', tray_uuid: UUID.toLowerCase(), tray_weight: '1000' }), tray(1, { tag_uid: '0000000000000000', tray_uuid: '00000000000000000000000000000000' })] }] } }, 'x1c');
  assert.deepEqual([slots[0].uuid, slots[0].size], [UUID, 1000]);
  assert.equal(slots[1].uuid, undefined);
});
