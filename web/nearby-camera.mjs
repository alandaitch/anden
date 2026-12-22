import { cameraCandidates, headingFromEvent } from './lib/nearby-camera-orientation.mjs';

const COPY = {
  es: {
    title: 'Visor de transporte', start: 'Activar cámara', stop: 'Apagar cámara', browser: 'Abrir cámara en el navegador',
    intro: 'Apuntá hacia una parada o estación para ver los próximos arribos.',
    privacy: 'El video queda en tu teléfono.', denied: 'Cámara no disponible. Podés elegir una parada de la lista.',
    compass: 'Brújula sin señal. Incliná el teléfono o elegí una parada.', locate: 'Usar mi ubicación',
    locating: 'Buscando tu ubicación…', location: 'Activá tu ubicación para orientar el visor.',
    imprecise: 'Ubicación imprecisa. Elegí una parada de la lista.', aim: 'Girá el teléfono hacia una parada o estación.',
    approximate: 'Posiciones aproximadas', nearby: 'Paradas y estaciones cercanas', all: 'Todos',
    bondi: 'Colectivo', tren: 'Tren', subte: 'Subte', premetro: 'Premetro', bici: 'Bici pública',
    searching: 'Buscando paradas y estaciones…', empty: 'No encontramos transporte de este tipo a 500 m.',
    partial: 'Algunas fuentes están temporalmente fuera de servicio.', retry: 'Reintentar',
    point: 'Volver a apuntar', board: 'Ver parada y mapa', loading: 'Consultando arribos…',
    closed: 'Estación cerrada', noTimes: 'Sin arribos informados', unavailable: 'Datos temporalmente no disponibles',
    catalog: 'Recorridos oficiales disponibles', live: 'En vivo', scheduled: 'Programado',
    bikes: 'Bicis', docks: 'Anclajes', outOfService: 'Fuera de servicio',
  },
  en: {
    title: 'Transit camera', start: 'Turn on camera', stop: 'Turn off camera', browser: 'Open camera in browser',
    intro: 'Point at a stop or station to see upcoming arrivals.',
    privacy: 'Video stays on your phone.', denied: 'Camera unavailable. Choose a stop from the list.',
    compass: 'Compass unavailable. Choose a stop from the list.', locate: 'Use my location',
    locating: 'Finding your location…', location: 'Enable location to orient the camera.',
    imprecise: 'Location is imprecise. Choose a stop from the list.', aim: 'Turn your phone toward a stop or station.',
    approximate: 'Approximate positions', nearby: 'Nearby stops and stations', all: 'All',
    bondi: 'Bus', tren: 'Train', subte: 'Subway', premetro: 'Premetro', bici: 'Bike share',
    searching: 'Finding stops and stations…', empty: 'No matching transit within 500 m.',
    partial: 'Some sources are temporarily unavailable.', retry: 'Try again',
    point: 'Return to pointing', board: 'Open stop and map', loading: 'Checking arrivals…',
    closed: 'Station closed', noTimes: 'No reported arrivals', unavailable: 'Data temporarily unavailable',
    catalog: 'Official routes available', live: 'Live', scheduled: 'Scheduled',
    bikes: 'Bikes', docks: 'Docks', outOfService: 'Out of service',
  },
  pt: {
    title: 'Visor de transporte', start: 'Ativar câmera', stop: 'Desligar câmera', browser: 'Abrir câmera no navegador',
    intro: 'Aponte para uma parada ou estação para ver as próximas chegadas.',
    privacy: 'O vídeo fica no seu celular.', denied: 'Câmera indisponível. Escolha uma parada na lista.',
    compass: 'Bússola indisponível. Escolha uma parada na lista.', locate: 'Usar minha localização',
    locating: 'Buscando sua localização…', location: 'Ative sua localização para orientar o visor.',
    imprecise: 'Localização imprecisa. Escolha uma parada na lista.', aim: 'Vire o celular para uma parada ou estação.',
    approximate: 'Posições aproximadas', nearby: 'Paradas e estações próximas', all: 'Todos',
    bondi: 'Ônibus', tren: 'Trem', subte: 'Metrô', premetro: 'Premetro', bici: 'Bicicleta pública',
    searching: 'Buscando paradas e estações…', empty: 'Nenhum transporte deste tipo a até 500 m.',
    partial: 'Algumas fontes estão temporariamente indisponíveis.', retry: 'Tentar novamente',
    point: 'Voltar a apontar', board: 'Ver parada e mapa', loading: 'Consultando chegadas…',
    closed: 'Estação fechada', noTimes: 'Sem chegadas informadas', unavailable: 'Dados temporariamente indisponíveis',
    catalog: 'Rotas oficiais disponíveis', live: 'Ao vivo', scheduled: 'Programado',
    bikes: 'Bicicletas', docks: 'Vagas', outOfService: 'Fora de serviço',
  },
};

