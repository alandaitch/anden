import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
const { message, sourceName, bikeAvailability } = createRequire(import.meta.url)('../web/transport-data-status.js');

test('unqueried, empty, unavailable and stale carry different product meanings', () => {
  const base = { mode: 'subte', provider: 'gcba' };
  assert.equal(message({ ...base, state: 'not-queried' }).title, 'Tocá para consultar');
  assert.equal(message({ ...base, state: 'empty' }).tone, 'neutral');
  assert.equal(message({ ...base, state: 'query-failed' }).tone, 'warning');
  assert.equal(message({ ...base, state: 'stale' }).title, 'GCBA sin actualizar');
  assert.equal(message({ ...base, state: 'live' }), null);
});

test('provider identity follows the actual feed and never defaults a bus failure to GCBA', () => {
  assert.equal(sourceName('oba'), 'SUBE');
  assert.equal(sourceName('cuandosubo'), 'Cuándo SUBO');
  assert.equal(sourceName('sofse'), 'Trenes Argentinos');
  assert.equal(sourceName('unverified-provider'), null);
  assert.doesNotMatch(message({ mode: 'bondi', state: 'query-failed' }).title, /GCBA|SUBE|caíd/);
  assert.match(message({ mode: 'bondi', provider: 'oba', state: 'query-failed' }).title, /SUBE/);
});

test('schedule sources are explicit and a partial result preserves successful results', () => {
  assert.equal(message({ provider: 'ferrovias', state: 'scheduled' }), null);
  assert.match(message({ provider: 'metrovias', state: 'query-failed' }).title, /Metrovías/);
  assert.match(message({ provider: 'oba', state: 'partial' }).detail, /disponibles/);
  assert.equal(message({ provider: 'oba', state: 'no-coverage' }).tone, 'neutral');
});

test('zero bikes is an available empty station, missing data is never fabricated as zero', () => {
  const station = { num_bikes_available: 0, num_docks_available: 12, is_renting: 1 };
  assert.deepEqual(bikeAvailability(station, { last_updated: 999 }, { now: 1000 }), {
    availabilityUnknown: false, unavailableReason: null, bikes: 0, docks: 12, inService: true,
  });
  for (const missing of [null, {}, { num_bikes_available: null, num_docks_available: 1 }]) {
    const value = bikeAvailability(missing, {}, { now: 1000 });
    assert.equal(value.availabilityUnknown, true);
    assert.equal(value.bikes, null);
  }
});

test('expired or future bike feeds do not claim current availability', () => {
  const station = { num_bikes_available: 5, num_docks_available: 2 };
  assert.equal(bikeAvailability(station, { last_updated: 600 }, { now: 1000 }).unavailableReason, 'stale_feed');
  assert.equal(bikeAvailability(station, { last_updated: 1050 }, { now: 1000 }).availabilityUnknown, true);
  assert.equal(bikeAvailability(station, { last_updated: '1970-01-01T00:16:35Z' }, { now: 1000 }).bikes, 5);
});
