// Institute360 PWA Service Worker v34 — Always Live HTML & Live D1 API
const CACHE_NAME = 'institute360-v142';
const STATIC_ASSETS = ['/manifest.json', '/style.css?v=142', '/logo.png', '/favicon.png', '/favicon.png', '/logo.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(STATIC_ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.pathname === '/' || url.pathname.endsWith('.html') || url.pathname === '/app.js') {
    return; // Always fetch fresh HTML and live D1 API directly from network
  }
  event.respondWith(
    fetch(event.request).then(res => {
      const clone = res.clone();
      caches.open(CACHE_NAME).then(c => c.put(event.request, clone)).catch(() => {});
      return res;
    }).catch(() => caches.match(event.request))
  );
});
