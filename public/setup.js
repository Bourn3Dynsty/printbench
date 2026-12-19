// The Settings page: printers, how the app looks and behaves, phone access, alerts and signed-in devices. Also the sign-in form.
import { cheapCard } from './cheap.js';
import { updateCard } from './update.js';
import { eyesCard, clearCard, everyCard } from './watch.js';
import { $, h, api, act, open, field, select, toast, hooks } from './ui.js';
import { app, choices, stateOf, iconButton, theme } from './common.js';
import { programsCard, peopleCard, ownPasswordCard } from './programs.js';
import { twoStepCard, daysCard } from './safe.js';
import { profilesCard } from './recipes.js';
import { friendsCard } from './friendlinks.js';
import { accountCard } from './bambu.js';
import { homeCard } from './smarthome.js';
import { desktopCard, moveCard } from './desk.js';
import { menuDialog, logDialog } from './shop.js';
import { subscription, alertCard, appCard, appsCard } from './phone.js';
import { printerDialog, checkPrinter, addPrinter } from './jobs.js';

const card = (title, ...kids) => h('section', { class: 'panel', 'aria-label': title }, h('h2', null, title), kids);
const then = (fn, anyone) => act(async () => { await fn(); await loadSetup(); }, anyone);
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

export async function loadSetup() {
  let st, sub = null, hooks2 = null, programs = null, people = null, desk = null, bambu = null, home = null, second = null, days = null, own = null, apps = {};
  try {
    sub = await subscription().catch(() => null);
    st = await api('GET', `/api/setup${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`);
    apps = await api('GET', '/api/apps');
    if (app.me.admin || app.me.person) second = await twoStepCard(loadSetup);
    if (['owner', 'operator'].includes(app.me.role)) own = await profilesCard(loadSetup);
    if (app.me.admin) days = await daysCard();
    if (app.me.admin) [{ hooks: hooks2 }, programs, people, desk, bambu, home] = await Promise.all([api('GET', '/api/hooks'), programsCard(loadSetup), peopleCard(loadSetup), app.me.web && desktopCard(loadSetup), accountCard(loadSetup), homeCard(loadSetup)]);
  } catch (e) { $('.setup')?.replaceChildren(h('p', { class: 'error' }, e.message)); return; }
  $('.setup')?.replaceChildren(...[app.me.admin && printersCard(), app.me.admin && friendsCard(loadSetup), bambu, desk, programs, app.me.person && ownPasswordCard(() => hooks.signedOut()), second, own, appsCard(apps, loadSetup), lookCard(), app.me.admin && printingCard(), app.me.admin && presetCard(), app.me.admin && costCard(),
    ...(st.web ? [appCard(st), alertCard(st, sub, loadSetup), app.me.admin && people, devicesCard(st), app.me.admin && passwordCard(), signOutCard(st)]
      : st.local ? [phoneCard(st), alertCard(st, sub, loadSetup), people, devicesCard(st), st.autostart !== null && startCard(st)] : [appCard(st), alertCard(st, sub, loadSetup), signOutCard(st)]), hooks2 && hookCard(hooks2), home, app.me.admin && logCard(), app.me.admin && updateCard(), app.me.admin && moveCard(), days, app.me.admin && staggerCard(), app.me.admin && everyCard(), app.me.admin && cheapCard(), app.me.admin && eyesCard(), app.me.admin && detectCard(), app.me.admin && clearCard(), app.me.admin && systemCard()].filter(Boolean));
}

function printersCard() {
  const { printers, models } = app.data;
  return card('Printers', printers.length ? h('ul', { class: 'queue' }, printers.map(p => h('li', null, h('div', { class: 'row between' },
    h('div', { class: 'grow' }, h('p', { class: 'clip' }, p.name), h('p', { class: 'dim small clip num' }, `${models[p.model].name.replace('Bambu Lab ', '')}, ${p.host}`)),
    !p.status.online && stateOf(p), h('button', { 'aria-label': `Check ${p.name}`, onclick: () => checkPrinter(p) }, 'Check'), h('button', { 'aria-label': `Edit ${p.name}`, onclick: () => printerDialog(p) }, 'Edit'))))) : h('p', { class: 'dim' }, 'None yet.'),
  h('div', { class: 'row' }, h('button', { onclick: addPrinter }, 'Add printer'), printers.length > 0 && h('button', { onclick: () => app.go('check') }, 'Check what works')));
}

