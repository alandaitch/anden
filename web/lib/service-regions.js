'use strict';

const SERVICE_REGIONS = Object.freeze([
  Object.freeze({
    id: 'amba', name: 'AMBA', timezone: 'America/Argentina/Buenos_Aires',
    bounds: Object.freeze({ minLat: -35.8, maxLat: -33, minLon: -60.8, maxLon: -56.4 }),
    providers: Object.freeze(['oba', 'gcba', 'cuandosubo']), pilot: false,
  }),
  Object.freeze({
    id: 'bariloche', name: 'San Carlos de Bariloche', timezone: 'America/Argentina/Salta',
    bounds: Object.freeze({ minLat: -41.32, maxLat: -40.94, minLon: -71.66, maxLon: -70.98 }),
    providers: Object.freeze(['oba', 'cuandosubo']), pilot: true,
  }),
  Object.freeze({
    id: 'rosario', name: 'Rosario', timezone: 'America/Argentina/Cordoba',
    bounds: Object.freeze({ minLat: -33.14, maxLat: -32.78, minLon: -60.85, maxLon: -60.47 }),
    providers: Object.freeze(['rosario']), pilot: false,
  }),
  Object.freeze({
    id: 'puerto-madryn', name: 'Puerto Madryn', timezone: 'America/Argentina/Catamarca',
    bounds: Object.freeze({ minLat: -42.9, maxLat: -42.65, minLon: -65.2, maxLon: -64.85 }),
    providers: Object.freeze(['puerto-madryn-static']), pilot: true,
  }),
]);

function serviceRegionFor(point) {
  const lat = Number(point && point.lat);
  const lon = Number(point && (point.lon ?? point.lng));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return SERVICE_REGIONS.find(({ bounds }) => lat >= bounds.minLat && lat <= bounds.maxLat
    && lon >= bounds.minLon && lon <= bounds.maxLon) || null;
}

function providerAllowed(region, provider) {
  return Boolean(region && region.providers.includes(String(provider || '')));
}

module.exports = { SERVICE_REGIONS, providerAllowed, serviceRegionFor };
