'use strict';

const currentCatalog = require('../data/colectivos-current-fallback.json');
const legacyCatalog = require('../data/colectivos-static-fallback.json');

const MAX_STOPS = 250;

function indexCatalog(catalog) {
  return {
    routesById: new Map(catalog.routes.map((route) => [route.id, route])),
    stopsById: new Map(catalog.stops.map((stop) => [String(stop.id), stop])),
  };
}

const currentIndex = indexCatalog(currentCatalog);
const legacyIndex = indexCatalog(legacyCatalog);

const currentStopsByCoordinateSourceId = new Map();
for (const stop of currentCatalog.stops) {
  const sourceId = String(stop.coordinateSourceStopId || '');
  if (!sourceId || !legacyIndex.stopsById.has(sourceId)) continue;
  const candidates = currentStopsByCoordinateSourceId.get(sourceId) || [];
  candidates.push(stop);
  currentStopsByCoordinateSourceId.set(sourceId, candidates);
}
function distanceMeters(a, b) {
  const earth = 6_371_000;
  const toRad = (degrees) => degrees * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lng - a.lon);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function areaFrom(catalog, index, search) {
  const candidates = catalog.stops
    .map((stop) => ({ ...stop, distanceMeters: distanceMeters(search, stop) }))
    .filter((stop) => stop.distanceMeters <= search.radius)
    .sort((left, right) => left.distanceMeters - right.distanceMeters);
  const stops = candidates.slice(0, MAX_STOPS).map((stop) => ({
    id: stop.id,
    stopCode: stop.stopCode || stop.id,
    name: stop.name,
    lat: stop.lat,
    lng: stop.lng,
    distanceMeters: Math.round(stop.distanceMeters),
    routeIds: stop.routeIds.slice(0, 80),
  }));
  const routeIds = new Set(stops.flatMap((stop) => stop.routeIds));
  const routes = [...routeIds].map((routeId) => index.routesById.get(routeId)).filter(Boolean);
  return { stops, routes, coverageLimited: candidates.length > MAX_STOPS };
}

function staticArea(search) {
  return areaFrom(currentCatalog, currentIndex, search);
}

function legacyStaticArea(search) {
  return areaFrom(legacyCatalog, legacyIndex, search);
}

// GCBA usa StopCode y Route_Id GTFS; el catálogo actual de Cuándo SUBO usa
// otros identificadores. Sólo cruzamos paradas con origen y coordenadas
// verificables, y variantes de línea presentes en ambos catálogos.
const gcbaStops = currentCatalog.stops.map((stop) => {
  const sourceId = String(stop.coordinateSourceStopId || stop.id);
  const historical = legacyIndex.stopsById.get(sourceId);
  if (!historical || distanceMeters({ lat: stop.lat, lon: stop.lng }, historical) > 75) return null;
  const currentNames = new Set(stop.routeIds.map((id) => currentIndex.routesById.get(id)?.shortName).filter(Boolean));
  const routeIds = historical.routeIds.filter((id) => currentNames.has(legacyIndex.routesById.get(id)?.shortName));
  if (!routeIds.length) return null;
  return { ...stop, stopCode: sourceId, routeIds };
}).filter(Boolean);
const gcbaCatalog = { ...currentCatalog, stops: gcbaStops, routes: legacyCatalog.routes };
const gcbaIndex = indexCatalog(gcbaCatalog);
const gcbaStopsBySourceId = new Map();
for (const stop of gcbaStops) {
  const matches = gcbaStopsBySourceId.get(stop.stopCode) || [];
  matches.push(stop);
  gcbaStopsBySourceId.set(stop.stopCode, matches);
}

function gcbaStaticArea(search) {
  return areaFrom(gcbaCatalog, gcbaIndex, search);
}

function gcbaStop(id) {
  const direct = gcbaIndex.stopsById.get(String(id || ''));
  const matches = direct ? [direct] : gcbaStopsBySourceId.get(String(id || '')) || [];
  if (matches.length !== 1) return null;
  const stop = matches[0];
  return { ...stop, routes: stop.routeIds.map((routeId) => gcbaIndex.routesById.get(routeId)).filter(Boolean) };
}

function staticStop(stopCode) {
  const stop = currentIndex.stopsById.get(String(stopCode || ''));
  if (!stop) return null;
  return {
    ...stop,
    stopCode: String(stop.id),
    routes: stop.routeIds.map((routeId) => currentIndex.routesById.get(routeId)).filter(Boolean),
  };
}

