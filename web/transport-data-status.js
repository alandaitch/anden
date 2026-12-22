(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AndenTransportDataStatus = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SOURCES = Object.freeze({
    gcba: 'GCBA', sofse: 'Trenes Argentinos',
    ferrovias: 'Ferrovías', metrovias: 'Metrovías',
    oba: 'SUBE', cuandosubo: 'Cuándo SUBO',
    ecobici: 'EcoBici', rosario: 'Movilidad Rosario',
    'rosario-bikes': 'Mi bici tu bici',
  });

  function sourceName(provider) {
    return SOURCES[provider] || null;
  }

  function message({ mode, provider, state, reason, locale = 'es' } = {}) {
    const source = sourceName(provider);
    const pick = (es, en, pt) => locale === 'en' ? en : locale === 'pt' ? pt : es;
    const subject = mode === 'bici' ? pick('disponibilidad', 'availability', 'disponibilidade') : pick('arribos', 'arrivals', 'chegadas');
    const result = (title, detail, tone = 'warning') => ({ title, detail, source, state, tone });
    if (state === 'live' || state === 'scheduled') return null;
    if (state === 'not-queried') return result(pick('Tocá para consultar', 'Tap to check', 'Toque para consultar'), '', 'neutral');
    if (state === 'empty') return mode === 'bici'
      ? result(pick('Sin bicicletas disponibles', 'No bikes available', 'Sem bicicletas disponíveis'), source
        ? pick(`${source} informa cero bicicletas en esta estación.`, `${source} reports no bikes at this station.`, `${source} informa zero bicicletas nesta estação.`)
        : pick('La estación informa cero bicicletas.', 'The station reports no bikes.', 'A estação informa zero bicicletas.'), 'neutral')
      : result(pick('Sin próximos arribos', 'No upcoming arrivals', 'Sem próximas chegadas'), source
        ? pick(`${source} respondió sin predicciones para este sentido.`, `${source} returned no predictions for this direction.`, `${source} respondeu sem previsões para este sentido.`)
        : pick('La fuente respondió sin predicciones para este sentido.', 'The source returned no predictions for this direction.', 'A fonte respondeu sem previsões para este sentido.'), 'neutral');
    if (state === 'no-coverage') return result(pick('Sin cobertura en vivo', 'No live coverage', 'Sem cobertura ao vivo'), pick('No hay predicciones verificadas para este servicio.', 'There are no verified predictions for this service.', 'Não há previsões verificadas para este serviço.'), 'neutral');
    if (state === 'stale' || reason === 'stale_feed' || reason === 'stale-response') {
      return result(source ? pick(`${source} sin actualizar`, `${source} not updating`, `${source} sem atualização`) : pick('Datos sin actualizar', 'Data not updating', 'Dados sem atualização'), pick(`La fuente no está actualizando los datos de ${subject}.`, `The source is not updating ${subject} data.`, `A fonte não está atualizando os dados de ${subject}.`));
    }
    if (state === 'partial') return result(pick('Datos parciales', 'Partial data', 'Dados parciais'), source ? pick(`Faltan algunas consultas a ${source}. Mostramos las disponibles.`, `Some ${source} requests failed. Available results are shown.`, `Algumas consultas a ${source} falharam. Mostramos os resultados disponíveis.`) : pick('Mostramos los resultados disponibles. Algunas consultas fallaron.', 'Available results are shown. Some requests failed.', 'Mostramos os resultados disponíveis. Algumas consultas falharam.'));
    if (state === 'query-failed' || state === 'invalid') {
      // A failed request does not establish that an entire provider is down.
      return result(source ? pick(`${source}: datos no disponibles`, `${source}: data unavailable`, `${source}: dados indisponíveis`) : pick('No pudimos consultar los datos', 'Unable to retrieve data', 'Não foi possível consultar os dados'), pick('Los datos de esta fuente no están disponibles ahora.', 'Data from this source is currently unavailable.', 'Os dados desta fonte estão indisponíveis agora.'));
    }
    return null;
  }

  function bikeAvailability(station, feed, { now = Date.now() / 1000, maxAge = 300 } = {}) {
    const raw = feed?.last_updated;
    const timestamp = typeof raw === 'string' && !/^\d+(\.\d+)?$/.test(raw) ? Date.parse(raw) / 1000 : Number(raw);
    const stale = Number.isFinite(timestamp) && timestamp > 0 && (now - timestamp > maxAge || timestamp - now > 30);
    if (stale) return { availabilityUnknown: true, unavailableReason: 'stale_feed', bikes: null, docks: null, inService: false };
    const bikes = Number(station?.num_bikes_available);
    const docks = Number(station?.num_docks_available);
    if (!station || station.num_bikes_available == null || station.num_docks_available == null
      || !Number.isFinite(bikes) || bikes < 0 || !Number.isFinite(docks) || docks < 0) {
      return { availabilityUnknown: true, unavailableReason: 'missing_station', bikes: null, docks: null, inService: false };
    }
    return { availabilityUnknown: false, unavailableReason: null, bikes, docks,
      inService: (station.status || 'IN_SERVICE') === 'IN_SERVICE' && (station.is_renting ?? 1) !== 0 };
  }

  return { message, sourceName, bikeAvailability };
});
