'use strict';

const { arrivalsDemand, catalogPayload, demandMetadata, selectedDemandStops } = require('./bus-arrivals-demand');
const { createHash } = require('node:crypto');
const { runLimited, validateSearch } = require('./nearby-bondi');

const BASE = 'https://ws.rosario.gob.ar/ubicaciones/public';
const STATIC_STOPS = require('../data/rosario.stops.json').stops;
const FRESH_MS = 30_000;
const MAX_STOPS = 16;
const CONCURRENCY = 5;
const MAX_MEMORY = 128;

function distanceMeters(a, b) {
  const earth = 6_371_000;
  const toRad = (degrees) => degrees * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(value));
}

function clean(value, max = 180) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function parseLines(value) {
  return [...String(value || '').matchAll(/<b>([^<]+)<\/b>\s*(?:\(([^)]*)\))?/gi)]
    .map((match) => ({ shortName: clean(match[1], 40), destination: clean(match[2], 120) }))
    .filter((line) => line.shortName);
}

function compactSearch(payload, search) {
  if (!payload || payload.error === true || !Array.isArray(payload.paradas)) return [];
  return payload.paradas.slice(0, MAX_STOPS).map((stop) => ({
    id: String(stop.cod_sms || '').slice(0, 40),
    stopCode: String(stop.cod_sms || '').slice(0, 40),
    name: clean(stop.nombre, 180) || 'Parada',
    distanceMeters: Math.max(0, Math.round(Number(stop.distancia) || 0)),
    lines: parseLines(stop.lineasTXT),
  })).filter((stop) => stop.id && stop.distanceMeters <= search.radius + 150);
}

function compactBoard(payload, expectedStopId, now = Date.now()) {
  if (!payload || payload.error === true || !Array.isArray(payload.parada)) return null;
  const rawStop = payload.parada[0];
  const lat = Number(rawStop?.punto_x);
  const lng = Number(rawStop?.punto_y);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const stopId = String(rawStop.cod_sms || expectedStopId || '').slice(0, 40);
  if (stopId !== String(expectedStopId)) return null;
  const statuses = new Map();
  const arrivals = [];
  for (const item of Array.isArray(payload.arribos) ? payload.arribos.slice(0, 80) : []) {
    const shortName = clean(item.descripcionCartelBandera || item.descripcionLinea, 40);
    const destination = clean(item.descripcionBandera, 140);
    const branch = clean(item.descripcionCortaBandera, 80);
    const minutes = Number(item.tiempoArriboMinutos);
    const gpsAge = Number(item.minutosDesdeUltimaGPS);
    if (!shortName || !destination || !Number.isFinite(minutes) || minutes < 0 || minutes > 180) continue;
    if (!Number.isFinite(gpsAge) || gpsAge < 0 || gpsAge > 5) continue;
    const routeId = `rosario:${clean(item.codigoLinea, 40) || shortName}:${branch || destination}`;
    statuses.set(routeId, { routeId, routeShortName: shortName, tripHeadsign: destination, predictionAvailable: true });
    arrivals.push({
      routeId, routeShortName: shortName, tripHeadsign: destination,
      predicted: true, predictedArrivalTime: now + minutes * 60_000,
      tripId: `rosario:${stopId}:${clean(item.identificadorCoche, 40)}:${minutes}`,
      predictionMethod: 'rosario-official', accessible: item.esAdaptado === true,
      vehicle: Number.isFinite(Number(item.latitud)) && Number.isFinite(Number(item.longitud))
        ? { lat: Number(item.latitud), lng: Number(item.longitud), gpsAgeMinutes: gpsAge } : null,
    });
  }
  return {
    stop: {
      id: stopId, stopCode: stopId,
      name: [clean(rawStop.calle1Nombre), clean(rawStop.calle2Nombre)].filter(Boolean).join(' y ') || 'Parada',
      lat, lng,
    },
    arrivals,
    routeStatuses: [...statuses.values()],
  };
}

function compactMunicipalBoard(payload, candidate, now = Date.now()) {
  const arrivals = [];
  const statuses = [];
  for (const group of Array.isArray(payload) ? payload : []) {
    const line = group?.linea || {};
    const shortName = clean(line.nombreCorto || line.nombre, 40);
    if (!shortName) continue;
    const routeId = `rosario:${clean(line.idEmpresa, 20)}:${clean(line.id, 20)}`;
    const live = (Array.isArray(group.arribos) ? group.arribos : []).filter((item) => item.tipo === 'Actualizado' && Number.isFinite(Number(item.arriboEnMinutos)));
    statuses.push({ routeId, routeShortName: shortName, tripHeadsign: clean(line.nombre, 120), predictionAvailable: live.length > 0 });
    for (const item of live.slice(0, 4)) arrivals.push({
      routeId, routeShortName: shortName, tripHeadsign: clean(line.nombre, 120), predicted: true,
      predictedArrivalTime: now + Math.max(0, Number(item.arriboEnMinutos)) * 60_000,
      tripId: `rosario:${candidate.id}:${clean(item.vehiculo, 40)}:${item.arriboEnMinutos}`,
      predictionMethod: 'rosario-official', accessible: false,
      vehicle: Number.isFinite(Number(item.latitud)) && Number.isFinite(Number(item.longitud))
        ? { lat: Number(item.latitud), lng: Number(item.longitud) } : null,
    });
  }
  return { stop: { id: candidate.id, stopCode: candidate.id, name: candidate.name, lat: candidate.lat, lng: candidate.lng }, arrivals, routeStatuses: statuses };
}

