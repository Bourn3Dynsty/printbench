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
  assert.deepEqual(plan.map(g => g.kind), ['cart', 'amazon', 'pages']);
  assert.equal(plan[0].url, 'https://shop.polymaker.com/cart/43631458091065:2?storefront=true');
  assert.equal(plan[1].url, 'https://www.amazon.com/gp/aws/cart/add.html?ASIN.1=B07PGY2JP1&Quantity.1=3');
  assert.equal(plan[2].shop, 'Bambu Lab');
});
