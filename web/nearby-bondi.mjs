// Mantiene acotados los pedidos por pantalla.
// Una parada puede cubrir muchas líneas y ramales simultáneamente.
export const MAX_NEARBY_BONDI_STOPS = 32;
export const MAX_NEARBY_BONDI_REQUESTS = 6;
// Dos recorridos por ramal cubren ambos sentidos de hasta 32 ramales visibles.
export const MAX_NEARBY_BONDI_TOPOLOGIES = 64;
export const MAX_EQUIVALENT_STOP_DISTANCE_M = 350;

const clean = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-zA-Z0-9]+/g, ' ')
  .trim()
  .toLowerCase();

export function routeDescriptionParts(description) {
  const text = String(description || '').trim();
  const separator = text.lastIndexOf(':');
  if (separator < 0) return { variant: text, destination: '' };
  return {
    variant: text.slice(0, separator).trim(),
    destination: text.slice(separator + 1).replace(/^\s*a\s+/i, '').trim(),
  };
}

export function routeBranchKey(route) {
  const parts = routeDescriptionParts(route && route.description);
  return `${clean(route && route.shortName)}|${clean(parts.variant)}`;
}

// Cuándo SUBO lista las rutas operativas, incluso cuando responde "sin información".
// Conservamos también el sentido opuesto del mismo ramal desde el catálogo.
export function officialNearbyRouteIds(routes, routeStatuses) {
  const routeById = new Map((routes || [])
    .filter((route) => route?.id)
    .map((route) => [String(route.id), route]));
  const seenIds = new Set((routeStatuses || [])
    .map((status) => String(status?.routeId || ''))
    .filter(Boolean));
  const seenBranches = new Set([...seenIds]
    .map((routeId) => routeById.get(routeId))
    .filter(Boolean)
    .map(routeBranchKey));
  const visible = new Set(seenIds);
  for (const route of routeById.values()) {
    if (seenBranches.has(routeBranchKey(route))) visible.add(String(route.id));
  }
  return visible;
}

export function routeVariantLabel(route) {
  return routeDescriptionParts(route && route.description).variant;
}

const DESTINATION_TEXT_REPAIRS = new Map([
  ['Gendarmerí a', 'Gendarmería'], ['Garí n', 'Garín'], ['Martí n', 'Martín'],
  ['Rocí o', 'Rocío'], ['Marí timo', 'Marítimo'], ['Benaví dez', 'Benavídez'],
  ['Valentí n', 'Valentín'], ['Dí az', 'Díaz'],
]);

export function destinationLabel(value) {
  let result = String(value || '').replace(/^\s*a\s+/i, '').trim();
  for (const [broken, repaired] of DESTINATION_TEXT_REPAIRS) result = result.replaceAll(broken, repaired);
  return result;
}

export function routeDestinationLabel(route) {
  return destinationLabel(routeDescriptionParts(route && route.description).destination);
}

