'use strict';

const { createHash } = require('node:crypto');
const currentCatalog = require('../data/colectivos-current-fallback.json');
const { canonicalizeRoute } = require('../bus-route-aliases.js');

const MAX_FEED_BYTES = 8 * 1024 * 1024;
const MAX_ENTITIES = 25_000;
const MAX_ROUTE_IDS = 24;
const MAX_EXPLICIT_ROUTE_IDS = 2;
const MAX_VEHICLES = 24;
const MAX_PRIORITY_TRIP_REFS = 24;
const DEFAULT_RADIUS_M = 5_000;
const MAX_RADIUS_M = 8_000;
const MAX_EQUIVALENT_STOP_DISTANCE_M = 350;
const FRESH_VEHICLE_MS = 90_000;
// El feed oficial renueva su cabecera enseguida, pero sus GPS llegan retrasados.
// Aceptamos hasta cuatro minutos y comunicamos la edad exacta en la interfaz.
const MAX_SELECTED_VEHICLE_AGE_MS = 240_000;
const FUTURE_CLOCK_TOLERANCE_MS = 30_000;
const ROUTE_TEXT_REPAIRS = new Map([
  ['Gendarmerí a', 'Gendarmería'],
  ['Garí n', 'Garín'],
  ['Martí n', 'Martín'],
  ['Rocí o', 'Rocío'],
  ['Marí timo', 'Marítimo'],
  ['Benaví dez', 'Benavídez'],
  ['Valentí n', 'Valentín'],
  ['Dí az', 'Díaz'],
]);

function normalizeRouteText(value) {
  let result = String(value || '').trim();
  for (const [broken, repaired] of ROUTE_TEXT_REPAIRS) result = result.replaceAll(broken, repaired);
  return result;
}

function routeVariantKey(value) {
  return normalizeRouteText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toUpperCase();
}

const routeCatalog = new Map();
for (const route of currentCatalog.routes || []) {
  const currentId = String(route.id || '').replace(/^cuandosubo:/, '');
  const rawRouteId = currentId.split('_').at(-1);
  if (!currentId || !rawRouteId || routeCatalog.has(rawRouteId)) continue;
  const canonical = canonicalizeRoute({
    id: currentId,
    shortName: String(route.shortName || ''),
    description: String(route.description || ''),
  });
  const description = String(canonical.description || '').trim();
  const separator = description.lastIndexOf(':');
  routeCatalog.set(rawRouteId, {
    id: currentId,
    shortName: String(canonical.shortName || '').slice(0, 32),
    variant: routeVariantKey(separator >= 0 ? description.slice(0, separator) : description),
    direction: normalizeRouteText(separator >= 0 ? description.slice(separator + 1) : description)
      .replace(/^\s*a\s+/i, '')
      .trim()
      .slice(0, 100),
  });
}

const stopsByRouteId = new Map();
for (const stop of currentCatalog.stops || []) {
  for (const value of stop.routeIds || []) {
    const routeId = String(value || '').replace(/^cuandosubo:/, '');
    if (!routeId) continue;
    const stops = stopsByRouteId.get(routeId) || [];
    stops.push(stop);
    stopsByRouteId.set(routeId, stops);
  }
}

class ProtoCursor {
  constructor(buffer, start = 0, end = buffer.length) {
    this.buffer = buffer;
    this.position = start;
    this.end = end;
  }

  varint() {
    let value = 0;
    let multiplier = 1;
    for (let index = 0; index < 10 && this.position < this.end; index += 1) {
      const byte = this.buffer[this.position++];
      value += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) return Number.isSafeInteger(value) ? value : null;
      multiplier *= 128;
    }
    return null;
  }

  next() {
    if (this.position >= this.end) return null;
    const tag = this.varint();
    if (!tag) throw new Error('protobuf truncado');
    const number = Math.floor(tag / 8);
    const wire = tag & 7;
    const field = { number, wire, value: null, start: 0, end: 0 };
    if (wire === 0) {
      field.value = this.varint();
      if (field.value === null) throw new Error('protobuf truncado');
      return field;
    }
    if (wire === 1) {
      if (this.position + 8 > this.end) throw new Error('protobuf truncado');
      field.start = this.position;
      field.end = this.position + 8;
      this.position += 8;
      return field;
    }
    if (wire === 2) {
      const length = this.varint();
      if (length === null || length < 0 || this.position + length > this.end) throw new Error('protobuf truncado');
      field.start = this.position;
      field.end = this.position + length;
      this.position += length;
      return field;
    }
    if (wire === 5) {
      if (this.position + 4 > this.end) throw new Error('protobuf truncado');
      field.start = this.position;
      field.end = this.position + 4;
      this.position += 4;
      return field;
    }
    throw new Error('protobuf inválido');
  }
}

