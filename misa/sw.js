// Misa Dominica — service worker, cache-first.
// REGLA: cada cambio de código debe subir CACHE (v1 -> v2 -> v3...), si no
// el navegador sirve la versión vieja para siempre.
var CACHE = 'misa-dominica-v2';
var PRECACHE = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'voice.js',
  'data/calendario.json',
  'data/ciclo-a.json',
  'data/ciclo-b.json',
  'data/ciclo-c.json',
  'fonts/OpenDyslexic-Regular.woff',
  'fonts/OpenDyslexic-Bold.woff'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(PRECACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  var url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      if (cached) return cached;
      return fetch(event.request).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      });
    })
  );
});
