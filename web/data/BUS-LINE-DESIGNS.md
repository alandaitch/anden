# Catálogo cromático de colectivos

`web/bus-line-designs.js` expone `window.AndenBusDesigns.get(line, {region, routeId})` sincrónicamente.
Devuelve `body`, `ink`, `accent`, `third`, `source` y `confidence`.
El bundle contiene sólo estilos y alias necesarios; mide aproximadamente 56 KB.

## Extracción reproducible

`python3 web/scripts/fetch-bus-line-photos.py` descarga imágenes a `/tmp/anden-bus-color-photo-catalog`.
El fetcher limita concurrencia a tres, timeout a ocho segundos y descarga total a 60 MB.
`python3 web/scripts/extract-bus-line-photo-palettes.py --images /tmp/anden-bus-color-photo-catalog` genera estimaciones JSON.
`node web/scripts/build-bus-line-designs.mjs` regenera bundle y cobertura regional.
Las fotos permanecen fuera del repositorio y nunca se descargan en runtime.

La extracción usa un recorte central e inferior del vehículo y agrupa colores dominantes.
Filtra ventanas oscuras y adornos celestes claros, conservando tonos crema, grises y blancos.
Los estilos fotográficos llevan `confidence: photo-estimate`; no representan códigos oficiales de pintura.
Las diez paletas AMBA aprobadas prevalecen sobre cualquier estimación automática.

## Cobertura fotográfica AMBA

El catálogo actual contiene 314 números base distintos.
TuColectivo devolvió 138 imágenes únicas, sin grupos duplicados por SHA-256.
Diez conservan la paleta aprobada y 121 tienen estimación automática.
La cobertura con color llega a 131 de 314 números, aproximadamente 42 por ciento.
Faltan imágenes para 176 números; siete fotografías resultaron ambiguas.
Los 183 casos sin estilo cromático usan fallback neutro.
Las 176 imágenes ausentes respondieron HTTP 404; las otras siete tienen evidencia ambigua.

La descarga de 128 archivos nuevos consumió 10,299,730 bytes, bajo el límite de 60 MB.
Una muestra determinista de 24 paletas se inspeccionó visualmente y generó ajustes al filtro de ventanas.
El resumen completo de números y hashes está en `bus-line-designs-photo-estimates.json`.

## Cobertura regional

AMBA inventaría 2.374 variantes actuales y 2.022 variantes GTFS históricas de 2019.
Bariloche incluye 73 rutas publicadas en Cuándo SUBO.
Rosario incluye 53 líneas de Movilidad Rosario.
Puerto Madryn incluye seis líneas municipales.

Rosario reutiliza colores diferenciados existentes en su catálogo.
Los colores genéricos de Puerto Madryn no se presentan como evidencia cromática.
Cada diseño contrasta su tinta con el fondo a 4.5:1 o más.
Una localidad nunca hereda la paleta AMBA con el mismo número.
