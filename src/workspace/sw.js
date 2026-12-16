// Only precache the workspace shell and editors. Never cache opened files.
const scope = self.registration.scope;
const prefix = 'LightRebuild/office/' + scope + '#';
const version = prefix + '{{revision}}';
const files = /* assets */ [];
const urls = new Set(files.map(path => new URL(path, scope).href));

self.addEventListener('install', event => {
  // Activate after caching the complete bundle. Never reload a document
  // under edit. Existing windows see the new interface on their next visit.
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll([...urls].map(url => new Request(url, {cache: 'reload'})))
  ).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== version) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  const target = url.href === scope ? new URL('index.html', scope).href : url.href;
  if (!urls.has(target)) return;
  event.respondWith(caches.open(version).then(cache => cache.match(target))
    .then(hit => hit || fetch(request)));
});
