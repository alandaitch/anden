'use strict';

const { createHash } = require('node:crypto');
const { serviceRegionFor } = require('./service-regions');

const USIG_CONVERT = 'https://ws.usig.buenosaires.gob.ar/rest/convertir_coordenadas';
const USIG_ROUTES = 'https://recorridos.usig.buenosaires.gob.ar/2.0/consultar_gba';
const OBA = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const OBA_KEY = process.env.OBA_API_KEY || '';
const SOFSE = 'https://api-servicios.sofse.gob.ar/v1';
const BA = 'https://apitransporte.buenosaires.gob.ar';
const PUBLIC_APP = 'https://anden.app';
const AMBA = Object.freeze({ minLat: -35.5, maxLat: -33.7, minLng: -59.5, maxLng: -57.5 });
const MODES = Object.freeze({ 1: 'subte', 2: 'tren', 3: 'bondi' });
const MAX_UPSTREAM_BYTES = 4 * 1024 * 1024;
const USIG_FRESH_MS = 2 * 60_000;
const USIG_STALE_MS = 15 * 60_000;
const MAX_USIG_CACHE_ENTRIES = 128;
const BUS_PROVIDER_CLOCK_FRESH_MS = 2 * 60_000;
const usigCache = new Map();
const usigInFlight = new Map();

// Peatones: FHWA recomienda 1,1 m/s para contemplar personas más lentas.
// La trama 1,25x sólo se usa si USIG no entrega distancia por calle.
// Los 60 s iniciales cubren cruce/posición de ascenso; las combinaciones usan
// los 120 s de transferSlack predeterminados por OpenTripPlanner.
const WALKING = Object.freeze({
  speedMetersPerSecond: 1.1,
  geodesicFactor: 1.25,
  boardingSlackSeconds: 60,
  transferSlackSeconds: 120,
  maxGpsAccuracyMeters: 100,
});

const TRAIN_STATIONS = require('../data/estaciones.json');
const URQUIZA_STATIONS = require('../data/urquiza-estaciones.json');
const BELGRANO_NORTE_STATIONS = require('../data/belgrano-norte-estaciones.json');
const SUBTE_STATIONS = require('../data/subte-estaciones.json');
const URQUIZA_SCHEDULE = require('../data/urquiza-horarios.json');
const { statusIndex: subteStatusIndex, stationStatus: subteStationStatus } = require('./subte-station-status');
const { staticArea } = require('./bondi-static-fallback');
const { fetchGcbaForecast } = require('./gcba-bus-forecast');
const {
  canonicalizeObaPayload,
  canonicalizeRoute: canonicalizeBusRoute,
  destinationFor: canonicalBusDestination,
  matchingAlias: matchingBusAlias,
} = require('../bus-route-aliases');

function cleanText(value, max = 160) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalize(value) {
  return cleanText(value, 240).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function numberIn(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function validPoint(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const lat = numberIn(value.lat, -55.2, -21.7);
  const lng = numberIn(value.lng, -73.7, -53.5);
  if (lat == null || lng == null || !serviceRegionFor({ lat, lng })) return null;
  return { lat, lng };
}

function parseRequestBody(req, maxBytes = 4096) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  let body = req.body;
  if (typeof body === 'string') {
    if (Buffer.byteLength(body, 'utf8') > maxBytes) return null;
    try { body = JSON.parse(body); } catch (error) { return null; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  try {
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > maxBytes) return null;
  } catch (error) { return null; }
  const origin = validPoint(body.origin);
  const destination = validPoint(body.destination);
  if (!origin || !destination) return null;
  const originRegion = serviceRegionFor(origin);
  const destinationRegion = serviceRegionFor(destination);
  if (!originRegion || originRegion.id !== destinationRegion?.id) return null;
  return {
    origin,
    destination,
    region: originRegion.id,
    originAccuracyMeters: numberIn(body.origin && body.origin.accuracyM, 0, 5000) || 0,
    destinationLabel: cleanText(body.destinationLabel, 220),
  };
}

function createRequestContext() {
  const requests = new Map();
  return {
    fetchJson(url, options = {}) {
      const key = `${String(url)}|${options.maxBytes || MAX_UPSTREAM_BYTES}`;
      if (!requests.has(key)) requests.set(key, fetchUntrustedJson(url, options));
      return requests.get(key);
    },
    requestCount() { return requests.size; },
  };
}

async function fetchUntrustedJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 5000);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', ...(options.headers || {}) },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, status: response.status, data: null };
    const declared = Number(response.headers.get('content-length'));
    const maxBytes = options.maxBytes || MAX_UPSTREAM_BYTES;
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error('respuesta demasiado grande');
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('respuesta demasiado grande');
    return { ok: true, status: response.status, data: JSON.parse(text) };
  } finally {
    clearTimeout(timer);
  }
}

function upstreamError(code, message, status) {
  const error = new Error(message);
  error.code = code;
  if (Number.isFinite(status)) error.upstreamStatus = status;
  return error;
}

function usigCacheKey(url) {
  return createHash('sha256').update(String(url)).digest('base64url');
}

function cachedUsig(key, maxAgeMs, now = Date.now()) {
  const entry = usigCache.get(key);
  return entry && now - entry.savedAt <= maxAgeMs ? entry : null;
}

