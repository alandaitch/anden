'use strict';

// Ferrovías publica el itinerario vigente por estación y sentido.
// Este proxy consulta esa fuente en cada actualización de caché.
const { allowPublicGet, jsonError, requestQuery } = require('../lib/http');
const HOLIDAYS = require('../data/urquiza-horarios.json').nationalHolidays || [];

const SOURCE_URL = 'https://ferrovias.com.ar/horarios/';
const STATIONS = {
  'belgrano-norte:retiro': 'Retiro',
  'belgrano-norte:saldias': 'Saldías',
  'belgrano-norte:ciudad-universitaria': 'C. Universitaria',
  'belgrano-norte:aristobulo-del-valle': 'A. del Valle',
  'belgrano-norte:manuel-padilla': 'M. Padilla',
  'belgrano-norte:florida': 'Florida',
  'belgrano-norte:munro': 'Munro',
  'belgrano-norte:carapachay': 'Carapachay',
  'belgrano-norte:villa-adelina': 'V. Adelina',
  'belgrano-norte:boulogne': 'Boulogne',
  'belgrano-norte:montes': 'Montes',
  'belgrano-norte:don-torcuato': 'Don Torcuato',
  'belgrano-norte:adolfo-sourdeaux': 'A. Sourdeaux',
  'belgrano-norte:villa-de-mayo': 'Villa de Mayo',
  'belgrano-norte:los-polvorines': 'Los Polvorines',
  'belgrano-norte:pablo-nogues': 'Ing. P. Nogues',
  'belgrano-norte:grand-bourg': 'Grand Bourg',
  'belgrano-norte:tierras-altas': 'Tierras Altas',
  'belgrano-norte:tortuguitas': 'Tortuguitas',
  'belgrano-norte:manuel-alberti': 'M. Alberti',
  'belgrano-norte:del-viso': 'Del Viso',
  'belgrano-norte:cecilia-grierson': 'Cecilia Grierson',
  'belgrano-norte:villa-rosa': 'Villa Rosa',
};

function buenosAiresParts(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const field = (type) => Number(parts.find((part) => part.type === type).value);
  return { year: field('year'), month: field('month'), day: field('day'), hour: field('hour'), minute: field('minute') };
}

function dayInfo(now = Date.now()) {
  const p = buenosAiresParts(now);
  const date = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  if (HOLIDAYS.includes(date)) return { code: 'dom', label: 'domingo o feriado', date, parts: p };
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  if (weekday === 0) return { code: 'dom', label: 'domingo o feriado', date, parts: p };
  if (weekday === 6) return { code: 'sab', label: 'sábado', date, parts: p };
  return { code: 'lv', label: 'día hábil', date, parts: p };
}

function parseMinutes(value) {
  const match = String(value).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : null;
}

function parseOfficialTimes(html) {
  const matches = [...String(html).matchAll(/<td[^>]*class=["'][^"']*fv-highlight[^"']*["'][^>]*>\s*([^<]+?)\s*<\/td>/gi)];
  const times = matches.map((match) => parseMinutes(match[1])).filter(Number.isInteger);
  return [...new Set(times)].sort((a, b) => a - b);
}

async function fetchOfficialTimes(origin, destination, dayCode) {
  const url = new URL(SOURCE_URL);
  url.searchParams.set('origen', origin);
  url.searchParams.set('destino', destination);
  url.searchParams.set('tipo_dia', dayCode);
  url.searchParams.set('hora_desde', '00:00');
  url.searchParams.set('hora_hasta', '24:00');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { headers: { Accept: 'text/html' }, signal: controller.signal });
    if (!response.ok || new URL(response.url).hostname !== 'ferrovias.com.ar') throw new Error('fuente no disponible');
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) throw new Error('respuesta demasiado grande');
    const times = parseOfficialTimes(text);
    if (!times.length) throw new Error('sin horarios oficiales');
    return times;
  } finally {
    clearTimeout(timer);
  }
}

function secondsUntil(minutes, now = Date.now()) {
  const p = buenosAiresParts(now);
  // Argentina no usa horario de verano. Convertimos el calendario local a UTC-3.
  let scheduled = Date.UTC(p.year, p.month - 1, p.day, 3, minutes, 0);
  if (p.hour >= 20 && minutes < 180) scheduled += 24 * 60 * 60 * 1000;
  return Math.round((scheduled - now) / 1000);
}

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  const stationId = String(requestQuery(req).station || '');
  const origin = STATIONS[stationId];
  if (!origin) return jsonError(res, 400, 'station inválida');
  const day = dayInfo();
  try {
    const [toRetiro, toVillaRosa] = await Promise.all([
      origin === 'Retiro' ? Promise.resolve([]) : fetchOfficialTimes(origin, 'Retiro', day.code),
      origin === 'Villa Rosa' ? Promise.resolve([]) : fetchOfficialTimes(origin, 'Villa Rosa', day.code),
    ]);
    const now = Date.now();
    const arrivals = [
      ...toRetiro.map((minutes) => ({ destination: 'Retiro', seconds: secondsUntil(minutes, now) })),
      ...toVillaRosa.map((minutes) => ({ destination: 'Villa Rosa', seconds: secondsUntil(minutes, now) })),
    ].filter((arrival) => arrival.seconds >= -60).sort((a, b) => a.seconds - b.seconds).slice(0, 12);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ stationId, sourceUrl: SOURCE_URL, day: day.label, fetchedAt: new Date(now).toISOString(), arrivals });
  } catch (error) {
    return jsonError(res, 502, 'ferrovias inalcanzable');
  }
};

module.exports._test = { STATIONS, parseMinutes, parseOfficialTimes, secondsUntil, dayInfo };
