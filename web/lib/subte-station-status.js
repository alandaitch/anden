'use strict';

const DEFAULT_STATUS_URL = 'https://buenosaires.gob.ar/gcaba_historico/subte';
const FRESH_FEED_MS = 2 * 60 * 60_000;
const REOPEN_CONFIRMATIONS = 3;
const REOPEN_MIN_MS = 30 * 60_000;

function clean(value, max = 500) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalize(value) {
  return clean(value, 240).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizeLine(value) {
  const token = normalize(value).replace(/^linea\s*/, '').replace(/\s+/g, '');
  return token === 'premetro' ? 'Premetro' : token ? `Linea${token.toUpperCase()}` : '';
}

function stationKey(line, station) {
  return `${normalizeLine(line)}|${normalize(station)}`;
}

function statusIndex(state, catalog) {
  const statuses = new Map((state?.stations || []).map((item) => [stationKey(item.line, item.station), item]));
  const index = new Map();
  for (const station of catalog || []) {
    const status = statuses.get(stationKey(station.line, station.name));
    if (!status) continue;
    for (const name of [station.name, ...(station.aliases || [])]) {
      index.set(stationKey(station.line, name), status);
    }
  }
  return index;
}

function stationStatus(index, line, station) {
  return index?.get(stationKey(line, station)) || null;
}

function argentinaDate(now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

function translatedText(field) {
  const values = Array.isArray(field?.translation) ? field.translation : [];
  return clean(values.find((value) => normalize(value?.language) === 'es')?.text
    || values.find((value) => value?.text)?.text, 800);
}

function translatedUrl(field) {
  const value = translatedText(field);
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : '';
  } catch (error) { return ''; }
}

function explicitStatus(text) {
  const value = normalize(text);
  if (!value) return null;
  if (/\bparcial(?:mente)?\b/.test(value) && /\b(?:cerrad[oa]s?|servicio|opera)\b/.test(value)) return 'partial';
  if (/\b(?:acceso|accesos|anden|andenes)\b.*\b(?:cerrad[oa]s?|inhabilitad[oa]s?)\b/.test(value)
    || /\bservicio\s+parcial\b/.test(value)
    || /\bopera\s+(?:solo|unicamente)\b/.test(value)) return 'partial';
  if (/\bcerrad[oa]s?\b/.test(value)
    || /\bsin\s+servicio\b/.test(value)
    || /\bfuera\s+de\s+servicio\b/.test(value)
    || /\bno\s+(?:esta\s+)?operativ[oa]s?\b/.test(value)
    || /\bno\s+se\s+detiene\b/.test(value)) return 'closed';
  return null;
}

function stationMentioned(text, station) {
  const haystack = ` ${normalize(text)} `;
  return [station.name, ...(station.aliases || [])]
    .map(normalize).filter(Boolean)
    .some((alias) => haystack.includes(` ${alias} `));
}

function safeSince(activePeriods, now) {
  const starts = (activePeriods || []).map((period) => Number(period?.start))
    .filter((value) => Number.isFinite(value) && value > 0 && value * 1000 <= now.getTime() + FRESH_FEED_MS);
  return starts.length ? argentinaDate(new Date(Math.min(...starts) * 1000)) : argentinaDate(now);
}

function validFeed(payload, now = new Date()) {
  const timestamp = Number(payload?.header?.timestamp);
  return Number.isFinite(timestamp)
    && Math.abs(now.getTime() - timestamp * 1000) <= FRESH_FEED_MS
    && Array.isArray(payload?.entity);
}

function parseOfficialAlerts(payload, catalog, now = new Date()) {
  if (!validFeed(payload, now)) throw new Error('alertas oficiales ausentes o vencidas');
  const observed = new Map();
  for (const entity of payload.entity.slice(0, 500)) {
    if (entity?.is_deleted || !entity?.alert) continue;
    const alert = entity.alert;
    const header = translatedText(alert.header_text);
    const description = translatedText(alert.description_text);
    const reason = clean(description || header, 500);
    const status = explicitStatus(`${header}. ${description}`);
    if (!status) continue;
    const lines = new Set((alert.informed_entity || []).map((item) => normalizeLine(item?.route_id)).filter(Boolean));
    const sourceUrl = translatedUrl(alert.url) || DEFAULT_STATUS_URL;
    for (const station of catalog) {
      const line = normalizeLine(station.line);
      if (!line || (lines.size && !lines.has(line))) continue;
      if (!stationMentioned(`${header}. ${description}`, station)) continue;
      const entry = {
        line,
        station: clean(station.name, 120),
        status,
        usable: status !== 'closed',
        since: safeSince(alert.active_period, now),
        reason: reason || (status === 'closed' ? 'Estación cerrada.' : 'Servicio parcial.'),
        officialUrl: sourceUrl,
        observedAt: now.toISOString(),
        alertId: clean(entity.id, 120) || null,
      };
      const key = stationKey(entry.line, entry.station);
      const current = observed.get(key);
      if (!current || current.status === 'partial' && status === 'closed') observed.set(key, entry);
    }
  }
  return { feedTimestamp: Number(payload.header.timestamp), stations: [...observed.values()] };
}

function validatedManualEntries(staticConfig, environmentJson, catalog) {
  let environment = null;
  if (environmentJson) {
    try { environment = JSON.parse(environmentJson); } catch (error) {
      throw new Error('SUBTE_STATION_STATUS_OVERRIDE_JSON inválido');
    }
  }
  const entries = [...(staticConfig?.entries || []), ...(environment?.entries || [])];
  const known = new Map(catalog.map((station) => [stationKey(station.line, station.name), station]));
  return entries.map((item) => {
    const status = clean(item?.status, 20).toLowerCase();
    const key = stationKey(item?.line, item?.station);
    const station = known.get(key);
    if (!station || !['open', 'closed', 'partial'].includes(status)) {
      throw new Error('configuración manual de Subte inválida');
    }
    const officialUrl = clean(item?.officialUrl, 500);
    try {
      if (new URL(officialUrl).protocol !== 'https:') throw new Error('url');
    } catch (error) { throw new Error('configuración manual sin enlace oficial HTTPS'); }
    return {
      line: normalizeLine(station.line), station: station.name, status,
      usable: status !== 'closed', since: clean(item?.since, 10) || null,
      reason: clean(item?.reason, 500) || (status === 'open' ? 'Estación operativa.' : 'Estado operativo especial.'),
      officialUrl, observedAt: clean(item?.observedAt, 40) || new Date().toISOString(),
      manual: true,
    };
  });
}

function validStoredState(value) {
  if (value?.schemaVersion !== 1 || !Array.isArray(value?.stations)) return false;
  return value.stations.every((item) => normalizeLine(item?.line)
    && clean(item?.station) && ['closed', 'partial'].includes(item?.status)
    && typeof item?.usable === 'boolean' && /^https:\/\//.test(item?.officialUrl || ''));
}

function mergeStatusState(previous, observation, manualEntries = [], now = new Date()) {
  if (!validStoredState(previous)) throw new Error('estado anterior de Subte inválido');
  const oldMap = new Map(previous.stations.map((item) => [stationKey(item.line, item.station), item]));
  const observedMap = new Map(observation.stations.map((item) => [stationKey(item.line, item.station), item]));
  const manualMap = new Map(manualEntries.map((item) => [stationKey(item.line, item.station), item]));
  const pending = { ...(previous.pendingReopen || {}) };
  const output = new Map();
  const keys = new Set([...oldMap.keys(), ...observedMap.keys(), ...manualMap.keys()]);

  for (const key of keys) {
    const old = oldMap.get(key);
    const observed = observedMap.get(key);
    const manual = manualMap.get(key);
    if (manual?.status === 'open') {
      delete pending[key];
      continue;
    }
    const active = manual || observed;
    if (active) {
      delete pending[key];
      output.set(key, {
        ...active,
        since: old?.status === active.status && old?.since ? old.since : active.since || argentinaDate(now),
        officialUrl: active.officialUrl === DEFAULT_STATUS_URL && old?.officialUrl
          ? old.officialUrl : active.officialUrl,
      });
      continue;
    }
    if (!old) continue;
    const reopened = pending[key] || { checks: 0, missingSince: now.toISOString() };
    reopened.checks += 1;
    pending[key] = reopened;
    const elapsed = now.getTime() - new Date(reopened.missingSince).getTime();
    if (reopened.checks >= REOPEN_CONFIRMATIONS && elapsed >= REOPEN_MIN_MS) {
      delete pending[key];
      continue;
    }
    output.set(key, old);
  }

  return {
    schemaVersion: 1,
    source: previous.source || { name: 'Buenos Aires Ciudad · Subte', statusUrl: DEFAULT_STATUS_URL },
    verifiedAt: now.toISOString(),
    feedTimestamp: observation.feedTimestamp,
    stations: [...output.values()].sort((a, b) => a.line.localeCompare(b.line) || a.station.localeCompare(b.station)),
    pendingReopen: pending,
  };
}

function publicStatusState(state) {
  if (!validStoredState(state)) throw new Error('estado de Subte inválido');
  return {
    schemaVersion: 1,
    source: state.source,
    verifiedAt: state.verifiedAt,
    stations: state.stations.map((item) => ({
      line: item.line, station: item.station, status: item.status, usable: item.usable,
      since: item.since || null, reason: item.reason, officialUrl: item.officialUrl,
    })),
  };
}

function semanticState(value) {
  const stations = (value.stations || []).map((item) => ({
    line: item.line,
    station: item.station,
    status: item.status,
    usable: item.usable,
    since: item.since || null,
    reason: item.reason,
    officialUrl: item.officialUrl,
    manual: item.manual === true,
  }));
  return JSON.stringify({ stations, pendingReopen: value.pendingReopen || {} });
}

module.exports = {
  DEFAULT_STATUS_URL,
  FRESH_FEED_MS,
  REOPEN_CONFIRMATIONS,
  REOPEN_MIN_MS,
  normalize,
  normalizeLine,
  stationKey,
  statusIndex,
  stationStatus,
  validFeed,
  parseOfficialAlerts,
  validatedManualEntries,
  validStoredState,
  mergeStatusState,
  publicStatusState,
  semanticState,
};
