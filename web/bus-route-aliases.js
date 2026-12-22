(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AndenBusRoutes = api;
}(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  // Las fuentes operativas pueden demorar una actualización administrativa.
  // Estas reglas conservan el identificador upstream y corrigen su presentación.
  const ROUTE_ALIASES = Object.freeze([Object.freeze({
    id: 'gcaba-99-to-106b-2026',
    effectiveFrom: '2026-02-12T03:00:00.000Z',
    upstreamLine: '99',
    upstreamShortNames: Object.freeze(['99', '99A']),
    upstreamRouteIds: Object.freeze(['29_2008', '29_2009', '4349']),
    canonicalLine: '106',
    canonicalBranch: 'B',
    canonicalShortName: '106B',
    officialName: 'Línea 106 · Ramal B',
    formerName: 'Línea 99',
    operator: 'Colectiveros Unidos S.A. (CUSA)',
    sourceUrl: 'https://boletinoficial.buenosaires.gob.ar/normativaba/norma/837365',
    serviceUrl: 'https://buenosaires.gob.ar/gcaba_historico/noticias/nuevo-ramal-b-de-la-linea-106-de-colectivos',
    topologyTrusted: false,
  })]);

  const clean = (value) => String(value == null ? '' : value).trim().replace(/\s+/g, ' ');

  function active(alias, at) {
    const instant = at == null ? Date.now() : Number(new Date(at));
    return Number.isFinite(instant) && instant >= Date.parse(alias.effectiveFrom);
  }

  function matchingAlias(value, at) {
    const record = value && typeof value === 'object' ? value : {};
    const routeId = clean(record.routeId || record.id);
    const shortName = clean(record.routeShortName || record.shortName || record.service).toUpperCase();
    const longName = clean(record.routeLongName || record.longName).toUpperCase();
    return ROUTE_ALIASES.find((alias) => active(alias, at) && (
      alias.upstreamRouteIds.includes(routeId)
      || alias.upstreamShortNames.includes(shortName)
      || /^J[NC][A-Z]+099$/.test(longName)
    )) || null;
  }

  function destinationFor(alias, value) {
    const routeId = clean(value && (value.routeId || value.id));
    const destination = clean(value && (value.tripHeadsign || value.destination));
    if (routeId === '29_2008' || /correo central|puerto de buenos aires/i.test(destination)) {
      return 'Puerto Madero';
    }
    if (routeId === '29_2009' || /velez sarsfield|vélez sarsfield|liniers/i.test(destination)) {
      return 'Liniers';
    }
    return destination;
  }

  function aliasMetadata(alias, upstreamShortName) {
    return {
      id: alias.id,
      formerName: alias.formerName,
      officialName: alias.officialName,
      upstreamShortName,
      effectiveFrom: alias.effectiveFrom,
      sourceUrl: alias.sourceUrl,
      serviceUrl: alias.serviceUrl,
      topologyTrusted: alias.topologyTrusted,
    };
  }

  function canonicalizeRoute(route, at) {
    if (!route || typeof route !== 'object') return route;
    const alias = matchingAlias(route, at);
    if (!alias) return route;
    const upstreamShortName = clean(route.routeShortName || route.shortName || route.service);
    const destination = destinationFor(alias, route);
    const description = destination ? `Est. Liniers - Puerto Madero: a ${destination}` : route.description;
    return {
      ...route,
      ...(Object.hasOwn(route, 'routeShortName') ? { routeShortName: alias.canonicalShortName } : {}),
      ...(Object.hasOwn(route, 'shortName') ? { shortName: alias.canonicalShortName } : {}),
      ...(Object.hasOwn(route, 'service') ? { service: alias.canonicalShortName } : {}),
      ...(Object.hasOwn(route, 'description') ? { description } : {}),
      routeAlias: aliasMetadata(alias, upstreamShortName),
    };
  }

  function canonicalizeArrival(arrival, at) {
    if (!arrival || typeof arrival !== 'object') return arrival;
    const alias = matchingAlias(arrival, at);
    if (!alias) return arrival;
    const upstreamShortName = clean(arrival.routeShortName || arrival.shortName);
    const destination = destinationFor(alias, arrival);
    return {
      ...arrival,
      ...(Object.hasOwn(arrival, 'routeShortName') ? { routeShortName: alias.canonicalShortName } : {}),
      ...(Object.hasOwn(arrival, 'shortName') ? { shortName: alias.canonicalShortName } : {}),
      ...(Object.hasOwn(arrival, 'tripHeadsign') ? { tripHeadsign: destination } : {}),
      ...(Object.hasOwn(arrival, 'destination') ? { destination } : {}),
      routeAlias: aliasMetadata(alias, upstreamShortName),
    };
  }

  function canonicalShortName(value, at) {
    return canonicalizeRoute({ shortName: value }, at).shortName;
  }

  function canonicalizeObaPayload(payload, at) {
    if (!payload || typeof payload !== 'object' || !payload.data) return payload;
    const data = { ...payload.data };
    if (data.entry && typeof data.entry === 'object') {
      const entry = { ...data.entry };
      if (Array.isArray(entry.arrivalsAndDepartures)) {
        entry.arrivalsAndDepartures = entry.arrivalsAndDepartures.map((item) => canonicalizeArrival(item, at));
      }
      data.entry = canonicalizeRoute(entry, at);
    }
    if (Array.isArray(data.list)) data.list = data.list.map((item) => canonicalizeRoute(item, at));
    if (data.references && typeof data.references === 'object') {
      data.references = { ...data.references };
      if (Array.isArray(data.references.routes)) {
        data.references.routes = data.references.routes.map((item) => canonicalizeRoute(item, at));
      }
    }
    return { ...payload, data };
  }

  return Object.freeze({
    ROUTE_ALIASES,
    canonicalShortName,
    canonicalizeArrival,
    canonicalizeObaPayload,
    canonicalizeRoute,
    destinationFor,
    matchingAlias,
  });
}));
