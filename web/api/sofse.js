// Proxy de arribos de Trenes Argentinos (SOFSE). Sin token: /arribos/estacion/{id}.
// Corre en el servidor (evita CORS del navegador).
const { allowPublicGet, fetchJson, jsonError, requestQuery } = require('../lib/http');

function buildSofseUrl(query = {}) {
  const station = String(query.station || '');
  if (!/^\d{1,6}$/.test(station)) return null;
  const url = new URL(`https://api-servicios.sofse.gob.ar/v1/arribos/estacion/${station}`);
  const cantidad = /^\d{1,2}$/.test(String(query.cantidad || '')) ? Math.min(20, Math.max(1, Number(query.cantidad))) : 20;
  url.searchParams.set('cantidad', String(cantidad));
  if (/^\d{1,6}$/.test(String(query.ramal || ''))) url.searchParams.set('ramal', String(query.ramal));
  if (/^[12]$/.test(String(query.sentido || ''))) url.searchParams.set('sentido', String(query.sentido));
  const fecha = String(query.fecha || ''), hora = String(query.hora || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    url.searchParams.set('fecha', fecha);
    url.searchParams.set('hora', hora);
  }
  return url;
}

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  const url = buildSofseUrl(requestQuery(req));
  if (!url) {
    return jsonError(res, 400, 'station inválida');
  }
  try {
    const upstream = await fetchJson(url.toString(), {
      headers: { Accept: 'application/json' },
    });
    if (!upstream.ok) return jsonError(res, 502, 'sofse', { status: upstream.status });
    res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=30');
    return res.status(200).json(upstream.data);
  } catch (e) {
    return jsonError(res, 502, 'sofse inalcanzable');
  }
};

module.exports._test = { buildSofseUrl };
