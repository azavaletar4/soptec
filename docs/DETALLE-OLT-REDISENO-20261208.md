# Detalle de OLT — entrega visual local

Implementación local lista para revisión visual. Sin push, merge, despliegue, cambios de backend/SQL ni operaciones contra equipos o datos reales.

## Rama, base y verificación de continuidad

- Rama: `ui/detalle-olt-20261208`.
- Worktree: `D:/SmartRayco/.worktrees/detalle-olt-20261208`.
- Base: `9183c459ae9c047728647397e521e481d0c9c196`, punta local y remota registrada de `integration/detalle-cliente-20261206` al iniciar. No se usó el HEAD del worktree principal ni se integraron sus pendientes.
- Entrega inicial: código `beb7614`, documentación `c5f06e8`. La pasada final acotada está en el commit que contiene este informe (`git log -1 ui/detalle-olt-20261208`), sobre esos dos commits y sin cambiar de rama/worktree.
- El manifiesto público se releyó el 08/12/2026 a las 15:15 UTC y sigue declarando `9060081e2d8588ab9ebcd274805b63c95ffa09a9`. Evidencia en `evidencias/detalle-olt-20261208/base-publica.json` y `manifiesto-publico.json`. Esto verifica los artefactos públicos; no es una sesión autenticada ni una verificación de backend.
- `9183c45` conserva cliente final, sus correcciones de Claude (`7bca47b`, `9060081`), ONU aprobada (`9539251`, código `6898b0f`) y facturación Fase 39b (`7da4978` y antecedentes). Se revisaron `CLAUDE.md`, el bloque de continuidad y las implementaciones/documentaciones específicas; no se realizó auditoría general.
- La cuota/egress actual de Supabase **no se verificó**. No se presupone ni bloqueo ni recuperación. No se leyó Supabase, no se inició el backend y no se usaron secretos o archivos `.env` en la vista previa.

## Cambios de presentación e interacción

ONTs es la sección inicial. Cabecera, resumen, navegación, buscador y primeras filas caben en 1366×768. Fondo gris azulado, tarjetas blancas, acentos discretos y estados con texto.

- Cinco secciones: ONTs, Puertos PON, Telemetría, Alertas y Herramientas. Se conservan montadas con `v-show`; cambiar entre ellas no ejecuta herramientas ni repite lecturas.
- Buscador por serial, nombre de cliente, descripción y posición completa. Filtros independientes de estado, slot/puerto físico y zona propia de la ONT. Se indica el alcance sobre todos los registros cargados por el endpoint existente, que entrega un array completo. Renderizado de 25 filas por página; no se introdujo paginación de servidor.
- Filtros activos, Limpiar, contador de resultados y eliminación individual de puerto/zona. Posición, serial, cliente, zona, estado y Rx/Tx ONU son prioritarios. VLAN, modelo, alta y configuración TR-069 pueden mostrarse como columnas secundarias y siguen disponibles en la ficha aprobada.
- Acceso explícito Ver detalle; operaciones secundarias en `details/summary` nativos, utilizables con teclado. Los permisos visuales se corresponden con los roles existentes del backend; activar/desactivar/eliminar mantienen confirmación. No se modificaron reglas de autorización.
- Contexto del listado en URL: `filter` existente y `q`, `pon`, `zone`, `page`, `list`, `section`. `ont` abre la ficha ONU; Atrás vuelve al listado con sus filtros y página. `App.vue` utiliza `route.path` como key **solo para `olt-detalle`**: el `route.fullPath` global anterior desmontaba la vista con cada cambio de query, repetía lecturas y recreaba SSE. Las otras rutas conservan su identidad anterior.
- PON agrupados por slot, con identidad física y numeración operativa secundaria. Seleccionar un puerto filtra ONTs. Desglose de zonas y revisión de vínculos/discrepancias conservados. La ocupación procede de registros sincronizados. La referencia GPON heredada de 128 solo aparece para ZTE; se indica por separado que la capacidad configurada/verificada no está disponible. Otros fabricantes muestran capacidad no confirmada.
- Temperatura máxima, CPU/RAM medias y uptime reutilizan agregaciones/umbrales anteriores. Se retiraron velocímetros y decoración de actividad. Ausencia de dato es `—`; un cero real sigue siendo cero. Hay tabla por slot, valores visibles, fecha de lectura y explicación de fuentes.
- Alertas: una categoría seleccionada entre conectividad, suspensión administrativa, estado no confirmado, conectadas y sin vínculo verificado. Filtros por zona y nombre; páginas de 25. Se conservan cliente/contrato, ONT/puerto, motivo y fecha con su semántica. Historial consultable separado de las notificaciones de sesión, que siguen en memoria y se pueden descartar.
- Herramientas: consulta de puerto o escaneo completo, registro, importación, ACS y detección de autorizadas externamente. No hay ejecución al entrar en sección. Importar sigue teniendo confirmación y se aclara que lee equipos y actualiza registros de SmartRayco.
- Fechas con `America/Lima` también en nuevas, reconexión, deshabilitadas e historial de retiradas.

