'use strict';

const { allowPublicGet, jsonError } = require('../lib/http');
const { currentBusStatus } = require('../lib/bus-realtime-runtime');

function createHandler({ statusImpl = currentBusStatus } = {}) {
  return async (req, res) => {
    if (!allowPublicGet(req, res)) return;
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
    try {
      const status = await statusImpl();
      return res.status(200).json(status);
    } catch (error) {
      return jsonError(res, 503, 'estado temporalmente inalcanzable');
    }
  };
}

module.exports = createHandler();
module.exports._test = { createHandler };
