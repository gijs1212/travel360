const cacheName = 'travel360-shell-v2';
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(['/','/icon.svg','/manifest.webmanifest']))));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('travel360-shell-') && key !== cacheName).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));
self.addEventListener('message', event => {
  if (event.data?.type !== 'cache-shell' || !Array.isArray(event.data.assets)) return;
  const assets = event.data.assets.filter(path => typeof path === 'string' && /^\/assets\/[\w.-]+$/.test(path));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate' || request.destination === 'document') {
    if (/^\/bibliotheek(?:\/|$)/.test(url.pathname)) {
      event.respondWith(caches.open(cacheName).then(cache => cache.match('/')).then(shell => shell || fetch(request)));
      return;
    }
    event.respondWith(fetch(request).catch(() => caches.match('/')));
    return;
  }
  if (['/icon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest'].includes(url.pathname)) {
    event.respondWith(caches.match(request).then(hit => hit || fetch(request)));
    return;
  }
  if (!/^\/assets\/[\w.-]+$/.test(url.pathname)) return;
  // Build assets have one response per hashed URL. Module requests can differ in their Origin header.
  event.respondWith(caches.match(request, {ignoreVary:true}).then(async hit => {
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) await (await caches.open(cacheName)).put(request, response.clone());
    return response;
  }));
});