function finiteSeconds(value) {
  if (value == null || value === '') return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function preferredDirection(previous, candidate) {
  if (!previous) return candidate;
  const previousSeconds = finiteSeconds(previous.secs);
  const candidateSeconds = finiteSeconds(candidate.secs);
  if (previousSeconds === null && candidateSeconds !== null) return candidate;
  if (previousSeconds !== null && candidateSeconds !== null && candidateSeconds < previousSeconds) return candidate;
  return previous;
}

// El catálogo de paradas existe aunque OneBusAway no tenga arribos actuales.
// Los tiempos se agregan después y nunca se inventan desde la topología.
export function buildNearbyBusStopOptions({
  routes,
  stops,
  arrivals,
  lineNumber,
  lineGroup,
}) {
  const routeById = new Map((routes || []).filter((route) => route && route.id).map((route) => [route.id, route]));
  const entries = new Map();

  const entryFor = (route, stop) => {
    if (!route || !stop || !stop.id) return null;
    const short = route.shortName || '';
    const line = lineGroup(short);
    if (!line) return null;
    const branch = routeBranchKey(route);
    const key = `${line}|${branch}|${stop.id}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        line,
        branch,
        short,
        variant: routeVariantLabel(route),
        stop,
        d: stop.d,
        directionsByKey: new Map(),
      };
      entries.set(key, entry);
    }
    return entry;
  };

  const addDirection = (entry, direction) => {
    const destination = destinationLabel(direction.dest);
    if (!entry || !destination) return;
    const candidate = { ...direction, dest: destination };
    const key = direction.routeId || clean(destination);
    entry.directionsByKey.set(key, preferredDirection(entry.directionsByKey.get(key), candidate));
  };

  for (const stop of stops || []) {
    for (const routeId of stop.routeIds || []) {
      const route = routeById.get(routeId);
      const entry = entryFor(route, stop);
      addDirection(entry, {
        routeId,
        dest: routeDestinationLabel(route),
        secs: null,
        live: null,
        stop,
      });
    }
  }

  for (const arrival of arrivals || []) {
    const route = routeById.get(arrival.routeId) || {
      id: arrival.routeId,
      shortName: arrival.short,
      description: '',
    };
    const entry = entryFor(route, arrival.stop);
    addDirection(entry, arrival);
  }

  const options = [...entries.values()].map((entry) => ({
    line: entry.line,
    branch: entry.branch,
    short: entry.short,
    variant: entry.variant,
    stop: entry.stop,
    d: entry.d,
    arrivals: [...entry.directionsByKey.values()].sort((a, b) => (
      Number(finiteSeconds(a.secs) === null) - Number(finiteSeconds(b.secs) === null)
      || (finiteSeconds(a.secs) ?? Infinity) - (finiteSeconds(b.secs) ?? Infinity)
      || a.dest.localeCompare(b.dest)
    )),
  }));

  const badgeCounts = new Map();
  for (const option of options) {
    const badge = lineNumber(option.short);
    badgeCounts.set(badge, (badgeCounts.get(badge) || 0) + 1);
  }
  for (const option of options) {
    option.showVariant = (badgeCounts.get(lineNumber(option.short)) || 0) > 1;
  }
  return options.sort((a, b) => a.d - b.d || a.line.localeCompare(b.line) || a.branch.localeCompare(b.branch));
}

export function missingRouteFallbacks(stops, routeGroups, routeIdByGroup) {
  const represented = new Set();
  for (const stop of stops) {
    for (const routeId of stop.routeIds || []) {
      const group = routeGroups.get(routeId);
      if (group) represented.add(group);
    }
  }
  return [...routeIdByGroup.entries()]
    .filter(([group]) => !represented.has(group))
    .slice(0, MAX_NEARBY_BONDI_TOPOLOGIES)
    .map(([group, routeId]) => ({ group, routeId }));
}

export function selectNearbyBondiStops(stops, routeGroups = new Map(), alternativesPerLine = 1) {
  if (!routeGroups.size) return stops.slice(0, MAX_NEARBY_BONDI_STOPS);

  const perLine = new Map();
  for (const stop of stops) {
    const groups = new Set((stop.routeIds || []).map((routeId) => routeGroups.get(routeId)).filter(Boolean));
    for (const group of groups) {
      const selected = perLine.get(group) || [];
      if (selected.length < alternativesPerLine) selected.push(stop);
      perLine.set(group, selected);
    }
  }
  const uniqueStops = new Map();
  for (const selected of perLine.values()) {
    for (const stop of selected) uniqueStops.set(stop.id, stop);
  }
  return [...uniqueStops.values()]
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_NEARBY_BONDI_STOPS);
}

export function nearestTopologyStop(topology, distanceFromOrigin) {
  const ranked = ((topology && topology.stops) || [])
    .map((stop) => ({ ...stop, d: distanceFromOrigin(stop) }))
    .filter((stop) => Number.isFinite(stop.d))
    .sort((a, b) => a.d - b.d);
  const nearest = ranked[0] || null;
  if (!nearest) return null;
  return { ...nearest, terminal: nearest.position === nearest.lastPosition };
}

function closestArrival(arrivals, routeId) {
  return (arrivals || [])
    .filter((arrival) => arrival.routeId === routeId && arrival.secs != null)
    .sort((a, b) => a.secs - b.secs)[0] || null;
}

function stopDistance(a, b, distanceBetweenStops) {
  if (!a || !b) return Infinity;
  if (a.id === b.id) return 0;
  return distanceBetweenStops(a, b);
}

export function buildNearbyBusOptions({
  routes,
  topologies,
  arrivals,
  distanceFromOrigin,
  distanceBetweenStops,
  lineNumber,
  lineGroup,
}) {
  const routeById = new Map((routes || []).filter((route) => route && route.id).map((route) => [route.id, route]));
  const topologyById = new Map((topologies || []).filter((item) => item && item.routeId).map((item) => [item.routeId, item]));
  const visibleBranches = new Set();
  for (const arrival of arrivals || []) {
    const route = routeById.get(arrival.routeId);
    if (route) visibleBranches.add(routeBranchKey(route));
  }

  const routesByBranch = new Map();
  for (const route of routeById.values()) {
    const key = routeBranchKey(route);
    if (!visibleBranches.has(key)) continue;
    const list = routesByBranch.get(key) || [];
    list.push(route);
    routesByBranch.set(key, list);
  }

  const options = [];
  for (const [branch, branchRoutes] of routesByBranch) {
    const directions = [];
    for (const route of branchRoutes) {
      const topology = topologyById.get(route.id);
      const stop = nearestTopologyStop(topology, distanceFromOrigin);
      if (!stop || stop.terminal) continue;
      const arrival = closestArrival(arrivals, route.id);
      directions.push({
        routeId: route.id,
        dest: destinationLabel((arrival && arrival.dest) || routeDestinationLabel(route) || topology.direction),
        secs: arrival ? arrival.secs : null,
        live: arrival ? arrival.live : null,
        stop,
      });
    }
    if (!directions.length) continue;
    directions.sort((a, b) => a.stop.d - b.stop.d || (a.secs ?? Infinity) - (b.secs ?? Infinity));
    const anchor = directions[0].stop;
    const equivalent = directions.filter((direction) => (
      stopDistance(anchor, direction.stop, distanceBetweenStops) <= MAX_EQUIVALENT_STOP_DISTANCE_M
    ));
    if (!equivalent.length) continue;
    equivalent.sort((a, b) => (a.secs == null) - (b.secs == null)
      || (a.secs ?? Infinity) - (b.secs ?? Infinity)
      || a.dest.localeCompare(b.dest));
    const route = branchRoutes[0];
    options.push({
      line: lineGroup(route.shortName),
      branch,
      short: route.shortName,
      variant: routeVariantLabel(route),
      stop: anchor,
      d: anchor.d,
      directions: equivalent,
    });
  }

  const badgeCounts = new Map();
  for (const option of options) {
    const badge = lineNumber(option.short);
    badgeCounts.set(badge, (badgeCounts.get(badge) || 0) + 1);
  }
  for (const option of options) {
    option.showVariant = (badgeCounts.get(lineNumber(option.short)) || 0) > 1;
  }
  return options.sort((a, b) => a.d - b.d || a.line.localeCompare(b.line) || a.branch.localeCompare(b.branch));
}

export async function mapWithConcurrency(items, mapper, limit = MAX_NEARBY_BONDI_REQUESTS) {
  const output = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      output[index] = await mapper(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return output;
}
