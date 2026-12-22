const DEFAULT_TIMEZONE = 'America/Argentina/Buenos_Aires';
const PARTS_FORMATTERS = new Map();

function partsFormatter(timezone) {
  if (!PARTS_FORMATTERS.has(timezone)) {
    PARTS_FORMATTERS.set(timezone, new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return PARTS_FORMATTERS.get(timezone);
}

function zonedParts(epoch, timezone) {
  const raw = partsFormatter(timezone).formatToParts(new Date(epoch));
  const value = (type) => Number(raw.find((part) => part.type === type).value);
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') };
}

function dateString(parts) {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function addDays(date, delta) {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + delta));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function serviceEpoch(serviceDate, elapsedMinutes, timezone) {
  const [year, month, day] = serviceDate.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day, 0, elapsedMinutes, 0);
  let epoch = target;
  // Calculamos la conversión desde el huso solicitado. Así no depende del
  // huso del teléfono ni de una suposición fija sobre UTC-3.
  for (let i = 0; i < 3; i += 1) {
    const actual = zonedParts(epoch, timezone);
    const seenAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    epoch += target - seenAsUtc;
  }
  return epoch;
}

export function dayType(date, schedule) {
  if ((schedule.nationalHolidays || []).includes(date)) return 'sundayHoliday';
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 0) return 'sundayHoliday';
  if (weekday === 6) return 'saturday';
  return 'weekday';
}

// Solo devuelve servicios que todavía pertenecen al día operativo en curso.
// Incluye la cola posterior a medianoche del día previo.
export function nextScheduledArrivals(stationId, schedule, now = Date.now()) {
  const timezone = schedule.timezone || DEFAULT_TIMEZONE;
  const today = dateString(zonedParts(now, timezone));
  const candidates = [];
  for (const serviceDate of [addDays(today, -1), today]) {
    const station = (((schedule.schedules || {})[dayType(serviceDate, schedule)] || {})[stationId]);
    if (!station) continue;
    for (const [field, destination] of [
      ['toGeneralLemos', 'General Lemos'],
      ['toFedericoLacroze', 'Federico Lacroze'],
    ]) {
      for (const elapsedMinutes of station[field] || []) {
        const scheduledAt = serviceEpoch(serviceDate, elapsedMinutes, timezone);
        const secs = Math.round((scheduledAt - now) / 1000);
        if (secs < -60) continue;
        candidates.push({ destination, secs: Math.max(0, secs), scheduledAt, serviceDate });
      }
    }
  }
  return candidates.sort((a, b) => a.scheduledAt - b.scheduledAt || a.destination.localeCompare(b.destination));
}

export const URQUIZA_TIMEZONE = DEFAULT_TIMEZONE;