function saveUsig(key, planning, now = Date.now()) {
  if (!usigCache.has(key) && usigCache.size >= MAX_USIG_CACHE_ENTRIES) {
    usigCache.delete(usigCache.keys().next().value);
  }
  usigCache.set(key, { planning, savedAt: now });
}

async function fetchUsigPlanning(url, context) {
  const key = usigCacheKey(url);
  const fresh = cachedUsig(key, USIG_FRESH_MS);
  if (fresh) return fresh.planning;

  const existing = usigInFlight.get(key);
  if (existing) return existing;

  const pending = (async () => {
    try {
      const response = await context.fetchJson(url, { timeoutMs: 7000 });
      if (!response.ok) {
        throw upstreamError('upstream_http', 'ruteador USIG inalcanzable', response.status);
      }
      if (!Array.isArray(response.data && response.data.planning)) {
        throw upstreamError('invalid_response', 'respuesta USIG inválida', response.status);
      }
      saveUsig(key, response.data.planning);
      return response.data.planning;
    } catch (error) {
      const stale = cachedUsig(key, USIG_STALE_MS);
      if (stale) {
        console.warn(JSON.stringify({
          level: 'warning',
          event: 'routes_usig_stale_fallback',
          route: '/api/routes',
          failure: error && error.code ? error.code : failureKind(error),
        }));
        return stale.planning;
      }
      throw error;
    } finally {
      usigInFlight.delete(key);
    }
  })();
  usigInFlight.set(key, pending);
  return pending;
}

function failureKind(error) {
  if (error && error.code) return cleanText(error.code, 40);
  if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return 'timeout';
  if (error instanceof SyntaxError) return 'invalid_json';
  const message = String((error && error.message) || '').toLowerCase();
  if (message.includes('demasiado grande')) return 'invalid_response';
  return 'network';
}

async function toGkba(point, context) {
  const url = new URL(USIG_CONVERT);
  url.searchParams.set('x', String(point.lng));
  url.searchParams.set('y', String(point.lat));
  url.searchParams.set('output', 'gkba');
  const response = await context.fetchJson(url, { timeoutMs: 2500, maxBytes: 64 * 1024 });
  const result = response.data && response.data.resultado;
  const x = numberIn(result && result.x, 0, 200000);
  const y = numberIn(result && result.y, 0, 200000);
  if (!response.ok) throw upstreamError('upstream_http', 'conversión USIG inalcanzable', response.status);
  if (x == null || y == null) throw upstreamError('invalid_response', 'conversión USIG inválida', response.status);
  return { x, y };
}

async function toWgs(point, context) {
  const url = new URL(USIG_CONVERT);
  url.searchParams.set('x', String(point.x));
  url.searchParams.set('y', String(point.y));
  url.searchParams.set('output', 'lonlat');
  const response = await context.fetchJson(url, { timeoutMs: 2500, maxBytes: 64 * 1024 });
  const result = response.data && response.data.resultado;
  const lng = numberIn(result && result.x, AMBA.minLng, AMBA.maxLng);
  const lat = numberIn(result && result.y, AMBA.minLat, AMBA.maxLat);
  if (!response.ok) throw upstreamError('upstream_http', 'conversión USIG inalcanzable', response.status);
  if (lat == null || lng == null) throw upstreamError('invalid_response', 'conversión USIG inválida', response.status);
  return { lat, lng };
}

async function requestUsig(origin, destination, context) {
  const [from, to] = await Promise.all([toGkba(origin, context), toGkba(destination, context)]);
  const url = new URL(USIG_ROUTES);
  const params = {
    tipo: 'transporte', gml: 'true', precargar: '5', opciones_caminata: '1000',
    opciones_medios_colectivo: 'true', opciones_medios_subte: 'true', opciones_medios_tren: 'true',
    max_results: '3', origen: `${from.x},${from.y}`, destino: `${to.x},${to.y}`,
    origen_calles: '0', origen_calles2: '0', origen_calle_altura: '0',
    destino_calles: '0', destino_calles2: '0', destino_calle_altura: '0',
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const planning = await fetchUsigPlanning(url, context);
  return planning.slice(0, 3).map((value) => {
    if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 700 * 1024) return null;
    try { return JSON.parse(value); } catch (error) { return null; }
  }).filter((value) => value && typeof value === 'object').slice(0, 3);
}

function pointFromGml(gml) {
  const safe = String(gml || '').slice(0, 6000);
  const match = safe.match(/<gml:Point[^>]*>[\s\S]*?<gml:coordinates>([-\d.]+),([-\d.]+)/);
  if (!match) return null;
  const x = numberIn(match[1], 0, 200000);
  const y = numberIn(match[2], 0, 200000);
  return x == null || y == null ? null : { x, y };
}

function pointFromPair(value) {
  const match = cleanText(value, 100).match(/^([-\d.]+),([-\d.]+)$/);
  if (!match) return null;
  const x = numberIn(match[1], 0, 200000);
  const y = numberIn(match[2], 0, 200000);
  return x == null || y == null ? null : { x, y };
}

function planarDistance(a, b) {
  if (!a || !b) return null;
  const meters = Math.hypot(b.x - a.x, b.y - a.y);
  return Number.isFinite(meters) ? meters : null;
}

function walkDistance(value) {
  return numberIn(value, 0, 100000) || 0;
}

