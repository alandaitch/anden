// Proxy de OneBusAway de cuandosubo (colectivos en vivo).
// Endpoints permitidos, con validación de parámetros.
const BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const { createHash } = require('node:crypto');
const { getCache } = require('@vercel/functions');
// Cuándo SUBO devuelve sólo 100 paradas por defecto. En zonas densas esa lista
// puede excluir paradas más cercanas. Su despliegue acepta hasta 250.
const STOPS_MAX_COUNT = 250;
const { allowPublicGet, fetchJson, fetchText, jsonError, requestQuery } = require('../lib/http');
const { canonicalizeObaPayload } = require('../bus-route-aliases');
const {
  staticObaPayload,
  staticStop,
  staticStopForCoordinateSource,
  gcbaStop,
} = require('../lib/bondi-static-fallback');
const { fetchGcbaForecast, obaPayloadFromGcba } = require('../lib/gcba-bus-forecast');
const { createCuandosuboLiveService } = require('../lib/cuandosubo-live');
const { activeBusProvider } = require('../lib/bus-realtime-runtime');
const { queryError, queryMetadata } = require('../lib/bus-query-status');

const FRESH_MS = 15_000;
const STALE_MS = 5 * 60_000;
const OBA_CLOCK_FRESH_MS = 2 * 60_000;
const MAX_CACHE_ENTRIES = 256;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const id = (v) => (/^[0-9A-Za-z_.:-]{1,40}$/.test(String(v || '')) ? String(v) : null);

const builders = {
  'stops-for-location': (q) => {
    const lat = num(q.lat), lon = num(q.lon);
    const radius = Math.min(1500, Math.max(50, num(q.radius) || 500));
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return `stops-for-location.json?lat=${lat}&lon=${lon}&radius=${radius}&maxCount=${STOPS_MAX_COUNT}`;
  },
  'routes-for-location': (q) => {
    const lat = num(q.lat), lon = num(q.lon);
    const radius = Math.min(1500, Math.max(50, num(q.radius) || 500));
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return `routes-for-location.json?lat=${lat}&lon=${lon}&radius=${radius}`;
  },
  arrivals: (q) => {
    const sid = id(q.id);
    return sid ? `arrivals-and-departures-for-stop/${encodeURIComponent(sid)}.json` : null;
  },
  'stops-for-route': (q) => {
    const rid = id(q.id);
    return rid ? `stops-for-route/${encodeURIComponent(rid)}.json` : null;
  },
  trip: (q) => {
    const tid = id(q.id);
    return tid ? `trip/${encodeURIComponent(tid)}.json` : null;
  },
  shape: (q) => {
    const shid = id(q.id);
    return shid ? `shape/${encodeURIComponent(shid)}.json` : null;
  },
};

function cacheKey(path) {
  // La clave opaca evita conservar coordenadas de consultas cercanas.
  return createHash('sha256').update(path).digest('base64url');
}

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

function failureKind(error) {
  if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return 'timeout';
  if (error instanceof SyntaxError) return 'invalid_json';
  const message = String((error && error.message) || '').toLowerCase();
  if (message.includes('no json') || message.includes('demasiado grande')) return 'invalid_response';
  return 'network';
}

function setSuccessHeaders(res, stale = false) {
  res.setHeader('Cache-Control', stale
    ? 's-maxage=5, stale-while-revalidate=60'
    : 's-maxage=15, stale-while-revalidate=30');
  if (stale) res.setHeader('X-Anden-OBA-Stale', '1');
}

function gcbaStopForQuery(query, provider) {
  const lookup = provider === 'gcba' ? gcbaStop : staticStop;
  const explicit = id(query.stopCode) ? lookup(String(query.stopCode)) : null;
  if (explicit) return explicit;
  const direct = id(query.id) ? lookup(String(query.id)) : null;
  if (direct) return direct;
  const lat = num(query.lat), lon = num(query.lon);
  if (lat === null || lon === null
    || lat < -35.8 || lat > -33 || lon < -60.8 || lon > -56.4) return null;
  const historicalIds = [...new Set([id(query.stopCode), id(query.id)].filter(Boolean))];
  for (const historicalId of historicalIds) {
    const stop = staticStopForCoordinateSource(historicalId, { lat, lon }, 75);
    if (stop) return provider === 'gcba' ? gcbaStop(stop.id) : stop;
  }
  return null;
}

