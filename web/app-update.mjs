// Shared by browser, installed PWA, Android TWA and the iOS web shell.
// A new controller means a new precache is ready. Keep local storage and URL intact.
export function releaseAssetsFromHtml(html) {
  // Compare inert URL strings only. Never parse or execute fetched HTML.
  return [...new Set(Array.from(String(html).matchAll(
    /\b(?:src|href)\s*=\s*["'](\/assets\/[A-Za-z0-9_-]+\.[a-f0-9]{8,}\.(?:m?js|css))(?:[?#][^"']*)?["']/g,
  ), (match) => match[1]))].sort();
}

function hasReleaseAssets(assets) {
  return assets.some((path) => /\/app\.[a-f0-9]+\.js$/.test(path))
    && assets.some((path) => /\/styles\.[a-f0-9]+\.css$/.test(path));
}

export function installAppUpdates({
  navigator: browser = globalThis.navigator,
  window: page = globalThis.window,
  document: doc = globalThis.document,
  fetch: fetchPage = globalThis.fetch,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  cooldownMs = 60_000,
  requestTimeoutMs = 5_000,
} = {}) {
  const workers = browser?.serviceWorker;
  if (!browser || !page || !doc) return () => {};

  let hadController = Boolean(workers?.controller);
  let updatePending = false;
  let reloading = false;
  let disposed = false;
  let registration = null;
  let checking = null;
  let lastProbeAt = -Infinity;
  let activeProbe = null;
  const baselineAssets = workers ? [] : releaseAssetsFromHtml(doc.documentElement?.outerHTML || '');
  const listeners = [];
  const listen = (target, type, callback) => {
    target.addEventListener(type, callback);
    listeners.push(() => target.removeEventListener(type, callback));
  };
  const reloadWhenReady = () => {
    const focused = doc.activeElement;
    const editing = focused?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focused?.tagName);
    if (disposed || reloading || !updatePending || doc.hidden || browser.onLine === false || editing) return;
    reloading = true;
    page.location.reload();
  };
  const check = () => {
    if (disposed || doc.hidden || browser.onLine === false) return;
    reloadWhenReady();
    if (reloading || checking) return;
    if (!workers) {
      probeCurrentPage();
      return;
    }
    if (!registration) {
      register();
      return;
    }
    checking = Promise.resolve().then(() => registration.update()).catch(() => {}).finally(() => {
      checking = null;
    });
  };
  const probeCurrentPage = () => {
    if (typeof fetchPage !== 'function' || !hasReleaseAssets(baselineAssets)
      || now() - lastProbeAt < cooldownMs) return;
    let url;
    try {
      const target = new URL(page.location.href);
      target.hash = '';
      url = target.href;
    } catch { return; }
    lastProbeAt = now();
    const controller = new AbortController();
    const timer = setTimer(() => controller.abort(), requestTimeoutMs);
    activeProbe = { controller, timer };
    checking = Promise.resolve().then(async () => {
      const response = await fetchPage(url, {
        cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        headers: { Accept: 'text/html' }, signal: controller.signal,
      });
      if (disposed || !response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
      const html = await response.text();
      if (disposed || html.length > 1_000_000) return;
      const latestAssets = releaseAssetsFromHtml(html);
      if (!hasReleaseAssets(latestAssets)) return;
      if (JSON.stringify(latestAssets) !== JSON.stringify(baselineAssets)) {
        updatePending = true;
        reloadWhenReady();
      }
    }).catch(() => {}).finally(() => {
      clearTimer(timer);
      if (activeProbe?.controller === controller) activeProbe = null;
      checking = null;
    });
  };
  const register = () => {
    checking = Promise.resolve().then(() => workers.register('/sw.js', { updateViaCache: 'none' }))
      .then((value) => { if (!disposed) registration = value; })
      .catch(() => {})
      .finally(() => { checking = null; });
  };

  if (workers) {
    listen(workers, 'controllerchange', () => {
      // First install claims this page too; it does not replace an existing release.
      if (hadController) updatePending = true;
      hadController = Boolean(workers.controller);
      reloadWhenReady();
    });
  }
  listen(doc, 'visibilitychange', check);
  listen(page, 'anden:foreground', check);
  listen(page, 'pageshow', check);
  listen(page, 'online', check);
  // Wait until focus has moved before deciding whether an update interrupts editing.
  listen(doc, 'focusout', () => { Promise.resolve().then(reloadWhenReady); });
  const start = workers ? register : check;
  if (doc.readyState === 'complete') start();
  else listen(page, 'load', start);

  return () => {
    disposed = true;
    if (activeProbe) {
      clearTimer(activeProbe.timer);
      activeProbe.controller.abort();
    }
    for (const remove of listeners) remove();
  };
}