function stopLabel(step) {
  return cleanText(step && (step.stop_name || step.stop_description || [step.calle1, step.calle2].filter(Boolean).join(' y ')), 180);
}

function normalizeItinerary(raw, index) {
  const plan = Array.isArray(raw.plan) ? raw.plan.slice(0, 80) : [];
  const summaryBoards = (Array.isArray(raw.summary) ? raw.summary : [])
    .filter((step) => step && step.type === 'Board').slice(0, 20);
  const legs = [];
  let pendingWalkMeters = 0;
  let lastTransitPoint = pointFromPair(raw.origen);
  for (let position = 0; position < plan.length; position += 1) {
    const board = plan[position];
    if (board && board.type === 'Street') {
      pendingWalkMeters += walkDistance(board.distance);
      continue;
    }
    if (!board || board.type !== 'Board' || !MODES[board.service_type]) continue;
    const alight = plan.slice(position + 1).find((step) => step && (step.type === 'Alight' || step.type === 'Board'));
    const validAlight = alight && alight.type === 'Alight' ? alight : null;
    const boardName = stopLabel(board);
    const alightName = stopLabel(validAlight);
    const upstreamLine = cleanText(board.service, 50);
    const mode = MODES[board.service_type];
    const routeDescriptor = mode === 'bondi'
      ? canonicalizeBusRoute({ service: upstreamLine })
      : { service: upstreamLine };
    const line = cleanText(routeDescriptor.service, 50);
    if (!boardName || !alightName || !line) continue;
    const boardPoint = pointFromGml(board.gml);
    const alightPoint = pointFromGml(validAlight && validAlight.gml);
    const summaryWalkMeters = walkDistance(summaryBoards[legs.length] && summaryBoards[legs.length].walked);
    let accessWalkMeters = Math.max(pendingWalkMeters, summaryWalkMeters);
    let walkSource = accessWalkMeters > 0 ? 'usig-network' : 'none';
    if (accessWalkMeters === 0) {
      const directMeters = planarDistance(lastTransitPoint, boardPoint);
      if (directMeters && directMeters >= 10) {
        accessWalkMeters = Math.round(directMeters * WALKING.geodesicFactor);
        walkSource = 'geodesic-fallback';
      }
    }
    legs.push({
      id: `${index}-${legs.length}`,
      mode,
      line,
      name: cleanText(board.long_name, 120),
      board: { name: boardName, gkba: boardPoint },
      alight: { name: alightName, gkba: alightPoint },
      direction: cleanText(routeDescriptor.routeAlias
        ? canonicalBusDestination(matchingBusAlias({ service: upstreamLine }), { destination: board.trip_description })
        : board.trip_description, 140),
      rideMinutes: numberIn(board.tiempo_estimado, 0, 600),
      accessWalkMeters: Math.round(accessWalkMeters),
      walkSource,
      arrivals: [],
      dataStatus: 'sin-arribos',
      source: null,
    });
    pendingWalkMeters = 0;
    lastTransitPoint = alightPoint;
  }
  const durationMinutes = numberIn(raw.tiempo, 0, 24 * 60);
  if (durationMinutes == null) return null;
  let finalWalkMeters = pendingWalkMeters;
  let finalWalkSource = finalWalkMeters > 0 ? 'usig-network' : 'none';
  if (finalWalkMeters === 0) {
    const directMeters = planarDistance(lastTransitPoint, pointFromPair(raw.destino));
    if (directMeters && directMeters >= 10) {
      finalWalkMeters = Math.round(directMeters * WALKING.geodesicFactor);
      finalWalkSource = 'geodesic-fallback';
    }
  }
  const walkMeters = legs.reduce((sum, leg) => sum + leg.accessWalkMeters, 0) + finalWalkMeters;
  if (!legs.length && walkMeters === 0) return null;
  return {
    id: cleanText(raw.id, 80) || `route-${index + 1}`,
    durationMinutes,
    actionableMinutes: durationMinutes,
    departInSeconds: null,
    walkMeters,
    finalWalkMeters: Math.round(finalWalkMeters),
    finalWalkSource,
    walkOnly: legs.length === 0,
    legs,
  };
}

function lineNumber(value) {
  return cleanText(value, 50).match(/^\s*(\d+)/)?.[1] || '';
}

function branchToken(value) {
  const match = cleanText(value, 80).match(/^\s*\d+\s*([A-Za-z][0-9A-Za-z]*)(?:\s|$)/);
  return match ? normalize(match[1]) : '';
}

function haversine(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(value));
}

function expectedDirections(value) {
  return cleanText(value, 140).split('$').map((part) => normalize(part.split('(')[0])).filter(Boolean);
}

function directionScore(expected, actual) {
  const actualWords = new Set(normalize(actual).split(' ').filter((word) => word.length >= 4));
  return Math.max(0, ...expectedDirections(expected).map((direction) => direction.split(' ').filter((word) => word.length >= 4 && actualWords.has(word)).length));
}

function validObaArrivalsEnvelope(payload, now = Date.now()) {
  const upstreamClock = Number(payload?.currentTime);
  return Number.isFinite(upstreamClock)
    && Math.abs(now - upstreamClock) <= BUS_PROVIDER_CLOCK_FRESH_MS
    && Array.isArray(payload?.data?.entry?.arrivalsAndDepartures);
}

