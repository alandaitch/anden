'use strict';

// Georef normaliza y georreferencia. Andén limpia la consulta y ordena localmente.
// El navegador usa POST para evitar escribir direcciones en URLs del cliente.
const { allowSameOriginPost, fetchJson, jsonError } = require('../lib/http');

const GEOREF_DIRECTIONS = 'https://apis.datos.gob.ar/georef/api/direcciones';
const GEOREF_STREETS = 'https://apis.datos.gob.ar/georef/api/calles';
const ARGENTINA_BOUNDS = { minLat: -55.2, maxLat: -21.7, minLng: -73.7, maxLng: -53.5 };
const MAX_BODY_BYTES = 2048;
const MAX_QUERY_CHARS = 160;
const MAX_UPSTREAM_RESULTS = 200;
const MAX_RESULTS = 24;
// Correspondencia ISO 3166-2 / Georef, verificada con /api/provincias.
const IP_PROVINCES = Object.freeze({
  C: '02', B: '06', K: '10', X: '14', W: '18', H: '22', U: '26', E: '30',
  P: '34', Y: '38', L: '42', F: '46', M: '50', N: '54', Q: '58', R: '62',
  A: '66', J: '70', D: '74', Z: '78', S: '82', G: '86', T: '90', V: '94',
});
const PROVINCE_IDS = new Set(Object.values(IP_PROVINCES));

const STREET_PREFIXES = new Set([
  'calle', 'avenida', 'av', 'avda', 'boulevard', 'blvd', 'diagonal', 'ruta',
]);
const TOKEN_ALIASES = new Map([
  ['av', 'avenida'], ['avda', 'avenida'], ['blvd', 'boulevard'],
  ['cnel', 'coronel'], ['dr', 'doctor'], ['gral', 'general'], ['grl', 'general'],
  ['ing', 'ingeniero'], ['pte', 'presidente'],
]);
const PLACE_ALIAS_SUFFIXES = [
  { words: ['ciudad', 'autonoma', 'de', 'buenos', 'aires'], context: 'Ciudad Autónoma de Buenos Aires', region: '02' },
  { words: ['capital', 'federal'], context: 'Ciudad Autónoma de Buenos Aires', region: '02' },
  { words: ['caba'], context: 'Ciudad Autónoma de Buenos Aires', region: '02' },
  { words: ['gba'], context: 'Buenos Aires', region: '06' },
];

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
  if (typeof body.query !== 'string') return null;
  const query = compact(body.query, MAX_QUERY_CHARS + 1);
  if (query.length < 3 || query.length > MAX_QUERY_CHARS) return null;
  const region = PROVINCE_IDS.has(body.region) ? body.region : null;
  const proximity = parsePoint(body.proximity);
  return { query, region, proximity };
}

function parsePoint(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const coordinate = (raw) => (typeof raw === 'number' || (typeof raw === 'string' && raw.trim()))
    ? Number(raw) : NaN;
  const lat = coordinate(value.lat), lng = coordinate(value.lng);
  return validPoint(lat, lng) ? { lat, lng } : null;
}

function requestLocation(req, body) {
  // Sólo orienta el ranking. No se devuelve, persiste ni usa como ubicación elegida.
  if (body.proximity) return { proximity: body.proximity, region: body.region };
  const headers = req.headers || {};
  if (headers['x-vercel-ip-country'] !== 'AR') return { proximity: null, region: body.region };
  const proximity = parsePoint({ lat: headers['x-vercel-ip-latitude'], lng: headers['x-vercel-ip-longitude'] });
  const code = headers['x-vercel-ip-country-region'];
  const region = typeof code === 'string' && Object.hasOwn(IP_PROVINCES, code) ? IP_PROVINCES[code] : null;
  return { proximity, region: body.region || region };
}

function compact(value, max = 120) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
}

function stripMarks(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '');
}

