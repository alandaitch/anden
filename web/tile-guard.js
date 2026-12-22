(function protectMapTiles() {
  'use strict';
  if (!window.L || !L.map || !L.tileLayer) return;

  // Interruptor global. Cambiar a false publica OSM sin borrar preferencias.
  const ARGENMAP_ENABLED = true;
  const STORAGE_KEY = 'anden.basemap-provider.v1';
  const originalMap = L.map;
  const originalTileLayer = L.tileLayer;
  const activeLayers = new WeakMap();
  const providers = {
    osm: {
      id: 'osm',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    argenmap: {
      id: 'argenmap',
      url: 'https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/capabaseargenmap@EPSG%3A3857@png/{z}/{x}/{-y}.png',
      options: {
        minZoom: 3,
        maxZoom: 19,
        maxNativeZoom: 19,
        attribution: '<a href="https://www.ign.gob.ar/AreaServicios/Argenmap/introduccion">Instituto Geogr&aacute;fico Nacional</a> + &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
  };

  function argenmapEnabled() {
    return ARGENMAP_ENABLED && window.__ANDEN_DISABLE_ARGENMAP__ !== true;
  }

  function validProvider(value) {
    if (value === 'argenmap' && argenmapEnabled()) return value;
    if (value === 'osm') return value;
    return null;
  }

  function storedProvider() {
    try { return validProvider(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
  }

  function selectedProvider() {
    const requested = validProvider(new URLSearchParams(location.search).get('basemap'));
    return providers[requested || storedProvider() || (argenmapEnabled() ? 'argenmap' : 'osm')];
  }

  function persistProvider(providerId) {
    try { localStorage.setItem(STORAGE_KEY, providerId); } catch {}
  }

  function message(degraded) {
    const lang = String(document.documentElement.lang || 'es').toLowerCase();
    if (degraded && lang.startsWith('en')) return 'Argenmap did not respond. A local background is active; stops and vehicles remain available.';
    if (degraded && lang.startsWith('pt')) return 'O Argenmap não respondeu. Um fundo local está ativo; paradas e veículos continuam disponíveis.';
    if (degraded) return 'Argenmap no respondió. Activamos un fondo local; paradas y vehículos siguen disponibles.';
    if (lang.startsWith('en')) return 'The map background could not load. Stops and vehicles remain available.';
    if (lang.startsWith('pt')) return 'O fundo do mapa não carregou. Paradas e veículos continuam disponíveis.';
    return 'No cargó el fondo del mapa. Las paradas y vehículos siguen disponibles.';
  }

  function switchCopy(providerId) {
    const lang = String(document.documentElement.lang || 'es').toLowerCase();
    if (!argenmapEnabled()) {
      if (lang.startsWith('en')) return { lead: 'Alternative map active.', action: '' };
      if (lang.startsWith('pt')) return { lead: 'Mapa alternativo ativo.', action: '' };
      return { lead: 'Mapa alternativo activo.', action: '' };
    }
    if (providerId === 'osm') {
      if (lang.startsWith('en')) return { lead: 'Prefer the official map?', action: 'Return to Argenmap' };
      if (lang.startsWith('pt')) return { lead: 'Prefere o mapa oficial?', action: 'Voltar ao Argenmap' };
      return { lead: '¿Preferís el mapa oficial?', action: 'Volver a Argenmap' };
    }
    if (lang.startsWith('en')) return { lead: 'Map unclear?', action: 'Use alternative map' };
    if (lang.startsWith('pt')) return { lead: 'Não vê bem o mapa?', action: 'Usar mapa alternativo' };
    return { lead: '¿No ves bien el mapa?', action: 'Usar mapa alternativo' };
  }

  function showFallback(layer, degraded = false) {
    const container = layer._map && layer._map.getContainer();
    if (!container) return;
    let notice = container.querySelector('.map-tile-fallback');
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'map-tile-fallback';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      container.appendChild(notice);
    }
    notice.textContent = message(degraded);
  }

  function hideFallback(layer) {
    const container = layer._map && layer._map.getContainer();
    const notice = container && container.querySelector('.map-tile-fallback');
    if (notice) notice.remove();
  }

  function localEmergencyLayer() {
    const layer = L.gridLayer({
      attribution: 'And&eacute;n &middot; fondo local de emergencia',
      minZoom: 3,
      maxZoom: 21,
    });
    layer.createTile = () => {
      const tile = document.createElement('div');
      tile.className = 'map-local-emergency-tile';
      tile.setAttribute('aria-hidden', 'true');
      return tile;
    };
    layer._andenProviderId = 'local-emergency';
    return layer;
  }

  function rememberLayer(layer, providerId) {
    layer._andenProviderId = providerId;
    layer.on('add', ({ target }) => {
      if (target._map) activeLayers.set(target._map, target);
    });
    return layer;
  }

  function activateLocalFallback(layer) {
    const map = layer._map;
    if (!map || layer._andenFallbackActivated) return;
    layer._andenFallbackActivated = true;
    const center = map.getCenter();
    const zoom = map.getZoom();
    const bearing = typeof map.getBearing === 'function' ? map.getBearing() : 0;
    map.removeLayer(layer);
    const emergency = rememberLayer(localEmergencyLayer(), 'local-emergency').addTo(map);
    map.setView(center, zoom, { animate: false });
    if (bearing && typeof map.setBearing === 'function') map.setBearing(bearing);
    map.getContainer().classList.add('map-basemap-degraded');
    showFallback(emergency, true);
    window.dispatchEvent(new CustomEvent('anden:basemap-change', {
      detail: { from: 'argenmap', to: 'local-emergency', automatic: true },
    }));
  }

  function protectLayer(layer, provider) {
    let errors = 0;
    let loads = 0;
    let recoveredTiles = 0;
    layer.on('tileerror', () => {
      recoveredTiles = 0;
      errors += 1;
      const settled = errors + loads;
      if (provider.id === 'argenmap' && errors >= 3 && errors / settled >= 0.35) {
        activateLocalFallback(layer);
        return;
      }
      if (errors >= 2) showFallback(layer);
    });
    layer.on('tileload', () => {
      loads += 1;
      if (!errors) return;
      recoveredTiles += 1;
      if (recoveredTiles < 2) return;
      errors = 0;
      loads = 0;
      recoveredTiles = 0;
      hideFallback(layer);
    });
    return rememberLayer(layer, provider.id);
  }

  function createLayer(providerId) {
    const provider = providers[validProvider(providerId) || selectedProvider().id];
    document.documentElement.dataset.basemap = provider.id;
    return L.tileLayer(provider.url, provider.options);
  }

  function switchProvider(map, providerId) {
    const nextId = validProvider(providerId) || 'osm';
    const current = activeLayers.get(map);
    const from = current?._andenProviderId || selectedProvider().id;
    const center = map.getCenter();
    const zoom = map.getZoom();
    const bearing = typeof map.getBearing === 'function' ? map.getBearing() : 0;
    if (current) map.removeLayer(current);
    map.getContainer().classList.remove('map-basemap-degraded');
    const notice = map.getContainer().querySelector('.map-tile-fallback');
    if (notice) notice.remove();
    createLayer(nextId).addTo(map);
    map.setView(center, zoom, { animate: false });
    if (bearing && typeof map.setBearing === 'function') map.setBearing(bearing);
    persistProvider(nextId);
    window.dispatchEvent(new CustomEvent('anden:basemap-change', {
      detail: { from, to: nextId, automatic: false },
    }));
    return nextId;
  }

  function currentProvider(map) {
    return activeLayers.get(map)?._andenProviderId || selectedProvider().id;
  }

  function toggle(map) {
    const current = currentProvider(map);
    return switchProvider(map, current === 'osm' ? 'argenmap' : 'osm');
  }

  function mapFactory(id, options) {
    return originalMap.call(L, id, { ...(options || {}), attributionControl: true });
  }
  Object.assign(mapFactory, originalMap);
  L.map = mapFactory;

  function tileLayerFactory(url, options) {
    const normalized = String(url);
    const provider = normalized.includes('wms.ign.gob.ar/')
      ? providers.argenmap
      : normalized.includes('tile.openstreetmap.org/') ? providers.osm : null;
    const merged = provider ? { ...options, attribution: provider.options.attribution } : options;
    const layer = originalTileLayer.call(L, url, merged);
    return provider ? protectLayer(layer, provider) : layer;
  }
  Object.assign(tileLayerFactory, originalTileLayer);
  L.tileLayer = tileLayerFactory;

  window.AndenBasemap = Object.freeze({
    argenmapEnabled,
    selectedProvider: () => selectedProvider().id,
    currentProvider,
    createLayer: () => createLayer(selectedProvider().id),
    switchCopy,
    switchProvider,
    toggle,
  });
})();
