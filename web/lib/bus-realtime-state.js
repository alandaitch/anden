'use strict';

const PROVIDERS = Object.freeze(['gcba', 'oba']);
const ACTIVATE_AFTER = 3;
const DEACTIVATE_AFTER = 2;
const STATE_TTL_SECONDS = 7 * 24 * 60 * 60;
const STATUS_MAX_AGE_MS = 12 * 60 * 1000;
const STATUS_KEY = 'status';
const PROBE_BUCKET_MS = 5 * 60_000;
const ANNOUNCEMENT_URL = 'https://data.buenosaires.gob.ar/es/dataset/api-transporte-publico';

function counter(value, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(max, Math.floor(parsed)));
}

function nullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function emptyProviderState() {
  return { success: 0, failure: 0, configured: false, lastOkAt: null };
}

function initialState(now = Date.now()) {
  return {
    version: 1,
    available: false,
    provider: null,
    everAvailable: false,
    probeBucket: null,
    checkedAt: null,
    probedAt: null,
    changedAt: now,
    providers: {
      gcba: emptyProviderState(),
      oba: emptyProviderState(),
    },
  };
}

function normalizeState(value, now = Date.now()) {
  const fallback = initialState(now);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const provider = PROVIDERS.includes(value.provider) ? value.provider : null;
  const providers = {};
  for (const name of PROVIDERS) {
    const source = value.providers && value.providers[name];
    providers[name] = {
      success: counter(source && source.success, ACTIVATE_AFTER),
      failure: counter(source && source.failure, DEACTIVATE_AFTER),
      configured: Boolean(source && source.configured),
      lastOkAt: nullableNumber(source && source.lastOkAt),
    };
  }
  return {
    version: 1,
    available: Boolean(value.available && provider),
    provider: value.available && provider ? provider : null,
    everAvailable: Boolean(value.everAvailable || (value.available && provider)),
    probeBucket: nullableNumber(value.probeBucket),
    checkedAt: nullableNumber(value.checkedAt),
    probedAt: nullableNumber(value.probedAt),
    changedAt: nullableNumber(value.changedAt) ?? now,
    providers,
  };
}

function applyHealthCheck(previousValue, probes, now = Date.now()) {
  const normalized = normalizeState(previousValue, now);
  const previousFresh = normalized.checkedAt !== null
    && now >= normalized.checkedAt
    && now - normalized.checkedAt <= STATUS_MAX_AGE_MS;
  const previous = previousFresh ? normalized : {
    ...initialState(now),
    everAvailable: normalized.everAvailable,
  };
  const probeBucket = Math.floor(now / PROBE_BUCKET_MS);
  if (previous.probeBucket === probeBucket) return previous;
  const providers = {};
  for (const name of PROVIDERS) {
    const prior = previous.providers[name];
    const probe = probes && probes[name];
    const configured = Boolean(probe && probe.configured);
    const success = configured && probe.ok === true;
    const inconclusive = configured && probe.ok === null;
    providers[name] = {
      configured,
      success: success ? Math.min(ACTIVATE_AFTER, prior.success + 1) : inconclusive ? prior.success : 0,
      failure: success ? 0 : inconclusive ? prior.failure : Math.min(DEACTIVATE_AFTER, prior.failure + 1),
      lastOkAt: success ? now : prior.lastOkAt,
    };
  }

  let provider = previous.available ? previous.provider : null;
  if (provider && providers[provider].failure >= DEACTIVATE_AFTER) provider = null;
  if (!provider) {
    provider = PROVIDERS.find((name) => providers[name].success >= ACTIVATE_AFTER) || null;
  }
  const available = Boolean(provider);
  const changed = available !== previous.available || provider !== previous.provider;
  const activeOutcome = previous.available && previous.provider
    ? probes && probes[previous.provider] && probes[previous.provider].ok
    : undefined;
  const decisive = previous.available
    ? activeOutcome === true || activeOutcome === false
    : PROVIDERS.some((name) => {
      const probe = probes && probes[name];
      return Boolean(probe && probe.configured && (probe.ok === true || probe.ok === false));
    });
  const checkedAt = decisive ? now : previous.checkedAt;
  return {
    version: 1,
    available,
    provider,
    everAvailable: previous.everAvailable || available,
    probeBucket,
    checkedAt,
    probedAt: now,
    changedAt: changed ? now : previous.changedAt,
    providers,
  };
}

function usableState(value, now = Date.now()) {
  const state = normalizeState(value, now);
  const fresh = state.checkedAt !== null
    && now >= state.checkedAt
    && now - state.checkedAt <= STATUS_MAX_AGE_MS;
  if (fresh && state.available && state.provider) return state;
  return { ...state, available: false, provider: null };
}

function publicStatus(value, now = Date.now()) {
  const state = usableState(value, now);
  return {
    available: state.available,
    provider: state.provider,
    checkedAt: state.checkedAt ? new Date(state.checkedAt).toISOString() : null,
    changedAt: state.changedAt ? new Date(state.changedAt).toISOString() : null,
    incident: state.available ? null : 'provider-unavailable',
    announcementUrl: ANNOUNCEMENT_URL,
  };
}

function createHealthStore(cache, { now = Date.now, memoryMs = 30_000 } = {}) {
  let memory = null;
  let memoryAt = 0;

  async function read(options = {}) {
    const clock = now();
    if (!options.bypassMemory && memory && clock - memoryAt <= memoryMs) return memory;
    let stored;
    try { stored = await cache.get(STATUS_KEY); } catch (error) {}
    memory = normalizeState(stored, clock);
    memoryAt = clock;
    return memory;
  }

  async function write(value) {
    const next = normalizeState(value, now());
    const current = await read({ bypassMemory: true });
    if (Number(current.checkedAt || 0) > Number(next.checkedAt || 0)) return current;
    await cache.set(STATUS_KEY, next, {
      ttl: STATE_TTL_SECONDS,
      tags: ['bus-realtime-health'],
      name: 'bus-realtime-health',
    });
    memory = next;
    memoryAt = now();
    return next;
  }

  async function activeProvider() {
    return usableState(await read(), now()).provider;
  }

  return { activeProvider, read, write };
}

module.exports = {
  ACTIVATE_AFTER,
  ANNOUNCEMENT_URL,
  DEACTIVATE_AFTER,
  PROVIDERS,
  PROBE_BUCKET_MS,
  STATUS_MAX_AGE_MS,
  applyHealthCheck,
  createHealthStore,
  initialState,
  normalizeState,
  publicStatus,
  usableState,
};
