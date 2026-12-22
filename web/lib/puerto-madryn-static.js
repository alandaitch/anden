'use strict';

const catalog = require('../data/puerto-madryn.static.json');

const MAX_STOPS = 250;
const routesById = new Map(catalog.routes.map((route) => [route.id, route]));
const stopsById = new Map(catalog.stops.map((stop) => [stop.id, stop]));
const topologiesByRoute = new Map(catalog.topologies.map((topology) => [topology.routeId, topology]));

function distanceMeters(a, b) {
  const earth = 6_371_000;
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lon);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function puertoMadrynArea(search) {
  const lat = Number(search?.lat), lon = Number(search?.lon ?? search?.lng);
  const radius = Math.min(5000, Math.max(50, Number(search?.radius) || 1000));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return {
    stops: [], routes: [], topologies: [], coverageLimited: false,
  };
  const point = { lat, lon, radius };
  const candidates = catalog.stops.map((stop) => ({
    ...stop, distanceMeters: distanceMeters(point, stop),
  })).filter((stop) => stop.distanceMeters <= point.radius)
    .sort((left, right) => left.distanceMeters - right.distanceMeters);
  const stops = candidates.slice(0, MAX_STOPS).map((stop) => ({
    id: stop.id, stopCode: stop.id.replace(/^madryn-/, ''), name: stop.name,
    lat: stop.lat, lng: stop.lng, distanceMeters: Math.round(stop.distanceMeters),
    routeIds: stop.routeIds.slice(0, 40),
  }));
  const routeIds = new Set(stops.flatMap((stop) => stop.routeIds));
  return {
    stops,
    routes: [...routeIds].map((routeId) => routesById.get(routeId)).filter(Boolean),
    topologies: [...routeIds].map((routeId) => topologiesByRoute.get(routeId)).filter(Boolean),
    coverageLimited: candidates.length > MAX_STOPS,
  };
}

function puertoMadrynNearby(search, now = Date.now()) {
  const area = puertoMadrynArea(search);
  return {
    generatedAt: now, oldestFetchedAt: now,
    coverageLimited: area.coverageLimited, partial: true, degraded: true,
    degradedReason: 'realtime-source-unverified', failureCount: 0,
    selectedStopCount: Math.min(32, area.stops.length),
    cache: { hit: 0, miss: 0, stale: 0 },
    stops: area.stops, results: [], routes: area.routes, topologies: area.topologies,
    region: { id: 'puerto-madryn', name: 'Puerto Madryn', pilot: true },
    source: {
      kind: 'regional-static-catalog', name: catalog.source, url: catalog.sourceUrl,
      operatorUrl: catalog.operatorSourceUrl, feedDate: catalog.feedDate, predictive: false,
    },
    realtime: {
      available: false, provider: null, checkedAt: new Date(now).toISOString(),
      incident: 'unverified-regional-realtime',
    },
  };
}

function puertoMadrynStop(stopId) {
  const stop = stopsById.get(String(stopId || ''));
  if (!stop) return null;
  const routeIds = stop.routeIds.filter((routeId) => routesById.has(routeId));
  return {
    stop: { ...stop, stopCode: stop.id.replace(/^madryn-/, '') },
    routes: routeIds.map((routeId) => routesById.get(routeId)),
    topologies: routeIds.map((routeId) => topologiesByRoute.get(routeId)).filter(Boolean),
    source: { name: catalog.source, url: catalog.sourceUrl, operatorUrl: catalog.operatorSourceUrl },
  };
}

module.exports = { catalog, puertoMadrynArea, puertoMadrynNearby, puertoMadrynStop };
