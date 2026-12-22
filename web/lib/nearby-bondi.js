'use strict';

const { arrivalsDemand, catalogPayload, demandMetadata, lineKey, selectedDemandStops } = require('./bus-arrivals-demand');

const { failureDetails, queryError, queryMetadata } = require('./bus-query-status');

const BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const ARRIVAL_FRESH_MS = 55_000;
const OBA_CLOCK_FRESH_MS = 2 * 60_000;
const AREA_FRESH_MS = 5 * 60_000;
const AREA_STALE_MS = 30 * 60_000;
const ARRIVAL_TIMEOUT_MS = 2_500;
const STOPS_TIMEOUT_MS = 4_000;
const ROUTES_TIMEOUT_MS = 3_000;
const TOPOLOGY_TIMEOUT_MS = 2_500;
const TOPOLOGY_FRESH_MS = 24 * 60 * 60 * 1000;
const MAX_STOPS = 32;
const MAX_TOPOLOGIES = 64;
const STOPS_MAX_COUNT = 250;
const ARRIVAL_CONCURRENCY = 6;
const MAX_MEMORY_ENTRIES = 512;
const VALID_RADII = new Set([500, 1000, 1500]);
const { serviceRegionFor } = require('./service-regions');
const {
  canonicalizeArrival,
  canonicalizeRoute,
  destinationFor,
  matchingAlias,
} = require('../bus-route-aliases');

