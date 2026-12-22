'use strict';

const { createHash } = require('node:crypto');
const { getCache } = require('@vercel/functions');
const { allowSameOriginPost, fetchJson, fetchText, jsonError } = require('../lib/http');
const { parseRequestBody, planRoutes, _test: { failureKind } } = require('../lib/routes');
const { createCuandosuboLiveService } = require('../lib/cuandosubo-live');
const { activeBusProvider, currentBusStatus } = require('../lib/bus-realtime-runtime');
const { readStoredStatus } = require('../lib/subte-station-status-runtime');
const { planRosarioRoutes } = require('../lib/rosario-routes');
const { planPuertoMadrynRoutes } = require('../lib/puerto-madryn-routes');

const cuandosuboService = createCuandosuboLiveService({
  fetchText,
  cache: getCache({
    namespace: 'anden-cuandosubo-live-v1',
    keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
  }),
});

function createHandler({
  planRoutesImpl = planRoutes,
  providerImpl = activeBusProvider,
  statusImpl = currentBusStatus,
  cuandosuboArrivals = cuandosuboService.arrivals,
  subteStatusImpl = readStoredStatus,
  logger = console,
  now = Date.now,
} = {}) {
  return async (req, res) => {
    if (!allowSameOriginPost(req, res)) return;
    const input = parseRequestBody(req);
    if (!input) return jsonError(res, 400, 'origen o destino inválido');

    const startedAt = now();
    try {
      if (input.region === 'rosario') {
        const routes = await planRosarioRoutes(input.origin, input.destination, {
          fetchJson, originAccuracyMeters: input.originAccuracyMeters, now,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json({
          beta: true, destinationLabel: input.destinationLabel,
          fetchedAt: new Date(now()).toISOString(),
          source: { name: 'Movilidad Rosario · Cómo Llego', url: 'https://comollego.rosario.gob.ar/' },
          busRealtime: { available: true, provider: 'rosario', checkedAt: new Date(now()).toISOString(), incident: null },
          routes,
        });
      }
      if (input.region === 'puerto-madryn') {
        const routes = planPuertoMadrynRoutes(input.origin, input.destination, {
          originAccuracyMeters: input.originAccuracyMeters,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(200).json({
          beta: true, destinationLabel: input.destinationLabel,
          fetchedAt: new Date(now()).toISOString(),
          source: {
            name: 'Municipalidad de Puerto Madryn y MadrynBus',
            url: 'https://www.madryn.gob.ar/lineas-de-transporte-urbano/',
          },
          busRealtime: {
            available: false, provider: null,
            checkedAt: new Date(now()).toISOString(), incident: 'unverified-regional-realtime',
          },
          qualityNotice: 'Recorridos directos estimados. Sin GPS público verificado.',
          routes,
        });
      }
      const [busRealtimeProvider, subteStationStatus] = await Promise.all([
        providerImpl().catch(() => null),
        subteStatusImpl(),
      ]);
      const busRealtimeObservation = { attempted: false, valid: false, failed: false };
      const routes = await planRoutesImpl(input.origin, input.destination, {
        originAccuracyMeters: input.originAccuracyMeters,
        busRealtimeProvider,
        busRealtimeObservation,
        cuandosuboArrivals: busRealtimeProvider ? null : cuandosuboArrivals,
        subteStationStatus,
      });
      const currentStatus = await statusImpl().catch(() => ({ available: false, provider: null }));
      const backupActive = !busRealtimeProvider && busRealtimeObservation.valid;
      const busRealtime = backupActive ? {
        ...currentStatus,
        available: true,
        provider: 'cuandosubo',
        checkedAt: new Date(now()).toISOString(),
        incident: null,
      } : busRealtimeObservation.failed ? {
        ...currentStatus,
        available: false,
        provider: null,
        incident: 'provider-unavailable',
      } : currentStatus;
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        beta: true,
        destinationLabel: input.destinationLabel,
        fetchedAt: new Date().toISOString(),
        source: { name: 'BA Cómo Llego · USIG', url: 'https://usig.buenosaires.gob.ar/' },
        busRealtime,
        routes,
      });
    } catch (error) {
      const reason = failureKind(error);
      const event = {
        level: 'error',
        event: 'routes_upstream_failure',
        route: '/api/routes',
        failure: reason,
        duration_ms: Math.max(0, now() - startedAt),
      };
      if (Number.isFinite(error && error.upstreamStatus)) event.upstream_status = error.upstreamStatus;
      logger.error(JSON.stringify(event));
      res.setHeader('Retry-After', '5');
      return jsonError(res, 502, 'No pudimos calcular el recorrido ahora', { reason });
    }
  };
}

module.exports = createHandler();
module.exports._test = { createHandler };