function publicResolvedStop(stop) {
  if (!stop) return null;
  return {
    id: String(stop.id),
    stopCode: String(stop.stopCode || stop.id),
    name: String(stop.name || 'Parada').slice(0, 160),
    lat: Number(stop.lat),
    lng: Number(stop.lng),
  };
}

function liveOnlyObaPayload(payload, now = Date.now()) {
  const canonical = canonicalizeObaPayload(payload);
  const entry = canonical && canonical.data && canonical.data.entry;
  if (!entry || !Array.isArray(entry.arrivalsAndDepartures)) return null;
  const upstreamClock = Number(canonical.currentTime);
  if (!Number.isFinite(upstreamClock) || Math.abs(now - upstreamClock) > OBA_CLOCK_FRESH_MS) return null;
  entry.arrivalsAndDepartures = entry.arrivalsAndDepartures.filter((arrival) => {
    const predictedAt = Number(arrival && arrival.predictedArrivalTime);
    return arrival && arrival.predicted === true
      && Number.isFinite(predictedAt)
      && predictedAt >= now - 45_000
      && predictedAt <= now + 3 * 60 * 60_000
      && String(arrival.routeId || '').trim().length > 0
      && String(arrival.routeShortName || '').trim().length > 0
      && String(arrival.tripId || '').trim().length > 0
      && String(arrival.tripHeadsign || '').trim().length > 0;
  });
  return canonical;
}

