// Settings: Home Assistant through MQTT.
import { h, api, act, open, field, ask } from './ui.js';
import { icon } from './common.js';

function mqttDialog(c, reload) {
  open('Home Assistant', [
    h('p', { class: 'dim' }, 'Print Bench sends your printers to an MQTT broker, such as the Mosquitto add-on in Home Assistant. Home Assistant then adds each printer by itself, with its state, progress, temperatures, light and smart plug.'),
    field('Broker address', h('input', { name: 'url', required: true, maxlength: '200', value: c?.url || '', placeholder: 'mqtt://10.0.0.5:1883', autocomplete: 'off', inputmode: 'url' })),
    h('div', { class: 'pair' }, field('User name', h('input', { name: 'user', maxlength: '100', value: c?.user || '', autocomplete: 'off' })),
      field('Password', h('input', { name: 'password', type: 'password', maxlength: '200', autocomplete: 'new-password', placeholder: c?.hasPassword ? 'Kept: type to change' : '' }))),
    field('Discovery prefix', h('input', { name: 'prefix', maxlength: '40', value: c?.prefix || 'homeassistant' }), 'Leave as it is unless you changed it in Home Assistant.'),
    h('p', { class: 'dim small' }, 'The password is kept on the server with your printers\' access codes and is never shown again.')],
  'Save', d => api('POST', '/api/homeassistant', { url: d.get('url'), user: d.get('user'), password: d.get('password'), keepPassword: !!c?.hasPassword, prefix: d.get('prefix') }).then(reload));
}

export async function homeCard(reload) {
  let c; try { ({ mqtt: c } = await api('GET', '/api/homeassistant')); } catch { return null; }
  const state = !c ? h('p', { class: 'dim' }, 'Not connected.')
    : c.connected ? h('p', null, icon('check'), ` Connected to ${c.url}`)
      : h('p', { class: 'note' }, `Not connected to ${c.url}${c.error ? `: ${c.error}` : ' yet'}`);
  return h('section', { class: 'panel', 'aria-label': 'Home Assistant' }, h('h2', null, 'Home Assistant'),
    h('p', { class: 'dim' }, 'See and switch your printers in Home Assistant, through MQTT.'), state,
    h('div', { class: 'row' }, h('button', { class: c ? '' : 'primary', onclick: () => mqttDialog(c, reload) }, c ? 'Change' : 'Connect'),
      c && h('button', { onclick: () => ask('Disconnect Home Assistant?', 'The printers stay in Home Assistant but stop updating.', 'Disconnect', () => api('DELETE', '/api/homeassistant').then(reload)) }, 'Disconnect')));
}
