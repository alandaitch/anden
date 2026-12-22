import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const busCatalog = JSON.parse(readFileSync(new URL('../web/data/colectivos-lineas.json', import.meta.url), 'utf8'));

function focusMatcher() {
  const match = source.match(/function transportFocusMatches\(row, focus = S\.transportFocus\) \{[\s\S]*?^}\n/m);
  assert.ok(match, 'debe existir el filtro por resultado elegido');
  return new Function(`const S = { transportFocus: null }; ${match[0]} return transportFocusMatches;`)();
}

test('cada resultado visible es un botón accionable', () => {
  assert.match(source, /const row = el\('button', 'transport-search-result'\)/);
  assert.match(source, /row\.onclick = \(\) => \{ navigating = true; dialog\.close\(\); selectTransportSearchItem\(item\); \}/);
  assert.match(source, /\.filter\(\(item\) => typeof item\.open === 'function'/);
  assert.doesNotMatch(source, /el\(item\.open \? 'button' : 'div', 'transport-search-result'\)/);
});

test('los ramales de colectivos conservan identidades distintas', () => {
  assert.match(source, /searchId: `bondi:\$\{short\}`/);
  assert.match(source, /const key = item\.searchId/);
});

test('el catálogo buscable conserva 17, 22 y 24 durante una caída', () => {
  const lines = busCatalog.map((route) => String(route.shortName || ''));
  assert.ok(lines.some((line) => line.startsWith('17')));
  assert.ok(lines.some((line) => line.startsWith('22')));
  assert.ok(lines.some((line) => line.startsWith('24')));
});

test('una línea buscada permanece visible aunque falte ETA', () => {
  assert.match(source, /S\.transportFocus\?\.mode === 'bondi'/);
  assert.match(source, /focusedBusUnavailableCard\(S\.transportFocus\)/);
  assert.match(source, /focused-bus-unavailable/);
  assert.match(source, /t\('Sin ETA'\)/);
});

test('colectivos, subtes, trenes y estaciones tienen destinos', () => {
  assert.match(source, /mode: 'bondi', resultType: branch \? 'branch' : 'line'/);
  assert.match(source, /mode: 'subte', resultType: 'line'/);
  assert.match(source, /mode: 'tren', resultType: 'line'/);
  assert.match(source, /mode: 'tren', resultType: 'station'[\s\S]*?go\('board'/);
  assert.match(source, /mode: 'subte', resultType: 'station'[\s\S]*?go\('board'/);
  assert.match(source, /mode: 'bici', resultType: 'station'[\s\S]*?go\('board'/);
});

test('el foco distingue línea, ramal y modo', () => {
  const matches = focusMatcher();
  assert.equal(matches({ mode: 'bondi', lineGroup: '41', branch: '41a' }, { mode: 'bondi', lineGroup: '41', branch: '41a' }), true);
  assert.equal(matches({ mode: 'bondi', lineGroup: '41', branch: '41b' }, { mode: 'bondi', lineGroup: '41', branch: '41a' }), false);
  assert.equal(matches({ mode: 'bondi', lineGroup: '410', branch: '410a' }, { mode: 'bondi', lineGroup: '41', branch: '41a' }), false);
  assert.equal(matches({ mode: 'subte', lineId: 'LineaA' }, { mode: 'subte', lineId: 'LineaA' }), true);
  assert.equal(matches({ mode: 'tren', lineId: '5' }, { mode: 'tren', lineId: '11' }), false);
});

test('teclado recorre resultados y Enter abre el primero', () => {
  assert.match(source, /event\.key === 'ArrowDown'/);
  assert.match(source, /event\.key === 'ArrowUp'/);
  assert.match(source, /event\.key === 'Home'/);
  assert.match(source, /event\.key === 'End'/);
  assert.match(source, /event\.key === 'Enter'[\s\S]*?first\.click\(\)/);
  assert.match(source, /list\.setAttribute\('aria-live', 'polite'\)/);
  assert.match(source, /input\.setAttribute\('aria-controls', list\.id\)/);
});

test('la selección sólo registra categorías y permite volver al listado completo', () => {
  assert.match(source, /trackAnalytics\('transport_search_select', \{[\s\S]*?transport_type: item\.mode,[\s\S]*?result_type: item\.resultType/);
  assert.doesNotMatch(source.match(/function selectTransportSearchItem[\s\S]*?^}\n/m)?.[0] || '', /query|line:|branch:|station:|lat:|lng:/);
  assert.match(source, /S\.transportFocus = null;/);
  assert.match(source, /clearFocus\.onclick = \(\) => \{[\s\S]*?selectAllModes\(\)/);
});

test('los distintivos del buscador eligen contraste legible', () => {
  assert.match(source, /function badgeTextColor\(background\)/);
  assert.match(source, /badge\.style\.color = badgeTextColor\(item\.color \|\| BRAND\)/);
});
