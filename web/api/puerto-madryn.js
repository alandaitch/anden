'use strict';

const { allowPublicGet, jsonError, requestQuery } = require('../lib/http');
const { puertoMadrynStop } = require('../lib/puerto-madryn-static');

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  const query = requestQuery(req);
  if (query.ep !== 'stop' || !/^madryn-[A-Za-z0-9.-]{1,50}$/.test(String(query.id || ''))) {
    return jsonError(res, 400, 'parada inválida');
  }
  const data = puertoMadrynStop(query.id);
  if (!data) return jsonError(res, 404, 'parada inexistente');
  res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
  return res.status(200).json(data);
};
