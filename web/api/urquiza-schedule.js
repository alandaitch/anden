'use strict';

const { get } = require('@vercel/blob');
const fallback = require('../data/urquiza-horarios.json');
const { allowPublicGet, jsonError } = require('../lib/http');
const { validSchedule } = require('../lib/urquiza-refresh');

const BLOB_PATH = 'urquiza/horarios.json';

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  try {
    const result = await get(BLOB_PATH);
    if (result?.stream) {
      const text = await new Response(result.stream).text();
      const schedule = JSON.parse(text);
      if (validSchedule(schedule)) {
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
        return res.status(200).json(schedule);
      }
    }
  } catch (error) {
    // La copia versionada conserva el servicio ante una falla temporal del almacenamiento.
  }
  if (!validSchedule(fallback)) return jsonError(res, 503, 'horario no disponible');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(200).json(fallback);
};
