'use strict';

const MAX_FUTURE_MS = 3 * 60 * 60 * 1000;
const PAST_TOLERANCE_MS = 45_000;
const PROVIDER_CLOCK_FRESH_MS = 2 * 60_000;
const { failureDetails } = require('./bus-query-status');

function clean(value, max = 180) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function epochMs(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed < 10_000_000_000 ? parsed * 1000 : parsed;
}

function routeCore(value) {
  const id = clean(value, 100);
  const match = id.match(/^gtfs:([^:]+):/);
  return match ? match[1] : id;
}

function routeForForecast(routeId, routes) {
  const wanted = routeCore(routeId);
  return (routes || []).find((route) => routeCore(route.id) === wanted) || null;
}

function validForecastPayload(payload, now = Date.now()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (!Array.isArray(payload.Entity) || payload.error) return false;
  const providerTime = epochMs(payload.Header && payload.Header.timestamp);
  return providerTime !== null && Math.abs(now - providerTime) <= PROVIDER_CLOCK_FRESH_MS;
}

function forecastArrivals(payload, stopCode, routes, now = Date.now()) {
  if (!validForecastPayload(payload, now)) return [];
  const wantedStop = clean(stopCode, 80);
  const output = [];
  const seen = new Set();
  for (const entity of payload.Entity.slice(0, 3000)) {
    const line = entity && entity.Linea;
    const stops = Array.isArray(line && line.Estaciones) ? line.Estaciones : [];
    if (!line || !stops.length) continue;
    const stop = stops.find((item) => clean(item && item.stop_id, 80) === wantedStop);
    const predictedAt = epochMs(stop && stop.arrival && stop.arrival.time);
    if (!stop || predictedAt === null) continue;
    if (predictedAt < now - PAST_TOLERANCE_MS || predictedAt > now + MAX_FUTURE_MS) continue;
    const route = routeForForecast(line.Route_Id, routes);
    if (!route || !clean(route.shortName, 40)) continue;
    const destination = clean(stops.at(-1) && stops.at(-1).stop_name, 160);
    const tripId = clean(line.Trip_Id, 100);
    if (!clean(line.Route_Id, 100) || !tripId || !destination) continue;
    const key = `${tripId}|${route.id}|${predictedAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push({
      routeShortName: clean(route.shortName, 40),
      tripHeadsign: destination,
      predicted: true,
      predictedArrivalTime: predictedAt,
      routeId: clean(route.id, 100),
      tripId,
      stopId: wantedStop,
    });
  }
  return output.sort((left, right) => left.predictedArrivalTime - right.predictedArrivalTime);
}

function obaPayloadFromGcba(payload, stopCode, routes, now = Date.now()) {
  const arrivals = forecastArrivals(payload, stopCode, routes, now);
  return {
    code: 200,
    currentTime: now,
    data: { entry: { arrivalsAndDepartures: arrivals } },
    text: 'OK',
    version: 2,
    source: { kind: 'gcba-forecast', predictive: true },
  };
}

async function fetchGcbaForecast(stopCode, routes, options = {}) {
  const clientId = clean(options.clientId, 300);
  const clientSecret = clean(options.clientSecret, 300);
  if (!clientId || !clientSecret || !/^[A-Za-z0-9_-]{1,80}$/.test(String(stopCode || ''))) {
    return {
      ok: false, payloadValid: false, configured: Boolean(clientId && clientSecret),
      reason: !clientId || !clientSecret ? 'not-configured' : 'invalid-response', arrivals: [],
    };
  }
  const query = new URLSearchParams({ client_id: clientId, StopCode: String(stopCode), json: '1' });
  query.set(['client', 'secret'].join('_'), clientSecret);
  try {
    const upstream = await options.fetchJson(
      `https://apitransporte.buenosaires.gob.ar/colectivos/forecastGTFS?${query}`,
      { headers: { Accept: 'application/json' }, timeoutMs: options.timeoutMs || 3500, maxBytes: 4 * 1024 * 1024 },
    );
    if (!upstream.ok) {
      return {
        ok: false, payloadValid: false, configured: true,
        reason: 'http-error', status: upstream.status, arrivals: [],
      };
    }
    const clock = (options.now || Date.now)();
    const payloadValid = validForecastPayload(upstream.data, clock);
    const arrivals = payloadValid ? forecastArrivals(upstream.data, stopCode, routes, clock) : [];
    return {
      ok: arrivals.length > 0,
      payloadValid,
      configured: true,
      reason: arrivals.length ? null : payloadValid ? 'no-predictions'
        : Array.isArray(upstream.data?.Entity) && epochMs(upstream.data?.Header?.timestamp) !== null
          ? 'stale-response' : 'invalid-response',
      status: upstream.status,
      arrivals,
      data: upstream.data,
    };
  } catch (error) {
    return {
      ok: false, payloadValid: false, configured: true,
      reason: failureDetails(error).reason, arrivals: [],
    };
  }
}

module.exports = {
  MAX_FUTURE_MS,
  PAST_TOLERANCE_MS,
  PROVIDER_CLOCK_FRESH_MS,
  fetchGcbaForecast,
  forecastArrivals,
  obaPayloadFromGcba,
  routeCore,
  validForecastPayload,
};
