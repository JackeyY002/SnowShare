import { BUILD_VERSION } from './version.js';

const cacheName = 'snowshare-shell-' + BUILD_VERSION.label;
const files = ['/', '/index.html', '/app.js', '/version.js', '/ledger.js', '/shared.js',
  '/storage.js', '/sync.js', '/entry.js', '/style.css', '/ski.css', '/favicon.svg', '/manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(files.map(path => new Request(path, { cache: 'reload', redirect: 'error' })))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('snowshare-shell-') && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== location.origin || request.method !== 'GET' || !files.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(url.pathname)) || fetch(request);
  })());
});