function validObaPayload(data) {
  return Boolean(
    data
    && typeof data === 'object'
    && !Array.isArray(data)
    && data.code === 200
    && data.data
    && typeof data.data === 'object'
    && !Array.isArray(data.data),
  );
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validateSearch(input) {
  const lat = number(input && input.lat);
  const lon = number(input && (input.lon ?? input.lng));
  const radius = number(input && input.radius);
  if (lat === null || lon === null) return null;
  const region = serviceRegionFor({ lat, lon });
  if (!region) return null;
  if (!VALID_RADII.has(radius)) return null;
  const alternatives = [1, 2, 3].includes(number(input && input.alternatives))
    ? number(input.alternatives)
    : 1;
  return { lat, lon, radius, alternatives, region };
}

function distanceMeters(a, b) {
  const earth = 6_371_000;
  const toRad = (degrees) => degrees * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function compactStops(payload) {
  const list = (((payload || {}).data || {}).list) || [];
  const seen = new Set();
  return list
    .map((stop) => ({
      id: String(stop.id || ''),
      stopCode: String(stop.code || '').slice(0, 80) || null,
      name: String(stop.name || 'Parada'),
      lat: number(stop.lat),
      lon: number(stop.lon),
      routeIds: Array.isArray(stop.routeIds)
        ? stop.routeIds.map((routeId) => String(routeId || '').slice(0, 80)).filter(Boolean)
        : [],
    }))
    .filter((stop) => {
      if (!stop.id || stop.lat === null || stop.lon === null || seen.has(stop.id)) return false;
      seen.add(stop.id);
      return true;
    });
}

function rankStops(stops, search) {
  return (stops || [])
    .map((stop) => ({ ...stop, distanceMeters: distanceMeters(search, stop) }))
    .filter((stop) => stop.distanceMeters <= search.radius)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

function normalizeStops(payload, search) {
  return rankStops(compactStops(payload), search);
}

function normalizeRoutes(payload) {
  const list = (((payload || {}).data || {}).list) || [];
  return list.map((rawRoute) => {
    const route = canonicalizeRoute(rawRoute);
    const compact = {
      id: String(route.id || '').slice(0, 80),
      shortName: String(route.shortName || '').slice(0, 80),
      description: String(route.description || route.longName || '').slice(0, 240),
    };
    if (route.routeAlias) compact.routeAlias = route.routeAlias;
    return compact;
  }).filter((route) => route.id && route.shortName);
}

function compactTopology(routeId, payload) {
  const data = payload && payload.data;
  const entry = data && data.entry;
  const references = data && data.references;
  if (!entry || !references || !Array.isArray(references.stops)) return null;
  const grouping = (entry.stopGroupings || []).find((item) => item.type === 'direction');
  const group = grouping && grouping.stopGroups && grouping.stopGroups[0];
  const stopIds = (group && group.stopIds) || entry.stopIds || [];
  const stopsById = new Map(references.stops.map((stop) => [stop.id, stop]));
  const lastPosition = stopIds.length - 1;
  const stops = stopIds.map((stopId, position) => {
    const stop = stopsById.get(stopId);
    if (!stop) return null;
    const lat = number(stop.lat), lng = number(stop.lon);
    if (lat === null || lng === null) return null;
    return {
      id: String(stop.id || '').slice(0, 80),
      stopCode: String(stop.code || '').slice(0, 80) || null,
      name: String(stop.name || 'Parada').slice(0, 180),
      lat,
      lng,
      position,
      lastPosition,
    };
  }).filter(Boolean);
  if (!stops.length) return null;
  const alias = matchingAlias({ routeId });
  const compact = {
    routeId,
    direction: String((alias
      ? destinationFor(alias, { routeId, destination: (((group || {}).name || {}).name || '') })
      : (((group || {}).name || {}).name || ''))
      .replace(/^\s*a\s+/i, '').trim()).slice(0, 180),
    stops,
  };
  if (alias) compact.routeAlias = {
    id: alias.id,
    sourceUrl: alias.sourceUrl,
    topologyTrusted: alias.topologyTrusted,
  };
  return compact;
}

function compactArrivals(payload, now = Date.now()) {
  const list = (((payload || {}).data || {}).entry || {}).arrivalsAndDepartures || [];
  return list.slice(0, 80).map((rawArrival) => {
    const arrival = canonicalizeArrival(rawArrival);
    const predictedAt = Number(arrival.predictedArrivalTime);
    if (arrival.predicted !== true || !Number.isFinite(predictedAt)
      || predictedAt < now - 45_000 || predictedAt > now + 3 * 60 * 60_000
      || !String(arrival.routeId || '').trim()
      || !String(arrival.routeShortName || '').trim()
      || !String(arrival.tripId || '').trim()
      || !String(arrival.tripHeadsign || '').trim()) return null;
    const compact = {
      routeShortName: String(arrival.routeShortName || '').slice(0, 80),
      tripHeadsign: String(arrival.tripHeadsign || '').slice(0, 160),
      predicted: true,
      predictedArrivalTime: predictedAt,
      routeId: arrival.routeId == null ? null : String(arrival.routeId).slice(0, 80),
      tripId: String(arrival.tripId).slice(0, 100),
    };
    if (arrival.routeAlias) compact.routeAlias = arrival.routeAlias;
    return compact;
  }).filter(Boolean);
}

async function runLimited(items, concurrency, task) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await task(items[index], index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }
  await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function createMemoryCache() {
  const values = new Map();
  return {
    async get(key) {
      const item = values.get(key);
      if (!item || item.expiresAt <= Date.now()) {
        values.delete(key);
        return undefined;
      }
      return item.value;
    },
    async set(key, value, options = {}) {
      values.set(key, { value, expiresAt: Date.now() + Number(options.ttl || 1) * 1000 });
    },
  };
}

function createNearbyBondiService(options) {
  const fetchJson = options.fetchJson;
  const cache = options.cache;
  const now = options.now || Date.now;
  const apiKey = String(options.apiKey || '').trim();
  const fallbackNearby = options.fallbackNearby;
  const inFlight = new Map();
  const memory = new Map();
  const topologyInFlight = new Map();
  const topologyMemory = new Map();
  const areaInFlight = new Map();
  const areaMemory = new Map();

  async function storeIfNewer(key, value, cacheOptions) {
    let cached;
    try { cached = await cache.get(key); } catch (error) {}
    if (cached && Number(cached.fetchedAt || 0) >= Number(value.fetchedAt || 0)) {
      return { value: cached, reused: true };
    }
    try {
      await cache.set(key, value, cacheOptions);
    } catch (error) {
    }
    return { value, reused: false };
  }

  function remember(stopId, value) {
    if (!memory.has(stopId) && memory.size >= MAX_MEMORY_ENTRIES) {
      memory.delete(memory.keys().next().value);
    }
    memory.set(stopId, value);
  }

  function remembered(stopId) {
    const value = memory.get(stopId);
    if (!value || now() - Number(value.fetchedAt || 0) > ARRIVAL_FRESH_MS) {
      memory.delete(stopId);
      return undefined;
    }
    return value;
  }

  function rememberArea(key, value) {
    if (!areaMemory.has(key) && areaMemory.size >= MAX_MEMORY_ENTRIES) {
      areaMemory.delete(areaMemory.keys().next().value);
    }
    areaMemory.set(key, value);
  }

  async function areaForSearch(search) {
    const roundedLat = search.lat.toFixed(3);
    const roundedLon = search.lon.toFixed(3);
    const expandedRadius = Math.min(1700, search.radius + 100);
    const areaKey = `${roundedLat}:${roundedLon}:${expandedRadius}`;
    let cached = areaMemory.get(areaKey);
    if (!cached) {
      try { cached = await cache.get(`area:${areaKey}`); } catch (error) {}
      if (cached) rememberArea(areaKey, cached);
    }
    const ageMs = cached ? Math.max(0, now() - Number(cached.fetchedAt || 0)) : Infinity;
    if (cached && ageMs <= AREA_FRESH_MS) return cached.data;
    if (areaInFlight.has(areaKey)) return areaInFlight.get(areaKey);

    const location = `lat=${roundedLat}&lon=${roundedLon}&radius=${expandedRadius}&maxCount=${STOPS_MAX_COUNT}`;
    const pending = (async () => {
      try {
        const [upstream, routesUpstream] = await Promise.all([
          fetchJson(`${BASE}/stops-for-location.json?key=${encodeURIComponent(apiKey)}&${location}`, {
            headers: { Accept: 'application/json' },
            timeoutMs: STOPS_TIMEOUT_MS,
          }),
          fetchJson(`${BASE}/routes-for-location.json?key=${encodeURIComponent(apiKey)}&${location}`, {
            headers: { Accept: 'application/json' },
            timeoutMs: ROUTES_TIMEOUT_MS,
          }).catch((queryFailure) => ({ queryFailure })),
        ]);
        if (!upstream.ok) throw queryError('http-error', upstream.status);
        if (!validObaPayload(upstream.data) || !Array.isArray(upstream.data.data.list)) throw queryError('invalid-response');
        if (routesUpstream?.queryFailure) throw routesUpstream.queryFailure;
        if (!routesUpstream) throw queryError('invalid-response');
        if (!routesUpstream.ok) throw queryError('http-error', routesUpstream.status);
        if (!validObaPayload(routesUpstream.data) || !Array.isArray(routesUpstream.data.data.list)) throw queryError('invalid-response');
        const data = {
          stops: compactStops(upstream.data),
          routes: routesUpstream && routesUpstream.ok && validObaPayload(routesUpstream.data)
            ? normalizeRoutes(routesUpstream.data)
            : [],
          coverageLimited: upstream.data.data.limitExceeded === true,
        };
        const candidate = { data, fetchedAt: now() };
        const stored = await storeIfNewer(`area:${areaKey}`, candidate, {
          ttl: Math.ceil(AREA_STALE_MS / 1000),
          tags: [`oba-area:${areaKey}`],
          name: 'oba-nearby-area',
        });
        rememberArea(areaKey, stored.value);
        return stored.value.data;
      } catch (error) {
        if (cached && ageMs <= AREA_STALE_MS) return cached.data;
        throw error;
      } finally {
        areaInFlight.delete(areaKey);
      }
    })();
    areaInFlight.set(areaKey, pending);
    return pending;
  }

  async function fetchArrivals(stopId) {
    const path = `arrivals-and-departures-for-stop/${encodeURIComponent(stopId)}.json?key=${encodeURIComponent(apiKey)}`;
    const upstream = await fetchJson(`${BASE}/${path}`, {
      headers: { Accept: 'application/json' },
      timeoutMs: ARRIVAL_TIMEOUT_MS,
    });
    if (!upstream.ok) throw queryError('http-error', upstream.status);
    if (!validObaPayload(upstream.data)
      || !Array.isArray(upstream.data.data?.entry?.arrivalsAndDepartures)) throw queryError('invalid-response');
    const upstreamClock = Number(upstream.data.currentTime);
    if (!Number.isFinite(upstreamClock) || Math.abs(now() - upstreamClock) > OBA_CLOCK_FRESH_MS) {
      throw queryError('stale-response');
    }
    const candidate = { data: { arrivals: compactArrivals(upstream.data, now()) }, fetchedAt: now() };
    const stored = await storeIfNewer(`v2:stop:${stopId}`, candidate, {
      ttl: Math.ceil(ARRIVAL_FRESH_MS / 1000),
      tags: [`oba-stop:${stopId}`],
      name: 'oba-arrivals',
    });
    remember(stopId, stored.value);
    return { ...stored.value, cacheStatus: stored.reused ? 'hit' : 'miss' };
  }

  async function arrivalsForStop(stopId) {
    let cached = remembered(stopId);
    if (!cached) {
      try { cached = await cache.get(`v2:stop:${stopId}`); } catch (error) {}
      if (cached) remember(stopId, cached);
    }
    const ageMs = cached ? Math.max(0, now() - Number(cached.fetchedAt || 0)) : Infinity;
    if (cached && ageMs <= ARRIVAL_FRESH_MS) return { ...cached, cacheStatus: 'hit' };
    if (inFlight.has(stopId)) return inFlight.get(stopId);
    const pending = fetchArrivals(stopId).finally(() => inFlight.delete(stopId));
    inFlight.set(stopId, pending);
    return pending;
  }

  function rememberTopology(routeId, value) {
    if (!topologyMemory.has(routeId) && topologyMemory.size >= MAX_MEMORY_ENTRIES) {
      topologyMemory.delete(topologyMemory.keys().next().value);
    }
    topologyMemory.set(routeId, value);
  }

  async function topologyForRoute(routeId) {
    let cached = topologyMemory.get(routeId);
    if (!cached) {
      try { cached = await cache.get(`route:${routeId}`); } catch (error) {}
      if (cached) rememberTopology(routeId, cached);
    }
    if (cached && now() - Number(cached.fetchedAt || 0) <= TOPOLOGY_FRESH_MS) return cached.data;
    if (topologyInFlight.has(routeId)) return topologyInFlight.get(routeId);
    const pending = (async () => {
      try {
        const path = `stops-for-route/${encodeURIComponent(routeId)}.json?key=${encodeURIComponent(apiKey)}`;
        const upstream = await fetchJson(`${BASE}/${path}`, {
          headers: { Accept: 'application/json' },
          timeoutMs: TOPOLOGY_TIMEOUT_MS,
          maxBytes: 4 * 1024 * 1024,
        });
        if (!upstream.ok || !validObaPayload(upstream.data)) return cached ? cached.data : null;
        const data = compactTopology(routeId, upstream.data);
        if (!data) return cached ? cached.data : null;
        const candidate = { data, fetchedAt: now() };
        const stored = await storeIfNewer(`route:${routeId}`, candidate, {
          ttl: Math.ceil(TOPOLOGY_FRESH_MS / 1000),
          tags: [`oba-route:${routeId}`],
          name: 'oba-topology',
        });
        rememberTopology(routeId, stored.value);
        return stored.value.data;
      } catch (error) {
        return cached ? cached.data : null;
      } finally {
        topologyInFlight.delete(routeId);
      }
    })();
    topologyInFlight.set(routeId, pending);
    return pending;
  }

  async function nearby(input) {
    const search = validateSearch(input);
    if (!search) {
      const error = new Error('parámetros inválidos');
      error.statusCode = 400;
      throw error;
    }

    const demand = arrivalsDemand(input);

    function failedCatalog(base, reason, details = {}) {
      if (demand.mode === 'catalog') return catalogPayload(base, demand);
      return { ...base, ...demandMetadata(demand), degradedReason: 'query-failed',
        selectedStopCount: 0, stopStatuses: [],
        queryStatus: { state: 'query-failed', provider: 'oba', reason, ...details,
          queriedStopCount: 0, succeededStopCount: 0, failedStopCount: 0 },
        realtime: { available: null, provider: 'oba', requested: true, incident: null },
      };
    }

    if (!apiKey && typeof fallbackNearby === 'function') {
      const base = fallbackNearby(search, now());
      return failedCatalog(base, 'not-configured');
    }

    let area;
    try {
      area = await areaForSearch(search);
    } catch (cause) {
      if (typeof fallbackNearby === 'function') {
        const base = fallbackNearby(search, now());
        const { reason, ...details } = failureDetails(cause);
        return failedCatalog(base, reason, details);
      }
      const unavailable = new Error('stops inalcanzables');
      unavailable.statusCode = 502;
      throw unavailable;
    }
    const routes = area.routes;
    const logic = routes.length ? await import('../nearby-bondi.mjs') : null;
    const routeGroups = new Map();
    const routeIdByGroup = new Map();
    for (const route of routes) {
      const group = String(route.shortName).match(/^\s*(\d+)/)?.[1] || route.shortName;
      routeGroups.set(route.id, group);
      if (!routeIdByGroup.has(group)) routeIdByGroup.set(group, route.id);
    }
    let candidateStops = rankStops(area.stops, search);
    const fallbackTopologies = [];
    if (logic && routeGroups.size) {
      const missing = logic.missingRouteFallbacks(candidateStops, routeGroups, routeIdByGroup)
        .filter(({ routeId }) => demand.mode !== 'selected'
          || demand.lines.includes(lineKey(routes.find((route) => route.id === routeId)?.shortName)));
      const settledFallbacks = await runLimited(missing, ARRIVAL_CONCURRENCY, ({ routeId }) => topologyForRoute(routeId));
      for (const item of settledFallbacks) {
        if (item && item.status === 'fulfilled' && item.value) fallbackTopologies.push(item.value);
      }
      const fallbackStops = fallbackTopologies.map((topology) => {
        const nearest = (topology.stops || [])
          .map((stop) => ({ ...stop, lon: stop.lng, distanceMeters: distanceMeters(search, { lat: stop.lat, lon: stop.lng }) }))
          .filter((stop) => stop.distanceMeters <= search.radius)
          .sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
        return nearest ? { ...nearest, routeIds: [topology.routeId] } : null;
      }).filter(Boolean);
      candidateStops = candidateStops.concat(fallbackStops)
        .sort((a, b) => a.distanceMeters - b.distanceMeters);
    }
    const coveredStops = logic && routeGroups.size
      ? logic.selectNearbyBondiStops(
        candidateStops.map((stop) => ({ ...stop, d: stop.distanceMeters })),
        routeGroups,
        search.alternatives,
      ).slice(0, MAX_STOPS)
      : [];
    let stops = coveredStops.length ? coveredStops : candidateStops.slice(0, MAX_STOPS);
    const catalogByStop = new Map();
    for (const stop of candidateStops) {
      const current = catalogByStop.get(stop.id);
      if (!current) {
        catalogByStop.set(stop.id, { ...stop, routeIds: [...(stop.routeIds || [])] });
        continue;
      }
      current.routeIds = [...new Set([...(current.routeIds || []), ...(stop.routeIds || [])])];
    }
    // Este catálogo no dispara arribos adicionales. Permite representar servicios vacíos.
    const catalogStops = [...catalogByStop.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, STOPS_MAX_COUNT);
    if (demand.mode === 'catalog' || (demand.mode === 'selected'
      && !selectedDemandStops({ stops: catalogStops, routes }, demand, MAX_STOPS).length)) return catalogPayload({
      generatedAt: now(), oldestFetchedAt: now(), coverageLimited: area.coverageLimited,
      stops: catalogStops.map((stop) => ({ ...stop, lng: stop.lon })), routes, topologies: [],
      region: { id: search.region.id, name: search.region.name, pilot: search.region.pilot },
    }, demand);
    if (demand.mode === 'selected') stops = selectedDemandStops({ stops: catalogStops, routes }, demand, MAX_STOPS);
    const coverageLimited = area.coverageLimited;
    const settled = await runLimited(stops, ARRIVAL_CONCURRENCY, async (stop) => ({
      stop,
      result: await arrivalsForStop(stop.id),
    }));
    const results = [];
    const cache = { hit: 0, miss: 0, stale: 0 };
    let oldestFetchedAt = now();
    for (const item of settled) {
      if (!item || item.status !== 'fulfilled') continue;
      const { stop, result } = item.value;
      cache[result.cacheStatus] += 1;
      oldestFetchedAt = Math.min(oldestFetchedAt, Number(result.fetchedAt) || oldestFetchedAt);
      results.push({
        stop: {
          id: stop.id,
          stopCode: stop.stopCode || null,
          name: stop.name,
          lat: stop.lat,
          lng: stop.lon,
          distanceMeters: Math.round(stop.distanceMeters),
          routeIds: (stop.routeIds || []).slice(0, 80),
        },
        arrivals: (result.data && result.data.arrivals) || [],
        fetchedAt: result.fetchedAt,
        stale: result.cacheStatus === 'stale',
      });
    }
    const failureCount = settled.filter((item) => !item || item.status === 'rejected').length;
    const metadata = queryMetadata('oba', stops, settled);
    const visibleBranches = new Set();
    if (logic && routes.length) {
      const routeById = new Map(routes.map((route) => [route.id, route]));
      for (const item of results) {
        for (const arrival of item.arrivals) {
          const route = routeById.get(arrival.routeId);
          if (route) visibleBranches.add(logic.routeBranchKey(route));
        }
      }
    }
    const topologyRouteIds = [];
    if (logic && visibleBranches.size) {
      for (const route of routes) {
        if (!visibleBranches.has(logic.routeBranchKey(route))) continue;
        if (topologyRouteIds.length >= MAX_TOPOLOGIES) break;
        topologyRouteIds.push(route.id);
      }
    }
    const topologySettled = await runLimited(topologyRouteIds, ARRIVAL_CONCURRENCY, topologyForRoute);
    const topologies = new Map();
    for (const item of topologySettled) {
      if (item && item.status === 'fulfilled' && item.value) topologies.set(item.value.routeId, item.value);
    }
    return {
      ...demandMetadata(demand),
      ...metadata,
      degraded: !results.length && stops.length > 0,
      degradedReason: !results.length && stops.length > 0 ? 'query-failed' : null,
      source: { kind: 'oba-live', name: 'Cuándo SUBO / OBA', predictive: true },
      realtime: { requested: stops.length > 0, available: results.length ? true : null,
        provider: 'oba', checkedAt: new Date(now()).toISOString(), incident: null },
      generatedAt: now(),
      oldestFetchedAt,
      coverageLimited,
      partial: failureCount > 0,
      failureCount,
      selectedStopCount: stops.length,
      cache,
      stops: catalogStops.map((stop) => ({
        id: stop.id,
        stopCode: stop.stopCode || null,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lon,
        distanceMeters: Math.round(stop.distanceMeters),
        routeIds: (stop.routeIds || []).slice(0, 80),
      })),
      results,
      routes,
      topologies: [...topologies.values()],
      region: { id: search.region.id, name: search.region.name, pilot: search.region.pilot },
    };
  }

  return { nearby, arrivalsForStop };
}

module.exports = {
  ARRIVAL_FRESH_MS,
  MAX_STOPS,
  compactTopology,
  STOPS_MAX_COUNT,
  compactArrivals,
  createMemoryCache,
  createNearbyBondiService,
  normalizeStops,
  normalizeRoutes,
  runLimited,
  validObaPayload,
  validateSearch,
};
