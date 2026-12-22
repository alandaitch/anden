import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');

function sourceOf(name) {
  const match = app.match(new RegExp(`function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, `falta ${name}`);
  return match[0];
}

function filterHarness() {
  const functions = ['allModesSelected', 'modeSelected', 'saveModeFilters', 'toggleModeFilter', 'selectAllModes']
    .map(sourceOf).join('\n');
  return new Function(`
    const VALID_MODES = new Set(['tren', 'subte', 'bondi', 'bici']);
    const S = { modeFilters: new Set(VALID_MODES), filter: 'todos' };
    const storageSet = () => {};
    const MODE_FILTER_KEY = 'test';
    ${functions}
    return { S, toggleModeFilter, selectAllModes, allModesSelected };
  `)();
}

test('Todos permite desmarcar modos y conservar selección múltiple', () => {
  const filter = filterHarness();
  filter.toggleModeFilter('tren');
  assert.deepEqual([...filter.S.modeFilters], ['subte', 'bondi', 'bici']);
  filter.toggleModeFilter('subte');
  assert.deepEqual([...filter.S.modeFilters], ['bondi', 'bici']);
  filter.toggleModeFilter('tren');
  assert.deepEqual([...filter.S.modeFilters], ['bondi', 'bici', 'tren']);
});

test('quitar el último modo vuelve a Todos y evita un estado inválido', () => {
  const filter = filterHarness();
  filter.toggleModeFilter('tren');
  filter.toggleModeFilter('subte');
  filter.toggleModeFilter('bondi');
  filter.toggleModeFilter('bici');
  assert.equal(filter.allModesSelected(), true);
  assert.equal(filter.S.modeFilters.size, 4);
});

test('B1 expone modos compactos sin filtrar líneas específicas', () => {
  assert.doesNotMatch(app, /\{ key: 'todos', label: 'Todos'/);
  assert.match(app, /context\.appendChild\(modeFilterBand\(/);
  assert.doesNotMatch(sourceOf('prepareCercaRows'), /busLineFilterMatches/);
  assert.match(css, /\.chips \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
});
