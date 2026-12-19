self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  e.respondWith(fetch(e.request).catch(function () {
    return new Response('ইন্টারনেট নেই', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }));
});
