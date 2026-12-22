const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('../bus-line-designs.js');
function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const expected = ['accent','body','confidence','ink','source','third'];
for (const style of catalog.designs) {
  assert.deepEqual(Object.keys(style).filter(k => expected.includes(k)).sort(), expected);
  assert.ok(contrast(style.ink, style.body) >= 4.5, `${style.region}:${style.id} contrast ${contrast(style.ink, style.body)}`);
  assert.ok(style.source.startsWith('https://') || style.source.startsWith('fallback:'));
}
assert.equal(catalog.get('unknown').confidence, 'fallback');
assert.ok(contrast(catalog.get('unknown').ink, catalog.get('unknown').body) >= 4.5);
assert.equal(catalog.get('19').confidence, 'visual');
assert.equal(catalog.get('019A').id, '19');
assert.equal(catalog.get('19', { region: 'rosario' }).confidence, 'fallback');
const fallback = require('../data/colectivos-current-fallback.json');
const route = fallback.routes.find((r) => String(r.shortName).startsWith('1'));
assert.ok(catalog.get('', { region: 'amba', routeId: route.id }).confidence !== 'fallback');
const rosario = catalog.get('102 R', { region: 'rosario', routeId: '1-4' });
assert.equal(rosario.confidence, 'catalog');
const coverage = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/bus-line-designs-coverage.json')));
assert.equal(coverage.counts.amba.currentUniqueBaseNumbers, 314);
assert.ok(coverage.counts.amba.currentPhotoEstimates > 100);
assert.ok(coverage.photoCoverage.missingNumbers.length > 0);
assert.ok(!fs.readFileSync(require.resolve('../bus-line-designs.js'), 'utf8').includes('data:image/'));
console.log(`ok: ${catalog.designs.length} sourced styles; ${coverage.counts.amba.currentPhotoEstimates + coverage.counts.amba.currentApprovedOverrides}/314 AMBA number coverage; contrast >=4.5`);
