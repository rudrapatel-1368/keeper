// Opens without a connection. Always prefers the network, so updates arrive straight away.
const CACHE = 'keeper-10';
const FILES = ['./', 'styles.css', 'config.js', 'js/app.js', 'js/core.js', 'js/store.js', 'js/sync.js', 'js/scene.js', 'js/friends.js', 'js/voyage.js', 'js/avatars.js', 'manifest.webmanifest', 'icons/192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  // The page where an app asks to connect is never saved: its address names a one-off request.
  if (/\/connect(\.html)?(\/|$)/.test(u.pathname)) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) || Response.error()));
});
