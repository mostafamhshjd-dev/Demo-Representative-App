// WebStack Courier Multi-Tenant PWA Service Worker
// Excludes /api/, *.php, ?c= tenant parameter isolation, and ?i= InfinityFree challenge redirects

const CACHE_NAME = 'webstack-courier-static-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept cross-origin, /api/, .php, or InfinityFree ?i= challenge URLs
  if (
    url.origin !== self.location.origin ||
    url.pathname.includes('/api/') ||
    url.pathname.endsWith('.php') ||
    url.searchParams.has('i') ||
    url.pathname.endsWith('.apk')
  ) {
    return;
  }

  // Never cache across tenants or navigation requests with ?c=; use network-first
  if (req.mode === 'navigate' || url.searchParams.has('c')) {
    event.respondWith(
      fetch(req).catch(() => caches.match(req, { ignoreSearch: false }))
    );
    return;
  }

  // Cache hashed static build assets safely
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});
