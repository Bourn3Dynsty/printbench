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
