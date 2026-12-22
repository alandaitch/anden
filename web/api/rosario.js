'use strict';

const { allowPublicGet, fetchJson, jsonError, requestQuery } = require('../lib/http');
const { compactMunicipalBoard } = require('../lib/rosario-nearby-bondi');
const { stops: rosarioStops } = require('../data/rosario.stops.json');
const rosarioCatalog = require('../data/regions/rosario.transport.json');

const BIKES_URL = 'https://app.cuandollegarosario.com/api/public/bicis/stations';

function compactStations(payload) {
  return (payload?.data?.stations || []).slice(0, 200).map((station) => {
    const lat = Number(station.location?.latitude);
    const lng = Number(station.location?.longitude);
    const bikes = Math.max(0, Number(station.bikes) || 0);
    const docks = Math.max(0, Number(station.anchor) || 0);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      id: `rosario:${String(station.id).slice(0, 30)}`,
      name: String(station.name || station.address || 'Estación').trim().slice(0, 120),
      address: String(station.address || '').trim().slice(0, 160), lat, lng, bikes, docks,
      inService: station.status === 'active', tandem: Math.max(0, Number(station.tandem) || 0),
      childSeat: Math.max(0, Number(station.withBackseat) || 0),
      updatedAt: Number(station.last_connection_date) || null,
    };
  }).filter(Boolean);
}

module.exports = async (req, res) => {
  if (!allowPublicGet(req, res)) return;
  const query = requestQuery(req);
  if (!['bikes', 'arrivals'].includes(query.ep)) return jsonError(res, 400, 'ep inválido');
  try {
    if (query.ep === 'arrivals') {
      const stop = String(query.stop || '');
      if (!/^\d{1,8}$/.test(stop)) return jsonError(res, 400, 'parada inválida');
      const url = `https://ws.rosario.gob.ar/ubicaciones/public/cuandollega?parada=${encodeURIComponent(stop)}`;
      const upstream = await fetchJson(url, { headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (+https://anden.app)' }, timeoutMs: 6000, maxBytes: 512 * 1024 });
      if (!upstream.ok) return jsonError(res, 502, 'arribos Rosario inalcanzables');
      const candidate = rosarioStops.find((item) => item.id === stop);
      const board = candidate && compactMunicipalBoard(upstream.data, candidate);
      if (!board) return jsonError(res, 502, 'arribos Rosario inválidos');
      res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=30');
      return res.status(200).json(board);
    }
    const upstream = await fetchJson(BIKES_URL, { headers: { Accept: 'application/json', 'User-Agent': 'Anden/1.0 (+https://anden.app)' }, timeoutMs: 6000, maxBytes: 512 * 1024 });
    if (!upstream.ok) {
      const places = rosarioCatalog.modes.find((mode) => mode.id === 'bike')?.lines?.[0]?.places || [];
      const stations = places.map((station) => ({
        id: `rosario:${station.id}`, name: typeof station.name === 'string' ? station.name : station.name?.es,
        lat: station.lat, lng: station.lng, bikes: null, docks: null, inService: true,
        availabilityUnknown: true,
      }));
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ stations, degraded: true, source: { name: 'Mi bici tu bici', url: 'https://www.mibicitubici.gob.ar/' } });
    }
    res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=60');
    return res.status(200).json({ stations: compactStations(upstream.data), source: { name: 'Mi bici tu bici', url: 'https://www.mibicitubici.gob.ar/' } });
  } catch {
    return jsonError(res, 502, 'bicicletas Rosario inalcanzables');
  }
};

module.exports.compactStations = compactStations;
