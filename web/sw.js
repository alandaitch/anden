'use strict';

const CACHE = 'anden-v54-live-bus-map-feedback-f1c1555a0004';
const VERSIONED_ASSETS = [
  '/assets/transport-data-status.75343bad.js',
  '/assets/analytics.8150d299.js',
  '/assets/app.f52e9c0c.js',
  '/assets/i18n.3697b246.js',
  '/assets/privacy.c15cfff9.js',
  '/assets/styles.4a0fd92a.css',
  '/assets/transport-destinations.761a1f52.js',
  '/assets/tile-guard.dd7a8657.js',
  '/assets/tile-guard.9cd2bc03.css',
  '/assets/address-normalizer.e8440be7.js',
  '/assets/bus-route-aliases.0e7b4bbb.js',
  '/assets/bus-line-designs.313f72a9.js',
];
const OFFLINE_DATA = [
  '/data/estaciones.json',
  '/data/lineas.json',
  '/data/colectivos-lineas.json',
  '/data/subte-estaciones.json',
  '/data/subte-station-status-seed.json',
  '/data/subte-advisories-seed.json',
  '/data/urquiza-estaciones.json',
  '/data/belgrano-norte-estaciones.json',
  '/data/urquiza-horarios.json',
  '/data/promotions.json',
  '/urquiza-schedule.mjs',
  '/arrival-refresh.mjs',
  '/nearby-card-visibility.mjs',
  '/vehicle-motion.mjs',
  '/subte-advisory-targeting.mjs',
  '/subte-forecast.mjs',
  '/app-update.mjs',
];
const VENDOR_ASSETS = [
  '/vendor/leaflet-1.9.4/leaflet.js',
  '/vendor/leaflet-1.9.4/leaflet.css',
  '/vendor/leaflet-rotate-0.2.3/leaflet-rotate.css',
  '/vendor/leaflet-rotate-0.2.3/leaflet-rotate.umd.min.js',
  '/vendor/leaflet-1.9.4/images/layers.png',
  '/vendor/leaflet-1.9.4/images/layers-2x.png',
  '/vendor/leaflet-1.9.4/images/marker-icon.png',
  '/vendor/leaflet-1.9.4/images/marker-icon-2x.png',
  '/vendor/leaflet-1.9.4/images/marker-shadow.png',
];
const BRAND_ASSETS = [
  '/favicon.svg',
  '/logo-mark.svg',
];
const PRECACHE = [
  '/', '/en/', '/pt/',
  ...VERSIONED_ASSETS.filter((path) => !path.includes('/privacy.')),
  ...OFFLINE_DATA,
  ...VENDOR_ASSETS,
  ...BRAND_ASSETS,
];
const ASSET_PATHS = new Set([...VERSIONED_ASSETS, ...VENDOR_ASSETS, ...BRAND_ASSETS]);
const OFFLINE_DATA_PATHS = new Set(OFFLINE_DATA);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) await (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

async function navigationNetworkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) await (await caches.open(CACHE)).put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const path = new URL(request.url).pathname;
    if (path.startsWith('/en/')) return caches.match('/en/');
    if (path.startsWith('/pt/')) return caches.match('/pt/');
    return caches.match('/');
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (ASSET_PATHS.has(url.pathname)) {
    event.respondWith(cacheFirst(event.request));
    return;
  }
  if (OFFLINE_DATA_PATHS.has(url.pathname)) {
    event.respondWith(navigationNetworkFirst(event.request));
    return;
  }
  if (event.request.mode === 'navigate') event.respondWith(navigationNetworkFirst(event.request));
});
