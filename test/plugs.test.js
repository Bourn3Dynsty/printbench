import test from 'node:test';
import assert from 'node:assert/strict';
import { plugHost, plugUrl, plugRead, plugs } from '../lib/plugs.js';
import { metricsAllowed } from '../lib/metrics.js';

test('plugs: addresses, commands and answers', () => {
  assert.equal(plugHost('http://10.0.0.70/'), '10.0.0.70');
  assert.equal(plugHost('tasmota-x1c.local:8080'), 'tasmota-x1c.local:8080');
  assert.throws(() => plugHost('10.0.0.70/cm?cmnd=Reset'));
  assert.throws(() => plugHost('a b'));
  assert.equal(plugUrl('tasmota', '10.0.0.70', true), 'http://10.0.0.70/cm?cmnd=Power%20On');
  assert.equal(plugUrl('shelly', 'h', false), 'http://h/relay/0?turn=off');
  assert.equal(plugUrl('shelly2', 'h'), 'http://h/rpc/Switch.GetStatus?id=0');
  assert.deepEqual(plugRead('tasmota', { Status: { Power: 1 }, StatusSNS: { ENERGY: { Power: 212 } } }), { on: true, watts: 212 });
  assert.deepEqual(plugRead('shelly', { relays: [{ ison: false }], meters: [{ power: 0 }] }), { on: false, watts: 0 });
  assert.deepEqual(plugRead('shelly2', { output: true, apower: 95.5 }), { on: true, watts: 95.5 });
});

test('plugs: turns off after a print only once cool, never while printing', async () => {
  const calls = [], alerts = [];
  const status = { state: 'printing', bed: { temp: 60 }, nozzles: [{ temp: 220 }] };
  const m = {
    ...plugs, row: { plug: JSON.stringify({ kind: 'shelly2', host: 'p', autoOff: true, minutes: 5 }) },
    db: { get() { return m.row; }, all() { return [{ id: 1 }]; } },
    drivers: new Map([[1, { status }]]), changed() {}, emit: (...a) => alerts.push(a), printer: () => ({ name: 'H2C' }),
    plugFetch: async url => { calls.push(url); return { ok: true, json: async () => ({ output: !url.includes('on=false'), apower: 100 }) }; },
  };
  m.plugWatch(1, status);
  await assert.rejects(m.switchPlug(1, false), /printing/);
  status.state = 'finished'; m.plugWatch(1, status);
  const t0 = Date.now();
  await m.plugTick(t0 + 6 * 60000);   // wait is over but it is still hot
  assert.ok(!calls.some(u => u.includes('on=false')));
  status.bed.temp = 30; status.nozzles[0].temp = 40;
  await m.plugTick(t0 + 7 * 60000);
  assert.ok(calls.some(u => u.includes('on=false')));
  assert.match(alerts[0][2], /turned off/);
});

test('metrics: only the token set on the server lets a scraper in', () => {
  assert.equal(metricsAllowed('Bearer abcdefghijklmnopqr', 'abcdefghijklmnopqr'), true);
  assert.equal(metricsAllowed('Bearer wrong', 'abcdefghijklmnopqr'), false);
  assert.equal(metricsAllowed('Bearer short', 'short'), false);
  assert.equal(metricsAllowed('', undefined), false);
});

import { haState, haDiscovery, HomeAssistant } from '../lib/homeassistant.js';
import { wledState } from '../lib/wled.js';
import { costs } from '../public/cost.js';
import { EventEmitter } from 'node:events';