function noteBusRealtime(options, result) {
  const observation = options && options.busRealtimeObservation;
  if (!observation) return;
  observation.attempted = true;
  if (result === 'valid') observation.valid = true;
  if (result === 'failed') observation.failed = true;
}

function selectBusArrivals(payload, leg, wanted, now = Date.now()) {
  if (!validObaArrivalsEnvelope(payload, now)) return [];
  const wantedBranch = branchToken(leg.line);
  const values = (payload?.data?.entry?.arrivalsAndDepartures || []).slice(0, 200)
    .filter((item) => item?.predicted === true
      && Number(item.predictedArrivalTime) > 0
      && String(item.routeId || '').trim()
      && String(item.routeShortName || '').trim()
      && String(item.tripId || '').trim()
      && String(item.tripHeadsign || '').trim()
      && Number(item.predictedArrivalTime) >= now - 45_000
      && Number(item.predictedArrivalTime) <= now + 3 * 60 * 60_000
      && lineNumber(item.routeShortName) === wanted)
    .map((item) => {
      const at = Number(item.predictedArrivalTime);
      return {
        destination: cleanText(item.tripHeadsign, 120),
        seconds: Math.max(0, Math.round((at - now) / 1000)),
        live: true,
        routeId: cleanText(item.routeId, 80) || null,
        routeShortName: cleanText(item.routeShortName, 80) || leg.line,
        tripId: cleanText(item.tripId, 100) || null,
        branchMatch: !wantedBranch || branchToken(item.routeShortName) === wantedBranch,
        score: directionScore(leg.direction, item.tripHeadsign),
      };
    }).filter((item) => Number.isFinite(item.seconds) && item.seconds <= 3 * 60 * 60);
  const expected = expectedDirections(leg.direction);
  const best = Math.max(0, ...values.map((item) => item.score));
  const byDirection = expected.length ? values.filter((item) => best > 0 && item.score === best) : values;
  const strict = byDirection.some((item) => item.branchMatch)
    ? byDirection.filter((item) => item.branchMatch) : byDirection;
  return strict.sort((a, b) => a.seconds - b.seconds || a.routeShortName.localeCompare(b.routeShortName))
    .slice(0, 6).map(({ branchMatch, score, ...item }) => item);
}

async function enrichBusOba(leg, context, options = {}) {
  if (!leg.board.gkba || !OBA_KEY) return leg;
  noteBusRealtime(options, 'attempted');
  const point = await toWgs(leg.board.gkba, context);
  const nearbyUrl = new URL(`${OBA}/stops-for-location.json`);
  nearbyUrl.searchParams.set('key', OBA_KEY);
  nearbyUrl.searchParams.set('lat', String(point.lat));
  nearbyUrl.searchParams.set('lon', String(point.lng));
  nearbyUrl.searchParams.set('radius', '140');
  const nearby = await context.fetchJson(nearbyUrl, { timeoutMs: 3000, maxBytes: 2 * 1024 * 1024 });
  if (!nearby.ok) {
    noteBusRealtime(options, 'failed');
    return leg;
  }
  const nearbyData = canonicalizeObaPayload(nearby.data);
  if (!nearbyData?.data || !Array.isArray(nearbyData.data.list)) {
    noteBusRealtime(options, 'failed');
    return leg;
  }
  const routes = new Map((nearbyData?.data?.references?.routes || []).slice(0, 2000).map((route) => [route.id, route]));
  const wanted = lineNumber(leg.line);
  const candidates = (nearby.data?.data?.list || []).slice(0, 200)
    .filter((stop) => (stop.routeIds || []).some((id) => lineNumber(routes.get(id)?.shortName) === wanted))
    .map((stop) => ({ ...stop, meters: haversine(point, { lat: Number(stop.lat), lng: Number(stop.lon) }) }))
    .filter((stop) => Number.isFinite(stop.meters) && stop.meters <= 140)
    .sort((a, b) => a.meters - b.meters);
  const stop = candidates[0];
  if (!stop || !/^[0-9A-Za-z_.:-]{1,40}$/.test(String(stop.id || ''))) {
    noteBusRealtime(options, 'valid');
    return leg;
  }

  const arrivalsUrl = new URL(`${OBA}/arrivals-and-departures-for-stop/${encodeURIComponent(stop.id)}.json`);
  arrivalsUrl.searchParams.set('key', OBA_KEY);
  const response = await context.fetchJson(arrivalsUrl, { timeoutMs: 3000, maxBytes: 2 * 1024 * 1024 });
  const exactBoard = {
    name: cleanText(stop.name, 160) || leg.board.name,
    lat: Number(stop.lat),
    lng: Number(stop.lon),
    stopId: String(stop.id),
    matchMeters: Math.round(stop.meters),
  };
  if (!response.ok) {
    noteBusRealtime(options, 'failed');
    return { ...leg, board: exactBoard };
  }
  const arrivalPayload = canonicalizeObaPayload(response.data);
  const clock = Date.now();
  if (!validObaArrivalsEnvelope(arrivalPayload, clock)) {
    noteBusRealtime(options, 'failed');
    return { ...leg, board: exactBoard };
  }
  noteBusRealtime(options, 'valid');
  const arrivals = selectBusArrivals(arrivalPayload, leg, wanted, clock);
  return {
    ...leg,
    board: exactBoard,
    arrivals,
    dataStatus: arrivals.length ? (arrivals.some((item) => item.live) ? 'en-vivo' : 'programado') : 'sentido-no-confirmado',
    source: { name: 'SUBE / Cuándo SUBO', url: 'https://www.argentina.gob.ar/sube/cuandosubo' },
  };
}

