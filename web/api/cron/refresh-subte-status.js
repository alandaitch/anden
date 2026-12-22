'use strict';

const { timingSafeEqual } = require('node:crypto');
const catalog = require('../../data/subte-estaciones.json');
const { fetchJson } = require('../../lib/http');
const {
  parseOfficialAlerts,
  mergeStatusState,
} = require('../../lib/subte-station-status');
const {
  readStoredStatus,
  writeStoredStatus,
  manualEntries,
} = require('../../lib/subte-station-status-runtime');

const OFFICIAL_FEED = 'https://apitransporte.buenosaires.gob.ar/subtes/serviceAlerts';

function authorized(value, secret) {
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  const received = Buffer.from(String(value || ''));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function createHandler({
  fetchJsonImpl = fetchJson,
  readStatus = readStoredStatus,
  writeStatus = writeStoredStatus,
  overrides = manualEntries,
  now = () => new Date(),
  logger = console,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'método no permitido' });
    }
    if (!process.env.CRON_SECRET || !authorized(req.headers.authorization, process.env.CRON_SECRET)) {
      return res.status(401).json({ error: 'no autorizado' });
    }
    const clientId = process.env.BA_CLIENT_ID;
    const clientSecret = process.env.BA_CLIENT_SECRET;
    if (!clientId || !clientSecret) return res.status(503).json({ ok: false, error: 'fuente oficial no configurada' });

    try {
      const query = new URLSearchParams({ client_id: clientId, json: '1' });
      query.set('client_secret', clientSecret);
      const response = await fetchJsonImpl(`${OFFICIAL_FEED}?${query}`, {
        timeoutMs: 8000, maxBytes: 2 * 1024 * 1024, headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`fuente oficial HTTP ${response.status}`);
      const checkedAt = now();
      const observation = parseOfficialAlerts(response.data, catalog, checkedAt);
      const previous = await readStatus();
      const next = mergeStatusState(previous, observation, overrides(), checkedAt);
      const changed = await writeStatus(next, previous);
      return res.status(200).json({
        ok: true,
        changed,
        activeStations: next.stations.length,
        sourceTimestamp: observation.feedTimestamp,
      });
    } catch (error) {
      logger.error('Subte station status refresh failed:', error.message);
      return res.status(502).json({
        ok: false,
        error: 'fuente oficial no válida; se mantiene el último estado conocido',
      });
    }
  };
}

module.exports = createHandler();
module.exports._test = { createHandler, authorized, OFFICIAL_FEED };