function createHandler({
  fetchJsonImpl = fetchJson,
  now = Date.now,
  logger = console,
  apiKey = 'test',
  clientId = '',
  clientSecret = '',
  providerResolver = async () => 'oba',
  fallback = null,
  cuandosuboArrivals = null,
} = {}) {
  const cache = new Map();
  const inFlight = new Map();

  function cached(key, maxAgeMs) {
    const entry = cache.get(key);
    return entry && now() - entry.savedAt <= maxAgeMs ? entry : null;
  }
  function save(key, data) {
    if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
    cache.set(key, { data, savedAt: now() });
  }

  async function request(path, key) {
    const existing = inFlight.get(key);
    if (existing) return existing;
    const pending = fetchJsonImpl(`${BASE}/${path}`, {
      headers: { Accept: 'application/json' },
      timeoutMs: 8000,
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  }

  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    const query = requestQuery(req);
    const endpoint = String(query.ep || '');
    const build = builders[endpoint];
    if (!build) return jsonError(res, 400, 'ep inválido');
    const requestedPath = build(query);
    if (!requestedPath) return jsonError(res, 400, 'parámetros inválidos');

    // El monitor orienta la selección, pero no bloquea una consulta puntual configurada.
    const provider = await Promise.resolve().then(providerResolver).catch(() => null);
    const arrivalStop = endpoint === 'arrivals' ? gcbaStopForQuery(query, provider) : null;
    const explicitObaId = provider !== 'gcba' && /^14_[A-Za-z0-9_.:-]+$/.test(String(query.id || ''));
    const path = endpoint === 'arrivals' && arrivalStop && !explicitObaId
      ? builders.arrivals({ id: arrivalStop.id }) : requestedPath;

    const fallbackData = typeof fallback === 'function' ? fallback(endpoint, query, now()) : null;
    const resolvedStop = arrivalStop ? {
      ...publicResolvedStop(arrivalStop), ...(explicitObaId ? { id: String(query.id) } : {}),
    } : null;
    const arrivalFallback = fallbackData && resolvedStop
      ? { ...fallbackData, resolvedStop } : fallbackData;
    function arrivalPayload(data, actualProvider, problem = null) {
      const arrivals = data?.data?.entry?.arrivalsAndDepartures || [];
      const metadata = queryMetadata(actualProvider,
        [{ id: query.id, routeIds: [...new Set(arrivals.map((arrival) => arrival.routeId).filter(Boolean))] }],
        [problem ? { status: 'rejected', reason: problem }
          : { status: 'fulfilled', value: { arrivals } }]);
      if (problem?.queryReason === 'not-configured') {
        metadata.queryStatus.queriedStopCount = 0;
        metadata.queryStatus.failedStopCount = 0;
        metadata.stopStatuses = [];
      }
      return { ...data, ...metadata, realtime: {
        available: problem ? null : true, provider: actualProvider, requested: true,
        checkedAt: new Date(now()).toISOString(), incident: null,
      } };
    }
    if (endpoint === 'arrivals' && provider === 'gcba') {
      const stop = arrivalStop;
      if (!stop || !clientId || !clientSecret) {
        const problem = queryError(!clientId || !clientSecret ? 'not-configured' : 'invalid-response');
        res.setHeader('Cache-Control', 'no-store');
        if (arrivalFallback) return res.status(200).json(arrivalPayload(arrivalFallback, 'gcba', problem));
        return jsonError(res, 503, 'arribos no configurados', arrivalPayload({}, 'gcba', problem));
      }
      const forecast = await fetchGcbaForecast(stop.stopCode, stop.routes, {
        clientId,
        clientSecret,
        fetchJson: fetchJsonImpl,
        now,
      });
      if (forecast.payloadValid === true && forecast.data) {
        const payload = obaPayloadFromGcba(forecast.data, stop.stopCode, stop.routes, now());
        payload.resolvedStop = resolvedStop;
        res.setHeader('X-Anden-Bus-Provider', 'gcba');
        res.setHeader('Cache-Control', 's-maxage=15');
        return res.status(200).json(arrivalPayload(payload, 'gcba'));
      }
      res.setHeader('X-Anden-OBA-Fallback', 'gtfs-static');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(arrivalPayload(
        arrivalFallback || staticObaPayload('arrivals', query, now()),
        'gcba', queryError(forecast.reason, forecast.status)));
    }

    let fallbackFailure = null;
    let fallbackProvider = 'oba';
    if (endpoint === 'arrivals' && !provider && !apiKey && typeof cuandosuboArrivals === 'function') {
      const stop = arrivalStop;
      const live = stop ? await cuandosuboArrivals(stop.stopCode).catch((error) => {
        fallbackFailure = error;
        fallbackProvider = 'cuandosubo';
        return null;
      }) : null;
      if (live) {
        res.setHeader('X-Anden-Bus-Provider', 'cuandosubo');
        res.setHeader('Cache-Control', 's-maxage=15');
        return res.status(200).json(arrivalPayload({
          code: 200,
          currentTime: now(),
          data: { entry: { arrivalsAndDepartures: live.arrivals } },
          text: 'OK',
          version: 2,
          degraded: false,
          source: { kind: 'cuandosubo-live', name: 'Cuándo SUBO', predictive: true },
          resolvedStop,
        }, 'cuandosubo'));
      }
    }
    const effectiveApiKey = provider === 'oba' || (!provider && endpoint === 'arrivals') ? apiKey : '';
    if (!effectiveApiKey) {
      if (arrivalFallback) {
        res.setHeader('X-Anden-OBA-Fallback', 'gtfs-static');
        res.setHeader('Cache-Control', endpoint === 'arrivals'
          ? 'no-store' : 's-maxage=300, stale-while-revalidate=3600');
        return res.status(200).json(endpoint === 'arrivals'
          ? arrivalPayload(arrivalFallback, fallbackProvider, fallbackFailure || queryError('not-configured'))
          : arrivalFallback);
      }
      res.setHeader('Retry-After', '60');
      return jsonError(res, 503, 'oba no configurado', endpoint === 'arrivals'
        ? arrivalPayload({}, fallbackProvider, fallbackFailure || queryError('not-configured')) : undefined);
    }

    const upstreamPath = `${path}${path.includes('?') ? '&' : '?'}key=${encodeURIComponent(effectiveApiKey)}`;

    const key = cacheKey(upstreamPath);
    const fresh = cached(key, FRESH_MS);
    if (fresh) {
      if (endpoint === 'arrivals') {
        res.setHeader('Cache-Control', 's-maxage=15');
        return res.status(200).json(arrivalPayload({
          ...fresh.data,
          ...(resolvedStop ? { resolvedStop } : {}),
        }, 'oba'));
      }
      setSuccessHeaders(res);
      return res.status(200).json(fresh.data);
    }

    const startedAt = now();
    let kind = 'upstream_http';
    let upstreamStatus = null;
    let queryFailure = null;
    try {
      const upstream = await request(upstreamPath, key);
      upstreamStatus = upstream.status;
      if (upstream.ok && validObaPayload(upstream.data)) {
        const canonical = endpoint === 'arrivals'
          ? liveOnlyObaPayload(upstream.data, now())
          : canonicalizeObaPayload(upstream.data);
        if (!canonical) {
          kind = 'invalid_response';
          const clock = Number(upstream.data.currentTime);
          throw queryError(Number.isFinite(clock) && Math.abs(now() - clock) > OBA_CLOCK_FRESH_MS
            ? 'stale-response' : 'invalid-response');
        }
        save(key, canonical);
        if (endpoint === 'arrivals') res.setHeader('Cache-Control', 's-maxage=15');
        else setSuccessHeaders(res);
        res.setHeader('X-Anden-Bus-Provider', 'oba');
        return res.status(200).json(endpoint === 'arrivals'
          ? arrivalPayload({ ...canonical, ...(resolvedStop ? { resolvedStop } : {}) }, 'oba')
          : canonical);
      }
      if (upstream.ok) kind = 'invalid_response';
      queryFailure = queryError(upstream.ok ? 'invalid-response' : 'http-error', upstream.status);
    } catch (error) {
      kind = error?.queryReason ? 'invalid_response' : failureKind(error);
      queryFailure = error;
    }

    // Un ETA viejo parece válido, pero puede señalar un colectivo inexistente.
    const stale = endpoint === 'arrivals' ? null : cached(key, STALE_MS);
    const event = {
      level: stale ? 'warning' : 'error',
      event: 'oba_upstream_failure',
      route: '/api/oba',
      endpoint,
      failure: kind,
      duration_ms: Math.max(0, now() - startedAt),
      stale_served: Boolean(stale),
    };
    if (upstreamStatus !== null) event.upstream_status = upstreamStatus;
    const writeLog = stale ? logger.warn : logger.error;
    writeLog.call(logger, JSON.stringify(event));

    if (stale) {
      setSuccessHeaders(res, true);
      return res.status(200).json(stale.data);
    }

    if (arrivalFallback) {
      res.setHeader('X-Anden-OBA-Fallback', 'gtfs-static');
      res.setHeader('Cache-Control', endpoint === 'arrivals'
        ? 'no-store' : 's-maxage=300, stale-while-revalidate=3600');
      return res.status(200).json(endpoint === 'arrivals'
        ? arrivalPayload(arrivalFallback, 'oba', queryFailure)
        : arrivalFallback);
    }

    res.setHeader('Retry-After', '5');
    return jsonError(res, 502, 'oba inalcanzable', {
      reason: kind,
      ...(upstreamStatus !== null ? { status: upstreamStatus } : {}),
      ...(endpoint === 'arrivals' ? arrivalPayload({}, 'oba', queryFailure) : {}),
    });
  };
}

const cuandosuboService = createCuandosuboLiveService({
  fetchText,
  cache: getCache({
    namespace: 'anden-cuandosubo-live-v1',
    keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
  }),
});
module.exports = createHandler({
  apiKey: process.env.OBA_API_KEY || '',
  clientId: process.env.BA_CLIENT_ID || '',
  clientSecret: process.env.BA_CLIENT_SECRET || '',
  providerResolver: activeBusProvider,
  fallback: staticObaPayload,
  cuandosuboArrivals: cuandosuboService.arrivals,
});
module.exports._test = {
  builders,
  cacheKey,
  createHandler,
  failureKind,
  gcbaStopForQuery,
  publicResolvedStop,
  liveOnlyObaPayload,
  STOPS_MAX_COUNT,
  validObaPayload,
};
