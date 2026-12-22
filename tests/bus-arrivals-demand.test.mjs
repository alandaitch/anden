import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { arrivalsDemand, selectedDemandStops } = require('../web/lib/bus-arrivals-demand');
const { createMemoryCache, createNearbyBondiService } = require('../web/lib/nearby-bondi');
const { createCuandosuboLiveService } = require('../web/lib/cuandosubo-live');
const { createGcbaNearbyService } = require('../web/lib/gcba-nearby-bondi');
const { createRosarioNearbyService } = require('../web/lib/rosario-nearby-bondi');
const { gcbaStaticNearby } = require('../web/lib/bondi-static-fallback');
const { barilocheNearby } = require('../web/lib/bariloche-static');
const NOW = Date.UTC(2026, 7, 27, 19, 40);
const search = { lat: -34.6037, lon: -58.3816, radius: 1000 };
const fixture = readFileSync(new URL('./fixtures/cuandosubo-stop-live-mixed.html', import.meta.url), 'utf8');
const routes = [{ id: 'a', shortName: '60H' }, { id: 'b', shortName: '60A' }, { id: 'c', shortName: '152' }];
const stops = [
  { id: 'one', stopCode: 'one', lat: search.lat, lng: search.lon, distanceMeters: 10, routeIds: ['a'] },
  { id: 'two', stopCode: 'two', lat: search.lat, lng: search.lon, distanceMeters: 20, routeIds: ['b', 'c'] },
  { id: 'three', stopCode: 'three', lat: search.lat, lng: search.lon, distanceMeters: 30, routeIds: ['a', 'b'] },
];
const base = { stops, routes, results: [], degraded: true, partial: true, coverageLimited: false };

function assertCatalog(data) {
  assert.equal(data.arrivalsMode, 'catalog');
  assert.equal(data.selectedStopCount, 0);
  assert.equal(data.degraded, false);
  assert.equal(data.partial, false);
  assert.equal(data.realtime.requested, false);
  assert.equal(data.realtime.available, null);
  assert.deepEqual(data.results, []);
}

test('demanda valida límites y distingue omisión, selección vacía y catálogo explícito', () => {
  assert.equal(arrivalsDemand({}).mode, 'all');
  assert.equal(arrivalsDemand({ arrivalsLines: [] }).mode, 'catalog');
  assert.equal(arrivalsDemand({ catalogOnly: true }).mode, 'catalog');
  assert.deepEqual(arrivalsDemand({ arrivalsLines: ['60H', '60A', ' 152 ', 'Rója'] }).lines, ['152', '60', 'ROJA']);
  for (const input of [
    { arrivalsLines: '60' }, { arrivalsLines: [60] }, { arrivalsLines: [''] },
    { arrivalsLines: ['x'.repeat(81)] }, { arrivalsLines: ['a\nb'] },
    { arrivalsLines: Array(41).fill('60') }, { catalogOnly: 'true' },
  ]) assert.throws(() => arrivalsDemand(input), { statusCode: 400 });
});

test('selección conserva sentidos distintos y deduplica paradas compartidas', () => {
  assert.deepEqual(selectedDemandStops(base, arrivalsDemand({ arrivalsLines: ['60', '152'] })).map((s) => s.id), ['one', 'two']);
  const shared = { ...base, stops: [{ ...stops[0], routeIds: ['a', 'b', 'c'] }, ...stops] };
  assert.deepEqual(selectedDemandStops(shared, arrivalsDemand({ arrivalsLines: ['60', '152'] })).map((s) => s.id), ['one']);
  assert.deepEqual(selectedDemandStops(base, arrivalsDemand({ arrivalsLines: ['999'] })), []);
  const sameCode = { ...base, stops: stops.map((s) => ({ ...s, stopCode: 'same' })) };
  const deduped = selectedDemandStops(sameCode, arrivalsDemand({ arrivalsLines: ['60', '152'] }));
  assert.equal(deduped.length, 1);
  assert.deepEqual(deduped[0].routeIds.sort(), ['a', 'b', 'c']);
});

