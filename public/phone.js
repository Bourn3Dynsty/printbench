// Print Bench as an app on your phone: putting it on the home screen, and what it may tell you.
import { h, api, act, field, select, toast } from './ui.js';
import { app } from './common.js';
import { native, shell, change, tell } from './native.js';

const canAlert = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const worker = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);
export const subscription = async () => (canAlert ? await (await worker)?.pushManager.getSubscription() ?? null : null);
const card = (title, ...kids) => h('section', { class: 'panel', 'aria-label': title }, h('h2', null, title), kids);
const then = (fn, reload) => act(async () => { await fn(); await reload(); }, true);

const ios = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1), phone = ios || /Android/.test(navigator.userAgent);
const installed = () => !!native || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let offer = null, alertsOn = null;
const redraw = () => { if (app.data) app.render(true); };
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; redraw(); });
addEventListener('appinstalled', () => { offer = null; redraw(); });
if (isSecureContext && phone) subscription().then(s => { alertsOn = !!s; redraw(); }, () => {});
const install = () => h('button', { class: 'primary', onclick: act(async () => { await offer.prompt(); offer = null; redraw(); }, true) }, 'Install the app');
const HOW = ios ? 'In Safari, choose Share, then Add to Home Screen. Open Print Bench from there, not from Safari.' : 'In the browser menu, choose Add to Home screen or Install app, then open it from there.';

const putAway = () => { try { return localStorage.getItem('phoneHint') === 'no'; } catch { return true; } };
/** On a phone, until it is set up there or put away. */
export function phoneHint() {
  if (native || !phone || !isSecureContext || putAway() || (installed() && alertsOn !== false)) return null;
  return h('div', { class: 'note row between' },
    h('div', { class: 'grow' }, h('p', null, h('b', null, installed() ? 'Hear about your prints' : 'Keep Print Bench on your phone')), h('p', { class: 'small' }, installed() ? 'Get an alert when a print finishes, fails or needs you.' : offer ? 'It opens like any other app and can send you alerts.' : HOW)),
    h('div', { class: 'row' }, installed() ? h('button', { class: 'primary', onclick: () => app.go('setup') }, 'Turn on alerts') : offer && install(), h('button', { onclick: () => { try { localStorage.setItem('phoneHint', 'no'); } catch { /* private window */ } redraw(); } }, 'Not now')));
}

/** The steps from "only in a browser at home" to an app on the phone that works anywhere. */
export function appCard(st) {
  if (native) return null;
  const title = 'Print Bench on your phone';
  if (phone) {
    return card(title, !isSecureContext ? [h('p', { class: 'dim' }, 'This address is not encrypted, so the app and its alerts are not available here.'), st.phoneUrl ? h('p', null, 'Open this one instead: ', h('a', { href: st.phoneUrl }, st.phoneUrl)) : h('p', null, 'Open Settings on a computer to set up an encrypted address.')]
      : installed() ? h('p', { class: 'dim' }, 'Installed on this phone.') : [h('p', { class: 'dim' }, offer ? 'It opens like any other app and can send you alerts.' : HOW), offer && h('div', null, install())]);
  }
  if (!st.web) return null;
  const step = (done, t, ...kids) => h('li', { class: done ? 'done' : '' }, h('h3', null, t), kids), home = /^(localhost|127\.)/.test(location.hostname) ? `http://<your server's address>:${st.port}` : st.url;
  return card(title, h('p', { class: 'dim' }, 'See your printers, control them and get alerts, at home and away, without Bambu Handy.'), h('ol', { class: 'steps' },
    step(!!st.phoneUrl, 'Make an encrypted address', st.phoneUrl ? h('p', { class: 'dim' }, 'Ready.') : [
      h('p', { class: 'dim' }, 'Phones only allow apps and alerts on an encrypted address. Tailscale makes a private link between your own devices, and Print Bench can bring it along. Run this on the server:'), h('code', null, 'docker compose --profile phone up -d'),
      h('p', { class: 'dim' }, 'Then open the sign-in link that this shows:'), h('code', null, 'docker compose logs phone'),
      h('p', { class: 'dim small' }, 'On the Tailscale website, under DNS, turn on MagicDNS and HTTPS Certificates. Then install Tailscale on this computer too, open the https address of the machine named print-bench, and sign in once. This page remembers it.'),
      h('p', { class: 'dim small' }, 'Already have Tailscale on the server? Then run this instead, and open the https address it prints:'), h('code', null, `tailscale serve --bg ${st.port}`)]),
    step(false, 'Get your phone ready', h('p', { class: 'dim' }, 'Install the Tailscale app on your phone and sign in with the same account. Leave it connected.')),
    step(false, 'Open it on your phone', st.phoneUrl ? h('div', { class: 'now' }, h('img', { class: 'qr', src: st.phoneQr, alt: 'QR code for the address' }), h('div', { class: 'stack' }, h('p', null, st.phoneUrl), h('p', { class: 'dim small' }, 'Scan this with your phone, sign in, add it to your home screen, and turn on alerts under Settings there.')))
      : h('p', { class: 'dim' }, 'A code to scan appears here once the first step is done.'))),
  h('h3', null, 'Only at home'), h('p', { class: 'dim' }, 'Any device on your network can open this in its browser, without alerts:'), h('code', null, home), h('p', { class: 'dim small' }, 'That address is not encrypted. Never forward it through your router, and leave Tailscale Funnel off.'));
}