function fields(buffer, start, end, limit = 128) {
  const cursor = new ProtoCursor(buffer, start, end);
  const result = [];
  while (result.length < limit) {
    const field = cursor.next();
    if (!field) break;
    result.push(field);
  }
  return result;
}

function text(buffer, field) {
  if (!field || field.wire !== 2 || field.end - field.start > 160) return '';
  return buffer.toString('utf8', field.start, field.end);
}

function parseTrip(buffer, field) {
  const trip = { tripId: '', routeId: '' };
  for (const item of fields(buffer, field.start, field.end, 24)) {
    if (item.number === 1 && item.wire === 2) trip.tripId = text(buffer, item);
    if (item.number === 5 && item.wire === 2) trip.routeId = text(buffer, item);
  }
  return trip;
}

function parsePosition(buffer, field) {
  const position = { lat: null, lng: null, bearing: null };
  for (const item of fields(buffer, field.start, field.end, 16)) {
    if (item.wire !== 5) continue;
    const value = buffer.readFloatLE(item.start);
    if (item.number === 1) position.lat = value;
    if (item.number === 2) position.lng = value;
    if (item.number === 3) position.bearing = value;
  }
  return position;
}

function parseDescriptor(buffer, field) {
  let vehicleId = '';
  for (const item of fields(buffer, field.start, field.end, 16)) {
    if (item.number === 1 && item.wire === 2) vehicleId = text(buffer, item);
  }
  return vehicleId;
}

function parseVehicle(buffer, field, entityId) {
  const result = {
    entityId,
    vehicleId: '',
    tripId: '',
    routeId: '',
    lat: null,
    lng: null,
    bearing: null,
    timestamp: null,
  };
  for (const item of fields(buffer, field.start, field.end, 64)) {
    if (item.number === 1 && item.wire === 2) Object.assign(result, parseTrip(buffer, item));
    if (item.number === 2 && item.wire === 2) Object.assign(result, parsePosition(buffer, item));
    if (item.number === 5 && item.wire === 0) result.timestamp = item.value;
    if (item.number === 8 && item.wire === 2) result.vehicleId = parseDescriptor(buffer, item);
  }
  return result;
}

function parseEntity(buffer, field) {
  let entityId = '';
  let vehicleField = null;
  for (const item of fields(buffer, field.start, field.end, 32)) {
    if (item.number === 1 && item.wire === 2) entityId = text(buffer, item);
    if (item.number === 4 && item.wire === 2) vehicleField = item;
  }
  return vehicleField ? parseVehicle(buffer, vehicleField, entityId) : null;
}

function parseHeader(buffer, field) {
  const header = { version: '', timestamp: null };
  for (const item of fields(buffer, field.start, field.end, 16)) {
    if (item.number === 1 && item.wire === 2) header.version = text(buffer, item);
    if (item.number === 3 && item.wire === 0) header.timestamp = item.value;
  }
  if (!/^[12]\.\d+$/.test(header.version) || !Number.isFinite(header.timestamp) || header.timestamp <= 0) {
    throw new Error('encabezado GTFS-rt inválido');
  }
  return header;
}

function parseVehicleFeed(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_FEED_BYTES) {
    throw new Error('feed inválido');
  }
  const vehicles = [];
  const cursor = new ProtoCursor(buffer);
  let header = null;
  let entityCount = 0;
  while (cursor.position < cursor.end) {
    const field = cursor.next();
    if (field.number === 1 && field.wire === 2) {
      if (header) throw new Error('encabezado GTFS-rt duplicado');
      header = parseHeader(buffer, field);
      continue;
    }
    if (field.number !== 2 || field.wire !== 2) continue;
    entityCount += 1;
    if (entityCount > MAX_ENTITIES) throw new Error('demasiadas entidades GTFS-rt');
    const vehicle = parseEntity(buffer, field);
    if (vehicle) vehicles.push(vehicle);
  }
  if (!header) throw new Error('falta encabezado GTFS-rt');
  Object.defineProperty(vehicles, 'feedHeader', { value: header, enumerable: false });
  return vehicles;
}