test('Cuándo SUBO y Bariloche: catálogo cero llamadas, selección sólo paradas vinculadas, caché compartida', async () => {
  const calls = [];
  const service = createCuandosuboLiveService({ now: () => NOW, cache: createMemoryCache(), staticNearby: () => base,
    fetchText: async (url) => {
      const code = new URL(url).searchParams.get('id').replace(/^14_/, '');
      calls.push(code);
      return { ok: true, data: fixture.replace('Stop # 000001', `Stop # ${code}`) };
    },
  });
  assertCatalog(await service.nearby({ ...search, arrivalsLines: [] }));
  assert.equal(calls.length, 0);
  const [first, second] = await Promise.all([
    service.nearby({ ...search, arrivalsLines: ['60H'] }), service.nearby({ ...search, arrivalsLines: ['60', '152'] }),
  ]);
  assert.deepEqual(calls.sort(), ['one', 'two']);
  assert.equal(first.selectedStopCount, 2);
  assert.equal(first.stops.length, 3);
  assert.equal(first.routes.length >= 3, true);
  assert.equal(second.arrivalsMode, 'selected');
  await service.nearby({ ...search, arrivalsLines: ['60'] });
  assert.equal(calls.length, 2);
  const bariloche = createCuandosuboLiveService({ now: () => NOW, cache: createMemoryCache(), staticNearby: barilocheNearby,
    fetchText: async () => { throw new Error('catálogo no consulta'); },
  });
  const regional = await bariloche.nearby({ lat: -41.1335, lon: -71.3103, radius: 1000, catalogOnly: true });
  assertCatalog(regional);
  assert.equal(regional.region.id, 'bariloche');
  assert.equal(regional.routes.length > 0, true);
});

test('OBA: catálogo sin arribos; selección conserva catálogo y deduplica consultas', async () => {
  const calls = [];
  const service = createNearbyBondiService({ cache: createMemoryCache(), now: () => NOW, apiKey: 'test', fetchJson: async (url) => {
    if (url.includes('stops-for-location')) return { ok: true, data: { code: 200, data: { list: stops.map((s) => ({ ...s, lat: search.lat + s.distanceMeters / 111000, lon: s.lng })) } } };
    if (url.includes('routes-for-location')) return { ok: true, data: { code: 200, data: { list: routes } } };
    if (url.includes('stops-for-route')) return { ok: false };
    calls.push(decodeURIComponent(url.match(/for-stop\/([^/.]+)/)[1]));
    return { ok: true, data: { code: 200, currentTime: NOW, data: { entry: { arrivalsAndDepartures: [] } } } };
  } });
  assertCatalog(await service.nearby({ ...search, catalogOnly: true }));
  assert.equal(calls.length, 0);
  const selected = await service.nearby({ ...search, arrivalsLines: ['60'] });
  assert.deepEqual(calls.sort(), ['one', 'two']);
  assert.equal(selected.stops.length, 3);
  assert.equal(selected.routes.length, 3);
  await service.nearby({ ...search, arrivalsLines: ['60', '152'] });
  assert.equal(calls.length, 2);
  const unknown = await service.nearby({ ...search, arrivalsLines: ['999'] });
  assert.equal(unknown.realtime.requested, false);
  assert.equal(unknown.degraded, false);
  assert.equal(calls.length, 2);
});

