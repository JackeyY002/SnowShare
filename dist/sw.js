// Retire the 1.x offline shell. Never cache account responses or store a ledger offline.
self.addEventListener('install', event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event=>event.waitUntil((async()=>{
  for (const name of await caches.keys()) {
    if (name.startsWith('snowshare-shell-')) await caches.delete(name);
  }
  await self.clients.claim();
  await self.registration.unregister();
})()));
