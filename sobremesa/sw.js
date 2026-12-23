/* Sobremesa — Service Worker (Cache First, 100% offline tras la primera carga)
   REGLA: cada cambio de código sube la versión de CACHE (v1 → v2 → v3…),
   si no el equipo sigue sirviendo la versión vieja para siempre. */
const CACHE = 'sobremesa-v4';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'questions.js',
  'manifest.json',
  'assets/icon.svg',
  'assets/apple-touch-icon.png',
  'assets/icon-192.png',
  'assets/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