function rawTokens(value) {
  return stripMarks(value)
    .toLocaleLowerCase('es-AR')
    .replace(/[’'`´\-–—/\\.,;:()[\]{}]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function canonicalTokens(value) {
  return rawTokens(value).map((token) => TOKEN_ALIASES.get(token) || token);
}

function startsWithTokens(tokens, prefix) {
  return prefix.length <= tokens.length && prefix.every((word, index) => tokens[index] === word);
}

function endsWithTokens(tokens, suffix) {
  const offset = tokens.length - suffix.length;
  return offset >= 0 && suffix.every((word, index) => tokens[offset + index] === word);
}

function normalizeQuery(query, requestedRegion = null) {
  const pieces = String(query).split(',').map((piece) => compact(piece)).filter(Boolean);
  const startsWithInitialAbbreviation = /^\s*\p{L}\.\s+/u.test(pieces[0] || '');
  let addressTokens = canonicalTokens(pieces[0] || query);
  let contextTokens = canonicalTokens(pieces.slice(1).join(' '));
  let region = requestedRegion;

  if (pieces.length === 1) {
    const numberIndex = addressTokens.findIndex((token, index) => index > 0 && /^\d{1,6}$/.test(token));
    if (numberIndex >= 0) {
      contextTokens = addressTokens.slice(numberIndex + 1);
      addressTokens = addressTokens.slice(0, numberIndex + 1);
    } else {
      for (const alias of PLACE_ALIAS_SUFFIXES) {
        const normalizedAlias = alias.words.map((word) => TOKEN_ALIASES.get(word) || word);
        if (!endsWithTokens(addressTokens, normalizedAlias)) continue;
        addressTokens = addressTokens.slice(0, -normalizedAlias.length);
        contextTokens = canonicalTokens(alias.context);
        region = alias.region;
        break;
      }
    }
  } else {
    for (const alias of PLACE_ALIAS_SUFFIXES) {
      const normalizedAlias = alias.words.map((word) => TOKEN_ALIASES.get(word) || word);
      if (startsWithTokens(contextTokens, normalizedAlias) || endsWithTokens(contextTokens, normalizedAlias)) {
        region = alias.region;
        if (alias.region === '02') contextTokens = canonicalTokens(alias.context);
        break;
      }
    }
  }

  // También reconoce CABA/GBA después de una altura sin coma.
  for (const alias of PLACE_ALIAS_SUFFIXES) {
    const words = canonicalTokens(alias.words.join(' '));
    if (!startsWithTokens(contextTokens, words) && !endsWithTokens(contextTokens, words)) continue;
    region = alias.region;
    const start = startsWithTokens(contextTokens, words) ? 0 : contextTokens.length - words.length;
    contextTokens.splice(start, words.length, ...canonicalTokens(alias.context));
    break;
  }
  while (addressTokens.length > 1 && STREET_PREFIXES.has(addressTokens[0])) addressTokens.shift();
  const heightIndex = addressTokens.findIndex((token, index) => index > 0 && /^\d{1,6}$/.test(token));
  const height = heightIndex >= 0 ? Number(addressTokens[heightIndex]) : null;
  const streetTokens = heightIndex >= 0 ? addressTokens.slice(0, heightIndex) : addressTokens;
  const providerStreetTokens = streetTokens.length > 1 && startsWithInitialAbbreviation
    ? streetTokens.slice(1)
    : streetTokens;
  const providerAddressTokens = [...providerStreetTokens, ...(height == null ? [] : [String(height)])];

  return {
    query: compact(query, MAX_QUERY_CHARS),
    region: region || '02',
    initialAbbreviation: startsWithInitialAbbreviation,
    height,
    streetTokens,
    streetText: streetTokens.join(' '),
    providerStreet: providerStreetTokens.join(' '),
    providerAddress: providerAddressTokens.join(' '),
    contextTokens,
    contextText: contextTokens.join(' '),
  };
}

function georefDirectionsUrl(address, options = {}) {
  const params = new URLSearchParams({ direccion: address, max: String(options.max || MAX_UPSTREAM_RESULTS) });
  if (options.province) params.set('provincia', options.province);
  if (options.department) params.set('departamento', options.department);
  return `${GEOREF_DIRECTIONS}?${params.toString()}`;
}

function georefStreetsUrl(street) {
  return `${GEOREF_STREETS}?${new URLSearchParams({ nombre: street, max: String(MAX_UPSTREAM_RESULTS) })}`;
}

function searchUrls(info) {
  return [...new Set([
    georefDirectionsUrl(info.providerAddress, { province: info.region }),
    // La consulta nacional puede agotar su límite antes de incluir Buenos Aires.
    ...(!info.contextTokens.length && info.region === '02'
      ? [georefDirectionsUrl(info.providerAddress, { province: '06' })] : []),
    georefDirectionsUrl(info.providerAddress),
  ])];
}

function validPoint(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= ARGENTINA_BOUNDS.minLat && lat <= ARGENTINA_BOUNDS.maxLat
    && lng >= ARGENTINA_BOUNDS.minLng && lng <= ARGENTINA_BOUNDS.maxLng;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}

function meaningfulTokens(value) {
  const generic = new Set(['coronel', 'doctor', 'general', 'ingeniero', 'presidente']);
  return canonicalTokens(value).filter((token) => !STREET_PREFIXES.has(token)
    && !generic.has(token)
    && !/^\d+$/.test(token)
    && token.length > 1);
}

function tokenSimilarity(queryToken, candidateToken) {
  if (queryToken === candidateToken) return 1;
  if (queryToken.length === 1 && candidateToken.startsWith(queryToken)) return 0.95;
  const distance = levenshtein(queryToken, candidateToken);
  const longest = Math.max(queryToken.length, candidateToken.length);
  if (longest >= 5 && distance === 1) return 0.88;
  if (longest >= 7 && distance === 2) return 0.74;
  if (queryToken.length >= 4 && candidateToken.startsWith(queryToken)) return 0.72;
  return 0;
}

function coverageScore(queryTokens, candidateTokens) {
  if (!queryTokens.length) return 0;
  const scores = queryTokens.map((queryToken) => candidateTokens.reduce(
    (best, candidateToken) => Math.max(best, tokenSimilarity(queryToken, candidateToken)),
    0,
  ));
  const coverage = scores.reduce((sum, value) => sum + value, 0) / scores.length;
  const extraTokens = Math.max(0, candidateTokens.length - queryTokens.length);
  const specificity = Math.max(0.55, 1 - (extraTokens * 0.15));
  return Math.round(coverage * specificity * 100);
}

function textScore(info, street) {
  const queryTokens = info.initialAbbreviation
    ? info.streetTokens
    : info.streetTokens.filter((token) => token.length > 1 && !/^\d+$/.test(token));
  return coverageScore(queryTokens, meaningfulTokens(street));
}

function placeScore(info, result) {
  if (!info.contextTokens.length) return 0;
  const place = [result.locality, result.department, result.province].filter(Boolean).join(' ');
  return coverageScore(info.contextTokens, canonicalTokens(place));
}

function heightBounds(street) {
  const values = [
    street.altura && street.altura.inicio && street.altura.inicio.derecha,
    street.altura && street.altura.inicio && street.altura.inicio.izquierda,
    street.altura && street.altura.fin && street.altura.fin.derecha,
    street.altura && street.altura.fin && street.altura.fin.izquierda,
  ].map(Number).filter(Number.isFinite);
  if (!values.length) return null;
  return { min: Math.min(...values), max: Math.max(...values) };
}

function heightFits(height, street) {
  if (height == null) return true;
  const bounds = heightBounds(street);
  return Boolean(bounds && height >= bounds.min && height <= bounds.max);
}

function streetBase(item) {
  const category = compact(item.calle && item.calle.categoria, 16);
  const name = compact(item.calle && item.calle.nombre);
  if (!name) return '';
  return category && !name.toLocaleUpperCase('es-AR').startsWith(`${category.toLocaleUpperCase('es-AR')} `)
    ? `${category} ${name}`
    : name;
}

function aggregateDirections(items, info, options = {}) {
  const groups = new Map();
  for (const item of items || []) {
    const lat = Number(item.ubicacion && item.ubicacion.lat);
    const lng = Number(item.ubicacion && item.ubicacion.lon);
    if (!validPoint(lat, lng)) continue;
    const base = streetBase(item);
    if (!base) continue;
    const itemHeight = item.altura && item.altura.valor != null ? Number(item.altura.valor) : null;
    const locality = compact((item.localidad_censal || item.departamento || {}).nombre);
    const department = compact((item.departamento || {}).nombre);
    const province = compact((item.provincia || {}).nombre);
    const key = canonicalTokens([base, itemHeight, locality, province].filter((value) => value != null).join(' ')).join('|');
    if (!groups.has(key)) groups.set(key, { base, itemHeight, locality, department, province, provinceId: compact(item.provincia?.id, 4), points: [] });
    groups.get(key).points.push({ lat, lng });
  }

  return [...groups.values()].map((group) => {
    const lat = group.points.reduce((sum, point) => sum + point.lat, 0) / group.points.length;
    const lng = group.points.reduce((sum, point) => sum + point.lng, 0) / group.points.length;
    const approximate = Boolean(options.approximate && info.height != null);
    const shownHeight = group.itemHeight != null ? group.itemHeight : (approximate ? info.height : null);
    const street = compact([group.base, shownHeight].filter((value) => value != null).join(' '));
    const result = {
      label: compact([street, group.locality || group.department, group.province].filter(Boolean).join(', '), 220),
      street,
      locality: group.locality,
      department: group.department,
      province: group.province,
      provinceId: group.provinceId,
      lat,
      lng,
      provider: 'georef',
      approximate,
      rank: {
        text: 0,
        height: info.height == null ? 1 : ((group.itemHeight === info.height || options.heightValid) ? 2 : 0),
        place: 0,
        provider: approximate ? 2 : (options.providerQuality || 3),
      },
    };
    result.rank.text = textScore(info, group.base);
    result.rank.place = placeScore(info, result);
    return result;
  }).filter((result) => result.label);
}

function streetCandidates(items, info) {
  return (items || []).map((street) => {
    const result = {
      street: compact(street.nombre),
      locality: compact((street.localidad_censal || {}).nombre),
      department: compact((street.departamento || {}).nombre),
      departmentId: compact((street.departamento || {}).id, 12),
      province: compact((street.provincia || {}).nombre),
      provinceId: compact((street.provincia || {}).id, 4),
      raw: street,
    };
    return {
      ...result,
      text: textScore(info, result.street),
      place: placeScore(info, result),
      height: heightFits(info.height, street) ? 2 : 0,
    };
  }).filter((candidate) => candidate.street && candidate.text >= 65)
    .sort((a, b) => relevanceTier(b.text) - relevanceTier(a.text)
      || b.height - a.height || b.place - a.place
      || provincePriority(a, info.region) - provincePriority(b, info.region)
      || b.text - a.text);
}

function dedupeResults(results) {
  const selected = new Map();
  for (const result of results) {
    const key = canonicalTokens([
      result.street,
      result.locality || result.department,
      result.province,
    ].join(' ')).join('|');
    const previous = selected.get(key);
    if (!previous) {
      selected.set(key, result);
      continue;
    }
    const previousRank = previous.rank;
    const nextRank = result.rank;
    if (nextRank.text > previousRank.text
      || (nextRank.text === previousRank.text && nextRank.height > previousRank.height)
      || (nextRank.text === previousRank.text && nextRank.height === previousRank.height && nextRank.place > previousRank.place)
      || (nextRank.text === previousRank.text && nextRank.height === previousRank.height && nextRank.place === previousRank.place && nextRank.provider > previousRank.provider)) {
      selected.set(key, result);
    }
  }
  return [...selected.values()];
}

function relevanceTier(score) {
  // Bandas fijas evitan comparadores no transitivos por tolerancia entre pares.
  return Math.round((Number(score) || 0) / 5);
}

function provincePriority(result, preferredRegion = null) {
  const id = result.provinceId;
  const name = canonicalTokens(result.province).join(' ');
  if (preferredRegion && id === preferredRegion) return -1;
  if (id === '02' || name === 'ciudad autonoma de buenos aires') return 0;
  if (id === '06' || name === 'buenos aires') return 1;
  return 2;
}

function distanceKm(point, result) {
  const target = parsePoint(result);
  if (!point || !target) return Infinity;
  const rad = (degrees) => degrees * Math.PI / 180;
  const lat = rad(target.lat - point.lat), lng = rad(target.lng - point.lng);
  const a = Math.sin(lat / 2) ** 2
    + Math.cos(rad(point.lat)) * Math.cos(rad(target.lat)) * Math.sin(lng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function sortResults(results, location = {}) {
  return [...results].sort((a, b) => relevanceTier(b.rank.text) - relevanceTier(a.rank.text)
    || b.rank.height - a.rank.height
    || b.rank.place - a.rank.place
    || (location.proximity ? distanceKm(location.proximity, a) - distanceKm(location.proximity, b) : 0)
    || provincePriority(a, location.region) - provincePriority(b, location.region)
    || b.rank.text - a.rank.text
    || b.rank.provider - a.rank.provider
    || a.label.localeCompare(b.label, 'es-AR'));
}

function needsStreetFallback(info, results) {
  if (!results.length) return true;
  const bestText = Math.max(...results.map((result) => result.rank.text));
  if (bestText < 70) return true;
  if (!info.contextTokens.length) return false;
  return Math.max(...results.map((result) => result.rank.place)) < 60;
}

async function safeFetch(url) {
  try {
    return await fetchJson(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (https://anden.app)' },
      maxBytes: 512 * 1024,
      timeoutMs: 4500,
    });
  } catch (error) {
    return { ok: false, status: 0, data: null };
  }
}

async function searchStreetFallback(info, countRequest) {
  countRequest();
  const streetResponse = await safeFetch(georefStreetsUrl(info.providerStreet));
  if (!streetResponse.ok) return [];
  const candidates = streetCandidates(streetResponse.data.calles, info);
  if (!candidates.length) return [];

  const best = candidates[0];
  const chosen = [best];
  const second = candidates[1];
  if (second && best.place > 0 && second.place === best.place && second.text === best.text && second.height === best.height) {
    chosen.push(second);
  }

  const responses = await Promise.all(chosen.map(async (candidate) => {
    countRequest();
    const response = await safeFetch(georefDirectionsUrl(candidate.street, {
      province: candidate.provinceId,
      department: candidate.departmentId,
    }));
    if (!response.ok) return [];
    return aggregateDirections(response.data.direcciones, info, {
      approximate: true,
      heightValid: candidate.height === 2,
    });
  }));
  return responses.flat();
}

async function handler(req, res) {
  if (!allowSameOriginPost(req, res)) return;
  const body = parseBody(req);
  if (!body) return jsonError(res, 400, 'dirección inválida');
  const location = requestLocation(req, body);
  const info = normalizeQuery(body.query, location.region);
  if (info.providerStreet.length < 2 || info.providerAddress.length < 3) {
    return jsonError(res, 400, 'dirección inválida');
  }

  let upstreamRequests = 0;
  const countRequest = () => { upstreamRequests += 1; };
  const urls = searchUrls(info);
  const upstreams = await Promise.all(urls.map(async (url, index) => {
    countRequest();
    return { response: await safeFetch(url), providerQuality: index === 0 ? 4 : 3 };
  }));
  const available = upstreams.filter((upstream) => upstream.response.ok);
  if (!available.length) return jsonError(res, 502, 'Georef no respondió');

  let results = available.flatMap((upstream) => aggregateDirections(
    upstream.response.data.direcciones || [],
    info,
    { providerQuality: upstream.providerQuality },
  ));
  if (needsStreetFallback(info, results)) {
    results.push(...await searchStreetFallback(info, countRequest));
  }
  results = sortResults(dedupeResults(results), location).slice(0, MAX_RESULTS)
    .map((result, order) => ({ ...result, rank: { ...result.rank, order } }));

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Anden-Geocode-Upstreams', String(upstreamRequests));
  return res.status(200).json({ results });
}

module.exports = handler;
module.exports._test = {
  aggregateDirections,
  canonicalTokens,
  dedupeResults,
  heightFits,
  needsStreetFallback,
  normalizeQuery,
  parseBody,
  parsePoint,
  placeScore,
  requestLocation,
  searchUrls,
  sortResults,
  streetCandidates,
  textScore,
};
