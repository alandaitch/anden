'use strict';

const CACHE = 'anden-cierre-v1';
const ASSETS = ['/cierre.css', '/logo-mark.svg', '/favicon.svg', '/apple-touch-icon.png'];
const AVISO = '/?anden=cierre';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll([AVISO, ...ASSETS]))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheKeys = await caches.keys();
    const wasInstalled = cacheKeys.some((key) => key !== CACHE && key.startsWith('anden-'));
    await Promise.all(cacheKeys.filter((key) => key !== CACHE && key.startsWith('anden-'))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
    if (!wasInstalled) return;
    const tabs = await self.clients.matchAll({ type: 'window' });
    await Promise.allSettled(tabs
      .filter((tab) => !new URL(tab.url).pathname.endsWith('/privacy.html'))
      .map((tab) => tab.navigate('/')));
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/') || url.pathname.endsWith('/privacy.html')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match(AVISO)));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(event.request).then((response) => response || fetch(event.request)));
  }
});
