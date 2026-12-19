// When this page runs inside the Print Bench app for Windows or Android. The app does what a page can't: alerts while
// it is closed, starting with the computer, and saving files. In a browser, native is '' and nothing here does anything.
const droid = window.PrintBenchApp, win = window.PrintBenchWin && window.chrome?.webview;
export const native = droid ? 'android' : win ? 'windows' : '';
/** What the app says about itself: { version, server, alerts: { kinds, options } or null, start, helper, ... }. */
export let shell = {};
const waiting = new Set();
export const tell = m => { if (droid) droid.post(JSON.stringify(m)); else win?.postMessage(m); };
/** Asks the app to do something and waits until it answers with its new state. An answer can say why it did not work. */
export const change = (m, ms = 60000) => new Promise((ok, no) => {
  const done = s => { clearTimeout(t); waiting.delete(done); if (s.error) no(new Error(s.error)); else ok(s); }, t = setTimeout(() => { waiting.delete(done); no(new Error('The app did not answer. Close and open it again.')); }, ms);
  waiting.add(done); tell(m);
});
const on = (name, fn) => addEventListener(`native-${name}`, e => fn(e.detail));
const hears = [];
on('state', s => { const { error, ...rest } = s; shell = rest; for (const f of [...waiting]) f(s); for (const f of hears) f(shell); });
export const onShell = fn => hears.push(fn);
on('go', go => { location.hash = String(go).replace(/^#/, ''); });
/** fn gets { added } for a file the app has sent to Print Bench, or { text } for a shared link. Kept until the page can take it. */
let take = null; const early = [];
on('share', x => (take ? take(x) : early.push(x)));
export const onShare = fn => { take = fn; for (const x of early.splice(0)) fn(x); };

/** A new tab that has to open during the click. In the app there are no tabs: it hands the address to the browser. */
export const newTab = () => { const t = native ? null : window.open('', '_blank'); if (t) t.opener = null; return t; };
/** Opens another site: in a new tab, or from the app in the browser. */
export const openSite = url => { if (native) location.href = url; else { const a = document.createElement('a'); Object.assign(a, { href: url, target: '_blank', rel: 'noopener noreferrer' }); a.click(); } };

export const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
/** Saves something the page made as a file. Android's web view can't do that by itself. */
export async function saveBlob(blob, name) {
  if (droid) return tell({ do: 'save', name, type: blob.type || 'application/octet-stream', data: await base64(blob) });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  Object.assign(a, { href: url, download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// On Windows the page listens for alerts and hands them to the app, which shows them, also when its window is closed.
// On Android the app listens by itself, because the page stops there when it is not in front.
// It also remembers whether something was printing. When the server then stays silent for some minutes, it says so: a server
// that is down can't send an alert about itself.
const SILENT_MS = 4 * 60000;
export function silenceWatch(tellUser) {
  let names = [], gone = 0, told = false, mark = 0;
  return {
    /** Something was heard. now: what the printers are doing, when it was said. */
    heard(now) {
      if (now) names = now.filter(p => ['printing', 'preparing', 'paused'].includes(p.state)).map(p => p.name);
      gone = 0; mark = 0;
      if (told && now) { told = false; tellUser({ kind: 'problem', title: 'Print Bench answers again', body: names.length ? `Still printing: ${names.join(', ')}.` : 'Nothing is printing now.' }); }
    },
    /** Not reached. Only time spent trying counts, so a PC that slept doesn't raise the alarm when it wakes. */
    failed(at = Date.now(), online = true) {
      if (!online) { mark = 0; return; }
      gone += mark ? Math.min(at - mark, 80000) : 0; mark = at;
      if (told || !names.length || gone < SILENT_MS) return;
      told = true; tellUser({ kind: 'problem', title: "Print Bench doesn't answer", body: `${names.join(' and ')} ${names.length === 1 ? 'was' : 'were'} printing when it was last heard, about ${Math.round(gone / 60000) + 1} minutes ago. Prints go on by themselves, but nobody is watching them. Check that the server is on.` });
    },
  };
}
const silence = silenceWatch(a => { if ((shell.alerts?.kinds || []).includes('problem')) tell({ do: 'alert', ...a }); });
let line = null;
export async function listenForAlerts() {
  if (native !== 'windows') return;
  line?.abort(); const mine = line = new AbortController(); let since = 0;
  try { since = Number(localStorage.getItem('alertSeen')) || 0; } catch { /* kept in memory only */ }
  while (!mine.signal.aborted) {
    if (!shell.alerts) return;
    let quiet; const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => again.abort(), 70000); }, again = new AbortController(), stop = () => again.abort();
    mine.signal.addEventListener('abort', stop);
    try {
      heard();
      const r = await fetch(`/api/alerts/live?since=${since}&want=${encodeURIComponent(JSON.stringify(shell.alerts))}`, { signal: again.signal });
      if (r.status === 401) return;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader(); let text = '';
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        heard(); text += value; const lines = text.split('\n'); text = lines.pop();
        for (const l of lines) if (!l.trim()) silence.heard(); else { const a = JSON.parse(l); silence.heard(a.now); since = a.id; try { localStorage.setItem('alertSeen', String(since)); } catch { /* same */ } if (a.title) tell({ do: 'alert', ...a }); }
      }
    } catch { /* tried again below */ }
    clearTimeout(quiet); mine.signal.removeEventListener('abort', stop);
    if (!mine.signal.aborted) { silence.failed(Date.now(), navigator.onLine); await new Promise(r => setTimeout(r, 5000)); }
  }
}
let was; onShell(s => { const k = JSON.stringify(s.alerts ?? null); if (k !== was) { was = k; listenForAlerts(); } });
if (native) { document.documentElement.dataset.app = native; tell({ do: 'hello' }); }
