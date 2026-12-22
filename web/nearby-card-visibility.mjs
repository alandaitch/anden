export const NEARBY_CARD_VISIBILITY_THRESHOLD = 0.5;

function browserObserverFactory(callback, options) {
  return new IntersectionObserver(callback, options);
}

function cardCanRefresh(card) {
  return Boolean(
    card
    && card.isConnected
    && !card.hidden
    && card.dataset.refreshEnabled !== 'false'
  );
}

export function createNearbyCardVisibilityTracker(options = {}) {
  const threshold = options.threshold ?? NEARBY_CARD_VISIBILITY_THRESHOLD;
  const observerFactory = options.observerFactory || browserObserverFactory;
  const tracked = new Set();
  const visibility = new WeakMap();

  function apply(entries) {
    for (const entry of entries || []) {
      if (!tracked.has(entry.target)) continue;
      visibility.set(
        entry.target,
        Boolean(entry.isIntersecting && Number(entry.intersectionRatio) >= threshold),
      );
    }
  }

  const observer = observerFactory(apply, {
    root: null,
    rootMargin: '0px',
    threshold: [0, threshold, 1],
  });

  function observe(card) {
    if (!card || tracked.has(card)) return;
    tracked.add(card);
    visibility.set(card, false);
    observer.observe(card);
  }

  function unobserve(card) {
    if (!tracked.delete(card)) return;
    visibility.delete(card);
    observer.unobserve(card);
  }

  function reconcile(cards) {
    const current = new Set(cards || []);
    for (const card of tracked) {
      if (!current.has(card) || !card.isConnected) unobserve(card);
    }
    for (const card of current) {
      if (card?.isConnected) observe(card);
    }
  }

  function eligible(cards) {
    apply(observer.takeRecords?.() || []);
    const candidates = cards ? [...cards] : [...tracked];
    return candidates.filter((card) => (
      tracked.has(card)
      && visibility.get(card) === true
      && cardCanRefresh(card)
    ));
  }

  function disconnect() {
    observer.disconnect();
    tracked.clear();
  }

  return { observe, unobserve, reconcile, eligible, disconnect };
}