const size = n => `${(n / 1e6).toFixed(1)} MB`;
/** In a browser: where to get the apps. In the app: what it can do and its version. */
export function appsCard(apps, reload) {
  if (!native) {
    if (!apps.windows && !apps.android) return null;
    return card('Apps for Windows and Android', h('p', { class: 'dim' }, 'Print Bench in its own window or on your phone, connected to this server. Alerts arrive even while its window is closed, and at home they need no encrypted address.'),
      h('div', { class: 'row wrap' }, apps.windows && h('a', { class: 'button', href: apps.windows.link, download: 'Print-Bench.exe' }, `For Windows, ${size(apps.windows.size)}`), apps.android && h('a', { class: 'button', href: apps.android.link, download: 'Print-Bench.apk' }, `For Android, ${size(apps.android.size)}`)),
      h('p', { class: 'dim small' }, 'Windows may say it does not know the app: choose More info, then Run anyway. For Android, open this page on the phone, download the app, and allow your browser to install apps when it asks.'));
  }
  const newer = apps[native] && shell.version && apps[native].version !== shell.version, turn = (what, label, about) => h('label', { class: 'line' }, h('span', null, label, h('small', null, about)), h('input', { type: 'checkbox', role: 'switch', checked: !!shell[what], onchange: e => change({ do: what, on: e.target.checked }).then(reload, x => { toast(x.message); reload(); }) }));
  return card('This app', h('p', { class: 'dim' }, `Version ${shell.version || '?'}, connected to ${shell.server || location.origin}.`),
    newer && h('div', { class: 'note row between' }, h('span', null, `Version ${apps[native].version} is ready on your server.`), h('a', { class: 'button', href: apps[native].link, download: native === 'windows' ? 'Print-Bench.exe' : 'Print-Bench.apk' }, 'Download it')),
    newer && h('p', { class: 'dim small' }, 'Open the downloaded file to install it over this one. You stay signed in.'),
    native === 'windows' && turn('start', 'Start with Windows', 'It waits next to the clock and shows alerts.'),
    native === 'android' && shell.battery === false && h('div', { class: 'line' }, h('span', null, 'Let it run in the background', h('small', null, 'Android may delay alerts to save battery. Allow this app to run without limits to get them at once.')), h('button', { onclick: () => change({ do: 'battery' }).then(reload, x => toast(x.message)) }, 'Allow')),
    native === 'android' && h('p', { class: 'dim small' }, 'Home screen widget: hold an empty spot on your home screen, choose Widgets, then Print Bench. With alerts on it follows along at once, otherwise every half hour.'),
    h('div', null, h('button', { onclick: () => tell({ do: 'server' }) }, 'Connect to another server')));
}