function createRosarioNearbyService(options) {
  const fetchJson = options.fetchJson;
  const cache = options.cache;
  const now = options.now || Date.now;
  const memory = new Map();
  const inFlight = new Map();

  function remember(key, value) {
    if (!memory.has(key) && memory.size >= MAX_MEMORY) memory.delete(memory.keys().next().value);
    memory.set(key, value);
  }

  async function nearby(input) {
    const search = validateSearch(input);
    if (!search || search.region.id !== 'rosario') {
      const error = new Error('parámetros inválidos'); error.statusCode = 400; throw error;
    }
    const demand = arrivalsDemand(input);
    const key = createHash('sha256').update(`${search.lat.toFixed(3)}:${search.lon.toFixed(3)}:${search.radius}:${demand.key}`).digest('base64url');
    let cached = memory.get(key);
    if (!cached) { try { cached = await cache.get(key); } catch {} }
    if (cached && now() - cached.fetchedAt <= FRESH_MS) return cached.data;
    const catalogStops = STATIC_STOPS.map((stop) => ({ ...stop, distanceMeters: Math.round(distanceMeters(search, { lat: stop.lat, lon: stop.lng })) }))
      .filter((stop) => stop.distanceMeters <= search.radius + 150).sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, MAX_STOPS);
    const routes = new Map();
    for (const candidate of catalogStops) {
      candidate.routeIds = [];
      for (const line of candidate.lines) {
        const routeId = demand.mode === 'all' ? `rosario:catalog:${line.shortName}:${line.destination}` : `rosario:${line.companyId}:${line.id}`;
        routes.set(routeId, { id: routeId, shortName: line.shortName, description: line.destination });
        candidate.routeIds.push(routeId);
      }
    }
    const base = { generatedAt: now(), oldestFetchedAt: now(), coverageLimited: false,
      stops: catalogStops, routes: [...routes.values()], topologies: [],
      region: { id: 'rosario', name: 'Rosario', pilot: false },
      source: { kind: 'rosario-catalog', name: 'Movilidad Rosario', url: 'https://comollego.rosario.gob.ar/', predictive: false },
    };
    if (demand.mode === 'catalog') return catalogPayload(base, demand);
    const candidates = demand.mode === 'selected' ? selectedDemandStops(base, demand, MAX_STOPS) : catalogStops;
    if (demand.mode === 'selected' && !candidates.length) return catalogPayload(base, demand);
    const settled = await runLimited(candidates, CONCURRENCY, async (candidate) => {
      const boardUrl = `${BASE}/cuandollega?parada=${encodeURIComponent(candidate.id)}`;
      const stopKey = `stop:${candidate.id}`;
      let cached = memory.get(stopKey);
      if (!cached) { try { cached = await cache.get(stopKey); } catch {} }
      let board;
      if (cached && now() - cached.fetchedAt <= FRESH_MS) board = cached.board;
      else {
        if (!inFlight.has(stopKey)) {
          const pending = fetchJson(boardUrl, { headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (+https://anden.app)' }, timeoutMs: 6000, maxBytes: 512 * 1024 })
            .then(async (value) => {
              if (!value.ok) throw new Error('Parada inalcanzable');
              const board = compactMunicipalBoard(value.data, candidate, now());
              {
                const snapshot = { fetchedAt: now(), board };
                remember(stopKey, snapshot);
                try { await cache.set(stopKey, snapshot, { ttl: 30, tags: ['rosario-nearby'], name: 'rosario-nearby-stop' }); } catch {}
              }
              return board;
            }).finally(() => inFlight.delete(stopKey));
          inFlight.set(stopKey, pending);
        }
        board = await inFlight.get(stopKey);
      }
      return { ...board, stop: { ...board.stop, distanceMeters: candidate.distanceMeters } };
    });
    const boards = settled.filter((item) => item.status === 'fulfilled').map((item) => item.value);
    for (const board of boards) for (const status of board.routeStatuses) {
      routes.set(status.routeId, { id: status.routeId, shortName: status.routeShortName, description: status.tripHeadsign });
      board.stop.routeIds ||= [];
      board.stop.routeIds.push(status.routeId);
    }
    const results = boards.map((board) => ({ ...board, fetchedAt: now(), stale: false }));
    const data = {
      ...demandMetadata(demand),
      generatedAt: now(), oldestFetchedAt: now(), coverageLimited: false,
      partial: settled.some((item) => item.status === 'rejected'), degraded: false,
      failureCount: settled.filter((item) => item.status === 'rejected').length,
      selectedStopCount: candidates.length, liveStopCount: results.filter((item) => item.arrivals.length).length,
      stops: demand.mode === 'selected' ? catalogStops : boards.map((board) => board.stop), routes: [...routes.values()], results, topologies: [],
      region: { id: 'rosario', name: 'Rosario', pilot: false },
      source: { kind: 'rosario-live', name: 'Movilidad Rosario', url: 'https://comollego.rosario.gob.ar/', predictive: true },
      realtime: { available: true, provider: 'rosario', checkedAt: new Date(now()).toISOString(), incident: null },
    };
    const snapshot = { fetchedAt: now(), data };
    remember(key, snapshot);
    try { await cache.set(key, snapshot, { ttl: 30, tags: ['rosario-nearby'], name: 'rosario-nearby' }); } catch {}
    return data;
  }
  return { nearby };
}

module.exports = { BASE, compactBoard, compactMunicipalBoard, compactSearch, createRosarioNearbyService, parseLines };
