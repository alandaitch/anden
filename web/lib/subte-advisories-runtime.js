'use strict';

const { get, put } = require('@vercel/blob');
const seed = require('../data/subte-advisories-seed.json');
const { semanticState, validStoredState } = require('./subte-advisories');

const BLOB_PATH = 'subte/upcoming-advisories.json';

async function readStoredAdvisories({ getImpl = get, fallback = seed } = {}) {
  if (!validStoredState(fallback)) throw new Error('seed de avisos de Subte inválido');
  const result = await getImpl(BLOB_PATH, { access: 'private', useCache: false });
  if (result == null) return fallback;
  if (!result.stream) throw new Error('Blob de avisos de Subte sin contenido');
  const value = JSON.parse(await new Response(result.stream).text());
  if (!validStoredState(value)) throw new Error('Blob de avisos de Subte inválido');
  return value;
}

async function writeStoredAdvisories(next, previous, { putImpl = put } = {}) {
  if (!validStoredState(next)) throw new Error('estado de avisos de Subte inválido');
  const changed = !previous || semanticState(next) !== semanticState(previous);
  await putImpl(BLOB_PATH, JSON.stringify(next), {
    access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json',
  });
  return changed;
}

module.exports = { BLOB_PATH, readStoredAdvisories, writeStoredAdvisories };
