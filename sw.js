const CACHE_NAME = 'fire-overtime-calc-v11';
const CORE_ASSETS = ['./', './index.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Pure Cache-First for instant offline launch; revalidate silently in waitUntil
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isNav = event.request.mode === 'navigate';
  const cacheKey = isNav ? './index.html' : event.request;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(cacheKey).then((cached) => {
        const bgUpdate = fetch(event.request)
          .then((res) => {
            if (res && res.ok) {
              return cache.put(cacheKey, res.clone()).then(() => res);
            }
            return res;
          })
          .catch(() => cached);

        if (cached) {
          event.waitUntil(bgUpdate);
          return cached;
        }
        return bgUpdate;
      })
    )
  );
});