async function enrichBusGcba(leg, context, options = {}) {
  const id = process.env.BA_CLIENT_ID;
  const secret = process.env.BA_CLIENT_SECRET;
  if (!leg.board.gkba || !id || !secret) return leg;
  noteBusRealtime(options, 'attempted');
  const point = await toWgs(leg.board.gkba, context);
  const wanted = lineNumber(leg.line);
  const area = staticArea({ lat: point.lat, lon: point.lng, radius: 140 });
  const routesById = new Map(area.routes.map((route) => [route.id, route]));
  const candidates = area.stops.filter((stop) => (stop.routeIds || []).some((routeId) => (
    lineNumber(routesById.get(routeId)?.shortName) === wanted
  ))).slice(0, 6);
  if (!candidates.length) {
    noteBusRealtime(options, 'valid');
    return leg;
  }
  const settled = await Promise.all(candidates.map(async (stop) => {
    const routes = (stop.routeIds || []).map((routeId) => routesById.get(routeId)).filter(Boolean);
    const result = await fetchGcbaForecast(stop.stopCode || stop.id, routes, {
      clientId: id,
      clientSecret: secret,
      fetchJson: context.fetchJson,
      now: Date.now,
      timeoutMs: 3000,
    });
    const payload = {
      currentTime: Date.now(),
      data: { entry: { arrivalsAndDepartures: result.arrivals || [] } },
    };
    return {
      stop,
      payloadValid: result.payloadValid === true,
      arrivals: result.payloadValid === true ? selectBusArrivals(payload, leg, wanted, Date.now()) : [],
    };
  }));
  const valid = settled.filter((item) => item.payloadValid);
  if (!valid.length) {
    noteBusRealtime(options, 'failed');
    return leg;
  }
  noteBusRealtime(options, 'valid');
  const selected = valid.filter((item) => item.arrivals.length)
    .sort((left, right) => left.arrivals[0].seconds - right.arrivals[0].seconds)[0]
    || valid[0];
  const exactBoard = {
    name: cleanText(selected.stop.name, 160) || leg.board.name,
    lat: Number(selected.stop.lat),
    lng: Number(selected.stop.lng),
    stopId: String(selected.stop.id),
    stopCode: String(selected.stop.stopCode || selected.stop.id),
    matchMeters: Math.round(selected.stop.distanceMeters),
  };
  return {
    ...leg,
    board: exactBoard,
    arrivals: selected.arrivals,
    dataStatus: selected.arrivals.length ? 'en-vivo' : 'sin-arribos',
    source: { name: 'GCBA', url: 'https://data.buenosaires.gob.ar/es/dataset/api-transporte-publico' },
  };
}

async function enrichBusCuandosubo(leg, context, options = {}) {
  if (!leg.board.gkba || typeof options.cuandosuboArrivals !== 'function') return leg;
  noteBusRealtime(options, 'attempted');
  const point = await toWgs(leg.board.gkba, context);
  const wanted = lineNumber(leg.line);
  const area = staticArea({ lat: point.lat, lon: point.lng, radius: 140 });
  const routesById = new Map(area.routes.map((route) => [route.id, canonicalizeBusRoute(route)]));
  const candidates = area.stops.filter((stop) => (stop.routeIds || []).some((routeId) => (
    lineNumber(routesById.get(routeId)?.shortName) === wanted
  ))).slice(0, 6);
  const clock = typeof options.now === 'function' ? options.now() : Date.now();
  const settled = await Promise.all(candidates.map(async (stop) => {
    try {
      const result = await options.cuandosuboArrivals(stop.stopCode || stop.id);
      const fetchedAt = Number(result?.fetchedAt);
      if (!result || !Array.isArray(result.arrivals) || !Number.isFinite(fetchedAt)
        || Math.abs(clock - fetchedAt) > BUS_PROVIDER_CLOCK_FRESH_MS) return null;
      const payload = canonicalizeObaPayload({
        currentTime: fetchedAt,
        data: { entry: { arrivalsAndDepartures: result.arrivals } },
      });
      return { stop, arrivals: selectBusArrivals(payload, leg, wanted, clock) };
    } catch (error) {
      return null;
    }
  }));
  const valid = settled.filter(Boolean);
  if (!valid.length) {
    noteBusRealtime(options, 'failed');
    return leg;
  }
  noteBusRealtime(options, 'valid');
  const selected = valid.filter((item) => item.arrivals.length)
    .sort((left, right) => left.arrivals[0].seconds - right.arrivals[0].seconds)[0]
    || valid[0];
  const exactBoard = {
    name: cleanText(selected.stop.name, 160) || leg.board.name,
    lat: Number(selected.stop.lat),
    lng: Number(selected.stop.lng),
    stopId: String(selected.stop.id),
    stopCode: String(selected.stop.stopCode || selected.stop.id),
    matchMeters: Math.round(selected.stop.distanceMeters),
  };
  return {
    ...leg,
    board: exactBoard,
    arrivals: selected.arrivals,
    dataStatus: selected.arrivals.length ? 'en-vivo' : 'sin-arribos',
    source: { name: 'SUBE / Cuándo SUBO', url: 'https://www.argentina.gob.ar/sube/cuandosubo' },
  };
}

