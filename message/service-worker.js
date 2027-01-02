const CACHE_NAME = 'hhc-cache-20270102-3';
const urlsToCache = [
  './',
  './index.html',
  './list.json',
  './manifest.json',
  './logo.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('hhc-cache-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  if (
    event.request.headers.has('range')
    || (requestUrl.origin === self.location.origin && (requestUrl.pathname.includes('/mp4/') || requestUrl.pathname.endsWith('.mp4')))
  ) {
    return;
  }

  const isAppNavigation = event.request.mode === 'navigate';
  const isSermonList = requestUrl.origin === self.location.origin
    && (
      requestUrl.pathname.endsWith('/list.json')
      || requestUrl.pathname.includes('/img/')
      || (requestUrl.pathname.includes('/pdf/') && requestUrl.pathname.endsWith('.pdf'))
    );

  if (isAppNavigation || isSermonList) {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .then(response => {
          if (response.ok) {
            return caches.open(CACHE_NAME)
              .then(cache => cache.put(event.request, response.clone()))
              .then(() => response);
          }
          return response;
        })
        .catch(() => caches.match(event.request)
          .then(response => response || (isAppNavigation && caches.match('./index.html')))
          .then(response => response || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(response => response || fetch(event.request))
  );
});
