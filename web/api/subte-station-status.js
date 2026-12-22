'use strict';

const { allowPublicGet, jsonError } = require('../lib/http');
const { publicStatusState } = require('../lib/subte-station-status');
const { readStoredStatus } = require('../lib/subte-station-status-runtime');

function createHandler({ readStatus = readStoredStatus } = {}) {
  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    try {
      const state = publicStatusState(await readStatus());
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
      return res.status(200).json(state);
    } catch (error) {
      return jsonError(res, 503, 'estado de estaciones no disponible');
    }
  };
}

module.exports = createHandler();
module.exports._test = { createHandler };
