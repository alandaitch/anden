'use strict';

/* ─────────── Analítica de uso general ─────────── */
function trackAnalytics(eventName, values) {
  return window.AndenAnalytics?.track(eventName, values) || false;
}
function trackAnalyticsView(view) {
  return window.AndenAnalytics?.trackView(view) || false;
}
let pwaInstalled = false;
let pwaInstallTracked = false;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
});
window.addEventListener('appinstalled', () => {
  pwaInstalled = true;
  if (!pwaInstallTracked) {
    trackAnalytics('pwa_install');
    pwaInstallTracked = true;
  }
  updateInstallGuide();
});
/* ─────────── Catálogos de colores ─────────── */
const TRAIN_LINES = {
  1:  { code: 'SA', color: '#B83280', name: 'Sarmiento' },
  5:  { code: 'MI', color: '#1E7FD4', name: 'Mitre' },
  11: { code: 'RO', color: '#16A34A', name: 'Roca' },
  21: { code: 'BS', color: '#EAB308', name: 'Belgrano Sur' },
  31: { code: 'SM', color: '#E0632B', name: 'San Martín' },
  41: { code: 'TC', color: '#0D9488', name: 'Tren de la Costa' },
  61: { code: 'BN', color: '#8A94A6', name: 'Belgrano Norte' },
  71: { code: 'UR', color: '#596478', name: 'Urquiza' },
  501:{ code: 'RG', color: '#7C5CFC', name: 'Regionales' },
};
function trainLine(id) { return TRAIN_LINES[id] || { code: '?', color: '#8A94A6', name: 'Tren' }; }

const SUBTE_LINES = {
  LineaA: { letra: 'A', color: '#00AEEF' }, LineaB: { letra: 'B', color: '#EE3124' },
  LineaC: { letra: 'C', color: '#0072BC' }, LineaD: { letra: 'D', color: '#00A650' },
  LineaE: { letra: 'E', color: '#8E44AD' }, LineaH: { letra: 'H', color: '#FFD200' },
  Premetro: { letra: 'P', color: '#00A19A' },
};
function subteLine(routeId) {
  if (SUBTE_LINES[routeId]) return SUBTE_LINES[routeId];
  const l = (routeId || '').replace(/linea/i, '').slice(0, 1).toUpperCase() || '?';
  return { letra: l, color: '#8A94A6' };
}

const SUBTE_STATUS_URL = '/api/subte-station-status';
const SUBTE_STATUS_FALLBACK_URL = 'data/subte-station-status-seed.json';
const SUBTE_OFFICIAL_STATUS_URL = 'https://buenosaires.gob.ar/gcaba_historico/subte';
const SUBTE_ADVISORIES_URL = '/api/subte-advisories';
const SUBTE_ADVISORIES_FALLBACK_URL = 'data/subte-advisories-seed.json';

function transportSource(mode, id) {
  if (mode === 'subte') return 'gcba';
  if (mode === 'bici') return isRosarioPoint(S.loc) ? 'rosario-bikes' : 'ecobici';
  if (mode === 'tren') return isUrquizaStation(id) ? 'metrovias' : isBelgranoNorteStation(id) ? 'ferrovias' : 'sofse';
  return busRealtimeStatusCache?.provider || null;
}
function transportDataCopy(mode, provider, state, reason) {
  return globalThis.AndenTransportDataStatus.message({ mode, provider, state, reason, locale: window.AndenI18n?.locale || 'es' });
}

function subteStationCanonicalName(name, line) {
  const wanted = normalize(name);
  return S.subteCat.find((station) => station.line === line
    && [station.name, ...(station.aliases || [])].some((alias) => normalize(alias) === wanted))?.name || name;
}

function subteOperationalStatus(name, line) {
  const canonicalLine = Object.keys(SUBTE_LINES).find((candidate) => (
    normalize(candidate) === normalize(line) || normalize(SUBTE_LINES[candidate].letra) === normalize(line)
  )) || line;
  const canonical = subteStationCanonicalName(name, canonicalLine);
  const status = S.subteStationStatuses.find((item) => (
    item.line === canonicalLine && normalize(item.station) === normalize(canonical)
  ));
  if (status) return status;
  if (S.subteStatusReliable) return null;
  return {
    line: canonicalLine,
    station: canonical,
    status: 'unknown',
    usable: false,
    since: null,
    reason: 'No pudimos verificar el estado operativo oficial.',
    officialUrl: SUBTE_OFFICIAL_STATUS_URL,
  };
}

function subteStatusLabel(status) {
  if (status?.status === 'closed') return t('Cerrada');
  if (status?.status === 'partial') return t('Servicio parcial');
  if (status?.status === 'unknown') return t('Estado sin verificar');
  return '';
}

function subteStatusFlag(status, className = '') {
  const label = subteStatusLabel(status);
  if (!label) return null;
  const flag = textEl('span', `subte-station-status is-${status.status}${className ? ' ' + className : ''}`, label);
  flag.setAttribute('role', 'status');
  flag.title = status.reason ? t(status.reason) : label;
  return flag;
}

let _subteAdvisoriesPromise = null;
let _subteAdvisoryTargetingPromise = null;
let _subteAdvisoryRenderSequence = 0;
const subteAdvisoryDismissed = new Set();

async function loadSubteAdvisories() {
  if (S.subteAdvisoriesLoaded) return;
  if (!_subteAdvisoriesPromise) {
    _subteAdvisoriesPromise = api(SUBTE_ADVISORIES_URL)
      .catch(() => api(SUBTE_ADVISORIES_FALLBACK_URL))
      .catch(() => null)
      .then((state) => {
        S.subteAdvisories = state?.schemaVersion === 1 && Array.isArray(state?.events)
          ? state.events : [];
        S.subteAdvisoriesVisibleDays = Number.isInteger(state?.visibleDays) ? state.visibleDays : 7;
        S.subteAdvisoriesLoaded = true;
      }).finally(() => { _subteAdvisoriesPromise = null; });
  }
  return _subteAdvisoriesPromise;
}

function subteAdvisoryContext() {
  const params = currentParams();
  const current = params.get('v') === 'board' && params.get('mode') === 'subte' ? {
    mode: 'subte', line: params.get('line'), station: params.get('name'),
  } : null;
  return {
    current,
    focus: S.transportFocus,
    favorites: S.favs,
    routes: S.routeData?.routes || [],
    location: S.loc ? { lat: S.loc.lat, lng: S.loc.lng } : null,
    catalog: S.subteCat,
  };
}

function subteAdvisoryLocaleCopy() {
  const locale = window.AndenI18n?.locale || 'es';
  return {
    locale,
    ...(locale === 'en' ? {
      kicker: 'OFFICIAL CHANGE', line: 'LINE', source: 'View official notice', close: 'Hide this notice',
      today: 'today', tomorrow: 'tomorrow', duration: 'Estimated duration',
    } : locale === 'pt' ? {
      kicker: 'MUDANÇA OFICIAL', line: 'LINHA', source: 'Ver aviso oficial', close: 'Ocultar este aviso',
      today: 'hoje', tomorrow: 'amanhã', duration: 'Duração estimada',
    } : {
      kicker: 'CAMBIO OFICIAL', line: 'LÍNEA', source: 'Ver anuncio oficial', close: 'Ocultar este aviso',
      today: 'hoy', tomorrow: 'mañana', duration: 'Duración estimada',
    }),
  };
}

function subteAdvisoryWhen(date, copy) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const days = Math.round((Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86_400_000);
  if (days === 0) return copy.today;
  if (days === 1) return copy.tomorrow;
  const locale = copy.locale === 'en' ? 'en-US' : copy.locale === 'pt' ? 'pt-BR' : 'es-AR';
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'America/Argentina/Buenos_Aires', weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date(`${date}T12:00:00.000Z`));
}

function subteAdvisoryMessage(event, copy) {
  const when = subteAdvisoryWhen(event.startsAt, copy);
  const station = event.station || `Línea ${subteLine(event.line).letra}`;
  if (copy.locale === 'en') {
    if (event.type === 'station_closure') return `A closure is announced at ${station} for ${when}.`;
    if (event.type === 'station_reopening') return `${station} is announced to reopen ${when}.`;
    if (event.type === 'access_closure') return `Access closures are announced at ${station} for ${when}.`;
    return `Line ${subteLine(event.line).letra} will run until ${event.untilTime} ${when}.`;
  }
  if (copy.locale === 'pt') {
    if (event.type === 'station_closure') return `Fechamento anunciado em ${station} para ${when}.`;
    if (event.type === 'station_reopening') return `Reabertura anunciada em ${station} para ${when}.`;
    if (event.type === 'access_closure') return `Acessos fechados anunciados em ${station} para ${when}.`;
    return `A Linha ${subteLine(event.line).letra} funcionará até ${event.untilTime} ${when}.`;
  }
  if (event.type === 'station_closure') return `Cierre anunciado en ${station} para ${when}.`;
  if (event.type === 'station_reopening') return `Reapertura anunciada en ${station} para ${when}.`;
  if (event.type === 'access_closure') return `Cierres de acceso anunciados en ${station} para ${when}.`;
  return `La Línea ${subteLine(event.line).letra} funcionará hasta las ${event.untilTime} ${when}.`;
}

async function renderSubteAdvisory() {
  const host = $('#subteAdvisoryHost');
  if (!host) return;
  const sequence = ++_subteAdvisoryRenderSequence;
  if (!S.subteAdvisoriesLoaded) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  _subteAdvisoryTargetingPromise ||= import('/subte-advisory-targeting.mjs');
  try {
    const { selectRelevantSubteAdvisories } = await _subteAdvisoryTargetingPromise;
    if (sequence !== _subteAdvisoryRenderSequence) return;
    const [selected] = selectRelevantSubteAdvisories(S.subteAdvisories, subteAdvisoryContext(), {
      visibleDays: S.subteAdvisoriesVisibleDays,
      dismissed: subteAdvisoryDismissed,
    });
    if (!selected) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    const event = selected.event;
    const copy = subteAdvisoryLocaleCopy();
    const card = el('article', 'subte-advisory');
    card.style.setProperty('--subte-advisory-line', subteLine(event.line).color);
    card.style.setProperty('--subte-advisory-ink', badgeTextColor(subteLine(event.line).color));
    const badge = textEl('span', 'subte-advisory-badge', subteLine(event.line).letra);
    badge.setAttribute('aria-hidden', 'true');
    const body = el('div', 'subte-advisory-body');
    body.appendChild(textEl('p', 'subte-advisory-kicker', `${copy.kicker} · ${copy.line} ${subteLine(event.line).letra}`));
    body.appendChild(textEl('p', 'subte-advisory-message', subteAdvisoryMessage(event, copy)));
    if (event.durationText && copy.locale === 'es') {
      body.appendChild(textEl('p', 'subte-advisory-duration', `${copy.duration}: ${event.durationText}.`));
    }
    const source = textEl('a', 'subte-advisory-source', copy.source);
    source.href = event.officialUrl;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.setAttribute('aria-label', `${copy.source}: ${event.title}`);
    source.onclick = () => trackAnalytics('official_link_open', { link_type: 'subte_advisory' });
    body.appendChild(source);
    const close = textEl('button', 'subte-advisory-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', copy.close);
    close.onclick = () => {
      subteAdvisoryDismissed.add(event.id);
      void renderSubteAdvisory();
    };
    card.append(badge, body, close);
    host.replaceChildren(card);
    host.hidden = false;
  } catch (error) {
    host.hidden = true;
    host.replaceChildren();
  }
}

const BUS_PALETTE = ['#E4572E','#F3A712','#2E9E5B','#1E7FD4','#7B4FB5','#D6336C','#0FA3A3','#B5651D','#5B7A2E','#3D5AA9','#C2417B','#557A95','#E8590C','#2F9E44','#1971C2','#9C36B5','#C92A2A','#0CA678','#F08C00','#4263EB','#AE3EC9','#087F5B','#5C940D','#A61E4D'];
function busColor(short) {
  const design = globalThis.AndenBusDesigns?.get(short, { region: nearbyBusRegion(S.loc) });
  if (design?.body) return design.body;
  let h = 5381;
  for (const ch of String(short || '')) h = (h * 33 + ch.charCodeAt(0)) % 2147483647;
  return BUS_PALETTE[((h % BUS_PALETTE.length) + BUS_PALETTE.length) % BUS_PALETTE.length];
}
const BICI_COLOR = '#0FA3A3';
const BRAND = '#242C4F';
const URQUIZA_PREFIX = 'urquiza:';
const BELGRANO_NORTE_PREFIX = 'belgrano-norte:';
const URQUIZA_SOURCE_URL = 'https://metrovias.com.ar/index.php/horarios-del-servicio-linea-urquiza/';
const URQUIZA_SCHEDULE_URL = '/api/urquiza-schedule';
const BELGRANO_NORTE_SOURCE_URL = 'https://ferrovias.com.ar/horarios/';
const ROCA_SOURCE_URL = 'https://www.argentina.gob.ar/transporte/trenes-argentinos/horarios-tarifas-y-recorridos/areametropolitana/linearoca';
const ROCA_BRANCHES = Object.freeze({
  11: { label: 'La Plata', title: 'Plaza Constitución - La Plata', stationId: 93 },
  13: { label: 'Bosques vía Quilmes', title: 'Plaza Constitución - Bosques vía Quilmes', stationId: 93 },
  15: { label: 'Bosques vía Temperley', title: 'Plaza Constitución - Bosques vía Temperley', stationId: 93 },
  17: { label: 'Alejandro Korn', title: 'Plaza Constitución - Alejandro Korn', stationId: 93 },
  19: { label: 'Ezeiza', title: 'Plaza Constitución - Ezeiza', stationId: 93 },
  27: { label: 'Temperley - Haedo', title: 'Temperley - Haedo', stationId: 386 },
  29: { label: 'Bosques - Gutiérrez', title: 'Bosques - Gutiérrez', stationId: 43 },
  37: { label: 'Ezeiza - Cañuelas', title: 'Ezeiza - Cañuelas', stationId: 132 },
  39: { label: 'Tren Universitario', title: 'Tren Universitario de La Plata', stationId: 217 },
  49: { label: 'Cañuelas - Monte', title: 'Cañuelas - Monte', stationId: 60 },
  55: { label: 'Cañuelas - Lobos', title: 'Cañuelas - Lobos', stationId: 60 },
  57: { label: 'Alejandro Korn - Chascomús', title: 'Alejandro Korn - Chascomús', stationId: 13 },
});
const CARD_OFFICIAL_LINKS = Object.freeze({
  tren: { label: 'Ayuda SUBE', href: 'https://www.argentina.gob.ar/sube/preguntas-frecuentes' },
  subte: { label: 'Medios de pago', href: 'https://emova.com.ar/index.php/medios-de-pago/' },
  bondi: { label: 'Medios de pago', href: 'https://www.argentina.gob.ar/sube/terminos-y-condiciones-sitio-oficial-sube/apertura-de-sube-nuevos-medios-de-pago' },
  bici: { label: 'Registrarme o pedir ayuda', href: 'https://baecobici.com.ar/' },
});

function isUrquizaStation(id) {
  return String(id || '').startsWith(URQUIZA_PREFIX);
}
function isBelgranoNorteStation(id) {
  return String(id || '').startsWith(BELGRANO_NORTE_PREFIX);
}
function scheduledLineName(id) {
  return isUrquizaStation(id) ? 'Urquiza' : isBelgranoNorteStation(id) ? 'Belgrano Norte' : null;
}

function trainBranchLabel(branchId, fallback = '') {
  return ROCA_BRANCHES[Number(branchId)]?.label || String(fallback || '').replace(/^Constitución-/i, '').replace(/-Q$/i, ' vía Quilmes').replace(/-T$/i, ' vía Temperley');
}

function trainBranchTitle(branch) {
  return ROCA_BRANCHES[Number(branch?.id)]?.title || branch?.nombre || '';
}

function trainLineIdByName(name) {
  const target = normalize(name);
  const match = Object.entries(TRAIN_LINES).find(([, line]) => normalize(line.name) === target);
  return match ? Number(match[0]) : null;
}

function stationTrainLineIds(station) {
  const ids = [Number(station.gerenciaId)];
  for (const name of station.lineasAdicionales || []) {
    const id = trainLineIdByName(name);
    if (id != null && !ids.includes(id)) ids.push(id);
  }
  return ids.filter((id) => Number.isFinite(id));
}

function stationTrainVariant(station, lineId, branchId = null) {
  let selectedBranch = branchId == null ? null : Number(branchId);
  if (selectedBranch == null && Number(station.gerenciaId) !== Number(lineId)) {
    const matches = (station.ramalesOperativos || []).filter((id) => Number(lineId) === 11 && ROCA_BRANCHES[Number(id)]);
    if (matches.length === 1) selectedBranch = Number(matches[0]);
  }
  return { ...station, displayLineId: Number(lineId), branchId: selectedBranch };
}

// OneBusAway a veces trae el ramal completo en routeShortName ("24 2 Lynch").
// El badge muestra solo el número de línea: primer token + una letra suelta ("100 X" -> "100X").
function canonicalBusRoute(route) {
  return globalThis.AndenBusRoutes?.canonicalizeRoute(route) || route;
}
function canonicalBusArrival(arrival) {
  return globalThis.AndenBusRoutes?.canonicalizeArrival(arrival) || arrival;
}
function busLineNumber(short) {
  short = globalThis.AndenBusRoutes?.canonicalShortName(short) || short;
  const parts = String(short || '').trim().split(/\s+/);
  let b = parts[0] || String(short || '');
  if (parts[1] && /^[A-Za-z]$/.test(parts[1])) b += parts[1];
  return b;
}
function busLineGroup(short) {
  const displayed = busLineNumber(short);
  // Los ramales pueden figurar como 39A, 39 B o 39 C.
  // Para Cerca siguen siendo la misma línea de colectivo.
  return (displayed.match(/^\d+/) || [displayed])[0];
}
function busBranchKey(short) {
  // Un ramal es una variante operativa: no lo mezclamos con otra aunque comparta número.
  return normalize(busLineNumber(short)) || 'sin-ramal';
}
function overviewEtaText(secs) {
  if (secs == null) return 'Sin ETA';
  return secs <= 30 ? 'Ahora' : 'en ' + Math.max(1, Math.round(secs / 60)) + ' min';
}
function overviewDirectionRows(arrivals) {
  const byDestination = new Map();
  for (const arrival of arrivals || []) {
    const destination = String(arrival.dest || '').replace(/^a\s+/i, '').trim();
    if (!destination) continue;
    const key = normalize(destination);
    const previous = byDestination.get(key);
    const hasEta = arrival.secs != null && Number.isFinite(Number(arrival.secs));
    const previousHasEta = previous && previous.secs != null && Number.isFinite(Number(previous.secs));
    const distance = Number(arrival.stop?.d ?? arrival.stop?.distanceMeters);
    const previousDistance = Number(previous?.stop?.d ?? previous?.stop?.distanceMeters);
    const previousStopId = String(previous?.stop?.id || '');
    const stopId = String(arrival.stop?.id || '');
    const closer = Number.isFinite(distance)
      && (!Number.isFinite(previousDistance) || distance < previousDistance);
    const stableTieBreak = Number.isFinite(distance)
      && distance === previousDistance
      && stopId
      && (!previousStopId || stopId.localeCompare(previousStopId) < 0);
    if (!previous || (!previousHasEta && hasEta)
      || (previousHasEta && hasEta && arrival.secs < previous.secs)
      || (previousHasEta === hasEta && arrival.secs === previous.secs && (closer || stableTieBreak))) {
      byDestination.set(key, { ...arrival, dest: destination });
    }
  }
  return [...byDestination.values()].sort((a, b) => (
    Number(a.secs == null) - Number(b.secs == null)
    || (a.secs ?? Infinity) - (b.secs ?? Infinity)
    || a.dest.localeCompare(b.dest)
  ));
}

function trainOverviewRows(arrivals, limit = 3) {
  const byBranchDirection = new Map();
  for (const arrival of arrivals || []) {
    if (arrival.secs == null) continue;
    const branch = arrival.ramalId == null ? normalize(arrival.dest) : String(arrival.ramalId);
    const direction = arrival.direction == null ? normalize(arrival.dest) : String(arrival.direction);
    const key = `${branch}|${direction}`;
    const previous = byBranchDirection.get(key);
    if (!previous || arrival.secs < previous.secs) byBranchDirection.set(key, arrival);
  }
  const all = [...byBranchDirection.values()].sort((a, b) => a.secs - b.secs || a.dest.localeCompare(b.dest));
  return { rows: all.slice(0, limit), hidden: Math.max(0, all.length - limit) };
}

/* ─────────── Íconos SVG ─────────── */
const SVG = {
  train: '<svg viewBox="0 0 24 24"><path d="M12 2c-4 0-8 .5-8 4v9.5A2.5 2.5 0 0 0 6.5 18L5 19.5V20h2l2-2h6l2 2h2v-.5L17.5 18a2.5 2.5 0 0 0 2.5-2.5V6c0-3.5-4-4-8-4zM7.5 15A1.5 1.5 0 1 1 9 13.5 1.5 1.5 0 0 1 7.5 15zm9 0a1.5 1.5 0 1 1 1.5-1.5 1.5 1.5 0 0 1-1.5 1.5zM18 10H6V6h12z"/></svg>',
  bus: '<svg viewBox="0 0 24 24"><path d="M4 16c0 .88.39 1.67 1 2.22V20a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-1h8v1a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4zm3.5 1A1.5 1.5 0 1 1 9 15.5 1.5 1.5 0 0 1 7.5 17zm9 0a1.5 1.5 0 1 1 1.5-1.5 1.5 1.5 0 0 1-1.5 1.5zM18 11H6V6h12z"/></svg>',
  bike: '<svg viewBox="0 0 24 24"><path d="M15.5 5.5a2 2 0 1 0-2-2 2 2 0 0 0 2 2zM5 12a5 5 0 1 0 5 5 5 5 0 0 0-5-5zm0 8a3 3 0 1 1 3-3 3 3 0 0 1-3 3zm5.8-10 2.4-2.4.8.8A6 6 0 0 0 16 9v-2a4 4 0 0 1-1.6-.6l-1.9-1.9a1.4 1.4 0 0 0-1-.5 1.4 1.4 0 0 0-1 .4L7.6 7.8a1.4 1.4 0 0 0 0 2l3.2 2.7V17h2v-4.5zM19 12a5 5 0 1 0 5 5 5 5 0 0 0-5-5zm0 8a3 3 0 1 1 3-3 3 3 0 0 1-3 3z"/></svg>',
  subte: '<svg viewBox="0 0 24 24"><path d="M12 2c-4 0-8 .5-8 4v9.5A2.5 2.5 0 0 0 6.5 18L5 19.5V20h2l2-2h6l2 2h2v-.5L17.5 18a2.5 2.5 0 0 0 2.5-2.5V6c0-3.5-4-4-8-4zM7.5 15A1.5 1.5 0 1 1 9 13.5 1.5 1.5 0 0 1 7.5 15zm9 0a1.5 1.5 0 1 1 1.5-1.5 1.5 1.5 0 0 1-1.5 1.5zM18 10H6V6h12z"/></svg>',
  near: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l19-9-9 19-2-8-8-2z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z"/><path d="M8 2v16M16 6v16"/></svg>',
  promos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.6 11 23.2 1.8 14V4.8h9.2z"/><circle cx="7" cy="10" r="1.3"/><path d="m14 6 4 4M18 6l-4 4"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 3 18 18M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a18 18 0 0 1-2.1 2.7M6.5 6.6C3.6 8.4 2 12 2 12s3.5 6 10 6c1 0 2-.2 2.8-.4M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  chevronDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 10 5 5 5-5"/></svg>',
  bug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.2 2.3M16 2l-1.2 2.3M3 13h4M17 13h4M5 7l2.2 1.2M19 7l-2.2 1.2M5 19l2.2-1.2M19 19l-2.2-1.2"/><rect x="7" y="4" width="10" height="16" rx="5"/><path d="M12 8v8"/></svg>',
  feedback: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14a4 4 0 0 1-4 4H9l-5 3v-7a4 4 0 0 1-1-2.7V7a4 4 0 0 1 4-4h7"/><path d="M18 2v6M15 5h6"/></svg>',
};
function modeSvg(mode) {
  return mode === 'bondi' ? SVG.bus : mode === 'bici' ? SVG.bike : mode === 'subte' ? SVG.subte : SVG.train;
}

/* ─────────── Utilidades ─────────── */
const $ = (sel, el) => (el || document).querySelector(sel);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const textEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const normalizeArgentineAddress = (value) => window.AndenAddress.normalizeArgentineAddress(value);
const humanizeAddressLabel = normalizeArgentineAddress;

function distM(a, b) {
  const R = 6371000, toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function etaText(secs) {
  if (secs == null) return '';
  const locale = window.AndenI18n?.locale || 'es';
  if (secs <= 30) return locale === 'en' ? 'now' : locale === 'pt' ? 'agora' : 'ahora';
  if (secs < 90) return locale === 'en' ? 'arriving' : locale === 'pt' ? 'chegando' : 'llegando';
  return (locale === 'en' ? 'in ' : locale === 'pt' ? 'em ' : 'en ') + Math.round(secs / 60) + ' min';
}
function distText(m) {
  if (m == null) return '';
  const locale = window.AndenI18n?.locale || 'es';
  if (m < 1000) return locale === 'en' ? Math.round(m) + ' m away' : 'a ' + Math.round(m) + ' m';
  const value = (m / 1000).toFixed(1).replace('.', locale === 'en' ? '.' : ',');
  return locale === 'en' ? value + ' km away' : 'a ' + value + ' km';
}
function distValueText(m) { return distText(m).replace(/^a\s+/, '').replace(/\s+away$/, ''); }
function dataAgeText(fetchedAt, stale) {
  const age = Math.max(0, Math.round((Date.now() - Number(fetchedAt || Date.now())) / 1000));
  const locale = window.AndenI18n?.locale || 'es';
  if (isFreshLiveData(fetchedAt, stale)) {
    return locale === 'en' ? 'Live' : locale === 'pt' ? 'Ao vivo' : 'En vivo';
  }
  if (locale === 'en') return `${stale ? 'Last available data' : 'Data'} · ${age} s ago`;
  if (locale === 'pt') return `${stale ? 'Último dado disponível' : 'Dados'} · há ${age} s`;
  return `${stale ? 'Último dato disponible' : 'Datos'} · hace ${age} s`;
}
function isFreshLiveData(fetchedAt, stale) {
  return !stale && Math.max(0, Date.now() - Number(fetchedAt || 0)) < 90000;
}
function partialNearbyText() {
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return 'Some live bus arrivals are temporarily unavailable.';
  if (locale === 'pt') return 'Algumas chegadas de ônibus estão temporariamente indisponíveis.';
  return 'Algunos arribos de colectivos están temporalmente indisponibles.';
}
let busRealtimeStatusCache = null;
let busRealtimeStatusAt = 0;
let busRealtimeStatusPending = null;
let busRealtimeStatusVersionMs = 0;
let busRealtimeRequiresNewer = false;
let busRealtimeViewRefreshQueued = false;
let busRealtimeBackupUntil = 0;

// Este monitor global corresponde únicamente a proveedores primarios del AMBA.
const BUS_REALTIME_AMBA_BOUNDS = Object.freeze({
  minLat: -35.8, maxLat: -33, minLng: -60.8, maxLng: -56.4,
});

function busRealtimeRecoveryApplies(point) {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng ?? point?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= BUS_REALTIME_AMBA_BOUNDS.minLat && lat <= BUS_REALTIME_AMBA_BOUNDS.maxLat
    && lng >= BUS_REALTIME_AMBA_BOUNDS.minLng && lng <= BUS_REALTIME_AMBA_BOUNDS.maxLng;
}

function busRealtimeNoticeHidden(status, applies) {
  if (!applies || status?.available !== false) return true;
  const age = Date.now() - Date.parse(status.checkedAt || '');
  return !Number.isFinite(age) || age < -120_000 || age > 12 * 60_000;
}

function busRealtimeRecoveryText(status = busRealtimeStatusCache) {
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return 'We could not verify official bus arrivals.';
  if (locale === 'pt') return 'Não conseguimos verificar as chegadas oficiais dos ônibus.';
  return 'No pudimos verificar los arribos oficiales de colectivos.';
}
function busRealtimeLinkText(status = busRealtimeStatusCache) {
  const locale = window.AndenI18n?.locale || 'es';
  return locale === 'en' ? 'Official information' : locale === 'pt' ? 'Informação oficial' : 'Información oficial';
}
function busRealtimeOfficialUrl(status = busRealtimeStatusCache) {
  return status?.available && status.provider === 'cuandosubo'
    ? 'https://www.argentina.gob.ar/sube/cuandosubo'
    : 'https://data.buenosaires.gob.ar/es/dataset/api-transporte-publico';
}
function queueBusRealtimeViewRefresh() {
  if (busRealtimeViewRefreshQueued) return;
  busRealtimeViewRefreshQueued = true;
  queueMicrotask(() => {
    busRealtimeViewRefreshQueued = false;
    _bondiArrivalPromises.clear();
    if (S.view === 'camara') return;
    if (S.view === 'ruta' && S.routeDestination) {
      S.routeData = null;
      S.routeError = null;
      renderRouteResults();
      void calculateRoutes({ ...S.routeDestination });
      return;
    }
    route();
  });
}
function applyBusRealtimeStatus(status, options = {}) {
  const previous = busRealtimeStatusCache;
  // One failed stop request cannot establish a provider-wide outage.
  if (options.dataPlane && status?.available !== true) return previous;
  const checkedAtMs = Date.parse(status?.checkedAt || '');
  const provider = ['gcba', 'oba', 'cuandosubo'].includes(status?.provider) ? status.provider : null;
  const clockAge = Date.now() - checkedAtMs;
  const checkedAtFresh = Number.isFinite(checkedAtMs) && clockAge >= -120_000 && clockAge <= 12 * 60_000;
  let available = status?.available === true && Boolean(provider) && checkedAtFresh;
  if (options.dataPlane && available && provider === 'cuandosubo') {
    busRealtimeBackupUntil = Date.now() + 90_000;
  }
  if (!options.dataPlane && !available && previous?.provider === 'cuandosubo'
    && Date.now() < busRealtimeBackupUntil) return previous;
  if (options.dataPlane && !available) busRealtimeBackupUntil = 0;
  if (available && checkedAtMs < busRealtimeStatusVersionMs) available = false;
  if (available && busRealtimeRequiresNewer && checkedAtMs <= busRealtimeStatusVersionMs) available = false;
  if (available) {
    busRealtimeStatusVersionMs = Math.max(busRealtimeStatusVersionMs, checkedAtMs);
    busRealtimeRequiresNewer = false;
  } else {
    if (Number.isFinite(checkedAtMs)) busRealtimeStatusVersionMs = Math.max(busRealtimeStatusVersionMs, checkedAtMs);
    if (previous?.available === true) busRealtimeRequiresNewer = true;
  }
  const safe = {
    available,
    provider: available ? provider : null,
    checkedAt: Number.isFinite(checkedAtMs) ? new Date(checkedAtMs).toISOString() : null,
    incident: 'provider-unavailable',
  };
  busRealtimeStatusCache = safe;
  busRealtimeStatusAt = Date.now();
  document.querySelectorAll('.bus-realtime-recovery').forEach((notice) => {
    const applies = notice.dataset.realtimeApplies === 'true';
    const hidden = busRealtimeNoticeHidden(safe, applies);
    notice.hidden = hidden;
    notice.setAttribute('aria-hidden', String(hidden));
    const text = notice.querySelector('.bus-realtime-recovery-text');
    const link = notice.querySelector('.bus-realtime-recovery-link');
    if (text) text.textContent = busRealtimeRecoveryText(safe);
    if (link) {
      link.textContent = busRealtimeLinkText(safe);
      link.href = busRealtimeOfficialUrl(safe);
    }
  });
  if (options.refreshView !== false && previous && previous.available !== safe.available && (!options.dataPlane || !safe.available)) {
    queueBusRealtimeViewRefresh();
  }
  return safe;
}
async function refreshBusRealtimeStatus(options = {}) {
  if (!busRealtimeRecoveryApplies(options.location ?? S.loc)) return busRealtimeStatusCache;
  if (!options.force && busRealtimeStatusCache && Date.now() - busRealtimeStatusAt < 60_000) {
    return busRealtimeStatusCache;
  }
  if (busRealtimeStatusPending) return busRealtimeStatusPending;
  busRealtimeStatusPending = api('api/bus-realtime-status', options)
    .then(applyBusRealtimeStatus)
    .catch(() => applyBusRealtimeStatus({ available: false, provider: null }))
    .finally(() => { busRealtimeStatusPending = null; });
  return busRealtimeStatusPending;
}
function busRealtimeRecoveryNotice(location = S.loc) {
  const applies = busRealtimeRecoveryApplies(location);
  const notice = el('div', 'bus-realtime-recovery');
  notice.setAttribute('role', 'status');
  notice.dataset.realtimeApplies = String(applies);
  notice.hidden = busRealtimeNoticeHidden(busRealtimeStatusCache, applies);
  notice.appendChild(textEl('span', 'bus-realtime-recovery-text', busRealtimeRecoveryText()));
  const link = textEl('a', 'bus-realtime-recovery-link', busRealtimeLinkText());
  link.href = busRealtimeOfficialUrl();
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  notice.appendChild(link);
  if (applies) void refreshBusRealtimeStatus({ location });
  return notice;
}
function limitedStopsText() {
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return 'SUBE limited the stop list. A nearby option may be missing.';
  if (locale === 'pt') return 'A SUBE limitou a lista de paradas. Alguma opção próxima pode faltar.';
  return 'SUBE limitó la lista de paradas. Puede faltar alguna opción cercana.';
}
function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
const SOFSE_PUBLIC_BASE = 'https://api-servicios.sofse.gob.ar/v1';
const ECOBICI_PUBLIC_BASE = 'https://buenosaires.publicbikesystem.net/customer/gbfs/v2/es';
const PUBLIC_DATA_HOSTS = new Set([
  'api-servicios.sofse.gob.ar',
  'buenosaires.publicbikesystem.net',
]);
async function api(path, options = {}) {
  const requestPath = path.startsWith('/') ? path : '/' + path;
  const r = await fetch(requestPath, {
    headers: { Accept: 'application/json' },
    signal: options.signal,
  });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
async function publicApi(url, options = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !PUBLIC_DATA_HOSTS.has(target.hostname)) {
    throw new Error('fuente pública no permitida');
  }
  const r = await fetch(target.href, {
    headers: { Accept: 'application/json' },
    signal: options.signal,
  });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
async function publicApiWithProxyFallback(url, proxyPath, options = {}) {
  try {
    return await publicApi(url, options);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return api(proxyPath, options);
  }
}
async function apiPost(path, body, options = {}) {
  const requestPath = path.startsWith('/') ? path : '/' + path;
  const r = await fetch(requestPath, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}

const ROUTE_REQUEST_TIMEOUT_MS = 20_000;

const ADDRESS_CACHE_TTL_MS = 5 * 60 * 1000;
const ADDRESS_CACHE_MAX = 40;
const addressSearchCache = new Map();
const LANDMARK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const LANDMARK_CACHE_MAX = 40;
const landmarkSearchCache = new Map();
let transportDestinationCatalogCache = null;

function addressCacheKey(query, region) {
  const aliases = new Map([
    ['av', 'avenida'], ['avda', 'avenida'], ['blvd', 'boulevard'],
    ['cnel', 'coronel'], ['dr', 'doctor'], ['gral', 'general'], ['grl', 'general'],
    ['ing', 'ingeniero'], ['pte', 'presidente'],
  ]);
  const tokens = String(query || '')
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es-AR')
    .replace(/[’'`´\-–—/\\.,;:()[\]{}]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim().split(/\s+/).filter(Boolean)
    .map((token) => aliases.get(token) || token);
  while (tokens.length > 1 && ['avenida', 'boulevard', 'calle', 'diagonal', 'ruta', 'street'].includes(tokens[0])) tokens.shift();
  return `${region || 'nacional'}:${tokens.join(' ')}`;
}

function addressSearchRegion(loc) {
  if (!loc || !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) return null;
  const lat = Number(loc.lat), lng = Number(loc.lng);
  if (lat >= -34.72 && lat <= -34.50 && lng >= -58.54 && lng <= -58.32) return '02';
  if (lat >= -35.5 && lat <= -33.7 && lng >= -59.5 && lng <= -57.5) return '06';
  if (isRosarioPoint(loc)) return '82';
  if (isPuertoMadrynPoint(loc)) return '26';
  return null;
}

function restoreTypedMarks(value, query) {
  const typed = new Map();
  for (const word of String(query || '').match(/\p{L}+/gu) || []) {
    const key = word.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('es-AR');
    if (word.normalize('NFC') !== word.normalize('NFKD').replace(/\p{M}/gu, '')) typed.set(key, word);
  }
  return String(value || '').replace(/\p{L}+/gu, (word) => {
    const key = word.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('es-AR');
    return typed.get(key) || word;
  });
}

function addressResultComparator(loc) {
  return (a, b) => {
    const ar = a.rank || {}, br = b.rank || {};
    // El servidor ya incorporó el contexto escrito y la cercanía antes del recorte.
    if (Number.isInteger(ar.order) && Number.isInteger(br.order)) return ar.order - br.order;
    const score = (Number(br.text) || 0) - (Number(ar.text) || 0)
      || (Number(br.height) || 0) - (Number(ar.height) || 0)
      || (Number(br.place) || 0) - (Number(ar.place) || 0);
    if (score) return score;
    const aDistance = loc ? distM(loc, a) : Number.POSITIVE_INFINITY;
    const bDistance = loc ? distM(loc, b) : Number.POSITIVE_INFINITY;
    if (aDistance !== bDistance) return aDistance - bDistance;
    return (Number(br.provider) || 0) - (Number(ar.provider) || 0)
      || String(a.label || '').localeCompare(String(b.label || ''), 'es-AR');
  };
}

function prepareAddressResults(results, query) {
  return (Array.isArray(results) ? results : []).map((result) => ({
    ...result,
    label: restoreTypedMarks(result.label, query),
    street: restoreTypedMarks(result.street, query),
    locality: restoreTypedMarks(result.locality, query),
    department: restoreTypedMarks(result.department, query),
    province: restoreTypedMarks(result.province, query),
  })).sort(addressResultComparator(S.loc)).slice(0, 8);
}

function addressPlaceLabel(result, separator) {
  const locality = result.locality || '';
  const department = result.department && result.department !== locality ? result.department : '';
  const province = result.province && result.province !== locality ? result.province : '';
  return [
    result.approximate ? 'Ubicación aproximada' : '',
    locality,
    department,
    province,
  ].filter(Boolean).join(separator);
}

/* ─────────── Estado ─────────── */
const VALID_MODES = new Set(['tren', 'subte', 'bondi', 'bici']);
const VALID_FILTERS = new Set(['todos', ...VALID_MODES]);
const MODE_FILTER_KEY = 'anden.mode-filters.v2';
const BUS_LINE_FILTER_KEY = 'anden.bus-line-filters.v1';
const MANUAL_LOCATION_KEY = 'anden.manual-location.v1';
const NEARBY_SETTINGS_KEY = 'anden.nearby-settings.v1';
const NEARBY_DIRECTION_FAVORITES_KEY = 'anden.nearby-direction-favs.v2';
const NEARBY_DIRECTION_VISIBILITY_KEY = 'anden.nearby-direction-visibility.v1';
const NEARBY_RADIUS_OPTIONS = [500, 1000, 1500];
const NEARBY_ALTERNATIVE_OPTIONS = [1, 2, 3];
const DEFAULT_NEARBY_SETTINGS = Object.freeze({ radiusM: 1000, alternativesPerLine: 1 });
const DEVICE_LOCATION_OPTIONS = Object.freeze({ enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 });
const LOCATION_REFRESH_DISTANCE_M = 100;
const LOCATION_REFRESH_DEBOUNCE_MS = 350;

function storageGet(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch (e) { return fallback; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) {}
}
function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}
function cleanStoredList(raw, allowed, limit = 100) {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(String).filter((value) => allowed(value)).slice(0, limit))];
  } catch (e) { return []; }
}
function loadModeFilters(legacyFilter = 'todos') {
  const stored = cleanStoredList(storageGet(MODE_FILTER_KEY, '[]'), (value) => VALID_MODES.has(value), VALID_MODES.size);
  if (stored.length) return new Set(stored);
  if (VALID_MODES.has(legacyFilter)) return new Set([legacyFilter]);
  return new Set(VALID_MODES);
}
function loadBusLineFilters() {
  return new Set(cleanStoredList(storageGet(BUS_LINE_FILTER_KEY, '[]'), (value) => /^\d{1,4}$/.test(value), 80));
}
function cleanFavorite(value) {
  if (!value || !VALID_MODES.has(value.mode)) return null;
  const id = String(value.id || '').slice(0, 320);
  const rawName = String(value.name || '').slice(0, 160);
  const name = value.mode === 'bondi' ? normalizeArgentineAddress(rawName) : rawName;
  const lat = Number(value.lat), lng = Number(value.lng);
  if (!id || !name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const line = value.line == null ? null : String(value.line).slice(0, 40);
  const targetId = value.targetId == null ? null : String(value.targetId).slice(0, 100);
  const stopCode = /^[A-Za-z0-9_-]{1,80}$/.test(String(value.stopCode || ''))
    ? String(value.stopCode) : null;
  const branch = /^\d{1,6}$/.test(String(value.branch || '')) ? String(value.branch) : null;
  const routes = value.mode === 'bondi' ? cleanBusRouteIds(value.routes).join(',') : '';
  return { mode: value.mode, id, name, lat, lng, line, targetId, branch, stopCode, routes };
}
function loadFavorites() {
  try {
    const parsed = JSON.parse(storageGet('anden.favs.v1', '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 100).map(cleanFavorite).filter(Boolean);
  } catch (e) { return []; }
}
function loadNearbyDirectionFavorites() {
  try {
    const parsed = JSON.parse(storageGet(NEARBY_DIRECTION_FAVORITES_KEY, '[]'));
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed
      .filter((value) => typeof value === 'string' && value.length > 0 && value.length <= 320)
      .slice(0, 300))];
  } catch (e) { return []; }
}
function loadNearbyDirectionVisibility() {
  try {
    const parsed = JSON.parse(storageGet(NEARBY_DIRECTION_VISIBILITY_KEY, '{}'));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed)
      .filter(([key, value]) => key.length > 0 && key.length <= 320 && typeof value === 'boolean')
      .slice(0, 300));
  } catch (e) { return {}; }
}
function loadManualLocation() {
  try {
    const value = JSON.parse(storageGet(MANUAL_LOCATION_KEY, 'null'));
    const lat = Number(value && value.lat), lng = Number(value && value.lng);
    const label = normalizeArgentineAddress((value && value.label) || '').slice(0, 220);
    if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng, label };
  } catch (e) { return null; }
}
function loadPreviewLocation() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (!params.has('lat') || !params.has('lng')) return null;
  const lat = Number(params.get('lat'));
  const lng = Number(params.get('lng'));
  const label = humanizeAddressLabel(params.get('place') || '').slice(0, 120);
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, label };
}
function loadNearbySettings() {
  try {
    const value = JSON.parse(storageGet(NEARBY_SETTINGS_KEY, '{}')) || {};
    const radiusM = Number(value.radiusM);
    const alternativesPerLine = Number(value.alternativesPerLine);
    return {
      radiusM: NEARBY_RADIUS_OPTIONS.includes(radiusM) ? radiusM : DEFAULT_NEARBY_SETTINGS.radiusM,
      alternativesPerLine: NEARBY_ALTERNATIVE_OPTIONS.includes(alternativesPerLine) ? alternativesPerLine : DEFAULT_NEARBY_SETTINGS.alternativesPerLine,
    };
  } catch (e) { return { ...DEFAULT_NEARBY_SETTINGS }; }
}
function saveNearbySettings(value) {
  const next = {
    radiusM: NEARBY_RADIUS_OPTIONS.includes(Number(value.radiusM)) ? Number(value.radiusM) : DEFAULT_NEARBY_SETTINGS.radiusM,
    alternativesPerLine: NEARBY_ALTERNATIVE_OPTIONS.includes(Number(value.alternativesPerLine)) ? Number(value.alternativesPerLine) : DEFAULT_NEARBY_SETTINGS.alternativesPerLine,
  };
  S.nearbySettings = next;
  storageSet(NEARBY_SETTINGS_KEY, JSON.stringify(next));
}
function nearbyRadiusM() { return S.nearbySettings.radiusM; }
function nearbyAlternatives() { return S.nearbySettings.alternativesPerLine; }
function nearbyRadiusToleranceM() {
  if (S.locSource !== 'gps') return 0;
  return Math.min(250, Math.max(0, Number(S.loc?.accuracyM) || 0));
}
function inNearbyRadius(d) {
  return Number.isFinite(d) && d <= nearbyRadiusM() + nearbyRadiusToleranceM();
}

const storedFilter = storageGet('anden.filter', 'todos');
const storedLocation = loadManualLocation();
const previewLocation = loadPreviewLocation();
const S = {
  loc: previewLocation || (storedLocation ? { lat: storedLocation.lat, lng: storedLocation.lng } : null),
  locSource: previewLocation ? 'preview' : storedLocation ? 'manual' : null,
  locLabel: previewLocation?.label || storedLocation?.label || '',
  locUpdatedAt: previewLocation || storedLocation ? Date.now() : 0,
  locationAttempted: Boolean(previewLocation || storedLocation),
  trainCat: [],
  trainDestinationCat: [],
  subteCat: [],
  subteStationStatuses: [],
  subteStatusReliable: false,
  subteStatusLoaded: false,
  subteAdvisories: [],
  subteAdvisoriesVisibleDays: 7,
  subteAdvisoriesLoaded: false,
  filter: VALID_FILTERS.has(storedFilter) ? storedFilter : 'todos',
  modeFilters: loadModeFilters(storedFilter),
  busLineFilters: loadBusLineFilters(),
  transportFocus: null,
  expandedBusLine: null,
  expandedBusRegion: null,
  favs: loadFavorites(),
  nearbyDirectionFavs: loadNearbyDirectionFavorites(),
  nearbyDirectionVisibility: loadNearbyDirectionVisibility(),
  nearbyOnlyFavorites: false,
  nearbyQuickFilter: '',
  nearbySettings: loadNearbySettings(),
  routeDestination: null,
  routeData: null,
  routeError: null,
  view: 'cerca',
  map: null,
  vehicleMarkers: new Map(),
  vehicleMotions: new Map(),
  vehicleDirectionAccents: new Map(),
  vehicleGpsAgeTimer: null,
  viewController: null,
  routeRequestController: null,
};

let arrivalRefreshScheduler = null;
let arrivalRefreshGeneration = 0;
let nearbyCardVisibilityTracker = null;

function autoRefreshCopy(state, failures = 0) {
  const locale = window.AndenI18n?.locale || 'es';
  const copy = {
    es: {
      idle: 'Actualización automática',
      refreshing: 'Actualizando arribos',
      paused: 'Actualización pausada mientras la pestaña está oculta',
      backoff: failures > 1 ? 'Reintentaremos más tarde' : 'Reintentaremos en un momento',
    },
    en: {
      idle: 'Automatic updates',
      refreshing: 'Updating arrivals',
      paused: 'Updates pause while this tab is hidden',
      backoff: failures > 1 ? 'We will retry later' : 'We will retry shortly',
    },
    pt: {
      idle: 'Atualização automática',
      refreshing: 'Atualizando chegadas',
      paused: 'As atualizações pausam com a aba oculta',
      backoff: failures > 1 ? 'Tentaremos novamente mais tarde' : 'Tentaremos novamente em breve',
    },
  };
  return (copy[locale] || copy.es)[state] || (copy[locale] || copy.es).idle;
}

function autoRefreshIndicator() {
  const indicator = el('span', 'auto-refresh is-idle');
  indicator.dataset.arrivalRefreshStatus = 'idle';
  const dot = el('span', 'auto-refresh-dot');
  dot.setAttribute('aria-hidden', 'true');
  indicator.appendChild(dot);
  indicator.appendChild(textEl('span', 'auto-refresh-label', autoRefreshCopy('idle')));
  indicator.setAttribute('role', 'status');
  indicator.setAttribute('aria-live', 'off');
  indicator.setAttribute('aria-label', autoRefreshCopy('idle'));
  indicator.title = autoRefreshCopy('idle');
  return indicator;
}

function updateAutoRefreshIndicator(indicator, status) {
  if (!indicator) return;
  const state = status.state || 'idle';
  const copy = autoRefreshCopy(state, status.failures);
  indicator.className = `auto-refresh is-${state}`;
  indicator.dataset.arrivalRefreshStatus = state;
  indicator.setAttribute('aria-label', copy);
  indicator.title = copy;
}

function stopArrivalAutoRefresh() {
  arrivalRefreshGeneration += 1;
  arrivalRefreshScheduler?.stop();
  arrivalRefreshScheduler = null;
  nearbyCardVisibilityTracker?.disconnect();
  nearbyCardVisibilityTracker = null;
}

async function startArrivalAutoRefresh(task, indicator) {
  const generation = arrivalRefreshGeneration;
  try {
    const { createArrivalRefreshScheduler } = await import('/arrival-refresh.mjs');
    if (generation !== arrivalRefreshGeneration || !indicator?.isConnected) return;
    arrivalRefreshScheduler = createArrivalRefreshScheduler({
      onState: (status) => updateAutoRefreshIndicator(indicator, status),
    });
    arrivalRefreshScheduler.start(task, { initialSuccessAt: Date.now() });
  } catch (error) {
    updateAutoRefreshIndicator(indicator, { state: 'backoff', failures: 1 });
  }
}

async function startNearbyCardsAutoRefresh(grid, signal, indicator) {
  const generation = arrivalRefreshGeneration;
  try {
    const { createNearbyCardVisibilityTracker } = await import('/nearby-card-visibility.mjs');
    if (generation !== arrivalRefreshGeneration || !grid?.isConnected || signal.aborted) return;
    const tracker = createNearbyCardVisibilityTracker();
    tracker.reconcile(nearbyGridCards(grid));
    nearbyCardVisibilityTracker = tracker;
    await startArrivalAutoRefresh(
      () => refreshVisibleNearbyCards(grid, signal, tracker),
      indicator,
    );
  } catch (error) {
    updateAutoRefreshIndicator(indicator, { state: 'backoff', failures: 1 });
  }
}

function allModesSelected(modes = S.modeFilters) { return modes.size === VALID_MODES.size; }
function modeSelected(mode, modes = S.modeFilters) { return modes.has(mode); }
function saveModeFilters(modes) {
  const next = new Set([...modes].filter((mode) => VALID_MODES.has(mode)));
  S.modeFilters = next.size ? next : new Set(VALID_MODES);
  S.filter = S.modeFilters.size === 1 ? [...S.modeFilters][0] : 'todos';
  storageSet(MODE_FILTER_KEY, JSON.stringify([...S.modeFilters]));
  storageSet('anden.filter', S.filter);
}
function toggleModeFilter(mode) {
  if (!VALID_MODES.has(mode)) return;
  const next = new Set(S.modeFilters);
  if (next.has(mode)) next.delete(mode);
  else next.add(mode);
  saveModeFilters(next);
}
function selectAllModes() { saveModeFilters(new Set(VALID_MODES)); }
function saveBusLineFilters(lines) {
  S.busLineFilters = new Set([...lines].map(String).filter((line) => /^\d{1,4}$/.test(line)).slice(0, 80));
  storageSet(BUS_LINE_FILTER_KEY, JSON.stringify([...S.busLineFilters]));
}
function busLineFilterMatches(row, lines = S.busLineFilters) {
  return row.mode !== 'bondi' || lines.size === 0 || lines.has(String(row.lineGroup || busLineGroup(row.line)));
}

function beginViewLoad() {
  stopArrivalAutoRefresh();
  if (S.viewController) S.viewController.abort();
  S.viewController = new AbortController();
  return S.viewController.signal;
}

function isCurrentViewLoad(signal) {
  return !signal.aborted && S.viewController && S.viewController.signal === signal;
}

let transportSearchCatalog = null;

/* Favoritos (localStorage, multi-modo) */
function favKey(f) { return [f.mode, f.id, f.line || '', f.branch || ''].join(':'); }
function favoriteTargetId(favorite) { return favorite.targetId || favorite.id; }
function isFav(modeOrFavorite, id) {
  if (modeOrFavorite && typeof modeOrFavorite === 'object') {
    const clean = cleanFavorite(modeOrFavorite);
    return Boolean(clean && S.favs.some((favorite) => favKey(favorite) === favKey(clean)));
  }
  const mode = modeOrFavorite;
  const target = String(id);
  return S.favs.some((favorite) => (
    favorite.mode === mode
    && (favorite.id === target || favoriteTargetId(favorite) === target)
  ));
}
function isFavorite(favorite) {
  const clean = cleanFavorite(favorite);
  return Boolean(clean && S.favs.some((stored) => favKey(stored) === favKey(clean)));
}
function saveFavs() { storageSet('anden.favs.v1', JSON.stringify(S.favs)); }
function toggleFav(fav) {
  const clean = cleanFavorite(fav);
  if (!clean) return;
  const exactIndex = S.favs.findIndex((favorite) => favKey(favorite) === favKey(clean));
  const targetMatches = clean.targetId ? [] : S.favs
    .map((favorite, index) => ({ favorite, index }))
    .filter(({ favorite }) => (
      favorite.mode === clean.mode && favoriteTargetId(favorite) === clean.id
    ));
  const action = exactIndex >= 0 || targetMatches.length ? 'remove' : 'add';
  if (exactIndex >= 0) S.favs.splice(exactIndex, 1);
  else if (targetMatches.length) {
    const indexes = new Set(targetMatches.map(({ index }) => index));
    S.favs = S.favs.filter((_, index) => !indexes.has(index));
  } else S.favs.push(clean);
  saveFavs();
  trackAnalytics('favorite_change', { action, transport_type: clean.mode });
  void renderSubteAdvisory();
}

function nearbyFavorite(row) {
  const source = row.favorite || {
    mode: row.mode,
    id: row.id,
    name: row.title,
    lat: row.lat,
    lng: row.lng,
    line: row.line,
  };
  return cleanFavorite({
    ...source,
    id: nearbyCardFavoriteKey(row),
    targetId: source.targetId || source.id || row.id,
    line: row.lineGroup || row.lineId || row.line || source.line,
    branch: row.branch || source.branch,
  });
}

function saveNearbyDirectionFavorites() {
  storageSet(NEARBY_DIRECTION_FAVORITES_KEY, JSON.stringify(S.nearbyDirectionFavs));
}
function isNearbyDirectionFavorite(key) { return S.nearbyDirectionFavs.includes(key); }
function toggleNearbyDirectionFavorite(key) {
  const index = S.nearbyDirectionFavs.indexOf(key);
  if (index >= 0) {
    S.nearbyDirectionFavs.splice(index, 1);
    if (key.startsWith('bondi:')) {
      delete nearbyBusDirectionRegions[key];
      storageSet('anden.nearby-direction-regions.v1', JSON.stringify(nearbyBusDirectionRegions));
    }
  } else {
    S.nearbyDirectionFavs.push(key);
    if (key.startsWith('bondi:')) {
      nearbyBusDirectionRegions[key] = nearbyBusRegion(S.loc);
      storageSet('anden.nearby-direction-regions.v1', JSON.stringify(nearbyBusDirectionRegions));
    }
  }
  saveNearbyDirectionFavorites();
}
function nearbyIdentityPart(value) {
  return encodeURIComponent(String(value ?? '').trim().toLocaleLowerCase('es-AR'));
}
function nearbyCardFavoriteKey(row) {
  if (row.busLineCard) return ['bondi', row.lineGroup, 'line'].map(nearbyIdentityPart).join(':');
  const line = row.lineGroup || row.lineId || row.line || '';
  const branch = row.branch || '';
  const stop = row.favorite?.targetId || row.favorite?.id || row.id;
  return [row.mode, line, branch, 'card', stop].map(nearbyIdentityPart).join(':').slice(0, 320);
}
function nearbyDirectionFavoriteKey(row, arrival) {
  const line = row.lineGroup || row.lineId || row.line || '';
  const branch = arrival.branch || row.branch || '';
  const direction = arrival.routeId || normalize(arrival.dest);
  const stop = arrival.stop?.id || row.favorite?.targetId || row.favorite?.id || row.id;
  return [row.mode, line, branch, direction, stop]
    .map(nearbyIdentityPart)
    .join(':')
    .slice(0, 320);
}
function nearbyRowIsFavorite(row) {
  if (row.busLineCard) return row.busRows.some(nearbyRowIsFavorite)
    || nearbyFavoriteBusLines().has(String(row.lineGroup));
  const favorite = nearbyFavorite(row);
  return Boolean(favorite && isFavorite(favorite))
    || (row.directions || []).some((arrival) => (
      isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(row, arrival))
    ));
}
function saveNearbyDirectionVisibility() {
  storageSet(NEARBY_DIRECTION_VISIBILITY_KEY, JSON.stringify(S.nearbyDirectionVisibility));
}
function nearbyOtherDirectionsExpanded(row) {
  return S.nearbyDirectionVisibility[nearbyCardFavoriteKey(row)] === true;
}
function setNearbyOtherDirectionsExpanded(row, expanded) {
  S.nearbyDirectionVisibility[nearbyCardFavoriteKey(row)] = Boolean(expanded);
  saveNearbyDirectionVisibility();
}
function clearNearbyCardDirectionState(row) {
  const directionKeys = new Set((row.directions || []).map((arrival) => (
    nearbyDirectionFavoriteKey(row, arrival)
  )));
  const remaining = S.nearbyDirectionFavs.filter((key) => !directionKeys.has(key));
  if (remaining.length !== S.nearbyDirectionFavs.length) {
    S.nearbyDirectionFavs = remaining;
    saveNearbyDirectionFavorites();
  }
  const cardKey = nearbyCardFavoriteKey(row);
  if (Object.prototype.hasOwnProperty.call(S.nearbyDirectionVisibility, cardKey)) {
    delete S.nearbyDirectionVisibility[cardKey];
    saveNearbyDirectionVisibility();
  }
}
function orderNearbyRows(rows, favoritePredicate = nearbyRowIsFavorite) {
  return rows
    .map((row, index) => ({ row, index, favorite: favoritePredicate(row) }))
    .sort((a, b) => {
      // Un bloque continuo de colectivos; los otros favoritos conservan prioridad.
      const section = ({ row, favorite }) => row.busLineCard ? 1 : favorite ? 0 : 2;
      return section(a) - section(b) || Number(b.favorite) - Number(a.favorite) || a.index - b.index;
    })
    .map(({ row }) => row);
}
function favoriteActionLabel(on, name) {
  return `${t(on ? 'Quitar de favoritos' : 'Agregar a favoritos')}: ${name}`;
}
function directionFavoriteActionLabel(on, row, arrival) {
  const action = t(on ? 'Quitar este sentido de favoritos' : 'Agregar este sentido a favoritos');
  const branch = row.branchLabel ? `${t('Ramal ')}${row.branchLabel}, ` : '';
  return `${action}: ${branch}${arrival.dest}`;
}

function updateNearbyCardPriority(shell) {
  const priority = shell.dataset.cardFavorite === 'true'
    || Boolean(shell.querySelector('.overview-direction[data-favorite="true"]'));
  shell.dataset.favorite = String(priority);
  shell.classList.toggle('is-favorite', priority);
  const parent = shell.parentElement?.closest('.bus-line-card');
  if (parent) syncNearbyBusLineState(parent);
}
function setNearbyFavoriteState(shell, on, confirm = false) {
  shell.dataset.cardFavorite = String(on);
  const button = $('.nearby-favorite', shell);
  if (button) {
    const label = favoriteActionLabel(on, button.dataset.favoriteName || '');
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.classList.toggle('is-favorite', on);
    if (confirm && on && !reducedMotion()) {
      button.classList.remove('favorite-confirmed');
      void button.offsetWidth;
      button.classList.add('favorite-confirmed');
    }
  }
  updateNearbyCardPriority(shell);
}

function flipReorder(container, elements, compare) {
  if (!container) return;
  const animate = !reducedMotion() && typeof Element.prototype.animate === 'function';
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  const before = animate
    ? new Map(elements.map((element) => [element, element.getBoundingClientRect()]))
    : null;
  elements.sort(compare).forEach((element) => container.appendChild(element));
  focused?.focus({ preventScroll: true });
  if (!animate) return;
  requestAnimationFrame(() => {
    elements.forEach((element) => {
      const first = before.get(element);
      const last = element.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (!dx && !dy) return;
      element.animate([
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: 'translate(0, 0)' },
      ], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  });
}
function reorderNearbyGrid(grid) {
  if (!grid) return;
  flipReorder(grid, nearbyGridCards(grid), (a, b) => {
    const section = (card) => card.classList.contains('bus-line-card') ? 1 : card.dataset.favorite === 'true' ? 0 : 2;
    return section(a) - section(b)
      || Number(b.dataset.favorite === 'true') - Number(a.dataset.favorite === 'true')
      || Number(a.dataset.nearbyOrder) - Number(b.dataset.nearbyOrder);
  });
}
function nearbyGridCards(grid) {
  return [...(grid?.children || [])].filter((child) => child.matches('.overview-card, .row-shell'));
}

function nearbyQuickFilterTerms(row) {
  const directions = (row.directions || []).flatMap((direction) => [
    direction.dest,
    direction.branchLabel,
    direction.short,
  ]);
  const line = row.lineGroup || row.badgeText;
  return [...new Set([
    row.mode,
    row.title,
    row.tag,
    row.badgeText,
    row.lineGroup,
    row.line,
    row.mode === 'bondi' ? row.branch : '',
    row.branchLabel,
    row.lineGroup && row.branchLabel ? `${row.lineGroup}${row.branchLabel}` : '',
    line ? `línea ${line}` : '',
    line ? `${row.tag || row.mode} ${line}` : '',
    row.tag ? `${row.mode} ${row.tag}` : '',
    row.title ? `${row.mode} ${row.title}` : '',
    row.branchLabel ? `ramal ${row.branchLabel}` : '',
    row.favorite?.name,
    row.sub,
    ...directions,
  ].map(normalize).filter(Boolean))].join('|');
}

function setNearbyQuickFilterData(card, row) {
  card.dataset.nearbySearch = nearbyQuickFilterTerms(row);
  if (row.mode === 'bondi') card.dataset.nearbyLine = normalize(row.lineGroup || row.badgeText);
}

function nearbyQuickFilterMatches(card, query = S.nearbyQuickFilter) {
  const key = normalize(query);
  if (!key) return true;
  if (/^\d{1,4}$/.test(key)) {
    return card.dataset.transportMode === 'bondi' && card.dataset.nearbyLine === key;
  }
  return String(card.dataset.nearbySearch || '').includes(key);
}
function reorderNearbyDirections(container) {
  if (!container) return;
  flipReorder(container, [...container.children], (a, b) => (
    Number(b.dataset.favorite === 'true') - Number(a.dataset.favorite === 'true')
    || Number(a.dataset.directionOrder) - Number(b.dataset.directionOrder)
  ));
}

function updateNearbyOnlyFavorites(grid) {
  if (!grid) return 0;
  const cards = nearbyGridCards(grid);
  const matchingCards = cards.filter((card) => nearbyQuickFilterMatches(card));
  const favorites = matchingCards.filter((card) => card.dataset.favorite === 'true');
  const hasStoredFavorites = S.favs.length > 0 || S.nearbyDirectionFavs.length > 0;
  if (!hasStoredFavorites) S.nearbyOnlyFavorites = false;
  cards.forEach((card) => {
    card.hidden = !nearbyQuickFilterMatches(card)
      || (S.nearbyOnlyFavorites && card.dataset.favorite !== 'true');
    card.dataset.refreshEnabled = String(!card.hidden);
    if (card.classList.contains('bus-line-card') && !card.classList.contains('is-expanded')
      && !card.classList.contains('is-favorite')) card.dataset.refreshEnabled = 'false';
  });
  const control = grid.closest('.nearby-list')?.querySelector('.nearby-favorites-filter');
  if (control) {
    const visibleFavorites = favorites.filter((card) => !card.hidden);
    control.hidden = visibleFavorites.length === 0;
    if (visibleFavorites.length) visibleFavorites.at(-1).after(control);
    control.classList.toggle('is-active', S.nearbyOnlyFavorites);
    control.setAttribute('aria-pressed', String(S.nearbyOnlyFavorites));
    control.textContent = t(S.nearbyOnlyFavorites ? 'Mostrar todo' : 'Mostrar solo favoritos');
  }
  const visibleCards = cards.filter((card) => !card.hidden);
  const empty = grid.closest('.nearby-list')?.querySelector('.nearby-favorites-empty');
  if (empty) empty.hidden = Boolean(normalize(S.nearbyQuickFilter))
    || !(S.nearbyOnlyFavorites && favorites.length === 0);
  const quickEmpty = grid.closest('.nearby-list')?.querySelector('.nearby-quick-filter-empty');
  if (quickEmpty) quickEmpty.hidden = !normalize(S.nearbyQuickFilter) || visibleCards.length > 0;
  return visibleCards.length;
}

function nearbyOnlyFavoritesControl(grid) {
  const button = el('button', 'nearby-favorites-filter');
  button.type = 'button';
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    S.nearbyOnlyFavorites = !S.nearbyOnlyFavorites;
    updateNearbyOnlyFavorites(grid);
  });
  return button;
}

function updateNearbyPrimaryArrival(shell, row) {
  const primary = $('.overview-primary-arrival', shell);
  if (!primary) return;
  const open = $('.overview-open', shell);
  const favorites = (row.directions || []).filter((arrival) => (
    isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(row, arrival))
  ));
  const arrival = favorites.length === 1 ? favorites[0] : null;
  primary.hidden = !arrival;
  shell.classList.toggle('has-primary-arrival', Boolean(arrival));
  if (!arrival) {
    open.setAttribute('aria-label', `${row.tag}, ${row.title}. ${overviewMapActionLabel(row.mode)}`);
    return;
  }
  primary.dataset.directionFavoriteKey = nearbyDirectionFavoriteKey(row, arrival);
  primary._arrival = arrival;
  const time = $('time', primary);
  time.textContent = overviewEtaText(arrival.secs);
  time.classList.toggle('no-eta', arrival.secs == null);
  const button = $('.overview-primary-favorite', primary);
  const label = directionFavoriteActionLabel(true, row, arrival);
  button.setAttribute('aria-pressed', 'true');
  button.setAttribute('aria-label', label);
  button.title = label;
  open.setAttribute('aria-label', `${row.title}, hacia ${arrival.dest}, ${overviewEtaText(arrival.secs)}. ${overviewMapActionLabel(row.mode)}`);
}

function updateNearbyDirectionVisibility(shell, row) {
  if (!shell) return;
  const directions = $('.overview-directions', shell);
  const toggle = $('.overview-directions-toggle', shell);
  if (!directions || !toggle) return;
  const items = [...directions.querySelectorAll(':scope > .overview-direction')];
  const favoriteCount = items.filter((item) => item.dataset.favorite === 'true').length;
  const hasPrimaryFavorite = favoriteCount === 1 && row.mode !== 'bondi';
  const expanded = !hasPrimaryFavorite || nearbyOtherDirectionsExpanded(row);
  items.forEach((item) => {
    item.hidden = hasPrimaryFavorite && !expanded;
  });
  const details = $('.overview-stop-details', shell);
  if (details) {
    [...details.children].forEach((detail) => {
      detail.hidden = hasPrimaryFavorite && !expanded;
    });
  }
  toggle.hidden = !hasPrimaryFavorite;
  toggle.setAttribute('aria-expanded', String(expanded));
  const label = t(expanded ? 'Ocultar otros sentidos' : 'Mostrar otros sentidos');
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  toggle.innerHTML = SVG.chevronDown;
  toggle.firstElementChild?.setAttribute('aria-hidden', 'true');
  updateNearbyPrimaryArrival(shell, row);
  updateNearbyCardContext(shell, row);
}

function updateNearbyCardContext(shell, row) {
  const context = $('.overview-context', shell);
  if (!context) return;
  const favoriteDirection = (row.directions || []).find((arrival) => (
    isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(row, arrival))
  ));
  context.textContent = favoriteDirection ? `a ${favoriteDirection.dest}` : row.tag;
  context.classList.toggle('has-destination', Boolean(favoriteDirection));
}

function syncNearbyDirectionFavorites(shell, row) {
  if (!shell) return;
  const directions = $('.overview-directions', shell);
  if (directions) {
    [...directions.children].forEach((item) => {
      item.dispatchEvent(new Event('nearby-direction-favorites-sync'));
    });
    reorderNearbyDirections(directions);
  }
  const details = $('.overview-stop-details', shell);
  if (details) {
    [...details.children].forEach((detail) => {
      detail.dataset.favorite = String(
        isNearbyDirectionFavorite(detail.dataset.directionFavoriteKey),
      );
    });
    reorderNearbyDirections(details);
  }
  updateNearbyCardPriority(shell);
  updateNearbyDirectionVisibility(shell, row);
}

function addNearbyDirectionFavoriteControl(item, row, arrival, directionOrder) {
  const key = nearbyDirectionFavoriteKey(row, arrival);
  const button = el('button', 'overview-direction-favorite');
  button.type = 'button';
  button.innerHTML = SVG.star;
  button.firstElementChild?.setAttribute('aria-hidden', 'true');
  item.dataset.directionFavoriteKey = key;
  item.dataset.directionOrder = String(directionOrder);
  const update = (confirm = false) => {
    const on = isNearbyDirectionFavorite(key);
    const label = directionFavoriteActionLabel(on, row, arrival);
    item.dataset.favorite = String(on);
    item.classList.toggle('is-favorite', on);
    button.classList.toggle('is-favorite', on);
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', label);
    button.title = label;
    if (confirm && on && !reducedMotion()) {
      button.classList.remove('favorite-confirmed');
      void button.offsetWidth;
      button.classList.add('favorite-confirmed');
    }
  };
  update();
  item.addEventListener('nearby-direction-favorites-sync', () => update());
  button.addEventListener('animationend', () => button.classList.remove('favorite-confirmed'));
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const keepFocus = document.activeElement === button;
    toggleNearbyDirectionFavorite(key);
    update(true);
    const directions = item.parentElement;
    const shell = item.closest('.overview-card');
    reorderNearbyDirections(directions);
    const details = $('.overview-stop-details', shell);
    if (details) {
      [...details.children].forEach((detail) => {
        if (detail.dataset.directionFavoriteKey === key) {
          detail.dataset.favorite = item.dataset.favorite;
        }
      });
      reorderNearbyDirections(details);
    }
    updateNearbyCardPriority(shell);
    updateNearbyDirectionVisibility(shell, row);
    if (keepFocus && item.hidden) {
      $('.overview-primary-favorite', shell)?.focus({ preventScroll: true });
    }
    const grid = shell?.closest('.nearby-results .list');
    reorderNearbyGrid(grid);
    updateNearbyOnlyFavorites(grid);
  });
  item.appendChild(button);
}

function addNearbyFavoriteControl(shell, row) {
  if (!Number.isInteger(row.nearbyOrder)) return;
  const favorite = nearbyFavorite(row);
  if (!favorite) return;
  const key = favKey(favorite);
  const button = el('button', 'nearby-favorite');
  button.type = 'button';
  button.dataset.favoriteName = row.title;
  button.innerHTML = SVG.star;
  button.firstElementChild?.setAttribute('aria-hidden', 'true');
  shell.dataset.nearbyCardIdentity = nearbyCardFavoriteKey(row);
  shell.dataset.nearbyFavoriteKey = key;
  shell.dataset.nearbyOrder = String(row.nearbyOrder);
  shell.dataset.transportMode = row.mode;
  shell.appendChild(button);
  setNearbyFavoriteState(shell, isFavorite(favorite));
  button.addEventListener('animationend', () => button.classList.remove('favorite-confirmed'));
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const wasOn = isFavorite(favorite);
    toggleFav(favorite);
    const on = isFavorite(favorite);
    if (wasOn && !on) clearNearbyCardDirectionState(row);
    const grid = shell.closest('.nearby-results .list');
    [...(grid?.querySelectorAll('[data-nearby-favorite-key]') || [])].forEach((card) => {
      if (card.dataset.nearbyFavoriteKey === key) {
        setNearbyFavoriteState(card, on, card === shell);
        if (wasOn && !on) syncNearbyDirectionFavorites(card, row);
      }
    });
    reorderNearbyGrid(grid);
    updateNearbyOnlyFavorites(grid);
  });
}

/* ─────────── Ubicación ─────────── */
let locationWatchId = null;
let locationRefreshTimer = null;
let locationRefreshAnchor = null;

function geolocationProvider() {
  return window.AndenNativeGeolocation || navigator.geolocation;
}

function deviceLocation(position) {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracyM: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : 0,
  };
}

function stopDeviceLocationWatch() {
  const geolocation = geolocationProvider();
  if (locationWatchId != null && geolocation) geolocation.clearWatch(locationWatchId);
  locationWatchId = null;
  clearTimeout(locationRefreshTimer);
  locationRefreshTimer = null;
}

function shouldRefreshForDeviceMovement(anchor, loc) {
  return Boolean(anchor && loc && distM(anchor, loc) >= LOCATION_REFRESH_DISTANCE_M);
}

function refreshForDeviceMovement(loc) {
  if (!locationRefreshAnchor) {
    locationRefreshAnchor = loc;
    return;
  }
  if (!shouldRefreshForDeviceMovement(locationRefreshAnchor, loc)) return;
  locationRefreshAnchor = loc;
  if (document.hidden || !['cerca', 'mapa'].includes(S.view)) return;
  clearTimeout(locationRefreshTimer);
  locationRefreshTimer = setTimeout(() => {
    locationRefreshTimer = null;
    if (!document.hidden && S.locSource === 'gps' && ['cerca', 'mapa'].includes(S.view)) route();
  }, LOCATION_REFRESH_DEBOUNCE_MS);
}

function acceptDeviceLocation(loc, refreshOnMovement = false) {
  S.loc = loc;
  S.locSource = 'gps';
  S.locLabel = 'Ubicación actual del dispositivo';
  S.locUpdatedAt = Date.now();
  S.locationAttempted = true;
  storageRemove(MANUAL_LOCATION_KEY);
  if (refreshOnMovement) refreshForDeviceMovement(loc);
  else locationRefreshAnchor = loc;
}

function startDeviceLocationWatch() {
  stopDeviceLocationWatch();
  const geolocation = geolocationProvider();
  if (!geolocation || S.locSource !== 'gps' || document.hidden) return false;
  locationWatchId = geolocation.watchPosition(
    (position) => acceptDeviceLocation(deviceLocation(position), true),
    () => {},
    DEVICE_LOCATION_OPTIONS,
  );
  return true;
}

function getLocation() {
  return new Promise((resolve) => {
    const geolocation = geolocationProvider();
    if (!geolocation) return resolve(null);
    geolocation.getCurrentPosition(
      (position) => resolve(deviceLocation(position)),
      () => resolve(null),
      DEVICE_LOCATION_OPTIONS,
    );
  });
}
async function useDeviceLocation() {
  const loc = await getLocation();
  S.locationAttempted = true;
  if (!loc) return false;
  acceptDeviceLocation(loc);
  startDeviceLocationWatch();
  trackAnalytics('location_method', { method: 'device' });
  return true;
}
function useManualLocation(result) {
  const lat = Number(result && result.lat), lng = Number(result && result.lng);
  const label = humanizeAddressLabel((result && result.label) || '').slice(0, 220);
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  S.loc = { lat, lng };
  S.locSource = 'manual';
  S.locLabel = label;
  S.locUpdatedAt = Date.now();
  S.locationAttempted = true;
  locationRefreshAnchor = null;
  stopDeviceLocationWatch();
  storageSet(MANUAL_LOCATION_KEY, JSON.stringify({ lat, lng, label }));
  trackAnalytics('location_method', { method: 'manual' });
  return true;
}
async function searchAddress(query, options = {}) {
  const proximity = S.loc && Number.isFinite(S.loc.lat) && Number.isFinite(S.loc.lng)
    ? { lat: S.loc.lat, lng: S.loc.lng } : null;
  const region = addressSearchRegion(proximity);
  const key = addressCacheKey(query, region)
    + (proximity ? `:${proximity.lat.toFixed(2)}:${proximity.lng.toFixed(2)}` : ':ip');
  const now = Date.now();
  const cached = addressSearchCache.get(key);
  if (cached && cached.expires > now) {
    const results = cached.promise ? await cached.promise : cached.results;
    return prepareAddressResults(results, query);
  }
  const promise = apiPost('api/geocode', { query, region, proximity }, options).then((data) => (
    Array.isArray(data.results) ? data.results : []
  ));
  addressSearchCache.set(key, { expires: now + ADDRESS_CACHE_TTL_MS, promise });
  try {
    const results = await promise;
    addressSearchCache.set(key, { expires: Date.now() + ADDRESS_CACHE_TTL_MS, results });
    while (addressSearchCache.size > ADDRESS_CACHE_MAX) addressSearchCache.delete(addressSearchCache.keys().next().value);
    return prepareAddressResults(results, query);
  } catch (error) {
    addressSearchCache.delete(key);
    throw error;
  }
}

async function searchLandmarks(query, options = {}) {
  const key = addressCacheKey(query, 'amba-landmarks');
  const now = Date.now();
  const cached = landmarkSearchCache.get(key);
  if (cached && cached.expires > now) {
    const results = cached.promise ? await cached.promise : cached.results;
    return [...results];
  }
  const region = addressSearchRegion(S.loc);
  const landmarkRequest = ['82', '26'].includes(region)
    ? apiPost('api/landmarks', { query, region }, options)
    : apiPost('api/landmarks', { query }, options);
  const promise = landmarkRequest.then((data) => (
    Array.isArray(data.results) ? data.results : []
  ));
  landmarkSearchCache.set(key, { expires: now + LANDMARK_CACHE_TTL_MS, promise });
  try {
    const results = await promise;
    landmarkSearchCache.set(key, { expires: Date.now() + LANDMARK_CACHE_TTL_MS, results });
    while (landmarkSearchCache.size > LANDMARK_CACHE_MAX) landmarkSearchCache.delete(landmarkSearchCache.keys().next().value);
    return results.sort(addressResultComparator(S.loc)).slice(0, 8);
  } catch (error) {
    landmarkSearchCache.delete(key);
    throw error;
  }
}

function transportDestinationCatalog() {
  if (transportDestinationCatalogCache) return transportDestinationCatalogCache;
  const catalog = [];
  const seen = new Set();
  for (const station of S.trainDestinationCat) {
    const line = trainLine(station.gerenciaId);
    const key = `tren|${normalize(station.nombre)}|${line.name}|${Number(station.lat).toFixed(5)}|${Number(station.lng).toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    catalog.push({
      label: `Estación ${station.nombre} · Tren ${line.name}`,
      name: station.nombre,
      context: `Estación · Tren ${line.name}`,
      aliases: [`Estación ${station.nombre}`, `Tren ${line.name} ${station.nombre}`, `Ferrocarril ${line.name} ${station.nombre}`],
      lat: Number(station.lat), lng: Number(station.lng),
      provider: 'Datos oficiales de transporte', category: 'train_station', transportMode: 'tren',
      badge: line.code, color: line.color, approximate: false,
    });
  }
  for (const station of S.subteCat) {
    if (subteOperationalStatus(station.name, station.line)?.usable === false) continue;
    const line = subteLine(station.line);
    const key = `subte|${normalize(station.name)}|${station.line}|${Number(station.lat).toFixed(5)}|${Number(station.lng).toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    catalog.push({
      label: `Estación ${station.name} · Subte ${line.letra}`,
      name: station.name,
      context: `Estación · Subte ${line.letra}`,
      aliases: [...(station.aliases || []), `Estación ${station.name}`, `Subte ${line.letra} ${station.name}`, `Línea ${line.letra} ${station.name}`],
      lat: Number(station.lat), lng: Number(station.lng),
      provider: 'Datos oficiales de transporte', category: 'subway_station', transportMode: 'subte',
      badge: line.letra, color: line.color, approximate: false,
    });
  }
  transportDestinationCatalogCache = catalog;
  return catalog;
}

function searchTransportDestinations(query) {
  const search = window.AndenTransportDestinations;
  if (!search) return [];
  return search.rank(transportDestinationCatalog(), query, S.loc, 5);
}

function mergeDestinationResults(localResults, remoteResults) {
  const allowedRemote = (remoteResults || []).filter((result) => {
    if (!/station|subway|metro|halt|stop|public.transport/i.test(String(result.category || ''))) return true;
    const label = normalize(`${result.name || ''} ${result.label || ''}`);
    return !S.subteCat.some((station) => {
      const status = subteOperationalStatus(station.name, station.line);
      if (status?.usable !== false) return false;
      const named = [station.name, ...(station.aliases || [])].some((alias) => label.includes(normalize(alias)));
      return named && Number.isFinite(Number(result.lat)) && Number.isFinite(Number(result.lng))
        && distM(station, result) <= 160;
    });
  });
  return window.AndenTransportDestinations?.merge(localResults, allowedRemote, 8)
    || [...(localResults || []), ...allowedRemote].slice(0, 8);
}

function explicitTransportDestinationQuery(query) {
  return Boolean(window.AndenTransportDestinations?.hasTransportIntent(query));
}

async function calculateRoutes(destination) {
  if (!S.loc || !destination) return false;
  if (S.routeRequestController) S.routeRequestController.abort();
  const controller = new AbortController();
  let didTimeout = false;
  const timeoutID = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, ROUTE_REQUEST_TIMEOUT_MS);
  S.routeRequestController = controller;
  const destinationLabel = destination.provider === 'Datos oficiales de transporte'
    ? String(destination.label || '').trim()
    : humanizeAddressLabel(destination.label || '');
  S.routeDestination = {
    label: destinationLabel.slice(0, 220),
    lat: Number(destination.lat),
    lng: Number(destination.lng),
  };
  S.routeData = null;
  S.routeError = null;
  go('ruta');
  try {
    S.routeData = await apiPost('api/routes', {
      origin: S.loc,
      destination: { lat: S.routeDestination.lat, lng: S.routeDestination.lng },
      destinationLabel: S.routeDestination.label,
    }, { signal: controller.signal });
    if (S.routeData?.busRealtime) applyBusRealtimeStatus(S.routeData.busRealtime, { dataPlane: true });
    trackAnalytics('route_calculation', { result: 'success' });
  } catch (error) {
    if (error.name === 'AbortError' && !didTimeout) return false;
    S.routeError = didTimeout ? 'timeout' : 'network';
    trackAnalytics('route_calculation', { result: 'error' });
  } finally {
    clearTimeout(timeoutID);
    if (S.routeRequestController === controller) S.routeRequestController = null;
  }
  if (S.view === 'ruta') {
    renderRouteResults();
    void renderSubteAdvisory();
  }
  return Boolean(S.routeData);
}

function destinationResultSecondary(result) {
  if (result.provider === 'Datos oficiales de transporte') return result.context;
  if (result.provider === 'OpenStreetMap Nominatim') {
    return [result.context, 'OpenStreetMap'].filter(Boolean).join(' · ');
  }
  return addressPlaceLabel(result, ', ');
}

function destinationResultPrimary(result) {
  const value = result.name || result.street || result.label;
  return result.provider === 'Datos oficiales de transporte' ? String(value || '') : humanizeAddressLabel(value);
}

function destinationResultLabel(result) {
  return result.provider === 'Datos oficiales de transporte'
    ? String(result.label || '')
    : humanizeAddressLabel(result.label);
}

function openDestinationMapDialog() {
  if (!S.loc || $('.destination-map-dialog')) return;
  const dialog = el('dialog', 'destination-map-dialog');
  dialog.setAttribute('aria-labelledby', 'destinationMapTitle');
  dialog.setAttribute('aria-describedby', 'destinationMapHelp');
  const panel = el('div', 'destination-map-panel');
  const head = el('div', 'destination-map-head');
  const titles = el('div');
  titles.appendChild(textEl('div', 'destination-map-kicker', 'DESTINO EN EL MAPA'));
  const title = textEl('h2', null, 'Marcá el punto exacto');
  title.id = 'destinationMapTitle';
  titles.appendChild(title);
  const close = textEl('button', 'destination-map-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Cerrar mapa de destino');
  close.onclick = () => dialog.close();
  head.appendChild(titles); head.appendChild(close); panel.appendChild(head);

  const help = textEl('p', 'destination-map-help', 'Tocá el mapa o arrastrá el pin. También podés usar los botones.');
  help.id = 'destinationMapHelp';
  panel.appendChild(help);
  const mapNode = el('div', 'destination-map-canvas');
  mapNode.tabIndex = 0;
  mapNode.setAttribute('role', 'application');
  mapNode.setAttribute('aria-label', 'Mapa para elegir destino. Tocá un punto o usá los botones de movimiento.');
  panel.appendChild(mapNode);

  const controls = el('div', 'destination-map-controls');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Mover el pin');
  const nudge = (label, symbol, latDelta, lngDelta) => {
    const button = textEl('button', 'destination-map-nudge', symbol);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.dataset.latDelta = String(latDelta);
    button.dataset.lngDelta = String(lngDelta);
    controls.appendChild(button);
    return button;
  };
  const north = nudge('Mover pin al norte', '↑', 0.00025, 0);
  const west = nudge('Mover pin al oeste', '←', 0, -0.0003);
  const east = nudge('Mover pin al este', '→', 0, 0.0003);
  const south = nudge('Mover pin al sur', '↓', -0.00025, 0);
  north.classList.add('north'); west.classList.add('west'); east.classList.add('east'); south.classList.add('south');
  panel.appendChild(controls);

  const status = textEl('p', 'destination-map-status', 'Todavía falta elegir el destino.');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  panel.appendChild(status);
  const actions = el('div', 'destination-map-actions');
  const cancel = textEl('button', 'destination-map-cancel', 'Cancelar');
  cancel.type = 'button'; cancel.onclick = () => dialog.close();
  const confirm = textEl('button', 'destination-map-confirm', 'Confirmar destino');
  confirm.type = 'button'; confirm.disabled = true;
  actions.appendChild(cancel); actions.appendChild(confirm); panel.appendChild(actions);
  dialog.appendChild(panel);
  document.body.appendChild(dialog);
  dialog.showModal();

  const map = L.map(mapNode, {
    zoomControl: false,
    attributionControl: true,
    inertia: !reducedMotion(),
    zoomAnimation: !reducedMotion(),
    markerZoomAnimation: !reducedMotion(),
  }).setView([S.loc.lat, S.loc.lng], 15);
  addAccessibleZoomControl(map);
  basemapLayer().addTo(map);
  mapNode.insertAdjacentElement('afterend', mapProviderSwitch(map));
  L.marker([S.loc.lat, S.loc.lng], { icon: userDivIcon(), interactive: false, keyboard: false }).addTo(map);
  let point = { lat: S.loc.lat, lng: S.loc.lng };
  let chosen = false;
  const marker = L.marker([point.lat, point.lng], {
    icon: stopDivIcon('#D14A3A'),
    draggable: true,
    autoPan: true,
    keyboard: true,
    title: 'Destino. Arrastrá para mover.',
    alt: 'Pin movible del destino',
    opacity: 0.72,
  }).addTo(map);

  function setPoint(lat, lng, announce = true) {
    point = {
      lat: Math.max(-35.5, Math.min(-33.7, Number(lat))),
      lng: Math.max(-59.5, Math.min(-57.5, Number(lng))),
    };
    marker.setLatLng([point.lat, point.lng]);
    marker.setOpacity(1);
    chosen = true;
    confirm.disabled = false;
    if (announce) status.textContent = 'Destino marcado. Podés moverlo o confirmarlo.';
  }
  map.on('click', (event) => setPoint(event.latlng.lat, event.latlng.lng));
  marker.on('dragend', () => {
    const next = marker.getLatLng();
    setPoint(next.lat, next.lng);
  });
  controls.querySelectorAll('button').forEach((button) => {
    button.onclick = () => {
      setPoint(point.lat + Number(button.dataset.latDelta), point.lng + Number(button.dataset.lngDelta));
      map.panInside([point.lat, point.lng], { padding: [48, 48] });
    };
  });
  confirm.onclick = () => {
    if (!chosen) return;
    const destination = { label: 'Destino elegido en el mapa', lat: point.lat, lng: point.lng };
    dialog.close();
    requestAnimationFrame(() => calculateRoutes(destination));
  };
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    map.remove();
    dialog.remove();
  }, { once: true });
  requestAnimationFrame(() => {
    map.invalidateSize();
    mapNode.focus({ preventScroll: true });
  });
}

function destinationPlanner(viewSignal, config = {}) {
  const section = el('section', 'route-launcher');
  if (config.showHeading !== false) {
    const heading = el('div', 'route-launcher-heading');
    const icon = el('span', 'route-launcher-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="6" cy="18" r="2.5"/><path d="M8.5 18H13a5 5 0 0 0 5-5V8"/><path d="m15 10 3-3 3 3"/><circle cx="6" cy="6" r="2.5"/><path d="M6 8.5V15"/></svg>';
    const copy = el('span', 'route-launcher-copy');
    copy.appendChild(textEl('strong', null, 'Cómo llegar'));
    copy.appendChild(textEl('small', null, 'Te decimos qué tomar y cuándo viene.'));
    const beta = textEl('span', 'route-beta', 'BETA');
    heading.appendChild(icon); heading.appendChild(copy); heading.appendChild(beta);
    section.appendChild(heading);
  }

  const form = el('form', 'route-search');
  const field = el('div', 'route-search-field');
  const input = el('input', 'route-search-input');
  input.type = 'search';
  input.autocomplete = 'street-address';
  input.placeholder = '¿A dónde vas?';
  input.setAttribute('aria-label', 'Destino');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'routeDestinationSuggestions');
  input.disabled = !S.loc;
  const submit = el('button', 'route-search-submit', '→');
  submit.type = 'submit';
  submit.disabled = true;
  submit.setAttribute('aria-label', 'Calcular recorrido');
  field.appendChild(input); field.appendChild(submit); form.appendChild(field);
  const options = el('div', 'route-search-options');
  const mapChoice = textEl('button', 'route-search-map', 'Elegir tocando el mapa');
  mapChoice.type = 'button';
  mapChoice.disabled = !S.loc;
  mapChoice.onclick = openDestinationMapDialog;
  const landmarkChoice = textEl('button', 'route-search-landmarks', 'Buscar lugares en OpenStreetMap');
  landmarkChoice.type = 'button';
  landmarkChoice.hidden = true;
  options.appendChild(mapChoice); options.appendChild(landmarkChoice); form.appendChild(options);
  const feedback = textEl('p', 'route-search-feedback', S.loc ? '' : 'Primero elegí tu ubicación o una dirección.');
  const suggestions = el('ul', 'route-suggestions');
  suggestions.id = 'routeDestinationSuggestions';
  suggestions.hidden = true;
  suggestions.setAttribute('role', 'listbox');
  suggestions.setAttribute('aria-label', 'Resultados de destinos');
  form.appendChild(feedback); form.appendChild(suggestions); section.appendChild(form);
  section.appendChild(textEl('p', 'route-provider-note', 'Estaciones: datos oficiales. Direcciones: Georef. Otros lugares: OpenStreetMap.'));

  let results = [];
  let selected = null;
  let timer = null;
  let request = 0;
  let activeIndex = -1;
  let searchController = null;
  viewSignal.addEventListener('abort', () => {
    if (searchController) searchController.abort();
  }, { once: true });

  function choose(result) {
    selected = result;
    input.value = destinationResultLabel(result);
    input.removeAttribute('aria-activedescendant');
    submit.disabled = false;
    suggestions.hidden = true;
    feedback.textContent = 'Destino listo. Confirmá con la flecha.';
  }

  function render() {
    suggestions.innerHTML = '';
    results.forEach((result, index) => {
      const option = el('li', 'route-suggestion');
      option.id = `routeDestinationOption${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === activeIndex));
      option.tabIndex = -1;
      if (result.transportMode) {
        const primary = el('span', 'route-suggestion-primary');
        const badge = textEl('span', 'route-suggestion-badge', result.badge || (result.transportMode === 'tren' ? 'T' : 'S'));
        badge.setAttribute('aria-hidden', 'true');
        badge.style.setProperty('--destination-color', result.color || BRAND);
        primary.appendChild(badge);
        primary.appendChild(textEl('strong', null, destinationResultPrimary(result)));
        option.appendChild(primary);
      } else {
        option.appendChild(textEl('strong', null, destinationResultPrimary(result)));
      }
      const secondary = destinationResultSecondary(result);
      option.appendChild(textEl('small', null, result.provider === 'Datos oficiales de transporte' ? secondary : humanizeAddressLabel(secondary)));
      option.onmousedown = (event) => event.preventDefault();
      option.onclick = () => choose(result);
      option.onmousemove = () => {
        activeIndex = index;
        [...suggestions.children].forEach((child, childIndex) => child.setAttribute('aria-selected', String(childIndex === activeIndex)));
        input.setAttribute('aria-activedescendant', `routeDestinationOption${activeIndex}`);
      };
      suggestions.appendChild(option);
    });
    suggestions.hidden = !results.length;
    if (activeIndex >= 0 && results[activeIndex]) input.setAttribute('aria-activedescendant', `routeDestinationOption${activeIndex}`);
    else input.removeAttribute('aria-activedescendant');
  }

  async function search() {
    const query = input.value.trim();
    selected = null;
    submit.disabled = true;
    if (query.length < 3) {
      results = []; render(); landmarkChoice.hidden = true; feedback.textContent = query ? 'Escribí al menos tres caracteres.' : ''; return;
    }
    const current = ++request;
    if (searchController) searchController.abort();
    searchController = new AbortController();
    feedback.textContent = 'Buscando destinos…';
    await loadCatalogs();
    if (current !== request) return;
    const localResults = searchTransportDestinations(query);
    results = localResults;
    activeIndex = -1;
    render();
    landmarkChoice.hidden = false;
    if (explicitTransportDestinationQuery(query) && localResults.length) {
      feedback.textContent = 'Elegí una estación.';
      return;
    }
    try {
      const found = await searchAddress(query, { signal: searchController.signal });
      if (current !== request) return;
      results = mergeDestinationResults(localResults, found);
      activeIndex = -1;
      render();
      landmarkChoice.hidden = false;
      feedback.textContent = results.length ? 'Elegí un destino o buscá otro lugar.' : 'No encontramos ese destino. Podés buscar lugares.';
    } catch (error) {
      if (current !== request) return;
      if (error.name === 'AbortError') return;
      results = localResults; render(); landmarkChoice.hidden = false;
      feedback.textContent = results.length ? 'Elegí una estación.' : 'No pudimos buscar direcciones. Podés buscar lugares.';
    }
  }

  landmarkChoice.onclick = async () => {
    const query = input.value.trim();
    if (query.length < 3) { feedback.textContent = 'Escribí al menos tres caracteres.'; return; }
    selected = null;
    submit.disabled = true;
    landmarkChoice.disabled = true;
    feedback.textContent = 'Buscando lugares en OpenStreetMap…';
    const current = ++request;
    if (searchController) searchController.abort();
    searchController = new AbortController();
    try {
      await loadCatalogs();
      const localResults = searchTransportDestinations(query);
      const landmarkResults = await searchLandmarks(query, { signal: searchController.signal });
      if (current !== request) return;
      results = mergeDestinationResults(localResults, landmarkResults);
      activeIndex = -1;
      render();
      feedback.textContent = results.length ? 'Elegí un lugar. La búsqueda fue explícita.' : 'No encontramos ese lugar en el AMBA.';
    } catch (error) {
      if (current !== request || error.name === 'AbortError') return;
      results = []; render(); feedback.textContent = 'OpenStreetMap no respondió. Probá con el mapa.';
    } finally {
      if (current === request) landmarkChoice.disabled = false;
    }
  };

  input.oninput = () => { landmarkChoice.hidden = true; clearTimeout(timer); timer = setTimeout(search, 280); };
  input.onkeydown = (event) => {
    if (!results.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex = (activeIndex + delta + results.length) % results.length;
      render();
      return;
    }
    if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault(); choose(results[activeIndex]); return;
    }
    if (event.key === 'Escape') { suggestions.hidden = true; input.removeAttribute('aria-activedescendant'); }
  };
  input.onfocus = () => { if (results.length) suggestions.hidden = false; };
  input.onblur = () => { setTimeout(() => { suggestions.hidden = true; }, 120); };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!selected) {
      if (results.length === 1) choose(results[0]);
      else { feedback.textContent = 'Elegí una sugerencia para continuar.'; return; }
    }
    submit.disabled = true;
    submit.textContent = '…';
    await calculateRoutes(selected);
  };
  return section;
}

function locationBar() {
  const bar = el('div', 'location-bar');
  const namedLocation = S.locSource === 'manual' || S.locSource === 'preview';
  const pin = el('span', 'location-pin', namedLocation ? '⌂' : '●');
  pin.setAttribute('aria-hidden', 'true');
  const copy = el('div', 'location-copy');
  const label = el('span');
  label.textContent = namedLocation ? S.locLabel : 'Ubicación aproximada';
  copy.appendChild(label);
  const actions = el('div', 'location-actions');
  const change = el('button', 'location-change location-change-secondary', 'Cambiar');
  change.type = 'button';
  change.onclick = openLocationDialog;
  bar.appendChild(pin);
  bar.appendChild(copy);
  actions.appendChild(change);
  bar.appendChild(actions);
  return bar;
}

function locationUnavailableState() {
  const state = el('div', 'state location-state');
  state.appendChild(el('div', 'location-state-icon', SVG.near));
  state.appendChild(el('div', 'big', 'Elegí desde dónde buscar'));
  state.appendChild(el('p', null, 'Podés escribir una dirección sin habilitar la ubicación.'));
  const actions = el('div', 'location-state-actions');
  const manual = el('button', 'cta', 'Ingresar dirección');
  manual.type = 'button';
  manual.onclick = openLocationDialog;
  const gps = el('button', 'cta cta-secondary', 'Reintentar ubicación');
  gps.type = 'button';
  gps.onclick = async () => {
    gps.disabled = true;
    gps.textContent = 'Buscando…';
    if (await useDeviceLocation()) return route();
    gps.disabled = false;
    gps.textContent = 'Reintentar ubicación';
  };
  actions.appendChild(manual);
  actions.appendChild(gps);
  state.appendChild(actions);
  return state;
}

function openLocationDialog() {
  if ($('.location-dialog')) return;
  const dialog = el('dialog', 'location-dialog');
  dialog.setAttribute('aria-labelledby', 'locationDialogTitle');
  const panel = el('div', 'location-dialog-panel');
  const head = el('div', 'location-dialog-head');
  const titles = el('div');
  titles.appendChild(el('div', 'location-dialog-kicker', 'UBICACIÓN'));
  const title = el('h2', null, '¿Desde dónde querés buscar?');
  title.id = 'locationDialogTitle';
  titles.appendChild(title);
  const close = el('button', 'location-dialog-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Cerrar');
  close.onclick = () => dialog.close();
  head.appendChild(titles);
  head.appendChild(close);
  panel.appendChild(head);

  const gps = el('button', 'location-gps');
  gps.type = 'button';
  gps.appendChild(el('span', 'location-gps-icon', SVG.near));
  const gpsCopy = el('span', 'location-gps-copy');
  gpsCopy.appendChild(el('strong', null, 'Usar mi ubicación actual'));
  gpsCopy.appendChild(el('small', null, 'El navegador volverá a pedirte permiso.'));
  gps.appendChild(gpsCopy);
  const gpsError = el('p', 'location-form-error');
  gpsError.setAttribute('aria-live', 'polite');
  gps.onclick = async () => {
    gps.disabled = true;
    gpsCopy.querySelector('strong').textContent = 'Buscando ubicación…';
    if (await useDeviceLocation()) {
      dialog.close();
      return route();
    }
    gps.disabled = false;
    gpsCopy.querySelector('strong').textContent = 'Usar mi ubicación actual';
    gpsError.textContent = 'No pudimos acceder. Podés elegir una dirección abajo.';
  };
  panel.appendChild(gps);
  panel.appendChild(gpsError);

  const divider = el('div', 'location-divider');
  divider.appendChild(el('span', null, 'o escribí una dirección'));
  panel.appendChild(divider);

  const form = el('form', 'location-form');
  const addressLabel = el('label', null, 'Dirección');
  const address = el('input', 'location-input');
  address.type = 'text';
  address.name = 'query';
  address.id = 'locationAddressInput';
  address.placeholder = 'Ejemplo: Av. Corrientes 1234, CABA';
  address.autocomplete = 'off';
  address.maxLength = 160;
  address.spellcheck = false;
  address.setAttribute('role', 'combobox');
  address.setAttribute('aria-autocomplete', 'list');
  address.setAttribute('aria-haspopup', 'listbox');
  address.setAttribute('aria-expanded', 'false');
  address.setAttribute('aria-controls', 'locationAddressSuggestions');
  addressLabel.appendChild(address);
  const feedback = el('p', 'location-form-feedback');
  feedback.setAttribute('aria-live', 'polite');
  const results = el('ul', 'location-results');
  results.id = 'locationAddressSuggestions';
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', 'Sugerencias de dirección');
  results.hidden = true;

  form.appendChild(addressLabel);
  form.appendChild(feedback);
  form.appendChild(results);
  let matches = [];
  let activeIndex = -1;
  let requestId = 0;
  let debounceTimer = null;
  let searchController = null;

  function closeSuggestions() {
    activeIndex = -1;
    results.hidden = true;
    address.setAttribute('aria-expanded', 'false');
    address.removeAttribute('aria-activedescendant');
  }
  function renderSuggestions() {
    results.replaceChildren();
    matches.forEach((match, index) => {
      const option = el('li', 'location-result');
      option.id = `locationAddressOption${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === activeIndex));
      option.tabIndex = -1;
      const street = el('span', 'location-result-street');
      street.textContent = humanizeAddressLabel(match.street || match.label);
      const place = el('span', 'location-result-place');
      place.textContent = humanizeAddressLabel(addressPlaceLabel(match, ' · '));
      option.appendChild(street);
      if (place.textContent) option.appendChild(place);
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => chooseSuggestion(index));
      results.appendChild(option);
    });
    results.hidden = matches.length === 0;
    address.setAttribute('aria-expanded', String(matches.length > 0));
    if (activeIndex >= 0) address.setAttribute('aria-activedescendant', `locationAddressOption${activeIndex}`);
    else address.removeAttribute('aria-activedescendant');
  }
  function setActive(index) {
    if (!matches.length) return;
    activeIndex = Math.max(0, Math.min(index, matches.length - 1));
    renderSuggestions();
    const option = document.getElementById(`locationAddressOption${activeIndex}`);
    if (option) option.scrollIntoView({ block: 'nearest' });
  }
  function chooseSuggestion(index) {
    const match = matches[index];
    if (!match || !useManualLocation(match)) return;
    address.value = humanizeAddressLabel(match.label);
    dialog.close();
    route();
  }
  async function loadSuggestions() {
    const query = address.value.trim();
    const currentRequest = ++requestId;
    matches = [];
    closeSuggestions();
    if (query.length < 3) {
      feedback.textContent = query ? 'Escribí al menos tres caracteres.' : '';
      return;
    }
    feedback.textContent = 'Buscando direcciones…';
    if (searchController) searchController.abort();
    searchController = new AbortController();
    try {
      const next = await searchAddress(query, { signal: searchController.signal });
      if (currentRequest !== requestId) return;
      matches = next;
      feedback.textContent = matches.length ? 'Elegí una sugerencia.' : 'No encontramos esa dirección en el AMBA.';
      renderSuggestions();
    } catch (e) {
      if (currentRequest !== requestId) return;
      if (e.name === 'AbortError') return;
      feedback.textContent = 'No pudimos buscar ahora. Probá nuevamente.';
    }
  }
  address.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    if (searchController) searchController.abort();
    debounceTimer = setTimeout(loadSuggestions, 300);
  });
  address.addEventListener('focus', () => {
    if (matches.length) renderSuggestions();
  });
  address.addEventListener('blur', closeSuggestions);
  address.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(activeIndex < matches.length - 1 ? activeIndex + 1 : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex > 0 ? activeIndex - 1 : matches.length - 1);
    } else if (event.key === 'Enter') {
      if (!matches.length || results.hidden) return;
      event.preventDefault();
      chooseSuggestion(activeIndex < 0 ? 0 : activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeSuggestions();
    }
  });
  form.onsubmit = (event) => event.preventDefault();
  panel.appendChild(form);
  panel.appendChild(el('p', 'location-provider', 'Las sugerencias usan Georef Argentina, un servicio público nacional. No usamos Google Maps ni guardamos búsquedas en Andén.'));
  dialog.appendChild(panel);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    clearTimeout(debounceTimer);
    if (searchController) searchController.abort();
    dialog.remove();
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  setTimeout(() => address.focus(), 50);
}

/* ─────────── Ajustes de Cercanía ─────────── */
function nearbySettingsSummary() {
  const radius = distValueText(nearbyRadiusM());
  const alternatives = nearbyAlternatives();
  return `${radius} · ${alternatives === 1 ? 'la más cercana por línea' : `hasta ${alternatives} por línea`}`;
}
function nearbyResultsRule() {
  const alternatives = nearbyAlternatives();
  return alternatives === 1 ? 'Mostramos la opción más cercana por línea.' : `Mostramos hasta ${alternatives} opciones por línea.`;
}
function settingsOption(select, value, text, selected) {
  const option = document.createElement('option');
  option.value = String(value);
  option.textContent = text;
  option.selected = selected;
  select.appendChild(option);
}

const GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.alandaitch.anden';
const APP_STORE_URL = 'https://apps.apple.com/ar/app/and%C3%A9n-argentina/id6808036034';

function googlePlayLink(className, label = 'Descargar en Google Play') {
  const link = textEl('a', className, t(label));
  link.href = GOOGLE_PLAY_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', t('Descargar Andén en Google Play'));
  link.addEventListener('click', () => trackAnalytics('google_play_open'));
  return link;
}
function appStoreLink(className, label = 'Descargar en App Store') {
  const link = textEl('a', className, t(label));
  link.href = APP_STORE_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', t('Descargar Andén en App Store'));
  link.addEventListener('click', () => trackAnalytics('app_store_open'));
  return link;
}
function nativeStoreLinks(platform, className, iosLabel = 'Descargar en App Store', androidLabel = 'Descargar en Google Play') {
  const links = [];
  if (platform !== 'android') links.push(appStoreLink(className, iosLabel));
  if (platform !== 'ios') links.push(googlePlayLink(className, androidLabel));
  return links;
}

function openSettingsDialog() {
  if ($('.settings-dialog')) return;
  const dialog = el('dialog', 'settings-dialog');
  dialog.setAttribute('aria-labelledby', 'settingsDialogTitle');
  const panel = el('form', 'settings-dialog-panel');
  panel.method = 'dialog';
  const head = el('div', 'settings-dialog-head');
  const copy = el('div');
  copy.appendChild(el('div', 'settings-dialog-kicker', 'AJUSTES DE CERCA'));
  const title = el('h2', null, 'Mostrá solamente lo útil');
  title.id = 'settingsDialogTitle';
  copy.appendChild(title);
  copy.appendChild(el('p', null, 'Tus preferencias quedan guardadas en este dispositivo.'));
  const close = el('button', 'settings-dialog-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Cerrar ajustes');
  close.onclick = () => dialog.close();
  head.appendChild(copy);
  head.appendChild(close);
  panel.appendChild(head);

  const languageField = el('label', 'settings-field');
  languageField.appendChild(el('span', 'settings-field-label', 'Idioma'));
  const language = document.createElement('select');
  language.name = 'language';
  language.className = 'settings-select language-select';
  language.setAttribute('aria-describedby', 'languageSettingsHelp');
  [
    { value: 'es', label: 'Español' },
    { value: 'en', label: 'English' },
    { value: 'pt', label: 'Português' },
  ].forEach((choice) => settingsOption(language, choice.value, choice.label, choice.value === (window.AndenI18n?.locale || 'es')));
  const languageHelp = el('small', null, 'Elegí el idioma de Andén.');
  languageHelp.id = 'languageSettingsHelp';
  languageField.appendChild(language);
  languageField.appendChild(languageHelp);
  language.addEventListener('change', () => {
    const i18n = window.AndenI18n;
    if (i18n?.navigateLanguage) i18n.navigateLanguage(language.value);
  });
  panel.appendChild(languageField);

  const scope = el('label', 'settings-field');
  scope.appendChild(el('span', 'settings-field-label', 'Radio de búsqueda'));
  const radius = document.createElement('select');
  radius.name = 'radiusM';
  radius.className = 'settings-select';
  NEARBY_RADIUS_OPTIONS.forEach((value) => settingsOption(radius, value, `${distValueText(value)} alrededor tuyo`, value === nearbyRadiusM()));
  scope.appendChild(radius);
  scope.appendChild(el('small', null, 'El valor inicial es 1 km. Menos radio evita opciones lejanas.'));
  panel.appendChild(scope);

  const results = el('label', 'settings-field');
  results.appendChild(el('span', 'settings-field-label', 'Alternativas por línea'));
  const alternatives = document.createElement('select');
  alternatives.name = 'alternativesPerLine';
  alternatives.className = 'settings-select';
  NEARBY_ALTERNATIVE_OPTIONS.forEach((value) => settingsOption(alternatives, value, value === 1 ? 'Solo la más cercana' : `Hasta ${value} estaciones o paradas`, value === nearbyAlternatives()));
  results.appendChild(alternatives);
  results.appendChild(el('small', null, 'Subte, tren y colectivo agrupan por línea.'));
  panel.appendChild(results);

  const analyticsField = el('div', 'settings-field');
  analyticsField.appendChild(el('span', 'settings-field-label', 'Conteo de uso'));
  const analyticsControl = el('label', 'settings-analytics-control');
  const analyticsCopy = el('span', 'settings-analytics-copy');
  analyticsCopy.appendChild(el('strong', null, 'Ayudanos a mejorar Andén'));
  analyticsCopy.appendChild(el('small', null, 'Cuenta visitas y categorías generales. Nunca enviamos ubicaciones ni búsquedas.'));
  const analyticsEnabled = document.createElement('input');
  analyticsEnabled.type = 'checkbox';
  analyticsEnabled.name = 'analyticsEnabled';
  analyticsEnabled.checked = !window.AndenAnalytics?.isOptedOut?.();
  analyticsEnabled.setAttribute('role', 'switch');
  analyticsEnabled.setAttribute('aria-label', 'Permitir conteo anónimo de uso');
  analyticsControl.appendChild(analyticsCopy);
  analyticsControl.appendChild(analyticsEnabled);
  analyticsField.appendChild(analyticsControl);
  const privacyLink = textEl('a', 'settings-privacy-link', 'Ver privacidad y seguridad');
  const locale = window.AndenI18n?.locale || 'es';
  privacyLink.href = locale === 'en' ? '/en/privacy.html' : locale === 'pt' ? '/pt/privacy.html' : '/privacy.html';
  analyticsField.appendChild(privacyLink);
  panel.appendChild(analyticsField);

  const linesHref = locale === 'en' ? '/en/lines/' : locale === 'pt' ? '/pt/linhas/' : '/lineas/';
  const linesLink = textEl('a', 'settings-lines-link', t('Líneas'));
  linesLink.href = linesHref;
  panel.appendChild(linesLink);

  nativeStoreLinks(installPlatform(), 'settings-store-link').forEach((link) => panel.appendChild(link));

  const bikeNote = el('div', 'settings-bike-note');
  bikeNote.appendChild(el('strong', null, 'EcoBici es especial'));
  bikeNote.appendChild(el('span', null, 'Si falta una bici o un anclaje, sumamos la alternativa útil más cercana.'));
  panel.appendChild(bikeNote);

  const actions = el('div', 'settings-actions');
  const reset = el('button', 'settings-reset', 'Restablecer');
  reset.type = 'button';
  reset.onclick = () => {
    radius.value = String(DEFAULT_NEARBY_SETTINGS.radiusM);
    alternatives.value = String(DEFAULT_NEARBY_SETTINGS.alternativesPerLine);
    analyticsEnabled.checked = true;
  };
  const submit = el('button', 'settings-save', 'Guardar ajustes');
  submit.type = 'submit';
  actions.appendChild(reset);
  actions.appendChild(submit);
  panel.appendChild(actions);
  panel.onsubmit = (event) => {
    event.preventDefault();
    if (analyticsEnabled.checked) window.AndenAnalytics?.enable();
    else window.AndenAnalytics?.disable();
    saveNearbySettings({ radiusM: radius.value, alternativesPerLine: alternatives.value });
    dialog.close();
    if (S.view === 'cerca') route();
  };
  dialog.appendChild(panel);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
  setTimeout(() => language.focus(), 50);
}

/* ─────────── Descarga de la aplicación nativa ─────────── */
function installPlatform() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
function isStandalonePwa() {
  return pwaInstalled
    || window.matchMedia('(display-mode: standalone)').matches
    || navigator.standalone === true;
}
function installGuide() {
  const platform = installPlatform();
  if (isStandalonePwa()) return null;

  const guide = el('section', 'install-guide');
  guide.dataset.installGuide = 'disclosure';
  const expandedByDefault = false;
  const panelId = 'install-guide-panel';
  const trigger = el('button', 'install-trigger');
  trigger.type = 'button';
  trigger.setAttribute('aria-expanded', String(expandedByDefault));
  trigger.setAttribute('aria-controls', panelId);
  trigger.appendChild(el('span', 'install-trigger-icon', '+'));
  const triggerCopy = el('span', 'install-trigger-copy');
  triggerCopy.appendChild(el('strong', null, 'Descargá Andén'));
  triggerCopy.appendChild(el('small', null, platform === 'ios' ? 'Disponible en App Store'
    : platform === 'android' ? 'Disponible en Google Play' : 'Disponible para iPhone y Android'));
  trigger.appendChild(triggerCopy);
  guide.appendChild(trigger);

  const panel = el('div', 'install-panel');
  panel.id = panelId;
  panel.hidden = !expandedByDefault;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Descargar la app de Andén');
  panel.appendChild(el('p', 'install-panel-intro', platform === 'ios'
    ? 'Abrí la ficha oficial de Andén para iPhone o iPad.'
    : platform === 'android' ? 'Abrí la ficha oficial de Andén para Android.'
      : 'Elegí la tienda de tu teléfono para descargar Andén.'));
  nativeStoreLinks(platform, 'install-primary').forEach((link) => panel.appendChild(link));
  panel.appendChild(el('p', 'install-footnote', 'También podés usar Andén desde el navegador.'));
  guide.appendChild(panel);
  guide.classList.toggle('is-expanded', expandedByDefault);

  trigger.onclick = () => {
    const expanded = trigger.getAttribute('aria-expanded') !== 'true';
    trigger.setAttribute('aria-expanded', String(expanded));
    guide.classList.toggle('is-expanded', expanded);
    panel.hidden = !expanded;
    if (expanded) requestAnimationFrame(() => panel.focus({ preventScroll: true }));
  };
  return guide;
}
function updateInstallGuide() {
  document.querySelectorAll('[data-install-guide]').forEach((current) => {
    const replacement = installGuide();
    if (replacement) current.replaceWith(replacement);
    else current.remove();
  });
}

/* ─────────── Catálogos ─────────── */
let _catalogsPromise = null;
async function loadCatalogs() {
  if (S.trainCat.length && S.subteStatusLoaded) return;
  if (!_catalogsPromise) {
    _catalogsPromise = Promise.all([
      api('data/estaciones.json'),
      api('data/subte-estaciones.json'),
      api('data/urquiza-estaciones.json'),
      api('data/belgrano-norte-estaciones.json'),
      api(SUBTE_STATUS_URL).catch(() => api(SUBTE_STATUS_FALLBACK_URL)).catch(() => null),
    ]).then(([tr, su, ur, bn, status]) => {
      S.trainCat = tr.filter((e) => e.visibleEnApp && e.tieneArribosHoy).concat(ur, bn);
      S.trainDestinationCat = tr.filter((e) => e.visibleEnApp).concat(ur, bn);
      S.subteCat = su;
      S.subteStationStatuses = Array.isArray(status?.stations) ? status.stations : [];
      S.subteStatusReliable = status?.schemaVersion === 1 && Array.isArray(status?.stations);
      S.subteStatusLoaded = true;
      transportDestinationCatalogCache = null;
      void renderSubteAdvisory();
    }).finally(() => { _catalogsPromise = null; });
  }
  return _catalogsPromise;
}

/* ─────────── Fuentes de datos ─────────── */
const LIVE_MAP_VEHICLES_PER_DIRECTION = 2;
const LIVE_MAP_ETA_WINDOW_SECONDS = 5 * 60;
const LIVE_MAP_MAX_POSITION_AGE_MS = 255_000;
const TRAIN_LIVE_MAP_MAX_POSITION_AGE_MS = 90_000;
const LIVE_MAP_FUTURE_TOLERANCE_MS = 30_000;

function busTripRef(tripId, routeId = '') {
  const trip = String(tripId || '').trim().slice(0, 100);
  if (!/^[0-9A-Za-z_.:-]+$/.test(trip)) return '';
  const agency = String(routeId || '').split('_')[0];
  if (!/^[0-9A-Za-z]+$/.test(agency) || trip.startsWith(`${agency}_`)) return trip;
  return `${agency}_${trip}`;
}

function liveMapDirectionKey(vehicle) {
  const explicit = vehicle.directionKey ?? vehicle.routeId ?? vehicle.direction;
  return String(explicit ?? 'sin-sentido').trim() || 'sin-sentido';
}

function liveMapEtaNumber(value) {
  if (value == null || value === '') return null;
  const eta = Number(value);
  return Number.isFinite(eta) ? Math.max(0, eta) : null;
}

function liveMapVehicleOrder(left, right) {
  const leftEta = liveMapEtaNumber(left.etaSeconds) ?? Infinity;
  const rightEta = liveMapEtaNumber(right.etaSeconds) ?? Infinity;
  if (leftEta !== rightEta) return leftEta - rightEta;
  const leftDistance = Number.isFinite(Number(left.distanceM)) ? Number(left.distanceM) : Infinity;
  const rightDistance = Number.isFinite(Number(right.distanceM)) ? Number(right.distanceM) : Infinity;
  return leftDistance - rightDistance;
}

function selectLiveMapVehicles(candidates) {
  const unique = new Map();
  const now = Date.now();
  for (const candidate of candidates || []) {
    const lat = Number(candidate?.lat), lng = Number(candidate?.lng);
    const observedAt = candidate?.observedAt == null ? null : Number(candidate.observedAt);
    const identity = String(candidate?.identity || candidate?.id || candidate?.tripRef || '');
    if (!identity || candidate?.live === false || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -35.8 || lat > -33 || lng < -60.8 || lng > -56.4) continue;
    if (!Number.isFinite(observedAt)) continue;
    const maxPositionAgeMs = Number.isFinite(Number(candidate?.maxPositionAgeMs))
      ? Number(candidate.maxPositionAgeMs) : LIVE_MAP_MAX_POSITION_AGE_MS;
    if (now - observedAt > maxPositionAgeMs
      || observedAt - now > LIVE_MAP_FUTURE_TOLERANCE_MS) continue;
    const normalized = { ...candidate, identity, lat, lng };
    const previous = unique.get(identity);
    const previousObservedAt = previous?.observedAt == null ? null : Number(previous.observedAt);
    if (!previous
      || (Number.isFinite(observedAt) && (!Number.isFinite(previousObservedAt) || observedAt > previousObservedAt))
      || (observedAt === previousObservedAt && liveMapVehicleOrder(normalized, previous) < 0)) {
      unique.set(identity, normalized);
    }
  }
  const groups = new Map();
  for (const vehicle of unique.values()) {
    const key = liveMapDirectionKey(vehicle);
    const group = groups.get(key) || [];
    group.push(vehicle);
    groups.set(key, group);
  }
  const selected = [];
  for (const group of groups.values()) {
    group.sort(liveMapVehicleOrder);
    group.forEach((vehicle, index) => {
      const eta = liveMapEtaNumber(vehicle.etaSeconds);
      if (index < LIVE_MAP_VEHICLES_PER_DIRECTION
        || (eta != null && eta <= LIVE_MAP_ETA_WINDOW_SECONDS)) {
        selected.push(vehicle);
      }
    });
  }
  return selected.sort(liveMapVehicleOrder);
}

function liveMapAdjustedEtaSeconds(seconds, observedAt, now = Date.now()) {
  const eta = liveMapEtaNumber(seconds);
  const timestamp = Number(observedAt);
  if (eta == null) return null;
  if (!Number.isFinite(timestamp)) return eta;
  return Math.max(0, eta - Math.max(0, now - timestamp) / 1000);
}

function trainMapVehicles(arrivals) {
  return selectLiveMapVehicles((arrivals || []).map((arrival) => ({
    ...(arrival.loc || {}),
    identity: arrival.vehicleId,
    directionKey: `${arrival.ramalId ?? 'sin-ramal'}:${arrival.direction ?? arrival.dest ?? 'sin-sentido'}`,
    routeId: `tren:${arrival.ramalId ?? arrival.line?.name ?? ''}:${arrival.direction ?? arrival.dest ?? ''}`,
    direction: arrival.dest || '',
    etaSeconds: liveMapAdjustedEtaSeconds(arrival.secs, arrival.observedAt),
    observedAt: arrival.observedAt,
    maxPositionAgeMs: TRAIN_LIVE_MAP_MAX_POSITION_AGE_MS,
    live: arrival.live === true && Boolean(arrival.loc),
  })));
}

function busMapVehicles(vehicles, arrivals) {
  const arrivalsByTrip = new Map();
  for (const arrival of arrivals || []) {
    if (!arrival.tripRef || arrival.live !== true) continue;
    const previous = arrivalsByTrip.get(arrival.tripRef);
    if (!previous || Number(arrival.secs) < Number(previous.secs)) arrivalsByTrip.set(arrival.tripRef, arrival);
  }
  return selectLiveMapVehicles((vehicles || []).map((vehicle) => {
    const arrival = arrivalsByTrip.get(vehicle.tripRef);
    return {
      ...vehicle,
      directionKey: vehicle.routeId || vehicle.direction,
      direction: vehicle.direction || arrival?.dest || '',
      etaSeconds: arrival?.secs ?? null,
      live: true,
    };
  }));
}

function buenosAiresScheduleParams(now = new Date()) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}

function trainArrivalFromResult(result, scheduledMode = false) {
  const s = result?.servicio, a = result?.arribo;
  if (!s || !a) return null;
  const line = trainLine((s.gerencia || {}).id);
  const dest = (((s.hasta || {}).estacion || {}).nombre) ||
    (((s.ramal || {})[(s.sentido === 2 ? 'cabeceraInicial' : 'cabeceraFinal')] || {}).nombre) || '';
  const secs = a.segundos != null ? a.segundos : null;
  let loc = null;
  if (s.location && s.location.lat != null) loc = { lat: s.location.lat, lng: s.location.long };
  const hasRealtime = !scheduledMode && Boolean(a.llegada?.estimada || a.salida?.estimada || loc);
  return {
    dest, secs, live: hasRealtime, scheduled: !hasRealtime, anden: (a.anden || {}).nombre || null,
    line, loc, tripStations: (s.estaciones || []), ramalId: s.ramal?.id ?? null,
    ramalName: s.ramal?.nombre || '', branchLabel: trainBranchLabel(s.ramal?.id, s.ramal?.nombre),
    direction: s.sentido ?? null,
    serviceNumber: s.numero ?? null,
    vehicleId: String(s.id || s.numero || [s.gerencia?.id, s.ramal?.id, s.sentido, dest, a.segundos]
      .map((value) => String(value ?? '')).join(':')),
    sourceUrl: Number(s.gerencia?.id) === 11 ? ROCA_SOURCE_URL : null,
  };
}

async function trainArrivals(stationId, options = {}) {
  const query = new URLSearchParams({ station: String(stationId), cantidad: String(options.cantidad || 20) });
  if (options.branch != null) query.set('ramal', String(options.branch));
  if (options.scheduled) {
    const schedule = buenosAiresScheduleParams();
    query.set('fecha', schedule.date);
    query.set('hora', schedule.time);
  }
  const d = await publicApiWithProxyFallback(
    `${SOFSE_PUBLIC_BASE}/arribos/estacion/${encodeURIComponent(stationId)}?${query}`,
    `api/sofse?${query}`,
    options,
  );
  const sourceTimestamp = Number(d.timestamp);
  const observedAt = Number.isFinite(sourceTimestamp)
    ? sourceTimestamp * (sourceTimestamp < 10_000_000_000 ? 1000 : 1)
    : null;
  const out = [];
  for (const result of d.results || []) {
    const arrival = trainArrivalFromResult(result, Boolean(options.scheduled));
    if (arrival) out.push({ ...arrival, observedAt });
  }
  out.sort((x, y) => (x.secs ?? 1e9) - (y.secs ?? 1e9));
  return out;
}

async function trainArrivalsWithFallback(stationId, options = {}) {
  const current = await trainArrivals(stationId, options);
  if (current.length || !options.scheduledFallback) return { arrivals: current, fallback: false };
  const scheduled = await trainArrivals(stationId, { ...options, scheduled: true });
  return { arrivals: scheduled, fallback: true };
}

let _urquizaSchedule = null;
let _urquizaScheduleLogic = null;
let _urquizaSchedulePromise = null;
async function loadUrquizaSchedule() {
  if (_urquizaSchedule && _urquizaScheduleLogic) return { schedule: _urquizaSchedule, logic: _urquizaScheduleLogic };
  if (!_urquizaSchedulePromise) {
    _urquizaSchedulePromise = Promise.all([
      api(URQUIZA_SCHEDULE_URL).catch(() => api('/data/urquiza-horarios.json')),
      import('/urquiza-schedule.mjs'),
    ]).then(([schedule, logic]) => {
      _urquizaSchedule = schedule;
      _urquizaScheduleLogic = logic;
      return { schedule, logic };
    }).finally(() => { _urquizaSchedulePromise = null; });
  }
  return _urquizaSchedulePromise;
}
async function urquizaArrivals(stationId) {
  const { schedule, logic } = await loadUrquizaSchedule();
  return logic.nextScheduledArrivals(stationId, schedule).map((arrival) => ({
    ...arrival,
    dest: arrival.destination,
    live: false,
  }));
}
async function belgranoNorteArrivals(stationId, options = {}) {
  const data = await api('api/belgrano-norte?station=' + encodeURIComponent(stationId), options);
  return (data.arrivals || []).map((arrival) => ({
    dest: arrival.destination,
    secs: Math.max(0, Number(arrival.seconds) || 0),
    live: false,
    sourceUrl: data.sourceUrl || BELGRANO_NORTE_SOURCE_URL,
    day: data.day || 'día operativo',
    fetchedAt: data.fetchedAt || null,
  }));
}

let _subteFeed = null, _subteFeedAt = 0, _subtePending = null;
async function subteFeed(options = {}) {
  if (_subteFeed && Date.now() - _subteFeedAt < 15000) return _subteFeed;
  if (_subtePending && _subtePending.signal === options.signal) return _subtePending.promise;
  const pending = api('api/ba?ep=subte', options).then((data) => {
    _subteFeed = data; _subteFeedAt = Date.now();
    return data;
  }).finally(() => {
    if (_subtePending && _subtePending.promise === pending) _subtePending = null;
  });
  _subtePending = { signal: options.signal, promise: pending };
  return pending;
}
async function subteArrivals(stationName, options = {}) {
  const [feed, { parseSubteForecast }] = await Promise.all([
    subteFeed(options), import('/subte-forecast.mjs'),
  ]);
  const arrivals = parseSubteForecast(feed, {
    stationName, line: options.line, catalog: S.subteCat, now: Math.floor(Date.now() / 1000),
  });
  for (const arrival of arrivals) arrival.line = subteLine(arrival.routeId);
  return arrivals;
}

const _bondiArrivalPromises = new Map();
async function bondiArrivals(stopId, options = {}) {
  const requestKey = `${stopId}|${options.stopCode || ''}`;
  const current = _bondiArrivalPromises.get(requestKey);
  if (current && current.signal === options.signal) return current.promise;
  const params = new URLSearchParams({ ep: 'arrivals', id: String(stopId) });
  if (options.stopCode) params.set('stopCode', String(options.stopCode));
  if (Number.isFinite(Number(options.lat))) params.set('lat', String(options.lat));
  if (Number.isFinite(Number(options.lng))) params.set('lon', String(options.lng));
  const pending = api('api/oba?' + params, options)
    .then((d) => {
      if (d.realtime) applyBusRealtimeStatus(d.realtime, { dataPlane: true });
      const arrivals = parseBondiArrivals(d);
      arrivals.dataUnavailable = Boolean(d.degraded || d.realtime?.available === false);
      arrivals.queryStatus = d.queryStatus || null;
      arrivals.resolvedStop = d.resolvedStop || null;
      return arrivals;
    })
    .finally(() => {
      const active = _bondiArrivalPromises.get(requestKey);
      if (active && active.promise === pending) _bondiArrivalPromises.delete(requestKey);
    });
  _bondiArrivalPromises.set(requestKey, { signal: options.signal, promise: pending });
  return pending;
}
async function bondiVehicles(stopId, routeIds, options = {}) {
  const routes = cleanBusRouteIds(routeIds).sort();
  const priorityTrips = cleanBusTripRefs(options.priorityTrips);
  const line = /^\d{1,4}$/.test(String(options.line || '')) ? String(options.line) : '';
  if ((!routes.length && !line) || !/^[0-9A-Za-z_.:-]{1,40}$/.test(String(stopId || ''))) {
    return { vehicles: [], unavailable: false, unidentified: true };
  }
  const params = new URLSearchParams({ stop: String(stopId) });
  if (routes.length) params.set('routes', routes.join(','));
  else params.set('line', line);
  if (priorityTrips.length) params.set('trips', priorityTrips.join(','));
  try {
    const data = await api('api/bus-vehicles?' + params, options);
    const now = Date.now();
    return {
      vehicles: (Array.isArray(data.vehicles) ? data.vehicles : []).filter((vehicle) => {
        const observedAt = Number(vehicle?.observedAt);
        return Number.isFinite(observedAt) && now - observedAt <= 255_000 && observedAt - now <= 30_000;
      }),
      unavailable: false,
      unidentified: false,
      source: data.source || null,
    };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { vehicles: [], unavailable: true, unidentified: false };
  }
}
function parseBondiArrivals(d) {
  const now = Date.now();
  const list = (((d.data || {}).entry || {}).arrivalsAndDepartures) || [];
  const out = [];
  for (const rawArrival of list) {
    const a = canonicalBusArrival(rawArrival);
    const predicted = a.predicted === true && (a.predictedArrivalTime || 0) > 0;
    // Nunca convertir horarios programados en ETA de colectivo.
    if (!predicted) continue;
    const ms = a.predictedArrivalTime;
    if (!ms) continue;
    const secs = Math.round((ms - now) / 1000);
    if (secs < -45) continue;
    let veh = null;
    const ts = a.tripStatus;
    if (ts && ts.predicted && ts.position && ts.position.lat && ts.position.lon) veh = { lat: ts.position.lat, lng: ts.position.lon };
    out.push({
      short: a.routeShortName || '', dest: a.tripHeadsign || '',
      secs: Math.max(0, secs), live: predicted, veh, tripId: a.tripId || null,
      tripRef: busTripRef(a.tripId, a.routeId),
      routeId: a.routeId || null, routeAlias: a.routeAlias || null,
    });
  }
  return dedupeBusArrivals(out).sort((a, b) => a.secs - b.secs);
}
function dedupeBusArrivals(arrivals) {
  const unique = new Map();
  const withoutTrip = [];
  for (const arrival of arrivals || []) {
    const tripId = String(arrival.tripId || '');
    if (!tripId) { withoutTrip.push(arrival); continue; }
    const key = `${tripId}|${arrival.short || ''}|${normalize(arrival.dest || '')}`;
    const previous = unique.get(key);
    if (!previous
      || (arrival.live && !previous.live)
      || (arrival.live === previous.live && arrival.secs < previous.secs)
      || (arrival.live === previous.live && arrival.secs === previous.secs && arrival.veh && !previous.veh)) {
      unique.set(key, arrival);
    }
  }
  return [...unique.values(), ...withoutTrip];
}

async function tripShape(tripId, options = {}) {
  try {
    const t = await api('api/oba?ep=trip&id=' + encodeURIComponent(tripId), options);
    const shapeId = (((t.data || {}).entry || {}).shapeId);
    if (!shapeId) return [];
    const sh = await api('api/oba?ep=shape&id=' + encodeURIComponent(shapeId), options);
    const pts = (((sh.data || {}).entry || {}).points);
    return pts ? decodePolyline(pts) : [];
  } catch (e) { return []; }
}
function decodePolyline(str) {
  let index = 0, lat = 0, lng = 0; const coords = [];
  while (index < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    coords.push([lat / 1e5, lng / 1e5]);
  }
  return coords;
}

/* ─────────── EcoBici ─────────── */
let _biciCache = null, _biciAt = 0, _biciPending = null, _biciRegion = null;
function isRosarioPoint(point) {
  const lat = Number(point && point.lat), lng = Number(point && point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -33.14 && lat <= -32.78 && lng >= -60.85 && lng <= -60.47;
}
function isPuertoMadrynPoint(point) {
  const lat = Number(point && point.lat), lng = Number(point && point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -42.9 && lat <= -42.65 && lng >= -65.2 && lng <= -64.85;
}
function biciSystemName(location = S.loc) { return isRosarioPoint(location) ? 'Mi bici tu bici' : 'EcoBici'; }
async function biciStations(options = {}) {
  const region = isRosarioPoint(options.location || S.loc) ? 'rosario' : 'amba';
  if (_biciCache && _biciRegion === region && Date.now() - _biciAt < 30000) return _biciCache;
  if (_biciPending?.region === region && _biciPending.signal === options.signal) return _biciPending.promise;
  if (region === 'rosario') {
    const pending = api('api/rosario?ep=bikes', options).then((payload) => {
      const out = Array.isArray(payload.stations) ? payload.stations : [];
      _biciCache = out; _biciAt = Date.now(); _biciRegion = region;
      return out;
    }).finally(() => {
      if (_biciPending && _biciPending.promise === pending) _biciPending = null;
    });
    _biciPending = { region, signal: options.signal, promise: pending };
    return pending;
  }
  const pending = Promise.all([
    publicApiWithProxyFallback(`${ECOBICI_PUBLIC_BASE}/station_information`, 'api/ba?ep=ecobici-info', options),
    publicApiWithProxyFallback(`${ECOBICI_PUBLIC_BASE}/station_status`, 'api/ba?ep=ecobici-status', options),
  ]).then(([info, status]) => {
  const st = {};
  for (const s of (((status.data || {}).stations) || [])) st[s.station_id] = s;
  const out = [];
  for (const s of (((info.data || {}).stations) || [])) {
    out.push({
      id: String(s.station_id), name: s.name, lat: s.lat, lng: s.lon,
      ...globalThis.AndenTransportDataStatus.bikeAvailability(st[s.station_id], status),
    });
  }
    _biciCache = out; _biciAt = Date.now(); _biciRegion = region;
    return out;
  }).finally(() => {
    if (_biciPending && _biciPending.promise === pending) _biciPending = null;
  });
  _biciPending = { region, signal: options.signal, promise: pending };
  return pending;
}
function biciName(n) {
  const p = String(n || '').split('-');
  if (p.length >= 2 && /^\d/.test(p[0].trim())) return p.slice(1).join('-').trim();
  return String(n || '').trim();
}

/* ─────────── Colectivos: líneas cercanas ─────────── */
let _nearbyBondiLogic = null;
async function nearbyBondiLogic() {
  if (!_nearbyBondiLogic) _nearbyBondiLogic = import('/nearby-bondi.mjs');
  return _nearbyBondiLogic;
}

async function nearbyBondiLines(loc, options = {}) {
  const d = await apiPost('/api/nearby-bondi', {
    lat: Number(loc.lat),
    lon: Number(loc.lng),
    radius: nearbyRadiusM(),
    alternatives: nearbyAlternatives(),
    arrivalsLines: options.arrivalsLines,
  }, options);
  if (d.realtime && d.realtime.requested !== false && d.realtime.available !== null) {
    applyBusRealtimeStatus(d.realtime, { dataPlane: true, refreshView: false });
  }
  const now = Date.now();
  const explicitDemand = d.arrivalsMode === 'catalog' || d.arrivalsMode === 'selected';
  const degraded = Boolean(d.degraded || (!explicitDemand && d.source?.kind === 'gtfs-static'));
  const requestedLines = new Set(options.arrivalsLines || []);
  const arrivals = [];
  const freshnessByRoute = new Map();
  const resultsByStop = new Map((d.results || []).map((item) => [String(item.stop && item.stop.id), item]));
  const logic = await nearbyBondiLogic();
  const routes = (d.routes || []).map(canonicalBusRoute);
  const cuandosuboRouteStatuses = d.source?.kind === 'cuandosubo-live';
  const hasAuthoritativeRouteStatuses = !explicitDemand && (cuandosuboRouteStatuses || d.source?.kind === 'rosario-live')
    && (d.results || []).length > 0
    && (d.results || []).every((item) => Array.isArray(item.routeStatuses));
  const officialRouteIds = hasAuthoritativeRouteStatuses
    ? logic.officialNearbyRouteIds(
      routes,
      (d.results || []).flatMap((item) => item.routeStatuses || []),
    )
    : null;
  const stops = (d.stops || (d.results || []).map((item) => item.stop)).map((rawStop) => {
    const result = resultsByStop.get(String(rawStop && rawStop.id));
    return {
      ...rawStop,
      name: normalizeArgentineAddress(rawStop && rawStop.name),
      d: Number(rawStop && rawStop.distanceMeters),
      routeIds: Array.isArray(rawStop && rawStop.routeIds)
        ? rawStop.routeIds.filter((routeId) => (
          !officialRouteIds || officialRouteIds.has(String(routeId))
        ))
        : [],
      fetchedAt: degraded ? null : Number(result && result.fetchedAt) || Number(d.generatedAt) || now,
      stale: degraded || Boolean(result && result.stale),
    };
  }).filter((stop) => stop.id && Number.isFinite(stop.d) && inNearbyRadius(stop.d));
  const stopById = new Map(stops.map((stop) => [String(stop.id), stop]));
  for (const item of d.results || []) {
    const s = stopById.get(String(item.stop && item.stop.id));
    if (!s) continue;
    const list = item.arrivals || [];
    for (const rawArrival of list) {
      const a = canonicalBusArrival(rawArrival);
      const predicted = a.predicted === true && (a.predictedArrivalTime || 0) > 0;
      // Las cards conservan la línea y parada, pero sólo muestran ETA viva.
      if (!predicted) continue;
      const ms = a.predictedArrivalTime;
      if (!ms) continue;
      const rawSeconds = Math.round((ms - now) / 1000);
      if (rawSeconds < -45) continue;
      const secs = Math.max(0, rawSeconds);
      const line = busLineGroup(a.routeShortName || '');
      if (!line) continue;
      const arrival = {
        short: a.routeShortName || '', dest: a.tripHeadsign || '', secs,
        live: predicted, routeId: a.routeId || null, routeAlias: a.routeAlias || null, stop: s,
      };
      arrivals.push(arrival);
      if (arrival.routeId) {
        const freshness = freshnessByRoute.get(arrival.routeId) || [];
        freshness.push({ fetchedAt: Number(item.fetchedAt) || Number(d.generatedAt) || now, stale: Boolean(item.stale) });
        freshnessByRoute.set(arrival.routeId, freshness);
      }
    }
  }
  // El estado de una parada no determina la salud de toda la fuente.
  const queryStatusFor = (entry, direction = null) => {
    if (explicitDemand && !requestedLines.has(String(entry.line))) {
      return { state: 'not-queried', provider: null, reason: 'not-requested' };
    }
    const stopId = String(direction?.stop?.id || entry.stop?.id || '');
    const routeIds = direction?.routeId ? [String(direction.routeId)]
      : (entry.arrivals || []).map((arrival) => String(arrival.routeId || '')).filter(Boolean);
    const matching = (d.stopStatuses || []).filter((status) => String(status.stopId) === stopId
      && (!status.routeIds?.length || !routeIds.length || status.routeIds.some((id) => routeIds.includes(String(id)))));
    const result = resultsByStop.get(stopId);
    if (matching.length) {
      const failure = matching.find((status) => status.state === 'query-failed');
      const success = matching.find((status) => status.state === 'live' || status.state === 'empty');
      if (failure && success) return { ...failure, state: 'partial' };
      return { ...(failure || matching[0]) };
    }
    if (result) return result.queryStatus || { state: result.stale ? 'query-failed' : 'empty',
      provider: d.queryStatus?.provider || null, reason: result.stale ? 'stale-response' : 'no-predictions' };
    if (d.queryStatus?.state === 'no-coverage') return d.queryStatus;
    if (d.stopStatuses?.length) return { state: 'not-queried', provider: null, reason: 'not-requested' };
    if (d.queryStatus?.state) return d.queryStatus;
    return { state: degraded || d.partial ? 'query-failed' : 'empty', provider: null,
      reason: degraded || d.partial ? 'local-error' : 'no-predictions' };
  };
  const catalogEntries = logic.buildNearbyBusStopOptions({
    routes,
    stops,
    arrivals,
    lineNumber: busLineNumber,
    lineGroup: busLineGroup,
  });
  for (const entry of catalogEntries) {
    entry.dataUnavailable = degraded && (!explicitDemand || requestedLines.has(String(entry.line)));
    entry.arrivalsRequested = !explicitDemand || requestedLines.has(String(entry.line));
    entry.queryStatus = queryStatusFor(entry);
    entry.dataUnavailable = ['query-failed', 'no-coverage'].includes(entry.queryStatus.state);
    entry.arrivals = entry.arrivals.map((arrival) => ({ ...arrival, queryStatus: queryStatusFor(entry, arrival) }));
    entry.fetchedAt = entry.arrivalsRequested && !entry.dataUnavailable ? entry.stop.fetchedAt : null;
    entry.stale = entry.arrivalsRequested && entry.stop.stale;
    const identity = { mode: 'bondi', lineGroup: entry.line, branch: entry.branch, id: entry.stop.id };
    entry.savedDirections = (entry.arrivals || []).filter((arrival) => (
      isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(identity, arrival))
    ));
    entry.savedCard = S.favs.some((favorite) => favorite.mode === 'bondi'
      && String(favoriteTargetId(favorite)) === String(entry.stop.id)
      && String(busLineGroup(favorite.line)) === String(entry.line)
      && (!favorite.branch || favorite.branch === entry.branch));
  }
  const fallbackOptions = selectNearbyBusOptions(catalogEntries, nearbyAlternatives());
  let topologyOptions = [];
  if (arrivals.length && (d.routes || []).length && (d.topologies || []).length) {
    const topologies = d.topologies.map((topology) => ({
      ...topology,
      stops: (topology.stops || []).filter((stop) => inNearbyRadius(distM(loc, stop))),
    }));
    topologyOptions = logic.buildNearbyBusOptions({
      routes,
      topologies,
      arrivals,
      distanceFromOrigin: (stop) => distM(loc, stop),
      distanceBetweenStops: (a, b) => distM(a, b),
      lineNumber: busLineNumber,
      lineGroup: busLineGroup,
    });
    if (topologyOptions.length) {
      for (const option of topologyOptions) {
        option.queryStatus = queryStatusFor(option);
        option.dataUnavailable = ['query-failed', 'no-coverage'].includes(option.queryStatus.state);
        option.directions = option.directions.map((direction) => ({ ...direction,
          queryStatus: queryStatusFor(option, direction),
        }));
        const freshness = option.directions.flatMap((direction) => freshnessByRoute.get(direction.routeId) || []);
        option.fetchedAt = freshness.length
          ? Math.min(...freshness.map((item) => item.fetchedAt))
          : Number(d.oldestFetchedAt) || Number(d.generatedAt) || now;
        option.stale = freshness.some((item) => item.stale);
        option.arrivalsRequested = !explicitDemand || requestedLines.has(String(option.line));
      }
    }
  }
  const mergedByBranch = new Map(fallbackOptions.map((option) => [`${option.line}|${option.branch}`, option]));
  for (const option of topologyOptions) {
    const key = `${option.line}|${option.branch}`;
    const fallback = mergedByBranch.get(key);
    // Una topología incompleta nunca descarta predicciones oficiales verificadas.
    option.directions = overviewDirectionRows([
      ...option.directions,
      ...(fallback?.directions || []).filter((direction) => direction.secs != null && direction.live),
    ]);
    for (const saved of fallback?.savedDirections || []) {
      if (!option.directions.some((direction) => direction.routeId === saved.routeId
        && String(direction.stop?.id) === String(saved.stop?.id))) option.directions.push(saved);
    }
    mergedByBranch.set(key, fallback?.savedCard ? { ...option, stop: fallback.stop, d: fallback.d } : option);
  }
  const merged = [...mergedByBranch.values()]
    .sort((a, b) => a.d - b.d || a.line.localeCompare(b.line) || a.branch.localeCompare(b.branch));
  merged.partial = Boolean(d.partial);
  merged.coverageLimited = Boolean(d.coverageLimited);
  merged.queryStatus = d.queryStatus || null;
  return merged;
}
function selectNearbyBusOptions(entries, alternatives) {
  const byBranch = new Map();
  for (const entry of entries) {
    const key = `${entry.line}|${entry.branch}`;
    const list = byBranch.get(key) || [];
    list.push(entry);
    byBranch.set(key, list);
  }
  const stopGap = (left, right) => {
    if (!left || !right) return Infinity;
    if (left.id === right.id) return 0;
    const values = [left.lat, left.lng, right.lat, right.lng].map(Number);
    if (!values.every(Number.isFinite)) return Infinity;
    const [lat1, lng1, lat2, lng2] = values;
    const radius = 6_371_000;
    const radians = (degrees) => degrees * Math.PI / 180;
    const deltaLat = radians(lat2 - lat1);
    const deltaLng = radians(lng2 - lng1);
    const value = Math.sin(deltaLat / 2) ** 2
      + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(deltaLng / 2) ** 2;
    return 2 * radius * Math.asin(Math.sqrt(value));
  };
  return [...byBranch.values()]
    .flatMap((options) => {
      const savedDirections = options.flatMap((option) => option.savedDirections || []);
      const pending = options.sort((a, b) => (
        Number(Boolean(b.savedCard)) - Number(Boolean(a.savedCard)) || a.d - b.d || (a.arrivals[0]?.secs ?? Infinity) - (b.arrivals[0]?.secs ?? Infinity)
      ));
      const selected = [];
      while (pending.length && selected.length < alternatives) {
        const anchor = pending.shift();
        const equivalent = [anchor];
        for (let index = pending.length - 1; index >= 0; index -= 1) {
          if (stopGap(anchor.stop, pending[index].stop) > 350) continue;
          equivalent.push(pending[index]);
          pending.splice(index, 1);
        }
        selected.push({
          ...anchor,
          directions: overviewDirectionRows(equivalent.flatMap((option) => option.arrivals || [])),
        });
      }
      if (selected.length) {
        selected[0].savedDirections = savedDirections;
        for (const arrival of savedDirections) {
          if (!selected[0].directions.some((direction) => direction.routeId === arrival.routeId
            && String(direction.stop?.id) === String(arrival.stop?.id))) selected[0].directions.push(arrival);
        }
      }
      return selected;
    })
    .filter((option) => option.directions.length)
    .sort((a, b) => a.d - b.d || a.line.localeCompare(b.line));
}

function groupNearbyBranches(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.overview || row.mode !== 'bondi') {
      groups.set(Symbol('nearby-row'), row);
      continue;
    }
    const key = `${row.mode}|${row.lineGroup || row.line}|${row.branch || ''}`;
    const current = groups.get(key);
    if (!current) {
      groups.set(key, { ...row, directions: [...(row.directions || [])], groupedStops: 1 });
      continue;
    }
    current.groupedStops += 1;
    current.directions = overviewDirectionRows([
      ...(current.directions || []),
      ...(row.directions || []),
    ]);
    current.fetchedAt = Math.min(
      Number(current.fetchedAt) || Date.now(),
      Number(row.fetchedAt) || Date.now(),
    );
    current.stale = Boolean(current.stale || row.stale);
    current.dataUnavailable = Boolean(current.dataUnavailable || row.dataUnavailable);
    if ((row.d ?? Infinity) < (current.d ?? Infinity)) {
      const preserved = {
        directions: current.directions,
        groupedStops: current.groupedStops,
        fetchedAt: current.fetchedAt,
        stale: current.stale,
      };
      Object.assign(current, row, preserved);
    }
  }
  const result = [...groups.values()];
  for (const group of result) {
    if (group.mode !== 'bondi' || !group.overview) continue;
    for (const row of rows) {
      if (row.mode !== 'bondi' || row.lineGroup !== group.lineGroup || row.branch !== group.branch) continue;
      for (const arrival of row.directions || []) {
        if (!isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(row, arrival))) continue;
        const key = nearbyDirectionFavoriteKey(row, arrival);
        if (!group.directions.some((direction) => nearbyDirectionFavoriteKey(group, direction) === key)) group.directions.push(arrival);
      }
    }
  }
  return result;
}

/* ─────────── Búsqueda directa ─────────── */
function t(value) { return window.AndenI18n?.exact(value) || value; }
function transportSearchKey(value) { return normalize(value); }
function transportMatches(item, query) { return item.keys.some((value) => transportSearchKey(value).includes(query)); }
function transportScore(item, query) {
  const keys = item.keys.map(transportSearchKey);
  if (transportSearchKey(item.title) === query) return 0;
  if (keys.includes(query)) return 1;
  if (transportSearchKey(item.title).startsWith(query)) return 2;
  if (keys.some((value) => value.startsWith(query))) return 3;
  return 4;
}
function transportSearchFavorite(item) {
  return Boolean(item.favoriteId && isFav(item.mode, item.favoriteId));
}
function transportModeLabel(mode) {
  return t({ tren: 'Tren', subte: 'Subte', bondi: 'Colectivo', bici: 'EcoBici' }[mode] || 'Transporte');
}
function favoriteTransportSearchItems() {
  return S.favs.map((favorite) => {
    const line = favorite.line || '';
    const train = favorite.mode === 'tren' && line
      ? Object.values(TRAIN_LINES).find((item) => item.name === line)
      : null;
    const subte = favorite.mode === 'subte' && line ? subteLine(line) : null;
    const letter = train?.code || subte?.letra || (favorite.mode === 'bondi' ? line : '');
    const color = train?.color || subte?.color || (favorite.mode === 'bici' ? BICI_COLOR : BRAND);
    const stationStatus = favorite.mode === 'subte' ? subteOperationalStatus(favorite.name, line) : null;
    return {
      mode: favorite.mode,
      resultType: 'favorite',
      favoriteId: favorite.id,
      title: favorite.name,
      sub: t('Favorito') + ' · ' + transportModeLabel(favorite.mode),
      keys: [favorite.name, line],
      letter,
      color,
      stationStatus,
      open: () => go('board', { ...favorite, id: favoriteTargetId(favorite) }),
    };
  });
}
function badgeTextColor(background) {
  const value = String(background || '').match(/^#([\da-f]{6})$/i)?.[1];
  if (!value) return '#fff';
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return whiteContrast >= blackContrast ? '#fff' : '#000';
}
function transportBadge(item) {
  const badge = el('span', 'transport-search-badge');
  badge.style.background = item.color || BRAND;
  badge.style.color = badgeTextColor(item.color || BRAND);
  if (item.letter) badge.textContent = item.letter;
  else badge.innerHTML = modeSvg(item.mode);
  return badge;
}
function focusTransportNearby(focus) {
  if (!focus || !VALID_MODES.has(focus.mode)) return false;
  S.transportFocus = focus;
  if (focus.mode === 'bondi') {
    S.expandedBusLine = String(focus.lineGroup);
    S.expandedBusRegion = nearbyBusRegion(S.loc);
  }
  saveModeFilters(new Set([focus.mode]));
  const currentView = currentParams().get('v') || 'cerca';
  if (currentView === 'cerca') route();
  else go('cerca');
  return true;
}
function transportFocusMatches(row, focus = S.transportFocus) {
  if (!focus) return true;
  if (row.mode !== focus.mode) return false;
  if (focus.mode === 'bondi') {
    if (String(row.lineGroup) !== String(focus.lineGroup)) return false;
    return !focus.branch || String(row.branch) === String(focus.branch);
  }
  return String(row.lineId) === String(focus.lineId);
}
function selectTransportSearchItem(item) {
  if (!item || typeof item.open !== 'function') return false;
  trackAnalytics('transport_search_select', {
    transport_type: item.mode,
    result_type: item.resultType,
  });
  item.open();
  return true;
}
async function loadTransportSearchCatalog() {
  if (transportSearchCatalog) return transportSearchCatalog;
  await loadCatalogs();
  const [lineData, busData] = await Promise.all([api('data/lineas.json').catch(() => []), api('data/colectivos-lineas.json').catch(() => [])]);
  const trains = [];
  for (const line of lineData) {
    const info = trainLine(line.id);
    const lineFocus = { mode: 'tren', lineId: String(line.id), label: line.nombre };
    trains.push({ mode: 'tren', resultType: 'line', title: line.nombre, sub: t('Tren'), keys: [line.nombre], letter: info.code, color: info.color, open: () => focusTransportNearby(lineFocus) });
    for (const branch of line.ramales || []) {
      const branchStations = S.trainCat.filter((station) => (station.ramalesOperativos || []).includes(Number(branch.id)));
      const preferredId = ROCA_BRANCHES[Number(branch.id)]?.stationId || branch.cabeceraInicialId;
      const station = branchStations.find((candidate) => Number(candidate.id) === Number(preferredId)) || branchStations[0];
      trains.push({ mode: 'tren', resultType: 'branch', title: trainBranchTitle(branch), sub: line.nombre, keys: [line.nombre, branch.nombre, trainBranchTitle(branch), branch.siglas, ...(branch.cabeceras || [])], letter: info.code, color: info.color,
        open: station ? () => go('board', { mode: 'tren', id: station.id, name: station.nombre, lat: station.lat, lng: station.lng, line: line.id, branch: branch.id }) : null });
    }
  }
  for (const station of S.trainCat) {
    const aliases = Array.isArray(station.aliases) ? station.aliases : [];
    for (const lineId of stationTrainLineIds(station)) {
      const info = trainLine(lineId);
      const variant = stationTrainVariant(station, lineId);
      const stationKeys = [station.nombre, ...aliases].flatMap((name) => [
        name,
        `estación ${name}`,
        `${name} ${info.name}`,
        `${info.name} ${name}`,
      ]);
      trains.push({ mode: 'tren', resultType: 'station', favoriteId: String(station.id), title: station.nombre, sub: info.name, keys: stationKeys, letter: info.code, color: info.color, open: () => go('board', { mode: 'tren', id: station.id, name: station.nombre, lat: station.lat, lng: station.lng, line: lineId, branch: variant.branchId }) });
    }
  }
  const subtes = [];
  for (const [id, line] of Object.entries(SUBTE_LINES)) {
    const title = t('Línea ') + line.letra;
    const lineFocus = { mode: 'subte', lineId: id, label: title };
    subtes.push({ mode: 'subte', resultType: 'line', title, sub: t('Subte'), keys: [id, line.letra, 'subte ' + line.letra, 'linea ' + line.letra], letter: line.letra, color: line.color, open: () => focusTransportNearby(lineFocus) });
  }
  for (const station of S.subteCat) {
    const line = subteLine(station.line);
    const stationStatus = subteOperationalStatus(station.name, station.line);
    subtes.push({ mode: 'subte', resultType: 'station', favoriteId: station.line + '-' + station.name, title: station.name, sub: t('Subte') + ' ' + line.letra, stationStatus, keys: [station.name, ...(station.aliases || []), station.line, 'subte ' + line.letra, 'linea ' + line.letra], letter: line.letra, color: line.color, open: () => go('board', { mode: 'subte', id: station.line + '-' + station.name, name: station.name, line: station.line, lat: station.lat, lng: station.lng }) });
  }
  const busesByShort = new Map(); const buses = [];
  for (const upstreamRoute of busData) {
    const route = canonicalBusRoute(upstreamRoute);
    const short = busLineNumber(route.shortName);
    if (!short) continue;
    const line = busLineGroup(short);
    const branch = short.slice(line.length);
    const focusLabel = t('Línea ') + line + (branch ? ' · ' + t('Ramal ') + branch : '');
    const lineFocus = { mode: 'bondi', lineGroup: line, branch: busBranchKey(short), label: focusLabel };
    const legacyShort = route.routeAlias?.upstreamShortName || '';
    const keys = [line, short, 'linea ' + line, 'colectivo ' + line, 'bondi ' + line, 'ramal ' + short];
    if (legacyShort) keys.push(legacyShort, 'linea ' + busLineGroup(legacyShort), 'antes linea ' + busLineGroup(legacyShort));
    const existing = busesByShort.get(short);
    if (existing) {
      existing.keys = [...new Set(existing.keys.concat(keys))];
      continue;
    }
    const item = {
      mode: 'bondi', resultType: branch ? 'branch' : 'line', title: t('Línea ') + line,
      searchId: `bondi:${short}`,
      sub: (branch ? t('Ramal ') + branch + ' · ' : '') + t('Colectivo')
        + (legacyShort ? ' · ' + t('Antes línea 99') : ''),
      keys,
      letter: line, color: busColor(line),
      open: () => focusTransportNearby(lineFocus),
    };
    busesByShort.set(short, item);
    buses.push(item);
  }
  transportSearchCatalog = [...trains, ...subtes, ...buses];
  return transportSearchCatalog;
}
async function addTransportBikes(catalog) {
  try {
    const bikes = await biciStations();
    return catalog.concat(bikes.map((bike) => ({ mode: 'bici', resultType: 'station', favoriteId: String(bike.id), title: biciName(bike.name), sub: 'EcoBici', keys: [bike.name, biciName(bike.name), 'ecobici ' + biciName(bike.name)], color: BICI_COLOR, open: () => go('board', { mode: 'bici', id: bike.id, name: bike.name, lat: bike.lat, lng: bike.lng }) })));
  } catch (e) { return catalog; }
}
function openTransportSearch() {
  const opener = document.activeElement;
  const dialog = el('dialog', 'transport-search-dialog');
  const head = el('div', 'transport-search-head');
  const close = el('button', 'transport-search-close', '‹'); close.type = 'button'; close.setAttribute('aria-label', t('Cerrar búsqueda'));
  const field = el('label', 'transport-search-field'); field.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="5.9"></circle><path d="m15.3 15.3 4.2 4.2"></path></svg>';
  const input = document.createElement('input'); input.className = 'transport-search-input'; input.type = 'search'; input.autocomplete = 'off'; input.spellcheck = false; input.placeholder = t('Línea o estación'); input.setAttribute('aria-label', t('Buscar transporte'));
  const clear = el('button', 'transport-search-clear', '×'); clear.type = 'button'; clear.setAttribute('aria-label', t('Borrar búsqueda'));
  const list = el('div', 'transport-search-results'); list.id = 'transportSearchResults'; list.setAttribute('aria-live', 'polite');
  input.setAttribute('aria-controls', list.id);
  field.appendChild(input); field.appendChild(clear); head.appendChild(close); head.appendChild(field); dialog.appendChild(head);
  dialog.appendChild(busRealtimeRecoveryNotice()); dialog.appendChild(list);
  let catalog = []; let timer = null; let navigating = false;
  const resultButtons = () => [...list.querySelectorAll('.transport-search-result')];
  const moveResultFocus = (event, row) => {
    const buttons = resultButtons(); const index = buttons.indexOf(row);
    if (event.key === 'ArrowDown') { event.preventDefault(); (buttons[index + 1] || buttons[0])?.focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); (buttons[index - 1] || input)?.focus(); }
    if (event.key === 'Home') { event.preventDefault(); buttons[0]?.focus(); }
    if (event.key === 'End') { event.preventDefault(); buttons.at(-1)?.focus(); }
  };
  const render = () => {
    const query = transportSearchKey(input.value); list.innerHTML = '';
    const favoriteItems = favoriteTransportSearchItems();
    const source = query ? [...favoriteItems, ...catalog] : favoriteItems;
    const seen = new Set();
    const matches = source
      .filter((item) => typeof item.open === 'function' && (!query || transportMatches(item, query)))
      .filter((item) => {
        const key = item.searchId
          || `${item.mode}:${item.favoriteId || item.resultType}:${transportSearchKey(item.title)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => (
        Number(transportSearchFavorite(b)) - Number(transportSearchFavorite(a))
        || (query ? transportScore(a, query) - transportScore(b, query) : 0)
        || a.title.localeCompare(b.title, 'es')
      ))
      .slice(0, 9);
    if (!query && !matches.length) return;
    if (!matches.length) { list.appendChild(el('div', 'transport-search-empty', t('Sin resultados'))); return; }
    for (const item of matches) {
      const row = el('button', 'transport-search-result');
      if (item.stationStatus) row.classList.add(`has-station-status-${item.stationStatus.status}`);
      row.type = 'button';
      row.onclick = () => { navigating = true; dialog.close(); selectTransportSearchItem(item); };
      row.onkeydown = (event) => moveResultFocus(event, row);
      row.appendChild(transportBadge(item));
      const copy = el('span', 'transport-search-copy'); copy.appendChild(textEl('span', 'transport-search-title', item.title)); copy.appendChild(textEl('span', 'transport-search-sub', item.sub));
      row.appendChild(copy);
      const stationFlag = subteStatusFlag(item.stationStatus, 'transport-search-status');
      if (stationFlag) row.appendChild(stationFlag);
      const arrow = el('span', 'transport-search-arrow', '›'); arrow.setAttribute('aria-hidden', 'true');
      row.appendChild(arrow); list.appendChild(row);
    }
  };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(render, 90); };
  input.onkeydown = (event) => {
    const first = resultButtons()[0];
    if (event.key === 'ArrowDown' && first) { event.preventDefault(); first.focus(); }
    if (event.key === 'Enter' && first) { event.preventDefault(); first.click(); }
  };
  clear.onclick = () => { input.value = ''; render(); input.focus(); }; close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (!navigating && opener?.isConnected) queueMicrotask(() => opener.focus());
  });
  document.body.appendChild(dialog); dialog.showModal(); input.focus();
  loadTransportSearchCatalog().then(addTransportBikes).then((items) => { catalog = items; render(); }).catch(() => list.appendChild(el('div', 'transport-search-empty', t('No pudimos cargar la búsqueda.'))));
}
function installTransportSearchButton() {
  const settings = $('#settingsBtn');
  if (!settings || $('#transportSearchBtn')) return;
  const button = el('button', 'transport-search-btn'); button.id = 'transportSearchBtn'; button.type = 'button'; button.setAttribute('aria-label', t('Buscar transporte')); button.title = t('Buscar transporte');
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="5.9"></circle><path d="m15.3 15.3 4.2 4.2"></path></svg>';
  button.onclick = openTransportSearch; settings.before(button);
}

function nearbyCandidates(items) {
  return items
    .map((s) => ({ s, d: distM(S.loc, { lat: s.lat, lng: s.lng }) }))
    .filter(({ d }) => inNearbyRadius(d))
    .sort((a, b) => a.d - b.d);
}
function nearestPerLine(items, lineKey) {
  const byLine = new Map();
  for (const item of items) {
    const key = String(lineKey(item.s) || 'sin-linea');
    const selected = byLine.get(key) || [];
    if (selected.length < nearbyAlternatives()) selected.push(item);
    byLine.set(key, selected);
  }
  return [...byLine.values()].flat().sort((a, b) => a.d - b.d);
}

function nearbyTrainVariants() {
  return nearbyCandidates(S.trainCat).flatMap(({ s, d }) => stationTrainLineIds(s).map((lineId) => ({ s: stationTrainVariant(s, lineId), d })));
}

/* ─────────── Router / navegación ─────────── */
function go(view, opts) {
  S.view = view;
  const params = new URLSearchParams();
  params.set('v', view);
  if (opts) for (const k in opts) if (opts[k] != null) params.set(k, opts[k]);
  const nextHash = '#' + params.toString();
  if (location.hash === nextHash) {
    route();
    return;
  }
  location.hash = nextHash;
}
function currentParams() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  return p;
}
window.addEventListener('hashchange', route);

function route() {
  const signal = beginViewLoad();
  destroyMap();
  $('#view').classList.remove('map-view');
  $('#view').classList.remove('route-view');
  $('#view').classList.remove('compact-proposal-view');
  $('#view').classList.remove('filter-proposal-view');
  const p = currentParams();
  const v = p.get('v') || 'cerca';
  if (v !== 'ruta' && S.routeRequestController) {
    S.routeRequestController.abort();
    S.routeRequestController = null;
  }
  S.view = v;
  trackAnalyticsView(v);
  void renderSubteAdvisory();
  // tabs / back button
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === v));
  const isSub = v === 'board' || v === 'ruta' || v === 'camara';
  $('#backBtn').classList.toggle('hidden', !isSub);
  $('#settingsBtn').classList.toggle('hidden', v !== 'cerca');
  $('#routePlannerBtn').classList.toggle('hidden', v === 'ruta' || v === 'camara');
  if (v === 'board') return renderBoard(p, signal);
  if (v === 'camara') return renderCamera(signal);
  if (v === 'ruta') return renderRuta(signal);
  if (v === 'favoritos') { $('#view').scrollTop = 0; return renderFavoritos(); }
  if (v === 'mapa') return renderMapa(signal);
  if (v === 'promos') { $('#view').scrollTop = 0; return renderPromos(signal); }
  return renderCerca(signal);
}

/* ─────────── Vista: Promociones ─────────── */
let promotionsCache = null;

function promotionLocale() {
  const locale = window.AndenI18n?.locale || 'es';
  return ['en', 'pt'].includes(locale) ? locale : 'es';
}

function promotionUi() {
  const copy = {
    es: {
      title: 'Descuentos en transporte',
      intro: 'Beneficios vigentes, verificados en fuentes oficiales.',
      amba: 'Disponibles en el AMBA',
      other: 'Otras provincias',
      cap: 'Tope',
      expires: 'Vence',
      early: 'Puede terminar antes',
      details: 'Ver promoción oficial',
      verified: 'Verificadas el',
      empty: 'No hay promociones vigentes.',
      disclaimer: 'Confirmá siempre las condiciones oficiales antes de pagar.',
      error: 'No pudimos cargar las promociones.',
      retry: 'Reintentar',
      national: 'Todo el país',
      regional: 'Fuera del AMBA',
    },
    en: {
      title: 'Transport discounts',
      intro: 'Current benefits verified against official sources.',
      amba: 'Available in Greater Buenos Aires',
      other: 'Other provinces',
      cap: 'Cap',
      expires: 'Ends',
      early: 'May end earlier',
      details: 'View official offer',
      verified: 'Verified on',
      empty: 'No current promotions.',
      disclaimer: 'Always confirm the official terms before paying.',
      error: 'Promotions could not be loaded.',
      retry: 'Retry',
      national: 'Nationwide',
      regional: 'Outside Greater Buenos Aires',
    },
    pt: {
      title: 'Descontos no transporte',
      intro: 'Benefícios vigentes, verificados em fontes oficiais.',
      amba: 'Disponíveis na Grande Buenos Aires',
      other: 'Outras províncias',
      cap: 'Limite',
      expires: 'Termina',
      early: 'Pode terminar antes',
      details: 'Ver oferta oficial',
      verified: 'Verificadas em',
      empty: 'Não há promoções vigentes.',
      disclaimer: 'Confirme sempre as condições oficiais antes de pagar.',
      error: 'Não foi possível carregar as promoções.',
      retry: 'Tentar novamente',
      national: 'Todo o país',
      regional: 'Fora da Grande Buenos Aires',
    },
  };
  return copy[promotionLocale()];
}

function promotionLogo(brand) {
  const logo = el('div', `promo-logo promo-logo-${brand}`);
  const brands = {
    uala: { label: 'Ualá', html: '<span>Ualá</span>' },
    naranjax: { label: 'Naranja X', html: '<span>Naranja</span><b>X</b>' },
    macro: { label: 'Macro con MODO', html: '<span class="macro-symbol" aria-hidden="true"><i></i><i></i><i></i></span><span>Macro</span><small>MODO</small>' },
    galicia: { label: 'Galicia con MODO', html: '<span>Galicia</span><small>MODO</small>' },
  };
  const selected = brands[brand] || { label: brand, html: esc(brand) };
  logo.setAttribute('role', 'img');
  logo.setAttribute('aria-label', selected.label);
  logo.innerHTML = selected.html;
  return logo;
}

function promotionDate(value) {
  const tags = { es: 'es-AR', en: 'en-GB', pt: 'pt-BR' };
  return new Intl.DateTimeFormat(tags[promotionLocale()], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(new Date(value));
}

function promotionIsActive(promotion, now = Date.now()) {
  return Date.parse(promotion.startsAt) <= now && now <= Date.parse(promotion.endsAt);
}

function promotionCard(promotion) {
  const ui = promotionUi();
  const copy = promotion.copy[promotionLocale()] || promotion.copy.es;
  const card = el('article', 'promo-card');
  const head = el('div', 'promo-card-head');
  head.appendChild(promotionLogo(promotion.brand));
  head.appendChild(textEl('span', 'promo-scope', promotion.scope === 'national' ? ui.national : ui.regional));
  card.appendChild(head);

  const body = el('div', 'promo-card-body');
  body.appendChild(textEl('strong', 'promo-discount', promotion.discount));
  body.appendChild(textEl('h3', 'promo-title', copy.title));
  card.appendChild(body);

  const facts = el('dl', 'promo-facts');
  const capTerm = textEl('dt', null, ui.cap);
  const capValue = textEl('dd', null, copy.cap);
  const dateTerm = textEl('dt', null, ui.expires);
  const dateValue = textEl('dd', null, promotionDate(promotion.endsAt));
  facts.append(capTerm, capValue, dateTerm, dateValue);
  card.appendChild(facts);
  card.appendChild(textEl('p', 'promo-condition', copy.condition));
  if (promotion.mayEndEarly) card.appendChild(textEl('span', 'promo-warning', ui.early));

  const link = textEl('a', 'promo-link', `${ui.details} ↗`);
  link.href = promotion.source;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', `${ui.details}: ${copy.title}`);
  card.appendChild(link);
  return card;
}

async function renderPromos(signal) {
  const view = $('#view');
  const ui = promotionUi();
  view.innerHTML = '';
  view.appendChild(spinner());
  try {
    if (!promotionsCache) {
      const response = await fetch('/data/promotions.json', { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      promotionsCache = await response.json();
    }
    if (signal?.aborted || S.view !== 'promos') return;
    const current = promotionsCache.promotions.filter((promotion) => promotionIsActive(promotion));
    const amba = current.filter((promotion) => promotion.scope === 'national');
    const other = current.filter((promotion) => promotion.scope === 'other-regions');
    view.innerHTML = '';

    const page = el('section', 'promos-view');
    const heading = el('header', 'promos-heading');
    heading.appendChild(textEl('h2', null, ui.title));
    heading.appendChild(textEl('p', null, ui.intro));
    page.appendChild(heading);

    if (!current.length) page.appendChild(stateBox(ui.empty));
    if (amba.length) {
      page.appendChild(textEl('h3', 'promos-group-title', ui.amba));
      const grid = el('div', 'promo-grid');
      amba.forEach((promotion) => grid.appendChild(promotionCard(promotion)));
      page.appendChild(grid);
    }
    if (other.length) {
      const details = el('details', 'promos-other');
      details.appendChild(textEl('summary', null, `${ui.other} · ${other.length}`));
      const grid = el('div', 'promo-grid');
      other.forEach((promotion) => grid.appendChild(promotionCard(promotion)));
      details.appendChild(grid);
      page.appendChild(details);
    }
    const note = el('div', 'promos-note');
    note.appendChild(textEl('span', null, `${ui.verified} ${promotionDate(`${promotionsCache.verifiedAt}T12:00:00-03:00`)}.`));
    note.appendChild(textEl('span', null, ui.disclaimer));
    page.appendChild(note);
    page.appendChild(footerNote());
    view.appendChild(page);
  } catch (error) {
    if (error?.name === 'AbortError') return;
    view.innerHTML = '';
    view.appendChild(stateBox(ui.error, '', ui.retry, () => {
      promotionsCache = null;
      route();
    }));
  }
}

/* ─────────── Vista: Cerca ─────────── */
const FILTERS = [
  { key: 'tren', label: 'Tren', icon: SVG.train },
  { key: 'subte', label: 'Subte', icon: SVG.subte },
  { key: 'bondi', label: 'Bondi', icon: SVG.bus },
  { key: 'bici', label: 'Bici', icon: SVG.bike },
];

const CAMERA_RADIUS = 500;

function nearbyCameraButton() {
  const locale = window.AndenI18n?.locale;
  const label = { en: 'Transit camera', pt: 'Visor de transporte' }[locale] || 'Visor de transporte';
  const button = el('button', 'nearby-camera-entry');
  button.type = 'button';
  button.append(el('span', null, '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6l1.5-2h5L16 6h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><circle cx="12" cy="12.5" r="3.5"/></svg>'), textEl('span', null, label));
  button.onclick = () => go('camara');
  return button;
}

async function cameraBusArrivals(place, { signal }) {
  const { id, stopCode, lat, lng } = place.board;
  if (place.region === 'rosario' || isRosarioPoint(place)) {
    const data = await api(`/api/rosario?ep=arrivals&stop=${encodeURIComponent(id)}`, { signal });
    return (data.arrivals || []).filter((arrival) => Number.isFinite(Number(arrival.predictedArrivalTime))
      && Number(arrival.predictedArrivalTime) >= Date.now() - 30_000).map((arrival) => ({
      short: arrival.routeShortName,
      dest: arrival.tripHeadsign,
      secs: Math.max(0, Math.round((Number(arrival.predictedArrivalTime) - Date.now()) / 1000)),
      live: true,
    }));
  }
  if (place.region === 'bariloche') {
    const data = await apiPost('/api/nearby-bondi', {
      lat, lon: lng, radius: CAMERA_RADIUS, arrivalsLines: place.lines.slice(0, 1),
    }, { signal });
    const result = data.results?.find((item) => String(item.stop?.id) === id);
    if (!result || result.stale || data.realtime?.available === false) return { dataUnavailable: true };
    return parseBondiArrivals({ data: { entry: { arrivalsAndDepartures: result.arrivals } } });
  }
  return bondiArrivals(id, { signal, stopCode, lat, lng });
}

function cameraTrainArrivals(place, { signal }) {
  const { id, line, branch } = place.board;
  if (isUrquizaStation(id)) return urquizaArrivals(id);
  if (isBelgranoNorteStation(id)) return belgranoNorteArrivals(id, { signal });
  return trainArrivalsWithFallback(id, { signal, branch, scheduledFallback: Number(line) === 11 });
}

async function renderCamera(signal) {
  const view = $('#view');
  view.replaceChildren(spinner());
  try {
    const [{ mountNearbyCamera }, { nearbyCameraPlaces, cameraPlaceDetails }] = await Promise.all([
      import('/nearby-camera.mjs'), import('/lib/nearby-camera-data.mjs'),
    ]);
    if (!isCurrentViewLoad(signal)) return;
    const geolocation = geolocationProvider();
    const locale = window.AndenI18n?.locale || 'es';
    const nativeIos = Boolean(window.webkit?.messageHandlers?.andenLocation || window.webkit?.messageHandlers?.andenFavorites);
    const externalCamera = nativeIos && window.AndenNativeCamera !== true
      ? `https://anden.vercel.app${locale === 'es' ? '/' : `/${locale}/`}#v=camara` : null;
    mountNearbyCamera(view, {
      signal, locale, externalCamera, distance: distValueText, eta: etaText,
      initialLocation: S.loc && { latitude: S.loc.lat, longitude: S.loc.lng },
      locate: (onPosition, onError) => {
        if (!geolocation) { onError(); return null; }
        return geolocation.watchPosition((position) => onPosition(position.coords), onError, {
          ...DEVICE_LOCATION_OPTIONS, andenCamera: true,
        });
      },
      clearLocation: (id) => geolocation?.clearWatch(id),
      openBoard: (place) => go('board', place.board),
      async loadPlaces(point, requestSignal) {
        const location = { lat: point.latitude, lng: point.longitude };
        const [catalogs, bus, bikes] = await Promise.allSettled([
          loadCatalogs(),
          apiPost('/api/nearby-bondi', { lat: location.lat, lon: location.lng, radius: CAMERA_RADIUS, arrivalsLines: [] }, { signal: requestSignal })
            .catch((error) => { if (error.message === 'http 400') return null; throw error; }),
          biciStations({ location, signal: requestSignal }),
        ]);
        return {
          partial: [catalogs, bus, bikes].some((result) => result.status === 'rejected'),
          places: nearbyCameraPlaces({
            location, radius: CAMERA_RADIUS,
            trains: S.trainCat,
            subway: S.subteCat,
            busLines: bus.value,
            bikes: bikes.value,
          }),
        };
      },
      async loadDetails(place, requestSignal) {
        if (place.mode === 'bici') {
          const bikes = await biciStations({ location: place, signal: requestSignal });
          const [current] = nearbyCameraPlaces({ location: place, bikes: bikes.filter((bike) => String(bike.id) === place.board.id) });
          if (current) place = current;
          else return { state: 'unavailable' };
        }
        return cameraPlaceDetails(place, {
          busArrivals: cameraBusArrivals,
          trainArrivals: cameraTrainArrivals,
          subwayStatus: (station) => subteOperationalStatus(station.name, station.board.line),
          subwayArrivals: (station, { signal }) => subteArrivals(station.name, { signal, line: station.board.line }),
        }, { signal: requestSignal });
      },
    });
  } catch {
    if (isCurrentViewLoad(signal)) view.replaceChildren(stateBox(
      t('Error al cargar'), '', t('Reintentar'), route,
    ));
  }
}

async function loadCercaRows(signal, modes = null, throwOnFailure = false, identities = null) {
  const rows = [];
  const want = (mode) => modeSelected(mode) && (!modes || modes.has(mode));
  const jobs = [];
  if (want('tren')) jobs.push(collectTrains(rows, signal, identities));
  if (want('subte')) jobs.push(collectSubte(rows, signal, identities));
  if (want('bondi')) jobs.push(collectBondi(rows, signal, identities));
  if (want('bici')) jobs.push(collectBici(rows, signal, identities));
  const jobResults = await Promise.allSettled(jobs);
  const failed = jobResults.filter((result) => result.status === 'rejected').length;
  const partial = failed > 0 || jobResults.some((result) => result.status === 'fulfilled' && result.value?.partial);
  const dataIssues = jobResults.flatMap((result) => result.status === 'fulfilled' && result.value?.dataIssue ? [result.value.dataIssue] : []);
  const coverageLimited = jobResults.some((result) => result.status === 'fulfilled' && result.value?.coverageLimited);
  if (throwOnFailure && jobs.length && failed === jobs.length) throw new Error('transportes temporalmente inalcanzables');
  return { rows, partial, coverageLimited, dataIssues };
}

const nearbyBusLineSnapshots = new Map();
const nearbyBusDirectionRegions = (() => {
  try { return JSON.parse(storageGet('anden.nearby-direction-regions.v1', '{}')) || {}; } catch { return {}; }
})();

function nearbyBusRegion(point) {
  if (isRosarioPoint(point)) return 'rosario';
  if (isPuertoMadrynPoint(point)) return 'puerto-madryn';
  const lat = Number(point?.lat), lng = Number(point?.lng ?? point?.lon);
  if (lat >= -41.32 && lat <= -40.94 && lng >= -71.66 && lng <= -70.98) return 'bariloche';
  return 'amba';
}
function nearbyBusLineIdentity(line) {
  return ['bondi', String(line), 'line'].map(nearbyIdentityPart).join(':');
}
function nearbyFavoriteBusLines() {
  const region = nearbyBusRegion(S.loc);
  const lines = new Set(S.favs.filter((favorite) => favorite.mode === 'bondi' && favorite.line
    && nearbyBusRegion(favorite) === region).map((favorite) => busLineGroup(favorite.line)));
  for (const key of S.nearbyDirectionFavs) {
    if (!key.startsWith('bondi:')) continue;
    const parts = key.split(':').map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
    const inferred = parts[3]?.startsWith('rosario:') ? 'rosario'
      : parts[3]?.startsWith('madryn-') ? 'puerto-madryn' : 'amba';
    if ((nearbyBusDirectionRegions[key] || inferred) === region && parts[1]) lines.add(busLineGroup(parts[1]));
  }
  return lines;
}
function nearbyBusRequestLines(identities = null) {
  const lines = nearbyFavoriteBusLines();
  if (S.expandedBusLine && S.expandedBusRegion === nearbyBusRegion(S.loc)) lines.add(S.expandedBusLine);
  return [...lines].filter((line) => (!S.transportFocus || (S.transportFocus.mode === 'bondi' && String(S.transportFocus.lineGroup) === line))
    && (!identities || identities.has(nearbyBusLineIdentity(line)))).slice(0, 40);
}
function nearbyBusSnapshotKey(line) {
  return [nearbyBusRegion(S.loc), Number(S.loc?.lat).toFixed(5), Number(S.loc?.lng).toFixed(5),
    nearbyRadiusM(), nearbyAlternatives(), String(line)].join('|');
}
function rememberNearbyBusLine(line, rows) {
  const key = nearbyBusSnapshotKey(line);
  nearbyBusLineSnapshots.delete(key);
  nearbyBusLineSnapshots.set(key, { rows, fetchedAt: Date.now() });
  while (nearbyBusLineSnapshots.size > 80) nearbyBusLineSnapshots.delete(nearbyBusLineSnapshots.keys().next().value);
}
function cachedNearbyBusLine(line) {
  const snapshot = nearbyBusLineSnapshots.get(nearbyBusSnapshotKey(line));
  if (!snapshot || Date.now() - snapshot.fetchedAt >= 30_000) return null;
  const elapsed = (Date.now() - snapshot.fetchedAt) / 1000;
  return snapshot.rows.map((row) => ({ ...row, directions: (row.directions || []).map((direction) => ({
    ...direction, secs: direction.secs == null ? null : Math.max(0, direction.secs - elapsed),
  })) }));
}
function groupNearbyBusLines(rows) {
  const groups = new Map();
  const result = [];
  for (const row of rows) {
    if (!row.overview || row.mode !== 'bondi') { result.push(row); continue; }
    const line = String(row.lineGroup || busLineGroup(row.badgeText));
    let group = groups.get(line);
    if (!group) {
      group = { ...row, busLineCard: true, id: `line:${line}`, lineGroup: line, branch: '',
        title: `Línea ${line}`, busRows: [], directions: [] };
      groups.set(line, group);
      result.push(group);
    }
    group.busRows.push(row);
    group.directions.push(...(row.directions || []));
    group.d = Math.min(group.d ?? Infinity, row.d ?? Infinity);
  }
  return result;
}
function applyBusDesign(node, line, row = {}) {
  const routeId = row.directions?.find((direction) => direction.routeId)?.routeId;
  const design = globalThis.AndenBusDesigns?.get(line, { region: nearbyBusRegion(S.loc), routeId });
  const body = design?.body || row.badgeColor || busColor(line);
  node.style.setProperty('--bus-body', body);
  node.style.setProperty('--bus-ink', design?.ink || badgeTextColor(body));
  node.style.setProperty('--bus-accent', design?.accent || body);
  node.style.setProperty('--bus-third', design?.third || design?.accent || body);
  if (node.classList.contains('badge')) {
    node.classList.add('bus-line-badge');
    node.style.background = body;
    node.style.color = design?.ink || badgeTextColor(body);
  }
}
function syncNearbyBusLineState(wrapper) {
  const row = wrapper._busLineRow;
  if (!row) return;
  const favorite = nearbyRowIsFavorite(row);
  const expanded = favorite || (S.expandedBusLine === String(row.lineGroup)
    && S.expandedBusRegion === nearbyBusRegion(S.loc));
  wrapper.dataset.favorite = String(favorite);
  wrapper.dataset.refreshEnabled = String(!wrapper.hidden && expanded);
  wrapper.classList.toggle('is-favorite', favorite);
  wrapper.classList.toggle('is-expanded', expanded);
  const trigger = $('.bus-line-trigger', wrapper);
  trigger.setAttribute('aria-expanded', String(expanded));
  trigger.setAttribute('aria-label', `${t('Línea')} ${row.lineGroup}. ${t(expanded ? 'Ocultar ramales y sentidos' : 'Ver ramales y sentidos')}`);
  trigger.disabled = favorite;
  $('.bus-line-heading', wrapper).hidden = !expanded;
  const details = $('.bus-line-details', wrapper);
  details.hidden = !expanded;
  if (!expanded && details.contains(document.activeElement)) trigger.focus({ preventScroll: true });
  $('.bus-line-close', wrapper).hidden = !expanded || favorite;
  if (expanded && !details.children.length) paintNearbyBusLineDetails(wrapper);
}
function paintNearbyBusLineDetails(wrapper) {
  const details = $('.bus-line-details', wrapper);
  const focused = details.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = focused?.closest('[data-direction-favorite-key]')?.dataset.directionFavoriteKey;
  const focusLabel = focused?.getAttribute('aria-label');
  details.replaceChildren();
  for (const row of wrapper._busLineRow.busRows) {
    row.nearbyOrder = wrapper._busLineRow.nearbyOrder;
    details.appendChild(overviewCardEl(row));
  }
  if (focused) {
    const target = [...details.querySelectorAll('button, a')].find((element) => (
      (focusKey ? element.closest('[data-direction-favorite-key]')?.dataset.directionFavoriteKey === focusKey : true)
      && element.getAttribute('aria-label') === focusLabel
    ));
    (target || $('.bus-line-trigger', wrapper)).focus({ preventScroll: true });
  }
}
function updateNearbyBusLineRows(wrapper, row) {
  if (!row) return;
  // Conservamos destinos guardados cuando una respuesta parcial no los incluye.
  const previous = wrapper._busLineRow;
  const incoming = row.busRows.map((item) => ({ ...item, directions: [...(item.directions || [])] }));
  for (const old of previous.busRows) {
    const saved = old.directions.filter((arrival) => isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(old, arrival)));
    const match = incoming.find((item) => item.branch === old.branch);
    if (!match) {
      if (saved.length || nearbyRowIsFavorite(old)) incoming.push({ ...old,
        directions: old.directions.map((arrival) => ({ ...arrival, secs: null, live: false })), fetchedAt: null });
      continue;
    }
    for (const arrival of saved) {
      if (!match.directions.some((item) => nearbyDirectionFavoriteKey(match, item) === nearbyDirectionFavoriteKey(old, arrival))) {
        match.directions.push({ ...arrival, secs: null, live: false });
      }
    }
  }
  wrapper._busLineRow = { ...row, nearbyOrder: previous.nearbyOrder, busRows: incoming,
    directions: incoming.flatMap((item) => item.directions || []) };
  paintNearbyBusLineDetails(wrapper);
  syncNearbyBusLineState(wrapper);
  setNearbyQuickFilterData(wrapper, { ...wrapper._busLineRow,
    directions: incoming.flatMap((item) => item.directions || []) });
}
async function loadNearbyBusLine(wrapper) {
  const row = wrapper._busLineRow;
  const line = String(row.lineGroup);
  const cached = cachedNearbyBusLine(line);
  if (cached) {
    const grouped = groupNearbyBusLines(groupNearbyBranches(cached))[0];
    updateNearbyBusLineRows(wrapper, grouped);
    return;
  }
  if (wrapper._busLineController) return;
  const controller = new AbortController();
  const signal = S.viewController?.signal;
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const context = nearbyBusSnapshotKey(line);
  wrapper._busLineController = controller;
  wrapper.setAttribute('aria-busy', 'true');
  const status = $('.bus-line-status', wrapper);
  status.className = 'bus-line-status bus-line-loading';
  status.textContent = t('Consultando arribos…');
  status.hidden = false;
  try {
    const rows = [];
    const state = await collectBondi(rows, controller.signal, null, [line]);
    if (controller.signal.aborted || signal?.aborted || !wrapper.isConnected || context !== nearbyBusSnapshotKey(line)) return;
    if (!rows.length && state.partial && !state.queryStatus) throw new Error('arribos temporalmente inalcanzables');
    const group = groupNearbyBusLines(groupNearbyBranches(rows.filter((item) => String(item.lineGroup) === line)))[0];
    if (group) updateNearbyBusLineRows(wrapper, group);
    else {
      const queryStatus = state.queryStatus || { state: 'no-coverage', reason: 'no-matching-stops', provider: null };
      updateNearbyBusLineRows(wrapper, { ...row, busRows: row.busRows.map((item) => ({ ...item,
        arrivalsRequested: true, queryStatus, fetchedAt: null,
        dataUnavailable: ['query-failed', 'no-coverage'].includes(queryStatus.state),
        directions: item.directions.map((arrival) => ({ ...arrival, secs: null, live: false, queryStatus })),
      })) });
    }
    status.hidden = !state.partial;
    status.className = 'bus-line-status bus-line-loading';
    status.textContent = state.partial ? t('Datos parciales') : '';
  } catch (error) {
    if (controller.signal.aborted || signal?.aborted || !wrapper.isConnected) return;
    const unavailable = { ...row, busRows: row.busRows.map((item) => ({ ...item, dataUnavailable: true,
      arrivalsRequested: true, fetchedAt: null, queryStatus: { state: 'query-failed', reason: 'network-error', provider: null },
      directions: item.directions.map((arrival) => ({ ...arrival, secs: null, live: false,
        queryStatus: { state: 'query-failed', reason: 'network-error', provider: null } })) })) };
    updateNearbyBusLineRows(wrapper, unavailable);
    status.className = 'bus-line-status bus-line-error';
    status.textContent = t('No pudimos consultar los arribos. Probá abrir la línea nuevamente.');
    status.hidden = false;
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (wrapper._busLineController === controller) {
      wrapper._busLineController = null;
      wrapper.removeAttribute('aria-busy');
    }
  }
}
function closeNearbyBusLine(wrapper) {
  wrapper._busLineController?.abort();
  wrapper._busLineController = null;
  wrapper.removeAttribute('aria-busy');
  const status = $('.bus-line-status', wrapper);
  status.hidden = true;
  status.textContent = '';
  if (S.expandedBusLine === String(wrapper._busLineRow.lineGroup)) S.expandedBusLine = null;
  syncNearbyBusLineState(wrapper);
}
function nearbyBusLineCardEl(row) {
  const wrapper = el('article', 'overview-card bus-line-card');
  wrapper._busLineRow = row;
  wrapper.dataset.transportMode = 'bondi';
  wrapper.dataset.nearbyCardIdentity = nearbyBusLineIdentity(row.lineGroup);
  wrapper.dataset.nearbyOrder = String(row.nearbyOrder);
  setNearbyQuickFilterData(wrapper, row);
  applyBusDesign(wrapper, row.lineGroup, row);
  const trigger = el('button', 'bus-line-trigger');
  trigger.type = 'button';
  trigger.classList.toggle('is-long-label', String(row.lineGroup).length > 3);
  trigger.appendChild(textEl('span', 'bus-line-number', row.lineGroup));
  const heading = el('div', 'bus-line-heading');
  heading.appendChild(textEl('strong', null, t('Colectivo')));
  heading.appendChild(textEl('span', null, t('Elegí un sentido')));
  const close = textEl('button', 'bus-line-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', `${t('Cerrar línea')} ${row.lineGroup}`);
  const details = el('div', 'bus-line-details');
  details.id = `nearby-bus-details-${encodeURIComponent(row.lineGroup)}`;
  trigger.setAttribute('aria-controls', details.id);
  const status = el('p', 'bus-line-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  wrapper.append(trigger, heading, close, status, details);
  trigger.addEventListener('click', () => {
    if (wrapper.classList.contains('is-favorite')) return;
    if (S.expandedBusLine === String(row.lineGroup)) return closeNearbyBusLine(wrapper);
    const grid = wrapper.closest('.nearby-results .list');
    for (const other of grid?.querySelectorAll(':scope > .bus-line-card') || []) {
      if (other !== wrapper && !other.classList.contains('is-favorite')) closeNearbyBusLine(other);
    }
    S.expandedBusLine = String(row.lineGroup);
    S.expandedBusRegion = nearbyBusRegion(S.loc);
    syncNearbyBusLineState(wrapper);
    void loadNearbyBusLine(wrapper);
  });
  close.addEventListener('click', () => {
    closeNearbyBusLine(wrapper);
    trigger.focus({ preventScroll: true });
  });
  wrapper.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !wrapper.classList.contains('is-favorite')) {
      closeNearbyBusLine(wrapper);
      trigger.focus({ preventScroll: true });
    }
  });
  syncNearbyBusLineState(wrapper);
  return wrapper;
}

function prepareCercaRows(rows) {
  const visibleRows = groupNearbyBusLines(groupNearbyBranches(rows.filter((row) => (
    modeSelected(row.mode)
    && transportFocusMatches(row)
  ))));
  visibleRows.sort((a, b) => (a.d ?? 1e12) - (b.d ?? 1e12));
  visibleRows.forEach((row, index) => { row.nearbyOrder = index; });
  return orderNearbyRows(visibleRows);
}

async function refreshVisibleNearbyCards(grid, signal, tracker) {
  const cards = nearbyGridCards(grid);
  tracker.reconcile(cards);
  const refreshable = tracker.eligible(cards).filter((card) => !card.classList.contains('bus-line-card')
    || card.classList.contains('is-expanded') || card.classList.contains('is-favorite'));
  if (!refreshable.length) return;
  const modes = new Set(refreshable.map((card) => card.dataset.transportMode).filter(Boolean));
  if (!modes.size) return;
  const identities = new Set(refreshable.map((card) => card.dataset.nearbyCardIdentity));
  const data = await loadCercaRows(signal, modes, true, identities);
  if (!isCurrentViewLoad(signal)) return;
  const replacements = new Map(prepareCercaRows(data.rows).map((row) => {
    const node = rowEl(row);
    return [node.dataset.nearbyCardIdentity, node];
  }));
  let replaced = 0;
  refreshable.forEach((card) => {
    const replacement = replacements.get(card.dataset.nearbyCardIdentity);
    if (!replacement) return;
    if (card.classList.contains('bus-line-card')) {
      updateNearbyBusLineRows(card, replacement._busLineRow);
    } else {
      const wasExpanded = card.querySelector('.overview-open[aria-expanded="true"]');
      card.replaceWith(replacement);
      if (wasExpanded) replacement.querySelector('.overview-open[aria-expanded="false"]')?.click();
    }
    replaced += 1;
  });
  if (!replaced && data.partial) throw new Error('arribos temporalmente inalcanzables');
  updateNearbyOnlyFavorites(grid);
  tracker.reconcile(nearbyGridCards(grid));
}

function modeFilterSummary(modes = S.modeFilters) {
  if (allModesSelected(modes)) return t('Todos los transportes');
  return FILTERS.filter((item) => modeSelected(item.key, modes))
    .map((item) => t(item.label)).join(', ');
}

function transportFilterSummary(modes = S.modeFilters, lines = S.busLineFilters) {
  const summary = [modeFilterSummary(modes)];
  if (modeSelected('bondi', modes) && lines.size) summary.push(busLineFilterSummary(lines));
  return summary.join(' · ');
}

function transportFilterTrigger() {
  const button = el('button', 'transport-filter-trigger');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', `${t('Filtrar por transporte. Podés elegir varios.')} ${transportFilterSummary()}.`);
  button.innerHTML = `<span class="transport-filter-icon" aria-hidden="true">${SVG.filter}</span><span class="transport-filter-summary">${esc(transportFilterSummary())}</span>`;
  if (!allModesSelected() || (modeSelected('bondi') && S.busLineFilters.size)) button.classList.add('is-active');
  button.onclick = () => openTransportFilter(button);
  return button;
}

function nearbyQuickFilterControl(onQueryChange) {
  const wrap = el('div', 'nearby-quick-filter-wrap');
  const label = textEl('label', 'sr-only', t('Filtrar tarjetas cercanas'));
  const field = el('div', 'nearby-quick-filter');
  const input = document.createElement('input');
  const clear = textEl('button', 'nearby-quick-filter-clear', '×');
  const status = textEl('span', 'sr-only');
  const id = 'nearby-quick-filter-input';
  const statusId = 'nearby-quick-filter-status';

  label.htmlFor = id;
  field.innerHTML = '<svg class="nearby-quick-filter-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="5.9"></circle><path d="m15.3 15.3 4.2 4.2"></path></svg>';
  input.id = id;
  input.className = 'nearby-quick-filter-input';
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = t('Filtrar línea, estación o destino');
  input.setAttribute('aria-label', t('Filtrar tarjetas cercanas'));
  input.setAttribute('aria-describedby', statusId);
  input.value = S.nearbyQuickFilter;
  clear.type = 'button';
  clear.hidden = !input.value;
  clear.setAttribute('aria-label', t('Borrar filtro rápido'));
  status.id = statusId;
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const apply = () => {
    const next = input.value.slice(0, 80);
    if (input.value !== next) input.value = next;
    S.nearbyQuickFilter = next;
    clear.hidden = !next;
    const visible = onQueryChange?.(next);
    status.textContent = normalize(next) && Number.isFinite(visible)
      ? `${visible} ${t('resultados')}` : '';
  };
  input.addEventListener('input', apply);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !input.value) return;
    event.preventDefault();
    input.value = '';
    apply();
  });
  clear.addEventListener('click', () => {
    input.value = '';
    apply();
    input.focus();
  });

  field.append(input, clear);
  wrap.append(label, field, status);
  return wrap;
}

function modeFilterBand(onQueryChange) {
  const panel = el('section', 'mode-filter-panel');
  panel.setAttribute('aria-labelledby', 'mode-filter-label');
  const heading = el('div', 'mode-filter-heading');
  heading.appendChild(textEl('span', 'mode-filter-kicker', t('Qué querés ver')));
  heading.appendChild(textEl('span', 'mode-filter-summary', modeFilterSummary()));
  panel.appendChild(heading);
  heading.firstChild.id = 'mode-filter-label';

  const chips = el('div', 'chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('Filtrar por transporte. Podés elegir varios.'));
  FILTERS.forEach((filter) => {
    const active = filter.key === 'todos' ? allModesSelected() : modeSelected(filter.key);
    const button = el('button', 'chip' + (active ? ' active' : ''));
    button.type = 'button';
    button.dataset.mode = filter.key;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', filter.key === 'todos'
      ? t('Mostrar todos los transportes')
      : `${t(filter.label)}. ${t(active ? 'Incluido' : 'No incluido')}`);
    button.innerHTML = `<span class="chip-icon" aria-hidden="true">${filter.icon}</span><span>${esc(t(filter.label))}</span>`;
    button.onclick = () => {
      S.transportFocus = null;
      if (filter.key === 'todos') selectAllModes();
      else toggleModeFilter(filter.key);
      trackAnalytics('transport_filter', { transport_type: filter.key, selection_count: S.modeFilters.size });
      route();
    };
    chips.appendChild(button);
  });
  chips.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...chips.querySelectorAll('.chip')];
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  panel.appendChild(chips);
  panel.appendChild(nearbyQuickFilterControl(onQueryChange));
  const status = textEl('p', 'sr-only', `${t('Filtros seleccionados')}: ${modeFilterSummary()}.`);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  panel.appendChild(status);
  return panel;
}

let busLineCatalogCache = null;
async function busLineCatalog() {
  if (busLineCatalogCache) return busLineCatalogCache;
  const routes = await api('data/colectivos-lineas.json').catch(() => []);
  busLineCatalogCache = [...new Set(routes.map((route) => busLineGroup(route.shortName)).filter((line) => /^\d{1,4}$/.test(line)))]
    .sort((a, b) => Number(a) - Number(b));
  return busLineCatalogCache;
}
function favoriteBusLines() {
  const stored = S.favs.filter((favorite) => favorite.mode === 'bondi' && favorite.line)
    .map((favorite) => busLineGroup(favorite.line));
  const directions = S.nearbyDirectionFavs.filter((key) => key.startsWith('bondi:'))
    .map((key) => key.split(':')[1]).filter(Boolean);
  return new Set([...stored, ...directions]);
}
function busLineFilterSummary(lines = S.busLineFilters) {
  if (!lines.size) return t('Todas las líneas');
  const sorted = [...lines].sort((a, b) => Number(a) - Number(b));
  return sorted.length <= 2 ? `${t('Líneas')} ${sorted.join(', ')}` : `${t('Líneas')} ${sorted.slice(0, 2).join(', ')} +${sorted.length - 2}`;
}
function busLineFilterControl() {
  const button = el('button', 'bus-line-filter-trigger');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', `${t('Filtrar líneas de bondi')}. ${busLineFilterSummary()}`);
  button.innerHTML = `<span class="bus-line-filter-icon" aria-hidden="true">${SVG.bus}</span><span>${esc(busLineFilterSummary())}</span><span class="bus-line-filter-chevron" aria-hidden="true">⌄</span>`;
  button.onclick = () => openBusLineFilter(button);
  return button;
}
async function openBusLineFilter(returnFocus) {
  const lines = await busLineCatalog();
  const favorites = favoriteBusLines();
  const draft = new Set(S.busLineFilters);
  const dialog = el('dialog', 'bus-line-dialog');
  dialog.setAttribute('aria-labelledby', 'bus-line-dialog-title');
  const sheet = el('div', 'bus-line-sheet');
  const head = el('header', 'bus-line-dialog-head');
  const titles = el('div');
  const eyebrow = textEl('span', 'bus-line-dialog-kicker', t('BONDIS CERCA'));
  const title = textEl('h2', null, t('Elegí tus líneas'));
  title.id = 'bus-line-dialog-title';
  titles.append(eyebrow, title);
  const close = textEl('button', 'bus-line-dialog-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', t('Cerrar'));
  close.onclick = () => dialog.close();
  head.append(titles, close);
  sheet.appendChild(head);

  const searchLabel = textEl('label', 'sr-only', t('Buscar línea de bondi'));
  const search = el('input', 'bus-line-search');
  search.type = 'search';
  search.inputMode = 'numeric';
  search.placeholder = t('Ejemplo: 60');
  search.autocomplete = 'off';
  searchLabel.htmlFor = 'bus-line-search-input';
  search.id = 'bus-line-search-input';
  sheet.append(searchLabel, search);

  const status = textEl('p', 'bus-line-dialog-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  sheet.appendChild(status);
  const options = el('div', 'bus-line-options');
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', t('Líneas de bondi'));
  sheet.appendChild(options);

  const renderOptions = () => {
    const query = search.value.replace(/\D/g, '').slice(0, 4);
    search.value = query;
    const ordered = [...lines].sort((a, b) => Number(favorites.has(b)) - Number(favorites.has(a)) || Number(a) - Number(b));
    const matching = ordered.filter((line) => !query || line.startsWith(query)).slice(0, 80);
    options.innerHTML = '';
    for (const line of matching) {
      const label = el('label', 'bus-line-option');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = line;
      checkbox.checked = draft.has(line);
      checkbox.onchange = () => {
        if (checkbox.checked) draft.add(line);
        else draft.delete(line);
        renderOptions();
      };
      const number = textEl('span', 'bus-line-number', line);
      label.append(checkbox, number);
      if (favorites.has(line)) label.appendChild(textEl('span', 'bus-line-favorite', `★ ${t('Favorita')}`));
      options.appendChild(label);
    }
    if (!matching.length) options.appendChild(textEl('p', 'bus-line-no-results', t('No encontramos esa línea.')));
    status.textContent = `${draft.size ? `${draft.size} ${t('seleccionadas')}` : t('Todas seleccionadas')} · ${matching.length} ${t('resultados')}`;
  };
  search.addEventListener('input', renderOptions);
  renderOptions();

  const actions = el('footer', 'bus-line-dialog-actions');
  const clear = textEl('button', 'bus-line-clear', t('Todas'));
  clear.type = 'button';
  clear.onclick = () => { draft.clear(); renderOptions(); search.focus(); };
  const apply = textEl('button', 'bus-line-apply', t('Aplicar filtro'));
  apply.type = 'button';
  apply.onclick = () => {
    saveBusLineFilters(draft);
    trackAnalytics('bus_line_filter', { selection_count: draft.size });
    dialog.close('apply');
    route();
  };
  actions.append(clear, apply);
  sheet.appendChild(actions);
  dialog.appendChild(sheet);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (dialog.returnValue !== 'apply') returnFocus?.focus();
  }, { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
  search.focus();
}

async function openTransportFilter(returnFocus) {
  const lines = await busLineCatalog();
  const favorites = favoriteBusLines();
  const draftModes = new Set(S.modeFilters);
  const draftLines = new Set(S.busLineFilters);
  const dialog = el('dialog', 'transport-filter-dialog');
  dialog.setAttribute('aria-labelledby', 'transport-filter-title');
  const sheet = el('div', 'transport-filter-sheet');
  const head = el('header', 'transport-filter-head');
  const titles = el('div');
  titles.appendChild(textEl('span', 'transport-filter-kicker', t('Filtros seleccionados')));
  const title = textEl('h2', null, t('Qué querés ver'));
  title.id = 'transport-filter-title';
  titles.appendChild(title);
  const close = textEl('button', 'transport-filter-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', t('Cerrar'));
  close.onclick = () => dialog.close();
  head.append(titles, close);
  sheet.appendChild(head);

  const summary = textEl('p', 'transport-filter-current');
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  sheet.appendChild(summary);

  const modes = el('div', 'transport-mode-options');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', t('Filtrar por transporte. Podés elegir varios.'));
  sheet.appendChild(modes);

  const busDetails = el('details', 'transport-bus-lines');
  const busSummary = el('summary', 'transport-bus-lines-summary');
  busSummary.innerHTML = `<span aria-hidden="true">${SVG.bus}</span><strong>${esc(t('Líneas de bondi'))}</strong><small></small>`;
  busDetails.appendChild(busSummary);
  const busPanel = el('div', 'transport-bus-lines-panel');
  const searchLabel = textEl('label', 'sr-only', t('Buscar línea de bondi'));
  const search = el('input', 'bus-line-search');
  search.type = 'search';
  search.inputMode = 'numeric';
  search.placeholder = t('Ejemplo: 60');
  search.autocomplete = 'off';
  search.id = 'transport-bus-line-search';
  searchLabel.htmlFor = search.id;
  const busStatus = textEl('p', 'bus-line-dialog-status');
  busStatus.setAttribute('role', 'status');
  busStatus.setAttribute('aria-live', 'polite');
  const options = el('div', 'bus-line-options transport-bus-line-options');
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', t('Líneas de bondi'));
  busPanel.append(searchLabel, search, busStatus, options);
  busDetails.appendChild(busPanel);
  sheet.appendChild(busDetails);

  const renderBusOptions = () => {
    const query = search.value.replace(/\D/g, '').slice(0, 4);
    search.value = query;
    const ordered = [...lines].sort((a, b) => (
      Number(draftLines.has(b)) - Number(draftLines.has(a))
      || Number(favorites.has(b)) - Number(favorites.has(a))
      || Number(a) - Number(b)
    ));
    const matching = ordered.filter((line) => !query || line.startsWith(query)).slice(0, 24);
    options.innerHTML = '';
    matching.forEach((line) => {
      const label = el('label', 'bus-line-option');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = line;
      checkbox.checked = draftLines.has(line);
      checkbox.onchange = () => {
        if (checkbox.checked) draftLines.add(line);
        else draftLines.delete(line);
        renderState();
        renderBusOptions();
      };
      label.append(checkbox, textEl('span', 'bus-line-number', line));
      if (favorites.has(line)) label.appendChild(textEl('span', 'bus-line-favorite', `★ ${t('Favorita')}`));
      options.appendChild(label);
    });
    if (!matching.length) options.appendChild(textEl('p', 'bus-line-no-results', t('No encontramos esa línea.')));
    busStatus.textContent = `${draftLines.size ? `${draftLines.size} ${t('seleccionadas')}` : t('Todas seleccionadas')} · ${matching.length} ${t('resultados')}`;
  };

  const renderState = () => {
    summary.textContent = modeFilterSummary(draftModes);
    busDetails.hidden = !draftModes.has('bondi');
    if (busDetails.hidden) busDetails.open = false;
    busSummary.querySelector('small').textContent = busLineFilterSummary(draftLines);
  };

  FILTERS.forEach((filter) => {
    const label = el('label', 'transport-mode-option');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.value = filter.key;
    checkbox.checked = draftModes.has(filter.key);
    const icon = el('span', 'transport-mode-icon');
    icon.innerHTML = filter.icon;
    icon.setAttribute('aria-hidden', 'true');
    label.append(checkbox, icon, textEl('span', null, t(filter.label)));
    checkbox.onchange = () => {
      if (checkbox.checked) draftModes.add(filter.key);
      else if (draftModes.size > 1) draftModes.delete(filter.key);
      else checkbox.checked = true;
      renderState();
    };
    modes.appendChild(label);
  });

  search.addEventListener('input', renderBusOptions);
  renderState();
  renderBusOptions();

  const actions = el('footer', 'transport-filter-actions');
  const reset = textEl('button', 'transport-filter-reset', t('Restablecer'));
  reset.type = 'button';
  reset.onclick = () => {
    draftModes.clear();
    VALID_MODES.forEach((mode) => draftModes.add(mode));
    draftLines.clear();
    [...modes.querySelectorAll('input')].forEach((input) => { input.checked = true; });
    search.value = '';
    renderState();
    renderBusOptions();
  };
  const apply = textEl('button', 'transport-filter-apply', t('Aplicar filtro'));
  apply.type = 'button';
  apply.onclick = () => {
    saveModeFilters(draftModes);
    saveBusLineFilters(draftLines);
    trackAnalytics('transport_filter', { transport_type: 'multiple', selection_count: draftModes.size });
    dialog.close('apply');
    route();
  };
  actions.append(reset, apply);
  sheet.appendChild(actions);
  dialog.appendChild(sheet);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (dialog.returnValue !== 'apply') returnFocus?.focus();
  }, { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
  close.focus();
}

async function renderCerca(signal) {
  const view = $('#view');
  view.innerHTML = '';
  const layout = el('section', 'nearby-layout');
  const rail = el('aside', 'nearby-rail');
  const results = el('section', 'nearby-results');
  const guide = installGuide();
  if (guide) rail.appendChild(guide);
  if (S.loc) rail.appendChild(locationBar());
  const listEl = el('div');
  listEl.className = 'nearby-list';
  results.appendChild(listEl);
  layout.appendChild(rail);
  layout.appendChild(results);
  view.appendChild(layout);
  view.appendChild(footerNote());

  if (!S.loc && !S.locationAttempted) {
    listEl.appendChild(spinner('Buscando tu ubicación…'));
    if (await useDeviceLocation()) return route();
  }
  if (!S.loc) {
    listEl.innerHTML = '';
    listEl.appendChild(locationUnavailableState());
    listEl.appendChild(nearbyCameraButton());
    return;
  }
  await loadCatalogs();
  if (!isCurrentViewLoad(signal)) return;
  listEl.innerHTML = '';
  const context = el('div', 'nearby-context');
  let grid = null;
  const refreshIndicator = autoRefreshIndicator();
  const staticPuertoMadryn = modeSelected('bondi') && isPuertoMadrynPoint(S.loc);
  const contextTitle = el('div', 'nearby-context-title');
  contextTitle.appendChild(textEl('h2', null, S.transportFocus ? S.transportFocus.label : t('Cerca tuyo')));
  if (!S.transportFocus) contextTitle.appendChild(nearbyCameraButton());
  if (S.transportFocus) {
    const clearFocus = textEl('button', 'nearby-focus-clear', t('Ver todos'));
    clearFocus.type = 'button';
    clearFocus.onclick = () => {
      S.transportFocus = null;
      selectAllModes();
      route();
    };
    contextTitle.appendChild(clearFocus);
  }
  context.appendChild(contextTitle);
  context.appendChild(modeFilterBand(() => updateNearbyOnlyFavorites(grid)));
  if (!staticPuertoMadryn) context.appendChild(refreshIndicator);
  if (modeSelected('bondi')) context.appendChild(busRealtimeRecoveryNotice());
  if (!S.transportFocus && !allModesSelected()) {
    const notice = el('div', 'nearby-filter-notice');
    notice.setAttribute('role', 'status');
    notice.appendChild(textEl('span', null, `${t('Mostrando')}: ${modeFilterSummary()}`));
    const clearFilter = textEl('button', 'nearby-filter-clear', t('Ver todos'));
    clearFilter.type = 'button';
    clearFilter.onclick = () => {
      selectAllModes();
      route();
    };
    notice.appendChild(clearFilter);
    context.appendChild(notice);
  }
  listEl.appendChild(context);
  listEl.appendChild(spinner('Buscando transporte cerca tuyo…'));

  const data = await loadCercaRows(signal);
  if (!isCurrentViewLoad(signal)) return;
  for (const issue of data.dataIssues) {
    const copy = transportDataCopy(issue.mode, issue.provider, 'query-failed', issue.reason);
    const notice = el('aside', 'nearby-data-notice');
    notice.setAttribute('role', 'status');
    notice.appendChild(textEl('strong', null, copy.title));
    notice.appendChild(textEl('span', null, copy.detail));
    const retry = textEl('button', 'nearby-data-retry', t('Reintentar'));
    retry.type = 'button'; retry.onclick = route;
    notice.appendChild(retry); context.appendChild(notice);
  }
  const orderedRows = prepareCercaRows(data.rows);
  listEl.innerHTML = '';
  if (!orderedRows.length) {
    listEl.appendChild(context);
    if (data.dataIssues.length) return;
    if (S.transportFocus?.mode === 'bondi') {
      listEl.appendChild(focusedBusUnavailableCard(S.transportFocus));
      listEl.appendChild(stateBox(
        t('Sin ETA para esta línea.'),
        t('No encontramos una parada cercana con datos vigentes.')
      ));
      return;
    }
    if (data.partial) {
      listEl.appendChild(stateBox(partialNearbyText(), 'Reintentá en un momento.'));
      return;
    }
    const title = S.transportFocus ? t('No encontramos esa línea cerca.') : t('Nada dentro de ') + distValueText(nearbyRadiusM());
    listEl.appendChild(stateBox(title, t('Probá ampliar el radio desde Ajustes o cambiar tu dirección.')));
    return;
  }
  listEl.appendChild(context);
  grid = el('div', 'list');
  grid.classList.toggle('has-compact-buses', orderedRows.some((row) => row.busLineCard));
  for (const r of orderedRows) grid.appendChild(rowEl(r));
  grid.appendChild(nearbyOnlyFavoritesControl(grid));
  const favoritesEmpty = el('div', 'nearby-favorites-empty', t('No hay favoritos cerca.'));
  favoritesEmpty.hidden = true;
  const quickFilterEmpty = el('div', 'nearby-quick-filter-empty', t('Sin resultados cerca.'));
  quickFilterEmpty.hidden = true;
  listEl.appendChild(favoritesEmpty);
  listEl.appendChild(grid);
  listEl.appendChild(quickFilterEmpty);
  updateNearbyOnlyFavorites(grid);
  void startNearbyCardsAutoRefresh(grid, signal, refreshIndicator);
}

function focusedBusUnavailableCard(focus) {
  const card = el('article', 'overview-card focused-bus-unavailable');
  card.dataset.transportMode = 'bondi';
  card.setAttribute('role', 'status');
  const head = el('div', 'overview-head');
  const badge = el('div', 'badge', esc(focus.lineGroup));
  badge.style.background = busColor(focus.lineGroup);
  const title = el('div', 'overview-title');
  title.appendChild(el('strong', null, esc(focus.label || `${t('Línea ')}${focus.lineGroup}`)));
  title.appendChild(el('span', 'overview-context', t('Colectivo')));
  head.appendChild(badge);
  head.appendChild(title);
  card.appendChild(head);
  const unavailable = el('div', 'overview-direction');
  unavailable.appendChild(el('div', 'overview-destination', t('Datos temporalmente no disponibles')));
  unavailable.appendChild(el('time', 'overview-eta no-eta', t('Sin ETA')));
  card.appendChild(unavailable);
  return card;
}

/* ─────────── Vista: Cómo llegar beta ─────────── */
function routeModeLabel(mode) {
  return mode === 'bondi' ? 'Colectivo' : mode === 'subte' ? 'Subte' : mode === 'tren' ? 'Tren' : 'Transporte';
}

function routeEta(seconds) {
  if (!Number.isFinite(Number(seconds))) return null;
  return etaText(Math.max(0, Number(seconds)));
}

function routeArrivalChoice(seconds) {
  if (!Number.isFinite(Number(seconds))) return null;
  if (Number(seconds) <= 30) return 'Llegás al que está llegando';
  return `Llegás al de ${Math.max(1, Math.round(Number(seconds) / 60))} min`;
}

function routeStatus(leg) {
  if (leg.dataStatus === 'en-vivo') return { className: 'live', label: 'En vivo' };
  if (leg.dataStatus === 'programado') return { className: 'scheduled', label: 'Horario programado' };
  if (leg.dataStatus === 'sentido-no-confirmado') return { className: 'muted', label: 'Sentido sin confirmar' };
  return { className: 'muted', label: 'Sin dato de llegada' };
}

function routeDirectionLabel(leg) {
  const liveDirection = String(leg.selectedArrival?.destination || '').replace(/^a\s+/i, '').trim();
  if (liveDirection) return liveDirection;
  return String(leg.direction || '').split('$')[0].split('(')[0].trim();
}

function walkingStep(title, detail) {
  const step = el('div', 'route-walk');
  const icon = el('span', 'route-walk-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="13" cy="4" r="2"/><path d="m10 22 2-7-3-3 2-5 4 3 3 1"/><path d="m15 22-2-6 3-3"/></svg>';
  step.appendChild(icon);
  const copy = el('span', 'route-walk-copy');
  copy.appendChild(textEl('strong', null, title));
  if (detail) copy.appendChild(textEl('small', null, detail));
  step.appendChild(copy);
  return step;
}

function routeSubteStatus(status, stationName) {
  if (!status) return null;
  const note = el('a', `route-subte-status is-${status.status}`);
  note.href = status.officialUrl || SUBTE_OFFICIAL_STATUS_URL;
  note.target = '_blank';
  note.rel = 'noopener noreferrer';
  note.appendChild(textEl('strong', null, subteStatusLabel(status)));
  note.appendChild(textEl('span', null, `${stationName}: ${status.reason ? t(status.reason) : t('Ver información oficial.')}`));
  return note;
}

function transportLeg(leg) {
  const item = el('section', `route-leg route-leg-${leg.mode}`);
  const marker = el('span', 'route-leg-marker');
  marker.innerHTML = modeSvg(leg.mode === 'bondi' ? 'bus' : leg.mode);
  marker.setAttribute('aria-hidden', 'true');
  const content = el('div', 'route-leg-content');
  const top = el('div', 'route-leg-top');
  const line = textEl('strong', 'route-line', `${routeModeLabel(leg.mode)} ${leg.line}`);
  const selectedArrival = leg.mode === 'bondi' && !leg.selectedArrival?.live ? null : leg.selectedArrival;
  const status = routeStatus(leg.mode === 'bondi' && !selectedArrival ? { ...leg, dataStatus: null } : leg);
  const badge = textEl('span', `route-data ${status.className}`, status.label);
  top.appendChild(line); top.appendChild(badge); content.appendChild(top);
  const direction = routeDirectionLabel(leg);
  if (direction) content.appendChild(textEl('div', 'route-direction', `Hacia ${direction}`));
  content.appendChild(textEl('div', 'route-stop', `Subí en ${leg.board.name}`));
  const boardStatus = routeSubteStatus(leg.stationStatus?.board, leg.board.name);
  if (boardStatus) content.appendChild(boardStatus);
  if (Number.isFinite(leg.board.matchMeters)) {
    content.appendChild(textEl('div', 'route-match', `Parada verificada a ${leg.board.matchMeters} m del punto oficial.`));
  }
  if (selectedArrival) {
    const reachable = textEl('div', 'route-reachable', routeArrivalChoice(selectedArrival.seconds));
    reachable.setAttribute('role', 'status');
    content.appendChild(reachable);
    if (selectedArrival.routeShortName && selectedArrival.routeShortName !== leg.line) {
      content.appendChild(textEl('div', 'route-branch', `Ramal ${selectedArrival.routeShortName}`));
    }
  }
  const arrivals = el('div', 'route-arrivals');
  (leg.arrivals || []).filter((arrival) => arrival.reachable && (leg.mode !== 'bondi' || arrival.live)).slice(0, 3).forEach((arrival) => {
    const kind = arrival.live ? 'live' : 'scheduled';
    const pill = textEl('span', `route-arrival ${kind}${arrival.selected ? ' selected' : ''}`, routeEta(arrival.seconds) || 'sin hora');
    pill.title = `${arrival.selected ? 'Próxima opción alcanzable. ' : ''}${arrival.live ? 'Predicción en vivo' : 'Horario programado'}`;
    arrivals.appendChild(pill);
  });
  if (arrivals.childNodes.length) content.appendChild(arrivals);
  content.appendChild(textEl('div', 'route-alight', `Bajá en ${leg.alight.name}`));
  const alightStatus = routeSubteStatus(leg.stationStatus?.alight, leg.alight.name);
  if (alightStatus) content.appendChild(alightStatus);
  if (Number.isFinite(leg.board.lat) && Number.isFinite(leg.board.lng)) {
    const map = textEl('a', 'route-stop-link', 'Ver parada exacta ↗');
    map.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${leg.board.lat},${leg.board.lng}`)}`;
    map.target = '_blank'; map.rel = 'noopener noreferrer';
    content.appendChild(map);
  }
  item.appendChild(marker); item.appendChild(content);
  return item;
}

function itineraryCard(route, index) {
  const card = el(index ? 'details' : 'article', `route-card${index ? ' alternative' : ' primary'}`);
  card.dataset.reachability = route.reachability || 'planned';
  const header = index ? el('summary', 'route-card-summary') : el('header', 'route-card-summary');
  const main = el('span', 'route-card-title');
  const primaryLabel = route.reachability === 'confirmed' || route.reachability === 'walk-only'
    ? 'Mejor opción alcanzable' : 'Mejor opción estimada';
  main.appendChild(textEl('small', null, index ? `Alternativa ${index + 1}` : primaryLabel));
  const total = Number(route.totalMinutes) || Number(route.durationMinutes) || 0;
  const approximate = route.reachability === 'planned' || route.reachability === 'partial';
  main.appendChild(textEl('strong', null, `${total} min${approximate ? ' aprox.' : ' totales'}`));
  const firstWalk = route.legs?.[0]?.walk || route.finalWalk;
  const timing = textEl('span', route.reachability === 'confirmed' ? 'route-departure actionable' : 'route-departure',
    firstWalk?.minutes ? `Caminás ${firstWalk.minutes} min` : route.walkOnly ? 'Todo caminando' : 'Horario estimado');
  header.appendChild(main); header.appendChild(timing); card.appendChild(header);
  const body = el('div', 'route-card-body');
  if (route.walkMeters > 0) body.appendChild(textEl('div', 'route-walk-total', `Caminata estimada: ${Math.round(route.walkMeters)} m`));
  route.legs.forEach((leg, legIndex) => {
    const walkMinutes = Math.max(0, Number(leg.walk?.minutes) || 0);
    const title = walkMinutes ? `Caminás ${walkMinutes} min aprox.` : legIndex ? 'Combinás en la misma parada' : 'Ya estás en la parada';
    body.appendChild(walkingStep(title, legIndex ? `Combinación hacia ${leg.board.name}.` : `Hasta ${leg.board.name}.`));
    body.appendChild(transportLeg(leg));
  });
  const last = route.legs.at(-1);
  if (route.finalWalk?.minutes) {
    body.appendChild(walkingStep(`Caminás ${route.finalWalk.minutes} min aprox.`, last ? `Desde ${last.alight.name} hasta tu destino.` : 'Todo el recorrido es caminando.'));
  }
  card.appendChild(body);
  return card;
}

function routePlanningLoader() {
  const loader = el('section', 'route-planning-loader');
  loader.setAttribute('role', 'status');
  loader.setAttribute('aria-live', 'polite');

  const animation = el('div', 'route-planning-animation');
  animation.setAttribute('aria-hidden', 'true');
  const track = el('span', 'route-planning-track');
  track.appendChild(el('i', 'route-planning-station start'));
  track.appendChild(el('i', 'route-planning-line'));
  track.appendChild(el('i', 'route-planning-vehicle'));
  track.appendChild(el('i', 'route-planning-station end'));
  animation.appendChild(track);
  loader.appendChild(animation);

  loader.appendChild(textEl('strong', 'route-planning-title', 'Armando tu recorrido'));
  loader.appendChild(textEl('p', 'route-planning-copy', 'Cruzamos recorridos, caminatas y próximos arribos.'));

  const steps = el('div', 'route-planning-steps');
  ['Recorrido', 'Servicios', 'Arribos'].forEach((label) => steps.appendChild(textEl('span', null, label)));
  steps.setAttribute('aria-hidden', 'true');
  loader.appendChild(steps);
  loader.appendChild(textEl('p', 'route-planning-time', 'Suele tardar menos de 10 segundos.'));

  const cancel = textEl('button', 'route-planning-cancel', 'Cancelar espera');
  cancel.type = 'button';
  cancel.onclick = () => go('cerca');
  loader.appendChild(cancel);
  return loader;
}

function routeFailureState() {
  const timedOut = S.routeError === 'timeout';
  const box = stateBox(
    timedOut ? 'El cálculo tardó demasiado' : 'No pudimos calcularlo ahora',
    timedOut
      ? 'Cortamos la espera para que la pantalla no quede trabada.'
      : 'Cerca sigue funcionando con todos los arribos disponibles.',
  );
  box.classList.add('route-failure');
  const actions = el('div', 'route-failure-actions');
  const retry = textEl('button', 'cta', 'Reintentar');
  retry.type = 'button';
  retry.onclick = () => calculateRoutes({ ...S.routeDestination });
  const back = textEl('button', 'cta cta-secondary', 'Volver a Cerca');
  back.type = 'button';
  back.onclick = () => go('cerca');
  actions.appendChild(retry);
  actions.appendChild(back);
  box.appendChild(actions);
  return box;
}

function renderRouteResults() {
  const host = $('#routeResults');
  if (!host) return;
  host.innerHTML = '';
  host.appendChild(busRealtimeRecoveryNotice());
  if (!S.routeDestination) {
    host.appendChild(stateBox('Elegí un destino', 'La búsqueda no queda guardada al recargar.', 'Volver a Cerca', () => go('cerca')));
    return;
  }
  if (!S.routeData && !S.routeError) {
    host.appendChild(routePlanningLoader());
    return;
  }
  if (S.routeError) {
    host.appendChild(routeFailureState());
    return;
  }
  const routes = Array.isArray(S.routeData?.routes) ? S.routeData.routes : [];
  if (!routes.length) {
    host.appendChild(stateBox('Todavía no cubrimos este recorrido', 'Probá otro destino o consultá las opciones cercanas.', 'Volver a Cerca', () => go('cerca')));
    return;
  }
  const recommendable = routes.filter((route) => route.recommendable !== false);
  if (!recommendable.length) {
    host.appendChild(stateBox('No hay un servicio alcanzable ahora', 'Los próximos salen antes de que puedas llegar. Probá actualizar en unos minutos.'));
    return;
  }
  const list = el('div', 'route-options');
  recommendable.slice(0, 3).forEach((route, index) => list.appendChild(itineraryCard(route, index)));
  host.appendChild(list);
  const note = el('aside', 'route-source-note');
  note.appendChild(textEl('strong', null, 'Cómo se calcula'));
  note.appendChild(textEl('p', null, 'USIG aporta el recorrido y sus tramos caminando. Andén descarta arribos inalcanzables.'));
  note.appendChild(textEl('p', null, 'La caminata usa 1,1 m/s y márgenes conservadores. Las aproximaciones están marcadas.'));
  host.appendChild(note);
}

function renderRuta(signal) {
  const view = $('#view');
  view.innerHTML = '';
  view.classList.add('route-view');
  const shell = el('section', 'route-shell');
  const eyebrow = textEl('div', 'route-page-eyebrow', 'CÓMO LLEGAR · BETA');
  const heading = textEl('h2', 'route-page-title', S.routeDestination?.label || '¿A dónde vas?');
  shell.appendChild(eyebrow); shell.appendChild(heading);
  if (S.loc) shell.appendChild(textEl('p', 'route-page-origin', `Desde ${S.locLabel || 'tu ubicación actual'}`));
  if (!S.routeDestination) {
    shell.appendChild(S.loc ? destinationPlanner(signal, { showHeading: false }) : locationUnavailableState());
    view.appendChild(shell); view.appendChild(footerNote());
    return;
  }
  const actions = el('div', 'route-page-actions');
  const change = textEl('button', 'route-change', 'Cambiar destino');
  change.type = 'button'; change.onclick = () => go('cerca');
  const refresh = textEl('button', 'route-refresh', 'Actualizar');
  refresh.type = 'button';
  refresh.disabled = !S.routeDestination;
  refresh.onclick = () => calculateRoutes(S.routeDestination);
  actions.appendChild(change); actions.appendChild(refresh); shell.appendChild(actions);
  const results = el('div', 'route-results'); results.id = 'routeResults'; results.setAttribute('aria-live', 'polite'); shell.appendChild(results);
  view.appendChild(shell); view.appendChild(footerNote());
  renderRouteResults();
}

function nearbyIdentitySelected(row, identities) {
  if (row.mode === 'bondi' && identities) return identities.has(nearbyBusLineIdentity(row.lineGroup));
  return !identities || identities.has(nearbyCardFavoriteKey(row));
}

async function collectTrains(rows, signal, identities = null) {
  const near = nearestPerLine(nearbyTrainVariants(), (s) => s.displayLineId)
    .filter(({ s }) => nearbyIdentitySelected({
      mode: 'tren',
      id: String(s.id),
      lineId: String(s.displayLineId || s.gerenciaId),
      branch: s.branchId,
    }, identities));
  await Promise.all(near.map(async ({ s, d }) => {
    let arrivals = [];
    let scheduled = false;
    let dataUnavailable = false;
    const dataProvider = transportSource('tren', s.id);
    if (isUrquizaStation(s.id)) {
      try {
        arrivals = await urquizaArrivals(s.id);
        scheduled = true;
      } catch (e) {
        if (signal?.aborted) throw e;
        dataUnavailable = true;
        scheduled = true;
      }
    } else if (isBelgranoNorteStation(s.id)) {
      try {
        arrivals = await belgranoNorteArrivals(s.id, { signal });
        scheduled = true;
      } catch (e) {
        if (signal?.aborted) throw e;
        dataUnavailable = true;
        scheduled = true;
      }
    } else {
      try { arrivals = await trainArrivals(s.id, { signal, branch: s.branchId }); }
      catch (e) { if (signal?.aborted) throw e; dataUnavailable = true; }
    }
    const line = trainLine(s.displayLineId || s.gerenciaId);
    const overview = trainOverviewRows(arrivals);
    rows.push({
      overview: true, mode: 'tren', id: String(s.id), title: s.nombre, d,
      lineId: String(s.displayLineId || s.gerenciaId),
      badgeText: line.code, badgeColor: line.color, tag: scheduledLineName(s.id) || line.name, tagColor: line.color,
      directions: overview.rows, hiddenDirections: overview.hidden, scheduled, lat: s.lat, lng: s.lng,
      branch: s.branchId,
      sourceWarning: s.scheduledOnly,
      sourceName: globalThis.AndenTransportDataStatus.sourceName(dataProvider),
      dataUnavailable, dataProvider, dataState: dataUnavailable ? 'query-failed' : 'empty',
      open: () => go('board', { mode: 'tren', id: s.id, name: s.nombre, lat: s.lat, lng: s.lng, line: s.displayLineId || scheduledLineName(s.id), branch: s.branchId }),
    });
  }));
}

async function collectSubte(rows, signal, identities = null) {
  const near = nearestPerLine(nearbyCandidates(S.subteCat), (s) => s.line)
    .filter(({ s }) => nearbyIdentitySelected({
      mode: 'subte',
      id: s.line + '-' + s.name,
      lineId: String(s.line),
      line: s.line,
    }, identities));
  await Promise.all(near.map(async ({ s, d }) => {
    let arrivals = [];
    let dataUnavailable = false;
    const stationStatus = subteOperationalStatus(s.name, s.line);
    if (stationStatus?.usable !== false) {
      try {
        arrivals = await subteArrivals(s.name, { signal, line: s.line });
        dataUnavailable = arrivals.dataUnavailable;
      } catch (e) {
        if (signal?.aborted) throw e;
        dataUnavailable = true;
      }
    }
    const line = subteLine(s.line);
    rows.push({
      overview: true, mode: 'subte', id: s.line + '-' + s.name, title: s.name, d,
      lineId: String(s.line),
      line: s.line,
      badgeText: line.letra, badgeColor: line.color, tag: 'Subte', tagColor: line.color,
      directions: overviewDirectionRows(arrivals), lat: s.lat, lng: s.lng,
      stationStatus, dataProvider: 'gcba', dataState: dataUnavailable ? 'query-failed' : 'empty',
      unavailableReason: arrivals.unavailableReason,
      dataUnavailable: dataUnavailable || stationStatus?.status === 'unknown',
      open: () => go('board', { mode: 'subte', id: s.line + '-' + s.name, name: s.name, line: s.line, lat: s.lat, lng: s.lng }),
    });
  }));
}

async function collectBondi(rows, signal, identities = null, requestedLines = null) {
  const arrivalsLines = requestedLines || nearbyBusRequestLines(identities);
  let lines = [];
  try { lines = await nearbyBondiLines(S.loc, { signal, arrivalsLines }); } catch (e) {
    if (signal?.aborted) throw e;
    return { partial: true };
  }
  if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
  const collected = [];
  for (const l of lines) {
    const labels = busCardLabels(l.short, l.variant);
    const color = busColor(labels.badge);
    const row = {
      overview: true, mode: 'bondi', id: l.stop.id + '|' + l.branch, title: labels.title,
      lineGroup: String(l.line), branch: String(l.branch),
      branchLabel: labels.title === 'Línea' ? '' : labels.title.replace(/^Ramal\s+/, ''),
      d: l.d, badgeText: labels.badge, badgeColor: color,
      tag: labels.tag, tagColor: color,
      lat: l.stop.lat, lng: l.stop.lng,
      directions: l.directions,
      fetchedAt: l.fetchedAt,
      stale: l.stale,
      dataUnavailable: Boolean(l.dataUnavailable),
      arrivalsRequested: l.arrivalsRequested,
      queryStatus: l.queryStatus,
      favorite: {
        mode: 'bondi', id: l.stop.id, name: prettyStop(l.stop.name),
        lat: l.stop.lat, lng: l.stop.lng, stopCode: l.stop.stopCode,
        line: l.line,
        routes: l.directions.map((direction) => direction.routeId).filter(Boolean).join(','),
      },
      open: () => go('board', {
        mode: 'bondi', id: l.stop.id, stopCode: l.stop.stopCode,
        name: prettyStop(l.stop.name), lat: l.stop.lat, lng: l.stop.lng,
        line: l.line,
        routes: l.directions.map((direction) => direction.routeId).filter(Boolean).join(','),
      }),
    };
    if (nearbyIdentitySelected(row, identities)) { rows.push(row); collected.push(row); }
  }
  for (const line of arrivalsLines) {
    const matching = collected.filter((row) => String(row.lineGroup) === line);
    if (matching.length) rememberNearbyBusLine(line, matching);
  }
  return { partial: Boolean(lines.partial), coverageLimited: Boolean(lines.coverageLimited), queryStatus: lines.queryStatus || null };
}

function compactBusVariant(variant, shortName) {
  const text = String(variant || '').trim();
  if (/^(por|x)\s+/i.test(text)) return text;
  const badge = busLineNumber(shortName);
  const shortRemainder = String(shortName || '').replace(new RegExp(`^${badge}\\s*`, 'i'), '').trim();
  return shortRemainder && shortRemainder.length <= 28 ? shortRemainder : '';
}

function busCardLabels(shortName, variant) {
  const display = busLineNumber(shortName);
  const base = busLineGroup(shortName) || display;
  const suffix = display.slice(base.length).trim();
  const letter = /^[A-Za-z]$/.test(suffix) ? suffix.toUpperCase() : '';
  const branch = letter || compactBusVariant(variant, shortName);
  return {
    badge: base,
    title: branch ? `Ramal ${branch}` : 'Línea',
    tag: 'Colectivo',
  };
}

async function collectBici(rows, signal, identities = null) {
  let sts = [];
  try { sts = await biciStations({ signal }); }
  catch (e) {
    if (signal?.aborted) throw e;
    return { partial: true, dataIssue: { mode: 'bici', provider: transportSource('bici') } };
  }
  const near = nearbyCandidates(sts);
  if (!near.length) return;
  const primary = near[0];
  const pickup = near.find(({ s }) => s.inService && Number(s.bikes) > 0) || null;
  const dropoff = near.find(({ s }) => s.inService && Number(s.docks) > 0) || null;
  const choices = [];
  const addChoice = (choice, purpose) => {
    if (!choice) return;
    const found = choices.find((item) => item.choice.s.id === choice.s.id);
    if (found) { found.purposes.push(purpose); return; }
    choices.push({ choice, purposes: [purpose] });
  };

  if (primary.s.availabilityUnknown) addChoice(primary, 'Ver estación');
  // La estación más cercana vale primero. Solo abrimos otra cuando resuelve retirar o devolver.
  if (primary.s.inService && Number(primary.s.bikes) > 0) addChoice(primary, 'Retirar bici');
  if (primary.s.inService && Number(primary.s.docks) > 0) addChoice(primary, 'Devolver bici');
  if (!choices.length) {
    addChoice(pickup, 'Retirar bici');
    addChoice(dropoff, 'Devolver bici');
  } else {
    if (!primary.s.inService || Number(primary.s.bikes) === 0) addChoice(pickup, 'Retirar bici');
    if (!primary.s.inService || Number(primary.s.docks) === 0) addChoice(dropoff, 'Devolver bici');
  }

  for (const { choice: { s, d }, purposes } of choices) {
    let sub, subCls;
    if (s.availabilityUnknown) { sub = transportDataCopy('bici', transportSource('bici'), 'query-failed', s.unavailableReason).title; subCls = 'muted'; }
    else if (!s.inService) { sub = 'Fuera de servicio'; subCls = 'muted'; }
    else {
      const availability = `${s.bikes} ${s.bikes === 1 ? 'bici' : 'bicis'} · ${s.docks} ${s.docks === 1 ? 'anclaje' : 'anclajes'}`;
      sub = `${purposes.join(' y ')} · ${availability}`;
      subCls = (s.bikes === 0 || s.docks === 0) ? 'prog' : 'live';
    }
    const row = {
      mode: 'bici', id: s.id, title: biciName(s.name), d,
      badgeSvg: SVG.bike, badgeColor: BICI_COLOR, tag: biciSystemName(), tagColor: BICI_COLOR,
      sub, subCls, lat: s.lat, lng: s.lng,
      open: () => go('board', { mode: 'bici', id: s.id, name: biciName(s.name), lat: s.lat, lng: s.lng }),
    };
    if (nearbyIdentitySelected(row, identities)) rows.push(row);
  }
}

function prettyStop(n) {
  return normalizeArgentineAddress(n) || 'Parada';
}

function rowEl(r) {
  if (r.busLineCard) return nearbyBusLineCardEl(r);
  if (r.overview) return overviewCardEl(r);
  const shell = el('div', 'row-shell');
  shell.dataset.transportMode = r.mode;
  setNearbyQuickFilterData(shell, r);
  const rowLine = el('div', 'row-line');
  const row = el('button', 'row');
  row.type = 'button';
  const badge = el('div', 'badge');
  badge.style.background = r.badgeColor;
  if (r.mode === 'bondi') applyBusDesign(badge, r.lineGroup || r.badgeText, r);
  badge.innerHTML = r.badgeSvg || esc(r.badgeText || '');
  const main = el('div', 'row-main');
  main.appendChild(el('div', 'row-title', esc(r.title)));
  const meta = el('div', 'row-meta');
  const tag = el('span', null, esc(r.tag)); tag.style.color = r.tagColor;
  meta.appendChild(tag);
  meta.appendChild(el('span', 'dist', '· ' + distText(r.d)));
  main.appendChild(meta);
  const stationFlag = subteStatusFlag(r.stationStatus, 'row-station-status');
  if (stationFlag) main.appendChild(stationFlag);
  if (r.sub) main.appendChild(el('div', 'row-sub ' + (r.subCls || 'muted'), esc(r.sub)));
  if (r.sourceWarning) main.appendChild(scheduleSourceWarning('row', r.sourceName));
  const go = el('a', 'go', '↗'); go.href = mapsHref(r);
  row.appendChild(badge); row.appendChild(main);
  row.onclick = r.open;
  rowLine.appendChild(row);
  rowLine.appendChild(go);
  shell.appendChild(rowLine);
  addNearbyFavoriteControl(shell, r);
  return shell;
}

function nearbyBusQueryMessage(status) {
  const source = status?.provider === 'gcba' ? 'GCBA'
    : ['oba', 'cuandosubo'].includes(status?.provider) ? 'SUBE' : null;
  if (status?.state === 'not-queried') return 'Por consultar';
  if (status?.state === 'no-coverage') return 'Sin cobertura';
  if (status?.state === 'partial') return 'Datos parciales';
  if (status?.state === 'query-failed') {
    if (status.reason === 'stale-response') return source ? `${source} sin actualizar` : 'Fuente sin actualizar';
    if (status.reason === 'http-error' && source) return `${source}: consulta fallida`;
    return 'Consulta fallida';
  }
  return 'Sin arribos';
}
function nearbyBusArrivalMessage(row, arrival = {}) {
  return nearbyBusQueryMessage(arrival.queryStatus || row.queryStatus || {
    state: row.arrivalsRequested === false ? 'not-queried' : row.dataUnavailable ? 'query-failed' : 'empty',
  });
}
function nearbyObservationState(row) {
  const fresh = isFreshLiveData(row.fetchedAt, row.stale);
  if (row.mode === 'bondi' && row.queryStatus?.state === 'partial') return { text: t('Datos parciales'), live: false };
  const predictions = (row.directions || []).some((arrival) => arrival.secs != null && arrival.live);
  if (row.mode === 'bondi' && fresh && !predictions) return { text: t('Consultado'), live: false };
  return { text: dataAgeText(row.fetchedAt, row.stale), live: fresh };
}
function overviewMapActionLabel(mode) {
  return mode === 'bondi' ? 'Abrir mapa y GPS oficial.' : 'Abrir mapa.';
}
function overviewCardEl(r) {
  const shell = el('article', 'overview-card');
  shell.dataset.transportMode = r.mode;
  setNearbyQuickFilterData(shell, r);
  if (r.stationStatus) shell.classList.add(`has-station-status-${r.stationStatus.status}`);
  const orderedDirections = (r.directions || [])
    .map((arrival, directionOrder) => ({ arrival, directionOrder }))
    .sort((a, b) => (
      Number(isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(r, b.arrival)))
      - Number(isNearbyDirectionFavorite(nearbyDirectionFavoriteKey(r, a.arrival)))
      || a.directionOrder - b.directionOrder
    ));
  const open = el('button', 'overview-open');
  open.type = 'button';
  open.setAttribute('aria-label', `${r.tag}, ${r.title}. ${overviewMapActionLabel(r.mode)}`);
  open.onclick = r.open;
  const head = el('div', 'overview-head');
  const badge = el('div', 'badge');
  badge.style.background = r.badgeColor;
  if (r.mode === 'bondi') applyBusDesign(badge, r.lineGroup || r.badgeText, r);
  badge.innerHTML = r.badgeSvg || esc(r.badgeText || '');
  const title = el('div', 'overview-title');
  title.appendChild(el('strong', null, esc(r.title)));
  title.appendChild(el('span', 'overview-context', esc(r.tag)));
  head.appendChild(badge); head.appendChild(title); open.appendChild(head);
  const stationFlag = subteStatusFlag(r.stationStatus, 'overview-station-status');
  if (stationFlag) open.appendChild(stationFlag);
  shell.appendChild(open);

  const primary = el('div', 'overview-primary-arrival');
  primary.hidden = true;
  primary.appendChild(el('time', 'overview-primary-eta'));
  const primaryFavorite = el('button', 'overview-primary-favorite');
  primaryFavorite.type = 'button';
  primaryFavorite.innerHTML = SVG.star;
  primaryFavorite.firstElementChild?.setAttribute('aria-hidden', 'true');
  primaryFavorite.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const arrival = primary._arrival;
    if (!arrival) return;
    toggleNearbyDirectionFavorite(nearbyDirectionFavoriteKey(r, arrival));
    syncNearbyDirectionFavorites(shell, r);
    const grid = shell.closest('.nearby-results .list');
    reorderNearbyGrid(grid);
    updateNearbyOnlyFavorites(grid);
    $('.overview-direction-favorite', shell)?.focus({ preventScroll: true });
  });
  primary.appendChild(primaryFavorite);
  shell.appendChild(primary);

  const directions = el('div', 'overview-directions');
  if (orderedDirections.length) {
    for (const { arrival, directionOrder } of orderedDirections) {
      const item = el('div', 'overview-direction');
      const directionOpen = el('button', 'overview-direction-open');
      directionOpen.type = 'button';
      directionOpen.setAttribute('aria-label', `${r.title}, hacia ${arrival.dest}. ${overviewMapActionLabel(r.mode)}`);
      const destination = el('div', 'overview-destination', 'a ' + esc(arrival.dest));
      if (arrival.branchLabel) destination.appendChild(el('small', 'overview-branch', esc(arrival.branchLabel)));
      const statusType = arrival.secs == null ? 'none' : arrival.live ? 'live' : 'prog';
      const statusLabel = arrival.secs == null
        ? r.mode === 'bondi' ? t(nearbyBusArrivalMessage(r, arrival)) : r.dataUnavailable ? 'Datos no disponibles' : 'Sin arribos próximos'
        : arrival.live ? 'Tiempo en vivo' : 'Horario programado';
      const status = el('span', 'overview-status ' + statusType);
      status.setAttribute('aria-label', statusLabel);
      status.title = statusLabel;
      destination.appendChild(status);
      directionOpen.appendChild(destination);
      const openDirection = () => r.mode === 'bondi' && arrival.stop ? go('board', {
        mode: 'bondi', id: arrival.stop.id, stopCode: arrival.stop.stopCode,
        name: prettyStop(arrival.stop.name), lat: arrival.stop.lat, lng: arrival.stop.lng,
        line: r.lineGroup || busLineGroup(r.badgeText),
        routes: arrival.routeId,
      }) : r.open();
      directionOpen.onclick = openDirection;
      item.appendChild(directionOpen);
      const etaOpen = el('button', 'overview-eta-open');
      etaOpen.type = 'button';
      const displayedEta = r.mode === 'bondi' && arrival.secs == null
        ? t(nearbyBusArrivalMessage(r, arrival))
        : overviewEtaText(arrival.secs);
      etaOpen.setAttribute('aria-label', `${displayedEta}, hacia ${arrival.dest}. ${overviewMapActionLabel(r.mode)}`);
      etaOpen.appendChild(el('time', 'overview-eta' + (arrival.secs == null ? ' no-eta' : ''), displayedEta));
      etaOpen.onclick = openDirection;
      item.appendChild(etaOpen);
      addNearbyDirectionFavoriteControl(item, r, arrival, directionOrder);
      directions.appendChild(item);
    }
  } else {
    const copy = r.mode !== 'bondi' && r.dataUnavailable && r.stationStatus?.usable !== false
      ? transportDataCopy(r.mode, r.dataProvider, r.dataState || 'query-failed', r.unavailableReason) : null;
    const empty = el('div', 'overview-empty', copy?.title || (r.mode === 'bondi' ? t(nearbyBusArrivalMessage(r)) : r.stationStatus?.status === 'closed'
      ? 'No está operativa' : r.stationStatus?.status === 'unknown'
        ? 'Estado sin verificar' : r.scheduled ? 'Sin horarios próximos' : 'Sin próximos arribos'));
    if (copy) { empty.classList.add('overview-data-unavailable'); empty.dataset.source = copy.source || ''; }
    directions.appendChild(empty);
  }
  if (r.hiddenDirections) directions.appendChild(el('div', 'overview-more', `+${r.hiddenDirections} ramales en el tablero`));
  shell.appendChild(directions);
  const directionToggle = el('button', 'overview-directions-toggle');
  directionToggle.type = 'button';
  directionToggle.hidden = true;
  directionToggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setNearbyOtherDirectionsExpanded(r, !nearbyOtherDirectionsExpanded(r));
    updateNearbyDirectionVisibility(shell, r);
  });
  shell.appendChild(directionToggle);
  const footer = el('div', 'overview-footer');
  const detail = el('span', 'overview-footer-detail');
  detail.appendChild(textEl('span', null, distText(r.d)));
  if (r.fetchedAt) {
    detail.appendChild(textEl('span', 'overview-footer-separator', '·'));
    const observation = nearbyObservationState(r);
    const freshness = textEl('span', 'overview-freshness', observation.text);
    if (observation.live) {
      freshness.classList.add('is-live');
      const dot = el('i', 'overview-live-dot');
      dot.setAttribute('aria-hidden', 'true');
      freshness.prepend(dot);
    }
    detail.appendChild(freshness);
  }
  footer.appendChild(detail);
  const closed = r.stationStatus?.usable === false;
  const walkLink = el('a', 'overview-go', closed ? 'Info' : 'Ir');
  walkLink.href = closed ? r.stationStatus.officialUrl : mapsHref(r);
  if (closed) { walkLink.target = '_blank'; walkLink.rel = 'noopener noreferrer'; }
  walkLink.setAttribute('aria-label', closed ? 'Ver estado oficial de la estación' : 'Caminar hasta esta parada');
  footer.appendChild(walkLink);
  shell.appendChild(footer);
  addNearbyFavoriteControl(shell, r);
  updateNearbyDirectionVisibility(shell, r);
  return shell;
}

function scheduleSourceWarning(size, sourceName = 'Metrovías') {
  const warning = el('span', 'schedule-warning schedule-warning-' + size);
  warning.setAttribute('role', 'note');
  warning.setAttribute('aria-label', 'Horario programado de ' + sourceName + '. No es tiempo real.');
  const mark = el('span', 'schedule-warning-mark', '!');
  mark.setAttribute('aria-hidden', 'true');
  const copy = el('span', 'schedule-warning-copy');
  copy.appendChild(el('strong', null, 'Horario programado'));
  warning.appendChild(mark);
  warning.appendChild(copy);
  return warning;
}
function mapsHref(r) {
  return 'https://www.google.com/maps/dir/?api=1&destination=' + r.lat + ',' + r.lng + '&travelmode=walking';
}
function officialCardLink(mode, lineId, location) {
  const rosarioBike = mode === 'bici' && isRosarioPoint(location);
  const source = rosarioBike
    ? { label: 'Registrarme o pedir ayuda', href: 'https://www.mibicitubici.gob.ar/' }
    : mode === 'tren' && Number(lineId) === 11
    ? { label: 'Horarios y recorridos oficiales', href: ROCA_SOURCE_URL }
    : CARD_OFFICIAL_LINKS[mode];
  if (!source) return null;
  const link = el('a', 'official-card-link', source.label);
  link.href = source.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const linkType = mode === 'bici' ? 'ecobici' : mode === 'tren' ? 'sube' : 'payment';
  link.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: linkType }));
  link.setAttribute('aria-label', mode === 'tren' && Number(lineId) === 11
    ? 'Abrir horarios y recorridos oficiales de la línea Roca, en una pestaña nueva'
    : mode === 'bici'
    ? `Abrir registro y ayuda oficial de ${rosarioBike ? 'Mi bici tu bici' : 'BA Ecobici'}, en una pestaña nueva`
    : mode === 'tren'
      ? 'Abrir ayuda oficial de SUBE, en una pestaña nueva'
      : 'Abrir medios de pago oficiales, en una pestaña nueva');
  return link;
}

/* ─────────── Vista: Tablero ─────────── */
function cleanBusRouteIds(value) {
  return [...new Set(String(value || '').split(',')
    .map((routeId) => routeId.trim().replace(/^cuandosubo:/, ''))
    .filter((routeId) => /^[0-9A-Za-z]+_[0-9A-Za-z.-]{1,32}$/.test(routeId)))]
    .slice(0, 24);
}

function cleanBusTripRefs(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(raw.map((trip) => String(trip || '').trim())
    .filter((trip) => /^[0-9A-Za-z_.:-]{1,100}$/.test(trip)))]
    .slice(0, 24);
}

async function renderBoard(p, signal) {
  const mode = p.get('mode'), id = p.get('id');
  const stopCode = /^[A-Za-z0-9_-]{1,80}$/.test(p.get('stopCode') || '') ? p.get('stopCode') : null;
  const rawName = p.get('name') || 'Parada';
  const name = mode === 'bondi' ? prettyStop(rawName) : rawName;
  const lat = parseFloat(p.get('lat')), lng = parseFloat(p.get('lng'));
  const line = p.get('line');
  const branch = /^\d{1,6}$/.test(p.get('branch') || '') ? Number(p.get('branch')) : null;
  const busRoutes = mode === 'bondi' ? cleanBusRouteIds(p.get('routes')) : [];
  const staticPuertoMadryn = mode === 'bondi' && isPuertoMadrynPoint({ lat, lng });
  const view = $('#view');
  view.innerHTML = '';
  const install = installGuide();
  if (install) view.appendChild(install);

  if (!VALID_MODES.has(mode) || !id || id.length > 100 || name.length > 160) {
    view.appendChild(stateBox('Enlace inválido', 'Volvé al inicio para elegir una parada.'));
    return;
  }
  if (mode === 'subte') await loadCatalogs();
  if (!isCurrentViewLoad(signal)) return;
  const stationStatus = mode === 'subte' ? subteOperationalStatus(name, line) : null;
  const urquiza = mode === 'tren' && isUrquizaStation(id);
  const belgranoNorte = mode === 'tren' && isBelgranoNorteStation(id);
  const scheduledLine = scheduledLineName(id);
  const numericLine = /^\d{1,6}$/.test(line || '') ? Number(line) : null;
  const modeName = scheduledLine ? 'Estación · Línea ' + scheduledLine : mode === 'tren' && numericLine ? 'Estación · Línea ' + trainLine(numericLine).name : { tren: 'Estación', subte: 'Estación de subte', bondi: 'Parada de colectivo', bici: `Estación ${biciSystemName({ lat, lng })}` }[mode];
  const fav = { mode, id, name, lat, lng, line, branch, stopCode, routes: busRoutes.join(',') };
  const head = el('div', 'board-head');
  const top = el('div', 'board-head-top');
  const boardTrainLine = scheduledLine ? trainLine(belgranoNorte ? 61 : 71) : numericLine ? trainLine(numericLine) : null;
  const bIco = el('div', 'badge'); bIco.style.background = boardTrainLine?.color || (mode === 'bici' ? BICI_COLOR : BRAND); bIco.innerHTML = boardTrainLine?.code || modeSvg(mode);
  const tt = el('div', 'row-main');
  tt.appendChild(el('div', 'board-title', esc(name)));
  tt.appendChild(el('div', 'board-sub', esc(modeName)));
  const stationFlag = subteStatusFlag(stationStatus, 'board-station-status');
  if (stationFlag) tt.appendChild(stationFlag);
  const refreshIndicator = autoRefreshIndicator();
  if (!staticPuertoMadryn) tt.appendChild(refreshIndicator);
  const starBtn = el('button', 'starbtn');
  starBtn.type = 'button';
  starBtn.innerHTML = SVG.star;
  starBtn.firstElementChild?.setAttribute('aria-hidden', 'true');
  const updateBoardFavorite = () => {
    const on = isFav(fav);
    const label = favoriteActionLabel(on, name);
    starBtn.classList.toggle('is-favorite', on);
    starBtn.setAttribute('aria-pressed', String(on));
    starBtn.setAttribute('aria-label', label);
    starBtn.title = label;
  };
  updateBoardFavorite();
  starBtn.onclick = () => { toggleFav(fav); updateBoardFavorite(); };
  top.appendChild(bIco); top.appendChild(tt); top.appendChild(starBtn);
  head.appendChild(top);
  if (mode === 'bondi') head.appendChild(busRealtimeRecoveryNotice({ lat, lng }));
  const actions = el('div', 'board-actions');
  const closed = stationStatus?.usable === false;
  const goBtn = el('a', 'btn btn-ghost', t(closed ? 'Ver estado oficial' : 'Caminar a la parada'));
  goBtn.href = closed ? stationStatus.officialUrl : 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng + '&travelmode=walking';
  goBtn.target = '_blank';
  goBtn.rel = 'noopener noreferrer';
  actions.appendChild(goBtn);
  head.appendChild(actions);
  const officialLink = officialCardLink(mode, numericLine, { lat, lng });
  if (officialLink) head.appendChild(officialLink);
  view.appendChild(head);

  const hasMap = !isNaN(lat) && mode !== 'bici' && mode !== 'subte';
  let list;
  if (hasMap) {
    const body = el('div', 'board-body');
    const mm = el('div'); mm.id = 'minimap'; body.appendChild(mm);
    list = el('div', 'arr-list'); body.appendChild(list);
    view.appendChild(body);
  } else {
    list = el('div', 'arr-list'); view.appendChild(list);
  }
  view.appendChild(footerNote());
  list.appendChild(spinner('Buscando arribos…'));

  const updateBoard = async (initial = false) => {
    const next = el('div');
    const options = { signal, updateMap: initial, branch, lineId: numericLine, busRoutes, stationStatus };
    if (urquiza) await boardUrquiza(id, { lat, lng, name }, next, options);
    else if (belgranoNorte) await boardBelgranoNorte(id, { lat, lng, name }, next, options);
    else if (mode === 'tren') await boardTrain(id, { lat, lng, name }, next, options);
    else if (mode === 'subte') await boardSubte(name, line, next, options);
    else if (mode === 'bondi') await boardBondi(id, { lat, lng, stopCode }, next, options);
    else if (mode === 'bici') await boardBici(id, next, { ...options, location: { lat, lng } });
    if (!isCurrentViewLoad(signal)) return;
    list.replaceChildren(...next.childNodes);
  };

  try {
    await updateBoard(true);
    if (isCurrentViewLoad(signal) && !staticPuertoMadryn) {
      void startArrivalAutoRefresh(() => updateBoard(false), refreshIndicator);
    }
  } catch (e) {
    if (signal.aborted) return;
    list.innerHTML = '';
    const copy = transportDataCopy(mode, transportSource(mode, id), 'query-failed');
    list.appendChild(stateBox(copy.title, copy.detail, 'Reintentar', route));
  }
}

async function boardUrquiza(id, stop, list, options = {}) {
  list.innerHTML = '';
  if (options.updateMap !== false) drawMiniMap(stop, null, [], trainLine(71).color, SVG.train);
  const { schedule, logic } = await loadUrquizaSchedule();
  if (options.signal?.aborted) return;
  const arrivals = logic.nextScheduledArrivals(id, schedule);
  if (arrivals.length) {
    for (const arrival of arrivals.slice(0, 8)) {
      list.appendChild(arrRow('a ' + arrival.destination, arrival.secs, '<b style="color:#a16207">Horario programado</b>'));
    }
  } else {
    list.appendChild(stateBox('Servicio finalizado por hoy', 'Los horarios vuelven a mostrarse cuando empiece el próximo día operativo.'));
  }
  const card = el('section', 'schedule-card');
  card.appendChild(el('div', 'schedule-card-kicker', '! HORARIO PROGRAMADO'));
  card.appendChild(el('h2', null, 'Así calculamos esta hora'));
  card.appendChild(el('p', null, 'Usamos el horario oficial por estación y sentido.'));
  card.appendChild(el('p', null, 'No vemos la posición real del tren ni demoras.'));
  const verified = schedule.source.extractedAt ? `Fuente verificada el ${formatScheduleDate(schedule.source.extractedAt)}.` : '';
  card.appendChild(el('p', null, `${verified} Metrovías informa una variación posible de hasta tres minutos.`));
  card.appendChild(el('p', null, `Hoy aplicamos: ${scheduleDayLabel(logic.dayType(localDateInBuenosAires(), schedule))}.`));
  const page = el('a', 'schedule-card-link', 'Consultar horario oficial vigente ↗');
  page.href = URQUIZA_SOURCE_URL;
  page.target = '_blank';
  page.rel = 'noopener noreferrer';
  page.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: 'schedule' }));
  const pdf = el('a', 'schedule-card-link schedule-card-link-secondary', 'Abrir el PDF usado por Andén ↗');
  pdf.href = schedule.source.pdfUrl || URQUIZA_SOURCE_URL;
  pdf.target = '_blank';
  pdf.rel = 'noopener noreferrer';
  pdf.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: 'schedule' }));
  card.appendChild(page);
  card.appendChild(pdf);
  list.appendChild(card);
}

async function boardBelgranoNorte(id, stop, list, options = {}) {
  list.innerHTML = '';
  if (options.updateMap !== false) drawMiniMap(stop, null, [], trainLine(61).color, SVG.train);
  const arrivals = await belgranoNorteArrivals(id, { signal: options.signal });
  if (options.signal?.aborted) return;
  if (arrivals.length) {
    for (const arrival of arrivals.slice(0, 8)) {
      list.appendChild(arrRow('a ' + arrival.dest, arrival.secs, '<b style="color:#a16207">Horario programado</b>'));
    }
  } else {
    list.appendChild(stateBox('Sin horarios próximos', 'Consultá Ferrovías por cambios del servicio.'));
  }
  const card = el('section', 'schedule-card');
  card.appendChild(el('div', 'schedule-card-kicker', '! HORARIO PROGRAMADO'));
  card.appendChild(el('h2', null, 'Así calculamos esta hora'));
  card.appendChild(el('p', null, 'Consultamos el itinerario oficial de Ferrovías por estación y sentido.'));
  card.appendChild(el('p', null, 'No vemos la posición real del tren ni demoras.'));
  card.appendChild(el('p', null, 'La fuente se vuelve a consultar automáticamente.'));
  const page = el('a', 'schedule-card-link', 'Consultar horario oficial vigente ↗');
  page.href = BELGRANO_NORTE_SOURCE_URL;
  page.target = '_blank';
  page.rel = 'noopener noreferrer';
  page.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: 'schedule' }));
  card.appendChild(page);
  list.appendChild(card);
}

function localDateInBuenosAires() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const field = (type) => parts.find((part) => part.type === type).value;
  return `${field('year')}-${field('month')}-${field('day')}`;
}
function formatScheduleDate(value) {
  const [year, month, day] = String(value || '').split('-');
  return year && month && day ? `${day}/${month}/${year}` : 'la fecha indicada por Metrovías';
}
function scheduleDayLabel(type) {
  return type === 'sundayHoliday' ? 'domingo o feriado' : type === 'saturday' ? 'sábado' : 'día hábil';
}

function arrRow(dest, secs, meta, etaBig) {
  const a = el('div', 'arr');
  const m = el('div', 'arr-main');
  m.appendChild(el('div', 'arr-dest', esc(dest)));
  if (meta) m.appendChild(el('div', 'arr-meta', meta));
  a.appendChild(m);
  const e = el('div', 'arr-eta');
  e.innerHTML = etaBig != null ? etaBig : (secs == null ? '—' : secs <= 30 ? 'ahora' : Math.round(secs / 60) + ' <small>min</small>');
  a.appendChild(e);
  return a;
}
function liveDotHtml(live) { return live ? '<span class="livedot" style="display:inline-block"></span> <b style="color:var(--onTime)">En vivo</b>' : '<b style="color:var(--text2)">Programado</b>'; }

function trainScheduleSourceCard(hasRealtime) {
  const card = el('section', 'schedule-card train-source-card');
  card.appendChild(el('div', 'schedule-card-kicker', hasRealtime ? 'FUENTE OFICIAL' : '! HORARIO PROGRAMADO'));
  card.appendChild(el('h2', null, 'Datos de Trenes Argentinos'));
  card.appendChild(el('p', null, hasRealtime
    ? 'Las predicciones verdes usan estimaciones o GPS de SOFSE.'
    : 'Estos horarios son programados. No son tiempo real.'));
  card.appendChild(el('p', null, 'La disponibilidad en vivo puede variar entre servicios y ramales.'));
  const link = el('a', 'schedule-card-link', 'Consultar horarios y recorridos oficiales ↗');
  link.href = ROCA_SOURCE_URL; link.target = '_blank'; link.rel = 'noopener noreferrer';
  card.appendChild(link);
  return card;
}

async function boardTrain(id, stop, list, options = {}) {
  const isRoca = Number(options.lineId) === 11;
  const result = await trainArrivalsWithFallback(id, {
    signal: options.signal, branch: options.branch, scheduledFallback: isRoca,
  });
  const arr = result.arrivals;
  if (options.signal?.aborted) return;
  list.innerHTML = '';
  if (!arr.length) { list.appendChild(stateBox('Sin trenes ahora', 'No hay arribos en vivo para esta estación.')); }
  const vehicles = trainMapVehicles(arr);
  const incoming = arr.find((arrival) => arrival.live && arrival.loc);
  const color = incoming?.line?.color || BRAND;
  if (options.updateMap !== false) {
    await drawMiniMap(stop, vehicles, [], color, SVG.train, { sourceMode: 'tren' });
  } else {
    await updateMiniMapVehicles(vehicles, color, SVG.train, { sourceMode: 'tren' });
  }
  for (const a of arr.slice(0, 8)) {
    const branch = a.branchLabel ? ' · ' + esc(a.branchLabel) : '';
    list.appendChild(arrRow(a.dest || 'Tren', a.secs, liveDotHtml(a.live) + branch + (a.anden ? ' · And. ' + esc(a.anden) : '')));
  }
  if (isRoca) list.appendChild(trainScheduleSourceCard(arr.some((arrival) => arrival.live)));
}

function subteStationStatusCard(status) {
  const card = el('section', `subte-status-card is-${status.status}`);
  const label = subteStatusLabel(status);
  card.appendChild(textEl('div', 'subte-status-kicker', label.toUpperCase()));
  card.appendChild(textEl('h2', null, status.station || t('Estado de la estación')));
  card.appendChild(textEl('p', null, status.reason ? t(status.reason) : label));
  if (status.since) card.appendChild(textEl('p', 'subte-status-date', `${t('Desde el')} ${formatScheduleDate(status.since)}.`));
  const link = textEl('a', 'subte-status-link', `${t('Ver información oficial')} ↗`);
  link.href = status.officialUrl || SUBTE_OFFICIAL_STATUS_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: 'subte_status' }));
  card.appendChild(link);
  return card;
}

async function boardSubte(name, line, list, options = {}) {
  const status = options.stationStatus || subteOperationalStatus(name, line);
  let arr = [];
  if (status?.usable !== false) {
    try { arr = await subteArrivals(name, { signal: options.signal, line }); }
    catch (error) {
      if (options.signal?.aborted) return;
      arr.dataUnavailable = true;
    }
  }
  if (options.signal?.aborted) return;
  list.innerHTML = '';
  if (status?.status === 'closed') {
    list.appendChild(stateBox(t('Estación cerrada'), t('No mostramos arribos como utilizables.')));
  } else if (status?.status === 'unknown') {
    list.appendChild(stateBox(t('Estado sin verificar'), t('No mostramos arribos hasta validar la fuente oficial.')));
  } else if (arr.dataUnavailable) {
    const copy = transportDataCopy('subte', 'gcba', 'query-failed', arr.unavailableReason);
    list.appendChild(stateBox(copy.title, copy.detail));
  } else if (!arr.length) {
    const copy = transportDataCopy('subte', 'gcba', 'empty');
    list.appendChild(stateBox(copy.title, copy.detail));
  }
  for (const a of arr.slice(0, 8)) list.appendChild(arrRow('a ' + (a.dest || ''), a.secs, liveDotHtml(true)));
  if (status) list.appendChild(subteStationStatusCard(status));
}
async function boardBondi(stopId, stop, list, options = {}) {
  if (isRosarioPoint(stop)) return boardBondiRosario(stopId, stop, list, options);
  if (isPuertoMadrynPoint(stop)) return boardBondiPuertoMadryn(stopId, stop, list, options);
  const arr = await bondiArrivals(stopId, {
    signal: options.signal,
    stopCode: stop.stopCode,
    lat: stop.lat,
    lng: stop.lng,
  });
  if (options.signal?.aborted) return;
  if (arr.resolvedStop) {
    stop.id = arr.resolvedStop.id;
    stop.stopCode = arr.resolvedStop.stopCode;
    stop.name = arr.resolvedStop.name;
    stop.lat = arr.resolvedStop.lat;
    stop.lng = arr.resolvedStop.lng;
  }
  const requestedRoutes = cleanBusRouteIds(options.busRoutes);
  const selectedLine = /^\d{1,4}$/.test(String(options.lineId || '')) ? String(options.lineId) : '';
  const arrivalFamilies = new Set(arr.map((arrival) => busLineGroup(arrival.short)).filter(Boolean));
  const inferredLine = selectedLine || (arrivalFamilies.size === 1 ? [...arrivalFamilies][0] : '');
  const lineArrivals = inferredLine
    ? arr.filter((arrival) => busLineGroup(arrival.short) === inferredLine)
    : arr;
  const vehicleRoutes = requestedRoutes.length
    ? requestedRoutes
    : cleanBusRouteIds(lineArrivals.map((arrival) => arrival.routeId).filter(Boolean).join(','));
  const relevantArrivals = requestedRoutes.length
    ? arr.filter((arrival) => requestedRoutes.includes(String(arrival.routeId || '').replace(/^cuandosubo:/, '')))
    : inferredLine ? lineArrivals : arr;
  list.innerHTML = '';
  if (!relevantArrivals.length) {
    const copy = transportDataCopy('bondi', arr.queryStatus?.provider || null,
      arr.dataUnavailable ? 'query-failed' : 'empty', arr.queryStatus?.reason);
    list.appendChild(stateBox(copy.title, copy.detail));
  }
  const incoming = relevantArrivals.find((arrival) => arrival.veh) || relevantArrivals[0];
  const color = incoming ? busColor(busLineNumber(incoming.short)) : BRAND;
  if (options.updateMap !== false) {
    await drawMiniMap(stop, [], [], color, SVG.bus);
    setMiniMapVehicleStatus({ kind: 'loading', label: 'Buscando GPS oficial…' });
    if (vehicleRoutes.length === 1 && incoming && incoming.tripId && incoming.routeAlias?.topologyTrusted !== false) tripShape(incoming.tripId, { signal: options.signal }).then((r) => {
      if (!options.signal?.aborted && r.length && S.map) drawRoute(r, color);
    });
  } else setMiniMapVehicleStatus({ kind: 'loading', label: 'Actualizando posiciones…' });
  const vehicleResult = await bondiVehicles(stop.id || stopId, vehicleRoutes, {
    signal: options.signal,
    line: vehicleRoutes.length ? '' : inferredLine,
    priorityTrips: relevantArrivals
      .filter((arrival) => arrival.secs <= LIVE_MAP_ETA_WINDOW_SECONDS)
      .map((arrival) => arrival.tripRef),
  });
  if (options.signal?.aborted) return;
  if (vehicleResult.vehicles.length) {
    const visibleVehicles = busMapVehicles(vehicleResult.vehicles, relevantArrivals);
    const vehicleColor = busColor(busLineNumber(visibleVehicles[0]?.shortName || vehicleResult.vehicles[0].shortName));
    await updateMiniMapVehicles(visibleVehicles, vehicleColor, SVG.bus, {
      fit: options.updateMap !== false,
      sourceMode: 'bondi',
    });
    setMiniMapVehicleStatus(null);
  } else {
    clearMiniMapVehicles();
    setMiniMapVehicleStatus(vehicleResult.unavailable
      ? { kind: 'error', label: 'GPS oficial temporalmente no disponible' }
      : vehicleResult.unidentified
        ? { kind: 'empty', label: 'No pudimos identificar este ramal' }
        : { kind: 'empty', label: 'Sin posiciones recientes cerca' });
  }
  for (const a of relevantArrivals.slice(0, 10)) {
    list.appendChild(arrRow((a.short ? busLineNumber(a.short) + ' · ' : '') + 'a ' + a.dest.replace(/^a\s+/i, ''), a.secs, liveDotHtml(a.live)));
  }
  const alias = relevantArrivals.find((arrival) => arrival.routeAlias)?.routeAlias;
  if (alias) list.appendChild(busRouteAliasCard(alias));
}

async function boardBondiPuertoMadryn(stopId, stop, list, options = {}) {
  const data = await api(`api/puerto-madryn?ep=stop&id=${encodeURIComponent(stopId)}`, { signal: options.signal });
  if (options.signal?.aborted) return;
  const requestedRoutes = new Set(cleanBusRouteIds(options.busRoutes));
  const selectedLine = /^\d{1,2}$/.test(String(options.lineId || '')) ? String(options.lineId) : '';
  const routes = (data.routes || []).filter((route) => (
    (!requestedRoutes.size || requestedRoutes.has(route.id))
    && (!selectedLine || busLineNumber(route.shortName) === selectedLine)
  ));
  const routeIds = new Set(routes.map((route) => route.id));
  const topologies = (data.topologies || []).filter((topology) => routeIds.has(topology.routeId));
  list.innerHTML = '';
  if (options.updateMap !== false) {
    await drawMiniMap(stop, [], [], BRAND, SVG.bus);
    const shape = topologies.find((topology) => Array.isArray(topology.shape) && topology.shape.length)?.shape;
    if (shape) drawRoute(shape, BRAND);
  }
  setMiniMapVehicleStatus({ kind: 'empty', label: 'Sin GPS público verificado' });
  if (!routes.length) {
    list.appendChild(stateBox('Sin recorridos', 'No encontramos recorridos oficiales para esta parada.'));
  }
  for (const route of routes.slice(0, 12)) {
    const destination = String(route.description || '').split(':').at(-1).trim();
    list.appendChild(arrRow(`${busLineNumber(route.shortName)} · a ${destination}`, null, '<b style="color:var(--text2)">Recorrido oficial</b>'));
  }
  const source = el('section', 'schedule-card');
  source.appendChild(el('div', 'schedule-card-kicker', 'DATOS OFICIALES'));
  source.appendChild(el('h2', null, 'Puerto Madryn'));
  source.appendChild(el('p', null, 'Mostramos líneas, sentidos y paradas verificadas.'));
  source.appendChild(el('p', null, 'No mostramos tiempos ni posiciones sin una fuente confiable.'));
  const municipal = el('a', 'schedule-card-link', 'Abrir recorridos municipales ↗');
  municipal.href = 'https://www.madryn.gob.ar/lineas-de-transporte-urbano/';
  municipal.target = '_blank'; municipal.rel = 'noopener noreferrer';
  source.appendChild(municipal);
  const operator = el('a', 'schedule-card-link schedule-card-link-secondary', 'Abrir MadrynBus ↗');
  operator.href = 'https://madrynbus.com/web/urbano/?conf=ceferino';
  operator.target = '_blank'; operator.rel = 'noopener noreferrer';
  source.appendChild(operator);
  const sube = el('a', 'schedule-card-link schedule-card-link-secondary', 'Ayuda oficial de SUBE ↗');
  sube.href = 'https://www.argentina.gob.ar/sube/preguntas-frecuentes';
  sube.target = '_blank'; sube.rel = 'noopener noreferrer';
  source.appendChild(sube);
  source.appendChild(el('p', null, 'La fuente no identifica unidades accesibles.'));
  list.appendChild(source);
}

async function boardBondiRosario(stopId, stop, list, options = {}) {
  const data = await api(`api/rosario?ep=arrivals&stop=${encodeURIComponent(stopId)}`, { signal: options.signal });
  if (options.signal?.aborted) return;
  const arrivals = (data.arrivals || []).map((arrival) => ({
    short: arrival.routeShortName,
    dest: arrival.tripHeadsign,
    secs: Math.max(0, Math.round((Number(arrival.predictedArrivalTime) - Date.now()) / 1000)),
    live: true,
    veh: arrival.vehicle && { lat: Number(arrival.vehicle.lat), lng: Number(arrival.vehicle.lng) },
  })).filter((arrival) => arrival.short && arrival.dest && Number.isFinite(arrival.secs));
  list.innerHTML = '';
  if (!arrivals.length) list.appendChild(stateBox('Sin arribos', 'No hay predicciones oficiales recientes para esta parada.'));
  const color = arrivals[0] ? busColor(busLineNumber(arrivals[0].short)) : BRAND;
  const vehicles = arrivals.filter((arrival) => arrival.veh).map((arrival) => ({
    lat: arrival.veh.lat, lng: arrival.veh.lng, shortName: arrival.short,
  }));
  if (options.updateMap !== false) await drawMiniMap(stop, vehicles, [], color, SVG.bus, { sourceMode: 'bondi' });
  else await updateMiniMapVehicles(vehicles, color, SVG.bus, { sourceMode: 'bondi' });
  setMiniMapVehicleStatus(vehicles.length ? null : { kind: 'empty', label: 'Sin posiciones GPS recientes' });
  for (const arrival of arrivals.slice(0, 10)) {
    list.appendChild(arrRow(`${busLineNumber(arrival.short)} · a ${arrival.dest.replace(/^a\s+/i, '')}`, arrival.secs, liveDotHtml(true)));
  }
  const source = el('section', 'schedule-card');
  source.appendChild(el('div', 'schedule-card-kicker', 'FUENTE OFICIAL'));
  source.appendChild(el('h2', null, 'Movilidad Rosario'));
  source.appendChild(el('p', null, 'Predicciones y posiciones GPS oficiales de Movilidad Rosario.'));
  const link = el('a', 'schedule-card-link', 'Abrir fuente oficial ↗');
  link.href = 'https://comollego.rosario.gob.ar/'; link.target = '_blank'; link.rel = 'noopener noreferrer';
  source.appendChild(link); list.appendChild(source);
}
function busRouteAliasCard(alias) {
  const card = el('aside', 'schedule-card bus-route-alias-card');
  card.appendChild(el('div', 'schedule-card-kicker', t('! LÍNEA ACTUALIZADA')));
  card.appendChild(el('h2', null, t('La 99 ahora es el ramal B de la 106')));
  card.appendChild(el('p', null, t('Cuándo SUBO todavía informa 99. Andén muestra la denominación oficial vigente.')));
  const link = el('a', 'schedule-card-link', t('Ver cambio oficial ↗'));
  link.href = alias.serviceUrl || alias.sourceUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', () => trackAnalytics('official_link_open', { link_type: 'bus_route_change' }));
  card.appendChild(link);
  return card;
}
async function boardBici(id, list, options = {}) {
  const location = Number.isFinite(options.location?.lat) && Number.isFinite(options.location?.lng)
    ? options.location : S.loc;
  const sts = await biciStations({ signal: options.signal, location });
  if (options.signal?.aborted) return;
  const s = sts.find((x) => x.id === id);
  list.innerHTML = '';
  if (!s) { list.appendChild(stateBox('Sin datos', 'No encontramos esta estación ahora.')); return; }
  if (s.availabilityUnknown) {
    const copy = transportDataCopy('bici', isRosarioPoint(location) ? 'rosario-bikes' : 'ecobici', 'query-failed', s.unavailableReason);
    list.appendChild(stateBox(copy.title, copy.detail));
    return;
  }
  const card = el('div', 'arr');
  const main = el('div', 'arr-main');
  main.appendChild(el('div', 'arr-dest', esc(`${Number(s.bikes) || 0} ${s.bikes === 1 ? 'bici' : 'bicis'} disponibles`)));
  main.appendChild(el('div', 'arr-meta', esc(`${Number(s.docks) || 0} ${s.docks === 1 ? 'anclaje libre' : 'anclajes libres'}${s.inService ? '' : ' · fuera de servicio'}`)));
  const ico = el('div', 'arr-eta', '🚲'); ico.style.fontSize = '20px';
  card.appendChild(main); card.appendChild(ico);
  list.appendChild(card);
  list.appendChild(el('div', 'footer-note', `${biciSystemName(location)} no informa horario de arribo. Te mostramos la disponibilidad en vivo.`));
}

/* ─────────── Mini-mapa (Leaflet) ─────────── */
function destroyMap() {
  if (S.mapResizeObserver) { S.mapResizeObserver.disconnect(); S.mapResizeObserver = null; }
  if (S.vehicleGpsAgeTimer) { clearTimeout(S.vehicleGpsAgeTimer); S.vehicleGpsAgeTimer = null; }
  for (const motion of S.vehicleMotions.values()) motion.destroy();
  S.vehicleMotions.clear();
  S.vehicleMarkers.clear();
  S.vehicleDirectionAccents.clear();
  if (S.map) { S.map.remove(); S.map = null; }
  S._route = null;
}
function observeMapSize(map, node, onResize) {
  let scheduled = false;
  const resize = () => {
    scheduled = false;
    if (!map || !node.isConnected) return;
    map.invalidateSize({ pan: false, debounceMoveend: true });
    if (onResize) onResize();
  };
  const queueResize = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(resize);
  };
  if (S.mapResizeObserver) S.mapResizeObserver.disconnect();
  if ('ResizeObserver' in window) {
    S.mapResizeObserver = new ResizeObserver(queueResize);
    S.mapResizeObserver.observe(node);
  }
  queueResize();
  setTimeout(queueResize, 180);
  setTimeout(queueResize, 520);
}
function fitMiniMap(map, stop, options = {}) {
  if (!map || S.map !== map || !stop) return;
  const points = [[Number(stop.lat), Number(stop.lng)]];
  for (const marker of S.vehicleMarkers.values()) {
    const point = marker.getLatLng?.();
    if (Number.isFinite(point?.lat) && Number.isFinite(point?.lng)) points.push([point.lat, point.lng]);
  }
  if (points.length > 1) {
    map.fitBounds(points, {
      padding: [38, 38], maxZoom: 16,
      animate: Boolean(options.animate) && !reducedMotion(), duration: .65,
    });
  } else map.setView(points[0], 16, { animate: false });
}
function basemapLayer() {
  if (window.AndenBasemap) return window.AndenBasemap.createLayer();
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
}
function refreshMapProviderSwitch(host) {
  if (!host || !host._andenMap || !window.AndenBasemap) return;
  const provider = window.AndenBasemap.currentProvider(host._andenMap);
  const copy = window.AndenBasemap.switchCopy(provider);
  const lead = host.querySelector('.map-provider-lead');
  const button = host.querySelector('.map-provider-button');
  lead.textContent = copy.lead;
  button.textContent = copy.action;
  button.hidden = !copy.action;
}
function mapProviderSwitch(map) {
  const host = el('div', 'map-provider-choice');
  host._andenMap = map;
  const lead = el('span', 'map-provider-lead');
  const button = el('button', 'map-provider-button');
  button.type = 'button';
  button.onclick = () => window.AndenBasemap?.toggle(map);
  host.appendChild(lead);
  host.appendChild(button);
  refreshMapProviderSwitch(host);
  return host;
}
window.addEventListener('anden:basemap-change', () => {
  document.querySelectorAll('.map-provider-choice').forEach(refreshMapProviderSwitch);
});
function mapZoomCopy() {
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return { group: 'Map zoom', zoomIn: 'Zoom in', zoomOut: 'Zoom out' };
  if (locale === 'pt') return { group: 'Zoom do mapa', zoomIn: 'Aproximar mapa', zoomOut: 'Afastar mapa' };
  return { group: 'Zoom del mapa', zoomIn: 'Acercar mapa', zoomOut: 'Alejar mapa' };
}
function addAccessibleZoomControl(map, position = 'topleft') {
  if (!map || !L.control?.zoom) return null;
  const copy = mapZoomCopy();
  const control = L.control.zoom({
    position,
    zoomInText: '+',
    zoomOutText: '−',
    zoomInTitle: copy.zoomIn,
    zoomOutTitle: copy.zoomOut,
  }).addTo(map);
  const container = control.getContainer?.();
  if (!container) return control;
  container.classList.add('anden-map-zoom');
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', copy.group);
  const zoomIn = container.querySelector('.leaflet-control-zoom-in');
  const zoomOut = container.querySelector('.leaflet-control-zoom-out');
  if (zoomIn) {
    zoomIn.setAttribute('aria-label', copy.zoomIn);
    zoomIn.title = copy.zoomIn;
  }
  if (zoomOut) {
    zoomOut.setAttribute('aria-label', copy.zoomOut);
    zoomOut.title = copy.zoomOut;
  }
  return control;
}
function reducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function mapRotationLabel() {
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return 'Return north';
  if (locale === 'pt') return 'Voltar ao norte';
  return 'Volver al norte';
}
function configureMapRotation(map) {
  if (map.rotateControl?._link) {
    const label = mapRotationLabel();
    map.rotateControl._link.setAttribute('aria-label', label);
    map.rotateControl._link.title = label;
  }
  if (!reducedMotion()) return;
  // leaflet-rotate usa inercia propia: la apagamos para reducir movimiento.
  if (map.touchGestures) map.touchGestures._ROT_INERTIA = false;
  if (map.shiftKeyRotate) map.shiftKeyRotate._EASE = 1;
}
// Parada: pin clásico (gota) con centro blanco, anclado en la punta.
function stopDivIcon(color) {
  const html = `<svg width="30" height="40" viewBox="0 0 30 40" style="filter:drop-shadow(0 2px 2px rgba(0,0,0,.35))"><path d="M15 0C6.7 0 0 6.7 0 15c0 10.5 12.4 22.6 14.1 24.2.5.5 1.3.5 1.8 0C17.6 37.6 30 25.5 30 15 30 6.7 23.3 0 15 0z" fill="${color}"/><circle cx="15" cy="15" r="6" fill="#fff"/></svg>`;
  return L.divIcon({ className: '', html, iconSize: [30, 40], iconAnchor: [15, 40] });
}
function subteStatusDivIcon(color, status) {
  if (!status) return stopDivIcon(color);
  const warning = status.status === 'closed' ? '#B42318' : status.status === 'partial' ? '#A15C00' : '#596478';
  const html = `<span class="subte-map-pin"><svg width="30" height="40" viewBox="0 0 30 40" aria-hidden="true"><path d="M15 0C6.7 0 0 6.7 0 15c0 10.5 12.4 22.6 14.1 24.2.5.5 1.3.5 1.8 0C17.6 37.6 30 25.5 30 15 30 6.7 23.3 0 15 0z" fill="${color}"/><circle cx="15" cy="15" r="6" fill="#fff"/></svg><strong style="background:${warning}">!</strong></span>`;
  return L.divIcon({ className: 'subte-status-map-marker', html, iconSize: [36, 42], iconAnchor: [15, 40] });
}
const VEHICLE_DIRECTION_ACCENTS = [
  '#1d4ed8', '#c2410c', '#a21caf', '#047857',
  '#b91c1c', '#6d28d9', '#0369a1', '#a16207',
  '#0f766e', '#9f1239', '#4338ca', '#3f6212',
];
const VEHICLE_DIRECTION_BASE_ACCENTS = 4;
function vehicleDirectionBaseIndex(routeId) {
  const raw = String(routeId || '').split('_').at(-1);
  if (/^\d+$/.test(raw)) return Number(raw) % VEHICLE_DIRECTION_BASE_ACCENTS;
  let hash = 5381;
  for (const character of String(routeId || '')) hash = (hash * 33 + character.charCodeAt(0)) >>> 0;
  return hash % VEHICLE_DIRECTION_BASE_ACCENTS;
}
function vehicleDirectionStyles(vehicles) {
  const routeIds = [...new Set((vehicles || []).map((vehicle) => String(vehicle.routeId || '')).filter(Boolean))].sort();
  const activeRouteIds = new Set(routeIds);
  for (const routeId of S.vehicleDirectionAccents.keys()) {
    if (!activeRouteIds.has(routeId)) S.vehicleDirectionAccents.delete(routeId);
  }
  const reserved = new Set(S.vehicleDirectionAccents.values());
  for (const routeId of routeIds) {
    if (S.vehicleDirectionAccents.has(routeId)) continue;
    const base = vehicleDirectionBaseIndex(routeId);
    let accent = VEHICLE_DIRECTION_ACCENTS[base];
    for (let offset = 1; reserved.has(accent) && offset < VEHICLE_DIRECTION_ACCENTS.length; offset += 1) {
      accent = VEHICLE_DIRECTION_ACCENTS[(base + offset) % VEHICLE_DIRECTION_ACCENTS.length];
    }
    reserved.add(accent);
    S.vehicleDirectionAccents.set(routeId, accent);
  }
  return new Map(routeIds.map((routeId) => [routeId, {
    accent: S.vehicleDirectionAccents.get(routeId),
  }]));
}
// Vehículo: silueta reconocible, sin medallón. El indicador usa bearing oficial.
function relativeVehicleBearing(value, mapBearing = 0) {
  if (value == null) return null;
  const bearing = Number(value);
  const rotation = Number(mapBearing);
  if (!Number.isFinite(bearing) || bearing < 0 || bearing >= 360) return null;
  const normalizedRotation = Number.isFinite(rotation) ? rotation : 0;
  return ((bearing - normalizedRotation) % 360 + 360) % 360;
}
function miniMapBearing(map) {
  const bearing = typeof map?.getBearing === 'function' ? Number(map.getBearing()) : 0;
  return Number.isFinite(bearing) ? bearing : 0;
}
function vehDivIcon(color, glyph, options = {}) {
  const g = String(glyph || '').replace('<svg ', '<svg class="vehicle-mode-glyph" fill="currentColor" aria-hidden="true" ');
  const bearing = relativeVehicleBearing(options.bearing, options.mapBearing);
  const bearingMark = bearing != null
    ? `<span class="vehicle-bearing" style="--vehicle-bearing:${Math.round(bearing)}deg" aria-hidden="true"></span>` : '';
  const accent = options.accent || color;
  const collisionX = Number.isFinite(Number(options.collisionX)) ? Number(options.collisionX) : 0;
  const collisionY = Number.isFinite(Number(options.collisionY)) ? Number(options.collisionY) : 0;
  const collisionCount = Math.max(1, Math.round(Number(options.collisionCount) || 1));
  const collisionAnchor = collisionCount > 1
    ? `<span class="vehicle-collision-anchor" style="--collision-anchor-x:${19 - collisionX}px;--collision-anchor-y:${21 - collisionY}px" aria-hidden="true"></span>` : '';
  const collisionCountBadge = collisionCount > 1 && options.collisionLead
    ? `<span class="vehicle-collision-count" aria-hidden="true">${collisionCount}</span>` : '';
  const html = `<div class="vehicle-marker is-live" style="--vehicle-color:${color};--vehicle-accent:${accent}">
    ${collisionAnchor}
    <span class="vehicle-live-ring"></span>
    <span class="vehicle-marker-core">${g}</span>
    ${bearingMark}
    ${collisionCountBadge}
  </div>`;
  return L.divIcon({
    className: '', html, iconSize: [38, 38],
    iconAnchor: [19 - collisionX, 21 - collisionY],
  });
}
function refreshMiniMapVehicleIcons(map) {
  if (!map || S.map !== map) return;
  const mapBearing = miniMapBearing(map);
  for (const marker of S.vehicleMarkers.values()) {
    const presentation = marker._andenVehiclePresentation;
    if (!presentation) continue;
    marker.setIcon(vehDivIcon(presentation.color, presentation.glyph, {
      ...presentation.style, ...presentation.vehicle.collisionStyle,
      bearing: presentation.bearing,
      mapBearing,
    }));
    const node = marker.getElement()?.querySelector('.vehicle-marker');
    if (node) node.className = `vehicle-marker is-${marker._andenMotionState || 'live'}`;
    setMiniMapMarkerAccessibility(marker, miniMapVehicleLabel(presentation.vehicle, presentation.sourceMode));
  }
}
function userDivIcon() {
  return L.divIcon({ className: '', html: `<div style="width:16px;height:16px;border-radius:16px;background:#2D7DF6;border:2px solid #fff;box-shadow:0 0 0 5px #2D7DF633"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
}
let vehicleMotionModulePromise = null;
function loadVehicleMotionModule() {
  if (!vehicleMotionModulePromise) vehicleMotionModulePromise = import('/vehicle-motion.mjs');
  return vehicleMotionModulePromise;
}
function miniMapVehicleBadge(sourceMode = 'generic') {
  const node = document.getElementById('minimap');
  if (!node) return null;
  let badge = node.querySelector('.minimap-live-badge');
  if (!badge) {
    badge = el('span', 'minimap-live-badge');
    badge.setAttribute('role', 'status');
    badge.setAttribute('aria-live', 'off');
    badge.appendChild(el('i', 'minimap-live-dot'));
    badge.appendChild(textEl('span', 'minimap-live-label', t(sourceMode === 'bondi' ? 'GPS oficial' : 'En vivo')));
    node.appendChild(badge);
  }
  badge._andenSourceMode = sourceMode;
  return badge;
}
function setMiniMapVehicleStatus(state) {
  const node = document.getElementById('minimap');
  if (!node) return;
  let status = node.querySelector('.minimap-vehicle-status');
  if (!state) { status?.remove(); return; }
  if (!status) {
    status = el('span', 'minimap-vehicle-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    node.appendChild(status);
  }
  status.className = `minimap-vehicle-status is-${state.kind}`;
  status.textContent = t(state.label);
}
function updateMiniMapDirectionLegend(vehicles) {
  const node = document.getElementById('minimap');
  if (!node) return;
  node.querySelector('.minimap-direction-legend')?.remove();
  const directions = new Map();
  const styles = vehicleDirectionStyles(vehicles);
  for (const vehicle of vehicles || []) {
    const label = String(vehicle.direction || '').trim();
    if (!label) continue;
    const key = String(vehicle.routeId || label);
    const current = directions.get(key) || { label, count: 0, accent: styles.get(key)?.accent || BRAND };
    current.count += 1;
    directions.set(key, current);
  }
  if (directions.size < 2) return;
  const legend = el('div', 'minimap-direction-legend');
  legend.setAttribute('aria-label', t('Vehículos por sentido'));
  [...directions.values()].slice(0, 4).forEach(({ label, count, accent }) => {
    const item = el('span', 'minimap-direction-key');
    const swatch = el('i', 'minimap-direction-swatch');
    swatch.style.background = accent;
    item.appendChild(swatch);
    item.appendChild(textEl('span', null, `${label} · ${count}`));
    legend.appendChild(item);
  });
  if (directions.size > 4) {
    const remaining = directions.size - 4;
    const more = textEl('span', 'minimap-direction-more', `+${remaining}`);
    more.setAttribute('aria-label', `${remaining} ${t('sentidos más')}`);
    legend.appendChild(more);
  }
  node.appendChild(legend);
}
function updateVehicleMotionState(identity, state) {
  const marker = S.vehicleMarkers.get(identity);
  const node = marker?.getElement()?.querySelector('.vehicle-marker');
  if (node) node.className = `vehicle-marker is-${state}`;
  if (marker) marker._andenMotionState = state;
  const badge = document.querySelector('#minimap .minimap-live-badge') || miniMapVehicleBadge('generic');
  if (!badge) return;
  const states = [...S.vehicleMarkers.values()].map((item) => item._andenMotionState || 'live');
  const aggregate = states.includes('moving') ? 'moving' : states.every((item) => item === 'stale') ? 'stale' : 'live';
  badge.hidden = !states.length;
  badge.className = `minimap-live-badge is-${aggregate}`;
  badge.setAttribute('aria-label', badge._andenSourceMode === 'bondi'
    ? badge._andenGpsLabel || t('GPS oficial actualizado automáticamente')
    : aggregate === 'moving'
      ? t('Posición en vivo actualizándose suavemente')
      : t('Posición en vivo actualizada automáticamente'));
}
function clearMiniMapVehicles() {
  if (S.vehicleGpsAgeTimer) { clearTimeout(S.vehicleGpsAgeTimer); S.vehicleGpsAgeTimer = null; }
  for (const motion of S.vehicleMotions.values()) motion.destroy();
  S.vehicleMotions.clear();
  for (const marker of S.vehicleMarkers.values()) if (S.map) S.map.removeLayer(marker);
  S.vehicleMarkers.clear();
  const badge = document.querySelector('#minimap .minimap-live-badge');
  if (badge) badge.remove();
  updateMiniMapDirectionLegend([]);
}
function miniMapVehicleLabel(vehicle, sourceMode = 'generic') {
  const line = sourceMode === 'bondi' && vehicle.shortName
    ? `${t('Colectivo')} ${busLineNumber(vehicle.shortName)}`
    : sourceMode === 'tren'
      ? t('Tren')
      : sourceMode === 'subte'
        ? t('Subte')
        : sourceMode === 'bici'
          ? t('Bici')
          : t(sourceMode === 'bondi' ? 'Vehículo con GPS oficial' : 'Vehículo en vivo');
  const direction = vehicle.direction ? `${line} · ${t('Hacia')} ${vehicle.direction}` : line;
  const eta = liveMapEtaNumber(vehicle.etaSeconds);
  const withEta = eta != null
    ? `${direction} · ${etaText(eta)}`
    : sourceMode === 'bondi' ? `${direction} · ${t('GPS cercano')}` : direction;
  const base = sourceMode === 'bondi'
    ? `${withEta} · ${t('GPS oficial')} ${miniMapGpsAgeText(vehicle.observedAt)}`
    : withEta;
  const collisionCount = Math.max(1, Math.round(Number(vehicle.collisionCount) || 1));
  if (collisionCount < 2) return base;
  const collisionIndex = Math.min(collisionCount, Math.max(1, Math.round(Number(vehicle.collisionIndex) || 1)));
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return `${base} · vehicle ${collisionIndex} of ${collisionCount} at the same GPS position`;
  if (locale === 'pt') return `${base} · veículo ${collisionIndex} de ${collisionCount} na mesma posição GPS`;
  return `${base} · vehículo ${collisionIndex} de ${collisionCount} en la misma posición GPS`;
}
function setMiniMapMarkerAccessibility(marker, label) {
  if (!marker) return;
  marker.options.title = label;
  const node = marker.getElement?.();
  if (!node) return;
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', label);
  node.setAttribute('title', label);
}
function miniMapGpsAgeMinutes(observedAt, now = Date.now()) {
  return Math.max(1, Math.ceil(Math.max(0, now - Number(observedAt || now)) / 60_000));
}
function miniMapGpsAgeText(observedAt, now = Date.now()) {
  const minutes = miniMapGpsAgeMinutes(observedAt, now);
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return `${minutes} min ago`;
  if (locale === 'pt') return `há ${minutes} min`;
  return `hace ${minutes} min`;
}
function miniMapGpsCopy(vehicles, now = Date.now()) {
  const count = vehicles.length;
  const oldestObservedAt = Math.min(...vehicles.map((vehicle) => Number(vehicle.observedAt)).filter(Number.isFinite));
  const minutes = miniMapGpsAgeMinutes(oldestObservedAt, now);
  const locale = window.AndenI18n?.locale || 'es';
  if (locale === 'en') return {
    short: `${count} ${count === 1 ? 'bus' : 'buses'} · GPS ${minutes} min ago`,
    full: `${count} official GPS ${count === 1 ? 'position' : 'positions'}. Oldest updated ${minutes} min ago.`,
  };
  if (locale === 'pt') return {
    short: `${count} ${count === 1 ? 'ônibus' : 'ônibus'} · GPS há ${minutes} min`,
    full: `${count} ${count === 1 ? 'posição' : 'posições'} de GPS oficial. A mais antiga foi atualizada há ${minutes} min.`,
  };
  return {
    short: `${count} ${count === 1 ? 'colectivo' : 'colectivos'} · GPS hace ${minutes} min`,
    full: `${count} ${count === 1 ? 'posición' : 'posiciones'} GPS ${count === 1 ? 'oficial' : 'oficiales'}. La más antigua fue actualizada hace ${minutes} min.`,
  };
}
function refreshMiniMapGpsClock(vehicles) {
  if (S.vehicleGpsAgeTimer) clearTimeout(S.vehicleGpsAgeTimer);
  S.vehicleGpsAgeTimer = null;
  const badge = miniMapVehicleBadge('bondi');
  if (!badge || !vehicles.length || !S.map) return;
  const copy = miniMapGpsCopy(vehicles);
  const text = badge.querySelector('.minimap-live-label');
  if (text) text.textContent = copy.short;
  badge._andenGpsLabel = copy.full;
  badge.title = copy.full;
  badge.setAttribute('aria-label', copy.full);
  for (const marker of S.vehicleMarkers.values()) {
    const vehicle = marker._andenVehiclePresentation?.vehicle;
    if (!vehicle) continue;
    const label = miniMapVehicleLabel(vehicle, 'bondi');
    marker.setTooltipContent(esc(label));
    marker.options.title = label;
    marker.getElement()?.setAttribute('title', label);
    marker.getElement()?.setAttribute('aria-label', label);
  }
  S.vehicleGpsAgeTimer = setTimeout(() => refreshMiniMapGpsClock(vehicles), 60_000);
}
function liveMapCollisionLayout(input) {
  const vehicles = [...(input || [])];
  const groups = new Map();
  for (const vehicle of vehicles) {
    const key = `${Number(vehicle.lat).toFixed(6)}:${Number(vehicle.lng).toFixed(6)}`;
    const group = groups.get(key) || [];
    group.push(vehicle);
    groups.set(key, group);
  }
  const styles = new Map();
  for (const group of groups.values()) {
    const ordered = [...group].sort((left, right) => String(left.identity).localeCompare(String(right.identity)));
    const count = ordered.length;
    if (count < 2) continue;
    const radius = count === 2 ? 10 : count <= 4 ? 14 : Math.min(24, 12 + count * 1.5);
    ordered.forEach((vehicle, index) => {
      const angle = (Math.PI * 2 * index) / count;
      styles.set(vehicle.identity, {
        collisionX: Math.round(Math.cos(angle) * radius * 10) / 10,
        collisionY: Math.round(Math.sin(angle) * radius * 10) / 10,
        collisionCount: count,
        collisionIndex: index + 1,
        collisionLead: index === 0,
      });
    });
  }
  return vehicles.map((vehicle) => {
    const collisionStyle = styles.get(vehicle.identity);
    return collisionStyle ? {
      ...vehicle,
      collisionCount: collisionStyle.collisionCount,
      collisionIndex: collisionStyle.collisionIndex,
      collisionStyle,
    } : vehicle;
  });
}
async function updateMiniMapVehicles(input, color, glyph, options = {}) {
  if (!S.map) return;
  const sourceMode = ['bondi', 'tren', 'subte', 'bici'].includes(options.sourceMode)
    ? options.sourceMode : 'generic';
  const vehicles = liveMapCollisionLayout((Array.isArray(input) ? input : input ? [input] : [])
    .filter((vehicle) => Number.isFinite(Number(vehicle.lat)) && Number.isFinite(Number(vehicle.lng)))
    .map((vehicle, index) => ({ ...vehicle, identity: String(vehicle.id || vehicle.identity || `vehicle-${index}`) })));
  const active = new Set(vehicles.map((vehicle) => vehicle.identity));
  for (const [identity, marker] of S.vehicleMarkers) {
    if (active.has(identity)) continue;
    S.vehicleMotions.get(identity)?.destroy();
    S.vehicleMotions.delete(identity);
    S.map.removeLayer(marker);
    S.vehicleMarkers.delete(identity);
  }
  if (!vehicles.length) {
    clearMiniMapVehicles();
    return;
  }
  const directionStyles = vehicleDirectionStyles(vehicles);
  const { createVehicleMotionController } = await loadVehicleMotionModule();
  const currentMap = S.map;
  if (!currentMap) return;
  for (const vehicle of vehicles) {
    const identity = vehicle.identity;
    const markerStyle = directionStyles.get(String(vehicle.routeId || '')) || {};
    const presentation = { color, glyph, style: markerStyle, bearing: vehicle.bearing, vehicle, sourceMode };
    let marker = S.vehicleMarkers.get(identity);
    if (!marker) {
      marker = L.marker([vehicle.lat, vehicle.lng], {
        icon: vehDivIcon(color, glyph, {
          ...markerStyle, ...vehicle.collisionStyle,
          bearing: vehicle.bearing, mapBearing: miniMapBearing(currentMap),
        }), zIndexOffset: 1000,
        interactive: true, keyboard: true, title: miniMapVehicleLabel(vehicle, sourceMode),
      }).addTo(currentMap);
      marker.bindTooltip(esc(miniMapVehicleLabel(vehicle, sourceMode)), {
        direction: 'top', offset: [0, -14], className: 'vehicle-tooltip', opacity: .96,
      });
      marker._andenMotionState = 'live';
      marker._andenVehiclePresentation = presentation;
      S.vehicleMarkers.set(identity, marker);
      const motion = createVehicleMotionController({
        setPosition: (point) => S.vehicleMarkers.get(identity)?.setLatLng([point.lat, point.lng]),
        onState: ({ state }) => updateVehicleMotionState(identity, state),
        prefersReducedMotion: reducedMotion,
        staleAfterMs: 255_000,
      });
      S.vehicleMotions.set(identity, motion);
    } else {
      marker._andenVehiclePresentation = presentation;
      marker.setIcon(vehDivIcon(color, glyph, {
        ...markerStyle, ...vehicle.collisionStyle,
        bearing: vehicle.bearing, mapBearing: miniMapBearing(currentMap),
      }));
      marker.setTooltipContent(esc(miniMapVehicleLabel(vehicle, sourceMode)));
    }
    setMiniMapMarkerAccessibility(marker, miniMapVehicleLabel(vehicle, sourceMode));
    const observedAt = Number(vehicle.observedAt) || Date.now();
    const result = S.vehicleMotions.get(identity)?.update(vehicle, { identity, observedAt });
    updateVehicleMotionState(identity, result?.state || 'live');
  }
  const badge = miniMapVehicleBadge(sourceMode);
  if (badge) {
    if (sourceMode === 'bondi') refreshMiniMapGpsClock(vehicles);
    else {
      if (S.vehicleGpsAgeTimer) { clearTimeout(S.vehicleGpsAgeTimer); S.vehicleGpsAgeTimer = null; }
      badge._andenGpsLabel = null;
      const text = badge.querySelector('.minimap-live-label');
      if (text) text.textContent = t('En vivo');
      badge.title = t('Posiciones oficiales actualizadas automáticamente');
    }
  }
  updateMiniMapDirectionLegend(vehicles);
  if (options.fit && S.miniMapStop) {
    fitMiniMap(currentMap, S.miniMapStop, { animate: true });
  }
}
async function updateMiniMapVehicle(vehicle, color, glyph) {
  return updateMiniMapVehicles(vehicle ? [vehicle] : [], color, glyph);
}
async function drawMiniMap(stop, veh, route, color, ico, options = {}) {
  const node = document.getElementById('minimap');
  if (!node) return;
  const map = L.map(node, {
    zoomControl: false,
    attributionControl: false,
    dragging: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    boxZoom: false,
    keyboard: false,
    tap: false,
    zoomAnimation: !reducedMotion(),
    markerZoomAnimation: !reducedMotion(),
  });
  S.map = map;
  addAccessibleZoomControl(map);
  map.on('rotate', () => refreshMiniMapVehicleIcons(map));
  basemapLayer().addTo(map);
  L.marker([stop.lat, stop.lng], { icon: stopDivIcon(color), interactive: false, keyboard: false }).addTo(map);
  if (S.loc) L.marker([S.loc.lat, S.loc.lng], { icon: userDivIcon(), interactive: false, keyboard: false }).addTo(map);
  const vehicles = Array.isArray(veh) ? veh : veh ? [veh] : [];
  S.miniMapStop = stop;
  if (vehicles.length) await updateMiniMapVehicles(vehicles, color, ico, options);
  observeMapSize(map, node, () => fitMiniMap(map, stop));
  node.insertAdjacentElement('afterend', mapProviderSwitch(map));
}
function drawRoute(coords, color) {
  if (!S.map) return;
  if (S._route) S.map.removeLayer(S._route);
  S._route = L.polyline(coords, { color, weight: 3, opacity: .7, dashArray: '2 8', lineCap: 'round' }).addTo(S.map);
  const node = document.getElementById('minimap');
  if (!node || node.querySelector('.minimap-route-legend')) return;
  const legend = el('div', 'minimap-route-legend');
  const routeKey = el('span', 'minimap-route-key');
  routeKey.appendChild(el('i', 'minimap-route-dash'));
  routeKey.appendChild(textEl('span', null, 'Recorrido del colectivo'));
  legend.appendChild(routeKey);
  if (S.loc) {
    const userKey = el('span', 'minimap-route-key');
    userKey.appendChild(el('i', 'minimap-user-dot'));
    userKey.appendChild(textEl('span', null, 'Tu ubicación'));
    legend.appendChild(userKey);
  }
  node.appendChild(legend);
}

/* ─────────── Vista: Favoritos ─────────── */
async function renderFavoritos() {
  const view = $('#view'); view.innerHTML = '';
  const install = installGuide();
  if (install) view.appendChild(install);
  view.appendChild(el('div', 'section-h', 'Favoritos'));
  if (!S.favs.length) {
    view.appendChild(stateBox('Sin favoritos', 'Marcá una estrella desde Cerca para verla primero y guardarla acá.'));
    view.appendChild(footerNote());
    return;
  }
  const list = el('div', 'list'); view.appendChild(list); view.appendChild(footerNote());
  for (const f of S.favs) {
    const targetId = favoriteTargetId(f);
    const urquiza = f.mode === 'tren' && isUrquizaStation(targetId);
    const belgranoNorte = f.mode === 'tren' && isBelgranoNorteStation(targetId);
    const scheduledLine = scheduledLineName(targetId);
    const numericTrainLine = f.mode === 'tren' && /^\d{1,6}$/.test(f.line || '') ? trainLine(Number(f.line)) : null;
    const color = scheduledLine ? trainLine(belgranoNorte ? 61 : 71).color : numericTrainLine?.color || (f.mode === 'tren' ? BRAND : f.mode === 'subte' ? subteLine(f.line).color : f.mode === 'bici' ? BICI_COLOR : BRAND);
    const r = {
      mode: f.mode, id: targetId, title: f.name, d: S.loc ? distM(S.loc, { lat: +f.lat, lng: +f.lng }) : null,
      badgeSvg: (f.mode === 'subte' && f.line) ? null : modeSvg(f.mode),
      badgeText: scheduledLine ? trainLine(belgranoNorte ? 61 : 71).code : numericTrainLine?.code || ((f.mode === 'subte' && f.line) ? subteLine(f.line).letra : ''),
      badgeColor: color, tag: scheduledLine || numericTrainLine?.name || ({ tren: 'Tren', subte: 'Subte', bondi: 'Colectivo', bici: 'EcoBici' })[f.mode], tagColor: color,
      sub: scheduledLine ? 'Buscando horario programado…' : null, subCls: scheduledLine ? 'prog' : 'muted', lat: +f.lat, lng: +f.lng,
      sourceWarning: Boolean(scheduledLine), sourceName: belgranoNorte ? 'Ferrovías' : 'Metrovías',
      stationStatus: f.mode === 'subte' ? subteOperationalStatus(f.name, f.line) : null,
      open: () => go('board', { mode: f.mode, id: targetId, stopCode: f.stopCode, name: f.name, lat: f.lat, lng: f.lng, line: f.line, branch: f.branch, routes: f.routes }),
    };
    if (f.mode === 'tren' && !r.badgeText) { r.badgeSvg = SVG.train; }
    if (numericTrainLine) r.badgeSvg = null;
    if (scheduledLine) r.badgeSvg = null;
    const node = rowEl(r);
    list.appendChild(node);
    // próximo arribo async
    hydrateFavSub(f, node);
  }
}
async function hydrateFavSub(f, node) {
  const sub = $('.row-title', node) && node;
  const targetId = favoriteTargetId(f);
  try {
    let text = null, cls = 'live', badgeLine = null;
    if (f.mode === 'tren' && isUrquizaStation(targetId)) {
      const a = (await urquizaArrivals(targetId))[0];
      text = a ? etaText(a.secs) + ' · a ' + a.dest : 'Servicio finalizado por hoy';
      cls = a ? 'prog' : 'muted';
    }
    else if (f.mode === 'tren' && isBelgranoNorteStation(targetId)) {
      const a = (await belgranoNorteArrivals(targetId))[0];
      text = a ? etaText(a.secs) + ' · a ' + a.dest : 'Sin horarios próximos';
      cls = a ? 'prog' : 'muted';
    }
    else if (f.mode === 'tren') { const a = (await trainArrivals(targetId, { branch: f.branch }))[0]; if (a) { text = etaText(a.secs) + (a.dest ? ' · a ' + a.dest : ''); cls = a.live ? 'live' : 'prog'; } else { text = 'Sin próximos arribos'; cls = 'muted'; } }
    else if (f.mode === 'subte') {
      const status = subteOperationalStatus(f.name, f.line);
      if (status?.usable === false) { text = subteStatusLabel(status); cls = 'muted'; }
      else {
        let arrivals;
        try { arrivals = await subteArrivals(f.name, { line: f.line }); }
        catch { arrivals = []; arrivals.dataUnavailable = true; }
        const a = arrivals[0];
        if (arrivals.dataUnavailable) { text = transportDataCopy('subte', 'gcba', 'query-failed', arrivals.unavailableReason).title; cls = 'muted'; }
        else if (a) text = etaText(a.secs) + (a.dest ? ' · a ' + a.dest : '');
        else { text = transportDataCopy('subte', 'gcba', 'empty').title; cls = 'muted'; }
      }
    }
    else if (f.mode === 'bondi') { const arrivals = await bondiArrivals(targetId, { stopCode: f.stopCode, lat: f.lat, lng: f.lng }); const a = arrivals[0]; if (a) { text = etaText(a.secs) + ' en vivo'; badgeLine = busLineNumber(a.short); } else { text = arrivals.dataUnavailable ? nearbyBusQueryMessage(arrivals.queryStatus || { state: 'query-failed' }) : 'Sin próximos arribos'; cls = 'muted'; } }
    else if (f.mode === 'bici') { const sts = await biciStations(); const s = sts.find((x) => x.id === targetId); if (s) { text = s.availabilityUnknown ? transportDataCopy('bici', transportSource('bici'), 'query-failed', s.unavailableReason).title : s.bikes + ' bicis · ' + s.docks + ' anclajes'; if (s.availabilityUnknown) cls = 'muted'; } }
    if (text) {
      let subEl = $('.row-sub', node);
      if (!subEl) { subEl = el('div', 'row-sub live'); $('.row-main', node).appendChild(subEl); }
      subEl.className = 'row-sub ' + cls; subEl.textContent = text;
    }
    if (badgeLine) {
      const b = $('.badge', node); b.textContent = badgeLine; b.innerHTML = esc(badgeLine); b.style.background = busColor(badgeLine);
      const tg = $('.row-meta span', node); if (tg) tg.style.color = busColor(badgeLine);
    }
  } catch (e) {
    const copy = transportDataCopy(f.mode, transportSource(f.mode, targetId), 'query-failed');
    let sub = $('.row-sub', node);
    if (!sub) { sub = el('div', 'row-sub muted'); $('.row-main', node).appendChild(sub); }
    sub.className = 'row-sub muted'; sub.textContent = copy.title;
  }
}

/* ─────────── Vista: Mapa ─────────── */
async function renderMapa(signal) {
  const view = $('#view'); view.innerHTML = ''; view.classList.add('map-view');
  const install = installGuide();
  if (install) view.appendChild(install);
  if (!S.loc && !S.locationAttempted) await useDeviceLocation();
  if (!isCurrentViewLoad(signal)) return;
  if (S.loc) {
    view.appendChild(locationBar());
  } else {
    const choose = el('button', 'map-location-choice', 'Elegir una dirección para centrar el mapa');
    choose.type = 'button';
    choose.onclick = openLocationDialog;
    view.appendChild(choose);
  }
  const wrap = el('div', 'fullmap-wrap');
  if (install) wrap.classList.add('with-install-guide');
  const mapNode = el('div'); mapNode.id = 'bigmap';
  wrap.appendChild(mapNode); view.appendChild(wrap);
  const center = S.loc || { lat: -34.6037, lng: -58.3816 };
  const reduceMotion = reducedMotion();
  const map = L.map(mapNode, {
    zoomControl: false,
    attributionControl: true,
    rotate: true,
    touchRotate: true,
    shiftKeyRotate: true,
    dragRotate: false,
    preventPageGestures: true,
    rotateControl: { position: 'topright', behavior: 'reset', closeOnZeroBearing: true },
    inertia: !reduceMotion,
    zoomAnimation: !reduceMotion,
    fadeAnimation: !reduceMotion,
    markerZoomAnimation: !reduceMotion,
  }).setView([center.lat, center.lng], 15);
  addAccessibleZoomControl(map);
  configureMapRotation(map);
  S.map = map;
  basemapLayer().addTo(map);
  wrap.insertAdjacentElement('afterend', mapProviderSwitch(map));
  if (S.loc) L.marker([S.loc.lat, S.loc.lng], { icon: userDivIcon(), interactive: false }).addTo(map);
  await loadCatalogs();
  if (!isCurrentViewLoad(signal)) return;
  if (S.loc) {
    nearestPerLine(nearbyTrainVariants(), (s) => s.displayLineId).forEach(({ s }) => {
      const line = trainLine(s.displayLineId || s.gerenciaId);
      L.marker([s.lat, s.lng], { icon: stopDivIcon(line.color), title: 'Abrir tablero de ' + s.nombre, alt: 'Abrir tablero de ' + s.nombre }).addTo(map).on('click', () => go('board', { mode: 'tren', id: s.id, name: s.nombre, lat: s.lat, lng: s.lng, line: s.displayLineId || scheduledLineName(s.id), branch: s.branchId }));
    });
    nearestPerLine(nearbyCandidates(S.subteCat), (s) => s.line).forEach(({ s }) => {
      const line = subteLine(s.line);
      const stationStatus = subteOperationalStatus(s.name, s.line);
      const statusCopy = subteStatusLabel(stationStatus);
      const title = 'Abrir tablero de ' + s.name + (statusCopy ? `. ${statusCopy}.` : '');
      L.marker([s.lat, s.lng], { icon: subteStatusDivIcon(line.color, stationStatus), title, alt: title }).addTo(map).on('click', () => go('board', { mode: 'subte', id: s.line + '-' + s.name, name: s.name, line: s.line, lat: s.lat, lng: s.lng }));
    });
  }
  observeMapSize(map, mapNode);
}

/* ─────────── Componentes chicos ─────────── */
function spinner(msg) { const d = el('div', 'state'); d.appendChild(el('div', 'spinner')); if (msg) d.appendChild(el('div', null, esc(msg))); return d; }
function stateBox(title, msg, cta, onCta) {
  const d = el('div', 'state');
  d.appendChild(el('div', 'big', esc(title)));
  if (msg) d.appendChild(el('div', null, esc(msg)));
  if (cta) { const b = el('button', 'cta', esc(cta)); b.onclick = onCta; d.appendChild(b); }
  return d;
}
function footerNote() {
  const locale = window.AndenI18n?.locale || 'es';
  const privacyHref = locale === 'en' ? '/en/privacy.html' : locale === 'pt' ? '/pt/privacy.html' : '/privacy.html';
  const footer = el('footer', 'footer-note', `Prototipo, sin garantía. Datos de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, USIG y GCBA.<br><a href="${privacyHref}">Privacidad y seguridad</a> · <a href="https://github.com/alandaitch/anden" target="_blank" rel="noopener noreferrer">Comunidad en GitHub</a> · `);
  nativeStoreLinks(installPlatform(), 'footer-store-link', 'App Store', 'Google Play').forEach((link, index) => {
    if (index) footer.appendChild(document.createTextNode(' · '));
    footer.appendChild(link);
  });
  footer.appendChild(document.createTextNode(' · '));
  const creditText = t('Hecho por Alan Daitch + Claude + GPT');
  const credit = textEl('a', 'footer-credit', creditText);
  credit.href = 'https://www.instagram.com/p/DcbA2eOuiAa/';
  credit.target = '_blank';
  credit.rel = 'noopener noreferrer';
  credit.setAttribute('aria-label', creditText);
  footer.appendChild(credit);
  footer.appendChild(document.createTextNode(' · '));
  const reportText = t('Informar error o sugerencia');
  const report = textEl('a', 'footer-bug-report');
  report.href = 'mailto:bugs@anden.app?subject=Error%20o%20sugerencia%20en%20And%C3%A9n&body=Contanos%20qu%C3%A9%20pas%C3%B3%20o%20qu%C3%A9%20te%20gustar%C3%ADa%20mejorar.%0A%0ANo%20incluyas%20datos%20sensibles.';
  report.setAttribute('aria-label', t('Informar un error o sugerencia por correo'));
  report.title = t('Codex registra, revisa y responde cada mensaje');
  report.appendChild(el('span', 'footer-bug-report-icon', SVG.feedback));
  report.appendChild(textEl('span', null, reportText));
  footer.appendChild(report);
  return footer;
}

/* ─────────── Init ─────────── */
document.querySelectorAll('.tab').forEach((t) => { t.onclick = () => go(t.dataset.view); });
document.querySelectorAll('.tab-ico').forEach((s) => { s.innerHTML = SVG[s.dataset.ico] || ''; });
installTransportSearchButton();
$('#backBtn').onclick = () => { if (S.view !== 'camara' && history.length > 1) history.back(); else go('cerca'); };
$('#settingsBtn').onclick = openSettingsDialog;
$('#routePlannerBtn').onclick = () => go('ruta');
const scrollTopButton = $('#scrollTopBtn');
const scrollView = $('#view');
scrollView.addEventListener('scroll', () => {
  scrollTopButton.hidden = scrollView.scrollTop < 360;
});
scrollTopButton.addEventListener('click', () => {
  scrollView.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  scrollView.focus({ preventScroll: true });
});
window.AndenAnalytics?.init();
void import('/app-update.mjs').then(({ installAppUpdates }) => installAppUpdates()).catch(() => {});
void refreshBusRealtimeStatus();
void loadSubteAdvisories().then(() => renderSubteAdvisory());
setInterval(() => {
  if (!document.hidden) void refreshBusRealtimeStatus({ force: true });
}, 5 * 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return stopDeviceLocationWatch();
  void refreshBusRealtimeStatus({ force: true });
  if (S.locSource !== 'gps') return;
  useDeviceLocation().then((updated) => {
    if (updated && ['cerca', 'mapa'].includes(S.view)) route();
  });
});
route();

// The native shell can reveal the UI without waiting for tiles, analytics or icons.
window.AndenAppReady = true;
window.webkit?.messageHandlers?.andenReady?.postMessage('ready');
