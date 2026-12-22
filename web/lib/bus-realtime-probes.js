'use strict';

const { fetchGcbaForecast } = require('./gcba-bus-forecast');
const { gcbaStop } = require('./bondi-static-fallback');

const OBA_BASE = 'https://cuandosubo.sube.gob.ar/onebusaway-api-webapp/api/where';
const PROBE_REGIONS = Object.freeze([
  { id: 'caba', lat: -34.6037, lon: -58.3816, stopCodes: ['20178', '20177'] },
  { id: 'norte', lat: -34.426, lon: -58.579, stopCodes: ['6805124549', '6805102787'] },
  { id: 'oeste', lat: -34.653, lon: -58.619, stopCodes: ['6568116677', '6568107058'] },
  { id: 'sur', lat: -34.706, lon: -58.392, stopCodes: ['6434100220', '6434101028'] },
]);
const GCBA_STOP_CODES = Object.freeze(PROBE_REGIONS.flatMap((region) => region.stopCodes));
const MAX_OBA_STOPS = 4;
const MAX_PREDICTION_MS = 3 * 60 * 60 * 1000;
const MAX_OBA_CLOCK_AGE_MS = 2 * 60_000;

function validObaPayload(data) {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data)
    && data.code === 200 && data.data && typeof data.data === 'object');
}

function validObaPredictionsPayload(payload, now = Date.now()) {
  if (!validObaPayload(payload)) return false;
  const currentTime = Number(payload.currentTime);
  return Number.isFinite(currentTime)
    && Math.abs(now - currentTime) <= MAX_OBA_CLOCK_AGE_MS
    && Array.isArray(payload.data?.entry?.arrivalsAndDepartures);
}

function freshObaPredictions(payload, now = Date.now()) {
  if (!validObaPredictionsPayload(payload, now)) return [];
  const arrivals = payload.data.entry.arrivalsAndDepartures;
  return arrivals.filter((arrival) => {
    const predictedAt = Number(arrival && arrival.predictedArrivalTime);
    return arrival && arrival.predicted === true
      && Number.isFinite(predictedAt)
      && predictedAt >= now - 45_000
      && predictedAt <= now + MAX_PREDICTION_MS
      && String(arrival.routeId || '').trim().length > 0
      && String(arrival.routeShortName || '').trim().length > 0
      && String(arrival.tripId || '').trim().length > 0
      && String(arrival.tripHeadsign || '').trim().length > 0;
  });
}

async function probeGcba(options = {}) {
  const clientId = String(options.clientId || '').trim();
  const clientSecret = String(options.clientSecret || '').trim();
  if (!clientId || !clientSecret) return { configured: false, ok: false, reason: 'not_configured' };
  const results = await Promise.all(PROBE_REGIONS.map(async (region) => {
    let sawValidPayload = false;
    for (const stopCode of region.stopCodes) {
      const stop = gcbaStop(stopCode);
      if (!stop) continue;
      const result = await fetchGcbaForecast(stopCode, stop.routes, {
        clientId,
        clientSecret,
        fetchJson: options.fetchJson,
        now: options.now,
        timeoutMs: options.timeoutMs || 3500,
      });
      if (result.ok) return { id: region.id, ok: true, predictionCount: result.arrivals.length };
      if (result.payloadValid) sawValidPayload = true;
      if (result.status === 401 || result.status === 403) break;
    }
    return { id: region.id, ok: sawValidPayload ? null : false, predictionCount: 0 };
  }));
  const cabaResult = results.find((result) => result.id === 'caba');
  const corridorResults = results.filter((result) => result.id !== 'caba');
  const caba = cabaResult?.ok === true;
  const corridors = corridorResults.filter((result) => result.ok === true).length;
  const failed = cabaResult?.ok === false || corridorResults.every((result) => result.ok === false);
  const outcome = caba && corridors >= 1 ? true : failed ? false : null;
  return {
    configured: true,
    ok: outcome,
    reason: outcome === true ? null : outcome === null ? 'inconclusive' : 'insufficient_coverage',
    predictionCount: results.reduce((sum, result) => sum + result.predictionCount, 0),
    coverage: { caba, corridors, checked: results.length },
  };
}