function nearestStaticStop(point, maxDistanceMeters = 150) {
  const lat = Number(point && point.lat), lon = Number(point && (point.lon ?? point.lng));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  let best = null;
  for (const stop of currentCatalog.stops) {
    const roughLat = Math.abs(stop.lat - lat) * 111_000;
    if (roughLat > maxDistanceMeters) continue;
    const roughLon = Math.abs(stop.lng - lon) * 91_000;
    if (roughLon > maxDistanceMeters) continue;
    const meters = distanceMeters({ lat, lon }, { lat: stop.lat, lng: stop.lng });
    if (meters > maxDistanceMeters || (best && best.distanceMeters <= meters)) continue;
    best = { ...staticStop(stop.id), distanceMeters: Math.round(meters) };
  }
  return best;
}

function staticStopForCoordinateSource(sourceStopId, point, maxDistanceMeters = 75) {
  const rawSourceId = String(sourceStopId || '');
  const prefixedSourceId = /^14_(.+)$/.exec(rawSourceId)?.[1] || '';
  const sourceId = legacyIndex.stopsById.has(rawSourceId)
    ? rawSourceId
    : legacyIndex.stopsById.has(prefixedSourceId) ? prefixedSourceId : '';
  const candidates = currentStopsByCoordinateSourceId.get(sourceId);
  const lat = Number(point && point.lat), lon = Number(point && (point.lon ?? point.lng));
  if (!candidates?.length || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const matching = candidates.map((candidate) => ({
    candidate,
    meters: distanceMeters({ lat, lon }, candidate),
  })).filter((entry) => entry.meters <= maxDistanceMeters);
  if (matching.length !== 1) return null;
  return {
    ...staticStop(matching[0].candidate.id),
    distanceMeters: Math.round(matching[0].meters),
  };
}

function staticNearby(search, now = Date.now()) {
  let area = staticArea(search);
  let catalog = currentCatalog;
  if (!area.stops.length) {
    area = legacyStaticArea(search);
    catalog = legacyCatalog;
  }
  return nearbyPayload(area, catalog, now);
}

function gcbaStaticNearby(search, now = Date.now()) {
  return nearbyPayload(gcbaStaticArea(search), gcbaCatalog, now);
}

function nearbyPayload(area, catalog, now) {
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
    source: {
      kind: 'gtfs-static',
      name: catalog.source,
      url: catalog.sourceUrl,
      feedDate: catalog.feedDate,
    },
  };
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function searchFromQuery(query) {
  const lat = number(query.lat);
  const lon = number(query.lon);
  const radius = Math.min(1500, Math.max(50, number(query.radius) || 500));
  if (lat === null || lon === null) return null;
  if (lat < -35.8 || lat > -33 || lon < -60.8 || lon > -56.4) return null;
  return { lat, lon, radius };
}

function staticObaPayload(endpoint, query, now = Date.now()) {
  if (endpoint === 'arrivals') {
    return {
      code: 200,
      currentTime: now,
      data: { entry: { arrivalsAndDepartures: [] } },
      text: 'OK',
      version: 2,
      degraded: true,
    };
  }
  if (endpoint !== 'stops-for-location' && endpoint !== 'routes-for-location') return null;
  const search = searchFromQuery(query);
  if (!search) return null;
  const area = staticArea(search);
  if (endpoint === 'routes-for-location') {
    return {
      code: 200,
      currentTime: now,
      data: { limitExceeded: area.coverageLimited, list: area.routes },
      text: 'OK',
      version: 2,
      degraded: true,
    };
  }
  return {
    code: 200,
    currentTime: now,
    data: {
      limitExceeded: area.coverageLimited,
      list: area.stops.map((stop) => ({
        id: stop.id,
        code: stop.id,
        name: stop.name,
        lat: stop.lat,
        lon: stop.lng,
        routeIds: stop.routeIds,
      })),
      references: { routes: area.routes },
    },
    text: 'OK',
    version: 2,
    degraded: true,
  };
}

module.exports = {
  MAX_STOPS,
  gcbaStaticArea,
  gcbaStaticNearby,
  gcbaStop,
  nearestStaticStop,
  legacyStaticArea,
  staticArea,
  staticNearby,
  staticObaPayload,
  staticStop,
  staticStopForCoordinateSource,
};
