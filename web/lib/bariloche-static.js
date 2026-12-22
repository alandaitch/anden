'use strict';

const catalog = require('../data/bariloche-cuandosubo-catalog.json');

const MAX_STOPS = 250;
const routesById = new Map(catalog.routes.map((route) => [route.id, route]));

function distanceMeters(a, b) {
  const earth = 6_371_000;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitude = toRadians(b.lat - a.lat);
  const longitude = toRadians(b.lng - a.lon);
  const value = Math.sin(latitude / 2) ** 2
    + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat))
      * Math.sin(longitude / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function barilocheArea(search) {
  const candidates = catalog.stops
    .map((stop) => ({ ...stop, distanceMeters: distanceMeters(search, stop) }))
    .filter((stop) => stop.distanceMeters <= search.radius)
    .sort((left, right) => left.distanceMeters - right.distanceMeters);
  const stops = candidates.slice(0, MAX_STOPS).map((stop) => ({
    id: stop.id,
    stopCode: stop.id,
    name: stop.name,
    lat: stop.lat,
    lng: stop.lng,
    distanceMeters: Math.round(stop.distanceMeters),
    routeIds: stop.routeIds.slice(0, 80),
  }));
  const routeIds = new Set(stops.flatMap((stop) => stop.routeIds));
  return {
    stops,
    routes: [...routeIds].map((routeId) => routesById.get(routeId)).filter(Boolean),
    coverageLimited: candidates.length > MAX_STOPS,
  };
}

function barilocheNearby(search, now = Date.now()) {
  const area = barilocheArea(search);
  return {
    generatedAt: now,
    oldestFetchedAt: now,
    coverageLimited: area.coverageLimited,
    partial: true,
    degraded: true,
    degradedReason: 'live-source-unavailable',
    failureCount: 0,
    selectedStopCount: Math.min(32, area.stops.length),
    cache: { hit: 0, miss: 0, stale: 0 },
    stops: area.stops,
    results: [],
    routes: area.routes,
    topologies: [],
    region: { id: 'bariloche', name: 'San Carlos de Bariloche', pilot: true },
    source: {
      kind: 'regional-static-catalog',
      name: catalog.source,
      url: catalog.sourceUrl,
      feedDate: catalog.feedDate,
      coordinateSource: catalog.coordinateSource,
      coordinateSourceUrl: catalog.coordinateSourceUrl,
    },
  };
}

module.exports = { barilocheArea, barilocheNearby };