async function probeObaRegion(region, options, apiKey, now) {
  const query = new URLSearchParams({
    key: apiKey,
    lat: String(region.lat),
    lon: String(region.lon),
    radius: '600',
    maxCount: '40',
  });
  try {
    const stopsResponse = await options.fetchJson(`${OBA_BASE}/stops-for-location.json?${query}`, {
      headers: { Accept: 'application/json' }, timeoutMs: options.timeoutMs || 3500,
    });
    if (!stopsResponse.ok || !validObaPayload(stopsResponse.data)) {
      return { id: region.id, ok: false, reason: 'upstream_http' };
    }
    if (!Array.isArray(stopsResponse.data.data.list) || !stopsResponse.data.data.list.length) {
      return { id: region.id, ok: false, reason: 'invalid_response' };
    }
    const stops = stopsResponse.data.data.list.slice(0, MAX_OBA_STOPS);
    let sawValidPayload = false;
    for (const stop of stops) {
      if (!/^[0-9A-Za-z_.:-]{1,40}$/.test(String(stop && stop.id || ''))) continue;
      const arrivals = await options.fetchJson(
        `${OBA_BASE}/arrivals-and-departures-for-stop/${encodeURIComponent(stop.id)}.json?key=${encodeURIComponent(apiKey)}`,
        { headers: { Accept: 'application/json' }, timeoutMs: options.timeoutMs || 3500 },
      );
      const payloadValid = arrivals.ok && validObaPredictionsPayload(arrivals.data, now);
      if (payloadValid) sawValidPayload = true;
      const live = payloadValid ? freshObaPredictions(arrivals.data, now) : [];
      if (live.length) return { id: region.id, ok: true, predictionCount: live.length };
      if (arrivals.status === 401 || arrivals.status === 403) break;
    }
    return {
      id: region.id,
      ok: sawValidPayload ? null : false,
      reason: sawValidPayload ? 'inconclusive' : 'invalid_response',
    };
  } catch (error) {
    return { id: region.id, ok: false, reason: error && error.name === 'AbortError' ? 'timeout' : 'invalid_response' };
  }
}

async function probeOba(options = {}) {
  const apiKey = String(options.apiKey || '').trim();
  if (!apiKey) return { configured: false, ok: false, reason: 'not_configured' };
  const now = (options.now || Date.now)();
  const results = await Promise.all(PROBE_REGIONS.map((region) => probeObaRegion(region, options, apiKey, now)));
  const cabaResult = results.find((result) => result.id === 'caba');
  const corridorResults = results.filter((result) => result.id !== 'caba');
  const caba = cabaResult?.ok === true;
  const corridors = corridorResults.filter((result) => result.ok === true).length;
  const failed = cabaResult?.ok === false || corridorResults.every((result) => result.ok === false);
  const outcome = caba && corridors >= 1 ? true : failed ? false : null;
  return {
    configured: true,
    ok: outcome,
    reason: outcome === true ? null : outcome === null ? 'inconclusive' : 'insufficient_coverage',
    predictionCount: results.reduce((sum, result) => sum + Number(result.predictionCount || 0), 0),
    coverage: { caba, corridors, checked: results.length },
  };
}

async function probeBusProviders(options = {}) {
  const [gcba, oba] = await Promise.all([
    probeGcba(options),
    probeOba(options),
  ]);
  return { gcba, oba };
}

module.exports = {
  GCBA_STOP_CODES,
  PROBE_REGIONS,
  freshObaPredictions,
  probeBusProviders,
  probeGcba,
  probeOba,
  validObaPredictionsPayload,
  validObaPayload,
};
