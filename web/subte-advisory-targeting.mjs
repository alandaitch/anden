const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const DEFAULT_RADIUS_METERS = 900;

function text(value) {
  return String(value == null ? '' : value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function normalizeSubteLine(value) {
  const token = text(value).replace(/^linea\s*/, '').replace(/\s+/g, '');
  return token === 'premetro' || token === 'p' ? 'Premetro'
    : /^[a-h]$/.test(token) ? `Linea${token.toUpperCase()}` : '';
}

function dateInBuenosAires(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

function dayDifference(from, to) {
  const left = Date.parse(`${from}T00:00:00.000Z`);
  const right = Date.parse(`${to}T00:00:00.000Z`);
  return Number.isFinite(left) && Number.isFinite(right) ? Math.round((right - left) / 86_400_000) : NaN;
}

function distanceMeters(left, right) {
  const lat1 = Number(left?.lat) * Math.PI / 180;
  const lat2 = Number(right?.lat) * Math.PI / 180;
  const lng1 = Number(left?.lng) * Math.PI / 180;
  const lng2 = Number(right?.lng) * Math.PI / 180;
  if (![lat1, lat2, lng1, lng2].every(Number.isFinite)) return Infinity;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function eventStations(event) {
  return new Set([event?.station, ...(event?.affectedStations || [])].map(text).filter(Boolean));
}

function subteLegs(routes) {
  return (routes || []).flatMap((route) => route?.legs || []).filter((leg) => leg?.mode === 'subte');
}

function stationMatches(event, value) {
  return eventStations(event).has(text(value));
}

function lineMatches(event, value) {
  return normalizeSubteLine(event?.line) === normalizeSubteLine(value);
}

function matchEvent(event, context, radiusMeters) {
  const current = context?.current;
  if (current?.mode === 'subte' && lineMatches(event, current.line)) {
    return { score: stationMatches(event, current.station) ? 120 : 110, reason: 'consulta' };
  }
  const focus = context?.focus;
  if (focus?.mode === 'subte' && lineMatches(event, focus.lineId || focus.line)) {
    return { score: 100, reason: 'línea consultada' };
  }
  for (const leg of subteLegs(context?.routes)) {
    if (!lineMatches(event, leg.line)) continue;
    if (stationMatches(event, leg.board?.name) || stationMatches(event, leg.alight?.name)) {
      return { score: 95, reason: 'ruta' };
    }
    return { score: 90, reason: 'ruta' };
  }
  for (const favorite of context?.favorites || []) {
    if (favorite?.mode !== 'subte' || !lineMatches(event, favorite.line)) continue;
    return { score: stationMatches(event, favorite.name) ? 85 : 80, reason: 'favorito' };
  }
  if (context?.location) {
    const affected = eventStations(event);
    const nearby = (context.catalog || []).some((station) => (
      lineMatches(event, station.line) && affected.has(text(station.name))
      && distanceMeters(context.location, station) <= radiusMeters
    ));
    if (nearby) return { score: 70, reason: 'cercanía' };
  }
  return null;
}

export function selectRelevantSubteAdvisories(events, context = {}, options = {}) {
  const today = options.today || dateInBuenosAires(options.now || new Date());
  const visibleDays = Number.isInteger(options.visibleDays) ? options.visibleDays : 7;
  const radiusMeters = Number.isFinite(options.radiusMeters) ? options.radiusMeters : DEFAULT_RADIUS_METERS;
  const dismissed = options.dismissed instanceof Set ? options.dismissed : new Set();
  return (Array.isArray(events) ? events : []).filter((event) => {
    const days = dayDifference(today, event?.startsAt);
    return /^subte-[a-f0-9]{20}$/.test(event?.id || '')
      && Number.isFinite(days) && days >= 0 && days <= visibleDays
      && !dismissed.has(event.id);
  }).map((event) => {
    const match = matchEvent(event, context, radiusMeters);
    return match ? { event, ...match } : null;
  }).filter(Boolean).sort((left, right) => (
    right.score - left.score
    || left.event.startsAt.localeCompare(right.event.startsAt)
    || left.event.id.localeCompare(right.event.id)
  ));
}

export const _test = { dateInBuenosAires, dayDifference, distanceMeters, matchEvent };
