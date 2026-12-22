export const DEFAULT_NOISE_THRESHOLD_M = 12;
export const DEFAULT_STALE_AFTER_MS = 130_000;
export const DEFAULT_MIN_DURATION_MS = 1_200;
export const DEFAULT_MAX_DURATION_MS = 24_000;
export const DEFAULT_MAX_SPEED_MPS = 45;

const EARTH_RADIUS_M = 6_371_000;

function validPoint(point) {
  return point
    && Number.isFinite(Number(point.lat))
    && Number.isFinite(Number(point.lng))
    && Math.abs(Number(point.lat)) <= 90
    && Math.abs(Number(point.lng)) <= 180;
}

export function distanceMeters(from, to) {
  if (!validPoint(from) || !validPoint(to)) return Infinity;
  const radians = (value) => Number(value) * Math.PI / 180;
  const lat1 = radians(from.lat);
  const lat2 = radians(to.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = radians(to.lng) - radians(from.lng);
  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

export function interpolatePoint(from, to, progress) {
  const amount = Math.max(0, Math.min(1, Number(progress) || 0));
  return {
    lat: Number(from.lat) + (Number(to.lat) - Number(from.lat)) * amount,
    lng: Number(from.lng) + (Number(to.lng) - Number(from.lng)) * amount,
  };
}

export function interpolationDuration(distanceM, options = {}) {
  const minimum = options.minDurationMs ?? DEFAULT_MIN_DURATION_MS;
  const maximum = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  // Sólo suaviza el salto recibido. Nunca extrapola la posición futura.
  return Math.round(Math.max(minimum, Math.min(maximum, Number(distanceM) * 60)));
}

function easeInOut(progress) {
  const amount = Math.max(0, Math.min(1, progress));
  return amount < 0.5
    ? 4 * amount ** 3
    : 1 - ((-2 * amount + 2) ** 3) / 2;
}

function browserVisibilitySubscription(handler) {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}

export function createVehicleMotionController(options = {}) {
  const now = options.now || Date.now;
  const requestFrame = options.requestFrame || requestAnimationFrame;
  const cancelFrame = options.cancelFrame || cancelAnimationFrame;
  const setPosition = options.setPosition || (() => {});
  const onState = options.onState || (() => {});
  const isHidden = options.isHidden || (() => typeof document !== 'undefined' && document.hidden);
  const prefersReducedMotion = options.prefersReducedMotion || (() => false);
  const subscribeVisibility = options.subscribeVisibility || browserVisibilitySubscription;
  const noiseThresholdM = options.noiseThresholdM ?? DEFAULT_NOISE_THRESHOLD_M;
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const maxSpeedMps = options.maxSpeedMps ?? DEFAULT_MAX_SPEED_MPS;

  let current = null;
  let target = null;
  let identity = null;
  let observedAt = 0;
  let animationStartedAt = 0;
  let animationDurationMs = 0;
  let frame = null;
  let destroyed = false;

  function cancelAnimation() {
    if (frame !== null) cancelFrame(frame);
    frame = null;
  }

  function status() {
    if (!observedAt || now() - observedAt > staleAfterMs) return 'stale';
    if (isHidden()) return 'paused';
    return frame === null ? 'live' : 'moving';
  }

  function emit() {
    const state = status();
    onState({ state, observedAt, identity });
    return state;
  }

  function sampledCurrent(timestamp = now()) {
    if (!current || !target || frame === null || animationDurationMs <= 0) return current || target;
    const progress = Math.max(0, Math.min(1, (timestamp - animationStartedAt) / animationDurationMs));
    return interpolatePoint(current, target, easeInOut(progress));
  }

  function tick() {
    frame = null;
    if (destroyed || isHidden()) { emit(); return; }
    const timestamp = now();
    const progress = Math.max(0, Math.min(1, (timestamp - animationStartedAt) / animationDurationMs));
    const next = interpolatePoint(current, target, easeInOut(progress));
    setPosition(next);
    if (progress >= 1) {
      current = target;
      emit();
      return;
    }
    frame = requestFrame(tick);
  }

  function update(point, metadata = {}) {
    if (destroyed || !validPoint(point)) return { action: 'invalid', state: emit() };
    const nextObservedAt = Number(metadata.observedAt ?? now());
    if (!Number.isFinite(nextObservedAt) || now() - nextObservedAt > staleAfterMs) {
      observedAt = Number.isFinite(nextObservedAt) ? nextObservedAt : observedAt;
      cancelAnimation();
      return { action: 'stale', state: emit() };
    }
    const next = { lat: Number(point.lat), lng: Number(point.lng) };
    const nextIdentity = String(metadata.identity || 'vehicle');

    if (!target || identity !== nextIdentity) {
      cancelAnimation();
      identity = nextIdentity;
      observedAt = nextObservedAt;
      current = next;
      target = next;
      setPosition(next);
      return { action: 'snap', state: emit(), distanceM: 0 };
    }

    if (nextObservedAt < observedAt) {
      return { action: 'out-of-order', state: emit() };
    }

    const distanceM = distanceMeters(target, next);
    const elapsedSeconds = (nextObservedAt - observedAt) / 1000;
    if (elapsedSeconds >= 1 && distanceM / elapsedSeconds > maxSpeedMps) {
      return { action: 'jump', state: emit(), distanceM };
    }
    observedAt = nextObservedAt;
    if (distanceM <= noiseThresholdM) {
      return { action: 'noise', state: emit(), distanceM };
    }

    const source = sampledCurrent();
    cancelAnimation();
    current = source;
    target = next;
    if (prefersReducedMotion() || isHidden()) {
      current = target;
      setPosition(target);
      return { action: 'snap', state: emit(), distanceM };
    }

    animationStartedAt = now();
    animationDurationMs = interpolationDuration(distanceM, options);
    frame = requestFrame(tick);
    return { action: 'animate', state: emit(), distanceM, durationMs: animationDurationMs };
  }

  function handleVisibilityChange() {
    if (destroyed) return;
    if (isHidden()) {
      cancelAnimation();
      emit();
      return;
    }
    if (target) {
      current = target;
      setPosition(target);
    }
    emit();
  }

  const unsubscribeVisibility = subscribeVisibility(handleVisibilityChange);

  function destroy() {
    destroyed = true;
    cancelAnimation();
    unsubscribeVisibility();
  }

  function snapshot() {
    return { current, target, identity, observedAt, state: status(), animating: frame !== null };
  }

  return { update, destroy, snapshot };
}
