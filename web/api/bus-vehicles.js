'use strict';

const { allowPublicGet, fetchBuffer, jsonError, requestQuery } = require('../lib/http');
const { staticStop } = require('../lib/bondi-static-fallback');
const {
  assertFreshFeed,
  MAX_FEED_BYTES,
  parseRouteIds,
  parseTripRefs,
  parseVehicleFeed,
  resolveRouteSelection,
  selectVehicles,
} = require('../lib/bus-vehicle-positions');

const SOURCE_URL = 'https://data.buenosaires.gob.ar/es/dataset/api-transporte-publico';
const UPSTREAM = 'https://apitransporte.buenosaires.gob.ar/colectivos/vehiclePositions';
const FEED_MEMORY_TTL_MS = 20_000;
const FIRST_UPSTREAM_TIMEOUT_MS = 8_000;
const RETRY_UPSTREAM_TIMEOUT_MS = 6_000;
const RETRY_DELAY_MS = 125;

function isProtobufContentType(value) {
  return /^(?:application\/(?:x-)?protobuf|application\/octet-stream)(?:;|$)/i.test(String(value || '').trim());
}

function validCoordinate(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -35.8 && lat <= -33
    && lng >= -60.8 && lng <= -56.4;
}

function failureKind(error) {
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'timeout';
  if (error?.status === 429) return 'rate_limited';
  if (Number(error?.status) >= 500) return 'upstream_5xx';
  if (error instanceof TypeError) return 'network';
  return 'invalid_or_unreachable_feed';
}

function retryableFailure(error) {
  return ['timeout', 'rate_limited', 'upstream_5xx', 'network'].includes(failureKind(error));
}

function createHandler({
  fetchBufferImpl = fetchBuffer,
  now = Date.now,
  clientId = process.env.BA_CLIENT_ID,
  clientSecret = process.env.BA_CLIENT_SECRET,
  logger = console,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
} = {}) {
  let cachedFeed = null;
  let cachedAt = 0;
  let pendingFeed = null;

  function safeCachedFeed() {
    if (!cachedFeed) return null;
    try {
      assertFreshFeed(cachedFeed, now());
      return { vehicles: cachedFeed, cached: true, fetchedAt: cachedAt };
    } catch (_) {
      cachedFeed = null;
      cachedAt = 0;
      return null;
    }
  }

  async function refreshFeed(timeoutMs) {
    const params = new URLSearchParams();
    params.set('client_id', clientId);
    params.set('client_secret', clientSecret);
    const upstream = await fetchBufferImpl(`${UPSTREAM}?${params}`, {
      headers: { Accept: 'application/x-protobuf' },
      maxBytes: MAX_FEED_BYTES,
      timeoutMs,
    });
    if (!upstream.ok || !isProtobufContentType(upstream.contentType)) {
      const error = new Error('upstream');
      error.status = upstream.status;
      throw error;
    }
    cachedFeed = assertFreshFeed(parseVehicleFeed(upstream.data), now());
    cachedAt = now();
    return { vehicles: cachedFeed, cached: false, fetchedAt: cachedAt };
  }

  async function loadFeed() {
    const warm = safeCachedFeed();
    if (warm && now() - cachedAt <= FEED_MEMORY_TTL_MS) return warm;
    if (pendingFeed) return pendingFeed;
    pendingFeed = (async () => {
      try {
        return await refreshFeed(FIRST_UPSTREAM_TIMEOUT_MS);
      } catch (firstError) {
        const fallback = safeCachedFeed();
        if (fallback) {
          return {
            ...fallback,
            stale: true,
            recoveredFrom: failureKind(firstError),
          };
        }
        if (!retryableFailure(firstError)) throw firstError;
        await sleep(RETRY_DELAY_MS);
        try {
          return { ...(await refreshFeed(RETRY_UPSTREAM_TIMEOUT_MS)), retried: true };
        } catch (secondError) {
          secondError.attempts = 2;
          throw secondError;
        }
      }
    })().finally(() => { pendingFeed = null; });
    return pendingFeed;
  }

  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    const query = requestQuery(req);
    const stopId = /^[0-9A-Za-z_.:-]{1,40}$/.test(String(query.stop || '')) ? String(query.stop) : '';
    const stop = stopId ? staticStop(stopId) : null;
    const lat = Number(stop?.lat);
    const lng = Number(stop?.lng);
    const line = /^\d{1,4}$/.test(String(query.line || '')) ? String(query.line) : '';
    const routeIds = resolveRouteSelection(stop, parseRouteIds(query.routes), line);
    const priorityTripRefs = parseTripRefs(query.trips);
    if (!stop || !validCoordinate(lat, lng) || !routeIds.length) {
      return jsonError(res, 400, 'parámetros inválidos');
    }
    if (!clientId || !clientSecret) return jsonError(res, 503, 'posiciones no configuradas');

    try {
      const feed = await loadFeed();
      const vehicles = selectVehicles(feed.vehicles, {
        routeIds,
        priorityTripRefs,
        lat,
        lng,
        now: now(),
      });
      res.setHeader('Cache-Control', feed.stale
        ? 'public, max-age=0, s-maxage=5, stale-while-revalidate=30'
        : 'public, max-age=0, s-maxage=10, stale-while-revalidate=30');
      res.setHeader('X-Anden-Vehicle-Feed-Cache', feed.stale
        ? 'STALE' : feed.retried ? 'RECOVERED' : feed.cached ? 'HIT' : 'MISS');
      if (feed.stale) {
        logger.warn?.(JSON.stringify({
          level: 'warning',
          event: 'bus_vehicle_positions_stale_fallback',
          route: '/api/bus-vehicles',
          failure: feed.recoveredFrom,
          cacheAgeSeconds: Math.max(0, Math.round((now() - feed.fetchedAt) / 1000)),
        }));
      } else if (feed.retried) {
        logger.warn?.(JSON.stringify({
          level: 'warning',
          event: 'bus_vehicle_positions_retry_recovered',
          route: '/api/bus-vehicles',
          attempts: 2,
        }));
      }
      return res.status(200).json({
        vehicles,
        fetchedAt: feed.fetchedAt,
        source: {
          name: 'API Transporte · Buenos Aires Ciudad',
          url: SOURCE_URL,
          realtime: true,
        },
      });
    } catch (error) {
      logger.error(JSON.stringify({
        level: 'error',
        event: 'bus_vehicle_positions_failure',
        route: '/api/bus-vehicles',
        failure: failureKind(error),
        attempts: Number(error?.attempts) || 1,
      }));
      res.setHeader('Retry-After', '10');
      return jsonError(res, 502, 'posiciones temporalmente no disponibles');
    }
  };
}

const handler = createHandler();
module.exports = handler;
module.exports._test = {
  createHandler,
  failureKind,
  isProtobufContentType,
  retryableFailure,
  validCoordinate,
};
