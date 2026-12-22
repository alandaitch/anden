'use strict';

// Nominatim se usa sólo después de una acción explícita del usuario.
// Su política prohíbe usar el servicio público como autocompletado.
const { allowSameOriginPost, fetchJson, jsonError } = require('../lib/http');

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const AMBA_BOUNDS = Object.freeze({ minLat: -35.5, maxLat: -33.7, minLng: -59.5, maxLng: -57.5 });
const ROSARIO_BOUNDS = Object.freeze({ minLat: -33.14, maxLat: -32.78, minLng: -60.85, maxLng: -60.47 });
const PUERTO_MADRYN_BOUNDS = Object.freeze({ minLat: -42.9, maxLat: -42.65, minLng: -65.2, maxLng: -64.85 });
const MAX_BODY_BYTES = 1024;
const MAX_QUERY_CHARS = 120;
const MAX_RESULTS = 8;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const MIN_UPSTREAM_INTERVAL_MS = 1100;
const cache = new Map();
let upstreamQueue = Promise.resolve();
let lastUpstreamAt = 0;

function compact(value, max = MAX_QUERY_CHARS) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function normalize(value) {
  return compact(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es-AR');
}

function parseBody(req) {
  const declaredLength = Number(req.headers['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return null;
  let body = req.body;
  if (typeof body === 'string' && Buffer.byteLength(body, 'utf8') <= MAX_BODY_BYTES) {
    try { body = JSON.parse(body); } catch (error) { return null; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  try {
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) return null;
  } catch (error) { return null; }
  const query = compact(body.query, MAX_QUERY_CHARS + 1);
  if (query.length < 3 || query.length > MAX_QUERY_CHARS) return null;
  return { query, region: ['26', '82'].includes(body.region) ? body.region : null };
}

function validPoint(lat, lng, bounds = AMBA_BOUNDS) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= bounds.minLat && lat <= bounds.maxLat
    && lng >= bounds.minLng && lng <= bounds.maxLng;
}

function placeName(item) {
  return compact(item?.namedetails?.name || item?.name || String(item?.display_name || '').split(',')[0], 160);
}

function placeContext(item, name) {
  const parts = String(item?.display_name || '').split(',').map((part) => compact(part, 100)).filter(Boolean);
  if (normalize(parts[0]) === normalize(name)) parts.shift();
  return compact(parts.slice(0, 4).join(', '), 220);
}

function normalizeResults(items, bounds = AMBA_BOUNDS) {
  const seen = new Set();
  const results = [];
  for (const item of Array.isArray(items) ? items : []) {
    const lat = Number(item?.lat);
    const lng = Number(item?.lon);
    const name = placeName(item);
    if (!name || !validPoint(lat, lng, bounds)) continue;
    const key = `${normalize(name)}|${lat.toFixed(5)}|${lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const context = placeContext(item, name);
    results.push({
      label: compact([name, context].filter(Boolean).join(', '), 260),
      name,
      context,
      category: compact(item?.type || item?.addresstype || item?.class, 60),
      lat,
      lng,
      provider: 'OpenStreetMap Nominatim',
      approximate: false,
    });
    if (results.length >= MAX_RESULTS) break;
  }
  return results;
}

function searchUrl(query, bounds = AMBA_BOUNDS) {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: String(MAX_RESULTS),
    countrycodes: 'ar',
    viewbox: `${bounds.minLng},${bounds.maxLat},${bounds.maxLng},${bounds.minLat}`,
    bounded: '1',
    addressdetails: '1',
    namedetails: '1',
    'accept-language': 'es-AR,es',
  });
  return `${NOMINATIM}?${params.toString()}`;
}

function remember(key, results, now = Date.now()) {
  cache.set(key, { expires: now + CACHE_TTL_MS, results });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function cached(key, now = Date.now()) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expires <= now) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

function queuedFetch(url, context) {
  const run = async () => {
    const waitMs = Math.max(0, MIN_UPSTREAM_INTERVAL_MS - (context.now() - lastUpstreamAt));
    if (waitMs) await context.sleep(waitMs);
    lastUpstreamAt = context.now();
    return context.fetchJson(url, {
      timeoutMs: 6500,
      maxBytes: 512 * 1024,
      headers: {
        Accept: 'application/json',
        Referer: 'https://anden.app/',
        'User-Agent': 'Anden/1.0 (+https://anden.app/privacy.html)',
      },
    });
  };
  const pending = upstreamQueue.then(run, run);
  upstreamQueue = pending.catch(() => {});
  return pending;
}

function createHandler(overrides = {}) {
  const context = {
    fetchJson: overrides.fetchJson || fetchJson,
    now: overrides.now || Date.now,
    sleep: overrides.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  };
  return async (req, res) => {
    if (!allowSameOriginPost(req, res)) return;
    if (process.env.NOMINATIM_LANDMARKS_DISABLED === '1') {
      return jsonError(res, 503, 'La búsqueda de lugares está pausada');
    }
    const input = parseBody(req);
    if (!input) return jsonError(res, 400, 'búsqueda inválida');
    const bounds = input.region === '82' ? ROSARIO_BOUNDS
      : input.region === '26' ? PUERTO_MADRYN_BOUNDS : AMBA_BOUNDS;
    const key = `${input.region || 'amba'}:${normalize(input.query)}`;
    const hit = cached(key, context.now());
    if (hit) {
      try {
        const results = hit.promise ? await hit.promise : hit.results;
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.setHeader('X-Anden-Landmarks-Cache', hit.promise ? 'coalesced' : 'hit');
        return res.status(200).json({ results, provider: 'OpenStreetMap Nominatim', cached: true });
      } catch (error) {
        cache.delete(key);
        return jsonError(res, 502, 'No pudimos buscar lugares ahora');
      }
    }

    const pending = queuedFetch(searchUrl(input.query, bounds), context).then((response) => {
      if (!response.ok) throw Object.assign(new Error('Nominatim no disponible'), { upstreamStatus: response.status });
      const results = normalizeResults(response.data, bounds);
      remember(key, results, context.now());
      return results;
    });
    cache.set(key, { expires: context.now() + CACHE_TTL_MS, promise: pending });
    try {
      const results = await pending;
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-Anden-Landmarks-Cache', 'miss');
      return res.status(200).json({ results, provider: 'OpenStreetMap Nominatim', cached: false });
    } catch (error) {
      cache.delete(key);
      return jsonError(res, 502, 'No pudimos buscar lugares ahora');
    }
  };
}

module.exports = createHandler();
module.exports._test = {
  AMBA_BOUNDS,
  ROSARIO_BOUNDS,
  PUERTO_MADRYN_BOUNDS,
  cache,
  createHandler,
  normalizeResults,
  parseBody,
  searchUrl,
};
