(() => {
  'use strict';

  const lang = document.documentElement.lang.startsWith('en') ? 'en' : document.documentElement.lang.startsWith('pt') ? 'pt' : 'es';
  const words = {
    es: { loading: 'Cargando…', error: 'No pudimos consultar los datos.', no: 'Sin arribos disponibles', choose: 'Elegí una parada', live: 'En vivo', scheduled: 'Programado', min: 'min', away: 'de distancia' },
    en: { loading: 'Loading…', error: 'We could not retrieve the data.', no: 'No arrivals available', choose: 'Choose a stop', live: 'Live', scheduled: 'Scheduled', min: 'min', away: 'away' },
    pt: { loading: 'Carregando…', error: 'Não foi possível consultar os dados.', no: 'Sem chegadas disponíveis', choose: 'Escolha uma parada', live: 'Ao vivo', scheduled: 'Programado', min: 'min', away: 'de distância' },
  }[lang];
  const maps = new WeakMap();
  const SOFSE_PUBLIC_BASE = 'https://api-servicios.sofse.gob.ar/v1';

  function json(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    });
  }

  async function publicJsonWithProxyFallback(url, proxyUrl) {
    try {
      return await json(url);
    } catch {
      return json(proxyUrl);
    }
  }

  function distance(a, b) {
    const radians = (value) => value * Math.PI / 180;
    const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
    const value = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(12742000 * Math.asin(Math.sqrt(value)));
  }

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (window.__andenLeaflet) return window.__andenLeaflet;
    window.__andenLeaflet = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.append(css);
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => resolve(window.L); script.onerror = reject; document.head.append(script);
    });
    return window.__andenLeaflet;
  }

  async function drawMap(tool, points, selected) {
    const valid = points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
    if (!valid.length) return;
    const L = await loadLeaflet();
    const element = tool.querySelector('[data-tool-map]');
    let state = maps.get(tool);
    if (!state) {
      const map = L.map(element, { scrollWheelZoom: false });
      L.tileLayer('https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/capabaseargenmap@EPSG%3A3857@png/{z}/{x}/{-y}.png', { maxZoom: 18, attribution: 'Argenmap · IGN' }).addTo(map);
      state = { map, layer: L.layerGroup().addTo(map) }; maps.set(tool, state);
    }
    state.layer.clearLayers();
    valid.forEach((point) => L.circleMarker([point.lat, point.lng], { radius: point === selected ? 8 : 4, color: '#242c4f', fillColor: point === selected ? '#0a7d70' : '#fff', fillOpacity: 1, weight: 2 }).bindTooltip(point.name).addTo(state.layer));
    state.map.fitBounds(L.latLngBounds(valid.map((point) => [point.lat, point.lng])), { padding: [20, 20], maxZoom: 15 });
    setTimeout(() => state.map.invalidateSize(), 0);
  }

  function etaRows(items) {
    if (!items.length) return `<p class="empty-state">${words.no}</p>`;
    return `<ul class="arrival-list">${items.slice(0, 8).map((item) => `<li><span><strong>${escapeText(item.destination || item.direction || '')}</strong><small>${item.scheduled ? words.scheduled : words.live}</small></span><b>${item.minutes <= 0 ? (lang === 'en' ? 'Now' : lang === 'pt' ? 'Agora' : 'Ahora') : `${item.minutes} ${words.min}`}</b></li>`).join('')}</ul>`;
  }

  function escapeText(value) {
    const span = document.createElement('span'); span.textContent = String(value || ''); return span.innerHTML;
  }

  function selectedOption(select) { return select?.options[select.selectedIndex]; }

  function initBus(tool, data) {
    const branch = tool.querySelector('[data-tool-branch]');
    const direction = tool.querySelector('[data-tool-direction]');
    const search = tool.querySelector('[data-tool-search]');
    const nearby = tool.querySelector('[data-tool-nearby]');
    const stopsBox = tool.querySelector('[data-tool-stops]');
    const arrivalsBox = tool.querySelector('[data-tool-arrivals]');
    let stops = [], selected = null, user = null;

    const renderStops = () => {
      const term = search.value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const chosenDirection = direction.value;
      let visible = stops.filter((stop) => (!chosenDirection || stop.direction === chosenDirection) && (!term || stop.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(term)));
      if (user) visible = visible.map((stop) => ({ ...stop, distance: distance(user, stop) })).sort((a, b) => a.distance - b.distance);
      stopsBox.innerHTML = `<ul class="stop-list">${visible.slice(0, 80).map((stop) => `<li><button type="button" data-stop="${escapeText(stop.key)}"><span>${escapeText(stop.name)}</span><small>${escapeText(stop.direction)}${stop.distance != null ? ` · ${stop.distance} m ${words.away}` : ''}</small></button></li>`).join('')}</ul>`;
      stopsBox.querySelectorAll('[data-stop]').forEach((button) => button.addEventListener('click', () => selectStop(stops.find((stop) => stop.key === button.dataset.stop))));
    };

    async function selectStop(stop) {
      selected = stop; arrivalsBox.innerHTML = `<p>${words.loading}</p>`;
      await drawMap(tool, stops, stop);
      try {
        const response = await json(`/api/oba?ep=arrivals&id=${encodeURIComponent(stop.id)}&stopCode=${encodeURIComponent(stop.stopCode || '')}&lat=${stop.lat}&lon=${stop.lng}`);
        const rows = response?.data?.entry?.arrivalsAndDepartures || response?.entry?.arrivalsAndDepartures || [];
        const now = Date.now();
        const routeIds = new Set((selectedOption(branch)?.dataset.routeIds || '').split(','));
        const items = rows.filter((row) => row.predicted === true && (!row.routeId || routeIds.has(row.routeId))).map((row) => ({ destination: row.tripHeadsign, minutes: Math.max(0, Math.round((Number(row.predictedArrivalTime) - now) / 60000)) })).sort((a, b) => a.minutes - b.minutes);
        arrivalsBox.innerHTML = etaRows(items);
      } catch { arrivalsBox.innerHTML = `<p class="empty-state">${words.error}</p>`; }
    }

    async function loadStops() {
      tool.querySelector('[data-tool-status]').textContent = words.loading;
      try {
        const ids = selectedOption(branch).dataset.routeIds;
        const response = await json(`/api/oba-topologies?ids=${encodeURIComponent(ids)}`);
        stops = (response.topologies || []).flatMap((topology) => (topology.stops || []).map((stop) => ({ id: stop.id, stopCode: stop.stopCode, name: stop.name, lat: Number(stop.lat), lng: Number(stop.lng), direction: topology.direction || '', key: `${topology.routeId}:${stop.id}` })));
        if (!stops.length) {
          const fallback = data.branches.find((item) => item.slug === branch.value)?.stops || [];
          stops = fallback.map((stop) => ({ ...stop, lat: Number(stop.lat), lng: Number(stop.lng), key: `${stop.routeId}:${stop.id}` }));
        }
        const directions = [...new Set(stops.map((stop) => stop.direction).filter(Boolean))];
        direction.innerHTML = `<option value="">${lang === 'en' ? 'All' : lang === 'pt' ? 'Todos' : 'Todos'}</option>${directions.map((value) => `<option>${escapeText(value)}</option>`).join('')}`;
        direction.disabled = false; search.disabled = false; nearby.disabled = false;
        tool.querySelector('[data-tool-layout]').hidden = false;
        tool.querySelector('[data-tool-status]').textContent = words.choose;
        renderStops(); drawMap(tool, stops, null);
      } catch { tool.querySelector('[data-tool-status]').textContent = words.error; }
    }
    tool.querySelector('[data-tool-activate]').addEventListener('click', loadStops);
    branch.addEventListener('change', loadStops); direction.addEventListener('change', renderStops); search.addEventListener('input', renderStops);
    nearby.addEventListener('click', () => navigator.geolocation?.getCurrentPosition((position) => { user = { lat: position.coords.latitude, lng: position.coords.longitude }; renderStops(); }, () => {}));
    return () => selected && selectStop(selected);
  }

  function parseTrain(response) {
    const results = response?.results || response?.data || [];
    return results.map((row) => {
      const seconds = Number(row?.arribo?.segundos ?? row?.seconds);
      return { destination: row?.servicio?.hasta?.estacion?.nombre || row?.destino || row?.destination || '', direction: row?.servicio?.sentido || '', minutes: Math.max(0, Math.round(seconds / 60)) };
    }).filter((row) => Number.isFinite(row.minutes));
  }

  function buenosAiresClock() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const value = (type) => parts.find((part) => part.type === type)?.value;
    return { date: `${value('year')}-${value('month')}-${value('day')}`, weekday: value('weekday'), minutes: Number(value('hour')) * 60 + Number(value('minute')) };
  }

  function parseUrquiza(schedule, stationId) {
    const clock = buenosAiresClock();
    const holiday = (schedule.nationalHolidays || []).includes(clock.date);
    const day = holiday || clock.weekday === 'Sun' ? 'sundayHoliday' : clock.weekday === 'Sat' ? 'saturday' : 'weekday';
    const directions = schedule.schedules?.[day]?.[stationId] || {};
    const labels = { toGeneralLemos: 'General Lemos', toFedericoLacroze: 'Federico Lacroze' };
    return Object.entries(directions).flatMap(([direction, times]) => (times || []).filter((minutes) => minutes >= clock.minutes - 1).map((minutes) => ({ destination: labels[direction] || direction, minutes: Math.max(0, minutes - clock.minutes), scheduled: true }))).sort((a, b) => a.minutes - b.minutes).slice(0, 8);
  }

  function initRail(tool, data) {
    const station = tool.querySelector('[data-tool-station]');
    const direction = tool.querySelector('[data-tool-direction]');
    const arrivals = tool.querySelector('[data-tool-arrivals]');
    let current = [];
    const render = () => { const value = direction.value; arrivals.innerHTML = etaRows(current.filter((item) => !value || item.destination === value || item.direction === value)); };
    async function load() {
      tool.querySelector('[data-tool-status]').textContent = words.loading;
      tool.querySelector('[data-tool-layout]').hidden = false;
      const selected = data.stations.find((item) => String(item.id ?? item.slug) === station.value);
      drawMap(tool, data.stations, selected);
      try {
        if (data.mode === 'train' && data.live) current = parseTrain(await publicJsonWithProxyFallback(
          `${SOFSE_PUBLIC_BASE}/arribos/estacion/${encodeURIComponent(station.value)}?cantidad=20`,
          `/api/sofse?station=${encodeURIComponent(station.value)}&cantidad=20`,
        ));
        else if (data.mode === 'train' && Number(data.lineId) === 61) current = (await json(`/api/belgrano-norte?station=${encodeURIComponent(station.value)}`)).arrivals.map((item) => ({ destination: item.destination, minutes: Math.max(0, Math.round(Number(item.seconds) / 60)), scheduled: true }));
        else if (data.mode === 'train' && Number(data.lineId) === 71) current = parseUrquiza(await json('/api/urquiza-schedule'), station.value);
        else {
          const [feed, status] = await Promise.all([json('/api/ba?ep=subte'), json('/api/subte-station-status')]);
          const lineKey = data.lineName === 'Premetro' ? 'Premetro' : `Linea${data.lineName}`;
          const closed = (status.stations || []).find((item) => item.station === selected.name && item.line === lineKey && item.status === 'closed');
          if (closed) { arrivals.innerHTML = `<p class="service-alert">${escapeText(closed.reason || words.no)}</p>`; current = []; return; }
          const entities = feed?.Entity || feed?.data?.Entity || [];
          const now = Date.now();
          current = entities.filter((entity) => entity?.Linea?.Route_Id === lineKey).flatMap((entity) => {
            const stations = entity?.Linea?.Estaciones || [];
            const item = stations.find((candidate) => candidate.stop_name === selected.name);
            const epoch = Number(item?.arrival?.time) * 1000;
            const destination = stations.at(-1)?.stop_name || '';
            return item && epoch >= now - 30000 ? [{ destination, direction: String(entity.Linea.Direction_ID ?? ''), minutes: Math.max(0, Math.round((epoch - now) / 60000)) }] : [];
          }).filter((item) => Number.isFinite(item.minutes));
        }
        const choices = [...new Set(current.flatMap((item) => [item.destination, item.direction]).filter(Boolean))];
        direction.innerHTML = `<option value="">${lang === 'en' ? 'All' : 'Todos'}</option>${choices.map((value) => `<option>${escapeText(value)}</option>`).join('')}`; direction.disabled = false;
        render(); tool.querySelector('[data-tool-status]').textContent = '';
      } catch { arrivals.innerHTML = `<p class="empty-state">${words.error}</p>`; }
    }
    tool.querySelector('[data-tool-activate]').addEventListener('click', load); station.addEventListener('change', load); direction.addEventListener('change', render);
    return load;
  }

  document.querySelectorAll('[data-anden-tool]').forEach((tool) => {
    const data = JSON.parse(tool.querySelector('[data-tool-data]').textContent);
    const refresh = data.mode === 'bus' ? initBus(tool, data) : initRail(tool, data);
    let visible = false, timer = null, activated = false;
    tool.querySelector('[data-tool-activate]').addEventListener('click', () => { activated = true; });
    new IntersectionObserver(([entry]) => { visible = entry.intersectionRatio >= 0.5; if (timer) clearInterval(timer); if (visible) timer = setInterval(() => { if (activated) refresh(); }, 60000); }, { threshold: [0, 0.5, 1] }).observe(tool);
  });
})();
