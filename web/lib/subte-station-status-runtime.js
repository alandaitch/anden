'use strict';

const { get, put } = require('@vercel/blob');
const seed = require('../data/subte-station-status-seed.json');
const manual = require('../data/subte-station-status-manual.json');
const catalog = require('../data/subte-estaciones.json');
const {
  validStoredState,
  validatedManualEntries,
  semanticState,
} = require('./subte-station-status');

const BLOB_PATH = 'subte/station-status.json';

async function readStoredStatus({ getImpl = get, fallback = seed } = {}) {
  try {
    const result = await getImpl(BLOB_PATH, { access: 'private', useCache: false });
    if (!result?.stream) return fallback;
    const value = JSON.parse(await new Response(result.stream).text());
    return validStoredState(value) ? value : fallback;
  } catch (error) { return fallback; }
}

async function writeStoredStatus(next, previous, { putImpl = put } = {}) {
  if (!validStoredState(next)) throw new Error('estado de Subte inválido');
  if (previous && semanticState(next) === semanticState(previous)) return false;
  await putImpl(BLOB_PATH, JSON.stringify(next), {
    access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json',
  });
  return true;
}

function manualEntries(environmentJson = process.env.SUBTE_STATION_STATUS_OVERRIDE_JSON) {
  return validatedManualEntries(manual, environmentJson, catalog);
}

module.exports = {
  BLOB_PATH,
  readStoredStatus,
  writeStoredStatus,
  manualEntries,
};