test('GCBA: catálogo sin forecast; selección limitada y caché por parada entre selecciones', async () => {
  const catalog = gcbaStaticNearby(search, NOW);
  assert.equal(catalog.routes.length > 1, true);
  const line = catalog.routes[0].shortName.match(/^\d+/)[0];
  const demand = arrivalsDemand({ arrivalsLines: [line] });
  const expected = selectedDemandStops(catalog, demand);
  const calls = [];
  const service = createGcbaNearbyService({ cache: createMemoryCache(), now: () => NOW, clientId: 'test', clientSecret: 'test',
    fetchJson: async (url) => {
      const code = new URL(url).searchParams.get('StopCode');
      calls.push(code);
      const stop = catalog.stops.find((s) => String(s.stopCode || s.id) === code);
      const route = catalog.routes.find((r) => stop.routeIds.includes(r.id));
      const id = route.id.match(/^gtfs:([^:]+):/)?.[1] || route.id;
      return { ok: true, data: { Header: { timestamp: NOW / 1000 }, Entity: [{ Linea: {
        Route_Id: id, Trip_Id: `trip-${code}`, Estaciones: [
          { stop_id: code, stop_name: 'Centro', arrival: { time: (NOW + 300000) / 1000 } },
          { stop_id: 'terminal', stop_name: 'Terminal' },
        ],
      } }] } };
    },
  });
  assertCatalog(await service.nearby({ ...search, arrivalsLines: [] }));
  assert.equal(calls.length, 0);
  const first = await service.nearby({ ...search, arrivalsLines: [line] });
  assert.deepEqual(calls.sort(), expected.map((s) => String(s.stopCode || s.id)).sort());
  assert.equal(first.stops.length, catalog.stops.length);
  assert.equal(first.routes.length, catalog.routes.length);
  const previous = calls.length;
  await service.nearby({ ...search, arrivalsLines: [line, 'nonexistent'] });
  assert.equal(calls.length, previous);
});

test('Rosario: catálogo cero llamadas y líneas seleccionadas limitan arribos municipales', async () => {
  const calls = [];
  const service = createRosarioNearbyService({ cache: createMemoryCache(), now: () => NOW,
    fetchJson: async (url) => { calls.push(new URL(url).searchParams.get('parada')); return { ok: true, data: [] }; },
  });
  const point = { lat: -32.9468, lon: -60.6393, radius: 1000 };
  const catalog = await service.nearby({ ...point, arrivalsLines: [] });
  assertCatalog(catalog);
  assert.equal(calls.length, 0);
  const line = catalog.routes[0].shortName;
  const selected = await service.nearby({ ...point, arrivalsLines: [line] });
  const expected = selectedDemandStops(catalog, arrivalsDemand({ arrivalsLines: [line] }), 16);
  assert.deepEqual(calls.sort(), expected.map((s) => s.id).sort());
  assert.equal(selected.stops.length, catalog.stops.length);
  assert.equal(selected.routes.length, catalog.routes.length);
  await service.nearby({ ...point, arrivalsLines: [line, 'missing'] });
  assert.equal(calls.length, expected.length);
});

test('API devuelve catálogo sin leer salud ni consultar proveedores, y rechaza payload inválido', async () => {
  const runtime = require('../web/lib/bus-realtime-runtime');
  const originalActive = runtime.activeBusProvider;
  const originalStatus = runtime.currentBusStatus;
  const originalFetch = globalThis.fetch;
  let calls = 0;
  runtime.activeBusProvider = runtime.currentBusStatus = async () => { calls++; throw new Error('salud no solicitada'); };
  globalThis.fetch = async () => { calls++; throw new Error('red no solicitada'); };
  const path = require.resolve('../web/api/nearby-bondi');
  delete require.cache[path];
  const handler = require(path);
  async function request(body) {
    const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } };
    await handler({ method: 'POST', headers: { 'content-type': 'application/json' }, body }, res);
    return res;
  }
  try {
    for (const body of [
      { ...search, arrivalsLines: [] }, { ...search, catalogOnly: true, providerPolicy: 'app-store-licensed-v1' },
      { lat: -41.1335, lon: -71.3103, radius: 1000, arrivalsLines: [] },
      { lat: -32.9468, lon: -60.6393, radius: 1000, catalogOnly: true },
      { lat: -42.77, lon: -65.04, radius: 1000, catalogOnly: true },
    ]) {
      const res = await request(body);
      assert.equal(res.code, 200);
      assertCatalog(res.data);
    }
    const invalid = await request({ ...search, arrivalsLines: Array(41).fill('60') });
    assert.equal(invalid.code, 400);
    assert.equal(calls, 0);
  } finally {
    runtime.activeBusProvider = originalActive; runtime.currentBusStatus = originalStatus;
    globalThis.fetch = originalFetch; delete require.cache[path];
  }
});
