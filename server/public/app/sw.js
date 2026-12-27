// Garde l'app sur le téléphone : elle s'ouvre tout de suite, même sans réseau.
// Changer KEEP à chaque mise en ligne : l'iPhone prend alors la nouvelle version en fond, pour l'ouverture suivante.
const KEEP = 'konvert-4';
const FILES = ['/app', '/app/app.css', '/app/glass.js', '/app/app.js', '/app/intro.js', '/app/pull.webp', '/app/texts.js', '/app/ghost.webp', '/app/fonts/onest.woff2', '/app/fonts/bricolage.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((n) => n !== KEEP).map((n) => caches.delete(n))))));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith(caches.open(KEEP).then((c) => c.match(u.pathname)).then((r) => r || fetch(e.request)));
});