function assertFreshFeed(vehicles, now = Date.now()) {
  const observedAt = Number(vehicles?.feedHeader?.timestamp) * 1000;
  if (!Number.isFinite(observedAt)
    || now - observedAt > FRESH_VEHICLE_MS
    || observedAt - now > FUTURE_CLOCK_TOLERANCE_MS) {
    throw new Error('feed GTFS-rt vencido');
  }
  return vehicles;
}

function parseRouteIds(value) {
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  return [...new Set(raw.split(',')
    .map((routeId) => routeId.trim().replace(/^cuandosubo:/, ''))
    .filter((routeId) => /^[0-9A-Za-z]+_[0-9A-Za-z.-]{1,32}$/.test(routeId)))]
    .slice(0, MAX_ROUTE_IDS);
}

function parseTripRefs(value) {
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  return [...new Set(raw.split(',')
    .map((tripRef) => tripRef.trim())
    .filter((tripRef) => /^[0-9A-Za-z_.:-]{1,100}$/.test(tripRef)))]
    .slice(0, MAX_PRIORITY_TRIP_REFS);
}

function publicTripRef(tripId, routeId) {
  const trip = String(tripId || '').trim();
  const agency = String(routeId || '').split('_')[0];
  if (!trip || !/^[0-9A-Za-z_.:-]{1,100}$/.test(trip)) return '';
  if (!/^[0-9A-Za-z]+$/.test(agency) || trip.startsWith(`${agency}_`)) return trip;
  return `${agency}_${trip}`;
}

function validateRouteSelection(stop, value) {
  const routeIds = parseRouteIds(value);
  if (!stop || !routeIds.length || routeIds.length > MAX_EXPLICIT_ROUTE_IDS) return [];
  const metadata = routeIds.map((routeId) => {
    const entry = routeCatalog.get(routeId.split('_').at(-1));
    return entry?.id === routeId ? entry : null;
  });
  if (metadata.some((entry) => !entry)) return [];
  const families = new Set(metadata.map((entry) => (
    `${entry.shortName.trim().toUpperCase()}|${entry.variant}`
  )).filter(Boolean));
  if (families.size !== 1) return [];
  const stopRouteIds = new Set((stop.routeIds || stop.routes?.map((route) => route.id) || [])
    .map((routeId) => String(routeId || '').replace(/^cuandosubo:/, '')));
  if (!routeIds.some((routeId) => stopRouteIds.has(routeId))) return [];
  const publicStop = { lat: Number(stop.lat), lng: Number(stop.lng) };
  if (!Number.isFinite(publicStop.lat) || !Number.isFinite(publicStop.lng)) return [];
  const everyRouteIsNearby = routeIds.every((routeId) => (
    (stopsByRouteId.get(routeId) || []).some((candidate) => (
      distanceMeters(publicStop, candidate) <= MAX_EQUIVALENT_STOP_DISTANCE_M
    ))
  ));
  if (!everyRouteIsNearby) return [];
  return routeIds;
}

function routeLineGroup(shortName) {
  return String(shortName || '').trim().match(/^\d{1,4}/)?.[0] || '';
}

// Compatibilidad segura para favoritos y enlaces anteriores a `routes`.
// La línea y la parada son datos públicos. Nunca mezclamos familias.
function resolveRouteSelection(stop, value, line) {
  const explicit = parseRouteIds(value);
  if (explicit.length) return validateRouteSelection(stop, explicit);
  const requestedLine = /^\d{1,4}$/.test(String(line || '')) ? String(line) : '';
  const wantedLine = requestedLine
    ? routeLineGroup(canonicalizeRoute({ shortName: requestedLine }).shortName)
    : '';
  if (!stop || !wantedLine) return [];
  return [...new Set((stop.routeIds || [])
    .map((routeId) => String(routeId || '').replace(/^cuandosubo:/, ''))
    .filter((routeId) => {
      const metadata = routeCatalog.get(routeId.split('_').at(-1));
      return metadata?.id === routeId && routeLineGroup(metadata.shortName) === wantedLine;
    }))].slice(0, MAX_ROUTE_IDS);
}

function distanceMeters(origin, vehicle) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const lat1 = radians(origin.lat);
  const lat2 = radians(vehicle.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = radians(vehicle.lng - origin.lng);
  const value = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(value)));
}

function publicIdentity(vehicle) {
  const sourceIdentity = String(vehicle.vehicleId || vehicle.entityId || vehicle.tripId || '');
  if (!sourceIdentity) return '';
  return createHash('sha256')
    .update(sourceIdentity)
    .digest('base64url')
    .slice(0, 16);
}