test('home assistant: state, discovery and commands', async () => {
  const s = { online: true, state: 'printing', progress: 41.6, remaining: 3600, jobName: 'Benchy', nozzles: [{ temp: 220 }], bed: { temp: 60 }, chamber: null, light: true };
  const st = haState({ id: 2 }, s, { reached: true, on: true, watts: 150 }, 0);
  assert.deepEqual([st.state, st.progress, st.remaining, st.finish, st.power, st.light, st.plug], ['printing', 42, 60, new Date(3600000).toISOString(), 150, 'ON', 'ON']);
  const d = haDiscovery({ id: 2, name: 'H2C', model: 'h2c' });
  assert.ok(d.some(([t, c]) => t === 'homeassistant/light/printbench_2_light/config' && c.command_topic === 'printbench/2/light/set'));

  const published = [], done = [];
  const client = Object.assign(new EventEmitter(), { connected: true, publish: (t, m) => published.push([t, m]), subscribe() {}, end() {} });
  const settings = new Map();
  const m = Object.assign(new EventEmitter(), {
    db: { get: (_q, k) => settings.has(k) ? { value: settings.get(k) } : undefined, run: (q, k, v) => (q.startsWith('DELETE') ? settings.delete(k) : settings.set(k, v)), all: () => [{ id: 2, name: 'H2C', model: 'h2c' }] },
    drivers: new Map([[2, { status: s }]]), changed() {}, control: async (...a) => done.push(a), switchPlug: async (...a) => done.push(['plug', ...a]),
  });
  const ha = new HomeAssistant({ manager: m, connect: () => client });
  assert.throws(() => ha.save({ url: 'http://x' }), /broker/);
  ha.save({ url: 'mqtt://10.0.0.5:1883', user: 'pb', password: 'secret-word' });
  assert.equal(ha.view().hasPassword, true);
  assert.ok(!JSON.stringify(ha.view()).includes('secret-word'));
  client.emit('connect');
  assert.ok(published.some(([t]) => t === 'printbench/2/state'));
  await ha.command('printbench/2/light/set', 'OFF');
  await ha.command('printbench/2/plug/set', 'ON');
  assert.deepEqual(done, [[2, 'light', false], ['plug', 2, true]]);
  ha.close();
});

test('wled: colours and progress for each state', () => {
  assert.deepEqual(wledState({ online: false }), { on: false });
  const p = wledState({ online: true, state: 'printing', progress: 63 }, 200);
  assert.equal(p.seg[0].fx, 98); assert.equal(p.seg[0].ix, 63);
  assert.deepEqual(wledState({ online: true, state: 'finished' }).seg[0].col[0], [0, 200, 70]);
  assert.deepEqual(wledState({ online: true, state: 'idle', errors: ['x'] }).seg[0].col[0], [255, 30, 20]);
});

test('cost: measured energy replaces the typical watts', () => {
  const prefs = { kwh: 0.2, machines: { 1: [300, 0] } };
  assert.equal(costs(prefs, { seconds: 3600, printer: 1 }).power.toFixed(3), '0.060');
  assert.equal(costs(prefs, { seconds: 3600, printer: 1, wh: 150 }).power.toFixed(3), '0.030');
});

import { Hooks } from '../lib/hooks.js';
import { DatabaseSync } from 'node:sqlite';
import { tally } from '../public/tally.js';

test('alerts: pushover and gotify', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE hooks (id INTEGER PRIMARY KEY, name TEXT, url TEXT, style TEXT, kinds TEXT, extra TEXT NOT NULL DEFAULT '')");
  const wrap = { get: (q, ...a) => db.prepare(q).get(...a), all: (q, ...a) => db.prepare(q).all(...a), run: (q, ...a) => db.prepare(q).run(...a) };
  const sent = [];
  const hooks = new Hooks(wrap, async (url, body) => { sent.push([url, JSON.parse(body)]); return { ok: true }; }, () => 'https://bench.example');
  assert.throws(() => hooks.add({ style: 'pushover', user: 'short', token: 'x'.repeat(30), kinds: ['done'] }), /user key/);
  hooks.add({ style: 'pushover', user: 'u'.repeat(30), token: 't'.repeat(30), sound: 'siren', kinds: ['problem'] });
  assert.throws(() => hooks.add({ style: 'gotify', name: 'G', url: 'http://10.0.0.9/message', kinds: ['problem'] }), /Gotify/);
  hooks.add({ style: 'gotify', name: 'G', url: 'http://10.0.0.9/message?token=abc', kinds: ['problem'] });
  assert.deepEqual(hooks.list().map(h => h.host), ['Pushover', '10.0.0.9']);
  assert.ok(!JSON.stringify(hooks.list()).includes('t'.repeat(30)));
  await hooks.send('problem', 'H2C stopped', 'Benchy did not finish.', 2);
  const [p, g] = sent;
  assert.equal(p[0], 'https://api.pushover.net/1/messages.json');
  assert.deepEqual([p[1].sound, p[1].priority, p[1].url], ['siren', 1, 'https://bench.example/#printer/2']);
  assert.equal(g[0], 'http://10.0.0.9/message?token=abc');
  assert.deepEqual([g[1].priority, g[1].extras['client::notification'].click.url], [8, 'https://bench.example/#printer/2']);
});