async function enrichBus(leg, context, options = {}) {
  if (options.busRealtimeProvider === 'oba') return enrichBusOba(leg, context, options);
  if (options.busRealtimeProvider === 'gcba') return enrichBusGcba(leg, context, options);
  if (!options.busRealtimeProvider && options.cuandosuboArrivals) {
    return enrichBusCuandosubo(leg, context, options);
  }
  return leg;
}

function stationSequenceMatches(stations, boardName, alightName) {
  const start = stations.findIndex((station) => normalize(station.nombre || station.stop_name) === normalize(boardName));
  const end = stations.findIndex((station) => normalize(station.nombre || station.stop_name) === normalize(alightName));
  return start >= 0 && end > start;
}

async function enrichTrainLive(leg, context) {
  const candidates = TRAIN_STATIONS.filter((station) => normalize(station.nombre) === normalize(leg.board.name) && /^\d+$/.test(String(station.id)));
  for (const station of candidates.slice(0, 5)) {
    try {
      const response = await context.fetchJson(`${SOFSE}/arribos/estacion/${station.id}`, { timeoutMs: 3200, maxBytes: 3 * 1024 * 1024 });
      if (!response.ok) continue;
      const arrivals = (response.data?.results || []).slice(0, 100).filter((item) => {
        return stationSequenceMatches(item.servicio?.estaciones || [], leg.board.name, leg.alight.name)
          && Number(item.arribo?.segundos) >= -60;
      }).map((item) => ({
        destination: cleanText(item.servicio?.hasta?.estacion?.nombre, 120),
        seconds: Math.max(0, Number(item.arribo?.segundos) || 0),
        live: Boolean(item.arribo?.llegada?.estimada),
        platform: cleanText(item.arribo?.anden?.nombre, 30) || null,
      })).sort((a, b) => a.seconds - b.seconds).slice(0, 3);
      if (arrivals.length) return {
        ...leg,
        arrivals,
        dataStatus: arrivals.some((item) => item.live) ? 'en-vivo' : 'programado',
        source: { name: 'Trenes Argentinos', url: 'https://www.argentina.gob.ar/transporte/trenes-argentinos' },
      };
    } catch (error) {}
  }
  return leg;
}

const DATE_FORMATTERS = new Map();

function zonedParts(epoch, timezone) {
  if (!DATE_FORMATTERS.has(timezone)) DATE_FORMATTERS.set(timezone, new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }));
  const parts = DATE_FORMATTERS.get(timezone).formatToParts(new Date(epoch));
  const value = (type) => Number(parts.find((part) => part.type === type).value);
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') };
}

function dateString(parts) {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function addDays(date, delta) {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + delta));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function scheduleDayType(date, schedule) {
  if ((schedule.nationalHolidays || []).includes(date)) return 'sundayHoliday';
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 'sundayHoliday' : weekday === 6 ? 'saturday' : 'weekday';
}

function serviceEpoch(serviceDate, elapsedMinutes, timezone) {
  const [year, month, day] = serviceDate.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day, 0, elapsedMinutes, 0);
  let epoch = target;
  for (let index = 0; index < 3; index += 1) {
    const actual = zonedParts(epoch, timezone);
    epoch += target - Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
  }
  return epoch;
}

function nextUrquizaArrivals(stationId, schedule, now = Date.now()) {
  const timezone = schedule.timezone || 'America/Argentina/Buenos_Aires';
  const today = dateString(zonedParts(now, timezone));
  const output = [];
  for (const serviceDate of [addDays(today, -1), today]) {
    const station = schedule.schedules?.[scheduleDayType(serviceDate, schedule)]?.[stationId];
    if (!station) continue;
    for (const [field, destination] of [['toGeneralLemos', 'General Lemos'], ['toFedericoLacroze', 'Federico Lacroze']]) {
      for (const minutes of (station[field] || []).slice(0, 300)) {
        const scheduledAt = serviceEpoch(serviceDate, minutes, timezone);
        const seconds = Math.round((scheduledAt - now) / 1000);
        if (seconds >= -60) output.push({ destination, seconds: Math.max(0, seconds), scheduledAt });
      }
    }
  }
  return output.sort((a, b) => a.scheduledAt - b.scheduledAt);
}

function scheduledMatch(catalog, leg) {
  const origin = catalog.findIndex((station) => normalize(station.nombre) === normalize(leg.board.name));
  const destination = catalog.findIndex((station) => normalize(station.nombre) === normalize(leg.alight.name));
  return origin >= 0 && destination >= 0 && origin !== destination ? { origin, destination, station: catalog[origin] } : null;
}

async function enrichUrquiza(leg, match) {
  const wanted = match.destination > match.origin ? 'General Lemos' : 'Federico Lacroze';
  const arrivals = nextUrquizaArrivals(match.station.id, URQUIZA_SCHEDULE)
    .filter((item) => normalize(item.destination) === normalize(wanted)).slice(0, 3)
    .map((item) => ({ destination: item.destination, seconds: item.seconds, live: false }));
  return {
    ...leg,
    arrivals,
    dataStatus: arrivals.length ? 'programado' : 'sin-arribos',
    source: { name: 'Metrovías', url: 'https://metrovias.com.ar/index.php/horarios-del-servicio-linea-urquiza/' },
  };
}

