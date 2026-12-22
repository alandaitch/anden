'use strict';

const { timingSafeEqual } = require('node:crypto');
const { fetchJson } = require('../../lib/http');
const { applyHealthCheck, publicStatus } = require('../../lib/bus-realtime-state');
const { busHealthStore } = require('../../lib/bus-realtime-runtime');
const { probeBusProviders } = require('../../lib/bus-realtime-probes');

function authorized(value, secret) {
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  const received = Buffer.from(String(value || ''));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function publicProbe(probe) {
  const outcome = probe && probe.ok === true ? 'healthy'
    : probe && probe.ok === null ? 'inconclusive' : 'failed';
  return { configured: Boolean(probe && probe.configured), outcome };
}

function createHandler({
  store = busHealthStore(),
  probeImpl = probeBusProviders,
  now = Date.now,
  logger = console,
  env = process.env,
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'método no permitido' });
    }
    if (!env.CRON_SECRET || !authorized(req.headers.authorization, env.CRON_SECRET)) {
      return res.status(401).json({ error: 'no autorizado' });
    }
    try {
      const previous = await store.read({ bypassMemory: true });
      const probes = await probeImpl({
        clientId: env.BA_CLIENT_ID,
        clientSecret: env.BA_CLIENT_SECRET,
        apiKey: env.OBA_API_KEY,
        fetchJson,
        now,
      });
      const candidate = applyHealthCheck(previous, probes, now());
      const next = await store.write(candidate);
      const changed = previous.available !== next.available || previous.provider !== next.provider;
      if (changed) {
        logger.info(JSON.stringify({
          event: 'bus_realtime_state_changed',
          available: next.available,
          provider: next.provider,
        }));
      }
      return res.status(200).json({
        ok: true,
        changed,
        status: publicStatus(next, now()),
        probes: { gcba: publicProbe(probes.gcba), oba: publicProbe(probes.oba) },
      });
    } catch (error) {
      logger.error(JSON.stringify({ event: 'bus_realtime_monitor_failed' }));
      return res.status(500).json({ ok: false, error: 'monitor inalcanzable' });
    }
  };
}

module.exports = createHandler();
module.exports._test = { authorized, createHandler, publicProbe };