No se usan Rx OLT y Rx ONU como equivalentes. La tabla muestra **Rx ONU** y **Tx ONU**, de `rx_power`/`tx_power`; no se fabrica una lectura Rx OLT.

## Última pasada acotada

Se conservan estructura, cinco pestañas y estilo. No se repitió la auditoría inicial ni se volvió a consultar producción.

- **Alertas:** Ver cliente y Ver ONU tienen un contenedor con separación de 8 px y áreas independientes de al menos 36 px de alto en escritorio y 44 px en móvil. También se separan los accesos de historial y notificaciones. Foco visible; comprobados Tab, Shift+Tab, Enter para abrir ONU y Escape para volver, sin consultas adicionales.
- **Legibilidad:** contenido operativo de tabla, seriales, Rx/Tx, fechas y datos PON alrededor de 14 px con mayor contraste; auxiliares principales de 12 px. Saltos de línea para textos largos y acciones adaptables. PON conserva tarjetas, tres columnas en escritorio y una en móvil para leer los datos sin comprimirlos.
- **Catálogo PON:** “N datos ambiguos” pasa a “N ONTs con referencia de zona sin resolver”, con explicación desplegable y desglose por la clasificación existente: ausencia de zona de referencia o varias zonas de referencia. Cuando existen candidatos, se muestran sus nombres. Cada grupo abre el detalle existente filtrado. No se alteró la clasificación ni el total. Con cero pendientes se muestra el acceso neutral Ver registros del puerto; solo un conteo positivo se presenta como Revisar vínculos.
- **Cabecera:** se retiró el subtítulo repetido de cada indicador y se usa una aclaración común del resumen guardado. Ajuste moderado de espacios y altura. Medición en 1366×768: indicadores de **62,6 px**, primera fila desde **y=585,5**, **dos filas completas** y parte de la siguiente. Fecha, procedencia y estados de actualización/error siguen visibles.

Archivos de producto retocados: `src/views/olt/OltDetailView.vue`, `src/views/olt/olt-detail.css` y `src/lib/oltDetailPresentation.ts`. Laboratorio/pruebas: `scripts/tests/olt-detail-browser.mjs`, `scripts/tests/olt-detail-transport.mjs` y `src/lib/__tests__/oltDetailPresentation.test.ts`. Se actualizan los informes existentes, continuidad y evidencia. `App.vue`, router, stores, helpers de clasificación/capacidad, permisos, backend y SQL permanecen idénticos a `c5f06e8`.

## Operaciones conservadas

| Control | Operación existente |
| --- | --- |
| Actualizar ahora | `triggerFullSync`: encolar sincronización completa; sondeo de respaldo existente cada 5 s |
| Consultar solo resumen | `fetchSummary`: resumen guardado |
| Consultar telemetría guardada | `fetchHealth`: salud guardada |
| Actualizar nuevas/reconexión | Lectura de caché de no configuradas |
| Escanear ahora en nuevas/reconexión | Misma lectura con `live:true`, explícita |
| Sincronizar puerto | `syncOnts` con el slot/puerto elegido |
| Escanear todos | Sincronización completa existente |
| Importar/actualizar | `importExistingOnts`, confirmación y progreso propios |

Se añadieron bloqueos de clic repetido/solicitud en curso. El sondeo de respaldo no solapa solicitudes y termina al completar o desmontar. La carga inicial usa resultados independientes; un fallo de listado o de otra lectura no impide terminar el ciclo de vida. Un desmontaje durante la carga no abre un SSE tardío. No se añadieron temporizadores, suscripciones ni endpoints para alimentar el diseño. Stores, permisos, scheduler, comandos y backend están intactos.

## Validación y evidencia