async function enrichBelgranoNorte(leg, match, context) {
  const response = await context.fetchJson(`${PUBLIC_APP}/api/belgrano-norte?station=${encodeURIComponent(match.station.id)}`, { timeoutMs: 4000, maxBytes: 512 * 1024 });
  if (!response.ok) return leg;
  const wanted = match.destination > match.origin ? 'Villa Rosa' : 'Retiro';
  const arrivals = (response.data?.arrivals || []).filter((item) => normalize(item.destination) === normalize(wanted)).slice(0, 3).map((item) => ({
    destination: cleanText(item.destination, 120), seconds: Math.max(0, Number(item.seconds) || 0), live: false,
  }));
  return {
    ...leg,
    arrivals,
    dataStatus: arrivals.length ? 'programado' : 'sin-arribos',
    source: { name: 'Ferrovías', url: cleanText(response.data?.sourceUrl, 300) || 'https://ferrovias.com.ar/horarios/' },
  };
}

async function enrichTrain(leg, context) {
  const urquiza = scheduledMatch(URQUIZA_STATIONS, leg);
  if (urquiza) return enrichUrquiza(leg, urquiza);
  const belgrano = scheduledMatch(BELGRANO_NORTE_STATIONS, leg);
  if (belgrano) return enrichBelgranoNorte(leg, belgrano, context);
  return enrichTrainLive(leg, context);
}

async function enrichSubway(leg, context) {
  if (leg.stationStatus?.board?.usable === false || leg.stationStatus?.alight?.usable === false) {
    return { ...leg, arrivals: [], dataStatus: 'estacion-cerrada', source: null };
  }
  const id = process.env.BA_CLIENT_ID;
  const secret = process.env.BA_CLIENT_SECRET;
  if (!id || !secret) return leg;
  const query = new URLSearchParams({ client_id: id, client_secret: secret, json: '1' });
  const response = await context.fetchJson(`${BA}/subtes/forecastGTFS?${query}`, { timeoutMs: 3200, maxBytes: 3 * 1024 * 1024 });
  if (!response.ok) return leg;
  const wantedLine = normalize(leg.line).replace(/^linea /, '');
  const now = Math.floor(Date.now() / 1000);
  const arrivals = [];
  for (const entity of (response.data?.Entity || []).slice(0, 1000)) {
    const line = entity.Linea;
    if (!line || normalize(line.Route_Id).replace(/^linea /, '') !== wantedLine) continue;
    const stations = Array.isArray(line.Estaciones) ? line.Estaciones : [];
    if (!stationSequenceMatches(stations, leg.board.name, leg.alight.name)) continue;
    const start = stations.findIndex((station) => normalize(station.stop_name) === normalize(leg.board.name));
    const epoch = Number(stations[start]?.arrival?.time);
    if (!Number.isFinite(epoch) || epoch < now - 60) continue;
    arrivals.push({ destination: cleanText(stations.at(-1)?.stop_name, 120), seconds: Math.max(0, epoch - now), live: true });
  }
  arrivals.sort((a, b) => a.seconds - b.seconds);
  return {
    ...leg,
    arrivals: arrivals.slice(0, 3),
    dataStatus: arrivals.length ? 'en-vivo' : 'sin-arribos',
    source: { name: 'GCBA', url: 'https://api-transporte.buenosaires.gob.ar/' },
  };
}

function applySubteStationStatus(routes, state) {
  const index = subteStatusIndex(state || { stations: [] }, SUBTE_STATIONS);
  const publicStatus = (status) => status ? {
    line: status.line,
    station: status.station,
    status: status.status,
    usable: status.usable,
    since: status.since || null,
    reason: status.reason,
    officialUrl: status.officialUrl,
  } : null;
  return routes.map((route) => {
    let unusable = false;
    const legs = route.legs.map((leg) => {
      if (leg.mode !== 'subte') return leg;
      const board = subteStationStatus(index, leg.line, leg.board?.name);
      const alight = subteStationStatus(index, leg.line, leg.alight?.name);
      if (board?.usable === false || alight?.usable === false) unusable = true;
      return { ...leg, stationStatus: { board: publicStatus(board), alight: publicStatus(alight) } };
    });
    return unusable ? null : { ...route, legs };
  }).filter(Boolean);
}

async function enrichLeg(leg, context, options = {}) {
  try {
    if (leg.mode === 'bondi') return await enrichBus(leg, context, options);
    if (leg.mode === 'tren') return await enrichTrain(leg, context);
    if (leg.mode === 'subte') return await enrichSubway(leg, context);
  } catch (error) {
    if (leg.mode === 'bondi' && (options.busRealtimeProvider || options.cuandosuboArrivals)) {
      noteBusRealtime(options, 'failed');
    }
  }
  return leg;
}

function estimateWalking(meters, source, extraMeters = 0) {
  const routeMeters = Math.max(0, Number(meters) || 0);
  const uncertaintyMeters = Math.max(0, Number(extraMeters) || 0);
  const seconds = Math.ceil((routeMeters + uncertaintyMeters) / WALKING.speedMetersPerSecond);
  return {
    meters: Math.round(routeMeters),
    uncertaintyMeters: Math.round(uncertaintyMeters),
    seconds,
    minutes: routeMeters + uncertaintyMeters > 0 ? Math.max(1, Math.ceil(seconds / 60)) : 0,
    approximate: true,
    source: source || 'unknown',
  };
}

