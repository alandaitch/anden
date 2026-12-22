'use strict';

const { _test: { applyReachability } } = require('./routes');

const BASE = 'https://ws.rosario.gob.ar/ubicaciones/public';

function clean(value, max = 180) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function point(value) {
  const coordinates = value?.coordinates;
  const lng = Number(coordinates?.[0]), lat = Number(coordinates?.[1]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : {};
}

function normalizeRosarioRoute(raw, index) {
  const features = raw?.tramos?.features;
  if (!Array.isArray(features) || !features.length) return null;
  const legs = [];
  let pendingWalk = 0;
  let finalWalkMeters = 0;
  let durationSeconds = 0;
  for (const feature of features.slice(0, 80)) {
    const props = feature?.properties || {};
    const mode = clean(props.modo_descripcion, 50).toLowerCase();
    const meters = Math.max(0, Number(props.distancia) || 0);
    durationSeconds += Math.max(0, Number(props.duracion) || 0);
    if (mode.includes('camin')) { pendingWalk += meters; finalWalkMeters = pendingWalk; continue; }
    const appMode = mode.includes('colect') ? 'bondi' : mode.includes('bici') ? 'bici' : null;
    if (!appMode) continue;
    const line = clean(props.linea?.nombreCorto || props.linea?.nombre || (appMode === 'bici' ? 'Mi bici tu bici' : ''), 50);
    if (!line) continue;
    const from = props.desde || {}, to = props.hasta || {};
    const board = {
      name: clean(from.properties?.nombre, 160) || 'Parada',
      stopId: clean(from.properties?.parada, 40) || null,
      stopCode: clean(from.properties?.parada, 40) || null,
      ...point(from),
    };
    const alight = { name: clean(to.properties?.nombre, 160) || 'Parada', ...point(to) };
    legs.push({
      id: `rosario-${index}-${legs.length}`, mode: appMode, line,
      name: clean(props.linea?.nombreEmpresa, 120), board, alight,
      direction: alight.name, rideMinutes: Math.max(0, Math.ceil((Number(props.duracion) || 0) / 60)),
      accessWalkMeters: Math.round(pendingWalk), walkSource: 'rosario-network',
      arrivals: [], dataStatus: appMode === 'bondi' ? 'sin-arribos' : 'programado',
      source: { name: 'Movilidad Rosario', url: 'https://comollego.rosario.gob.ar/' },
      officialLineId: clean(props.linea?.id, 40),
    });
    pendingWalk = 0; finalWalkMeters = 0;
  }
  const walkMeters = legs.reduce((sum, leg) => sum + leg.accessWalkMeters, 0) + finalWalkMeters;
  if (!legs.length && walkMeters === 0) return null;
  return {
    id: `rosario-route-${index + 1}`, durationMinutes: Math.max(1, Math.ceil(durationSeconds / 60)),
    actionableMinutes: Math.max(1, Math.ceil(durationSeconds / 60)), departInSeconds: null,
    walkMeters: Math.round(walkMeters), finalWalkMeters: Math.round(finalWalkMeters),
    finalWalkSource: 'rosario-network', walkOnly: legs.length === 0, legs,
  };
}

async function enrichLeg(leg, fetchJson, now) {
  if (leg.mode !== 'bondi' || !leg.board.stopId) return leg;
  const url = `${BASE}/cuandollega?parada=${encodeURIComponent(leg.board.stopId)}&linea=${encodeURIComponent(leg.line)}`;
  const response = await fetchJson(url, { headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (+https://anden.app)' }, timeoutMs: 5000, maxBytes: 256 * 1024 });
  if (!response.ok || !Array.isArray(response.data)) return leg;
  const groups = response.data.filter((group) => clean(group.linea?.nombreCorto || group.linea?.nombre, 50) === leg.line);
  const arrivals = groups.flatMap((group) => Array.isArray(group.arribos) ? group.arribos : [])
    .filter((arrival) => arrival.tipo === 'Actualizado' && Number.isFinite(Number(arrival.arriboEnMinutos)))
    .map((arrival) => ({ destination: leg.direction, seconds: Math.max(0, Number(arrival.arriboEnMinutos) * 60), live: true }))
    .sort((a, b) => a.seconds - b.seconds).slice(0, 3);
  return { ...leg, arrivals, dataStatus: arrivals.length ? 'en-vivo' : 'sin-arribos' };
}

async function planRosarioRoutes(origin, destination, options = {}) {
  const fetchJson = options.fetchJson;
  const now = options.now || Date.now;
  const url = new URL(`${BASE}/geojson/comollego`);
  url.searchParams.set('xOrigen', String(origin.lng)); url.searchParams.set('yOrigen', String(origin.lat));
  url.searchParams.set('xDestino', String(destination.lng)); url.searchParams.set('yDestino', String(destination.lat));
  url.searchParams.set('cantCuadras', '8'); url.searchParams.set('incluirBicicletasRentadas', 'false');
  url.searchParams.set('usarCoordenadasWGS84', 'true');
  const response = await fetchJson(url.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (+https://anden.app)' }, timeoutMs: 25_000, maxBytes: 4 * 1024 * 1024 });
  if (!response.ok || !Array.isArray(response.data?.rutas)) throw new Error('ruteador Rosario inalcanzable');
  const normalized = response.data.rutas.slice(0, 10).map(normalizeRosarioRoute).filter(Boolean);
  const enriched = await Promise.all(normalized.map(async (route) => ({
    ...route, legs: await Promise.all(route.legs.map((leg) => enrichLeg(leg, fetchJson, now))),
  })));
  return enriched.map((route) => applyReachability(route, { originAccuracyMeters: options.originAccuracyMeters }))
    .sort((a, b) => (a.actionableMinutes || 1e9) - (b.actionableMinutes || 1e9));
}

module.exports = { BASE, normalizeRosarioRoute, planRosarioRoutes };
