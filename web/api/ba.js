// Proxy de la API de Transporte de la Ciudad (subte + EcoBici).
// La credencial va en variables de entorno de Vercel (NO en el cliente).
const ID = process.env.BA_CLIENT_ID;
const SECRET = process.env.BA_CLIENT_SECRET;
const { allowPublicGet, fetchBuffer, fetchJson, jsonError, requestQuery } = require('../lib/http');

const endpoints = {
  subte: { path: 'subtes/forecastGTFS', json: true, cache: 15 },
  'subte-alerts': { path: 'subtes/serviceAlerts', json: true, cache: 15 },
  'ecobici-info': { path: 'ecobici/gbfs/stationInformation', json: true, cache: 30 },
  'ecobici-status': { path: 'ecobici/gbfs/stationStatus', json: true, cache: 15 },
  'colectivos-forecast': { path: 'colectivos/forecastGTFS', json: true, cache: 15, stopCode: true },
  'colectivos-positions': { path: 'colectivos/vehiclePositions', json: false, cache: 5 },
};

const ECOBICI_GBFS_DISCOVERY = 'https://buenosaires.publicbikesystem.net/customer/gbfs/v3.0/gbfs.json';
const ecoBiciFeeds = {
  'ecobici-info': 'station_information',
  'ecobici-status': 'station_status',
};

function publicStationName(name) {
  if (!Array.isArray(name)) return name;
  return name.find((item) => item?.language === 'es')?.text || name.find((item) => item?.text)?.text || '';
}

async function fetchEcoBiciPublicFeed(endpoint) {
  const wantedFeed = ecoBiciFeeds[endpoint];
  if (!wantedFeed) return null;

  const discovery = await fetchJson(ECOBICI_GBFS_DISCOVERY);
  if (!discovery.ok) return discovery;

  const feedUrl = discovery.data?.data?.feeds?.find((feed) => feed.name === wantedFeed)?.url;
  const parsed = new URL(String(feedUrl || ''));
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'buenosaires.publicbikesystem.net') {
    throw new Error('feed EcoBici no confiable');
  }
  const upstream = await fetchJson(parsed.toString());
  if (upstream.ok && wantedFeed === 'station_information' && Array.isArray(upstream.data?.data?.stations)) {
    upstream.data.data.stations = upstream.data.data.stations.map((station) => ({
      ...station,
      name: publicStationName(station.name),
    }));
  }
  return upstream;
}

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  const requestParams = requestQuery(req);
  const endpoint = endpoints[requestParams.ep];
  if (!endpoint) return jsonError(res, 400, 'ep inválido');
  if (endpoint.stopCode && !/^[A-Za-z0-9_-]{1,80}$/.test(String(requestParams.StopCode || ''))) {
    return jsonError(res, 400, 'StopCode inválido');
  }

  try {
    let upstream;
    if (ID && SECRET) {
      const query = new URLSearchParams({ client_id: ID, client_secret: SECRET });
      if (endpoint.json) query.set('json', '1');
      if (endpoint.stopCode) query.set('StopCode', String(requestParams.StopCode));
      const url = `https://apitransporte.buenosaires.gob.ar/${endpoint.path}?${query}`;
      upstream = endpoint.json
        ? await fetchJson(url, { headers: { Accept: 'application/json' } })
        : await fetchBuffer(url, {
          headers: { Accept: 'application/x-protobuf' },
          maxBytes: 8 * 1024 * 1024,
        });
    }

    if ((!upstream || !upstream.ok) && endpoint.json && ecoBiciFeeds[requestParams.ep]) {
      upstream = await fetchEcoBiciPublicFeed(requestParams.ep);
    }

    if (!upstream) return jsonError(res, 503, 'no configurado');
    if (!upstream.ok) return jsonError(res, 502, 'ba', { status: upstream.status });
    res.setHeader('Cache-Control', `s-maxage=${endpoint.cache}, stale-while-revalidate=30`);
    if (endpoint.json) return res.status(200).json(upstream.data);
    res.setHeader('Content-Type', 'application/x-protobuf');
    return res.status(200).send(upstream.data);
  } catch (e) {
    return jsonError(res, 502, 'ba inalcanzable');
  }
};
