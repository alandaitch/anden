// GCBA may return HTTP 200 while its forecast remains frozen.
const MAX_FEED_AGE_SECONDS = 300;
const MAX_FUTURE_SKEW_SECONDS = 30;

function normalized(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}

function lineKey(value) {
  return normalized(value).replace(/^linea/, '');
}

export function parseSubteForecast(feed, { stationName, line, catalog = [], now = Date.now() / 1000 } = {}) {
  const arrivals = [];
  const timestamp = Number(feed?.Header?.timestamp);
  arrivals.feedTimestamp = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
  arrivals.unavailableReason = null;
  if (!Array.isArray(feed?.Entity) || arrivals.feedTimestamp === null) {
    arrivals.unavailableReason = 'invalid_feed';
  } else if (now - timestamp > MAX_FEED_AGE_SECONDS || timestamp - now > MAX_FUTURE_SKEW_SECONDS) {
    arrivals.unavailableReason = 'stale_feed';
  }
  arrivals.dataUnavailable = Boolean(arrivals.unavailableReason);
  if (arrivals.dataUnavailable) return arrivals;

  const wantedLine = lineKey(line);
  const lineCatalog = catalog.filter((station) => lineKey(station.line) === wantedLine);
  const canonical = (name) => {
    const target = normalized(name);
    const station = lineCatalog.find((item) => [item.name, ...(item.aliases || [])]
      .some((alias) => normalized(alias) === target));
    return station?.name || String(name || '');
  };
  const target = normalized(canonical(stationName));
  let linePresent = false;
  let validLine = false;
  for (const entity of feed.Entity) {
    const trip = entity?.Linea;
    if (!trip || (wantedLine && lineKey(trip.Route_Id) !== wantedLine)) continue;
    linePresent = true;
    if (!Array.isArray(trip.Estaciones)) continue;
    validLine = true;
    const stop = trip.Estaciones.find((item) => normalized(canonical(item?.stop_name)) === target);
    const epoch = Number(stop?.arrival?.time);
    if (!Number.isFinite(epoch) || epoch <= 0 || epoch < now - 60) continue;
    arrivals.push({
      dest: canonical(trip.Estaciones.at(-1)?.stop_name),
      secs: Math.max(0, epoch - now), live: true, routeId: trip.Route_Id,
    });
  }
  // Missing coverage does not establish that a line has stopped running.
  if (linePresent && !validLine) {
    arrivals.dataUnavailable = true;
    arrivals.unavailableReason = 'invalid_feed';
  } else if (wantedLine && !linePresent && feed.Entity.length) {
    arrivals.dataUnavailable = true;
    arrivals.unavailableReason = 'missing_line';
  }
  arrivals.sort((a, b) => a.secs - b.secs);
  return arrivals;
}
