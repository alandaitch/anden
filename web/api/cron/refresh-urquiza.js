'use strict';

const { timingSafeEqual } = require('node:crypto');
const { get, put } = require('@vercel/blob');
const stations = require('../../data/urquiza-estaciones.json');
const { refreshUrquizaSchedule, validSchedule } = require('../../lib/urquiza-refresh');

const BLOB_PATH = 'urquiza/horarios.json';

function authorized(value, secret) {
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  const received = Buffer.from(String(value || ''));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

async function existingSchedule() {
  try {
    const result = await get(BLOB_PATH);
    if (!result?.stream) return null;
    const schedule = JSON.parse(await new Response(result.stream).text());
    return validSchedule(schedule) ? schedule : null;
  } catch (error) { return null; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'método no permitido' });
  }
  if (!process.env.CRON_SECRET || !authorized(req.headers.authorization, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: 'no autorizado' });
  }
  try {
    const next = await refreshUrquizaSchedule(stations);
    if (!validSchedule(next)) throw new Error('El horario extraído no superó la validación.');
    const current = await existingSchedule();
    if (current?.source?.pdfSha256 === next.source.pdfSha256
      && current?.holidayProvenance?.sha256 === next.holidayProvenance.sha256) {
      return res.status(200).json({ ok: true, changed: false });
    }
    await put(BLOB_PATH, JSON.stringify(next), {
      access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json',
    });
    return res.status(200).json({ ok: true, changed: true, sourceDate: next.source.extractedAt });
  } catch (error) {
    console.error('Urquiza refresh failed:', error.message);
    return res.status(502).json({ ok: false, error: 'fuente oficial no válida; se mantiene el horario vigente' });
  }
};
