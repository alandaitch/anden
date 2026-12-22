(function () {
  'use strict';

  const locale = document.documentElement.lang === 'pt-BR' ? 'pt' : document.documentElement.lang === 'en' ? 'en' : 'es';
  const LANGUAGE_KEY = 'anden.language.v1';
  const ARGENTINA_SUGGESTION_DISMISSED_KEY = 'anden.argentina-spanish-suggestion-dismissed.v1';
  // Algunos motores devuelven el identificador histórico canónico de Buenos Aires.
  const ARGENTINA_TIME_ZONE = /^(?:America\/Argentina\/|America\/Buenos_Aires$)/;

  const messages = {
    en: {
      'Consultado': 'Checked',
      'Consulta fallida': 'Query failed',
      'Datos parciales': 'Partial data',
      'Sin cobertura': 'No coverage',
      'GCBA sin actualizar': 'GCBA not updating',
      'SUBE sin actualizar': 'SUBE not updating',
      'Fuente sin actualizar': 'Source not updating',
      'GCBA: consulta fallida': 'GCBA: query failed',
      'SUBE: consulta fallida': 'SUBE: query failed',
      'Elegí un sentido': 'Choose a direction',
      'Sin datos de arribos': 'Arrival data unavailable',
      'Sin arribos informados': 'No arrivals reported',
      'La fuente oficial no está actualizando sus predicciones.': 'The official source is not updating its predictions.',
      'No hay predicciones oficiales verificables para esta línea.': 'No verified official predictions are available for this line.',
      'La fuente oficial no informa próximos arribos para esta estación.': 'The official source reports no upcoming arrivals for this station.',
      'Ocultar ramales y sentidos': 'Hide branches and directions',
      'Ver ramales y sentidos': 'Show branches and directions',
      'Consultando arribos…': 'Checking arrivals…',
      'Cerrar línea': 'Close line',
      'No pudimos consultar los arribos. Probá abrir la línea nuevamente.': 'We could not check arrivals. Try opening the line again.',
      'Abrir ajustes de Cerca': 'Open Nearby settings',
      'Buscar transporte': 'Search transport', 'Línea o estación': 'Line or station',
      'Cerrar búsqueda': 'Close search', 'Borrar búsqueda': 'Clear search', 'Sin resultados': 'No results',
      'Filtrar línea, estación o destino': 'Filter line, station, or destination',
      'Filtrar tarjetas cercanas': 'Filter nearby cards', 'Borrar filtro rápido': 'Clear quick filter',
      'Sin resultados cerca.': 'No nearby results.',
      'No pudimos cargar la búsqueda.': 'Search is unavailable right now.',
      'Ajustes de Cerca': 'Nearby settings',
      'Ajustes': 'Settings', 'Cerca': 'Nearby', 'Favoritos': 'Favorites', 'Mapa': 'Map',
      'Todos': 'All', 'Tren': 'Train', 'Subte': 'Subway', 'Bondi': 'Bus', 'Bici': 'Bike',
      'Todos los transportes': 'All transport', 'Qué querés ver': 'What to show',
      'Filtrar por transporte. Podés elegir varios.': 'Filter by transport. You can choose several.',
      'Mostrar todos los transportes': 'Show all transport', 'Incluido': 'Included', 'No incluido': 'Not included',
      'Filtros seleccionados': 'Selected filters', 'Todas las líneas': 'All bus lines', 'Líneas': 'Lines',
      'Filtrar líneas de bondi': 'Filter bus lines', 'BONDIS CERCA': 'NEARBY BUSES',
      'Elegí tus líneas': 'Choose your lines', 'Buscar línea de bondi': 'Search bus line', 'Ejemplo: 60': 'Example: 60',
      'Líneas de bondi': 'Bus lines', 'Favorita': 'Favorite', 'seleccionadas': 'selected',
      'Todas seleccionadas': 'All selected', 'resultados': 'results', 'Aplicar filtro': 'Apply filter',
      'Mostrando': 'Showing', 'No encontramos esa línea.': 'We could not find that line.',
      'No pasan esas líneas cerca.': 'Those lines are not nearby.',
      'Probá otras líneas o volvé a mostrar todas.': 'Try other lines or show all again.',
      'Mostrar todas las líneas': 'Show all lines',
      'Dirección elegida': 'Selected address', 'Tu ubicación actual': 'Your current location',
      'Ubicación actual del dispositivo': 'Current device location', 'Cambiar': 'Change',
      'Actualizar ubicación actual': 'Refresh current location',
      'La precisión del dispositivo amplía ligeramente el borde de búsqueda.': 'Device accuracy slightly expands the search boundary.',
      'Filtro activo': 'Active filter',
      'Otros transportes están ocultos.': 'Other transport types are hidden.',
      'Elegí desde dónde buscar': 'Choose where to search from',
      'Podés escribir una dirección sin habilitar la ubicación.': 'You can enter an address without enabling location access.',
      'Ingresar dirección': 'Enter an address', 'Reintentar ubicación': 'Retry location', 'Buscando…': 'Searching…',
      'UBICACIÓN': 'LOCATION', '¿Desde dónde querés buscar?': 'Where should we search from?', 'Cerrar': 'Close',
      'Usar mi ubicación actual': 'Use my current location',
      'El navegador volverá a pedirte permiso.': 'Your browser will ask for permission again.',
      'Buscando ubicación…': 'Finding your location…',
      'No pudimos acceder. Podés elegir una dirección abajo.': 'Location is unavailable. Choose an address below.',
      'o escribí una dirección': 'or enter an address', 'Dirección': 'Address',
      'Ejemplo: Av. Corrientes 1234, CABA': 'Example: Av. Corrientes 1234, Buenos Aires',
      'Sugerencias de dirección': 'Address suggestions', 'Escribí al menos tres caracteres.': 'Enter at least three characters.',
      'Buscando direcciones…': 'Searching addresses…', 'Elegí una sugerencia.': 'Choose a suggestion.',
      'No encontramos esa dirección en el AMBA.': 'We could not find that address in Greater Buenos Aires.',
      'No pudimos buscar ahora. Probá nuevamente.': 'Search is unavailable right now. Please try again.',
      'Las sugerencias usan Georef Argentina, un servicio público nacional. No usamos Google Maps ni guardamos búsquedas en Andén.': 'Suggestions use Georef Argentina, a national public service. Andén does not use Google Maps or store your searches.',
      'AJUSTES DE CERCA': 'NEARBY SETTINGS', 'Mostrá solamente lo útil': 'Show only what matters',
      'Tus preferencias quedan guardadas en este dispositivo.': 'Your preferences stay on this device.',
      'Cerrar ajustes': 'Close settings', 'Radio de búsqueda': 'Search radius',
      'El valor inicial es 1 km. Menos radio evita opciones lejanas.': 'The default is 1 km. A smaller radius avoids distant options.',
      'Alternativas por línea': 'Options per line', 'Solo la más cercana': 'Nearest only',
      'Subte, tren y colectivo agrupan por línea.': 'Subways, trains, and buses are grouped by line.',
      'EcoBici es especial': 'EcoBici works differently',
      'Si falta una bici o un anclaje, sumamos la alternativa útil más cercana.': 'If no bike or dock is available, we add the nearest useful alternative.',
      'Restablecer': 'Reset', 'Guardar ajustes': 'Save settings',
      'Idioma': 'Language', 'Elegí el idioma de Andén.': 'Choose Andén’s language.',
      'Conteo de uso': 'Usage count', 'Ayudanos a mejorar Andén': 'Help us improve Andén',
      'Cuenta visitas y categorías generales. Nunca enviamos ubicaciones ni búsquedas.': 'Counts visits and general categories. We never send locations or searches.',
      'Permitir conteo anónimo de uso': 'Allow anonymous usage counting',
      'Ver privacidad y seguridad': 'View privacy and security',
      'Andén para Android en Google Play': 'Andén for Android on Google Play',
      'Descargar Andén en Google Play': 'Download Andén on Google Play',
      'Descargar en Google Play': 'Download on Google Play',
      'Descargar Andén en App Store': 'Download Andén on the App Store',
      'Descargar en App Store': 'Download on the App Store',
      'Español': 'Español', 'English': 'English', 'Português': 'Português',
      'Descargá Andén': 'Download Andén',
      'Disponible en App Store': 'Available on the App Store',
      'Disponible en Google Play': 'Available on Google Play',
      'Disponible para iPhone y Android': 'Available for iPhone and Android',
      'Descargar la app de Andén': 'Download the Andén app',
      'Abrí la ficha oficial de Andén para iPhone o iPad.': 'Open the official Andén listing for iPhone or iPad.',
      'Abrí la ficha oficial de Andén para Android.': 'Open the official Andén listing for Android.',
      'Elegí la tienda de tu teléfono para descargar Andén.': 'Choose your phone’s store to download Andén.',
      'También podés usar Andén desde el navegador.': 'You can also use Andén from your browser.',
      'Lo más útil cerca tuyo': 'The most useful options near you', 'Cerca tuyo': 'Near you',
      'Ver todos': 'Show all', 'No encontramos esa línea cerca.': 'That line is not nearby.',
      'Buscando tu ubicación…': 'Finding your location…', 'Buscando transporte cerca tuyo…': 'Finding nearby transport…',
      'Probá ampliar el radio desde Ajustes o cambiar tu dirección.': 'Increase the radius in Settings or change your address.',
      'Nada dentro de ': 'Nothing within ', 'Buscamos hasta ': 'Searching within ',
      'Mostramos hasta ': 'Showing up to ', ' opciones por línea.': ' options per line.',
      'la más cercana por línea': 'the nearest per line', 'Mostramos la opción más cercana por línea.': 'Showing the nearest option per line.',
      'Retirar bici': 'Pick up a bike', 'Devolver bici': 'Return a bike', 'Fuera de servicio': 'Out of service',
      'Colectivo': 'Bus', 'Línea': 'Line', 'Ramal ': 'Branch ', 'Parada': 'Stop', 'Horario programado': 'Scheduled time',
      'Antes línea 99': 'Formerly line 99', '! LÍNEA ACTUALIZADA': '! UPDATED LINE',
      'La 99 ahora es el ramal B de la 106': 'Line 99 is now branch B of line 106',
      'Cuándo SUBO todavía informa 99. Andén muestra la denominación oficial vigente.': 'Cuándo SUBO still reports line 99. Andén shows its current official name.',
      'Ver cambio oficial ↗': 'View official change ↗',
      'Horario programado de Metrovías. No es tiempo real.': 'Metrovías schedule. Not real time.',
      'Horario programado de Ferrovías. No es tiempo real.': 'Ferrovías schedule. Not real time.',
      '! HORARIO PROGRAMADO': '! SCHEDULED TIME', 'Estación · Línea Urquiza': 'Station · Urquiza Line',
      'Estación · Línea Belgrano Norte': 'Station · Belgrano Norte Line', 'Estación · Línea Roca': 'Station · Roca Line',
      'Enlace inválido': 'Invalid link', 'Volvé al inicio para elegir una parada.': 'Return home to choose a stop.',
      'Estación': 'Station', 'Estación de subte': 'Subway station', 'Parada de colectivo': 'Bus stop', 'Estación EcoBici': 'EcoBici station',
      'Cerrada': 'Closed', 'Servicio parcial': 'Partial service', 'Estado sin verificar': 'Status unavailable',
      'Estación cerrada': 'Station closed', 'No mostramos arribos como utilizables.': 'Arrivals are not shown as usable.',
      'No mostramos arribos hasta validar la fuente oficial.': 'Arrivals stay hidden until the official source is verified.',
      'Estado de la estación': 'Station status', 'Desde el': 'Since',
      'Ver estado oficial': 'View official status', 'Ver información oficial': 'View official information',
      'Ver información oficial.': 'View official information.',
      'Cerrada por obras de renovación integral.': 'Closed for comprehensive renovation work.',
      'No pudimos verificar el estado operativo oficial.': 'The official operating status could not be verified.',
      'Cómo llego': 'Directions', 'Caminar a la parada': 'Walk to the stop',
      'Recorrido del colectivo': 'Bus route', 'Tu ubicación': 'Your location',
      'Buscando arribos…': 'Finding arrivals…',
      'Cómo llegar': 'Directions', 'Te decimos qué tomar y cuándo viene.': 'See what to take and when it arrives.',
      '¿A dónde vas?': 'Where are you going?', 'Destino': 'Destination', 'Calcular recorrido': 'Plan route',
      'Primero elegí tu ubicación o una dirección.': 'Choose your location or an address first.',
      'Destino listo.': 'Destination ready.', 'Buscando destinos…': 'Finding destinations…',
      'Elegí una estación.': 'Choose a station.', 'Elegí un destino o buscá otro lugar.': 'Choose a destination or search for another place.',
      'No encontramos ese destino. Podés buscar lugares.': 'We could not find that destination. You can search for places.',
      'Estaciones: datos oficiales. Direcciones: Georef. Otros lugares: OpenStreetMap.': 'Stations: official data. Addresses: Georef. Other places: OpenStreetMap.',
      'No encontramos ese destino en el AMBA.': 'We could not find that destination in Greater Buenos Aires.',
      'No pudimos buscar destinos ahora.': 'Destination search is unavailable right now.',
      'Elegí una sugerencia para continuar.': 'Choose a suggestion to continue.',
      'CÓMO LLEGAR · BETA': 'DIRECTIONS · BETA', 'Elegí un destino': 'Choose a destination',
      'La búsqueda no queda guardada al recargar.': 'The search is not saved after reloading.',
      'Cambiar destino': 'Change destination', 'Actualizar': 'Refresh',
      'Calculando opciones y próximos arribos…': 'Planning options and checking arrivals…',
      'No pudimos calcularlo ahora': 'We could not plan this trip right now',
      'Cerca sigue funcionando con todos los arribos disponibles.': 'Nearby still works with all available arrivals.',
      'Volver a Cerca': 'Back to Nearby', 'Todavía no cubrimos este recorrido': 'This route is not covered yet',
      'Probá otro destino o consultá las opciones cercanas.': 'Try another destination or check nearby options.',
      'Mejor opción ahora': 'Best option now', 'Mejor opción alcanzable': 'Best reachable option',
      'Mejor opción estimada': 'Best estimated option', 'Sin llegada confirmada': 'No confirmed arrival',
      'Horario estimado': 'Estimated time', 'Todo caminando': 'Walk the whole way',
      'Llegás al que está llegando': 'You can catch the arriving service',
      'Ya estás en la parada': 'You are already at the stop',
      'Combinás en la misma parada': 'Transfer at the same stop',
      'Todo el recorrido es caminando.': 'Walk the whole route.',
      'No hay un servicio alcanzable ahora': 'No service is reachable right now',
      'Los próximos salen antes de que puedas llegar. Probá actualizar en unos minutos.': 'The next services leave before you can arrive. Refresh in a few minutes.',
      'Sentido sin confirmar': 'Direction unconfirmed',
      'Sin dato de llegada': 'No arrival data', 'Predicción en vivo': 'Live prediction',
      'Ver parada exacta ↗': 'View exact stop ↗', 'Cómo se calcula': 'How it works',
      'BA Cómo Llego propone el recorrido. Andén suma arribos compatibles.': 'BA Cómo Llego plans the route. Andén adds compatible arrivals.',
      'Los transbordos futuros son estimados y se actualizan durante el viaje.': 'Future transfers are estimates and update during the trip.',
      'USIG aporta el recorrido y sus tramos caminando. Andén descarta arribos inalcanzables.': 'USIG provides the route and walking legs. Andén removes unreachable arrivals.',
      'La caminata usa 1,1 m/s y márgenes conservadores. Las aproximaciones están marcadas.': 'Walking uses 1.1 m/s and conservative buffers. Estimates are clearly marked.',
      'No pudimos cargar': 'Could not load', 'Reintentá en un momento.': 'Please try again in a moment.', 'Reintentar': 'Retry',
      'Así calculamos esta hora': 'How this time is calculated', 'Usamos el horario oficial por estación y sentido.': 'We use the official schedule by station and direction.',
      'Consultamos el itinerario oficial de Ferrovías por estación y sentido.': 'We use Ferrovías’ official timetable by station and direction.',
      'No vemos la posición real del tren ni demoras.': 'We do not receive the train’s live position or delays.',
      'La fuente se vuelve a consultar automáticamente.': 'The source is checked again automatically.',
      'Consultar horario oficial vigente ↗': 'View the current official schedule ↗', 'Abrir el PDF usado por Andén ↗': 'Open the PDF used by Andén ↗',
      'Horarios y recorridos oficiales': 'Official schedules and routes',
      'Consultar horarios y recorridos oficiales ↗': 'View official schedules and routes ↗',
      'Datos de Trenes Argentinos': 'Trenes Argentinos data', 'FUENTE OFICIAL': 'OFFICIAL SOURCE',
      'Las predicciones verdes usan estimaciones o GPS de SOFSE.': 'Green predictions use SOFSE estimates or GPS.',
      'Estos horarios son programados. No son tiempo real.': 'These are scheduled times. They are not real time.',
      'La disponibilidad en vivo puede variar entre servicios y ramales.': 'Live availability can vary by service and branch.',
      'Ayuda SUBE': 'SUBE help', 'Medios de pago': 'Payment methods', 'Registrarme o pedir ayuda': 'Register or get help',
      'Abrir ayuda oficial de SUBE, en una pestaña nueva': 'Open official SUBE help in a new tab',
      'Abrir horarios y recorridos oficiales de la línea Roca, en una pestaña nueva': 'Open official Roca Line schedules and routes in a new tab',
      'Abrir medios de pago oficiales, en una pestaña nueva': 'Open official payment methods in a new tab',
      'Abrir registro y ayuda oficial de BA Ecobici, en una pestaña nueva': 'Open official BA Ecobici registration and help in a new tab',
      'Servicio finalizado por hoy': 'Service has ended for today',
      'Los horarios vuelven a mostrarse cuando empiece el próximo día operativo.': 'Times will return when the next service day begins.',
      'Sin horarios próximos': 'No upcoming scheduled times', 'Consultá Ferrovías por cambios del servicio.': 'Check Ferrovías for service changes.',
      'Sin trenes ahora': 'No trains right now', 'No hay arribos en vivo para esta estación.': 'No live arrivals for this station.',
      'Bosques vía Quilmes': 'Bosques via Quilmes', 'Bosques vía Temperley': 'Bosques via Temperley',
      'Plaza Constitución - Bosques vía Quilmes': 'Plaza Constitución - Bosques via Quilmes',
      'Plaza Constitución - Bosques vía Temperley': 'Plaza Constitución - Bosques via Temperley',
      'Tren Universitario': 'University Train', 'Tren Universitario de La Plata': 'La Plata University Train',
      'Sin subtes ahora': 'No subways right now', 'Sin colectivos ahora': 'No buses right now',
      'No hay arribos informados para esta parada.': 'No reported arrivals for this stop.', 'Sin datos': 'No data',
      'Sin arribos': 'No arrivals', 'Sin arribos ahora': 'No arrivals right now',
      'Sin arribos próximos': 'No upcoming arrivals', 'Datos no disponibles': 'Data unavailable',
      'No pudimos consultar los arribos oficiales para esta parada.': 'Official arrivals are unavailable for this stop.',
      'No encontramos esta estación ahora.': 'This station is currently unavailable.',
      'EcoBici no informa horario de arribo. Te mostramos la disponibilidad en vivo.': 'EcoBici has no arrival times. We show live availability.',
      'Sin favoritos': 'No favorites yet',
      'Agregar a favoritos': 'Add to favorites', 'Quitar de favoritos': 'Remove from favorites',
      'Favorito': 'Favorite',
      'Agregar este sentido a favoritos': 'Add this direction to favorites', 'Quitar este sentido de favoritos': 'Remove this direction from favorites',
      'Mostrar otros sentidos': 'Show other directions', 'Ocultar otros sentidos': 'Hide other directions',
      'Mostrar solo favoritos': 'Show favorites only', 'Mostrar todo': 'Show everything',
      'No hay favoritos cerca.': 'No favorites are nearby.',
      'Marcá una estrella desde Cerca para verla primero y guardarla acá.': 'Star an option in Nearby to move it first and save it here.',
      'Guardá cualquier parada (tren, subte, colectivo o bici) con la ★ desde su tablero para verla acá.': 'Save any train, subway, bus, or bike stop with ★ to see it here.',
      'Elegir una dirección para centrar el mapa': 'Choose an address to center the map',
      'Zoom del mapa': 'Map zoom', 'Acercar mapa': 'Zoom in', 'Alejar mapa': 'Zoom out',
      'Privacidad y seguridad': 'Privacy and security', 'Comunidad en GitHub': 'GitHub community',
      'Google Play': 'Google Play',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Metrovías, SUBE/OneBusAway y GCBA.': 'Prototype, provided without warranty. Data from Trenes Argentinos, Metrovías, SUBE/OneBusAway, and GCBA.',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway y GCBA.': 'Prototype, provided without warranty. Data from Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, and GCBA.',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, USIG y GCBA.': 'Prototype, provided without warranty. Data from Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, USIG, and GCBA.',
      'Hecho por Alan Daitch + Claude + GPT': 'Made by Alan Daitch + Claude + GPT',
      'Informar error o sugerencia': 'Report a bug or suggest an idea',
      'Informar un error o sugerencia por correo': 'Report a bug or suggest an idea by email',
      'Codex registra, revisa y responde cada mensaje': 'Codex records, reviews, and replies to every message',
      'Abrir ajustes. ': 'Open settings. ', ' alrededor tuyo': ' around you',
      'Vigente desde ': 'Effective since ', 'Hoy aplicamos: ': 'Schedule used today: ',
      'Fuente verificada el ': 'Source verified on ',
      'Metrovías informa una variación posible de hasta tres minutos.': 'Metrovías states that times may vary by up to three minutes.',
      ' bicis disponibles': ' bikes available', ' bici disponible': ' bike available',
      ' anclaje libre': ' dock available', ' anclajes libres': ' docks available',
      'Bloqueada por tu navegador': 'Blocked by your browser', 'Activada': 'On', 'Desactivada': 'Off',
      'ahora': 'now', 'llegando': 'arriving', 'en vivo': 'live', 'Programado': 'Scheduled', 'En vivo': 'Live',
      'GPS oficial': 'Official GPS', 'GPS cercano': 'Nearby GPS position', 'GPS oficial actualizado automáticamente': 'Official GPS updates automatically',
      'Posición en vivo actualizándose suavemente': 'Live position updating smoothly',
      'Posición en vivo actualizada automáticamente': 'Live position updated automatically',
      'Posiciones oficiales actualizadas automáticamente': 'Official positions update automatically',
      'Buscando GPS oficial…': 'Finding official GPS positions…', 'Actualizando posiciones…': 'Updating positions…',
      'GPS oficial temporalmente no disponible': 'Official GPS is temporarily unavailable',
      'No pudimos identificar este ramal': 'We could not identify this branch',
      'Sin posiciones recientes cerca': 'No recent positions nearby',
      'Vehículos por sentido': 'Vehicles by direction', 'Vehículo con GPS oficial': 'Vehicle with official GPS',
      'Vehículo en vivo': 'Live vehicle', 'Hacia': 'Towards',
      'sentidos más': 'more directions',
      'Abrir tablero de ': 'Open board for ', 'Línea ': 'Line ', 'Ramal ': 'Branch ', 'a ': 'to ',
      'Próxima opción alcanzable. ': 'Next reachable option. ',
      'día hábil': 'weekday', 'sábado': 'Saturday', 'domingo o feriado': 'Sunday or holiday',
      'Ver en español': 'Español', 'Ver en inglés': 'English', 'Ver en portugués': 'Português',
    },
    pt: {
      'Consultado': 'Consultado',
      'Consulta fallida': 'Falha na consulta',
      'Datos parciales': 'Dados parciais',
      'Sin cobertura': 'Sem cobertura',
      'GCBA sin actualizar': 'GCBA sem atualização',
      'SUBE sin actualizar': 'SUBE sem atualização',
      'Fuente sin actualizar': 'Fonte sem atualização',
      'GCBA: consulta fallida': 'GCBA: falha na consulta',
      'SUBE: consulta fallida': 'SUBE: falha na consulta',
      'Elegí un sentido': 'Escolha um sentido',
      'Sin datos de arribos': 'Dados de chegada indisponíveis',
      'Sin arribos informados': 'Nenhuma chegada informada',
      'La fuente oficial no está actualizando sus predicciones.': 'A fonte oficial não está atualizando suas previsões.',
      'No hay predicciones oficiales verificables para esta línea.': 'Não há previsões oficiais verificadas para esta linha.',
      'La fuente oficial no informa próximos arribos para esta estación.': 'A fonte oficial não informa próximas chegadas para esta estação.',
      'Ocultar ramales y sentidos': 'Ocultar ramais e sentidos',
      'Ver ramales y sentidos': 'Mostrar ramais e sentidos',
      'Consultando arribos…': 'Consultando chegadas…',
      'Cerrar línea': 'Fechar linha',
      'No pudimos consultar los arribos. Probá abrir la línea nuevamente.': 'Não foi possível consultar as chegadas. Tente abrir a linha novamente.',
      'Abrir ajustes de Cerca': 'Abrir ajustes de Perto', 'Buscar transporte': 'Buscar transporte', 'Línea o estación': 'Linha ou estação',
      'Cerrar búsqueda': 'Fechar busca', 'Borrar búsqueda': 'Limpar busca', 'Sin resultados': 'Sem resultados',
      'Filtrar línea, estación o destino': 'Filtrar linha, estação ou destino',
      'Filtrar tarjetas cercanas': 'Filtrar cartões próximos', 'Borrar filtro rápido': 'Limpar filtro rápido',
      'Sin resultados cerca.': 'Sem resultados próximos.',
      'No pudimos cargar la búsqueda.': 'A busca está indisponível agora.', 'Ajustes de Cerca': 'Ajustes de proximidade',
      'Ajustes': 'Ajustes', 'Cerca': 'Perto', 'Favoritos': 'Favoritos', 'Mapa': 'Mapa',
      'Todos': 'Todos', 'Tren': 'Trem', 'Subte': 'Metrô', 'Bondi': 'Ônibus', 'Bici': 'Bicicleta',
      'Todos los transportes': 'Todos os transportes', 'Qué querés ver': 'O que mostrar',
      'Filtrar por transporte. Podés elegir varios.': 'Filtre por transporte. Você pode escolher vários.',
      'Mostrar todos los transportes': 'Mostrar todos os transportes', 'Incluido': 'Incluído', 'No incluido': 'Não incluído',
      'Filtros seleccionados': 'Filtros selecionados', 'Todas las líneas': 'Todas as linhas', 'Líneas': 'Linhas',
      'Filtrar líneas de bondi': 'Filtrar linhas de ônibus', 'BONDIS CERCA': 'ÔNIBUS PRÓXIMOS',
      'Elegí tus líneas': 'Escolha suas linhas', 'Buscar línea de bondi': 'Buscar linha de ônibus', 'Ejemplo: 60': 'Exemplo: 60',
      'Líneas de bondi': 'Linhas de ônibus', 'Favorita': 'Favorita', 'seleccionadas': 'selecionadas',
      'Todas seleccionadas': 'Todas selecionadas', 'resultados': 'resultados', 'Aplicar filtro': 'Aplicar filtro',
      'Mostrando': 'Mostrando', 'No encontramos esa línea.': 'Não encontramos essa linha.',
      'No pasan esas líneas cerca.': 'Essas linhas não passam perto.',
      'Probá otras líneas o volvé a mostrar todas.': 'Tente outras linhas ou mostre todas novamente.',
      'Mostrar todas las líneas': 'Mostrar todas as linhas',
      'Dirección elegida': 'Endereço selecionado', 'Tu ubicación actual': 'Sua localização atual',
      'Ubicación actual del dispositivo': 'Localização atual do dispositivo', 'Cambiar': 'Alterar',
      'Actualizar ubicación actual': 'Atualizar localização atual',
      'La precisión del dispositivo amplía ligeramente el borde de búsqueda.': 'A precisão do dispositivo amplia ligeiramente o limite da busca.',
      'Filtro activo': 'Filtro ativo',
      'Otros transportes están ocultos.': 'Outros meios de transporte estão ocultos.',
      'Elegí desde dónde buscar': 'Escolha de onde pesquisar',
      'Podés escribir una dirección sin habilitar la ubicación.': 'Você pode informar um endereço sem permitir acesso à localização.',
      'Ingresar dirección': 'Informar endereço', 'Reintentar ubicación': 'Tentar localização novamente', 'Buscando…': 'Pesquisando…',
      'UBICACIÓN': 'LOCALIZAÇÃO', '¿Desde dónde querés buscar?': 'De onde você quer pesquisar?', 'Cerrar': 'Fechar',
      'Usar mi ubicación actual': 'Usar minha localização atual',
      'El navegador volverá a pedirte permiso.': 'Seu navegador pedirá permissão novamente.',
      'Buscando ubicación…': 'Buscando sua localização…',
      'No pudimos acceder. Podés elegir una dirección abajo.': 'Não foi possível acessar. Escolha um endereço abaixo.',
      'o escribí una dirección': 'ou informe um endereço', 'Dirección': 'Endereço',
      'Ejemplo: Av. Corrientes 1234, CABA': 'Exemplo: Av. Corrientes 1234, Buenos Aires',
      'Sugerencias de dirección': 'Sugestões de endereço', 'Escribí al menos tres caracteres.': 'Digite pelo menos três caracteres.',
      'Buscando direcciones…': 'Pesquisando endereços…', 'Elegí una sugerencia.': 'Escolha uma sugestão.',
      'No encontramos esa dirección en el AMBA.': 'Não encontramos esse endereço na Grande Buenos Aires.',
      'No pudimos buscar ahora. Probá nuevamente.': 'A pesquisa está indisponível. Tente novamente.',
      'Las sugerencias usan Georef Argentina, un servicio público nacional. No usamos Google Maps ni guardamos búsquedas en Andén.': 'As sugestões usam o Georef Argentina, um serviço público nacional. O Andén não usa Google Maps nem armazena pesquisas.',
      'AJUSTES DE CERCA': 'AJUSTES DE PROXIMIDADE', 'Mostrá solamente lo útil': 'Mostre apenas o que importa',
      'Tus preferencias quedan guardadas en este dispositivo.': 'Suas preferências ficam neste dispositivo.',
      'Cerrar ajustes': 'Fechar ajustes', 'Radio de búsqueda': 'Raio de pesquisa',
      'El valor inicial es 1 km. Menos radio evita opciones lejanas.': 'O padrão é 1 km. Um raio menor evita opções distantes.',
      'Alternativas por línea': 'Opções por linha', 'Solo la más cercana': 'Apenas a mais próxima',
      'Subte, tren y colectivo agrupan por línea.': 'Metrô, trem e ônibus são agrupados por linha.',
      'EcoBici es especial': 'A EcoBici funciona diferente',
      'Si falta una bici o un anclaje, sumamos la alternativa útil más cercana.': 'Se não houver bicicleta ou vaga, incluímos a alternativa útil mais próxima.',
      'Restablecer': 'Redefinir', 'Guardar ajustes': 'Salvar ajustes',
      'Idioma': 'Idioma', 'Elegí el idioma de Andén.': 'Escolha o idioma do Andén.',
      'Conteo de uso': 'Contagem de uso', 'Ayudanos a mejorar Andén': 'Ajude a melhorar o Andén',
      'Cuenta visitas y categorías generales. Nunca enviamos ubicaciones ni búsquedas.': 'Conta visitas e categorias gerais. Nunca enviamos localizações nem buscas.',
      'Permitir conteo anónimo de uso': 'Permitir contagem anônima de uso',
      'Ver privacidad y seguridad': 'Ver privacidade e segurança',
      'Andén para Android en Google Play': 'Andén para Android no Google Play',
      'Descargar Andén en Google Play': 'Baixar o Andén no Google Play',
      'Descargar en Google Play': 'Baixar no Google Play',
      'Descargar Andén en App Store': 'Baixar o Andén na App Store',
      'Descargar en App Store': 'Baixar na App Store',
      'Español': 'Español', 'English': 'English', 'Português': 'Português',
      'Descargá Andén': 'Baixe o Andén',
      'Disponible en App Store': 'Disponível na App Store',
      'Disponible en Google Play': 'Disponível no Google Play',
      'Disponible para iPhone y Android': 'Disponível para iPhone e Android',
      'Descargar la app de Andén': 'Baixar o aplicativo Andén',
      'Abrí la ficha oficial de Andén para iPhone o iPad.': 'Abra a página oficial do Andén para iPhone ou iPad.',
      'Abrí la ficha oficial de Andén para Android.': 'Abra a página oficial do Andén para Android.',
      'Elegí la tienda de tu teléfono para descargar Andén.': 'Escolha a loja do seu celular para baixar o Andén.',
      'También podés usar Andén desde el navegador.': 'Você também pode usar o Andén pelo navegador.',
      'Lo más útil cerca tuyo': 'As opções mais úteis perto de você', 'Cerca tuyo': 'Perto de você',
      'Ver todos': 'Ver todos', 'No encontramos esa línea cerca.': 'Essa linha não está próxima.',
      'Buscando tu ubicación…': 'Buscando sua localização…', 'Buscando transporte cerca tuyo…': 'Buscando transporte próximo…',
      'Probá ampliar el radio desde Ajustes o cambiar tu dirección.': 'Aumente o raio nos Ajustes ou altere seu endereço.',
      'Nada dentro de ': 'Nenhuma opção em ', 'Buscamos hasta ': 'Pesquisamos em um raio de ',
      'Mostramos hasta ': 'Mostramos até ', ' opciones por línea.': ' opções por linha.',
      'la más cercana por línea': 'a mais próxima por linha', 'Mostramos la opción más cercana por línea.': 'Mostramos a opção mais próxima por linha.',
      'Retirar bici': 'Retirar bicicleta', 'Devolver bici': 'Devolver bicicleta', 'Fuera de servicio': 'Fora de serviço',
      'Colectivo': 'Ônibus', 'Línea': 'Linha', 'Ramal ': 'Ramal ', 'Parada': 'Parada', 'Horario programado': 'Horário programado',
      'Antes línea 99': 'Antes linha 99', '! LÍNEA ACTUALIZADA': '! LINHA ATUALIZADA',
      'La 99 ahora es el ramal B de la 106': 'A linha 99 agora é o ramal B da linha 106',
      'Cuándo SUBO todavía informa 99. Andén muestra la denominación oficial vigente.': 'O Cuándo SUBO ainda informa a linha 99. O Andén mostra o nome oficial atual.',
      'Ver cambio oficial ↗': 'Ver mudança oficial ↗',
      'Horario programado de Metrovías. No es tiempo real.': 'Horário da Metrovías. Não é em tempo real.',
      'Horario programado de Ferrovías. No es tiempo real.': 'Horário da Ferrovías. Não é em tempo real.',
      '! HORARIO PROGRAMADO': '! HORÁRIO PROGRAMADO', 'Estación · Línea Urquiza': 'Estação · Linha Urquiza',
      'Estación · Línea Belgrano Norte': 'Estação · Linha Belgrano Norte', 'Estación · Línea Roca': 'Estação · Linha Roca',
      'Enlace inválido': 'Link inválido', 'Volvé al inicio para elegir una parada.': 'Volte ao início para escolher uma parada.',
      'Estación': 'Estação', 'Estación de subte': 'Estação de metrô', 'Parada de colectivo': 'Ponto de ônibus', 'Estación EcoBici': 'Estação EcoBici',
      'Cerrada': 'Fechada', 'Servicio parcial': 'Serviço parcial', 'Estado sin verificar': 'Estado não verificado',
      'Estación cerrada': 'Estação fechada', 'No mostramos arribos como utilizables.': 'As chegadas não são mostradas como utilizáveis.',
      'No mostramos arribos hasta validar la fuente oficial.': 'As chegadas ficam ocultas até validar a fonte oficial.',
      'Estado de la estación': 'Estado da estação', 'Desde el': 'A partir de',
      'Ver estado oficial': 'Ver estado oficial', 'Ver información oficial': 'Ver informações oficiais',
      'Ver información oficial.': 'Ver informações oficiais.',
      'Cerrada por obras de renovación integral.': 'Fechada para obras de renovação integral.',
      'No pudimos verificar el estado operativo oficial.': 'Não foi possível verificar o estado operacional oficial.',
      'Cómo llego': 'Como chegar', 'Caminar a la parada': 'Caminhar até a parada',
      'Recorrido del colectivo': 'Trajeto do ônibus', 'Tu ubicación': 'Sua localização',
      'Buscando arribos…': 'Buscando chegadas…',
      'Cómo llegar': 'Como chegar', 'Te decimos qué tomar y cuándo viene.': 'Veja o que pegar e quando chega.',
      '¿A dónde vas?': 'Para onde você vai?', 'Destino': 'Destino', 'Calcular recorrido': 'Calcular rota',
      'Primero elegí tu ubicación o una dirección.': 'Primeiro escolha sua localização ou um endereço.',
      'Destino listo.': 'Destino pronto.', 'Buscando destinos…': 'Buscando destinos…',
      'Elegí una estación.': 'Escolha uma estação.', 'Elegí un destino o buscá otro lugar.': 'Escolha um destino ou busque outro lugar.',
      'No encontramos ese destino. Podés buscar lugares.': 'Não encontramos esse destino. Você pode buscar lugares.',
      'Estaciones: datos oficiales. Direcciones: Georef. Otros lugares: OpenStreetMap.': 'Estações: dados oficiais. Endereços: Georef. Outros lugares: OpenStreetMap.',
      'No encontramos ese destino en el AMBA.': 'Não encontramos esse destino na Grande Buenos Aires.',
      'No pudimos buscar destinos ahora.': 'A busca de destinos está indisponível agora.',
      'Elegí una sugerencia para continuar.': 'Escolha uma sugestão para continuar.',
      'CÓMO LLEGAR · BETA': 'COMO CHEGAR · BETA', 'Elegí un destino': 'Escolha um destino',
      'La búsqueda no queda guardada al recargar.': 'A pesquisa não é salva após recarregar.',
      'Cambiar destino': 'Alterar destino', 'Actualizar': 'Atualizar',
      'Calculando opciones y próximos arribos…': 'Calculando opções e próximas chegadas…',
      'No pudimos calcularlo ahora': 'Não foi possível calcular agora',
      'Cerca sigue funcionando con todos los arribos disponibles.': 'Perto continua funcionando com todas as chegadas disponíveis.',
      'Volver a Cerca': 'Voltar para Perto', 'Todavía no cubrimos este recorrido': 'Esta rota ainda não tem cobertura',
      'Probá otro destino o consultá las opciones cercanas.': 'Tente outro destino ou consulte as opções próximas.',
      'Mejor opción ahora': 'Melhor opção agora', 'Mejor opción alcanzable': 'Melhor opção alcançável',
      'Mejor opción estimada': 'Melhor opção estimada', 'Sin llegada confirmada': 'Sem chegada confirmada',
      'Horario estimado': 'Horário estimado', 'Todo caminando': 'Todo o trajeto a pé',
      'Llegás al que está llegando': 'Você alcança o serviço que está chegando',
      'Ya estás en la parada': 'Você já está na parada',
      'Combinás en la misma parada': 'Faça a baldeação na mesma parada',
      'Todo el recorrido es caminando.': 'Todo o percurso é a pé.',
      'No hay un servicio alcanzable ahora': 'Não há serviço alcançável agora',
      'Los próximos salen antes de que puedas llegar. Probá actualizar en unos minutos.': 'Os próximos partem antes da sua chegada. Atualize em alguns minutos.',
      'Sentido sin confirmar': 'Sentido não confirmado',
      'Sin dato de llegada': 'Sem dados de chegada', 'Predicción en vivo': 'Previsão ao vivo',
      'Ver parada exacta ↗': 'Ver parada exata ↗', 'Cómo se calcula': 'Como é calculado',
      'USIG aporta el recorrido y sus tramos caminando. Andén descarta arribos inalcanzables.': 'O USIG fornece a rota e os trechos a pé. O Andén remove chegadas inalcançáveis.',
      'La caminata usa 1,1 m/s y márgenes conservadores. Las aproximaciones están marcadas.': 'A caminhada usa 1,1 m/s e margens conservadoras. As estimativas são indicadas.',
      'BA Cómo Llego propone el recorrido. Andén suma arribos compatibles.': 'BA Cómo Llego propõe a rota. Andén adiciona chegadas compatíveis.',
      'Los transbordos futuros son estimados y se actualizan durante el viaje.': 'As baldeações futuras são estimadas e atualizadas durante a viagem.',
      'No pudimos cargar': 'Não foi possível carregar', 'Reintentá en un momento.': 'Tente novamente em instantes.', 'Reintentar': 'Tentar novamente',
      'Así calculamos esta hora': 'Como calculamos este horário', 'Usamos el horario oficial por estación y sentido.': 'Usamos o horário oficial por estação e sentido.',
      'Consultamos el itinerario oficial de Ferrovías por estación y sentido.': 'Usamos o horário oficial da Ferrovías por estação e sentido.',
      'No vemos la posición real del tren ni demoras.': 'Não recebemos a posição real do trem nem atrasos.',
      'La fuente se vuelve a consultar automáticamente.': 'A fonte é consultada novamente automaticamente.',
      'Consultar horario oficial vigente ↗': 'Ver o horário oficial vigente ↗', 'Abrir el PDF usado por Andén ↗': 'Abrir o PDF usado pelo Andén ↗',
      'Horarios y recorridos oficiales': 'Horários e trajetos oficiais',
      'Consultar horarios y recorridos oficiales ↗': 'Ver horários e trajetos oficiais ↗',
      'Datos de Trenes Argentinos': 'Dados da Trenes Argentinos', 'FUENTE OFICIAL': 'FONTE OFICIAL',
      'Las predicciones verdes usan estimaciones o GPS de SOFSE.': 'As previsões verdes usam estimativas ou GPS da SOFSE.',
      'Estos horarios son programados. No son tiempo real.': 'Estes horários são programados. Não são em tempo real.',
      'La disponibilidad en vivo puede variar entre servicios y ramales.': 'A disponibilidade em tempo real varia entre serviços e ramais.',
      'Ayuda SUBE': 'Ajuda SUBE', 'Medios de pago': 'Formas de pagamento', 'Registrarme o pedir ayuda': 'Cadastrar-me ou pedir ajuda',
      'Abrir ayuda oficial de SUBE, en una pestaña nueva': 'Abrir ajuda oficial da SUBE em uma nova aba',
      'Abrir horarios y recorridos oficiales de la línea Roca, en una pestaña nueva': 'Abrir horários e trajetos oficiais da Linha Roca em uma nova aba',
      'Abrir medios de pago oficiales, en una pestaña nueva': 'Abrir formas de pagamento oficiais em uma nova aba',
      'Abrir registro y ayuda oficial de BA Ecobici, en una pestaña nueva': 'Abrir cadastro e ajuda oficial da BA Ecobici em uma nova aba',
      'Servicio finalizado por hoy': 'Serviço encerrado por hoje',
      'Los horarios vuelven a mostrarse cuando empiece el próximo día operativo.': 'Os horários voltarão no próximo dia de operação.',
      'Sin horarios próximos': 'Sem próximos horários', 'Consultá Ferrovías por cambios del servicio.': 'Consulte a Ferrovías para mudanças no serviço.',
      'Sin trenes ahora': 'Nenhum trem agora', 'No hay arribos en vivo para esta estación.': 'Não há chegadas em tempo real nesta estação.',
      'Bosques vía Quilmes': 'Bosques via Quilmes', 'Bosques vía Temperley': 'Bosques via Temperley',
      'Plaza Constitución - Bosques vía Quilmes': 'Plaza Constitución - Bosques via Quilmes',
      'Plaza Constitución - Bosques vía Temperley': 'Plaza Constitución - Bosques via Temperley',
      'Tren Universitario': 'Trem Universitário', 'Tren Universitario de La Plata': 'Trem Universitário de La Plata',
      'Sin subtes ahora': 'Nenhum metrô agora', 'Sin colectivos ahora': 'Nenhum ônibus agora',
      'No hay arribos informados para esta parada.': 'Não há chegadas informadas neste ponto.', 'Sin datos': 'Sem dados',
      'Sin arribos': 'Sem chegadas', 'Sin arribos ahora': 'Sem chegadas agora',
      'Sin arribos próximos': 'Sem próximas chegadas', 'Datos no disponibles': 'Dados indisponíveis',
      'No pudimos consultar los arribos oficiales para esta parada.': 'As chegadas oficiais estão indisponíveis neste ponto.',
      'No encontramos esta estación ahora.': 'Esta estação está indisponível agora.',
      'EcoBici no informa horario de arribo. Te mostramos la disponibilidad en vivo.': 'A EcoBici não informa chegadas. Mostramos a disponibilidade em tempo real.',
      'Sin favoritos': 'Nenhum favorito',
      'Agregar a favoritos': 'Adicionar aos favoritos', 'Quitar de favoritos': 'Remover dos favoritos',
      'Favorito': 'Favorito',
      'Agregar este sentido a favoritos': 'Adicionar este sentido aos favoritos', 'Quitar este sentido de favoritos': 'Remover este sentido dos favoritos',
      'Mostrar otros sentidos': 'Mostrar outros sentidos', 'Ocultar otros sentidos': 'Ocultar outros sentidos',
      'Mostrar solo favoritos': 'Mostrar apenas favoritos', 'Mostrar todo': 'Mostrar tudo',
      'No hay favoritos cerca.': 'Não há favoritos por perto.',
      'Marcá una estrella desde Cerca para verla primero y guardarla acá.': 'Marque uma opção em Perto para movê-la ao início e salvá-la aqui.',
      'Guardá cualquier parada (tren, subte, colectivo o bici) con la ★ desde su tablero para verla acá.': 'Salve qualquer parada de trem, metrô, ônibus ou bicicleta com ★ para vê-la aqui.',
      'Elegir una dirección para centrar el mapa': 'Escolha um endereço para centralizar o mapa',
      'Zoom del mapa': 'Zoom do mapa', 'Acercar mapa': 'Aproximar mapa', 'Alejar mapa': 'Afastar mapa',
      'Privacidad y seguridad': 'Privacidade e segurança', 'Comunidad en GitHub': 'Comunidade no GitHub',
      'Google Play': 'Google Play',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Metrovías, SUBE/OneBusAway y GCBA.': 'Protótipo, sem garantia. Dados de Trenes Argentinos, Metrovías, SUBE/OneBusAway e GCBA.',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway y GCBA.': 'Protótipo, sem garantia. Dados de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway e GCBA.',
      'Prototipo, sin garantía. Datos de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, USIG y GCBA.': 'Protótipo, sem garantia. Dados de Trenes Argentinos, Ferrovías, Metrovías, SUBE/OneBusAway, USIG e GCBA.',
      'Hecho por Alan Daitch + Claude + GPT': 'Feito por Alan Daitch + Claude + GPT',
      'Informar error o sugerencia': 'Informar erro ou sugestão',
      'Informar un error o sugerencia por correo': 'Informar erro ou sugestão por e-mail',
      'Codex registra, revisa y responde cada mensaje': 'O Codex registra, analisa e responde cada mensagem',
      'Abrir ajustes. ': 'Abrir ajustes. ', ' alrededor tuyo': ' ao seu redor',
      'Vigente desde ': 'Vigente desde ', 'Hoy aplicamos: ': 'Horário usado hoje: ',
      'Fuente verificada el ': 'Fonte verificada em ',
      'Metrovías informa una variación posible de hasta tres minutos.': 'A Metrovías informa que os horários podem variar até três minutos.',
      ' bicis disponibles': ' bicicletas disponíveis', ' bici disponible': ' bicicleta disponível',
      ' anclaje libre': ' vaga disponível', ' anclajes libres': ' vagas disponíveis',
      'Bloqueada por tu navegador': 'Bloqueada pelo navegador', 'Activada': 'Ativada', 'Desactivada': 'Desativada',
      'ahora': 'agora', 'llegando': 'chegando', 'en vivo': 'em tempo real', 'Programado': 'Programado', 'En vivo': 'Em tempo real',
      'GPS oficial': 'GPS oficial', 'GPS cercano': 'GPS próximo', 'GPS oficial actualizado automáticamente': 'O GPS oficial é atualizado automaticamente',
      'Posición en vivo actualizándose suavemente': 'Posição ao vivo sendo atualizada suavemente',
      'Posición en vivo actualizada automáticamente': 'Posição ao vivo atualizada automaticamente',
      'Posiciones oficiales actualizadas automáticamente': 'As posições oficiais são atualizadas automaticamente',
      'Buscando GPS oficial…': 'Buscando posições do GPS oficial…', 'Actualizando posiciones…': 'Atualizando posições…',
      'GPS oficial temporalmente no disponible': 'GPS oficial temporariamente indisponível',
      'No pudimos identificar este ramal': 'Não foi possível identificar este ramal',
      'Sin posiciones recientes cerca': 'Sem posições recentes por perto',
      'Vehículos por sentido': 'Veículos por sentido', 'Vehículo con GPS oficial': 'Veículo com GPS oficial',
      'Vehículo en vivo': 'Veículo ao vivo', 'Hacia': 'Sentido',
      'sentidos más': 'sentidos adicionais',
      'Abrir tablero de ': 'Abrir painel de ', 'Línea ': 'Linha ', 'Ramal ': 'Ramal ', 'a ': 'para ',
      'Próxima opción alcanzable. ': 'Próxima opção alcançável. ',
      'día hábil': 'dia útil', 'sábado': 'sábado', 'domingo o feriado': 'domingo ou feriado',
      'Ver en español': 'Español', 'Ver en inglés': 'English', 'Ver en portugués': 'Português',
    },
  };

  function exact(value) {
    if (locale === 'es' || value == null) return value;
    const source = String(value);
    const table = messages[locale];
    if (Object.prototype.hasOwnProperty.call(table, source)) return table[source];
    return source;
  }

  function text(value) {
    if (locale === 'es' || value == null) return value;
    let source = String(value);
    const whitespace = source.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const lead = whitespace[1], core = whitespace[2], tail = whitespace[3];
    let translated = exact(core);
    if (translated !== core) return lead + translated + tail;
    if (/^Estación · Subte .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Estación · Subte /, 'Station · Subway ') : core.replace(/^Estación · Subte /, 'Estação · Metrô ')) + tail;
    if (/^Estación · Tren .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Estación · Tren /, 'Station · Train ') : core.replace(/^Estación · Tren /, 'Estação · Trem ')) + tail;
    if (/^Estación .+ · Subte .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Estación /, 'Station ').replace(' · Subte ', ' · Subway ') : core.replace(/^Estación /, 'Estação ').replace(' · Subte ', ' · Metrô ')) + tail;
    if (/^Estación .+ · Tren .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Estación /, 'Station ').replace(' · Tren ', ' · Train ') : core.replace(/^Estación /, 'Estação ').replace(' · Tren ', ' · Trem ')) + tail;
    const table = messages[locale];
    for (const [source, target] of Object.entries(table).sort((a, b) => b[0].length - a[0].length)) {
      if (source.length >= 8 && core.includes(source)) translated = translated.split(source).join(target);
    }
    if (translated !== core) return lead + translated + tail;
    const fragments = ['Nada dentro de ', 'Buscamos hasta ', 'Mostramos hasta ', 'Vigente desde ', 'Fuente verificada el ', 'Hoy aplicamos: ', 'Abrir ajustes. ', 'Abrir tablero de ', 'Línea ', 'Ramal ', 'a '];
    for (const fragment of fragments) {
      if (core.startsWith(fragment)) return lead + table[fragment] + core.slice(fragment.length) + tail;
    }
    if (/^en \d+ min$/.test(core)) return lead + (locale === 'en' ? core.replace(/^en /, 'in ') : core.replace(/^en /, 'em ')) + tail;
    if (/^a \d+[\d,.]* (m|km)$/.test(core)) return lead + (locale === 'en' ? core.replace(/^a /, '') + ' away' : core.replace(/^a /, 'a ')) + tail;
    if (/^Hasta \d+ estaciones o paradas$/.test(core)) return lead + (locale === 'en' ? core.replace('Hasta', 'Up to').replace('estaciones o paradas', 'stations or stops') : core.replace('Hasta', 'Até').replace('estaciones o paradas', 'estações ou paradas')) + tail;
    if (/^[\d,.]+ (m|km) alrededor tuyo$/.test(core)) return lead + (locale === 'en' ? core.replace(' alrededor tuyo', ' around you') : core.replace(' alrededor tuyo', ' ao seu redor')) + tail;
    if (/^hasta \d+ por línea$/.test(core)) return lead + (locale === 'en' ? core.replace('hasta', 'up to').replace('por línea', 'per line') : core.replace('hasta', 'até').replace('por línea', 'por linha')) + tail;
    if (/^\+\d+ ramales en el tablero$/.test(core)) return lead + (locale === 'en' ? core.replace('ramales en el tablero', 'branches on the board') : core.replace('ramales en el tablero', 'ramais no painel')) + tail;
    if (/^Desde .+, caminá hasta tu destino\.$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Desde /, 'From ').replace(', caminá hasta tu destino.', ', walk to your destination.') : core.replace(/^Desde /, 'De ').replace(', caminá hasta tu destino.', ', caminhe até seu destino.')) + tail;
    if (/^Desde .+ hasta tu destino\.$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Desde /, 'From ').replace(' hasta tu destino.', ' to your destination.') : core.replace(/^Desde /, 'De ').replace(' hasta tu destino.', ' até seu destino.')) + tail;
    if (/^Desde .+,$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Desde /, 'From ') : core.replace(/^Desde /, 'De ')) + tail;
    if (/^Desde .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Desde /, 'From ') : core.replace(/^Desde /, 'De ')) + tail;
    if (/^Alternativa \d+$/.test(core)) return lead + (locale === 'en' ? core.replace('Alternativa', 'Alternative') : core.replace('Alternativa', 'Alternativa')) + tail;
    if (/^\d+ min(?: aprox\.| totales)$/.test(core)) return lead + (locale === 'en' ? core.replace(' aprox.', ' approx.').replace(' totales', ' total') : core.replace(' aprox.', ' aprox.').replace(' totales', ' no total')) + tail;
    if (/^Caminás \d+ min(?: aprox\.)?$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Caminás /, 'Walk ').replace(' aprox.', ' approx.') : core.replace(/^Caminás /, 'Caminhe ')) + tail;
    if (/^Llegás al de \d+ min$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Llegás al de /, 'You can catch the one in ') : core.replace(/^Llegás al de /, 'Você alcança o de ')) + tail;
    if (/^Caminata estimada: \d+ m$/.test(core)) return lead + (locale === 'en' ? core.replace('Caminata estimada:', 'Estimated walk:') : core.replace('Caminata estimada:', 'Caminhada estimada:')) + tail;
    if (/^Hasta .+\.$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Hasta /, 'To ') : core.replace(/^Hasta /, 'Até ')) + tail;
    if (/^Combinación hacia .+\.$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Combinación hacia /, 'Transfer to ') : core.replace(/^Combinación hacia /, 'Baldeação para ')) + tail;
    if (/^\d+ min de viaje$/.test(core)) return lead + (locale === 'en' ? core.replace('de viaje', 'trip') : core.replace('de viaje', 'de viagem')) + tail;
    if (/^Salí .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Salí /, 'Leave ') : core.replace(/^Salí /, 'Saia ')) + tail;
    if (/^Hacia .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Hacia /, 'Towards ') : core.replace(/^Hacia /, 'Sentido ')) + tail;
    if (/^Subí en .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Subí en /, 'Board at ') : core.replace(/^Subí en /, 'Embarque em ')) + tail;
    if (/^Bajá en .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Bajá en /, 'Get off at ') : core.replace(/^Bajá en /, 'Desça em ')) + tail;
    if (/^Caminá hasta .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Caminá hasta /, 'Walk to ') : core.replace(/^Caminá hasta /, 'Caminhe até ')) + tail;
    if (/^Combiná y caminá hasta .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Combiná y caminá hasta /, 'Transfer and walk to ') : core.replace(/^Combiná y caminá hasta /, 'Faça a baldeação e caminhe até ')) + tail;
    if (/^Subte .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Subte /, 'Subway ') : core.replace(/^Subte /, 'Metrô ')) + tail;
    if (/^Tren .+$/.test(core)) return lead + (locale === 'en' ? core.replace(/^Tren /, 'Train ') : core.replace(/^Tren /, 'Trem ')) + tail;
    if (/^Parada verificada a \d+ m del punto oficial\.$/.test(core)) return lead + (locale === 'en' ? core.replace('Parada verificada a ', 'Stop verified within ').replace(' del punto oficial.', ' of the official point.') : core.replace('Parada verificada a ', 'Parada verificada a ').replace(' del punto oficial.', ' do ponto oficial.')) + tail;
    if (/^Caminata total aproximada: \d+ m$/.test(core)) return lead + (locale === 'en' ? core.replace('Caminata total aproximada:', 'Approximate total walk:') : core.replace('Caminata total aproximada:', 'Caminhada total aproximada:')) + tail;
    if (/^\d+ bicis · \d+ anclajes$/.test(core)) return lead + (locale === 'en' ? core.replace('bicis', 'bikes').replace('anclajes', 'docks') : core.replace('bicis', 'bicicletas').replace('anclajes', 'vagas')) + tail;
    translated = core;
    if (locale === 'en') {
      translated = translated.replace(/(\d+) bici\b/g, '$1 bike').replace(/(\d+) bicis\b/g, '$1 bikes');
      translated = translated.replace(/(\d+) anclaje\b/g, '$1 dock').replace(/(\d+) anclajes\b/g, '$1 docks');
      translated = translated.replace(/ en vivo\b/g, ' live').replace(/ prog\b/g, ' scheduled').replace(/ · a /g, ' · to ');
      translated = translated.replace(/ · And\. /g, ' · Plat. ');
    } else {
      translated = translated.replace(/(\d+) bici\b/g, '$1 bicicleta').replace(/(\d+) bicis\b/g, '$1 bicicletas');
      translated = translated.replace(/(\d+) anclaje\b/g, '$1 vaga').replace(/(\d+) anclajes\b/g, '$1 vagas');
      translated = translated.replace(/ en vivo\b/g, ' em tempo real').replace(/ prog\b/g, ' programado').replace(/ · a /g, ' · para ');
      translated = translated.replace(/ · And\. /g, ' · Plat. ');
    }
    if (translated !== core) return lead + translated + tail;
    return source;
  }

  function translateElement(root) {
    if (locale === 'es' || !root) return;
    const scope = root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement;
    if (root.nodeType === Node.TEXT_NODE) root.nodeValue = text(root.nodeValue);
    if (!scope) return;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return /^(SCRIPT|STYLE|NOSCRIPT)$/.test(node.parentElement?.tagName || '') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) node.nodeValue = text(node.nodeValue);
    const nodes = [scope, ...scope.querySelectorAll('[aria-label],[title],[placeholder]')];
    for (const element of nodes) {
      for (const attr of ['aria-label', 'title', 'placeholder']) {
        if (element.hasAttribute?.(attr)) element.setAttribute(attr, text(element.getAttribute(attr)));
      }
    }
  }

  function setLanguage(choice) {
    const language = choice === 'en' || choice === 'pt' ? choice : 'es';
    try { localStorage.setItem(LANGUAGE_KEY, language); } catch (error) {}
  }

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function safeText(value, maxLength) {
    return typeof value === 'string'
      && value.length > 0
      && value.length <= maxLength
      && !/[\u0000-\u001f\u007f<>]/.test(value);
  }

  function safeBusRoutes(value) {
    if (!safeText(value, 2048)) return '';
    const routes = value.split(',').map((routeId) => routeId.trim().replace(/^cuandosubo:/, ''));
    if (!routes.length || routes.length > 2
      || routes.some((routeId) => !/^[0-9A-Za-z]+_[0-9A-Za-z.-]{1,32}$/.test(routeId))) return '';
    return [...new Set(routes)].join(',');
  }

  function safeLanguageHash() {
    const source = new URLSearchParams(location.hash.replace(/^#/, ''));
    const view = source.get('v');
    if (!['cerca', 'favoritos', 'mapa', 'promos', 'board'].includes(view)) return '';

    const result = new URLSearchParams({ v: view });
    if (['cerca', 'mapa'].includes(view)) {
      const place = source.get('place');
      if (safeText(place, 120)) result.set('place', place);
      for (const key of ['lat', 'lng']) {
        if (!source.has(key)) continue;
        const value = Number(source.get(key));
        const limit = key === 'lat' ? 90 : 180;
        if (Number.isFinite(value) && Math.abs(value) <= limit) result.set(key, String(value));
      }
      return '#' + result.toString();
    }
    if (view !== 'board') return '#' + result.toString();

    const mode = source.get('mode');
    const id = source.get('id');
    if (!['tren', 'subte', 'bondi', 'bici'].includes(mode) || !safeText(id, 100)) return '#v=cerca';
    result.set('mode', mode);
    result.set('id', id);

    const name = source.get('name');
    const line = source.get('line');
    const branch = source.get('branch');
    const stopCode = source.get('stopCode');
    const routes = safeBusRoutes(source.get('routes'));
    if (safeText(name, 160)) result.set('name', name);
    if (safeText(line, 40)) result.set('line', line);
    if (/^\d{1,6}$/.test(branch || '')) result.set('branch', branch);
    if (mode === 'bondi' && /^[A-Za-z0-9_-]{1,80}$/.test(stopCode || '')) result.set('stopCode', stopCode);
    if (mode === 'bondi' && routes) result.set('routes', routes);
    for (const key of ['lat', 'lng']) {
      const value = Number(source.get(key));
      const limit = key === 'lat' ? 90 : 180;
      if (Number.isFinite(value) && Math.abs(value) <= limit) result.set(key, String(value));
    }
    return '#' + result.toString();
  }

  function localizedUrl(choice) {
    const language = choice === 'en' || choice === 'pt' ? choice : 'es';
    const path = language === 'en' ? '/en/' : language === 'pt' ? '/pt/' : '/';
    return path + safeLanguageHash();
  }

  function navigateLanguage(choice) {
    setLanguage(choice);
    location.assign(localizedUrl(choice));
  }

  function argentinaTimeZone() {
    try {
      return typeof Intl !== 'undefined'
        && typeof Intl.DateTimeFormat === 'function'
        && ARGENTINA_TIME_ZONE.test(new Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    } catch (error) {
      return false;
    }
  }

  function shouldOfferSpanish() {
    return locale === 'en'
      && storageGet(LANGUAGE_KEY) === null
      && storageGet(ARGENTINA_SUGGESTION_DISMISSED_KEY) !== '1'
      && argentinaTimeZone();
  }

  function showArgentinaSpanishSuggestion() {
    if (!shouldOfferSpanish() || document.querySelector('.argentina-language-suggestion')) return;
    const container = document.createElement('aside');
    container.className = 'argentina-language-suggestion';
    container.setAttribute('aria-label', 'Sugerencia de idioma');

    const change = document.createElement('button');
    change.type = 'button';
    change.className = 'argentina-language-suggestion-change';
    change.setAttribute('aria-label', 'Cambiar a español');
    change.innerHTML = '<span class="argentina-flag" aria-hidden="true"></span><span class="argentina-language-suggestion-label">Cambiar a español</span><span class="argentina-language-suggestion-short" aria-hidden="true">ES</span>';
    change.addEventListener('click', () => navigateLanguage('es'));

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'argentina-language-suggestion-dismiss';
    dismiss.setAttribute('aria-label', 'Descartar sugerencia de idioma');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => {
      try { localStorage.setItem(ARGENTINA_SUGGESTION_DISMISSED_KEY, '1'); } catch (error) {}
      container.remove();
    });

    container.append(change, dismiss);
    document.querySelector('.topbar')?.appendChild(container);
  }

  function maybeRedirectRoot() {
    if (locale !== 'es' || location.pathname !== '/' || /bot|crawler|spider|crawling/i.test(navigator.userAgent || '')) return;
    const saved = storageGet(LANGUAGE_KEY);
    const preferred = saved || (navigator.languages || [navigator.language || '']).map((item) => item.toLowerCase()).find((item) => item.startsWith('en') || item.startsWith('pt'));
    if (!preferred) return;
    const next = String(preferred).startsWith('pt') ? 'pt' : String(preferred).startsWith('en') ? 'en' : null;
    if (next) location.replace(localizedUrl(next));
  }

  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-language]');
    if (link) setLanguage(link.dataset.language);
  });
  if (locale !== 'es') {
    document.addEventListener('DOMContentLoaded', () => {
      translateElement(document.body);
      const observer = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(translateElement)));
      observer.observe(document.body, { childList: true, subtree: true });
      showArgentinaSpanishSuggestion();
    });
  }
  maybeRedirectRoot();

  window.AndenI18n = { locale, exact, text, translateElement, setLanguage, localizedUrl, navigateLanguage };
})();