const MODES = ['all', 'bondi', 'tren', 'subte', 'premetro', 'bici'];
const SENSOR_EVENTS = ['deviceorientationabsolute', 'deviceorientation'];
const UPDATE_MS = 35_000;
const POINT_MS = 650;

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function button(text, className, action) {
  const item = element('button', className, text);
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function geoPoint(coords) {
  return { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
}

export function mountNearbyCamera(root, options) {
  const { signal, initialLocation, locate, clearLocation, loadPlaces, loadDetails, openBoard, externalCamera, locale, distance } = options;
  const ui = COPY[locale] || COPY.es;
  const shell = element('section', 'nearby-camera');
  const heading = element('h1', null, ui.title);
  const stage = element('div', 'camera-stage');
  const video = element('video', 'camera-feed');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.setAttribute('aria-hidden', 'true');
  const empty = element('div', 'camera-intro');
  const intro = element('p', null, ui.intro);
  empty.append(intro, element('small', null, ui.privacy));
  const marks = element('div', 'camera-marks');
  const status = element('p', 'camera-stage-status');
  status.setAttribute('role', 'status');
  const activate = externalCamera
    ? element('a', 'camera-action', ui.browser)
    : button(ui.start, 'camera-action', toggleCamera);
  if (externalCamera) {
    activate.href = externalCamera;
    activate.target = '_blank';
    activate.rel = 'noopener noreferrer';
  }
  const actions = element('div', 'camera-stage-actions');
  actions.appendChild(activate);
  stage.append(video, empty, marks, status, actions);
  const detail = element('section', 'camera-detail');
  detail.hidden = true;
  const nearby = element('section', 'camera-nearby');
  const nearbyHeader = element('div', 'camera-nearby-header');
  const locationButton = button(ui.locate, 'camera-link', startLocation);
  nearbyHeader.append(element('h2', null, ui.nearby), locationButton);
  const filters = element('div', 'camera-filters');
  const message = element('p', 'camera-message');
  message.setAttribute('role', 'status');
  const retry = button(ui.retry, 'camera-link', () => void refreshPlaces(position || initialLocation));
  retry.hidden = true;
  const list = element('div', 'camera-list');
  nearby.append(nearbyHeader, filters, message, retry, list);
  shell.append(heading, stage, detail, nearby);
  root.replaceChildren(shell);
  root.scrollTop = 0;

  let stream = null;
  let mediaAttempt = 0;
  let pendingMedia = false;
  let position = null;
  let positionWatch = null;
  let catalogLocation = null;
  let catalogRequest = null;
  let places = [];
  let mode = 'all';
  let selected = null;
  let selectedDetails = null;
  let pinned = false;
  let detailRequest = null;
  let refreshTimer;
  let orientationFrame;
  let orientedAt = 0;
  let cameraHeading = null;
  let pointId = null;
  let pointTime = 0;
  let compassReady = false;
  let listOrder = '';
  let catalogMessage = '';
  const markerButtons = new Map();
  const filterButtons = new Map(MODES.map((key) => {
    const control = button(ui[key], 'camera-filter', () => {
      mode = key;
      if (selected && mode !== 'all' && selected.mode !== mode) selectPlace(null);
      for (const [value, option] of filterButtons) option.setAttribute('aria-pressed', String(mode === value));
      renderList();
      renderPointer();
    });
    control.setAttribute('aria-pressed', String(mode === key));
    filters.appendChild(control);
    return [key, control];
  }));

  function visiblePlaces() {
    return mode === 'all' ? places : places.filter((place) => place.mode === mode);
  }

  function renderList() {
    const items = visiblePlaces();
    const signature = JSON.stringify(items.map(({ id, distance: meters }) => [id, Math.round(meters / 10)]));
    if (signature !== listOrder) {
      listOrder = signature;
      list.replaceChildren();
      for (const place of items) {
        const row = button('', 'camera-place', () => {
          selectPlace(place, true);
          detail.scrollIntoView({ block: 'nearest' });
          detail.querySelector('h2')?.focus({ preventScroll: true });
        });
        row.dataset.placeId = place.id;
        row.dataset.mode = place.mode;
        const name = element('span', 'camera-place-name');
        name.append(element('strong', null, place.name), element('small', null, [ui[place.mode], ...place.lines.slice(0, 5)].join(' · ')));
        row.append(element('span', 'camera-place-mode', ui[place.mode].slice(0, 1)), name,
          element('span', 'camera-distance', distance(place.distance)));
        list.appendChild(row);
      }
    }
    for (const row of list.children) row.setAttribute('aria-pressed', String(row.dataset.placeId === selected?.id));
    message.textContent = catalogMessage || (catalogLocation && !items.length ? ui.empty : '');
    message.hidden = !message.textContent;
  }

  function renderDetail(data) {
    const place = selected;
    if (!place) return;
    selectedDetails = data;
    const previous = detail.querySelector('h2');
    const title = element('h2', null, place.name);
    title.tabIndex = -1;
    const preserveFocus = previous && document.activeElement === previous;
    const head = element('div', 'camera-detail-head');
    const copy = element('div');
    copy.append(element('span', 'camera-detail-mode', ui[place.mode]), title);
    head.append(copy, element('span', 'camera-distance', distance(place.distance)));
    const arrivals = element('div', 'camera-arrivals');
    arrivals.setAttribute('aria-live', 'polite');
    if (data?.rows?.length) {
      for (const row of data.rows.slice(0, 4)) {
        const line = element('div', 'camera-arrival');
        const label = element('div');
        label.append(element('strong', null, [row.line, row.destination].filter(Boolean).join(' · ')),
          element('small', `camera-timing ${row.kind}`, ui[row.kind]));
        line.append(label, element('span', 'camera-eta', options.eta(row.seconds)));
        arrivals.appendChild(line);
      }
    } else if (data?.availability && data.state === 'available') {
      const counts = element('div', 'camera-bikes');
      for (const kind of ['bikes', 'docks']) {
        const count = element('div');
        count.append(element('strong', null, data.availability[kind]), element('span', null, ui[kind]));
        counts.appendChild(count);
      }
      arrivals.appendChild(counts);
    } else {
      const state = { closed: place.mode === 'bici' ? ui.outOfService : ui.closed,
        empty: ui.noTimes, unavailable: ui.unavailable, catalog: ui.catalog };
      arrivals.appendChild(element('p', 'camera-message', data ? (state[data.state] || ui.noTimes) : ui.loading));
    }
    const links = element('div', 'camera-detail-actions');
    links.appendChild(button(ui.board, 'camera-board', () => openBoard(place)));
    if (pinned && stream) links.appendChild(button(ui.point, 'camera-link', () => {
      selectPlace(null);
      renderPointer();
    }));
    detail.replaceChildren(head, arrivals, links);
    if (preserveFocus) title.focus({ preventScroll: true });
  }

  function refreshDetail() {
    if (!selected || document.hidden || signal.aborted) return;
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    void loadDetails(selected, request.signal).then((data) => {
      if (!request.signal.aborted) renderDetail(data);
    }).catch(() => {
      if (!request.signal.aborted) renderDetail({ state: 'unavailable' });
    });
  }

  function selectPlace(place, pin = false) {
    if (selected?.id === place?.id && pinned === pin) return;
    const changed = selected?.id !== place?.id;
    selected = place;
    pinned = pin;
    detail.hidden = !place;
    if (changed || !place) {
      selectedDetails = null;
      detailRequest?.abort();
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (place) {
      renderDetail(selectedDetails);
      if (changed) refreshDetail();
      if (!refreshTimer) refreshTimer = setInterval(refreshDetail, UPDATE_MS);
    }
    renderList();
  }

  async function refreshPlaces(point) {
    if (!point || signal.aborted || document.hidden) return;
    catalogRequest?.abort();
    const request = new AbortController();
    catalogRequest = request;
    catalogLocation = point;
    if (!places.length) catalogMessage = ui.searching;
    retry.hidden = true;
    renderList();
    try {
      const result = await loadPlaces(point, request.signal);
      if (request.signal.aborted || signal.aborted) return;
      places = result.places;
      if (selected && !places.some((place) => place.id === selected.id)) selectPlace(null);
      catalogMessage = result.partial ? ui.partial : '';
      retry.hidden = !result.partial;
      renderList();
      renderPointer();
    } catch {
      if (request.signal.aborted || signal.aborted) return;
      catalogLocation = null;
      catalogMessage = ui.unavailable;
      retry.hidden = false;
      renderList();
    }
  }

  function startLocation() {
    if (positionWatch != null || signal.aborted || document.hidden) return;
    locationButton.disabled = true;
    locationButton.textContent = ui.locating;
    positionWatch = locate((coords) => {
      if (signal.aborted || document.hidden) return;
      position = geoPoint(coords);
      locationButton.textContent = ui.locate;
      const distanceMoved = catalogLocation && cameraCandidates([
        { lat: catalogLocation.latitude, lng: catalogLocation.longitude },
      ], position, null)[0]?.distance;
      if (!catalogLocation || distanceMoved >= Math.max(65, position.accuracy)) void refreshPlaces(position);
      renderPointer();
    }, () => {
      if (signal.aborted || document.hidden) return;
      stopLocation();
      if (!catalogLocation) catalogMessage = ui.location;
      renderList();
      renderPointer();
    });
  }

  function stopLocation() {
    if (positionWatch != null) clearLocation(positionWatch);
    positionWatch = null;
    position = null;
    locationButton.disabled = false;
    locationButton.textContent = ui.locate;
  }

  function renderPointer() {
    if (!stream) return;
    const candidates = position && cameraHeading != null ? cameraCandidates(visiblePlaces(), position, cameraHeading) : [];
    const inFrame = candidates.filter((candidate) => candidate.inFrame && Math.abs(candidate.angle) <= 31)
      .sort((a, b) => Math.abs(a.angle) - Math.abs(b.angle)).slice(0, 3);
    const visibleIds = new Set(inFrame.map(({ item }) => item.id));
    for (const [id, mark] of markerButtons) {
      if (visibleIds.has(id)) continue;
      mark.remove();
      markerButtons.delete(id);
    }
    inFrame.forEach(({ item, angle, distance: meters, usable }, index) => {
      let mark = markerButtons.get(item.id);
      if (!mark) {
        mark = button('', 'camera-mark', () => {
          selectPlace(places.find((place) => place.id === item.id) || item, true);
          detail.scrollIntoView({ block: 'nearest' });
          detail.querySelector('h2')?.focus({ preventScroll: true });
        });
        markerButtons.set(item.id, mark);
        marks.appendChild(mark);
      }
      mark.textContent = `${item.lines.slice(0, 2).join(' · ') || ui[item.mode]} · ${distance(meters)}`;
      mark.setAttribute('aria-label', `${item.name} · ${mark.textContent}`);
      mark.style.left = `${Math.max(20, Math.min(80, 50 + angle * 1.1))}%`;
      mark.style.top = `${27 + index * 16}%`;
      mark.classList.toggle('camera-mark-target', usable);
    });
    const text = !position ? ui.location
      : !compassReady ? ui.compass
      : !Number.isFinite(position.accuracy) || position.accuracy > 50 ? ui.imprecise
      : !inFrame.length ? ui.aim : ui.approximate;
    if (status.textContent !== text) status.textContent = text;
    if (pinned) return;
    const point = candidates.find((candidate) => candidate.usable)?.item;
    const now = performance.now();
    if ((point?.id || null) !== pointId) {
      pointId = point?.id || null;
      pointTime = now;
    }
    if (now - pointTime >= POINT_MS) selectPlace(point || null);
  }

  function onOrientation(event) {
    const now = performance.now();
    if (now - orientedAt < 90) return;
    const next = headingFromEvent(event);
    if (next == null) return;
    orientedAt = now;
    compassReady = true;
    cameraHeading = next;
    renderPointer();
  }

  function orientationWatch() {
    for (const name of SENSOR_EVENTS) window.addEventListener(name, onOrientation);
    orientationFrame = setInterval(() => {
      if (performance.now() - orientedAt > 2_500) {
        compassReady = false;
        cameraHeading = null;
      }
      renderPointer();
    }, 420);
  }

  function stopCamera() {
    mediaAttempt++;
    pendingMedia = false;
    clearInterval(orientationFrame);
    for (const name of SENSOR_EVENTS) window.removeEventListener(name, onOrientation);
    stopStream(stream);
    stream = null;
    video.srcObject = null;
    stage.classList.remove('camera-running');
    status.textContent = '';
    cameraHeading = null;
    compassReady = false;
    pointId = null;
    marks.replaceChildren();
    markerButtons.clear();
    if (pinned) renderDetail(selectedDetails);
    else selectPlace(null);
    activate.textContent = ui.start;
    activate.disabled = false;
  }

  async function toggleCamera() {
    if (stream || pendingMedia) return stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = ui.denied;
      startLocation();
      return;
    }
    const attempt = ++mediaAttempt;
    pendingMedia = true;
    activate.textContent = ui.stop;
    let orientation;
    try {
      orientation = window.DeviceOrientationEvent?.requestPermission?.(true);
    } catch { /* The list also works without a compass. */ }
    const ready = Promise.resolve(orientation).catch(() => 'denied');
    let opened = null;
    try {
      opened = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (signal.aborted || document.hidden || attempt !== mediaAttempt) return stopStream(opened);
      if (opened.getVideoTracks()[0]?.getSettings?.()?.facingMode === 'user') throw new Error('Rear camera unavailable');
      stream = opened;
      pendingMedia = false;
      video.srcObject = stream;
      stage.classList.add('camera-running');
      stream.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
        if (stream !== opened) return;
        stopCamera();
        status.textContent = ui.denied;
      }, { once: true }));
      await video.play();
      if (signal.aborted || document.hidden || attempt !== mediaAttempt) return;
      if (pinned) renderDetail(selectedDetails);
      startLocation();
      renderPointer();
      void ready.then((permission) => {
        if (attempt === mediaAttempt && permission !== 'denied') orientationWatch();
      });
    } catch {
      stopStream(opened);
      if (signal.aborted || attempt !== mediaAttempt) return;
      stopCamera();
      status.textContent = ui.denied;
      startLocation();
    }
  }

  function suspend() {
    if (stream || pendingMedia) stopCamera();
    stopLocation();
    catalogRequest?.abort();
    detailRequest?.abort();
    catalogLocation = null;
  }
  function visibility() {
    if (document.hidden) suspend();
    else {
      if (!places.length && initialLocation) void refreshPlaces(initialLocation);
      if (selected) refreshDetail();
    }
  }
  window.addEventListener('pagehide', suspend, { signal });
  document.addEventListener('visibilitychange', visibility, { signal });
  signal.addEventListener('abort', () => {
    suspend();
    clearInterval(refreshTimer);
  }, { once: true });
  if (initialLocation) void refreshPlaces(initialLocation);
  else {
    catalogMessage = ui.location;
    renderList();
  }
}
