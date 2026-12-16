// Runs in the background so alerts arrive while the app is closed, and keeps a copy of the page itself
// so the app still opens, and can say what is wrong, when your PC can't be reached.
const CACHE = 'page-32', PAGE = ['/', '/style.css', '/theme.js', '/app.js', '/ui.js', '/common.js', '/live.js', '/jobs.js', '/printer.js', '/printers.js', '/fleet.js', '/queue.js', '/care.js', '/library.js', '/temps.js', '/stats.js', '/tally.js', '/setup.js', '/connect.js', '/spools.js', '/match.js', '/home.js', '/projects.js', '/cost.js', '/plan.js', '/timeline.js', '/viewer.js', '/wall.js', '/search.js', '/many.js', '/asks.js', '/art.js', '/programs.js', '/slicer.js', '/klipper.js', '/finder.js', '/world.js', '/shop.js', '/buy.js', '/parts.js', '/goods.js', '/deals.js', '/trends.js', '/friendlinks.js', '/bambu.js', '/smarthome.js', '/filament.js', '/extras.js', '/desk.js', '/phone.js', '/icon-192.png', '/logo.svg', '/manifest.webmanifest'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGE))); });
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !PAGE.includes(url.pathname)) return; // never printer data
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(6000) });
      if (r.ok) { e.waitUntil(cache.put(url.pathname, r.clone())); return r; }
      return await cache.match(url.pathname) || r; // the link to the PC can answer with its own error page
    } catch { return await cache.match(url.pathname) || Response.error(); }
  })());
});
self.addEventListener('push', e => {
  const m = e.data ? e.data.json() : { title: 'Print Bench', body: '' };
  // One line per printer for how it is going, and one for its problems, so progress never covers a problem.
  const tag = m.printerId ? `${m.kind === 'problem' ? 'problem' : 'printer'}-${m.printerId}` : undefined;
  e.waitUntil(self.registration.showNotification(m.title, { body: m.body, icon: '/icon-192.png', badge: '/icon-192.png', tag, renotify: !!tag && !m.silent, silent: !!m.silent, ...(m.image && { image: m.image }),
    data: { go: m.printerId ? `printer/${m.printerId}` : m.kind === 'ask' ? 'queue' : 'home', printerId: m.printerId }, actions: m.pause && m.kind !== 'progress' ? [{ action: 'pause', title: 'Pause the print' }, { action: 'look', title: 'Look' }] : [] }));
});
self.addEventListener('notificationclick', e => {
  const { go = 'home', printerId } = e.notification.data || {};
  e.notification.close();
  if (e.action === 'pause') {
    e.waitUntil((async () => {
      let text = "Print Bench can't be reached, so nothing was paused.";
      try { const r = await fetch(`/api/printers/${printerId}/control`, { method: 'POST', headers: { 'X-Print-Bench': '1' }, body: '{"action":"pause"}' }); text = r.ok ? 'The print is paused.' : (await r.json()).error; } catch { /* said above */ }
      await self.registration.showNotification('Print Bench', { body: text, icon: '/icon-192.png', tag: `problem-${printerId}`, data: { go, printerId } });
    })());
    return;
  }
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(all => { if (!all[0]) return self.clients.openWindow(`/#${go}`); all[0].postMessage({ go }); return all[0].focus(); }));
});