test('statistics: success by material and time of day', () => {
  const at = h => new Date(2026, 11, 10, h).getTime();
  const rows = [
    { p: 1, n: 'a', s: 'done', t: at(10), d: 3600, g: 10, m: [['PLA', 10]] },
    { p: 1, n: 'b', s: 'failed', t: at(23), d: 3600, g: 10, m: [['PETG', 10]] },
    { p: 1, n: 'c', s: 'done', t: at(23), d: 3600, g: 10, m: [['PETG', 5], ['PLA', 5]] },
  ];
  const t = tally(rows, { now: at(23) + 1 });
  assert.deepEqual(t.typeRates.map(x => [x.name, x.prints, x.rate]).sort(), [['PETG', 2, 50], ['PLA', 2, 100]]);
  assert.deepEqual(t.timeRates.map(x => [x.name, x.rate]), [['Morning (6–12)', 100], ['Evening (18–24)', 50]]);
});

import { readShopLink, openShortLink, orderPlan } from '../lib/stores.js';

test('ordering: pasted Polymaker, Amazon and Bambu links each go the right way', async () => {
  const poly = readShopLink('https://us.polymaker.com/products/matte-pla?variant=43631458091065&utm=x');
  assert.deepEqual(poly, { link: 'https://shop.polymaker.com/products/matte-pla?variant=43631458091065', store: 'polymaker', variant: '43631458091065' });
  assert.equal(readShopLink('https://us.store.bambulab.com/products/pla-basic-filament').shop, 'Bambu Lab');
  assert.equal(readShopLink('https://www.amazon.com/gp/product/B07PGY2JP1?th=1').link, 'https://www.amazon.com/dp/B07PGY2JP1');
  assert.equal(readShopLink('https://amazon.co.uk/Some-Name/dp/B07PGY2JP1/ref=sr_1').link, 'https://www.amazon.co.uk/dp/B07PGY2JP1');
  assert.equal(readShopLink('https://us.store.bambulab.com/products/pla-basic-filament?id=1').store, undefined);

  const hops = { 'https://amzn.to/3abc': 'https://www.amazon.com/dp/B07PGY2JP1?tag=x', 'https://a.co/d/evil': 'https://evil.example/dp/B07PGY2JP1' };
  const get = async url => ({ headers: { get: () => hops[url] || null } });
  assert.equal(await openShortLink('https://amzn.to/3abc', get), 'https://www.amazon.com/dp/B07PGY2JP1?tag=x');
  assert.equal(await openShortLink('https://a.co/d/evil', get), 'https://a.co/d/evil'); // never leaves Amazon
  assert.equal(await openShortLink('https://shop.polymaker.com/x', get), 'https://shop.polymaker.com/x');

  const plan = orderPlan([
    { id: 1, name: 'Matte PLA', count: 2, ...readShopLink('https://shop.polymaker.com/products/matte-pla?variant=43631458091065') },
    { id: 2, name: 'Sunlu PLA', count: 3, link: readShopLink('https://www.amazon.com/gp/product/B07PGY2JP1').link },
    { id: 3, name: 'PLA Basic', count: 1, link: 'https://us.store.bambulab.com/products/pla-basic-filament?id=1', shop: 'Bambu Lab' },
  ]);
  assert.deepEqual(plan.map(g => g.kind), ['cart', 'bambu', 'amazon']);
  assert.equal(plan[0].url, 'https://shop.polymaker.com/cart/43631458091065:2?storefront=true');
  assert.equal(plan[2].url, 'https://www.amazon.com/gp/aws/cart/add.html?ASIN.1=B07PGY2JP1&Quantity.1=3');
  assert.equal(plan[1].shop, 'Bambu Lab');
});

