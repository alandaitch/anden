'use strict';

// Topología estable de los recorridos OBA.
// No recibe ubicación: las distancias se calculan únicamente en el navegador.
const BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const { allowPublicGet, fetchJson, jsonError, requestQuery } = require('../lib/http');
const { destinationFor, matchingAlias } = require('../bus-route-aliases');
const { activeBusProvider } = require('../lib/bus-realtime-runtime');

// Una llamada cliente agrupa ambos sentidos de hasta 32 ramales visibles.
const MAX_ROUTE_IDS = 64;
const MAX_CONCURRENCY = 6;
const CACHE_MS = 24 * 60 * 60 * 1000;
const routeIdPattern = /^[0-9A-Za-z_.:-]{1,40}$/;

function parseRouteIds(value) {
  const ids = [...new Set(String(value || '').split(',').map((item) => item.trim()).filter(Boolean))];
  if (!ids.length || ids.length > MAX_ROUTE_IDS || ids.some((id) => !routeIdPattern.test(id))) return null;
  return ids;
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
    const lat = Number(stop.lat), lng = Number(stop.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { id: stop.id, stopCode: stop.code || null, name: stop.name || 'Parada', lat, lng, position, lastPosition };
  }).filter(Boolean);
  if (!stops.length) return null;
  const alias = matchingAlias({ routeId });
  const compact = {
    routeId,
    direction: (alias
      ? destinationFor(alias, { routeId, destination: (((group || {}).name || {}).name || '') })
      : (((group || {}).name || {}).name || '')).replace(/^\s*a\s+/i, '').trim(),
    stops,
  };
  if (alias) compact.routeAlias = {
    id: alias.id,
    sourceUrl: alias.sourceUrl,
    topologyTrusted: alias.topologyTrusted,
  };
  return compact;
}

async function mapWithConcurrency(items, mapper, limit = MAX_CONCURRENCY) {
  const output = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return output;
}

function createHandler({
  fetchJsonImpl = fetchJson,
  now = Date.now,
  apiKey = 'test',
  degraded = false,
  providerResolver = async () => 'oba',
} = {}) {
  const cache = new Map();
  const inFlight = new Map();

  async function load(routeId) {
    const cached = cache.get(routeId);
    if (cached && now() - cached.savedAt <= CACHE_MS) return cached.data;
    if (inFlight.has(routeId)) return inFlight.get(routeId);
    const pending = (async () => {
      try {
        const upstream = await fetchJsonImpl(
          `${BASE}/stops-for-route/${encodeURIComponent(routeId)}.json?key=${encodeURIComponent(apiKey)}`,
          { headers: { Accept: 'application/json' }, timeoutMs: 8000, maxBytes: 4 * 1024 * 1024 },
        );
        if (!upstream.ok) return null;
        const compact = compactTopology(routeId, upstream.data);
        if (compact) cache.set(routeId, { data: compact, savedAt: now() });
        return compact;
      } catch (error) {
        return null;
      } finally {
        inFlight.delete(routeId);
      }
    })();
    inFlight.set(routeId, pending);
    return pending;
  }

  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    const routeIds = parseRouteIds(requestQuery(req).ids);
    if (!routeIds) return jsonError(res, 400, 'routeIds inválidos');
    const provider = await providerResolver();
    if ((!apiKey || provider !== 'oba') && degraded) {
      res.setHeader('X-Anden-OBA-Fallback', 'gtfs-static');
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
      return res.status(200).json({ degraded: true, topologies: [] });
    }
    const topologies = (await mapWithConcurrency(routeIds, load)).filter(Boolean);
    if (!topologies.length) return jsonError(res, 502, 'topología OBA inalcanzable');
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({ topologies });
  };
}

module.exports = createHandler({
  apiKey: process.env.OBA_API_KEY || '',
  degraded: true,
  providerResolver: activeBusProvider,
});
module.exports._test = { compactTopology, createHandler, parseRouteIds };
