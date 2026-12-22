const emptyDetails = (state, extra = {}) => ({ state, rows: [], ...extra });

function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function pointOf(item) {
  const lat = finiteNumber(item?.lat);
  const lng = finiteNumber(item?.lng ?? item?.lon);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function distanceMeters(origin, point) {
  const radians = Math.PI / 180;
  const arc = Math.sin((point.lat - origin.lat) * radians / 2) ** 2
    + Math.cos(origin.lat * radians) * Math.cos(point.lat * radians)
    * Math.sin((point.lng - origin.lng) * radians / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, arc)));
}

function uniqueLines(lines) {
  return [...new Set(lines.map((line) => String(line ?? '').trim()).filter(Boolean))];
}

export function nearbyCameraPlaces({
  location, trains = [], subway = [], busLines, bikes = [], radius = 500, limit = 60,
} = {}) {
  const origin = pointOf(location);
  if (!origin) return [];

  const places = new Map();
  const add = (item, mode, board, lines = [], extra = {}) => {
    const point = pointOf(item);
    const boardId = String(board.id ?? '').trim();
    if (!point || !boardId || !board.name) return;
    const distance = distanceMeters(origin, point);
    if (distance > radius) return;
    const id = `${mode}:${boardId}`;
    const existing = places.get(id);
    if (existing) {
      existing.lines = uniqueLines([...existing.lines, ...lines]);
      return;
    }
    places.set(id, {
      id, mode, name: board.name, ...point, distance, lines: uniqueLines(lines),
      board: { mode, ...board, id: boardId, ...point },
      ...extra,
    });
  };

  const routeById = new Map((busLines?.routes || []).map((route) => [String(route.id), route.shortName]));
  for (const stop of busLines?.stops || []) {
    const lines = (stop.routeIds || []).map((id) => routeById.get(String(id)));
    add(stop, 'bondi', { id: stop.id, name: stop.name || 'Parada', stopCode: stop.stopCode }, lines,
      { region: busLines.region?.id });
  }
  for (const station of trains) {
    add(station, 'tren', { id: station.id, name: station.nombre, line: station.gerenciaId },
      station.lineasAdicionales || [], { scheduledOnly: station.scheduledOnly === true });
  }
  for (const station of subway) {
    if (!station.name || !station.line) continue;
    const mode = station.line === 'Premetro' ? 'premetro' : 'subte';
    const line = mode === 'premetro' ? 'P' : station.line.replace(/^Linea/i, '');
    add(station, mode, {
      mode: 'subte', id: `${station.line}-${station.name}`, name: station.name, line: station.line,
    }, [line]);
  }
  for (const station of bikes) {
    const availability = {
      bikes: finiteNumber(station.bikes), docks: finiteNumber(station.docks), inService: station.inService,
    };
    const verified = !station.availabilityUnknown && availability.bikes !== null && availability.bikes >= 0
      && availability.docks !== null && availability.docks >= 0;
    add(station, 'bici', { id: station.id, name: station.name }, [], { availability: verified ? availability : null });
  }

  return [...places.values()].sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)).slice(0, limit);
}

export async function cameraPlaceDetails(place, clients, { signal } = {}) {
  const abortIfNeeded = () => {
    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
  };
  abortIfNeeded();

  if (place.mode === 'bici') {
    if (!place.availability) return emptyDetails('unavailable');
    const state = place.availability.inService === false ? 'closed' : 'available';
    return emptyDetails(state, { availability: place.availability });
  }
  if (place.mode === 'bondi' && place.region === 'puerto-madryn') return emptyDetails('catalog');

  const isSubway = place.mode === 'subte' || place.mode === 'premetro';
  const stationStatus = isSubway ? clients.subwayStatus?.(place) : null;
  const extra = stationStatus ? { stationStatus } : {};
  if (stationStatus?.status === 'closed') return emptyDetails('closed', extra);
  if (stationStatus?.usable === false) return emptyDetails('unavailable', extra);

  const load = isSubway ? clients.subwayArrivals
    : place.mode === 'tren' ? clients.trainArrivals : clients.busArrivals;
  let result;
  try {
    result = await load(place, { signal });
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return emptyDetails('unavailable', extra);
  }
  abortIfNeeded();

  const arrivals = Array.isArray(result) ? result : result?.arrivals;
  if (!Array.isArray(arrivals) || result?.dataUnavailable || arrivals.dataUnavailable) {
    return emptyDetails('unavailable', extra);
  }
  const rows = [];
  for (const arrival of arrivals) {
    const seconds = finiteNumber(arrival.secs ?? arrival.seconds);
    const scheduled = place.mode === 'tren'
      && (place.scheduledOnly || result.fallback || arrival.scheduled || arrival.live === false);
    if (seconds === null || seconds < 0 || (arrival.live !== true && !scheduled)) continue;
    const line = typeof arrival.line === 'string' ? arrival.line : arrival.line?.name || arrival.line?.letra;
    rows.push({
      line: String(arrival.short || line || place.lines[0] || ''),
      destination: String(arrival.dest || arrival.destination || ''),
      seconds,
      kind: scheduled ? 'scheduled' : 'live',
    });
  }
  rows.sort((a, b) => a.seconds - b.seconds);
  return { state: rows.length ? 'available' : 'empty', rows, ...extra };
}
