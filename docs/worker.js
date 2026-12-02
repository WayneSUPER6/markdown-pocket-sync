const prefix = 'mps-shell:' + self.registration.scope + ':';
const cacheName = prefix + '1.0.0';
const assets = [
  './index.html', './styles.css', './app.js', './github.js', './protocol.js', './markdown.js',
  './store.js', './manifest.webmanifest', './icon-192.png', './icon-512.png',
].map(path => new URL(path, self.registration.scope).href);
const index = assets[0];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const location = url.origin + url.pathname;
  const target = request.mode === 'navigate' && location === self.registration.scope
    ? index : assets.includes(location) ? location : null;
  if (!target) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(target)) ?? fetch(request);
  })());
});
