# Auditoría del countdown Android

Fecha: 2026-09-28.

Tarjeta: <https://trello.com/c/hIwZJkJO/149>.

Base auditada: `56562f54f98e300f33cd53005481ffac5da1ee94`.

## Resultado

No encontramos un contador nativo que avance después de cero.
Android abre `anden.app` mediante Trusted Web Activity, abreviada TWA.
No cambiamos comportamiento, recursos visuales ni versiones.
Agregamos pruebas del comportamiento existente y esta evidencia.

## Inventario

| Superficie | Evidencia | Resultado |
| --- | --- | --- |
| Widget Android | `app/src/main/AndroidManifest.xml`, recursos y fuentes | Sin proveedor AppWidget ni Glance |
| Contador nativo | Tres clases Java bajo `app/src/twa/java` | Sin Chronometer, CountDownTimer ni RemoteViews |
| Notificaciones | `DelegationService` declarado en el manifiesto | Delegación al navegador; sin contador propio |
| Push web | `../web/sw.js` | Sin manejador push ni llamada showNotification |
| ETA del mapa | `liveMapAdjustedEtaSeconds` en `../web/app.js` | Resta tiempo transcurrido y limita el resultado a cero |
| Etiquetas ETA | `etaText`, `overviewEtaText` | Cero muestra “ahora”; nunca minutos transcurridos |
| Actualización de llegadas | `../web/arrival-refresh.mjs` | Refresco periódico, pausa oculta y recuperación al volver |

Las fuentes inspeccionadas pertenecen al repositorio, no al APK instalado desde Play.
La web puede cambiar independientemente del paquete Android.
Esta auditoría no demuestra frescura de datos ni llegada efectiva del vehículo.
Tampoco confirma comportamiento del navegador mediante pruebas físicas.

## Reproducción específica

Ejecutar desde la raíz:

```sh
node --test tests/android-countdown-audit.test.mjs tests/arrival-refresh.test.mjs tests/bus-live-map.test.mjs
```

Resultado: 19 pruebas aprobadas.

Las pruebas nuevas ejecutan funciones extraídas del código productivo, sin duplicar su lógica.
Una ETA inicial de 60 segundos produce esta secuencia:

| Tiempo transcurrido | ETA |
| --- | --- |
| 0 segundos | 60 |
| 59 segundos | 1 |
| 60 segundos | 0 |
| 61 segundos | 0 |
| 120 segundos | 0 |
| 3600 segundos | 0 |

También verificamos datos ausentes, observaciones futuras y etiquetas en español, inglés y portugués.

## Validación y reversión

`npm ci`: aprobado, sin vulnerabilidades reportadas.
`npm run build`: aprobado; genera el sitemap requerido por las pruebas.
`npm test`, con Node 24.21.0: 511 pruebas aprobadas.
`npm run check:docs`: aprobado.
`node scripts/check-versioned-secrets.mjs`: aprobado.
`npm run check:android`: aprobado.

Android: `assembleDebug`, `testDebugUnitTest`, `lintRelease` y `bundleRelease` aprobados.
Gradle informó `BUILD SUCCESSFUL`; las tres pruebas unitarias Android pasaron.
El manifiesto del APK generado no contiene registros `APPWIDGET`.
Los receivers agregados corresponden a medición y ProfileInstaller, no a widgets.

Artefactos locales:

| Archivo | SHA-256 |
| --- | --- |
| `app/build/outputs/apk/debug/app-debug.apk` | `eacb4708a1436c0854ac172226b657bd297c31740457ee924673ea3597b40743` |
| `app/build/outputs/bundle/release/app-release.aab` | `988f84b3971836fa6ce90734f80c6d6dbe69958c144dce4b663e78e760a743d0` |

No verificamos publicación, firma productiva ni instalación física.

La ejecución inicial sin build encontró archivos SEO generados ausentes.
La ejecución posterior al build pasó completa.

## Verificación externa pendiente

PR privado: <https://github.com/alandaitch/anden-internal/pull/124>.
GitHub Actions no inició por una restricción de uso de la cuenta.
Evidencia: <https://github.com/alandaitch/anden-internal/actions/runs/36424685726>.
El PR permanece en borrador hasta completar esa verificación externa.

CI exige preview incluso cuando solamente cambian pruebas y documentación.
La versión 1.3.3 corrigió las expectativas desactualizadas del contrato Android.

Los registros locales quedan bajo `build/audit-countdown/`, excluido de Git.
No corresponde preview visual: solamente cambiaron pruebas y documentación privada.
No hubo despliegue ni cambios en producción.
Rollback: revertir el commit de auditoría elimina pruebas y documentación agregadas.
