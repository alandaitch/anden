'use strict';

const MAX_LINES = 40;
const MAX_LINE_LENGTH = 80;

function lineKey(value) {
  const normalized = String(value || '').trim().toUpperCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  return normalized.match(/^(\d+)/)?.[1] || normalized;
}

function arrivalsDemand(input = {}) {
  const invalid = () => {
    const error = new Error('parámetros inválidos');
    error.statusCode = 400;
    throw error;
  };
  if (input.catalogOnly !== undefined && typeof input.catalogOnly !== 'boolean') invalid();
  const provided = Object.hasOwn(input, 'arrivalsLines');
  if (provided && (!Array.isArray(input.arrivalsLines) || input.arrivalsLines.length > MAX_LINES)) invalid();
  if (provided && input.arrivalsLines.some((line) => typeof line !== 'string'
    || !line.trim() || line.length > MAX_LINE_LENGTH || /[\u0000-\u001f\u007f]/.test(line))) invalid();
  const lines = provided ? [...new Set(input.arrivalsLines.map(lineKey))].sort() : [];
  const mode = input.catalogOnly === true || (provided && !lines.length)
    ? 'catalog' : provided ? 'selected' : 'all';
  return { mode, lines, key: `${mode}:${JSON.stringify(lines)}` };
}

function demandMetadata(demand) {
  return { arrivalsMode: demand.mode, queriedLines: demand.mode === 'selected' ? demand.lines : [] };
}

function catalogPayload(base, demand) {
  return {
    ...base, ...demandMetadata(demand),
    partial: false, degraded: false, degradedReason: null,
    failureCount: 0, selectedStopCount: 0, liveStopCount: 0, results: [],
    realtime: { available: null, provider: null, requested: false, incident: null },
    queryStatus: {
      state: demand.mode === 'selected' ? 'no-coverage' : 'not-queried', provider: null,
      reason: demand.mode === 'selected' ? 'no-matching-stops' : 'not-requested',
      queriedStopCount: 0, succeededStopCount: 0, failedStopCount: 0,
    },
    stopStatuses: [],
  };
}

// Cada variante conserva su parada más próxima, incluyendo sentidos distintos.
// Una misma parada/código se consulta una sola vez aunque comparta líneas.
function selectedDemandStops(base, demand, limit = 32) {
  if (demand.mode !== 'selected') return [];
  const wanted = new Set(demand.lines);
  const routeIds = new Set((base.routes || [])
    .filter((route) => wanted.has(lineKey(route.shortName))).map((route) => String(route.id)));
  const nearestByRoute = new Map();
  const sorted = [...(base.stops || [])].sort((a, b) => Number(a.distanceMeters) - Number(b.distanceMeters)
    || String(a.id).localeCompare(String(b.id)));
  for (const stop of sorted) for (const id of stop.routeIds || []) {
    if (routeIds.has(String(id)) && !nearestByRoute.has(String(id))) nearestByRoute.set(String(id), stop);
  }
  const byCode = new Map();
  for (const stop of nearestByRoute.values()) {
    const code = String(stop.stopCode || stop.id);
    const existing = byCode.get(code);
    if (existing) existing.routeIds = [...new Set([...existing.routeIds, ...(stop.routeIds || [])])];
    else byCode.set(code, { ...stop, routeIds: [...(stop.routeIds || [])] });
  }
  return [...byCode.values()].sort((a, b) => Number(a.distanceMeters) - Number(b.distanceMeters)
    || String(a.id).localeCompare(String(b.id))).slice(0, limit);
}

module.exports = { MAX_LINES, arrivalsDemand, catalogPayload, demandMetadata, lineKey, selectedDemandStops };
