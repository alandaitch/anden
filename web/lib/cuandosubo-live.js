'use strict';

const { createHash } = require('node:crypto');
const { arrivalsDemand, catalogPayload, demandMetadata, selectedDemandStops } = require('./bus-arrivals-demand');
const { staticNearby } = require('./bondi-static-fallback');
const { runLimited, validateSearch } = require('./nearby-bondi');
const { canonicalizeArrival, canonicalizeRoute } = require('../bus-route-aliases');

const BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-webapp/where/iphone';
const FRESH_MS = 30_000;
const NEGATIVE_MS = 15_000;
const MAX_BYTES = 256 * 1024;
const MAX_ROWS = 250;
const MAX_STOPS = 32;
const CONCURRENCY = 6;
const MAX_MEMORY = 512;
const LIVE_CLASSES = new Set(['arrivalStatusOnTime', 'arrivalStatusDelayed', 'arrivalStatusEarly']);
const CACHE_SCHEMA = 'v3';
const { failureDetails, queryError, queryMetadata } = require('./bus-query-status');

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanText(value, max = 160) {
  const entities = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
    Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
    ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', ccedil: 'ç', Ccedil: 'Ç',
    shy: '', deg: '°', ordm: 'º', ordf: 'ª',
  };
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity) => {
      if (entity[0] === '#') {
        const numeric = entity[1].toLowerCase() === 'x'
          ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
        return Number.isInteger(numeric) && numeric >= 32 && numeric <= 0x10ffff
          ? String.fromCodePoint(numeric) : ' ';
      }
      if (Object.hasOwn(entities, entity)) return entities[entity];
      const lower = entity.toLowerCase();
      return Object.hasOwn(entities, lower) ? entities[lower] : ' ';
    })
    .replace(/\u00c2(?=\u00b0)/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function classBlock(html, tag, className) {
  const pattern = new RegExp(`<${tag}\\b(?=[^>]*\\bclass\\s*=\\s*(["'])[^"']*\\b${className}\\b[^"']*\\1)[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = pattern.exec(html);
  return match ? match[2] : null;
}

function anchor(block) {
  const match = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block || '');
  if (!match) return null;
  const href = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(match[1]);
  return href ? { href: href[2], text: cleanText(match[2]) } : null;
}

function currentMinutes(now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const value = (type) => Number(parts.find((part) => part.type === type)?.value);
  return value('hour') * 60 + value('minute');
}

function lastUpdateFresh(html, now) {
  const status = cleanText(classBlock(html, 'div', 'arrivalsStatusUpdates'), 120);
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(status);
  if (!match) return false;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  const updateMinutes = hour * 60 + Number(match[2]);
  const delta = Math.abs(currentMinutes(now) - updateMinutes);
  return Math.min(delta, 24 * 60 - delta) <= 3;
}

function parseRow(row, now) {
  const statusPattern = /<td\b([^>]*\bclass\s*=\s*(["'])[^"']*\barrivalsStatusEntry\b[^"']*\2[^>]*)>([\s\S]*?)<\/td>/i;
  const status = statusPattern.exec(row);
  if (!status) return null;
  const classValue = /\bclass\s*=\s*(["'])([^"']*)\1/i.exec(status[1])?.[2] || '';
  const classes = new Set(classValue.split(/\s+/).filter(Boolean));
  const route = anchor(classBlock(row, 'td', 'arrivalsRouteEntry'));
  const destination = anchor(classBlock(row, 'div', 'arrivalsDestinationEntry'));
  const routeMatch = /(?:[?&]|&amp;)route=(\d+)_(\d+)(?:[&#"']|$)/i.exec(route?.href || '');
  const routeShortName = cleanText(route?.text, 24);
  const tripHeadsign = cleanText(destination?.text, 160);
  if (!routeMatch || !routeShortName) return null;
  const routeStatus = {
    routeShortName,
    tripHeadsign,
    routeId: `${routeMatch[1]}_${routeMatch[2]}`,
    predictionAvailable: false,
  };
  if (classes.has('arrivalStatusNoInfo')) return { routeStatus, arrival: null };
  if (![...LIVE_CLASSES].some((name) => classes.has(name))) return null;
  const etaText = cleanText(status[3], 12).toUpperCase();
  const minutes = /^(NOW|AHORA)$/.test(etaText) ? 0 : /^\d{1,3}$/.test(etaText) ? Number(etaText) : null;
  const tripMatch = /(?:[?&]|&amp;)id=(\d+)_(\d+(?:-\d+)?)(?:[&#"']|$)/i.exec(destination?.href || '');
  if (minutes === null || minutes < 0 || minutes > 180 || !tripMatch || !tripHeadsign) return null;
  const arrival = {
    routeShortName,
    tripHeadsign,
    predicted: true,
    predictedArrivalTime: now + minutes * 60_000,
    routeId: routeStatus.routeId,
    tripId: `${tripMatch[1]}_${tripMatch[2]}`,
    predictionMethod: 'cuandosubo-html',
  };
  return { routeStatus: { ...routeStatus, predictionAvailable: true }, arrival };
}

function parseCuandosuboStop(html, now = Date.now(), expectedStopId = null) {
  if (typeof html !== 'string' || Buffer.byteLength(html, 'utf8') > MAX_BYTES) return { valid: false, reason: 'invalid-response', arrivals: [] };
  if (expectedStopId && !new RegExp(`<title>[^<]*(?:Stop|Parada)\\s*#\\s*${escapeRegExp(expectedStopId)}[^<]*<\\/title>`, 'i').test(html)) {
    return { valid: false, reason: 'invalid-response', arrivals: [] };
  }
  if (!/<meta\b[^>]*http-equiv\s*=\s*(["'])Refresh\1[^>]*content\s*=\s*(["'])60\2/i.test(html)
    && !/<meta\b[^>]*content\s*=\s*(["'])60\1[^>]*http-equiv\s*=\s*(["'])Refresh\2/i.test(html)) {
    return { valid: false, reason: 'invalid-response', arrivals: [] };
  }
  if (!lastUpdateFresh(html, now)) return { valid: false, reason: 'stale-response', arrivals: [] };
  const rows = [...html.matchAll(/<tr\b(?=[^>]*\bclass\s*=\s*(["'])[^"']*\barrivalsRow\b[^"']*\1)[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rows.length > MAX_ROWS) return { valid: false, reason: 'invalid-response', arrivals: [] };
  const parsedRows = rows.map((row) => parseRow(row[2], now)).filter(Boolean);
  if (rows.length && !parsedRows.length) return { valid: false, reason: 'invalid-response', arrivals: [] };
  return {
    valid: true,
    arrivals: parsedRows.map((row) => row.arrival).filter(Boolean),
    routeStatuses: parsedRows.map((row) => row.routeStatus).filter(Boolean),
  };
}

function mapRoute(arrival) {
  return canonicalizeArrival({ ...arrival, routeId: `cuandosubo:${arrival.routeId}` });
}

function mapRouteStatus(status) {
  const canonical = canonicalizeArrival({
    routeId: `cuandosubo:${status.routeId}`,
    routeShortName: status.routeShortName,
    tripHeadsign: status.tripHeadsign,
  });
  return {
    routeId: canonical.routeId,
    routeShortName: canonical.routeShortName,
    tripHeadsign: canonical.tripHeadsign,
    predictionAvailable: status.predictionAvailable === true,
  };
}

function selectCuandosuboCandidateStops(stops, limit = MAX_STOPS) {
  const normalized = (stops || []).filter((stop) => stop && stop.id).map((stop) => ({
    ...stop,
    routeIds: [...new Set((stop.routeIds || []).map(String).filter(Boolean))],
  }));
  const allRouteIds = new Set(normalized.flatMap((stop) => stop.routeIds));
  const uncovered = new Set(allRouteIds);
  const selected = [];
  const cap = Math.min(MAX_STOPS, Math.max(0, Number(limit) || 0));
  const nearestByRoute = new Map();
  for (const stop of normalized) {
    for (const routeId of stop.routeIds) {
      const previous = nearestByRoute.get(routeId);
      if (!previous || Number(stop.distanceMeters) < Number(previous.distanceMeters)
        || (Number(stop.distanceMeters) === Number(previous.distanceMeters)
          && String(stop.id).localeCompare(String(previous.id)) < 0)) {
        nearestByRoute.set(routeId, stop);
      }
    }
  }
  const nearestCandidates = [...new Map([...nearestByRoute.values()].map((stop) => [stop.id, stop])).values()]
    .sort((left, right) => Number(left.distanceMeters) - Number(right.distanceMeters)
      || String(left.id).localeCompare(String(right.id)));
  if (nearestCandidates.length <= cap) {
    return {
      selected: nearestCandidates.length ? nearestCandidates : normalized.slice(0, cap),
      coveredRouteCount: allRouteIds.size,
      totalRouteCount: allRouteIds.size,
    };
  }
  const remaining = nearestCandidates;
  while (remaining.length && selected.length < cap) {
    remaining.sort((left, right) => {
      const leftGain = left.routeIds.filter((routeId) => uncovered.has(routeId)).length;
      const rightGain = right.routeIds.filter((routeId) => uncovered.has(routeId)).length;
      return rightGain - leftGain
        || Number(left.distanceMeters) - Number(right.distanceMeters)
        || String(left.id).localeCompare(String(right.id));
    });
    const best = remaining.shift();
    const gain = best.routeIds.filter((routeId) => uncovered.has(routeId)).length;
    if (!gain && allRouteIds.size) break;
    selected.push(best);
    for (const routeId of best.routeIds) uncovered.delete(routeId);
  }
  return {
    selected,
    coveredRouteCount: allRouteIds.size - uncovered.size,
    totalRouteCount: allRouteIds.size,
  };
}

async function candidateStops(base) {
  return selectCuandosuboCandidateStops(base.stops, MAX_STOPS);
}

function createCuandosuboLiveService(options = {}) {
  const fetchText = options.fetchText;
  const cache = options.cache;
  const now = options.now || Date.now;
  const nearbyCatalog = options.staticNearby || staticNearby;
  const memory = new Map();
  const inFlight = new Map();

  function remember(key, value) {
    if (!memory.has(key) && memory.size >= MAX_MEMORY) memory.delete(memory.keys().next().value);
    memory.set(key, value);
  }

  async function loadStop(stopId, runtimeCache = true) {
    const id = String(stopId || '');
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return null;
    const key = `${CACHE_SCHEMA}:stop:${id}`;
    let cached = memory.get(key);
    if (!cached && runtimeCache) {
      try { cached = await cache.get(key); } catch (error) {}
      if (cached) remember(key, cached);
    }
    if (cached?.failedAt && now() - Number(cached.failedAt) <= NEGATIVE_MS) {
      throw queryError(cached.reason, cached.httpStatus);
    }
    if (cached && now() - Number(cached.fetchedAt) <= FRESH_MS) return cached;
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = (async () => {
      try {
        const url = new URL(`${BASE}/stop.action`);
        url.searchParams.set('id', `14_${id}`);
        const upstream = await fetchText(url.toString(), {
          headers: {
            Accept: 'text/html',
            'Accept-Language': 'es-AR,es;q=0.9',
            'User-Agent': 'Anden/1.0 (+https://anden.app)',
          },
          timeoutMs: 8000,
          maxBytes: MAX_BYTES,
        });
        if (!upstream.ok) throw queryError('http-error', upstream.status);
        const parsed = parseCuandosuboStop(upstream.data, now(), id);
        if (!parsed.valid) throw queryError(parsed.reason);
        const value = {
          arrivals: parsed.arrivals,
          routeStatuses: parsed.routeStatuses,
          fetchedAt: now(),
        };
        remember(key, value);
        if (runtimeCache) {
          try {
            await cache.set(key, value, { ttl: Math.ceil(FRESH_MS / 1000), tags: ['cuandosubo-live'], name: 'cuandosubo-live-stop' });
          } catch (error) {}
        }
        return value;
      } catch (error) {
        const failure = { failedAt: now(), ...failureDetails(error) };
        remember(key, failure);
        if (runtimeCache) {
          try {
            await cache.set(key, failure, { ttl: Math.ceil(NEGATIVE_MS / 1000), tags: ['cuandosubo-live'], name: 'cuandosubo-live-negative' });
          } catch (cacheError) {}
        }
        throw error;
      }
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  }

  async function arrivals(stopId) {
    return loadStop(stopId, true);
  }

  async function nearby(input) {
    const search = validateSearch(input);
    if (!search) {
      const error = new Error('parámetros inválidos');
      error.statusCode = 400;
      throw error;
    }
    const demand = arrivalsDemand(input);
    const clock = now();
    const base = nearbyCatalog(search, clock);
    if (demand.mode === 'catalog') return catalogPayload(base, demand);
    const selection = demand.mode === 'selected'
      ? { selected: selectedDemandStops(base, demand, MAX_STOPS), coveredRouteCount: 0, totalRouteCount: 0 }
      : await candidateStops(base);
    if (demand.mode === 'selected' && !selection.selected.length) return catalogPayload(base, demand);
    const selected = selection.selected;
    const selectedCodes = selected.map((stop) => String(stop.stopCode || stop.id)).sort();
    const areaHash = createHash('sha256').update(selectedCodes.join(':')).digest('base64url');
    const areaCacheKey = `${CACHE_SCHEMA}:stops:${areaHash}`;
    let areaCached = memory.get(areaCacheKey);
    if (!areaCached) {
      try { areaCached = await cache.get(areaCacheKey); } catch (error) {}
      if (areaCached) remember(areaCacheKey, areaCached);
    }
    let snapshot = areaCached && clock - Number(areaCached.fetchedAt) <= FRESH_MS
      ? areaCached : null;
    if (!snapshot) {
      const settled = await runLimited(selected, CONCURRENCY, async (stop) => ({
        stopCode: String(stop.stopCode || stop.id),
        result: await loadStop(stop.stopCode || stop.id, false),
      }));
      const stopResults = settled.filter((item) => item?.status === 'fulfilled' && item.value.result).map((item) => ({
        stopCode: item.value.stopCode,
        arrivals: item.value.result.arrivals.map(mapRoute),
        routeStatuses: item.value.result.routeStatuses.map(mapRouteStatus),
        fetchedAt: item.value.result.fetchedAt,
      }));
      snapshot = {
        fetchedAt: clock,
        stopResults,
        failureCount: settled.length - stopResults.length,
        ...queryMetadata('cuandosubo', selected, settled),
      };
      remember(areaCacheKey, snapshot);
      try {
        await cache.set(areaCacheKey, snapshot, { ttl: Math.ceil(FRESH_MS / 1000), tags: ['cuandosubo-live'], name: 'cuandosubo-live-stops' });
      } catch (error) {}
    }
    const stopsByCode = new Map(base.stops.map((stop) => [String(stop.stopCode || stop.id), stop]));
    const results = (snapshot.stopResults || []).map((result) => {
      const stop = stopsByCode.get(String(result.stopCode));
      return stop ? {
        stop,
        arrivals: result.arrivals,
        routeStatuses: result.routeStatuses,
        fetchedAt: result.fetchedAt,
        stale: false,
      } : null;
    }).filter(Boolean);
    const failureCount = Math.max(0, Number(snapshot.failureCount) || 0);
    const metadata = { queryStatus: snapshot.queryStatus, stopStatuses: snapshot.stopStatuses };
    // Un catálogo estático no prueba una caída del proveedor.
    const queryRealtime = { requested: selected.length > 0, provider: 'cuandosubo',
      available: results.length ? true : null, checkedAt: new Date(clock).toISOString(), incident: null };
    if (!results.length) {
      const selectedRouteIds = new Set(selected.flatMap((stop) => stop.routeIds || []));
      return {
        ...base,
        ...demandMetadata(demand),
        ...metadata,
        degradedReason: selected.length ? 'query-failed' : 'no-matching-stops',
        realtime: queryRealtime,
        stops: demand.mode === 'selected' ? base.stops : selected,
        routes: demand.mode === 'selected' ? base.routes : base.routes.filter((route) => selectedRouteIds.has(route.id)),
        results: [],
        failureCount,
        selectedStopCount: selected.length,
        liveStopCount: 0,
      };
    }
    const liveStopCount = results.filter((item) => item.arrivals.length).length;
    const baseRoutes = new Map(base.routes.map((route) => [route.id, route]));
    const liveRouteIdsByStop = new Map();
    const liveRoutes = new Map();
    for (const result of results) {
      const ids = new Set();
      for (const arrival of result.arrivals) {
        ids.add(arrival.routeId);
        if (!liveRoutes.has(arrival.routeId)) {
          const baseRoute = baseRoutes.get(arrival.routeId);
          liveRoutes.set(arrival.routeId, canonicalizeRoute({
            ...baseRoute,
            id: arrival.routeId,
            shortName: arrival.routeShortName,
            description: baseRoute?.description || `${arrival.routeShortName}: ${arrival.tripHeadsign}`,
          }));
        }
      }
      liveRouteIdsByStop.set(String(result.stop.id), ids);
      result.stop = {
        ...result.stop,
        routeIds: [...new Set([...(result.stop.routeIds || []), ...ids])],
      };
    }
    const stops = results.map((result) => ({
      ...result.stop,
      routeIds: [...new Set([...(result.stop.routeIds || []), ...(liveRouteIdsByStop.get(String(result.stop.id)) || [])])],
    }));
    const visibleRouteIds = new Set(stops.flatMap((stop) => stop.routeIds));
    const routes = [...visibleRouteIds]
      .map((routeId) => liveRoutes.get(routeId) || baseRoutes.get(routeId))
      .filter(Boolean);
    const coverageLimited = Boolean(base.coverageLimited
      || selection.coveredRouteCount < selection.totalRouteCount);
    const data = {
      ...base,
      ...demandMetadata(demand),
      ...metadata,
      generatedAt: clock,
      oldestFetchedAt: Math.min(...results.map((item) => item.fetchedAt)),
      degraded: false,
      degradedReason: null,
      partial: failureCount > 0 || coverageLimited,
      failureCount,
      selectedStopCount: selected.length,
      liveStopCount,
      coverageLimited,
      stops: demand.mode === 'selected' ? base.stops : stops,
      routes: demand.mode === 'selected' ? [...new Map([...base.routes, ...routes].map((route) => [route.id, route])).values()] : routes,
      results,
      source: { kind: 'cuandosubo-live', name: 'Cuándo SUBO', predictive: true },
      realtime: queryRealtime,
    };
    return data;
  }

  return { arrivals, nearby };
}

module.exports = {
  BASE, CONCURRENCY, FRESH_MS, NEGATIVE_MS, MAX_BYTES, MAX_ROWS, MAX_STOPS,
  createCuandosuboLiveService, parseCuandosuboStop, selectCuandosuboCandidateStops,
};
