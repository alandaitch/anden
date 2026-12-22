'use strict';

const { timingSafeEqual } = require('node:crypto');
const { allowPublicGet, jsonError, requestQuery } = require('../lib/http');
const { publicAdvisoryState } = require('../lib/subte-advisories');
const { readStoredAdvisories } = require('../lib/subte-advisories-runtime');

function authorized(value, secret) {
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  const received = Buffer.from(String(value || ''));
  return Boolean(secret) && expected.length === received.length && timingSafeEqual(expected, received);
}

function createHandler({ readState = readStoredAdvisories, now = () => new Date() } = {}) {
  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    try {
      const query = requestQuery(req);
      const operations = query.operations === '1';
      if (operations && !authorized(req.headers.authorization, process.env.CRON_SECRET)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(401).json({ error: 'no autorizado' });
      }
      const state = publicAdvisoryState(await readState(), now(), { operations });
      res.setHeader('Cache-Control', operations ? 'no-store' : 's-maxage=300, stale-while-revalidate=3600');
      return res.status(200).json(state);
    } catch (error) {
      return jsonError(res, 503, 'avisos de Subte no disponibles');
    }
  };
}

module.exports = createHandler();
module.exports._test = { authorized, createHandler };
