// Garde l'app sur le téléphone : elle s'ouvre tout de suite, même sans réseau.
// Changer KEEP à chaque mise en ligne : l'iPhone prend alors la nouvelle version en fond, pour l'ouverture suivante.
const KEEP = 'konvert-11';
const FILES = ['/app', '/app/app.css', '/app/glass.js', '/app/app.js', '/app/intro.js', '/app/island.js', '/app/notify.js', '/app/pull.webp', '/app/hello.webp', '/app/pages.js', '/app/choice.js', '/app/shelf.js', '/app/people.js', '/app/groups.js', '/app/play.js', '/app/grow.js', '/app/settings.js', ...['lang-data', 'i18n', 'formats', 'wardrobe', 'extra', 'progress', 'chat-kit', 'together', 'games', 'tune', 'home', 'qr', 'about'].map((f) => `/app/k/${f}.js`), '/app/k/chat-kit.css', ...['love', 'haha', 'wow', 'cool', 'party', 'sad'].map((f) => `/app/k/img/react/${f}.webp`), '/app/texts.js', '/app/ghost.webp', '/app/fonts/onest.woff2', '/app/fonts/bricolage.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(KEEP).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((n) => n !== KEEP).map((n) => caches.delete(n))))));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith(caches.open(KEEP).then((c) => c.match(u.pathname)).then((r) => r || fetch(e.request)));
});

// Notifications : le serveur envoie le titre et le texte, déjà dans la bonne langue
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* illisible : on prévient quand même, l'iPhone l'exige */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Konvert', { body: d.body || '', tag: d.tag, icon: '/app/icon.png', data: d.open || '' }),
    self.navigator.setAppBadge?.().catch(() => {}),
  ]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const open = String(e.notification.data || '');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const w = list.find((c) => new URL(c.url).pathname === '/app');
    if (!w) return self.clients.openWindow(`/app?open=${encodeURIComponent(open)}`);
    await w.focus().catch(() => {});
    w.postMessage({ open });
  }));
});
