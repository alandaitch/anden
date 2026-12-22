'use strict';

const { createHash } = require('node:crypto');
const { getCache } = require('@vercel/functions');
const { allowSameOriginPost, fetchJson, fetchText, jsonError } = require('../lib/http');
const { createNearbyBondiService } = require('../lib/nearby-bondi');
const { createGcbaNearbyService } = require('../lib/gcba-nearby-bondi');
const { createCuandosuboLiveService } = require('../lib/cuandosubo-live');
const { arrivalsDemand, catalogPayload, demandMetadata } = require('../lib/bus-arrivals-demand');
const { validateSearch } = require('../lib/nearby-bondi');
const { staticNearby, gcbaStaticNearby } = require('../lib/bondi-static-fallback');
const { barilocheNearby } = require('../lib/bariloche-static');
const { createRosarioNearbyService } = require('../lib/rosario-nearby-bondi');
const { puertoMadrynNearby } = require('../lib/puerto-madryn-static');
const { activeBusProvider, currentBusStatus } = require('../lib/bus-realtime-runtime');
const { providerAllowed, serviceRegionFor } = require('../lib/service-regions');

const services = new Map();
const APP_STORE_POLICY = 'app-store-licensed-v1';

async function nonRosarioProvider(region) {
  return region.id === 'bariloche' ? null : await activeBusProvider();
}

function providerForPolicy(regionId, provider, licensedOnly) {
  if (!licensedOnly) return provider;
  return regionId === 'amba' && provider === 'gcba' ? provider : null;
}

function nearbyService(provider) {
  if (!services.has(provider)) {
    if (provider === 'rosario') {
      const cache = getCache({ namespace: 'anden-rosario-live-v1', keyHashFunction: (key) => createHash('sha256').update(key).digest('hex') });
      services.set(provider, createRosarioNearbyService({ fetchJson, cache }));
      return services.get(provider);
    }
    if (provider === 'cuandosubo' || provider === 'bariloche-cuandosubo') {
      const cache = getCache({
        namespace: provider === 'bariloche-cuandosubo'
          ? 'anden-bariloche-cuandosubo-live-v1' : 'anden-cuandosubo-live-v1',
        keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
      });
      services.set(provider, createCuandosuboLiveService({
        fetchText,
        cache,
        staticNearby: provider === 'bariloche-cuandosubo' ? barilocheNearby : staticNearby,
      }));
      return services.get(provider);
    }
    const cache = getCache({
      namespace: provider === 'gcba' ? 'anden-gcba-nearby-v1' : 'anden-oba-arrivals-v1',
      keyHashFunction: (key) => createHash('sha256').update(key).digest('hex'),
    });
    const service = provider === 'gcba' ? createGcbaNearbyService({
      fetchJson,
      clientId: process.env.BA_CLIENT_ID,
      clientSecret: process.env.BA_CLIENT_SECRET,
      cache,
    }) : createNearbyBondiService({
      fetchJson,
      apiKey: provider === 'oba' ? process.env.OBA_API_KEY : '',
      fallbackNearby: staticNearby,
      cache,
    });
    services.set(provider, service);
  }
  return services.get(provider);
}

module.exports = async (req, res) => {
  if (!allowSameOriginPost(req, res)) return;
  try {
    const region = serviceRegionFor(req.body || {});
    if (!region) return jsonError(res, 400, 'parámetros inválidos');
    const search = validateSearch(req.body || {});
    if (!search) return jsonError(res, 400, 'parámetros inválidos');
    const demand = arrivalsDemand(req.body || {});
    const licensedOnly = req.body?.providerPolicy === APP_STORE_POLICY;
    if (demand.mode === 'catalog' && region.id === 'amba') {
      const base = licensedOnly ? gcbaStaticNearby(search) : staticNearby(search);
      const data = catalogPayload({ ...base, region: { id: region.id, name: region.name, pilot: region.pilot } }, demand);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(data);
    }
    const detectedProvider = ['rosario', 'puerto-madryn'].includes(region.id)
      ? null : demand.mode === 'catalog' ? null : await nonRosarioProvider(region);
    const provider = providerForPolicy(region.id, detectedProvider, licensedOnly);
    if (licensedOnly && !provider) {
      return jsonError(res, 503, 'fuente con licencia temporalmente inalcanzable', {
        region: region.id,
        requiredProvider: 'gcba',
      });
    }
    let data;
    if (region.id === 'bariloche') {
      data = await nearbyService('bariloche-cuandosubo').nearby(req.body || {});
    } else if (region.id === 'rosario') {
      data = await nearbyService('rosario').nearby(req.body || {});
    } else if (region.id === 'puerto-madryn') {
      const base = puertoMadrynNearby(req.body || {});
      data = demand.mode === 'catalog' ? catalogPayload(base, demand) : { ...base, ...demandMetadata(demand) };
    } else if (providerAllowed(region, provider)) data = await nearbyService(provider).nearby(req.body || {});
    else if (region.id === 'amba' && !licensedOnly) {
      data = await nearbyService('cuandosubo').nearby(req.body || {});
    } else {
      return jsonError(res, 503, 'piloto regional temporalmente inalcanzable', {
        region: region.id,
        requiredProvider: licensedOnly ? 'gcba' : 'oba',
      });
    }
    if (demand.mode === 'catalog' || data.realtime?.requested === false || ['rosario', 'puerto-madryn'].includes(region.id)) {
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(data);
    }
    // La salud global no reemplaza el resultado observable de esta consulta.
    if (!data.queryStatus) {
      const status = await currentBusStatus();
      data.realtime = { ...status, ...data.realtime };
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(data);
  } catch (error) {
    if (error && error.statusCode === 400) return jsonError(res, 400, 'parámetros inválidos');
    if (error && error.statusCode === 503) return jsonError(res, 503, 'arribos temporalmente inalcanzables');
    return jsonError(res, 502, 'colectivos inalcanzables');
  }
};

module.exports._test = { providerForPolicy };