/** Failure detection with your own Obico ML server. */
function detectDialog() {
  const c = app.data.detect, printers = app.data.printers.filter(p => app.data.models[p.model]?.camera !== false);
  const url = h('input', { name: 'url', type: 'url', maxlength: '300', value: c.url, placeholder: 'http://192.168.1.10:3333', autocomplete: 'off' });
  const said = h('p', { class: 'dim small', role: 'status' });
  const sw = (name, label, note, on) => h('label', { class: 'line' }, h('span', null, label, note && h('small', null, note)), h('input', { type: 'checkbox', role: 'switch', name, checked: on }));
  open('Failure detection', [
    h('p', { class: 'dim' }, "While a printer prints, its camera picture goes to your own Obico ML server every 20 seconds, which looks for spaghetti and other failures. Several bad looks in a row send an alert. It uses the ml_api container of a self-hosted Obico; the pictures stay on your network."),
    sw('on', 'Watch prints for failures', '', c.on),
    field('Obico ML server', url, 'The ml_api container, usually port 3333.'), h('div', { class: 'row' }, h('button', { type: 'button', onclick: async () => { said.textContent = 'Asking…'; try { await api('POST', '/api/detect/test', { url: url.value }); said.textContent = 'The Obico ML server answers.'; } catch (e) { said.textContent = e.message; } } }, 'Test')), said,
    field("Print Bench's address, as Obico reaches it", h('input', { name: 'sees', type: 'url', maxlength: '300', value: c.sees || location.origin, required: true }), 'Obico fetches each picture from here, with a link that works once. On the same server, the server\'s own network address works.'),
    field('How sensitive', select('level', [['low', 'Low: fewer false alarms'], ['medium', 'Medium'], ['high', 'High: catches failures sooner']], c.level)),
    sw('pause', 'Pause the print too', 'Otherwise only the alert. A false alarm then pauses a good print, so try it with alerts first.', c.pause),
    printers.length > 1 && h('fieldset', { class: 'stack' }, h('legend', null, 'Printers'), printers.map(p => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'printer', value: String(p.id), checked: !c.printers.length || c.printers.includes(p.id) }), h('span', null, p.name)))),
  ], 'Save', async d => {
    const picked = d.getAll('printer').map(Number);
    await api('POST', '/api/detect', { on: d.get('on') === 'on', url: d.get('url'), sees: d.get('sees'), level: d.get('level'), pause: d.get('pause') === 'on', printers: picked.length === printers.length ? [] : picked });
    toast('Saved.');
  });
}
/** Starting printers one after another, for when they share a circuit. */
function staggerCard() {
  const c = app.data.stagger;
  if (!c) return null;
  const mins = h('select', { 'aria-label': 'Minutes between starts', onchange: act(() => api('POST', '/api/stagger', { minutes: +mins.value })) }, [1, 2, 3, 5, 8, 10, 15].map(n => h('option', { value: n }, `${n} min`)));
  mins.value = c.minutes;
  return card('Staggered starts', h('p', { class: 'dim' }, 'Heating a bed draws the most power. When several prints start together (Start next prints, planned starts, or one after another by hand), each waits until the printer before it has had time to heat, so they don\'t trip a breaker together.'),
    h('label', { class: 'line' }, h('span', null, 'Start printers one after another'), h('input', { type: 'checkbox', role: 'switch', checked: c.on, onchange: act(() => api('POST', '/api/stagger', { on: !c.on })) })),
    c.on && h('label', { class: 'line' }, h('span', null, 'Time between starts', h('small', null, 'About how long your hottest bed takes to heat. 3 min suits most.')), mins));
}
function detectCard() {
  const c = app.data.detect;
  if (!c) return null;
  const watched = app.data.printers.filter(p => p.watch);
  return card('Failure detection', h('p', { class: 'dim' }, c.on ? `On. ${c.pause ? 'Alerts and pauses' : 'Alerts'} when a print looks like it failed.` : 'Spot spaghetti and failed prints from the camera, with your own Obico ML server.'),
    watched.length > 0 && h('ul', { class: 'queue' }, watched.map(p => h('li', { class: 'row between' }, h('span', null, p.name), h('span', { class: p.watch.flagged ? 'note' : 'dim small' }, p.watch.flagged ? `Looks like a failure (${p.watch.score}%)` : `Looks fine (${p.watch.score}%)`)))),
    h('div', null, h('button', { onclick: detectDialog }, c.on ? 'Settings' : 'Set up')));
}
const mb = n => (n === null || n === undefined ? '–' : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(n / 1e6, n ? 0.1 : 0).toFixed(1)} MB`);
/** What Print Bench runs on. "Copy for a bug report" leaves out names, addresses and keys. */
function systemCard() {
  const box = h('div', null, h('p', { class: 'dim' }, 'Looking…'));
  api('GET', '/api/system').then(s => {
    const up = Math.round((Date.now() - s.started) / 60000), upText = up < 60 ? `${up} min` : up < 2880 ? `${Math.round(up / 60)} h` : `${Math.round(up / 1440)} days`;
    const row = (k, v) => h('tr', null, h('th', { scope: 'row' }, k), h('td', null, v));
    const text = [`Print Bench ${s.version}`, `Node ${s.node}`, s.system + (s.docker ? ', in Docker' : ''), `Up ${upText}, ${mb(s.memory)} memory`, `Database ${mb(s.disk.database)}, files ${mb(s.disk.files)}, models ${mb(s.disk.models)}, timelapses ${mb(s.disk.films)}, backups ${mb(s.disk.backups)}, free ${mb(s.disk.free)}`,
      `${s.counts.printers} printers, ${s.counts.files} files, ${s.counts.prints} prints, ${s.counts.spools} spools`, ...s.printers.map(p => `${p.model}: ${p.online ? p.state || 'online' : 'offline'}${p.firmware ? `, firmware ${p.firmware}` : ''}`)].join('\n');
    box.replaceChildren(...[h('div', { class: 'tablewrap' }, h('table', { class: 'facts' }, h('tbody', null,
      row('Version', `${s.version}${s.docker ? ', in Docker' : ''}`), row('Running for', upText), row('System', `${s.system}, Node ${s.node}, ${s.cpus} cores`), row('Memory in use', mb(s.memory)),
      row('Database', mb(s.disk.database)), row('Files and models', `${mb(s.disk.files + s.disk.models)} (${s.counts.files} sliced files)`), row('Timelapses', mb(s.disk.films)), row('Backups', mb(s.disk.backups)),
      row('Free space', s.disk.free === null ? 'Unknown' : mb(s.disk.free)), row('Kept', `${s.counts.printers} printers, ${s.counts.prints} prints, ${s.counts.spools} spools, ${s.counts.projects} projects`)))),
      s.disk.free !== null && s.disk.free < 2e9 && h('p', { class: 'note' }, 'Space is running out where Print Bench keeps its files. Delete old timelapses or files, or move Print Bench to a bigger drive.'),
      h('div', null, h('button', { onclick: act(async () => { await navigator.clipboard.writeText(text); toast('Copied. It has no names, addresses or keys.'); }) }, 'Copy for a bug report'))].filter(Boolean));
  }, e => box.replaceChildren(h('p', { class: 'error' }, e.message)));
  return card('System', box);
}
const logCard = () => card('Activity log', h('p', { class: 'dim' }, 'Who did what in Print Bench: prints, controls, files, people and settings.'), h('div', null, h('button', { onclick: logDialog }, 'Open the log')));
const TINTS = [['', 'Blue', '#0d6efd'], ['teal', 'Teal', '#0f766e'], ['green', 'Green', '#15803d'], ['violet', 'Violet', '#7c3aed'], ['orange', 'Orange', '#c2410c'], ['rose', 'Rose', '#be123c']];
const setRoot = (k, v) => { if (v) document.documentElement.dataset[k] = v; else delete document.documentElement.dataset[k]; try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private window */ } };
function lookCard() {
  return card('Look', h('p', { class: 'dim' }, 'Only for this device.'), choices('Look', [['auto', 'Same as device'], ['light', 'Light'], ['dark', 'Dark']], theme.get(), theme.set),
    h('div', { class: 'tints', role: 'group', 'aria-label': 'Accent color' }, TINTS.map(([k, t, c]) => h('button', { type: 'button', color: c, title: t, 'aria-label': t, 'aria-pressed': (document.documentElement.dataset.tint || '') === k ? 'true' : 'false', onclick: e => { setRoot('tint', k); for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false'); } }))),
    h('label', { class: 'line' }, h('span', null, 'Black instead of dark gray', h('small', null, 'With the dark look. Saves battery on phones with an OLED screen.')), h('input', { type: 'checkbox', role: 'switch', checked: document.documentElement.dataset.ground === 'black', onchange: e => setRoot('ground', e.target.checked ? 'black' : '') })),
    h('div', null, h('button', { onclick: menuDialog }, 'Change the menu')));
}

function printingCard() {
  const { prefs } = app.data;
  return h('form', { class: 'panel', 'aria-label': 'Heat and pictures', onsubmit: async e => {
    e.preventDefault();
    const d = new FormData(e.target);
    try { await api('POST', '/api/prefs', { heatOff: +d.get('heatOff'), film: !!d.get('film'), camLight: !!d.get('camLight') }); toast('Saved'); } catch (x) { toast(x.message); }
  } }, h('h2', null, 'Heat and pictures'),
  field('Turn forgotten heat off after', select('heatOff', [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours']], prefs.heatOff), 'For heat turned on here while nothing is printing.'),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'film', checked: prefs.film }), h('span', null, 'Make a timelapse of every print', h('small', { class: 'dim', style: 'display:block' }, 'Print Bench takes a picture from time to time while printing. The last 100 are kept and show up under History.'))),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'camLight', checked: !!prefs.camLight }), h('span', null, 'Turn the chamber light on while a camera is open', h('small', { class: 'dim', style: 'display:block' }, 'So the picture is never dark. It goes off again when nobody watches, if it was off before.'))),
  h('div', null, h('button', null, 'Save')));
}

/** The quick buttons for heating up. */
function presetCard() {
  const rows = h('div', { class: 'presets' }), n = (name, v, max, label) => h('input', { name, type: 'number', min: '0', max, value: String(v), required: true, inputmode: 'numeric', 'aria-label': label });
  const add = ([t, a, b] = ['', 200, 60]) => {
    const row = [h('input', { name: 'name', required: true, maxlength: '20', value: t, placeholder: 'TPU', 'aria-label': 'Name' }), n('nozzle', a, '350', 'Nozzle (°C)'), n('bed', b, '120', 'Bed (°C)'), iconButton('trash', 'Remove this preset', () => row.forEach(x => x.remove()), { small: true })];
    rows.append(...row);
    return row[0];
  };
  app.data.prefs.presets.forEach(add);
  return h('form', { class: 'panel', 'aria-label': 'Heat presets', onsubmit: async e => {
    e.preventDefault();
    const d = new FormData(e.target), a = d.getAll('nozzle'), b = d.getAll('bed');
    try { await api('POST', '/api/prefs', { presets: d.getAll('name').map((t, i) => [t, +a[i], +b[i]]) }); toast('Saved'); } catch (x) { toast(x.message); }
  } }, h('h2', null, 'Heat presets'), h('p', { class: 'dim' }, 'The quick buttons for heating up a printer.'),
  h('div', { class: 'presets head', 'aria-hidden': 'true' }, ['Name', 'Nozzle °C', 'Bed °C', ''].map(t => h('span', { class: 'dim small' }, t))), rows,
  h('div', { class: 'row' }, h('button', null, 'Save'), h('button', { type: 'button', onclick: () => add().focus() }, 'Add a preset')));
}

function costCard() {
  const { prefs, printers } = app.data, n = (name, value, max) => h('input', { name, type: 'number', min: '0', max, step: 'any', inputmode: 'decimal', value: value ? String(value) : '', placeholder: 'Not set' });
  return h('form', { class: 'panel', 'aria-label': 'Costs', onsubmit: async e => {
    e.preventDefault();
    const d = new FormData(e.target), v = k => +d.get(k) || 0;
    try { await api('POST', '/api/prefs', { price: v('price'), currency: d.get('currency'), kwh: v('kwh'), labor: v('labor'), markup: v('markup'), machines: Object.fromEntries(printers.map(p => [p.id, [v(`w${p.id}`), v(`h${p.id}`)]])) }); toast('Saved'); } catch (x) { toast(x.message); }
  } }, h('h2', null, 'Costs'), h('p', { class: 'dim' }, 'Fill in what you want counted. Each print keeps the cost it had when it ended.'),
  h('div', { class: 'pair' }, field('Filament per kg', n('price', prefs.price, '10000'), 'A spool with its own price uses that.'), field('Currency', h('input', { name: 'currency', maxlength: '4', value: prefs.currency }))),
  h('div', { class: 'pair' }, field('Electricity per kWh', n('kwh', prefs.kwh, '100')), field('Your time per hour', n('labor', prefs.labor, '10000'), 'For the price of a project.')),
  h('div', { class: 'pair' }, field('Markup (%)', n('markup', prefs.markup, '1000'), 'For the price of a project.')),
  printers.length > 0 && h('div', { class: 'machines' }, h('span', { class: 'dim small' }, 'Printer'), h('span', { class: 'dim small' }, 'Average watts'), h('span', { class: 'dim small' }, 'Wear per hour'), printers.map(p => { const [w, c] = prefs.machines[p.id] || [], a = n(`w${p.id}`, w, '5000'), b = n(`h${p.id}`, c, '1000'); a.setAttribute('aria-label', `${p.name}, average watts`); b.setAttribute('aria-label', `${p.name}, wear per hour`); return [h('span', { class: 'clip' }, p.name), a, b]; })),
  printers.length > 0 && h('p', { class: 'dim small' }, 'A plug that measures power shows the average watts over a print. For wear, divide what the printer cost by the hours you expect from it.'),
  h('div', null, h('button', null, 'Save')));
}

function passwordCard() {
  return card('Password', h('div', null, h('button', { onclick: () => passwordDialog(true, true) }, 'Change password')));
}

function passwordDialog(has, web) {
  open(has ? 'Change the password' : 'Set a password', [
    h('p', null, has ? 'Every phone and browser will need to sign in again.' : "You will type this once on each phone. Use one you don't use anywhere else."),
    web && field('Current password', h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' })),
    field(web ? 'New password' : 'Password', h('input', { name: 'password', type: 'password', minlength: '10', maxlength: '200', required: true, autocomplete: 'new-password' }), 'At least 10 characters.'),
  ], 'Save password', async d => { await api('POST', '/api/setup/password', { password: d.get('password'), current: d.get('current') }); if (web) hooks.signedOut(); else await loadSetup(); });
}

function phoneCard({ phone, hasPassword, qr }) {
  const help = h('div', { class: 'stack', hidden: true });
  const turn = on => act(async () => {
    try { await api('POST', '/api/setup/phone', { on }); await loadSetup(); } catch (e) {
      if (!e.link && !e.command) throw e;
      help.hidden = false;
      help.replaceChildren(h('p', { class: 'note' }, e.message), e.link ? out(e.link, 'Open Tailscale') : h('code', null, e.command));
    }
  });
  const step = (done, title, ...kids) => h('li', { class: done ? 'done' : '' }, h('h3', null, title), kids);
  return card('Use it from your phone, anywhere',
    phone.public && h('p', { class: 'error' }, 'Tailscale Funnel is on for this address, so it can be reached from the public internet. Turn Funnel off in Tailscale.'),
    h('ol', { class: 'steps' },
      step(hasPassword, 'Set a password', h('div', null, h('button', { class: hasPassword ? '' : 'primary', onclick: () => passwordDialog(hasPassword) }, hasPassword ? 'Change password' : 'Set password'))),
      step(phone.running, 'Connect this PC with Tailscale', phone.running ? h('p', { class: 'dim' }, 'Connected.') : [
        h('p', { class: 'dim' }, phone.installed ? 'Tailscale is installed. Open it from the Windows tray and sign in.'
          : 'Tailscale is an app that makes a private link between your own devices. Install it on this PC and on your phone, and sign in to both with the same account.'),
        h('div', { class: 'row' }, !phone.installed && out('https://tailscale.com/download', 'Get Tailscale'), h('button', { onclick: then(async () => {}) }, 'Check again'))]),
      step(phone.on, 'Turn on phone access', phone.taken && h('p', { class: 'note' }, 'Tailscale on this PC already shares something else at this address.'),
        h('div', null, h('button', { class: phone.on ? '' : 'primary', disabled: !phone.running || !hasPassword, onclick: turn(!phone.on) }, phone.on ? 'Turn off' : 'Turn on')), help),
      step(false, 'Open it on your phone', phone.on
        ? h('div', { class: 'now' }, h('img', { class: 'qr', src: qr, alt: 'QR code for the address' }), h('div', { class: 'stack' }, out(phone.url, phone.url),
          h('p', { class: 'dim' }, 'Scan this with Tailscale connected on the phone, then sign in. Add it to your home screen from the browser menu (on iPhone, Share > Add to Home Screen), and open it from there to turn on alerts.')))
        : h('p', { class: 'dim' }, 'A code to scan appears here once the steps above are done.'))));
}

const topic = () => `https://ntfy.sh/print-bench-${[...crypto.getRandomValues(new Uint8Array(12))].map(b => (b % 36).toString(36)).join('')}`;
const SOUNDS = ['pushover', 'bike', 'bugle', 'cashregister', 'classical', 'cosmic', 'falling', 'gamelan', 'incoming', 'intermission', 'magic', 'mechanical', 'pianobar', 'siren', 'spacealarm', 'tugboat', 'alien', 'climb', 'persistent', 'echo', 'updown', 'vibrate', 'none'];
const KIND = { done: 'Finished prints', problem: 'Problems', start: 'Started prints', layer: 'First layer done', progress: 'Progress at 25, 50 and 75%', care: 'Maintenance due', ask: 'Print requests', tips: 'AI advice after a failed print or a printer error', deals: 'Daily filament prices', digest: 'Evening summary of the day' }, STYLE = [['discord', 'Discord'], ['slack', 'Slack'], ['ntfy', 'ntfy (phone app)'], ['gotify', 'Gotify'], ['json', 'Something else (JSON)']];
/** Messages to a chat channel or another program. The address itself is never shown again. */
function hookCard(list) {
  const ntfy = h('p', { class: 'note', hidden: true }, 'Install the ntfy app on your phone and subscribe to this topic there. Anyone who knows the address can read the messages, so keep it to yourself. This works without an encrypted address.');
  const where = e => { const on = e.target.value === 'ntfy', box = e.target.form.elements.url; ntfy.hidden = !on; if (on && !box.value) box.value = topic(); };
  const add = () => open('Send messages somewhere', [
    h('div', { class: 'pair' }, field('Where', select('style', STYLE, 'discord', { onchange: where })), field('Name', h('input', { name: 'name', required: true, maxlength: '40', placeholder: 'Workshop channel' }))),
    field('Webhook address', h('input', { name: 'url', type: 'url', required: true, maxlength: '500', autocomplete: 'off', placeholder: 'https://' }), 'In Discord: channel settings, Integrations, Webhooks. In Slack: an app with Incoming Webhooks. For Gotify: your server, /message?token= and an app token. Treat it like a password.'),
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: ['done', 'problem', 'care', 'ask'].includes(k) }), h('span', null, t)))),
    ntfy, h('p', { class: 'note' }, 'Printer and print names are sent to that service.'),
  ], 'Add', async d => { await api('POST', '/api/hooks', { name: d.get('name'), url: d.get('url'), style: d.get('style'), kinds: Object.keys(KIND).filter(k => d.get(k)) }); await loadSetup(); });
  const pushover = () => open('Pushover', [
    h('p', { class: 'dim small' }, 'Pushover is a phone app with a one-time price. Sign in on pushover.net: your user key is on the first page. Then create an application there and copy its API token.'),
    h('div', { class: 'pair' }, field('User key', h('input', { name: 'user', required: true, autocomplete: 'off', spellcheck: 'false', maxlength: '30' })), field('API token', h('input', { name: 'token', type: 'password', required: true, autocomplete: 'off', maxlength: '30' }))),
    field('Sound', select('sound', SOUNDS.map(x => [x, x === 'none' ? 'Silent' : x[0].toUpperCase() + x.slice(1)]), 'pushover')),
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: ['done', 'problem', 'care'].includes(k) }), h('span', null, t)))),
    h('p', { class: 'note' }, 'Printer and print names are sent to Pushover. Problems are sent as high priority.'),
  ], 'Add', async d => { await api('POST', '/api/hooks', { style: 'pushover', name: 'Pushover', user: d.get('user'), token: d.get('token'), sound: d.get('sound'), kinds: Object.keys(KIND).filter(k => d.get(k)) }); await loadSetup(); });
  const text = () => open('Text my phone', [
    h('p', { class: 'dim small' }, 'Texts are sent through Twilio, from a phone number you rent there (about a dollar a month, plus about a cent a text in the US). Sign up at twilio.com, get a number, then copy the Account SID and Auth Token from the Twilio console. US numbers need Twilio\'s texting registration before texts arrive.'),
    h('div', { class: 'pair' }, field('Account SID', h('input', { name: 'sid', required: true, autocomplete: 'off', spellcheck: 'false', maxlength: '40', placeholder: 'AC…' })), field('Auth Token', h('input', { name: 'token', type: 'password', required: true, autocomplete: 'off', maxlength: '40' }))),
    h('div', { class: 'pair' }, field('Twilio number', h('input', { name: 'from', type: 'tel', required: true, maxlength: '20', placeholder: '+15551234567' })), field('Your mobile', h('input', { name: 'to', type: 'tel', required: true, maxlength: '20', placeholder: '+15557654321' }))),
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: ['done', 'problem', 'tips'].includes(k) }), h('span', null, t)))),
    h('p', { class: 'note' }, 'Printer and print names go to Twilio and your phone company. Each text costs a little, so leave progress off.'),
  ], 'Add', async d => { await api('POST', '/api/hooks', { style: 'sms', name: 'Texts', sid: d.get('sid'), token: d.get('token'), from: d.get('from'), to: d.get('to'), kinds: Object.keys(KIND).filter(k => d.get(k)) }); await loadSetup(); });
  const email = () => open('Email', [
    h('p', { class: 'dim small' }, 'Emails are sent from your own mail account. For Gmail, Outlook, iCloud and Yahoo, make an app password in that account\'s security settings (it needs two-step sign-in on) and use it here instead of your usual password.'),
    h('div', { class: 'pair' }, field('Send from', h('input', { name: 'user', type: 'email', required: true, autocomplete: 'off', maxlength: '120', placeholder: 'you@gmail.com' })), field('App password', h('input', { name: 'pass', type: 'password', required: true, autocomplete: 'new-password', maxlength: '200' }))),
    field('Send to', h('input', { name: 'to', type: 'email', maxlength: '120', placeholder: 'The same address' }), 'Another address if you like, such as a family member\'s.'),
    h('details', null, h('summary', null, 'Mail server'), h('p', { class: 'dim small' }, 'Filled in for Gmail, Outlook, iCloud, Yahoo, Proton and Fastmail. For others, see your provider\'s help pages.'),
      h('div', { class: 'pair' }, field('Server', h('input', { name: 'host', maxlength: '120', autocomplete: 'off', spellcheck: 'false', placeholder: 'smtp.example.com' })), field('Port', select('port', [['465', '465 (encrypted)'], ['587', '587 (STARTTLS)']], '465')))),
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: ['done', 'problem', 'care', 'digest'].includes(k) }), h('span', null, t)))),
    h('p', { class: 'note' }, 'A test email is sent when you press Add. Printer and print names go to your mail provider.'),
  ], 'Add', async d => { await api('POST', '/api/hooks', { style: 'email', name: 'Email', user: d.get('user'), pass: d.get('pass'), to: d.get('to'), host: d.get('host'), port: d.get('host') ? +d.get('port') : 0, kinds: Object.keys(KIND).filter(k => d.get(k)) }); await loadSetup(); });
  const telegram = () => open('Telegram', [
    h('ol', { class: 'plain' }, h('li', null, 'In Telegram, write to @BotFather, send /newbot and follow along. It gives you a token.'), h('li', null, 'Open your new bot and press Start, or add it to a group and write something there.'), h('li', null, 'Paste the token here.')),
    field('Token', h('input', { name: 'token', type: 'password', required: true, autocomplete: 'off', maxlength: '90' })), field('Chat', h('input', { name: 'chat', maxlength: '42', autocomplete: 'off', placeholder: 'Found by itself' }), 'Leave it empty: Print Bench takes the chat that wrote to the bot last.'),
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: ['done', 'problem', 'care'].includes(k) }), h('span', null, t)))),
    h('p', { class: 'note' }, 'Printer and print names are sent to Telegram.'),
  ], 'Add', async d => { await api('POST', '/api/hooks', { style: 'telegram', name: 'Telegram', token: d.get('token'), chat: d.get('chat'), kinds: Object.keys(KIND).filter(k => d.get(k)) }); await loadSetup(); });
  const hours = Array.from({ length: 24 }, (_, i) => [i, new Date(2024, 0, 1, i).toLocaleTimeString([], { hour: 'numeric' })]);
  const change = x => { const all = app.data.printers, q = x.options.quiet, mine = x.options.printers; open(`What ${x.name} sends`, [
    h('div', { class: 'stack' }, Object.entries(KIND).map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: x.kinds.includes(k) }), h('span', null, t)))),
    all.length > 1 && [h('h3', null, 'From'), h('div', { class: 'stack' }, all.map(p => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'printer', value: String(p.id), checked: !mine || mine.includes(p.id) }), h('span', null, p.name))))],
    h('h3', null, 'At night'), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'quiet', checked: !!q }), h('span', null, 'Quiet hours: only send problems')),
    h('div', { class: 'pair' }, field('From', select('from', hours, q?.from ?? 22)), field('Until', select('to', hours, q?.to ?? 7)))],
  'Save', async d => { const on = d.getAll('printer').map(Number), tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (all.length > 1 && !on.length) throw new Error('Choose at least one printer.');
    await api('POST', `/api/hooks/${x.id}/when`, { kinds: Object.keys(KIND).filter(k => d.get(k)), options: { ...(all.length > 1 && on.length < all.length && { printers: on }), ...(d.get('quiet') && { quiet: { from: +d.get('from'), to: +d.get('to'), tz } }) } }); await loadSetup(); }); };
  return card('Email, texts, Pushover, Telegram, Discord, Slack, ntfy, Gotify and more', h('p', { class: 'dim' }, 'An email, text or message when a print finishes or fails, a printer reports an error, or maintenance is due. It works for every printer.'),
    list.length > 0 && h('ul', { class: 'queue' }, list.map(x => h('li', null, h('div', { class: 'row between' }, h('div', { class: 'grow' }, h('p', { class: 'clip' }, x.name), h('p', { class: 'dim small clip' }, `${x.host}: ${x.kinds.map(k => (/^AI/.test(KIND[k]) ? KIND[k] : KIND[k].toLowerCase())).join(', ')}`), (x.options.quiet || x.options.printers) && h('p', { class: 'dim small clip' }, [x.options.printers && `only ${app.data.printers.filter(p => x.options.printers.includes(p.id)).map(p => p.name).join(', ')}`, x.options.quiet && 'quiet at night'].filter(Boolean).join(', '))),
      h('button', { 'aria-label': `Change what ${x.name} sends`, onclick: () => change(x) }, 'Change'),
      h('button', { 'aria-label': `Test ${x.name}`, onclick: act(async () => { await api('POST', `/api/hooks/${x.id}/test`, {}); toast('Test message sent'); }) }, 'Test'), h('button', { class: 'danger', 'aria-label': `Remove ${x.name}`, onclick: then(() => api('DELETE', `/api/hooks/${x.id}`)) }, 'Remove'))))),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: email }, 'Email me'), h('button', { onclick: text }, 'Text my phone'), h('button', { onclick: pushover }, 'Pushover'), h('button', { onclick: telegram }, 'Telegram'), h('button', { onclick: add }, 'Add another service')));
}

