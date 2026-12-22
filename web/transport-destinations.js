'use strict';

(function initTransportDestinations(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AndenTransportDestinations = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function transportDestinationsFactory() {
  const AMBA_BOUNDS = Object.freeze({ minLat: -35.5, maxLat: -33.7, minLng: -59.5, maxLng: -57.5 });
  const INTENT_TOKENS = new Set([
    'estacion', 'estaciones', 'ferrocarril', 'ferroviaria', 'terminal', 'tren', 'subte', 'metro',
    'rail', 'station', 'subway', 'train', 'underground',
    'estacao', 'estacoes', 'ferrovia', 'terminal', 'trem',
  ]);

  function words(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLocaleLowerCase('es-AR')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function normalize(value) {
    return words(value).join(' ');
  }

  function validPoint(value) {
    const lat = Number(value?.lat);
    const lng = Number(value?.lng);
    return Number.isFinite(lat) && Number.isFinite(lng)
      && lat >= AMBA_BOUNDS.minLat && lat <= AMBA_BOUNDS.maxLat
      && lng >= AMBA_BOUNDS.minLng && lng <= AMBA_BOUNDS.maxLng;
  }

  function hasTransportIntent(query) {
    return words(query).some((token) => INTENT_TOKENS.has(token));
  }

  function queryTokens(query) {
    return words(query).filter((token) => !INTENT_TOKENS.has(token) && !['line', 'linea', 'linha'].includes(token));
  }

  function distanceSquared(a, b) {
    if (!validPoint(a) || !validPoint(b)) return Number.POSITIVE_INFINITY;
    const latFactor = Math.cos((Number(a.lat) + Number(b.lat)) * Math.PI / 360);
    const dLat = Number(a.lat) - Number(b.lat);
    const dLng = (Number(a.lng) - Number(b.lng)) * latFactor;
    return dLat * dLat + dLng * dLng;
  }

  function searchableText(candidate) {
    return normalize([
      candidate.name,
      candidate.label,
      candidate.context,
      ...(Array.isArray(candidate.aliases) ? candidate.aliases : []),
    ].filter(Boolean).join(' '));
  }

  function stationScore(candidate, query) {
    const tokens = queryTokens(query);
    if (!tokens.length) return 0;
    const name = normalize(candidate.name);
    const aliases = (candidate.aliases || []).map(normalize);
    const text = searchableText(candidate);
    if (!tokens.every((token) => text.includes(token))) return 0;
    const cleaned = tokens.join(' ');
    let score = 200 + tokens.length * 12;
    if (name === cleaned || aliases.includes(cleaned)) score += 500;
    else if (name.startsWith(cleaned) || aliases.some((alias) => alias.startsWith(cleaned))) score += 320;
    else if (name.includes(cleaned) || aliases.some((alias) => alias.includes(cleaned))) score += 180;
    if (hasTransportIntent(query)) score += 80;
    return score;
  }

  function rank(candidates, query, location, limit = 5) {
    const seen = new Set();
    return (Array.isArray(candidates) ? candidates : [])
      .filter(validPoint)
      .map((candidate) => ({ candidate, score: stationScore(candidate, query), distance: distanceSquared(candidate, location) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.distance - b.distance || String(a.candidate.name).localeCompare(String(b.candidate.name), 'es'))
      .map((entry) => entry.candidate)
      .filter((candidate) => {
        const key = `${normalize(candidate.label)}|${Number(candidate.lat).toFixed(5)}|${Number(candidate.lng).toFixed(5)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, Math.max(1, Number(limit) || 5));
  }

  function merge(localResults, remoteResults, limit = 8) {
    const seen = new Set();
    const merged = [];
    for (const result of [...(localResults || []), ...(remoteResults || [])]) {
      if (!validPoint(result)) continue;
      const key = `${Number(result.lat).toFixed(5)}|${Number(result.lng).toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(result);
      if (merged.length >= limit) break;
    }
    return merged;
  }

  return { AMBA_BOUNDS, hasTransportIntent, merge, normalize, rank, validPoint };
});
