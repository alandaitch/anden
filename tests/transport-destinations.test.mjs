import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(import.meta.url);
const search = require('../web/transport-destinations.js');
const stations = JSON.parse(readFileSync(new URL('../web/data/estaciones.json', import.meta.url), 'utf8'));
const subways = JSON.parse(readFileSync(new URL('../web/data/subte-estaciones.json', import.meta.url), 'utf8'));

const trainNames = new Map([[1, 'Sarmiento'], [5, 'Mitre'], [11, 'Roca'], [21, 'Belgrano Sur'], [31, 'San Martín'], [41, 'Tren de la Costa']]);
const candidates = [
  ...stations.filter((station) => station.visibleEnApp).map((station) => ({
    name: station.nombre,
    label: `Estación ${station.nombre} · Tren ${trainNames.get(station.gerenciaId) || 'Tren'}`,
    context: `Estación · Tren ${trainNames.get(station.gerenciaId) || 'Tren'}`,
    aliases: [`Estación ${station.nombre}`],
    lat: station.lat,
    lng: station.lng,
  })),
  ...subways.map((station) => ({
    name: station.name,
    label: `Estación ${station.name} · Subte ${station.line.replace('Linea', '')}`,
    context: `Estación · Subte ${station.line.replace('Linea', '')}`,
    aliases: station.aliases || [],
    lat: station.lat,
    lng: station.lng,
  })),
];

test('encuentra estaciones reales con nombres, líneas y acentos flexibles', () => {
  const location = { lat: -34.60, lng: -58.41 };
  const belgrano = search.rank(candidates, 'estación Belgrano C', location);
  assert.equal(belgrano[0].name, 'Belgrano C');
  assert.match(belgrano[0].context, /Mitre/);

  const roca = search.rank(candidates, 'tren Roca Banfield', location);
  assert.equal(roca[0].name, 'Banfield');
  assert.match(roca[0].context, /Roca/);

  assert.equal(search.rank(candidates, 'train Roca Banfield', location)[0].name, 'Banfield');
  assert.equal(search.rank(candidates, 'trem Roca Banfield', location)[0].name, 'Banfield');

  const subte = search.rank(candidates, 'subte D Congreso de Tucuman', location);
  assert.equal(subte[0].name, 'Congreso de Tucumán');
  assert.match(subte[0].context, /Subte D/);
});

test('prioriza resultados locales y elimina duplicados remotos', () => {
  const local = [{ label: 'Estación Palermo · Tren San Martín', name: 'Palermo', lat: -34.5733, lng: -58.4233 }];
  const remote = [
    { label: 'Palermo', lat: -34.5733, lng: -58.4233 },
    { label: 'Calle Palermo', lat: -34.61, lng: -58.40 },
  ];
  assert.deepEqual(search.merge(local, remote), [local[0], remote[1]]);
});

test('evita solicitudes de direcciones para consultas ferroviarias explícitas', () => {
  assert.equal(search.hasTransportIntent('Estación Retiro'), true);
  assert.equal(search.hasTransportIntent('terminal Constitución'), true);
  assert.equal(search.hasTransportIntent('train Roca Banfield'), true);
  assert.equal(search.hasTransportIntent('estação Retiro'), true);
  assert.equal(search.hasTransportIntent('Palermo 1234'), false);
});

test('descarta destinos locales fuera del AMBA', () => {
  const result = search.rank([
    { name: 'Retiro', label: 'Estación Retiro', lat: -34.59, lng: -58.37 },
    { name: 'Retiro', label: 'Estación Retiro', lat: -31.42, lng: -64.18 },
  ], 'estación retiro', { lat: -34.60, lng: -58.40 });
  assert.equal(result.length, 1);
  assert.equal(result[0].lat, -34.59);
});

test('la interfaz mezcla estaciones oficiales antes que direcciones y lugares', () => {
  const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const i18n = readFileSync(new URL('../web/i18n.js', import.meta.url), 'utf8');
  assert.match(source, /S\.trainDestinationCat = tr\.filter\(\(e\) => e\.visibleEnApp\)\.concat\(ur, bn\)/);
  assert.match(source, /results = mergeDestinationResults\(localResults, found\)/);
  assert.match(source, /results = mergeDestinationResults\(localResults, landmarkResults\)/);
  assert.match(source, /explicitTransportDestinationQuery\(query\) && localResults\.length/);
  assert.match(source, /Estaciones: datos oficiales\./);
  assert.match(i18n, /Estación · Tren/);
  assert.match(i18n, /Station · Train/);
  assert.match(i18n, /Estação · Trem/);
});
