# Registro regional de transporte

Este directorio activa el SEO regional durante cada build.

El generador descubre solamente archivos `*.region.json`.

Un manifest con `status: draft` nunca genera URLs.

Un manifest con `status: published` debe superar todos los contratos.

## Archivos

- `schema.v1.json`: contrato del manifest.
- `schema.catalog.v1.json`: contrato del catálogo normalizado.
- `amba.region.json`: adaptador de los catálogos actuales.
- `<region>.region.json`: manifest de cada nueva región.
- `<region>.transport.json`: datos normalizados de esa región.

## Regla principal

Los datos del transporte definen nombres, operadores, disponibilidad y fuentes.

Las plantillas generan títulos, descripciones y páginas automáticamente.

No agregues condiciones regionales al generador.

Usá el adaptador `normalized-v1` para toda región nueva.

El procedimiento completo vive en [Agregar una región](../../../docs/runbooks/agregar-region-transporte.md).
