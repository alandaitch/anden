'use strict';

const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const METROVIAS_PAGE = 'https://metrovias.com.ar/index.php/horarios-del-servicio-linea-urquiza/';
const METROVIAS_HOSTS = new Set(['metrovias.com.ar', 'www.metrovias.com.ar']);
const ARGENTINA_HOSTS = new Set(['argentina.gob.ar', 'www.argentina.gob.ar']);
const STATION_COUNT = 23;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const USER_AGENT = 'Anden-schedule-refresh/2.0 (+https://github.com/alandaitch/anden)';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function argentinaYear(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric',
  }).format(now);
}

function assertUrl(value, hosts, label) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !hosts.has(url.hostname)) {
    throw new Error(`${label} no usa el dominio oficial permitido.`);
  }
  return url;
}

async function fetchOfficial(value, hosts, label, expectedType) {
  let url = assertUrl(value, hosts, label);
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { Accept: expectedType, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(25_000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`${label}: redirección sin destino.`);
      url = assertUrl(new URL(location, url).toString(), hosts, `${label} redirigido`);
      continue;
    }
    if (!response.ok) throw new Error(`${label}: HTTP ${response.status}.`);
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_PDF_BYTES) throw new Error(`${label}: respuesta demasiado grande.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_PDF_BYTES) throw new Error(`${label}: respuesta demasiado grande.`);
    return { bytes, url: url.toString(), contentType: response.headers.get('content-type') || '' };
  }
  throw new Error(`${label}: demasiadas redirecciones.`);
}

function pdfUrlFromPage(html, pageUrl) {
  const links = [...html.matchAll(/href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)]
    .map((match) => new URL(match[1].replace(/&amp;/g, '&'), pageUrl));
  const pdfUrl = links.find((url) => METROVIAS_HOSTS.has(url.hostname));
  if (!pdfUrl) throw new Error('La página oficial no enlaza un PDF de Urquiza.');
  pdfUrl.protocol = 'https:';
  return assertUrl(pdfUrl.toString(), METROVIAS_HOSTS, 'El PDF de Urquiza');
}

function validateHolidays(bytes, year) {
  const data = JSON.parse(bytes.toString('utf8'));
  const items = data?.mainEntity?.itemListElement;
  if (!Array.isArray(items) || items.length < 10) throw new Error('El calendario oficial cambió de esquema.');
  const dates = [...new Set(items
    .map((entry) => entry?.item)
    .filter((item) => ['inamovible', 'trasladable'].includes(item?.additionalProperty?.value))
    .map((item) => item.startDate)
    .filter((date) => new RegExp(`^${year}-\\d\\d-\\d\\d$`).test(date)))]
    .sort();
  if (dates.length < 10) throw new Error('El calendario oficial no tiene suficientes feriados nacionales.');
  return dates;
}

function timesByVisualRow(items) {
  const fragments = [];
  for (const item of items) {
    if (!item.str || !Array.isArray(item.transform)) continue;
    fragments.push({ x: item.transform[4], y: item.transform[5], text: item.str });
  }
  // Algunos glifos del PDF se ubican medio punto fuera de su fila visual.
  // La distancia entre filas reales supera ampliamente este margen.
  fragments.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const fragment of fragments) {
    const row = rows.at(-1);
    if (!row || Math.abs(row.y - fragment.y) > 2) rows.push({ y: fragment.y, fragments: [fragment] });
    else row.fragments.push(fragment);
  }
  const timePattern = /\b(?:[01]\d|2[0-3]):[0-5]\d\b/g;
  return rows
    .map((row) => row.fragments.sort((a, b) => a.x - b.x).map((part) => part.text).join(' '))
    .map((line) => [...line.matchAll(timePattern)].map((match) => match[0]))
    .filter((times) => times.length > 0);
}

function elapsedMinutes(rows) {
  let offset = 0;
  let previous = -1;
  const seen = new Set();
  const values = [];
  for (const time of rows.flat()) {
    const [hour, minute] = time.split(':').map(Number);
    const minuteOfDay = hour * 60 + minute;
    if (previous >= 20 * 60 && minuteOfDay < previous) offset += 1;
    previous = minuteOfDay;
    const value = minuteOfDay + offset * 1440;
    if (!seen.has(value)) { seen.add(value); values.push(value); }
  }
  return values;
}

function installPdfCanvasPolyfill() {
  // pdfjs carga este paquete dinámicamente. Declararlo acá hace que Vercel lo incluya.
  const canvas = require('@napi-rs/canvas');
  if (!canvas?.DOMMatrix || !canvas?.Path2D) {
    throw new Error('El entorno no dispone del soporte PDF requerido.');
  }
  globalThis.DOMMatrix ||= canvas.DOMMatrix;
  globalThis.Path2D ||= canvas.Path2D;
}

async function parsePdf(bytes, stationIds) {
  if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('El archivo no tiene firma PDF.');
  installPdfCanvasPolyfill();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Vercel empaqueta funciones. Esta ruta estática conserva el worker de pdfjs.
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'),
  ).href;
  const document = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useWorkerFetch: false }).promise;
  if (document.numPages !== 6) throw new Error(`Esperábamos seis páginas, recibimos ${document.numPages}.`);
  if (stationIds.length !== STATION_COUNT) throw new Error('El catálogo Urquiza no tiene 23 estaciones.');
  const pages = [];
  for (let pageNumber = 1; pageNumber <= 6; pageNumber += 1) {
    const content = await (await document.getPage(pageNumber)).getTextContent();
    const rows = timesByVisualRow(content.items);
    if (rows.length !== STATION_COUNT * 2) throw new Error(`Página ${pageNumber}: filas horarias inesperadas.`);
    pages.push({ forward: rows.slice(0, STATION_COUNT), reverse: rows.slice(STATION_COUNT) });
  }
  const buildDay = (numbers) => Object.fromEntries(stationIds.map((id, index) => {
    const forward = numbers.map((page) => pages[page - 1].forward[index]);
    const reverse = numbers.map((page) => pages[page - 1].reverse[STATION_COUNT - 1 - index]);
    return [id, { toGeneralLemos: elapsedMinutes(forward), toFedericoLacroze: elapsedMinutes(reverse) }];
  }));
  return { weekday: buildDay([1, 2, 3]), saturday: buildDay([4, 5]), sundayHoliday: buildDay([6]) };
}

async function refreshUrquizaSchedule(stations, now = new Date()) {
  const year = argentinaYear(now);
  const holidaysUrl = `https://www.argentina.gob.ar/sites/default/files/holidays-${year}-es.json`;
  const page = await fetchOfficial(METROVIAS_PAGE, METROVIAS_HOSTS, 'La página de horarios', 'text/html');
  const html = page.bytes.toString('utf8');
  if (!/HORARIOS\s+DE\s+LA\s+L[ÍI]NEA\s+URQUIZA/i.test(html)) throw new Error('La página no corresponde a Urquiza.');
  const pdfUrl = pdfUrlFromPage(html, page.url);
  const [pdf, holidays] = await Promise.all([
    fetchOfficial(pdfUrl, METROVIAS_HOSTS, 'El PDF de horarios', 'application/pdf'),
    fetchOfficial(holidaysUrl, ARGENTINA_HOSTS, 'El calendario de feriados', 'application/json'),
  ]);
  if (!pdf.contentType.toLowerCase().includes('pdf') || pdf.bytes.length < 10_000) {
    throw new Error('La descarga oficial no parece un PDF válido.');
  }
  const nationalHolidays = validateHolidays(holidays.bytes, year);
  const schedules = await parsePdf(pdf.bytes, stations.map((station) => station.id));
  return {
    schemaVersion: 1,
    timezone: 'America/Argentina/Buenos_Aires',
    source: {
      operator: 'Metrovías', pageUrl: page.url, pdfUrl: pdf.url,
      pdfFile: new URL(pdf.url).pathname.split('/').pop(),
      pdfSha256: sha256(pdf.bytes), extractedAt: now.toISOString().slice(0, 10),
      method: 'pdfjs visual rows; seis páginas y ambos sentidos verificados',
      caveat: 'Metrovías informa una variación posible de hasta tres minutos.',
    },
    holidaySource: 'https://www.argentina.gob.ar/feriados',
    holidayProvenance: {
      url: 'https://www.argentina.gob.ar/feriados', jsonUrl: holidays.url,
      sha256: sha256(holidays.bytes), checkedAt: now.toISOString().slice(0, 10),
      includedTypes: ['inamovible', 'trasladable'], year: Number(year),
    },
    nationalHolidays,
    schedules,
  };
}

function validSchedule(schedule) {
  const kinds = ['weekday', 'saturday', 'sundayHoliday'];
  return schedule?.schemaVersion === 1
    && schedule?.timezone === 'America/Argentina/Buenos_Aires'
    && /^[a-f0-9]{64}$/.test(schedule?.source?.pdfSha256 || '')
    && kinds.every((kind) => {
      const stops = Object.values(schedule?.schedules?.[kind] || {});
      return stops.length === STATION_COUNT && stops.every((stop) => [
        stop?.toGeneralLemos,
        stop?.toFedericoLacroze,
      ].every((times) => Array.isArray(times) && times.length > 0
        && times.every((minutes) => Number.isInteger(minutes) && minutes >= 0)));
    });
}

module.exports = { refreshUrquizaSchedule, validSchedule };