function selectVehicles(vehicles, options = {}) {
  const now = Number(options.now ?? Date.now());
  const lat = Number(options.lat);
  const lng = Number(options.lng);
  const radiusM = Math.min(MAX_RADIUS_M, Math.max(500, Number(options.radiusM) || DEFAULT_RADIUS_M));
  const requestedRouteIds = parseRouteIds(options.routeIds);
  const priorityTripRefs = new Set(parseTripRefs(options.priorityTripRefs));
  const requestedByRaw = new Map(requestedRouteIds.map((routeId) => [routeId.split('_').at(-1), routeId]));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !requestedByRaw.size) return [];

  const unique = new Map();
  for (const vehicle of vehicles || []) {
    const fullRouteId = requestedByRaw.get(String(vehicle.routeId || ''));
    const observedAt = Number(vehicle.timestamp) * 1000;
    if (!fullRouteId || !Number.isFinite(observedAt)) continue;
    if (now - observedAt > MAX_SELECTED_VEHICLE_AGE_MS || observedAt - now > FUTURE_CLOCK_TOLERANCE_MS) continue;
    if (!Number.isFinite(vehicle.lat) || !Number.isFinite(vehicle.lng)) continue;
    if (vehicle.lat < -35.8 || vehicle.lat > -33 || vehicle.lng < -60.8 || vehicle.lng > -56.4) continue;
    const distanceM = Math.round(distanceMeters({ lat, lng }, vehicle));
    if (distanceM > radiusM) continue;
    const metadata = routeCatalog.get(String(vehicle.routeId || ''));
    if (!metadata || metadata.id !== fullRouteId) continue;
    const identity = publicIdentity(vehicle);
    if (!identity) continue;
    const bearing = vehicle.bearing == null ? null : Number(vehicle.bearing);
    const candidate = {
      id: identity,
      lat: Number(vehicle.lat.toFixed(6)),
      lng: Number(vehicle.lng.toFixed(6)),
      bearing: Number.isFinite(bearing) && bearing >= 0 && bearing < 360 ? Math.round(bearing) : null,
      observedAt,
      distanceM,
      routeId: fullRouteId,
      shortName: metadata.shortName,
      direction: metadata.direction || null,
      tripRef: publicTripRef(vehicle.tripId, fullRouteId) || null,
    };
    const previous = unique.get(identity);
    if (!previous || previous.observedAt < candidate.observedAt) unique.set(identity, candidate);
  }
  const ordered = [...unique.values()].sort((left, right) => (
    Number(priorityTripRefs.has(right.tripRef)) - Number(priorityTripRefs.has(left.tripRef))
    || left.distanceM - right.distanceM
    || right.observedAt - left.observedAt
  ));
  const selected = [];
  const selectedIds = new Set();
  // Primero conserva todos los viajes con ETA menor a cinco minutos solicitados.
  for (const candidate of ordered) {
    if (!priorityTripRefs.has(candidate.tripRef) || selectedIds.has(candidate.id)) continue;
    selected.push(candidate);
    selectedIds.add(candidate.id);
    if (selected.length >= MAX_VEHICLES) return selected;
  }
  // Después reserva dos lugares por sentido disponible.
  for (const routeId of requestedRouteIds) {
    for (const candidate of ordered.filter((vehicle) => vehicle.routeId === routeId).slice(0, 2)) {
      if (selectedIds.has(candidate.id)) continue;
      selected.push(candidate);
      selectedIds.add(candidate.id);
      if (selected.length >= MAX_VEHICLES) return selected;
    }
  }
  return selected.sort((left, right) => left.distanceM - right.distanceM || right.observedAt - left.observedAt);
}

module.exports = {
  DEFAULT_RADIUS_M,
  assertFreshFeed,
  FRESH_VEHICLE_MS,
  MAX_FEED_BYTES,
  MAX_EXPLICIT_ROUTE_IDS,
  MAX_EQUIVALENT_STOP_DISTANCE_M,
  MAX_PRIORITY_TRIP_REFS,
  MAX_ROUTE_IDS,
  MAX_SELECTED_VEHICLE_AGE_MS,
  MAX_VEHICLES,
  parseRouteIds,
  parseTripRefs,
  parseVehicleFeed,
  selectVehicles,
  publicTripRef,
  resolveRouteSelection,
  validateRouteSelection,
  normalizeRouteText,
};
