# Andén

Andén fue una prueba de concepto de Alan Daitch para consultar colectivos, trenes, subtes y bicicletas públicas en una sola interfaz. El servicio en vivo cerró el 22 de diciembre de 2026. Este repositorio queda abierto para que puedas continuarlo, mejorarlo o pedirle a tu agente de IA que trabaje con vos.

![Ícono de Andén](docs/icon.png)

## Qué incluye

- [Web y PWA](web/), con catálogos, mapas, interfaz en tres idiomas, funciones para consultas y adaptadores de fuentes.
- [iOS](Anden/), [código compartido](Shared/) y [widget](Widget/), con SwiftUI y WebKit.
- [Android](android/), con la app que abre la PWA y el widget nativo.
- [Pantalla de cierre](cierre-web/), una versión estática desplegable por separado.

## Levantar tu propia copia

1. Usá Node.js 24. Corré `npm ci`, `npm run build` y `npm test`.
2. Para probar la web con sus rutas y funciones, corré `npx vercel dev --cwd web`. Usá un proyecto de desarrollo de tu cuenta. Abrí la URL local que indique la CLI.
3. Configurá tus propias credenciales de proveedores en el servidor. El proxy de Buenos Aires usa `BA_CLIENT_ID` y `BA_CLIENT_SECRET`. Los adaptadores de OneBusAway pueden usar `OBA_API_KEY`. Las tareas periódicas se pueden programar por separado con un `CRON_SECRET` propio.
4. En iOS, ejecutá `xcodegen generate`, abrí el proyecto y configurá tu dominio, bundle ID, App Group y firma. En Android, usá JDK 17 y Android SDK 36, configurá tu dominio y regenerá Digital Asset Links con tu paquete y certificado. Los identificadores originales sirven como referencia de qué reemplazar.

La copia funciona sin conectar tus instalaciones al servicio de analítica original. Los endpoints de transporte que requieren autenticación autorizada de un proveedor pueden quedar sin datos hasta que configures una integración propia. Los catálogos y horarios incluidos son una foto del prototipo. Revisá las condiciones de cada fuente y confirmá horarios y alertas con el prestador antes de distribuir tu versión.

## Licencia

Código bajo [licencia MIT](LICENSE). Los datos, marcas y recursos de terceros conservan sus propios términos. Usá un nombre y una firma propios si distribuís una nueva app.
