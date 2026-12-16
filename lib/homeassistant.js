// Home Assistant through an MQTT broker (such as the Mosquitto add-on). Print Bench announces each
// printer with MQTT discovery, so Home Assistant adds it by itself, then keeps its state up to date.
// Home Assistant can also switch the chamber light and the smart plug.
import mqtt from 'mqtt';
import { UserError } from './errors.js';
import { MODELS } from './models.js';

const KEY = 'mqtt', BASE = 'printbench', EVERY_MS = 5000;

const SENSORS = [
  ['state', 'State', { icon: 'mdi:printer-3d' }],
  ['progress', 'Progress', { unit_of_measurement: '%', icon: 'mdi:progress-clock', state_class: 'measurement' }],
  ['remaining', 'Time left', { unit_of_measurement: 'min', device_class: 'duration' }],
  ['finish', 'Finishes at', { device_class: 'timestamp' }],
  ['job', 'Print', { icon: 'mdi:file-cad' }],
  ['nozzle', 'Nozzle', { unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' }],
  ['bed', 'Bed', { unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' }],
  ['chamber', 'Chamber', { unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' }],
  ['power', 'Power', { unit_of_measurement: 'W', device_class: 'power', state_class: 'measurement' }],
];

/** What Home Assistant gets for one printer. */
export function haState(p, s = {}, plug = null, now = Date.now()) {
  const busy = ['printing', 'paused'].includes(s.state);
  return {
    online: s.online ? 'ON' : 'OFF',
    state: s.online ? s.state || 'idle' : 'offline',
    progress: busy ? Math.round(s.progress || 0) : 0,
    remaining: busy && s.remaining > 0 ? Math.round(s.remaining / 60) : 0,
    finish: busy && s.remaining > 0 ? new Date(now + s.remaining * 1000).toISOString() : null,
    job: busy ? String(s.jobName || s.doing || '').slice(0, 200) : '',
    nozzle: s.nozzles?.[s.tool || 0]?.temp ?? s.nozzles?.[0]?.temp ?? null,
    bed: s.bed?.temp ?? null,
    chamber: s.chamber?.temp ?? null,
    power: plug?.reached ? plug.watts ?? null : null,
    light: s.light === true ? 'ON' : s.light === false ? 'OFF' : null,
    plug: plug?.reached ? (plug.on ? 'ON' : 'OFF') : null,
  };
}

/** The discovery messages for one printer: [topic, config]. */
export function haDiscovery(p, prefix = 'homeassistant', model = p.model) {
  const id = `printbench_${p.id}`, topic = `${BASE}/${p.id}`, device = { identifiers: [id], name: p.name, manufacturer: 'Print Bench', model };
  const common = { state_topic: `${topic}/state`, availability_topic: `${BASE}/status`, device };
  const out = SENSORS.map(([key, name, extra]) => [`${prefix}/sensor/${id}_${key}/config`, { ...common, name, unique_id: `${id}_${key}`, object_id: `${id}_${key}`, value_template: `{{ value_json.${key} }}`, ...extra }]);
  out.push([`${prefix}/binary_sensor/${id}_online/config`, { ...common, name: 'Online', unique_id: `${id}_online`, device_class: 'connectivity', value_template: '{{ value_json.online }}' }]);
  out.push([`${prefix}/light/${id}_light/config`, { ...common, name: 'Chamber light', unique_id: `${id}_light`, command_topic: `${topic}/light/set`, state_value_template: '{{ value_json.light }}', payload_on: 'ON', payload_off: 'OFF' }]);
  out.push([`${prefix}/switch/${id}_plug/config`, { ...common, name: 'Power', unique_id: `${id}_plug`, command_topic: `${topic}/plug/set`, value_template: '{{ value_json.plug }}', icon: 'mdi:power-plug' }]);
  return out;
}

export class HomeAssistant {
  constructor({ manager, connect = mqtt.connect }) {
    this.manager = manager; this.connect = connect; this.sent = new Map(); this.error = '';
    this.manager.on('change', () => this.soon());
    this.start();
  }
  get conf() { try { return JSON.parse(this.manager.db.get('SELECT value FROM settings WHERE key = ?', KEY)?.value || 'null'); } catch { return null; } }
  view() {
    const c = this.conf;
    return c ? { url: c.url, user: c.user || '', hasPassword: !!c.password, prefix: c.prefix, connected: !!this.client?.connected, error: this.error } : null;
  }
  save(b) {
    if (!b?.url) { this.manager.db.run('DELETE FROM settings WHERE key = ?', KEY); this.stop(); return; }
    const url = String(b.url).trim();
    if (!/^mqtts?:\/\/[a-z0-9.-]+(:\d{1,5})?\/?$/i.test(url)) throw new UserError('Type the broker\'s address, such as mqtt://10.0.0.5:1883.');
    const prefix = String(b.prefix || 'homeassistant').trim();
    if (!/^[\w-]{1,40}$/.test(prefix)) throw new UserError('Check the discovery prefix.');
    const old = this.conf || {};
    const conf = { url, user: String(b.user || '').slice(0, 100), password: b.password ? String(b.password).slice(0, 200) : b.keepPassword ? old.password || '' : '', prefix };
    this.manager.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(conf));
    this.stop(); this.start();
  }
  start() {
    const c = this.conf;
    if (!c) return;
    this.error = '';
    const client = this.client = this.connect(c.url, { username: c.user || undefined, password: c.password || undefined, clientId: `printbench-${Math.random().toString(16).slice(2, 10)}`,
      reconnectPeriod: 15000, connectTimeout: 8000, will: { topic: `${BASE}/status`, payload: 'offline', retain: true, qos: 1 } });
    client.on('connect', () => {
      this.error = ''; this.sent.clear(); this.announced = new Set();
      client.publish(`${BASE}/status`, 'online', { retain: true, qos: 1 });
      client.subscribe(`${BASE}/+/+/set`);
      this.push(); this.manager.changed();
    });
    client.on('message', (topic, buf) => this.command(topic, String(buf)).catch(e => console.error(`Home Assistant: ${e.message}`)));
    client.on('error', e => { const was = this.error; this.error = e.message.replace(/\/\/[^@/]*@/, '//'); if (was !== this.error) { console.error(`Home Assistant: ${this.error}`); this.manager.changed(); } });
    client.on('close', () => this.manager.changed());
  }
  stop() { clearTimeout(this.timer); this.timer = null; if (this.client) { try { this.client.publish(`${BASE}/status`, 'offline', { retain: true }); } catch { /* closed */ } this.client.end(true); } this.client = null; }
  close() { this.stop(); }
  soon() { if (!this.timer && this.client?.connected) this.timer = setTimeout(() => { this.timer = null; this.push(); }, EVERY_MS); }
  push() {
    const c = this.conf, m = this.manager;
    if (!c || !this.client?.connected) return;
    for (const p of m.db.all('SELECT id, name, model FROM printers ORDER BY id')) {
      if (!this.announced.has(p.id)) {
        for (const [topic, config] of haDiscovery(p, c.prefix, MODELS[p.model]?.name || p.model)) this.client.publish(topic, JSON.stringify(config), { retain: true });
        this.announced.add(p.id);
      }
      const text = JSON.stringify(haState(p, m.drivers.get(p.id)?.status, m.plugView?.(p.id)));
      if (this.sent.get(p.id) === text) continue;
      this.sent.set(p.id, text);
      this.client.publish(`${BASE}/${p.id}/state`, text, { retain: true });
    }
  }
  /** Home Assistant switched something. */
  async command(topic, payload) {
    const [, id, what] = /^printbench\/(\d+)\/(light|plug)\/set$/.exec(topic) || [];
    if (!id) return;
    const on = payload.trim().toUpperCase() === 'ON';
    if (what === 'light') await this.manager.control(Number(id), 'light', on);
    else await this.manager.switchPlug(Number(id), on);
    this.sent.delete(Number(id)); this.soon();
  }
}
