'use strict';

const { createHash } = require('node:crypto');

const SOURCE_LIST_URL = 'https://buenosaires.gob.ar/gcaba_historico/subte/noticias';
const SOURCE_HOST = 'buenosaires.gob.ar';
const ARGENTINA_TIME_ZONE = 'America/Argentina/Buenos_Aires';
const SCHEMA_VERSION = 1;
const VISIBLE_DAYS = 7;
const RETENTION_DAYS = 120;
const REVIEW_RETENTION_DAYS = 90;
const MONTHS = Object.freeze({
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
  noviembre: 11, diciembre: 12,
});
const WEEKDAYS = Object.freeze({
  domingo: 0, lunes: 1, martes: 2, miercoles: 3,
  jueves: 4, viernes: 5, sabado: 6,
});
const EVENT_TYPES = new Set([
  'station_closure', 'station_reopening', 'access_closure', 'extended_hours',
]);
const TYPE_ACTIONS = Object.freeze({
  station_closure: /\b(?:cerrara|cierra|cerrada|cerrado)\b/,
  station_reopening: /\b(?:reabrira|reabre|reapertura)\b/,
  access_closure: /\b(?:acceso|accesos|ingreso|ingresos)\b.*\b(?:cerrad|inhabilitad|permanecera|permaneceran)\w*\b/,
  extended_hours: /\b(?:extendera|extender|extiende|funcionara)\b.*\b(?:horario|hasta)\b|\bhorario\b.*\bextendid\w*\b/,
});
const OFFICIAL_STATION_ALIASES = Object.freeze({
  LineaB: { 'j m de rosas': 'Juan Manuel de Rosas' },
});

function clean(value, max = 800) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalize(value) {
  return clean(value, 20_000).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function decodeEntities(value) {
  const named = {
    amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"',
    aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
    Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
    ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', laquo: '«', raquo: '»',
  };
  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, token) => {
    if (token[0] !== '#') return named[token] ?? named[token.toLowerCase()] ?? match;
    const radix = token[1].toLowerCase() === 'x' ? 16 : 10;
    const raw = token.slice(radix === 16 ? 2 : 1);
    const codepoint = Number.parseInt(raw, radix);
    return Number.isFinite(codepoint) && codepoint > 0 && codepoint <= 0x10ffff
      ? String.fromCodePoint(codepoint) : match;
  });
}

function plainText(html, max = 10_000) {
  return clean(decodeEntities(String(html || '')
    .replace(/<\/(?:p|li|h[1-6]|div)>/gi, '. ')
    .replace(/<br\s*\/?\s*>/gi, '. ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')), max);
}

function htmlAttribute(tag, name) {
  const match = String(tag || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '');
}

