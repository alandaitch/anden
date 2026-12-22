export const MINUTE_MS = 60_000;
export const DEFAULT_JITTER_MS = 4_000;
export const DEFAULT_MAX_BACKOFF_MINUTES = 8;

export function minuteBucket(value) {
  return Math.floor(Number(value) / MINUTE_MS);
}

export function delayUntilNextMinute(value, jitterMs = DEFAULT_JITTER_MS, random = Math.random) {
  const now = Number(value);
  const remainder = ((now % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  const jitter = Math.floor(Math.max(0, Number(jitterMs)) * Math.max(0, Math.min(1, random())));
  return (remainder === 0 ? MINUTE_MS : MINUTE_MS - remainder) + jitter;
}

export function backoffDelay(failureCount, jitterMs = DEFAULT_JITTER_MS, random = Math.random, maxMinutes = DEFAULT_MAX_BACKOFF_MINUTES) {
  const exponent = Math.max(0, Number(failureCount) - 1);
  const minutes = Math.min(Math.max(1, Number(maxMinutes)), 2 ** exponent);
  const jitter = Math.floor(Math.max(0, Number(jitterMs)) * Math.max(0, Math.min(1, random())));
  return minutes * MINUTE_MS + jitter;
}

function browserVisibilitySubscription(handler) {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}

export function createArrivalRefreshScheduler(options = {}) {
  const now = options.now || Date.now;
  const scheduleTimer = options.setTimer || setTimeout;
  const cancelTimer = options.clearTimer || clearTimeout;
  const random = options.random || Math.random;
  const isHidden = options.isHidden || (() => typeof document !== 'undefined' && document.hidden);
  const subscribeVisibility = options.subscribeVisibility || browserVisibilitySubscription;
  const onState = options.onState || (() => {});
  const jitterMs = options.jitterMs ?? DEFAULT_JITTER_MS;
  const maxBackoffMinutes = options.maxBackoffMinutes ?? DEFAULT_MAX_BACKOFF_MINUTES;

  let active = false;
  let task = null;
  let timer = null;
  let inFlight = null;
  let failures = 0;
  let lastAttemptMinute = null;
  let lastSuccessMinute = null;
  let unsubscribeVisibility = null;
  let generation = 0;

  function clearScheduledTimer() {
    if (timer !== null) cancelTimer(timer);
    timer = null;
  }

  function emit(state) {
    onState({ state, failures, lastSuccessMinute });
  }

  function schedule(delay) {
    clearScheduledTimer();
    if (!active || isHidden()) return;
    timer = scheduleTimer(() => {
      timer = null;
      void refresh().catch(() => {});
    }, Math.max(0, Number(delay) || 0));
  }

  function scheduleMinuteBoundary() {
    schedule(delayUntilNextMinute(now(), jitterMs, random));
  }

  function scheduleRetry() {
    schedule(backoffDelay(failures, jitterMs, random, maxBackoffMinutes));
  }

  async function refresh({ force = false } = {}) {
    if (!active || !task) return false;
    if (isHidden()) {
      clearScheduledTimer();
      emit('paused');
      return false;
    }
    if (inFlight) return inFlight;

    const attemptMinute = minuteBucket(now());
    if (!force && attemptMinute === lastAttemptMinute) {
      scheduleMinuteBoundary();
      return false;
    }
    lastAttemptMinute = attemptMinute;
    emit('refreshing');
    const refreshGeneration = generation;

    const pending = Promise.resolve()
      .then(() => task())
      .then(() => {
        if (!active || refreshGeneration !== generation) return false;
        failures = 0;
        lastSuccessMinute = minuteBucket(now());
        if (isHidden()) {
          emit('paused');
          return true;
        }
        emit('idle');
        scheduleMinuteBoundary();
        return true;
      })
      .catch((error) => {
        if (!active || refreshGeneration !== generation) return false;
        failures += 1;
        emit('backoff');
        scheduleRetry();
        throw error;
      })
      .finally(() => {
        if (inFlight === pending) inFlight = null;
      });
    inFlight = pending;
    return pending;
  }

  function handleVisibilityChange() {
    if (!active) return;
    if (isHidden()) {
      clearScheduledTimer();
      emit('paused');
      return;
    }
    const currentMinute = minuteBucket(now());
    emit(failures ? 'backoff' : 'idle');
    if (lastSuccessMinute === null || currentMinute > lastSuccessMinute) {
      const jitter = Math.floor(Math.max(0, Number(jitterMs)) * Math.max(0, Math.min(1, random())));
      schedule(jitter);
      return;
    }
    scheduleMinuteBoundary();
  }

  function start(nextTask, startOptions = {}) {
    stop();
    task = nextTask;
    active = true;
    failures = 0;
    lastAttemptMinute = null;
    const initialSuccessAt = startOptions.initialSuccessAt ?? now();
    lastSuccessMinute = minuteBucket(initialSuccessAt);
    unsubscribeVisibility = subscribeVisibility(handleVisibilityChange);
    emit(isHidden() ? 'paused' : 'idle');
    if (!isHidden()) scheduleMinuteBoundary();
  }

  function stop() {
    generation += 1;
    active = false;
    task = null;
    clearScheduledTimer();
    if (unsubscribeVisibility) unsubscribeVisibility();
    unsubscribeVisibility = null;
    inFlight = null;
  }

  function snapshot() {
    return { active, failures, lastAttemptMinute, lastSuccessMinute, hasTimer: timer !== null, inFlight: Boolean(inFlight) };
  }

  return { start, stop, refreshNow: refresh, snapshot };
}