function applyReachability(route, options = {}) {
  const gpsAccuracyMeters = Math.min(
    WALKING.maxGpsAccuracyMeters,
    Math.max(0, Number(options.originAccuracyMeters) || 0),
  );
  let elapsedSeconds = 0;
  let selectedCount = 0;
  let missingCount = 0;
  let knownUnreachable = false;
  const legs = route.legs.map((leg, index) => {
    const stopOffsetMeters = Math.max(0, Number(leg.board?.matchMeters) || 0);
    const extraMeters = stopOffsetMeters + (index === 0 ? gpsAccuracyMeters : 0);
    const walk = estimateWalking(leg.accessWalkMeters, leg.walkSource, extraMeters);
    const safetySeconds = index === 0 ? WALKING.boardingSlackSeconds : WALKING.transferSlackSeconds;
    const readyInSeconds = elapsedSeconds + walk.seconds + safetySeconds;
    const arrivals = (Array.isArray(leg.arrivals) ? leg.arrivals : [])
      .filter((arrival) => Number.isFinite(Number(arrival.seconds)))
      .sort((a, b) => Number(a.seconds) - Number(b.seconds))
      .map((arrival) => ({ ...arrival, reachable: Number(arrival.seconds) >= readyInSeconds }));
    const selectedIndex = arrivals.findIndex((arrival) => arrival.reachable);
    const selectedArrival = selectedIndex >= 0 ? arrivals[selectedIndex] : null;
    if (arrivals.length && !selectedArrival) knownUnreachable = true;
    if (!arrivals.length) missingCount += 1;
    if (selectedArrival) {
      selectedCount += 1;
      arrivals[selectedIndex] = { ...selectedArrival, selected: true };
      elapsedSeconds = Number(selectedArrival.seconds) + Math.round((Number(leg.rideMinutes) || 0) * 60);
    } else {
      elapsedSeconds += walk.seconds + Math.round((Number(leg.rideMinutes) || 0) * 60);
    }
    return {
      ...leg,
      walk,
      safetySeconds,
      readyInSeconds,
      selectedArrival: selectedArrival ? arrivals[selectedIndex] : null,
      waitSeconds: selectedArrival ? Math.max(0, Number(selectedArrival.seconds) - readyInSeconds) : null,
      arrivals,
    };
  });
  const finalWalk = estimateWalking(route.finalWalkMeters, route.finalWalkSource);
  const calculatedSeconds = elapsedSeconds + finalWalk.seconds;
  const totalMinutes = knownUnreachable ? null : Math.max(
    Math.ceil(calculatedSeconds / 60),
    Number(route.durationMinutes) || 0,
  );
  let reachability = 'planned';
  if (route.walkOnly) reachability = 'walk-only';
  else if (knownUnreachable) reachability = 'unreachable';
  else if (selectedCount && missingCount) reachability = 'partial';
  else if (selectedCount === legs.length && legs.length) reachability = 'confirmed';
  const firstSelected = legs[0] && legs[0].selectedArrival;
  return {
    ...route,
    legs,
    finalWalk,
    departInSeconds: firstSelected ? firstSelected.seconds : null,
    actionableMinutes: totalMinutes == null ? Number.MAX_SAFE_INTEGER : totalMinutes,
    totalMinutes,
    reachability,
    recommendable: !knownUnreachable,
  };
}

async function enrichItinerary(route, context, options) {
  const legs = await Promise.all(route.legs.map((leg) => enrichLeg(leg, context, options)));
  return applyReachability({ ...route, legs }, options);
}

function within(promise, timeoutMs, fallback, onTimeout) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => {
        if (onTimeout) onTimeout();
        resolve(fallback);
      }, timeoutMs);
    }),
  ]);
}

async function planRoutes(origin, destination, options = {}) {
  const context = createRequestContext();
  const raw = await requestUsig(origin, destination, context);
  const normalized = applySubteStationStatus(raw.map(normalizeItinerary).filter(Boolean), options.subteStationStatus);
  const routes = await Promise.all(normalized.map((route) => within(
    enrichItinerary(route, context, options),
    3600,
    applyReachability(route, options),
    () => {
      if ((options.busRealtimeProvider || options.cuandosuboArrivals)
        && route.legs.some((leg) => leg.mode === 'bondi')) {
        noteBusRealtime(options, 'failed');
      }
    },
  )));
  const rank = { confirmed: 0, 'walk-only': 0, partial: 1, planned: 2, unreachable: 3 };
  return routes.sort((a, b) => (rank[a.reachability] ?? 4) - (rank[b.reachability] ?? 4)
    || a.actionableMinutes - b.actionableMinutes || a.durationMinutes - b.durationMinutes);
}

module.exports = {
  planRoutes,
  parseRequestBody,
  _test: {
    cleanText, normalize, validPoint, normalizeItinerary, pointFromGml,
    lineNumber, branchToken, expectedDirections, directionScore, stationSequenceMatches, nextUrquizaArrivals,
    selectBusArrivals, validObaArrivalsEnvelope, estimateWalking, applyReachability, createRequestContext, WALKING,
    enrichBusCuandosubo, enrichBusGcba,
    requestUsig, fetchUsigPlanning, failureKind, usigCacheKey,
    applySubteStationStatus,
  },
};
