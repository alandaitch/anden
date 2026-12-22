'use strict';

const { arrivalsDemand, catalogPayload, demandMetadata, selectedDemandStops } = require('./bus-arrivals-demand');
const { createHash } = require('node:crypto');
const { gcbaStaticNearby } = require('./bondi-static-fallback');
const { fetchGcbaForecast } = require('./gcba-bus-forecast');
const { runLimited, validateSearch } = require('./nearby-bondi');

const { queryError, queryMetadata } = require('./bus-query-status');
const FRESH_MS = 55_000;
const STALE_MS = 3 * 60_000;
const MAX_STOPS = 32;
const CONCURRENCY = 6;
const MAX_MEMORY = 128;

function areaKey(search) {
  return createHash('sha256')
    .update(`${search.lat.toFixed(3)}:${search.lon.toFixed(3)}:${search.radius}:${search.alternatives}`)
    .digest('base64url');
}

function createGcbaNearbyService(options) {
  const cache = options.cache;
  const now = options.now || Date.now;
  const memory = new Map();
  const inFlight = new Map();
  const stopInFlight = new Map();

  function remember(key, value) {
    if (!memory.has(key) && memory.size >= MAX_MEMORY) memory.delete(memory.keys().next().value);
    memory.set(key, value);
  }

  async function candidateStops(base, search) {
    const logic = await import('../nearby-bondi.mjs');
    const routeGroups = new Map(base.routes.map((route) => [
      route.id,
      String(route.shortName || '').match(/^\s*(\d+)/)?.[1] || String(route.shortName || ''),
    ]));
    const selected = logic.selectNearbyBondiStops(
      base.stops.map((stop) => ({ ...stop, d: stop.distanceMeters })),
      routeGroups,
      search.alternatives,
    );
    return (selected.length ? selected : base.stops).slice(0, MAX_STOPS);
  }

  async function load(search, key, demand) {
    const base = gcbaStaticNearby(search, now());
    const routesById = new Map(base.routes.map((route) => [route.id, route]));
    const selected = demand.mode === 'selected' ? selectedDemandStops(base, demand, MAX_STOPS) : await candidateStops(base, search);
    if (demand.mode === 'selected' && !selected.length) return catalogPayload(base, demand);
    const settled = await runLimited(selected, CONCURRENCY, async (stop) => {
      const routes = (stop.routeIds || []).map((routeId) => routesById.get(routeId)).filter(Boolean);
      const stopKey = `v2:stop:${stop.stopCode || stop.id}:${routes.map((route) => route.id).sort().join(',')}`;
      let cached = memory.get(stopKey);
      if (!cached) { try { cached = await cache.get(stopKey); } catch {} }
      let forecast;
      if (cached && now() - cached.fetchedAt <= FRESH_MS) forecast = cached.forecast;
      else {
        if (!stopInFlight.has(stopKey)) {
          const pending = fetchGcbaForecast(stop.stopCode || stop.id, routes, {
            clientId: options.clientId, clientSecret: options.clientSecret, fetchJson: options.fetchJson, now,
          }).then(async (value) => {
            if (value.payloadValid === true) {
              const snapshot = { fetchedAt: now(), forecast: { ok: value.ok, payloadValid: true, arrivals: value.arrivals } };
              remember(stopKey, snapshot);
              try { await cache.set(stopKey, snapshot, { ttl: Math.ceil(FRESH_MS / 1000), tags: ['gcba-nearby'], name: 'gcba-nearby-stop' }); } catch {}
            }
            return value;
          }).finally(() => stopInFlight.delete(stopKey));
          stopInFlight.set(stopKey, pending);
        }
        forecast = await stopInFlight.get(stopKey);
      }
      if (forecast.payloadValid !== true) throw queryError(forecast.reason, forecast.status);
      return {
        stop: { ...stop, stopCode: String(stop.stopCode || stop.id) },
        arrivals: forecast.arrivals,
      };
    });
    const results = settled.filter((item) => item && item.status === 'fulfilled').map((item) => ({
      stop: item.value.stop,
      arrivals: item.value.arrivals,
      fetchedAt: now(),
      stale: false,
    }));
    const failureCount = settled.length - results.length;
    const metadata = queryMetadata('gcba', selected, settled);
    const realtime = { requested: selected.length > 0, available: results.length ? true : null,
      provider: 'gcba', checkedAt: new Date(now()).toISOString(), incident: null };
    if (!results.length) {
      return { ...base, ...demandMetadata(demand), ...metadata, failureCount,
        degradedReason: selected.length ? 'query-failed' : 'no-matching-stops',
        selectedStopCount: selected.length, realtime };
    }
    const data = {
      ...base,
      ...demandMetadata(demand),
      ...metadata,
      degradedReason: null,
      generatedAt: now(),
      oldestFetchedAt: now(),
      degraded: false,
      partial: failureCount > 0,
      failureCount,
      selectedStopCount: selected.length,
      results,
      source: { kind: 'gcba-forecast', name: 'GCBA', predictive: true },
      realtime,
    };
    const candidate = { fetchedAt: now(), data };
    try {
      await cache.set(key, candidate, {
        ttl: Math.ceil(STALE_MS / 1000),
        tags: ['gcba-nearby'],
        name: 'gcba-nearby',
      });
    } catch (error) {}
    remember(key, candidate);
    return data;
  }

  async function nearby(input) {
    const search = validateSearch(input);
    if (!search) {
      const error = new Error('parámetros inválidos');
      error.statusCode = 400;
      throw error;
    }
    const demand = arrivalsDemand(input);
    if (demand.mode === 'catalog') return catalogPayload(gcbaStaticNearby(search, now()), demand);
    const key = `v2:${areaKey(search)}:${demand.key}`;
    let cached = memory.get(key);
    if (!cached) {
      try { cached = await cache.get(key); } catch (error) {}
      if (cached) remember(key, cached);
    }
    if (cached && now() - cached.fetchedAt <= FRESH_MS) return cached.data;
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = load(search, key, demand).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  }

  return { nearby };
}

module.exports = { CONCURRENCY, FRESH_MS, MAX_STOPS, STALE_MS, areaKey, createGcbaNearbyService };