import { isPlateCheck } from '../lib/plates.js';
test('other build plates: the camera check is switched off and skipped, the bed sensors never are', async () => {
  const { Manager } = await import('../lib/manager.js'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-plate-')), m = new Manager({ dataDir: dir });
  try {
    assert.equal(isPlateCheck('The build plate localization marker was not detected. (0C00_0300_0002_000C)'), true);
    assert.equal(isPlateCheck('Printer alert 0300_8011'), true);
    assert.equal(isPlateCheck('The build plate is not placed properly. Please adjust it. (0300_0D00_0001_0007)'), false);
    m.db.run("INSERT INTO printers (id, name, model, host) VALUES (3, 'H2C', 'h2c', '0.0.0.0'), (4, 'Garage', 'x1c', '0.0.0.0')");
    const sent = []; let resumed = 0;
    m.drivers.set(3, { send: async (t, b) => { sent.push([t, b]); }, clearError: async () => {}, resume: async () => { resumed++; }, close() {} });
    await m.savePlate(3, true);
    assert.deepEqual(sent[0], ['xcam', { command: 'xcam_control_set', module_name: 'buildplate_marker_detector', control: false, enable: false, print_halt: false }]);
    const paused = { state: 'paused', jobName: 'Bracket', errors: ['The build plate localization marker was not detected. (0C00_0300_0002_000C)'] };
    m.plateWatch(3, paused); m.plateWatch(3, paused); await new Promise(r => setTimeout(r, 20));
    assert.equal(resumed, 1, 'once, not over and over');
    m.plateWatch(4, paused); assert.equal(resumed, 1, 'a printer with Bambu plates is left alone');
    await m.savePlate(3, false); m.plateCleared.clear(); m.plateWatch(3, paused); await new Promise(r => setTimeout(r, 20)); assert.equal(resumed, 1);
    assert.throws(() => m.renamePrinter(3, ''), /Give it a name/);
    assert.throws(() => m.renamePrinter(3, 'garage'), /already has that name/);
    m.renamePrinter(3, '  Big   Bertha '); assert.equal(m.printer(3).name, 'Big Bertha');
  } finally { m.drivers.delete(3); m.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

import { readModelLink, privateAddress, fetchModelFile, Printables } from '../lib/sites.js';
test('model links from many sites: files are fetched safely, pages say where to go', async () => {
  assert.deepEqual(readModelLink('look https://makerworld.com/en/models/1066263?from=x'), { kind: 'makerworld', id: 1066263, profile: 0, url: 'https://makerworld.com/en/models/1066263?from=x' });
  assert.equal(readModelLink('https://makerworld.com/de/models/1066263-dragon#profileId-998877').profile, 998877);
  assert.equal(readModelLink('https://www.printables.com/model/3161-3d-benchy').kind, 'printables');
  assert.deepEqual(readModelLink('https://github.com/me/parts/blob/main/stl/clip.stl'), { kind: 'file', url: 'https://raw.githubusercontent.com/me/parts/main/stl/clip.stl', name: 'clip.stl' });
  assert.match(readModelLink('https://www.dropbox.com/s/abc/hook.3mf?dl=0').url, /dl=1/);
  assert.equal(readModelLink('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view').url, 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn');
  assert.deepEqual(readModelLink('https://www.thingiverse.com/thing:763622'), { kind: 'page', site: 'Thingiverse', url: 'https://www.thingiverse.com/thing:763622' });
  assert.equal(readModelLink('https://example.com/files/Vase.gcode.3mf').name, 'Vase.gcode.3mf');
  assert.throws(() => readModelLink('no link here'), /Paste the link/);
  for (const ip of ['10.0.0.148', '127.0.0.1', '192.168.1.5', '172.20.0.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:192.168.1.1']) assert.equal(privateAddress(ip), true, ip);
  assert.equal(privateAddress('140.82.112.3'), false);

  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-link-')), dest = path.join(dir, 'f');
  const lookup = async h => [{ address: h === 'inside.example' ? '10.0.0.148' : '140.82.112.3' }];
  const reply = (status, headers = {}, body = 'solid x') => ({ status, ok: status < 300, headers: new Headers(headers), body: [Buffer.from(body)] });
  try {
    let asked = [];
    const name = await fetchModelFile('https://github.com/me/parts/blob/main/clip.stl', dest, { lookup, get: async u => { asked.push(u); return asked.length === 1 ? reply(302, { location: 'https://objects.example/clip?x=1' }) : reply(200, { 'content-disposition': 'attachment; filename="clip.stl"' }); } });
    assert.equal(name, 'clip.stl'); assert.equal(fs.readFileSync(dest, 'utf8'), 'solid x'); assert.equal(asked.length, 2);
    await assert.rejects(fetchModelFile('https://inside.example/a.stl', dest, { lookup, get: async () => reply(200) }), /not from your own network/);
    await assert.rejects(fetchModelFile('https://ok.example/a.stl', dest, { lookup, get: async () => reply(302, { location: 'http://inside.example/a.stl' }) }), /not from your own network/, 'a redirect inside is refused too');
    await assert.rejects(fetchModelFile('https://ok.example/a.stl', dest, { lookup, get: async () => reply(403) }), /prove you are a person/);
    await assert.rejects(fetchModelFile('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view', dest, { lookup, get: async () => reply(200, { 'content-type': 'text/html' }, '<html>') }), /web page, not a file/);
    await assert.rejects(fetchModelFile('https://www.thingiverse.com/thing:1', dest, { lookup, get: async () => reply(200) }), /page, not a file/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  const sent = [];
  const p = new Printables({ get: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => (sent.length === 1
    ? { data: { searchPrints2: { totalCount: 30, items: [{ id: '658246', name: 'Modern planter', likesCount: 5, downloadCount: 9, image: { filePath: 'media/prints/658246/a.jpg' }, user: { publicUsername: 'Ondrej' } }] } } }
    : { data: { print: { id: '3161', name: '3D BENCHY', summary: 'Test', likesCount: 1, downloadCount: 2, license: { name: 'CC0' }, user: { publicUsername: 'Prusa' }, images: [{ filePath: 'media/prints/3161/b.jpg' }, { filePath: 'javascript:x' }], stls: [{ name: 'benchy.stl', fileSize: 100 }], gcodes: [] } } }) }; } });
  const s = await p.search({ q: 'planter' });
  assert.deepEqual([s.more, s.models[0].picture, s.models[0].site], [true, 'https://media.printables.com/media/prints/658246/a.jpg', 'printables']);
  const m = await p.model(3161);
  assert.deepEqual([m.title, m.pictures.length, m.files[0].name, m.url], ['3D BENCHY', 1, 'benchy.stl', 'https://www.printables.com/model/3161']);
  await assert.rejects(p.model('x1'), /not a Printables model/);
});

import { damp } from '../lib/digest.js';
test('evening summary of the day, and a damp AMS with thirsty filament', async () => {
  const { Manager } = await import('../lib/manager.js'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-digest-')), m = new Manager({ dataDir: dir });
  try {
    const alerts = []; m.on('alert', (...a) => alerts.push(a));
    m.db.run("INSERT INTO printers (id, name, model, host) VALUES (2, 'X1 Carbon', 'x1c', '0.0.0.0')");
    const evening = new Date(); evening.setHours(21, 5, 0, 0); const at = evening.getTime();
    assert.equal(m.dailyDigest(evening), null, 'nothing printed, nothing waiting');
    m.db.run('DELETE FROM settings WHERE key = ?', 'digestday');
    m.db.run("INSERT INTO jobs (printer_id, name, status, progress, started, ended, materials, cost, reason, created) VALUES (2, 'Clip', 'done', 100, ?, ?, ?, 1.5, '', ?), (2, 'Bracket', 'failed', 40, ?, ?, ?, 0.5, 'Spaghetti', ?)",
      at - 3 * 3600e3, at - 2 * 3600e3, JSON.stringify([['PLA', 30]]), at, at - 2 * 3600e3, at - 3600e3 - 1800e3, JSON.stringify([['PETG', 12]]), at);
    const early = new Date(evening); early.setHours(15);
    assert.equal(m.dailyDigest(early), null, 'not before the evening');
    const text = m.dailyDigest(evening);
    assert.match(text, /1 finished, 1 failed\. 1 h 30 min printing, 42 g of filament, about \$2\.00\./); assert.match(text, /Failed: Bracket on X1 Carbon \(Spaghetti\)/);
    assert.equal(alerts.at(-1)[0], 'digest'); assert.equal(m.dailyDigest(evening), null, 'once a day');

    assert.equal(damp(4), true); assert.equal(damp(2), false); assert.equal(damp(50), true); assert.equal(damp(30), false);
    const s = { humidity: [2, 5], slots: [{ label: 'A1', type: 'PETG' }, { label: 'B2', type: 'PLA' }, { label: 'B4', type: 'PA6-CF', name: 'Fiberon PA6-CF' }] }, t0 = Date.now();
    m.dampWatch(2, s, t0); m.dampWatch(2, s, t0 + 20 * 60000); assert.equal(alerts.length, 1, 'not before half an hour');
    m.dampWatch(2, s, t0 + 31 * 60000);
    assert.equal(alerts.length, 2); assert.match(alerts[1][1], /AMS B on X1 Carbon is damp/); assert.match(alerts[1][2], /B4 Fiberon PA6-CF takes up water.*PA6-CF 80 °C for 12 h/); assert.doesNotMatch(alerts[1][2], /B2/);
    m.dampWatch(2, s, t0 + 90 * 60000); assert.equal(alerts.length, 2, 'once a day');
  } finally { m.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('email alerts: talks to the mail server encrypted, signs in, and refuses one that cannot encrypt', async () => {
  const net = await import('node:net'), { sendMail, compose, serverFor } = await import('../lib/mail.js'), { Hooks } = await import('../lib/hooks.js');
  const heard = [];
  const server = net.createServer(s => {
    let starttls = false, data = false, buf = '';
    s.write('220 mail.test ready\r\n');
    s.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; s.write('250 queued\r\n'); } else heard.push(line); continue; }
        heard.push(line);
        if (line.startsWith('EHLO')) s.write(`250-mail.test\r\n${server.tls === false ? '' : '250-STARTTLS\r\n'}250 AUTH PLAIN\r\n`);
        else if (line === 'STARTTLS') { starttls = true; s.write('220 go ahead\r\n'); }
        else if (line.startsWith('AUTH PLAIN')) s.write(Buffer.from(line.slice(11), 'base64').toString() === '\0me@example.com\0right' ? '235 ok\r\n' : '535 no\r\n');
        else if (line.startsWith('MAIL') || line.startsWith('RCPT')) s.write('250 ok\r\n');
        else if (line === 'DATA') { data = true; s.write('354 go\r\n'); }
        else if (line === 'QUIT') s.end('221 bye\r\n');
      }
    });
    s.on('error', () => {});
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, open = () => new Promise(r => { const s = net.connect(port, '127.0.0.1', () => r(s)); }), upgrade = s => s; // the test server stands in for both
  try {
    const o = { host: 'mail.test', port: 587, user: 'me@example.com', pass: 'right', from: 'me@example.com', to: 'you@example.com', subject: 'X1 Carbon finished ✓', text: 'Clip\n.\nend' };
    await sendMail(o, { open, upgrade, ms: 3000 });
    assert.ok(heard.includes('STARTTLS'), 'encrypts on 587'); assert.ok(heard.includes('RCPT TO:<you@example.com>'));
    const body = heard.slice(heard.indexOf('DATA') + 1);
    assert.ok(body.includes('Subject: =?UTF-8?B?' + Buffer.from('X1 Carbon finished ✓').toString('base64') + '?='));
    assert.equal(Buffer.from(body.slice(body.indexOf('') + 1).join(''), 'base64').toString(), 'Clip\r\n.\r\nend', 'a dot line can not end the message early');
    await assert.rejects(sendMail({ ...o, pass: 'wrong' }, { open, upgrade, ms: 3000 }), /app password/);
    server.tls = false;
    await assert.rejects(sendMail(o, { open, upgrade, ms: 3000 }), /cannot encrypt/);
    assert.doesNotMatch(compose({ ...o, subject: 'a\r\nBcc: x@y.z' }), /\r\nBcc:/, 'no header can be slipped in');
    assert.deepEqual(serverFor('someone@gmail.com'), { host: 'smtp.gmail.com', port: 465 });

    const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE hooks (id INTEGER PRIMARY KEY, name TEXT, url TEXT, style TEXT, kinds TEXT, extra TEXT)');
    const wrap = { run: (q, ...a) => db.prepare(q).run(...a), get: (q, ...a) => db.prepare(q).get(...a), all: (q, ...a) => db.prepare(q).all(...a) }, sent = [];
    const hooks = new Hooks(wrap, null, () => 'https://print-bench.example.ts.net', null, async m => { if (m.pass !== 'abcd efgh'.replace(' ', '')) throw new Error('The mail server did not accept the address and password.'); sent.push(m); });
    await assert.rejects(hooks.add({ style: 'email', user: 'me@gmail.com', pass: 'nope', kinds: ['done'] }), /did not accept/);
    await hooks.add({ style: 'email', user: 'me@gmail.com', pass: 'abcd efgh', to: 'mom@example.com', kinds: ['done', 'care'] });
    assert.equal(sent[0].host, 'smtp.gmail.com'); assert.equal(sent[0].to, 'mom@example.com');
    assert.deepEqual(hooks.list().map(x => x.host), ['email to …@example.com']); assert.doesNotMatch(JSON.stringify(hooks.list()), /abcdefgh/);
    await hooks.send('done', 'X1 Carbon finished', 'Clip', 2); await hooks.send('progress', 'X1 Carbon is at 50%', '', 2);
    assert.equal(sent.length, 2); assert.equal(sent[1].subject, 'X1 Carbon finished'); assert.match(sent[1].text, /Clip[\s\S]*#printer\/2/);
  } finally { server.close(); }
});