function devicesCard({ sessions }) {
  return card('Signed-in devices', !sessions.length ? h('p', { class: 'dim' }, 'None yet.') : h('ul', { class: 'queue' }, sessions.map(x => h('li', null, h('div', { class: 'row between' },
    h('div', { class: 'grow' }, h('p', null, x.person ? `${x.person}: ${x.name}` : x.name, x.me && h('span', { class: 'tag' }, 'This one')), h('p', { class: 'dim small' }, `Last used ${new Date(x.seen).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`)),
    !x.me && app.me.admin && h('button', { class: 'danger', onclick: then(() => api('DELETE', `/api/sessions/${x.id}`)) }, 'Sign out'))))));
}

function startCard({ autostart }) {
  return card('Keep it running',
    h('p', { class: 'dim' }, 'Cameras, alerts and phone access only work while this PC is on and awake. Set sleep to Never in Windows power settings if you want it always available.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: autostart, onchange: async e => {
      const { target } = e;
      try { await api('POST', '/api/setup/autostart', { on: target.checked }); } catch (x) { target.checked = !target.checked; toast(x.message); }
    } }), h('span', null, 'Start Print Bench when I sign in to Windows')));
}

function signOutCard({ web }) {
  return card('This device', !web && h('p', { class: 'dim' }, 'Printers and phone access are set up in Print Bench on your PC.'), h('div', null, h('button', { onclick: act(async () => {
    const sub = await subscription().catch(() => null);
    if (sub) { await api('POST', '/api/alerts/off', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    await api('POST', '/api/signout', {});
    hooks.signedOut();
  }, true) }, 'Sign out')));
}

/** first is true on a new server, where the visitor sets the password with the code from its log. */
export function signInForm(done, first) {
  const code = h('input', { name: 'code2', autocomplete: 'one-time-code', maxlength: '12', placeholder: '123456' }), second = h('div', { hidden: true }, field('Code from your authenticator app', code, 'Or one of your backup codes.'));
  const error = h('p', { class: 'error', role: 'alert', hidden: true }), button = h('button', { class: 'primary' }, first ? 'Set password and sign in' : 'Sign in');
  return h('form', { class: 'signin', onsubmit: async e => {
    e.preventDefault();
    button.disabled = true; error.hidden = true;
    try { const d = new FormData(e.target); await api('POST', first ? '/api/first' : '/api/signin', { password: d.get('password'), code: d.get('code'), person: d.get('person'), code2: d.get('code2') }); await done(); } catch (x) { if (x.second) { const now = second.hidden; second.hidden = false; code.value = ''; code.focus(); if (now) return; } error.textContent = x.message; error.hidden = false; } finally { button.disabled = false; }
  } }, h('img', { src: '/icon-192.png', alt: '', width: '52', height: '52' }), h('h2', null, first ? 'Set up Print Bench' : 'Sign in to Print Bench'),
  first && h('p', { class: 'dim' }, 'Your server wrote a setup code in its log when it started. With Docker, see it with:'), first && h('code', null, 'docker compose logs'),
  first && field('Setup code', h('input', { name: 'code', required: true, autocomplete: 'off', autocapitalize: 'characters', placeholder: 'ABCDE-12345' })),
  first ? h('input', { type: 'text', name: 'username', value: 'Print Bench', autocomplete: 'username', hidden: true }) : field('Name', h('input', { name: 'person', maxlength: '40', autocomplete: 'username', autocapitalize: 'words' }), 'Leave this empty if you are the owner.'),
  field(first ? 'Choose a password' : 'Password', h('input', { name: 'password', type: 'password', required: true, ...(first ? { minlength: '10', maxlength: '200', autocomplete: 'new-password' } : { autocomplete: 'current-password' }) }), first ? "At least 10 characters. Use one you don't use anywhere else." : ''), second, error, button);
}
