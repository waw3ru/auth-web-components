// Service worker for the white-labeled auth platform.
//
// Strategies by request class:
//   - Navigations: network-first, cache fallback (offline reload works).
//   - auth-ui bundle + page CSS/JS: network-first, cache fallback, and the
//     fresh copy is stored for offline use — deploys reach users immediately.
//   - Branding JSON (`/api/config/branding`): stale-while-revalidate.
//   - Images/fonts/icons: cache-first, refreshed in the background.
//   - Auth-sensitive traffic (`/api/auth/*`, `/api/me`, token endpoints,
//     session fragments): NEVER cached — always network.
//   - Non-GET and cross-origin requests: passed through untouched.
//
// The precache list tolerates 404s (the same worker is served by the auth
// server at several paths and by every example app), so one missing asset
// never blocks installation.

const CACHE = 'auth-ui-v2';

const PRECACHE = [
  '/',
  '/demo.css',
  '/demo.js',
  '/auth-ui.js',
  '/ui/auth-ui.js',
  '/logo.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.allSettled(PRECACHE.map((url) => cache.add(url))),
      ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// Let the page ask a waiting worker to take over (see sw-register.js).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const NEVER_CACHE = [
  '/api/auth/',
  '/api/me',
  '/session-state',
  '/auth/sign-out',
  '/api/dev/',
];

function isNeverCache(url) {
  return NEVER_CACHE.some((prefix) => url.pathname.startsWith(prefix));
}

function networkFirst(request) {
  return fetch(request)
    .then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      return new Response('Offline — nothing cached for this page yet.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    });
}

function staleWhileRevalidate(request) {
  return caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(request);
    const network = fetch(request)
      .then((response) => {
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
      .catch(() => cached);
    return cached || network;
  });
}

function cacheFirst(request) {
  return caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(request);
    if (cached) {
      // Refresh in the background for next time.
      fetch(request)
        .then((res) => res.ok && cache.put(request, res.clone()))
        .catch(() => {});
      return cached;
    }
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // cross-origin: passthrough
  if (isNeverCache(url)) return; // auth traffic: passthrough, never cached

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  if (url.pathname === '/api/config/branding') {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  if (/\.(js|css)(\?.*)?$/.test(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (/\.(svg|png|ico|webp|woff2?)$/.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
