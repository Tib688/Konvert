// Garde l'app sur le téléphone pour qu'elle s'ouvre même sans réseau. Toujours la version en ligne d'abord.
const KEEP = 'konvert-3';
const FILES = ['/app', '/app/app.css', '/app/glass.js', '/app/app.js', '/app/intro.js', '/app/pull.webp', '/app/texts.js', '/app/ghost.webp', '/app/fonts/onest.woff2', '/app/fonts/bricolage.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((n) => n !== KEEP).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/app')) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && FILES.includes(u.pathname)) { const c = r.clone(); caches.open(KEEP).then((k) => k.put(u.pathname, c)); }
    return r;
  }).catch(() => caches.match(u.pathname)));
});
