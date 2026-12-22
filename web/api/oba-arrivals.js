'use strict';

// Agrupa arribos de varias paradas en una sola función Vercel.
// Los pedidos OBA mantienen concurrencia y caché acotadas.
const BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const { allowPublicGet, fetchJson, jsonError, requestQuery } = require('../lib/http');
const { canonicalizeArrival } = require('../bus-route-aliases');
const { activeBusProvider } = require('../lib/bus-realtime-runtime');

const MAX_STOP_IDS = 32;
const MAX_CONCURRENCY = 6;
const CACHE_MS = 15_000;
const OBA_CLOCK_FRESH_MS = 2 * 60_000;
const idPattern = /^[0-9A-Za-z_.:-]{1,40}$/;

function parseStopIds(value) {
  const ids = [...new Set(String(value || '').split(',').map((item) => item.trim()).filter(Boolean))];
  if (!ids.length || ids.length > MAX_STOP_IDS || ids.some((id) => !idPattern.test(id))) return null;
  return ids;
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

  async function load(stopId) {
    const cached = cache.get(stopId);
    if (cached && now() - cached.savedAt <= CACHE_MS) return cached.data;
    if (inFlight.has(stopId)) return inFlight.get(stopId);
    const pending = (async () => {
      try {
        const upstream = await fetchJsonImpl(
          `${BASE}/arrivals-and-departures-for-stop/${encodeURIComponent(stopId)}.json?key=${encodeURIComponent(apiKey)}`,
          { headers: { Accept: 'application/json' }, timeoutMs: 8000 },
        );
        if (!upstream.ok) return null;
        const upstreamClock = Number(upstream.data && upstream.data.currentTime);
        if (!Number.isFinite(upstreamClock) || Math.abs(now() - upstreamClock) > OBA_CLOCK_FRESH_MS) return null;
        const arrivals = (((upstream.data || {}).data || {}).entry || {}).arrivalsAndDepartures;
        if (!Array.isArray(arrivals)) return null;
        const live = arrivals.map((arrival) => canonicalizeArrival(arrival)).filter((arrival) => {
          const predictedAt = Number(arrival.predictedArrivalTime);
          return arrival.predicted === true && Number.isFinite(predictedAt)
            && predictedAt >= now() - 45_000 && predictedAt <= now() + 3 * 60 * 60_000
            && String(arrival.routeId || '').trim().length > 0
            && String(arrival.routeShortName || '').trim().length > 0
            && String(arrival.tripId || '').trim().length > 0
            && String(arrival.tripHeadsign || '').trim().length > 0;
        }).map((arrival) => ({
          routeId: arrival.routeId || null,
          routeShortName: arrival.routeShortName || '',
          tripHeadsign: arrival.tripHeadsign || '',
          tripId: arrival.tripId || null,
          predicted: true,
          predictedArrivalTime: Number(arrival.predictedArrivalTime),
        }));
        const data = { stopId, arrivalsAndDepartures: live };
        cache.set(stopId, { data, savedAt: now() });
        return data;
      } catch (error) {
        return null;
      } finally {
        inFlight.delete(stopId);
      }
    })();
    inFlight.set(stopId, pending);
    return pending;
  }

  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    const stopIds = parseStopIds(requestQuery(req).ids);
    if (!stopIds) return jsonError(res, 400, 'stopIds inválidos');
    const provider = await providerResolver();
    if ((!apiKey || provider !== 'oba') && degraded) {
      res.setHeader('X-Anden-OBA-Fallback', 'gtfs-static');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        degraded: true,
        entries: stopIds.map((stopId) => ({ stopId, arrivalsAndDepartures: [] })),
      });
    }
    const entries = (await mapWithConcurrency(stopIds, load)).filter(Boolean);
    if (!entries.length) return jsonError(res, 502, 'arribos OBA inalcanzables');
    res.setHeader('Cache-Control', 's-maxage=15');
    return res.status(200).json({ entries });
  };
}

module.exports = createHandler({
  apiKey: process.env.OBA_API_KEY || '',
  degraded: true,
  providerResolver: activeBusProvider,
});
module.exports._test = { createHandler, parseStopIds };