- Typecheck: `node ../../node_modules/vue-tsc/bin/vue-tsc.js -b --pretty false` — PASS.
- Build de aplicación: `node ../../node_modules/vite/bin/vite.js build --logLevel warn` — PASS. Aviso no bloqueante de chunks mayores de 500 kB.
- Build de vista previa aislada — PASS, componentes reales de App/router/Pinia/stores/OLT/ONU.
- Unitarias focalizadas: **73/73 PASS** (`oltDetailPresentation`, `oltCapacity`, `oltConnectionStatus`, `oltAlertPresentation`); incluye el desglose de las categorías de catálogo sin reclasificar ni ocultar filas.
- Navegador Chrome: **100 comprobaciones PASS**, **34 capturas**, cero solicitudes externas. `evidencias/detalle-olt-20261208/resultado.json` contiene el listado exacto y medidas de densidad. Se comprobaron búsqueda por campos reales, filtros combinados, paginación, PON→ONTs, regreso desde ONU y contexto, estados vacíos y errores, conservación de lectura anterior, doble clic, confirmaciones canceladas, cierre/reapertura de SSE, ausencia de consultas por cambio de sección y permisos reales de ruta/UI. La pasada final añade teclado real mediante CDP, foco visible, geometría independiente de los accesos y textos largos.
- Datos: 800 ONTs sintéticas, 2 slots, 20 puertos, varias zonas, señales ausentes, suspensiones manuales, vínculos incompletos, retiradas, nuevas por autorizar, reconexión y autorización externa. Escenarios completo, antiguo, parcial, error de actualización, vacío, error de lecturas, textos largos y catálogo duplicado. Escritorio 1366×768 y móvil 390×844, sin desborde horizontal de página.
- `evidencias/detalle-olt-20261208/index.html` es la galería navegable. Las capturas móviles incluyen cabecera y listado desplazado, ONU, puertos, telemetría, alertas y herramientas.
- ONTs/PON/Alertas actualizadas: `01`, `04`, `06`, `15b`, `17`, `19`; desglose PON `04b` y `27`; textos largos `28` a `32`, incluidas las tres secciones solicitadas en móvil. Las capturas con el contorno de foco azul documentan la navegación con teclado.

Para repetir, desde este worktree:

```powershell
# Primero typecheck/build de la aplicación; dist se limpia durante el build normal.
node ../../node_modules/vue-tsc/bin/vue-tsc.js -b --pretty false
node ../../node_modules/vite/bin/vite.js build --logLevel warn

# Dejar abierto: compila sin .env y sirve exclusivamente en loopback.
node scripts/olt-detail-preview.mjs

# En otra terminal del mismo worktree:
node scripts/tests/olt-detail-browser.mjs
node --import tsx --test src/lib/__tests__/oltDetailPresentation.test.ts src/lib/__tests__/oltCapacity.test.ts src/lib/__tests__/oltConnectionStatus.test.ts src/lib/__tests__/oltAlertPresentation.test.ts
```

Vista previa: `http://127.0.0.1:5298/olt/00000000-0000-4000-8000-000000000001`.
Galería: `http://127.0.0.1:5298/revision/index.html`.
Los selectores superiores del laboratorio eligen escenario y rol. El navegador de pruebas usa además bloqueo de red externa. El transporte simula auth, fetch y WebSocket antes de cargar la aplicación. Solo admite escrituras de sincronización sintéticas; las demás escrituras se rechazan. Las confirmaciones de operaciones sobre ONTs se probaron cancelándolas.

## Archivos y límites

Código de producto: `src/views/olt/OltDetailView.vue`, `src/views/olt/olt-detail.css`, `src/lib/oltDetailPresentation.ts`, `src/App.vue`, los tres sublistados OLT y `src/components/olt/RetiredOntsPanel.vue`. Laboratorio: `scripts/olt-detail-preview.mjs`, `scripts/tests/olt-detail-{entry,transport,browser}.mjs`. Pruebas: `src/lib/__tests__/oltDetailPresentation.test.ts`. Documentación/evidencia en esta entrega y en el bloque de continuidad.

No se validó operatividad de red real, rendimiento de Supabase ni ninguna activación/registro/importación real. La ficha ONU aprobada no se editó. El modelo del equipo no existe en el contrato frontend actual y se muestra como no informado. La capacidad de cada tarjeta no se descubre; se explica la limitación heredada. Algunas tablas secundarias conservan su desplazamiento horizontal interno en móvil, con todas sus acciones disponibles.

Los hallazgos funcionales y diferencias de conteo están separados en `DETALLE-OLT-HALLAZGOS-CLAUDE-20261208.md`; no se corrigieron cambiando reglas, totales, backend ni SQL. Resultado local pendiente de aprobación visual.