function extractElementByClass(html, className) {
  const source = String(html || '');
  const opening = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*class\\s*=\\s*(?:"[^"]*\\b${className}\\b[^"]*"|'[^']*\\b${className}\\b[^']*')[^>]*>`, 'i').exec(source);
  if (!opening) return '';
  const tagName = opening[1].toLowerCase();
  const start = opening.index + opening[0].length;
  const tokens = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
  tokens.lastIndex = start;
  let depth = 1;
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (/^<\//.test(token[0])) depth -= 1;
    else if (!/\/\s*>$/.test(token[0])) depth += 1;
    if (!depth) return source.slice(start, token.index);
  }
  return '';
}

function isoDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(dateString, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString || '')) return '';
  const date = new Date(`${dateString}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(left, right) {
  const a = Date.parse(`${left}T00:00:00.000Z`);
  const b = Date.parse(`${right}T00:00:00.000Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : NaN;
}

function argentinaDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ARGENTINA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

function parseNumericDate(value) {
  const match = clean(value, 40).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return match ? isoDate(Number(match[3]), Number(match[2]), Number(match[1])) : '';
}

function parseSpanishDate(value) {
  const text = normalize(value);
  const match = text.match(/(?:domingo|lunes|martes|miercoles|jueves|viernes|sabado)?\s*(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/);
  return match ? isoDate(Number(match[3]), MONTHS[match[2]], Number(match[1])) : '';
}

function inferYear(publicationDate, month, day) {
  const publishedYear = Number(publicationDate.slice(0, 4));
  let candidate = isoDate(publishedYear, month, day);
  if (!candidate) return '';
  if (daysBetween(publicationDate, candidate) < -45) candidate = isoDate(publishedYear + 1, month, day);
  return candidate;
}

function resolveEventDate(value, publicationDate) {
  const text = normalize(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publicationDate || '')) return '';
  const relative = text.match(/\b(hoy|manana)\b(?:\s+(domingo|lunes|martes|miercoles|jueves|viernes|sabado))?(?:\s+(\d{1,2}))?(?:\s+de\s+([a-z]+))?/);
  if (relative) {
    const date = addDays(publicationDate, relative[1] === 'manana' ? 1 : 0);
    const instant = new Date(`${date}T00:00:00.000Z`);
    if (relative[2] && instant.getUTCDay() !== WEEKDAYS[relative[2]]) return '';
    if (relative[3] && instant.getUTCDate() !== Number(relative[3])) return '';
    if (relative[4] && instant.getUTCMonth() + 1 !== MONTHS[relative[4]]) return '';
    return date;
  }
  const full = text.match(/(?:(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\s+)?(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?/);
  if (full && MONTHS[full[3]]) {
    const date = full[4]
      ? isoDate(Number(full[4]), MONTHS[full[3]], Number(full[2]))
      : inferYear(publicationDate, MONTHS[full[3]], Number(full[2]));
    if (!date) return '';
    if (full[1]) {
      const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
      if (weekday !== WEEKDAYS[full[1]]) return '';
    }
    return date;
  }
  const weekday = text.match(/\b(?:este|esta|el)\s+(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b(?:\s+(\d{1,2}))?/);
  if (weekday) {
    const publishedWeekday = new Date(`${publicationDate}T00:00:00.000Z`).getUTCDay();
    const delta = (WEEKDAYS[weekday[1]] - publishedWeekday + 7) % 7;
    const date = addDays(publicationDate, delta);
    if (weekday[2] && new Date(`${date}T00:00:00.000Z`).getUTCDate() !== Number(weekday[2])) return '';
    return date;
  }
  return '';
}

function canonicalOfficialUrl(value) {
  try {
    const url = new URL(value, SOURCE_LIST_URL);
    if (url.protocol !== 'https:' || url.hostname !== SOURCE_HOST) return '';
    if (!url.pathname.startsWith('/gcaba_historico/noticias/')) return '';
    url.hash = '';
    url.search = '';
    return url.toString();
  } catch (error) { return ''; }
}

function parseListing(html) {
  const cards = [];
  const source = String(html || '');
  const anchors = /<a\b[^>]*class\s*=\s*(?:"[^"]*\bcard\b[^"]*"|'[^']*\bcard\b[^']*')[^>]*>[\s\S]*?<\/a>/gi;
  for (const match of source.matchAll(anchors)) {
    const block = match[0];
    const opening = block.slice(0, block.indexOf('>') + 1);
    const url = canonicalOfficialUrl(htmlAttribute(opening, 'href'));
    const title = plainText(block.match(/<h4\b[^>]*class\s*=\s*(?:"[^"]*\bcard-title\b[^"]*"|'[^']*\bcard-title\b[^']*')[^>]*>([\s\S]*?)<\/h4>/i)?.[1], 240);
    const summary = plainText(block.match(/<p\b[^>]*class\s*=\s*(?:"[^"]*\bcard-text\b[^"]*"|'[^']*\bcard-text\b[^']*')[^>]*>([\s\S]*?)<\/p>/i)?.[1], 500);
    const publishedAt = parseNumericDate(block.match(/Fecha\s+de\s+publicaci[oó]n\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1]);
    if (url && title && publishedAt) cards.push({ officialUrl: url, title, summary, publishedAt });
  }
  return [...new Map(cards.map((item) => [item.officialUrl, item])).values()];
}

function candidateCard(card) {
  const text = normalize(`${card?.title || ''}. ${card?.summary || ''}`);
  if (!/\b(?:subte|estacion|estaciones|linea)\b/.test(text)) return false;
  return /\b(?:cierra|cerrara|cerrad[ao]s?|reabre|reabrira|reapertura|horario|acceso|accesos|posterg\w*|cancel\w*|suspend\w*|reprogram\w*)\b/.test(text);
}

function parseArticle(html, officialUrl) {
  const source = String(html || '');
  const title = plainText(source.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1], 240);
  const publishedRaw = source.match(/field--name-created[\s\S]{0,500}?>([^<>]*(?:de|\/)[^<>]*)<\/p>/i)?.[1] || '';
  const publishedAt = parseSpanishDate(plainText(publishedRaw, 100)) || parseNumericDate(plainText(publishedRaw, 40));
  const summary = plainText(source.match(/<p\b[^>]*class\s*=\s*(?:"[^"]*\blead\b[^"]*"|'[^']*\blead\b[^']*')[^>]*>([\s\S]*?)<\/p>/i)?.[1], 600);
  const body = plainText(extractElementByClass(source, 'field--name-body'), 12_000);
  return { title, publishedAt, summary, body, officialUrl: canonicalOfficialUrl(officialUrl) };
}

function classifications(value) {
  const text = normalize(value);
  const types = [];
  if (/\b(?:reabre|reabrira|reapertura)\b/.test(text)) types.push('station_reopening');
  if (/\b(?:acceso|accesos|ingreso|ingresos)\b.{0,100}\b(?:cerrad|inhabilitad|permanecera|permaneceran)\w*\b/.test(text)) {
    types.push('access_closure');
  }
  if (/\b(?:extendera|extender|extiende|funcionara)\b.{0,100}\b(?:horario|hasta)\b|\bhorario\b.{0,80}\bextendid\w*\b/.test(text)) {
    types.push('extended_hours');
  }
  if (/\b(?:estacion|estaciones)\b.{0,100}\b(?:cerrara|cerraran|cierra|cierran|permanecera\s+cerrada|permaneceran\s+cerradas)\b|\b(?:cerrara|cerraran|cierra|cierran)\b.{0,100}\b(?:estacion|estaciones)\b|\bcierre\b.{0,60}\b(?:estacion|estaciones)\b/.test(text)) {
    types.push('station_closure');
  }
  return [...new Set(types)];
}

function classifyArticle(article) {
  const cancellation = normalize(`${article?.title || ''}. ${article?.summary || ''}. ${article?.body || ''}`);
  if (/\b(?:se\s+posterga|postergad\w*|cancelad\w*|suspendid\w*|sin\s+efecto|reprogramad\w*)\b/.test(cancellation)) return '';
  const titleTypes = classifications(article?.title || '');
  if (titleTypes.length === 1) return titleTypes[0];
  if (titleTypes.length > 1) return '';
  const leading = splitSentences(article?.body || '').slice(0, 3).join('. ');
  const contextTypes = classifications(`${article?.summary || ''}. ${leading}`);
  return contextTypes.length === 1 ? contextTypes[0] : '';
}

function splitSentences(text) {
  return clean(text, 12_000).split(/(?<=[.!?])\s+/).map((item) => clean(item, 1200))
    .filter((item) => /[\p{L}\p{N}]/u.test(item));
}

function actionContext(article, type) {
  const sentences = splitSentences(article.body);
  const action = TYPE_ACTIONS[type];
  const selected = sentences.find((sentence) => action.test(normalize(sentence))) || '';
  const leading = sentences.slice(0, type === 'extended_hours' ? 5 : 3).join('. ');
  return {
    action: selected,
    identity: clean(`${article.title}. ${article.summary}. ${selected}. ${leading}`, 3000),
    timing: clean(`${article.summary}. ${selected}. ${article.title}`, 2400),
    affected: clean(type === 'extended_hours' ? `${selected}. ${leading}` : `${article.title}. ${selected || leading}`, 3600),
  };
}

function normalizeLine(value) {
  const token = normalize(value).replace(/^linea\s*/, '').replace(/\s+/g, '');
  return token === 'premetro' ? 'Premetro' : /^[a-h]$/.test(token) ? `Linea${token.toUpperCase()}` : '';
}

function findLines(text) {
  const lines = new Set();
  for (const match of normalize(text).matchAll(/\blinea\s+(premetro|[a-h])\b/g)) {
    const line = normalizeLine(match[1]);
    if (line) lines.add(line);
  }
  return [...lines];
}

function stationAliases(station) {
  return [station.name, ...(station.aliases || [])].map(normalize).filter(Boolean);
}

function findStations(text, line, catalog) {
  const haystack = ` ${normalize(text)} `;
  const matches = new Map();
  for (const station of catalog || []) {
    if (normalizeLine(station.line) !== line) continue;
    const aliases = stationAliases(station);
    const officialAliases = Object.entries(OFFICIAL_STATION_ALIASES[line] || {})
      .filter(([, canonical]) => canonical === station.name).map(([alias]) => alias);
    if ([...aliases, ...officialAliases].some((alias) => haystack.includes(` ${alias} `))) {
      matches.set(station.name, station.name);
    }
  }
  return [...matches.values()];
}

function extractDuration(text) {
  const source = clean(text, 12_000);
  const patterns = [
    /aproximadamente\s+por\s+(\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(d[ií]as?|semanas?|meses?)/i,
    /plazo\s+estimado[^.]{0,80}?\b(?:es|de)\s+(\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(d[ií]as?|semanas?|meses?)/i,
  ];
  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (match) return clean(`aproximadamente ${match[1]} ${match[2]}`, 120).toLowerCase();
  }
  return null;
}

function extractUntilTime(text) {
  const match = clean(text, 2400).match(/\bhasta\s+(?:las\s+)?(\d{1,2})[.:](\d{2})\b/i);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null;
}

function stableId(prefix, parts) {
  return `${prefix}-${createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 20)}`;
}

function reviewFor(article, reason, now = new Date()) {
  const officialUrl = canonicalOfficialUrl(article?.officialUrl);
  const publishedAt = /^\d{4}-\d{2}-\d{2}$/.test(article?.publishedAt || '') ? article.publishedAt : null;
  return {
    id: stableId('subte-review', [officialUrl || article?.title || 'unknown', reason]),
    title: clean(article?.title, 240) || 'Anuncio oficial sin estructura suficiente',
    officialUrl: officialUrl || SOURCE_LIST_URL,
    publishedAt,
    confidence: 'low',
    reason: clean(reason, 240),
    detectedAt: now.toISOString(),
  };
}

function parseOfficialArticle(article, catalog, now = new Date()) {
  if (!article?.title || !article?.publishedAt || !article?.body || !canonicalOfficialUrl(article?.officialUrl)) {
    return { events: [], review: reviewFor(article, 'Faltan título, fecha, cuerpo o enlace oficial.', now) };
  }
  const type = classifyArticle(article);
  if (!type) return { events: [], review: reviewFor(article, 'No se reconoció un tipo operativo preciso.', now) };
  const context = actionContext(article, type);
  const lines = findLines(context.identity);
  if (lines.length !== 1) return { events: [], review: reviewFor(article, 'La línea no resulta única.', now) };
  const line = lines[0];
  const stations = findStations(context.affected, line, catalog);
  if (type !== 'extended_hours' && !stations.length) {
    return { events: [], review: reviewFor(article, 'La estación no coincide con el catálogo.', now) };
  }
  let startsAt = resolveEventDate(context.timing, article.publishedAt);
  if (!startsAt && type === 'access_closure' && /\b(?:cerrados?|inhabilitados?)\b/.test(normalize(article.title))) {
    startsAt = article.publishedAt;
  }
  if (!startsAt) return { events: [], review: reviewFor(article, 'La fecha operativa es vaga o contradictoria.', now) };
  const distance = daysBetween(article.publishedAt, startsAt);
  if (!Number.isFinite(distance) || distance < 0 || distance > 366) {
    return { events: [], review: reviewFor(article, 'La fecha operativa queda fuera de un rango seguro.', now) };
  }
  const untilTime = type === 'extended_hours' ? extractUntilTime(context.timing) : null;
  if (type === 'extended_hours' && !untilTime) {
    return { events: [], review: reviewFor(article, 'El horario extendido no informa una hora exacta.', now) };
  }
  const durationText = ['station_closure', 'access_closure'].includes(type)
    ? extractDuration(`${context.action}. ${article.body}`) : null;
  const eventStations = type === 'extended_hours' ? [null] : stations;
  const events = eventStations.map((station) => ({
    id: stableId('subte', [article.officialUrl, type, line, station || '', startsAt]),
    type,
    line,
    station,
    affectedStations: type === 'extended_hours' ? stations : [station],
    startsAt,
    untilTime,
    durationText,
    title: clean(article.title, 240),
    officialUrl: canonicalOfficialUrl(article.officialUrl),
    publishedAt: article.publishedAt,
    detectedAt: now.toISOString(),
    confidence: 'high',
  }));
  return { events, review: null };
}

function validEvent(item) {
  return /^subte-[a-f0-9]{20}$/.test(item?.id || '')
    && EVENT_TYPES.has(item?.type)
    && Boolean(normalizeLine(item?.line))
    && (item.type === 'extended_hours' || Boolean(clean(item?.station, 120)))
    && Array.isArray(item?.affectedStations) && item.affectedStations.length <= 20
    && item.affectedStations.every((station) => Boolean(clean(station, 120)))
    && /^\d{4}-\d{2}-\d{2}$/.test(item?.startsAt || '')
    && /^\d{4}-\d{2}-\d{2}$/.test(item?.publishedAt || '')
    && (item.type !== 'extended_hours' || /^\d{2}:\d{2}$/.test(item?.untilTime || ''))
    && Boolean(clean(item?.title, 240))
    && canonicalOfficialUrl(item?.officialUrl) === item.officialUrl
    && Number.isFinite(Date.parse(item?.detectedAt || ''))
    && item?.confidence === 'high';
}

function validReview(item) {
  return /^subte-review-[a-f0-9]{20}$/.test(item?.id || '')
    && Boolean(clean(item?.title, 240))
    && canonicalOfficialUrl(item?.officialUrl) === item.officialUrl
    && item?.confidence === 'low'
    && Boolean(clean(item?.reason, 240))
    && Number.isFinite(Date.parse(item?.detectedAt || ''));
}

function validStoredState(value) {
  return value?.schemaVersion === SCHEMA_VERSION
    && Array.isArray(value?.events) && value.events.every(validEvent)
    && Array.isArray(value?.reviews) && value.reviews.every(validReview)
    && Array.isArray(value?.seenArticles) && value.seenArticles.every((item) => (
      canonicalOfficialUrl(item?.officialUrl) === item.officialUrl
      && ['accepted', 'review'].includes(item?.result)
      && Number.isFinite(Date.parse(item?.firstSeenAt || ''))
      && Number.isFinite(Date.parse(item?.lastSeenAt || ''))
    ))
    && Number.isFinite(Date.parse(value?.checkedAt || ''));
}

function mergeAdvisoryState(previous, observation, now = new Date()) {
  if (!validStoredState(previous)) throw new Error('estado anterior de avisos inválido');
  const today = argentinaDate(now);
  const previousEvents = new Map(previous.events.map((item) => [item.id, item]));
  const previousReviews = new Map(previous.reviews.map((item) => [item.id, item]));
  const processedUrls = new Set((observation?.processedArticles || [])
    .map((item) => canonicalOfficialUrl(item?.officialUrl)).filter(Boolean));
  const events = new Map(previous.events
    .filter((item) => !processedUrls.has(item.officialUrl)).map((item) => [item.id, item]));
  const reviews = new Map(previous.reviews
    .filter((item) => !processedUrls.has(item.officialUrl)).map((item) => [item.id, item]));
  const seen = new Map(previous.seenArticles.map((item) => [item.officialUrl, item]));
  const newEventIds = [];
  const newReviewIds = [];
  for (const event of observation?.events || []) {
    if (!validEvent(event)) continue;
    const old = previousEvents.get(event.id);
    if (!old) newEventIds.push(event.id);
    events.set(event.id, old ? { ...event, detectedAt: old.detectedAt } : event);
  }
  for (const review of observation?.reviews || []) {
    if (!validReview(review)) continue;
    const old = previousReviews.get(review.id);
    if (!old) newReviewIds.push(review.id);
    reviews.set(review.id, old ? { ...review, detectedAt: old.detectedAt } : review);
  }
  for (const article of observation?.processedArticles || []) {
    const officialUrl = canonicalOfficialUrl(article?.officialUrl);
    if (!officialUrl) continue;
    const old = seen.get(officialUrl);
    seen.set(officialUrl, {
      officialUrl,
      publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(article?.publishedAt || '') ? article.publishedAt : null,
      result: clean(article?.result, 20) || 'review',
      firstSeenAt: old?.firstSeenAt || now.toISOString(),
      lastSeenAt: now.toISOString(),
    });
  }
  const retainedEvents = [...events.values()].filter((item) => {
    const age = daysBetween(item.startsAt, today);
    return Number.isFinite(age) && age <= RETENTION_DAYS;
  });
  const retainedReviews = [...reviews.values()].filter((item) => {
    const basis = item.publishedAt || item.detectedAt?.slice(0, 10);
    const age = daysBetween(basis, today);
    return Number.isFinite(age) && age <= REVIEW_RETENTION_DAYS;
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    source: previous.source || { name: 'Buenos Aires Ciudad · Subte', listingUrl: SOURCE_LIST_URL },
    checkedAt: now.toISOString(),
    events: retainedEvents.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)),
    reviews: retainedReviews.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || '')),
    seenArticles: [...seen.values()]
      .sort((a, b) => a.lastSeenAt.localeCompare(b.lastSeenAt)).slice(-500)
      .sort((a, b) => a.officialUrl.localeCompare(b.officialUrl)),
    newEventIds,
    newReviewIds,
  };
}

function publicEvent(item) {
  return {
    id: item.id, type: item.type, line: normalizeLine(item.line),
    station: item.station || null,
    affectedStations: item.affectedStations.map((station) => clean(station, 120)).filter(Boolean).slice(0, 20),
    startsAt: item.startsAt, untilTime: item.untilTime || null,
    durationText: item.durationText ? clean(item.durationText, 120) : null,
    title: clean(item.title, 240), officialUrl: item.officialUrl,
    publishedAt: item.publishedAt,
  };
}

function publicAdvisoryState(state, now = new Date(), { operations = false } = {}) {
  if (!validStoredState(state)) throw new Error('estado de avisos inválido');
  const today = argentinaDate(now);
  const events = state.events.filter((item) => {
    const days = daysBetween(today, item.startsAt);
    return Number.isFinite(days) && days >= 0 && days <= (operations ? 366 : VISIBLE_DAYS);
  }).map(publicEvent);
  const output = {
    schemaVersion: SCHEMA_VERSION,
    source: { name: clean(state.source?.name, 120), listingUrl: SOURCE_LIST_URL },
    checkedAt: state.checkedAt,
    visibleDays: VISIBLE_DAYS,
    events,
    signals: [
      ...state.events.map((item) => ({ ...item, kind: 'official_notice' })),
      ...state.reviews.map((item) => ({ ...item, kind: 'review_required' })),
    ].map((item) => ({
      id: item.id,
      kind: item.kind,
      officialUrl: item.officialUrl,
      publishedAt: item.publishedAt || null,
    })).sort((left, right) => left.id.localeCompare(right.id)),
  };
  if (operations) {
    output.reviews = state.reviews.map((item) => ({
      id: item.id, title: clean(item.title, 240), officialUrl: item.officialUrl,
      publishedAt: item.publishedAt || null, reason: clean(item.reason, 240),
    }));
  }
  return output;
}

function semanticState(state) {
  return JSON.stringify({ events: state?.events || [], reviews: state?.reviews || [], seenArticles: state?.seenArticles || [] });
}

module.exports = {
  ARGENTINA_TIME_ZONE,
  EVENT_TYPES,
  SCHEMA_VERSION,
  SOURCE_LIST_URL,
  VISIBLE_DAYS,
  addDays,
  actionContext,
  argentinaDate,
  candidateCard,
  classifyArticle,
  daysBetween,
  findLines,
  findStations,
  mergeAdvisoryState,
  parseArticle,
  parseListing,
  parseOfficialArticle,
  publicAdvisoryState,
  reviewFor,
  resolveEventDate,
  semanticState,
  validStoredState,
};