const KINDS = [['problem', 'A print fails, pauses, loses contact or has a problem'], ['done', 'A print finishes, or drying is done'], ['layer', 'The first layer is done'], ['progress', 'Progress at 25, 50 and 75%, without a sound'], ['start', 'A print starts'], ['care', 'Maintenance or a nozzle is due, an AMS is damp, or a filament runs out soon'], ['tips', 'AI advice after a failed print or a printer error'], ['deals', 'Daily filament prices'], ['digest', 'Evening summary of the day']];
export function alertCard(st, sub, reload) {
  // In the app for Windows or Android the choices are kept in the app, which listens for alerts itself.
  const title = 'Alerts on this device', kinds = native ? shell.alerts?.kinds : sub && st.alerts.kinds, options = (native ? shell.alerts?.options : st.alerts.options) || {}, boss = ['owner', 'operator'].includes(app.me.role);
  const save = (list, more = options) => native ? change({ do: 'alerts', set: { kinds: list, options: more } }) : api('POST', '/api/alerts', { sub: sub.toJSON(), kinds: list, options: more });
  if (!native && !isSecureContext) return card(title, h('p', { class: 'dim' }, 'Browsers only allow alerts on an encrypted (https) address. Set one up as described on this page, or use the ntfy app: or Pushover, under Texts, Pushover, Discord, Slack, ntfy, Gotify and more.'));
  if (!native && !canAlert) return card(title, h('p', { class: 'dim' }, ios ? 'Add Print Bench to your home screen first (Share, then Add to Home Screen), and open it from there.' : "This browser can't receive alerts. Try Chrome, Edge or Safari."));
  if (!kinds) {
    return card(title, h('p', { class: 'dim' }, 'Get told when a print finishes, fails or needs you, also while this is closed.'),
      h('div', null, h('button', { class: 'primary', onclick: then(async () => {
        if (native) return save(['done', 'problem', 'layer', 'care', ...(boss ? ['ask'] : [])], {});
        if (await Notification.requestPermission() !== 'granted') throw new Error('Alerts are blocked. Allow notifications for Print Bench in your browser or phone settings.');
        const key = Uint8Array.from(atob(st.alerts.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
        try { sub = await (await worker).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); } catch { throw new Error("This browser couldn't turn on alerts."); }
        await save(['done', 'problem', 'layer', 'care', ...(boss ? ['ask'] : [])], {}); alertsOn = true;
      }, reload) }, 'Turn on alerts')));
  }
  const tick = (on, label, set) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: async e => {
    const { target } = e;
    try { await set(target.checked); await reload(); } catch (x) { target.checked = !target.checked; toast(x.message); }
  } }), h('span', null, label));
  const box = ([kind, label]) => tick(kinds.includes(kind), label, on => save(on ? [...kinds, kind] : kinds.filter(k => k !== kind)));
  const { printers } = app.data, mine = options.printers || printers.map(p => p.id), { quiet } = options, tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const pick = p => tick(mine.includes(p.id), p.name, on => {
    const list = printers.map(x => x.id).filter(id => (id === p.id ? on : mine.includes(id))), rest = { ...options };
    delete rest.printers; // all of them, also ones added later
    return save(kinds, list.length === printers.length ? rest : { ...rest, printers: list });
  });
  const hours = [...Array(24)].map((_, i) => [i, new Date(2000, 0, 1, i).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })]);
  const hour = (name, label) => field(label, select(name, hours, quiet[name], { onchange: e => save(kinds, { ...options, quiet: { ...quiet, [name]: +e.target.value, tz } }).then(reload, x => { toast(x.message); reload(); }) }));
  return card(title, native === 'android' && h('p', { class: 'dim small' }, 'While something prints, a bar among your notifications follows it until it is done, with a button to pause. Swipe it away to hide it for that print, or turn off "Running prints" in Android\'s settings.'), native && kinds.includes('problem') && h('p', { class: 'dim small' }, 'You also hear about it when Print Bench itself stops answering for a few minutes during a print.'), [...KINDS, ...(boss ? [['ask', 'Someone asks for a print']] : [])].map(box),
    printers.length > 1 && [h('h3', null, 'From'), printers.map(pick)],
    h('h3', null, 'At night'), tick(!!quiet, 'Quiet hours: only problems make a sound', on => save(kinds, { ...options, quiet: on ? { from: 22, to: 7, tz } : null })), quiet && h('div', { class: 'pair' }, hour('from', 'From'), hour('to', 'Until')),
    h('div', { class: 'row' }, h('button', { onclick: act(() => api('POST', '/api/alerts/test', native ? { app: true } : { endpoint: sub.endpoint }), true) }, 'Send a test'),
      h('button', { onclick: then(async () => { if (native) return change({ do: 'alerts', set: null }); await api('POST', '/api/alerts/off', { endpoint: sub.endpoint }); await sub.unsubscribe(); alertsOn = false; }, reload) }, 'Turn off')));
}
