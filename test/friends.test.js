// Friends' links: asking from the print menu or with a link, your answer, the queue, and what a friend may see.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { modelLink } from '../lib/friends.js';

test('a friend asks with their link, you approve, and they follow it to the end', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-friends-')), m = new Manager({ dataDir: dir }), alerts = [];
  m.on('alert', (...a) => alerts.push(a));
  const app = createApp(m, { post: async () => ({ ok: true }) });
  await new Promise(r => app.web.listen(0, '127.0.0.1', r));
  t.after(() => { app.web.close(); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const web = `http://127.0.0.1:${app.web.address().port}`;
  const call = async (method, url, body, head = true) => { const r = await fetch(web + url, { method, headers: head ? { 'X-Print-Bench': '1' } : {}, body: body && JSON.stringify(body) }); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() }; };

  const g = path.join(dir, 'in.gcode'); fs.writeFileSync(g, ';FLAVOR:Klipper\n;TIME:600\n;Filament used: 0.5m\nG28\n');
  const a = { id: await m.addFile(g, 'Phone stand.gcode') }, b2 = path.join(dir, 'in2.gcode'); fs.writeFileSync(b2, ';TIME:60\nG28\n');
  const other = { id: await m.addFile(b2, 'Secret part.gcode') };
  m.offerFile(a.id, true);
  const { link } = m.addFriend({ name: 'Sam' }), token = link.split('/')[2];
  assert.throws(() => m.addFriend({ name: 'sam' }), /already have a friend/);
  assert.equal(m.friendList()[0].name, 'Sam');
  assert.equal(JSON.stringify(m.friendList()).includes(token), false, 'the link is never kept or sent');

  // Their page and their view: the menu only, nothing of other files.
  const page = await call('GET', link, null, false);
  assert.equal(page.status, 200); assert.match(page.body, /friend\.js/);
  const v = (await call('GET', `/fapi/${token}`)).body;
  assert.deepEqual([v.name, v.menu.map(x => x.name), v.mine], ['Sam', ['Phone stand'], []]);
  assert.equal((await call('GET', `/fapi/${token}/thumb/${other.id}/1`)).status, 404, 'files not on the menu stay hidden');
  assert.equal((await call('POST', `/fapi/${token}/ask`, { fileId: other.id })).status, 404);
  assert.equal((await call('POST', `/fapi/${token}/ask`, { fileId: a.id }, false)).status, 403, 'other websites are blocked');

  // Asking: from the menu, and with a link.
  assert.equal((await call('POST', `/fapi/${token}/ask`, { fileId: a.id, copies: 2, color: 'Blue', note: 'For my desk' })).status, 200);
  assert.deepEqual(alerts.at(-1).slice(0, 3), ['ask', 'Sam asks for a print', 'Phone stand, 2 of them, Blue']);
  assert.equal((await call('POST', `/fapi/${token}/ask`, { link: 'javascript:alert(1)' })).status, 400);
  assert.equal((await call('POST', `/fapi/${token}/ask`, { link: 'https://makerworld.com/en/models/123', text: 'Cable clip' })).status, 200);
  let mine = (await call('GET', `/fapi/${token}`)).body.mine;
  assert.deepEqual(mine.map(x => [x.kind, x.state]).sort(), [['ask', 'waiting'], ['wish', 'waiting']]);
  const snap = m.snapshot();
  assert.equal(snap.asks[0].friend_id, 1); assert.equal(snap.asks[0].note, 'Color: Blue. For my desk');
  assert.equal(snap.wishes[0].text, 'Cable clip');

  // You answer: the menu one in the queue; the link one with the file you sliced for it.
  m.answerAsk(snap.asks[0].id, { yes: true });
  m.answerWish(snap.wishes[0].id, { yes: true, fileId: other.id, plate: 1 });
  mine = (await call('GET', `/fapi/${token}`)).body.mine;
  assert.deepEqual(mine.map(x => x.state), ['queued', 'queued']);
  assert.equal(mine.find(x => x.name === 'Phone stand').ahead, 0);
  assert.equal(m.friendList()[0].open, 0);
  // It reaches a printer and finishes: the job remembers whose it is, and they see the picture.
  m.db.run("INSERT INTO printers (id, name, model, host) VALUES (9, 'U1', 'u1', '0.0.0.0')");
  const job = m.assignWaiting(m.db.get('SELECT id FROM waiting WHERE friend_id = 1 AND copies = 2').id, 9);
  assert.equal(m.db.get('SELECT friend_id FROM jobs WHERE id = ?', job).friend_id, 1);
  m.db.run("UPDATE jobs SET status = 'done', progress = 100, started = ?, ended = ?, film = 1 WHERE id = ?", Date.now() - 1000, Date.now(), job);
  fs.mkdirSync(m.filmDir(job), { recursive: true }); fs.writeFileSync(path.join(m.filmDir(job), 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  mine = (await call('GET', `/fapi/${token}`)).body.mine;
  assert.deepEqual([mine[0].kind, mine[0].state, mine[0].photo], ['job', 'done', true]);
  assert.equal((await call('GET', `/fapi/${token}/photo/${job}`)).status, 200);
  assert.equal(m.friendList()[0].prints, 1);

  // A second friend sees none of Sam's.
  const { link: l2 } = m.addFriend({ name: 'Alex' }), t2 = l2.split('/')[2];
  assert.deepEqual((await call('GET', `/fapi/${t2}`)).body.mine, []);
  assert.equal((await call('GET', `/fapi/${t2}/photo/${job}`)).status, 404);
  // Paused, a new link, removed.
  m.pauseFriend(1, true);
  assert.equal((await call('POST', `/fapi/${token}/ask`, { fileId: a.id })).status, 409);
  m.newFriendLink(1);
  assert.equal((await call('GET', `/fapi/${token}`)).status, 404, 'the old link stops working');
  m.removeFriend(2);
  assert.equal((await call('GET', `/fapi/${t2}`)).status, 404);
  // Guessing links is slowed down.
  for (let i = 0; i < 18; i++) await call('GET', `/fapi/${'x'.repeat(24)}`);
  assert.equal((await call('GET', `/fapi/${'y'.repeat(24)}`)).status, 429);
});

test('only web links are taken as a model', () => {
  assert.equal(modelLink(' https://www.printables.com/model/1 '), 'https://www.printables.com/model/1');
  for (const bad of ['ftp://x.y', 'not a link', 'https://me:pw@x.y']) assert.throws(() => modelLink(bad));
  assert.equal(modelLink(''), '');
});
