import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = [
  ['analytics.js', 'analytics', 'js'],
  ['app.js', 'app', 'js'],
  ['i18n.js', 'i18n', 'js'],
  ['privacy.js', 'privacy', 'js'],
  ['styles.css', 'styles', 'css'],
  ['transport-destinations.js', 'transport-destinations', 'js'],
  ['tile-guard.js', 'tile-guard', 'js'],
  ['tile-guard.css', 'tile-guard', 'css'],
  ['address-normalizer.js', 'address-normalizer', 'js'],
  ['bus-route-aliases.js', 'bus-route-aliases', 'js'],
  ['bus-line-designs.js', 'bus-line-designs', 'js'],
  ['transport-data-status.js', 'transport-data-status', 'js'],
];
const targets = [
  'index.html', 'en/index.html', 'pt/index.html',
  'privacy.html', 'en/privacy.html', 'pt/privacy.html',
  'sw.js', 'vercel.json',
];

const aliases = [];
for (const [source, name, extension] of assets) {
  const bytes = await readFile(path.join(webRoot, source));
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  aliases.push({ name, extension, value: `/assets/${name}.${digest}.${extension}` });
}

for (const relative of targets) {
  const target = path.join(webRoot, relative);
  let content = await readFile(target, 'utf8');
  for (const alias of aliases) {
    const pattern = new RegExp(`/assets/${alias.name}\\.[a-f0-9]{8}\\.${alias.extension}`, 'g');
    content = content.replace(pattern, alias.value);
  }
  if (relative === 'sw.js') {
    const version = createHash('sha256').update(JSON.stringify(aliases) + 'vendor-leaflet-1.9.4-rotate-0.2.3').digest('hex').slice(0, 12);
    content = content.replace(
      /const CACHE = '[^']+';/,
      `const CACHE = 'anden-v54-live-bus-map-feedback-${version}';`,
    );
  }
  await writeFile(target, content);
}

console.log(`Aliases renovados: ${aliases.length}.`);
