# Filtro por NAP y servicios sin NAP — Detalle OLT / Zonas (08/12/2026)

Rama `feat/olt-nap-filtro-20261208`, worktree `.worktrees/nap-filtro-20261208`,
construida sobre `fix/buscadores-foco-20261208`@`1a9eb80` (corrección de
buscadores ya desplegada en producción, candidato `7d02aec`) — la preserva
intacta. **Sin push, sin despliegue, sin migraciones aplicadas, sin
escrituras en producción ni operaciones sobre OLT/MikroTik** (alcance
autorizado para esta tarea: implementación, pruebas, documentación y
commits locales).

## Causa de la limitación actual

Antes de esta tarea, Detalle OLT filtraba por zona comercial pero no por
caja NAP, y no existía ningún listado de "servicios con zona pero sin NAP":
- `OltDetailView.vue` no cargaba `infra_elementos`/`fo_nap_puertos`, así que
  no había forma de saber a qué NAP pertenece cada ONT desde esa vista.
- `fo_nap_puertos`/`infra_elementos` solo se consultan hoy desde
  `ClientServiceDetailView.vue` (edición de "Ubicación del servicio") y
  `ZonasView.vue` (resumen de ocupación por caja NAP) — ninguna de las dos
  identifica qué **servicios con zona confirmada** todavía no tienen ninguna
  NAP ocupada, porque ambas parten de la NAP hacia el cliente, nunca al
  revés. Un servicio recién dado de alta (zona asignada, sin ONT instalada
  todavía) no aparece en ningún listado existente.

## Relaciones reutilizadas (ninguna tabla/columna nueva)

Mismo criterio exacto que `ClientServiceDetailView.vue` (`findContractNapId`,
`napOptionsAll`/`napOptions`): un contrato está "en esa NAP" si existe una
fila de `fo_nap_puertos` con ese `contract_id` y `estado='ocupado'`. Toda la
lógica nueva es client-side, pura y sobre datos ya cargados — **no hizo
falta ninguna migración**: `fo_nap_puertos`/`infra_elementos` ya traen todo
lo necesario (`contract_id`, `estado`, `infra_elemento_id`, `zone_id`,
`name`), y `service_contracts` ya tiene su propio `zone_id`/`zones` para el
listado de pendientes. Si en el futuro hiciera falta optimizar esto con un
índice o una vista materializada en Supabase (por ejemplo si la cantidad de
`fo_nap_puertos` creciera lo suficiente para que construir el índice en el
cliente fuera costoso), habría que justificarlo con datos reales de
volumen — no se vio necesario aquí.

- **`src/lib/napOccupancy.ts`** (extendido, funciones nuevas):
  - `buildContractNapIndex(napPuertosPorElemento, elementos)` — construye
    **una sola vez por carga** (no por fila) un `Map<contract_id, {infraElementoId, name, zoneId}>`.
    Identificador estable: `infra_elementos.id`, nunca el nombre — dos
    zonas pueden tener una caja NAP con el mismo nombre (probado).
  - `resolveContractNap(contractId, napByContract)` → `OntNapResolution`:
    `{status:'resolved', nap}` / `{status:'none'}` / `{status:'unavailable'}`.
    `napByContract === null` es la señal explícita de "la fuente no cargó
    todavía o falló" — **nunca** se confunde con "sin NAP" (pedido
    explícito de la tarea, cubierto por una prueba dedicada que detectó un
    bug real, ver más abajo).
  - `compareNapName(a, b)` — orden natural (`localeCompare` con
    `numeric:true`), ya verificado en sesiones previas para "PON 1, PON
    2… PON 10".

- **`src/lib/oltDetailPresentation.ts`** — `OntListFilter` ahora incluye
  `nap: string` (`''` = todas, `'none'` = sin NAP en cualquier zona, o un
  `infra_elemento_id` puntual); `filterOltOnts` es genérico sobre
  `OntRowWithNap = OltOnt & { nap: OntNapResolution }` — cada fila ya trae
  su NAP resuelta antes de filtrar (se calcula una sola vez por carga en
  `OltDetailView.vue`, no por filtro).

- **`src/lib/napPendingAssignment.ts`** (nuevo) — `findServicesWithZoneWithoutNap(contracts, napByContract)`
  trabaja sobre `service_contracts` (nunca sobre `olt_onts`), a propósito,
  para cubrir altas sin ONT instalada todavía. Devuelve:
  - `dataAvailable: false` si la fuente de NAP no cargó — nunca "0
    pendientes" indistinguible de un resultado real.
  - `services[]` — solo contratos con `zone_id`/`zones` confirmados, sin
    NAP ocupada, **y** con `client_id`/`clients` resuelto.
  - `inconsistentCount` — contratos con zona y sin NAP pero sin cliente
    verificable (dato huérfano/RLS) — contados aparte, nunca mezclados con
    `services` ni mostrados con un nombre inventado.

## Detalle OLT — filtro por caja NAP (`OltDetailView.vue`)

- `onMounted` ahora también llama `infraStore.fetchElementos()` y
  `fibra.fetchTodosNapPuertos()` (mismo `Promise.allSettled` existente);
  `napSourceLoading`/`napSourceError` distinguen "cargando" de "falló", con
  botón "Reintentar" junto al selector (que queda deshabilitado mientras
  tanto, nunca aparenta estar vacío por error).
- Nuevo filtro "Caja NAP" junto a "Zona comercial": `napOptions` se filtra
  por `zone_id` cuando hay una zona comercial seleccionada (cascada,
  mismo patrón que `ClientServiceDetailView.vue`); "Todas las NAP" y "Sin
  NAP asignada" siempre disponibles, y "Sin NAP asignada" busca en **todas**
  las zonas aunque haya una zona seleccionada (verificado: 184/184→cambia a
  más de 700 resultados al quitar el filtro de zona en el escenario de
  prueba).
- Cambiar de zona comercial limpia automáticamente una NAP seleccionada que
  ya no pertenezca a esa zona (`watch(zoneFilter, ...)`) — nunca la
  reasigna sola a otra caja.
- Cada fila muestra su NAP resuelta junto a la zona (`Norte · PON 1 - 01`),
  dentro de la misma línea existente (no se agregó una línea nueva: una
  prueba de navegador detectó que una línea adicional por fila reducía las
  filas completas visibles en 1366×768 por debajo del mínimo ya exigido —
  corregido integrando el texto en el `<span>` de zona en vez de un bloque
  nuevo).
- Antigüedad de conexión (`relativeTime(last_synced_at)`) ahora se muestra
  junto al badge de estado, en la misma línea (mismo motivo de espacio) —
  el aviso de deshabilitación administrativa sigue en su propia línea,
  separado (regla permanente: `admin_state` nunca se mezcla con el motivo
  de conexión).
- El filtro de NAP se agregó al parámetro `nap` de la URL (mismo mecanismo
  `restoringRoute` ya existente) — se conserva al abrir una ONU y volver,
  igual que zona/estado/búsqueda, sin remontar la vista ni robar el foco
  del buscador.

## Zonas — "Con zona, sin NAP" (`ZonasView.vue`)

Nueva sección en la vista existente (reutiliza la misma carga de
`catalogs.fetchZones()`/`contractsStore.fetchContracts()`/
`infraStore.fetchElementos()`/`fibra.fetchTodosNapPuertos()` que ya corría
junta vía `useAsyncAction`, sin consulta adicional): tabla con titular
(enlace a la ficha del cliente), código de servicio, dirección, zona,
estado (badge vigente/retirado-cancelado reutilizando
`COMMERCIAL_STATUS_LABEL`/`CLASS` existentes) y acceso directo a "Ubicación
del servicio" (`/clientes/{clientId}/servicios/{contractId}`, mismo flujo y
permisos ya existentes — no se tocó `ClientServiceDetailView.vue`). Filtro
Todos/Vigentes/Retirados sin ocultar nada por paginación (es una lista
completa sobre `contractsStore.contracts`, que ya se carga entera —
`readAllClientPages`). Si la fuente de NAP falla, se muestra un aviso
explícito con "Reintentar" en vez de "0 pendientes".

## Pruebas locales con datos sintéticos

**Unitarias (35 nuevas/extendidas, 664/664 de la suite completa
`src/lib/__tests__` PASS, sin regresión):**
- `napOccupancy.test.ts`: `buildContractNapIndex` (cliente con 2 servicios
  en NAP distintas, NAP con el mismo nombre en 2 zonas — nunca se confunde
  por id, residuos/puertos libres ignorados), `resolveContractNap`
  (resuelto/sin NAP/fuente no disponible), `compareNapName` (orden
  natural).
- `oltDetailPresentation.test.ts`: filtro de NAP puntual, "Sin NAP
  asignada" **nunca** incluye filas `unavailable` (bug real detectado y
  corregido — ver abajo), combinación con zona/puerto físico, "todas las
  NAP" no excluye nada.
- `napPendingAssignment.test.ts` (nuevo): servicio con zona sin ONT, con
  NAP ya ocupada, sin zona confirmada, lista de contratos vacía (nunca
  error), relación cliente inconsistente contada aparte, fuente no
  disponible (`dataAvailable:false`), vigente vs. retirado/cancelado, dos
  servicios del mismo titular en NAPs distintas evaluados por separado,
  NAP con el mismo nombre en otra zona no "resuelve" por error un contrato
  de la zona original.

**Bug real encontrado por la prueba (corregido antes de continuar):**
`filterOltOnts` con `nap:'none'` incluía filas `status:'unavailable'`
(consulta fallida) como si fueran "sin NAP" — violación directa del
requisito explícito "una consulta fallida no debe clasificarse como 'Sin
NAP'". Corregido: la condición ahora exige `status !== 'none'` en vez de
`status !== 'resolved'` para el caso `'none'`.

**Navegador (CDP real, sin `fill()`/mocks de Vue, mismo laboratorio
`scripts/olt-detail-preview.mjs` ya existente):**
- `scripts/tests/olt-detail-browser.mjs` (regresión existente, sin tocar
  su lógica): **100/100 PASS**, confirmando que el filtro nuevo no rompió
  ningún comportamiento ya probado (búsqueda, paginación, Atrás/Adelante,
  PON, alertas, roles, escritorio/móvil).
- `scripts/tests/olt-detail-transport.mjs` — extendido con un escenario
  `nap`/`nap-error` (cajas NAP sintéticas, incluida una con el mismo
  nombre en 2 zonas, y 3 contratos realmente ocupados) sin tocar los
  escenarios existentes (arrays vacíos cuando no aplica, idéntico a antes).
- `scripts/tests/olt-nap-filter-browser.mjs` (nuevo): **18/18 PASS**, 7
  capturas (`docs/evidencias/olt-nap-filtro-20261208/`) — orden natural de
  cajas NAP en una zona real, NAP con el mismo nombre en 2 zonas resuelve
  por id (nunca mezcla contratos), "Sin NAP asignada" encuentra pendientes
  en todas las zonas, filtro combinado con búsqueda/estado, filtro de NAP
  conservado al abrir una ONU y volver (sin remonte ni pérdida de foco),
  caja NAP real sin contratos da "sin resultados" (nunca error), fuente de
  NAP caída deshabilita el selector y muestra el aviso en lenguaje
  sencillo con reintento (nunca "0"/"sin NAP"), escritorio y móvil sin
  desborde horizontal.

**Actualización (continuación de la sesión, mismo día): la sección "Con
zona, sin NAP" de Zonas ya tiene su propia verificación funcional real en
navegador**, cerrando el pendiente anotado abajo. Laboratorio mínimo nuevo
(mismo patrón CDP que `olt-detail-preview.mjs`, puerto 5299 para correr en
paralelo): `scripts/zonas-pendientes-preview.mjs`,
`scripts/tests/zonas-pendientes-{entry,transport}.mjs`. Prueba
`scripts/tests/zonas-pendientes-browser.mjs`: **17/17 PASS**, 2 capturas
(`docs/evidencias/zonas-pendientes-20261208/`). Recorrido real verificado:
- Servicio con zona y sin NAP aparece sin tener ONT (CTR-DEMO-0001).
- Servicio con NAP ya asignada (CTR-DEMO-0002, puerto `fo_nap_puertos`
  ocupado en el escenario) nunca aparece entre los pendientes.
- Mismo titular con 2 servicios en zonas/NAP distintas (CTR-DEMO-0003/0004)
  — ambos listados por separado, ninguno fusionado.
- Filtro Vigentes/Retirados distingue correctamente activo/suspendido de
  cancelado, sin ocultarlo del todo (solo lo separa).
- Relación inconsistente (`clients` sin resolver) nunca aparece como fila
  con titular inventado, pero se cuenta aparte explícitamente ("1
  servicio(s)... relación inconsistente").
- Enlaces "Ubicación del servicio" y del titular apuntan exactamente al
  `clientId`/`contractId` reales de la fila (verificado por `href`, no solo
  visualmente).
- Error real de fuente NAP (`fo_nap_puertos` caído): mensaje explícito, sin
  tabla vacía ni "0 pendientes" engañoso.
- Escenario realmente vacío (sin contratos): mensaje distinto al de error
  ("no hay servicios pendientes" vs. "no se pudo cargar").
- 5 servicios del escenario se ven completos sin paginación que oculte
  ninguno; escritorio y móvil sin desborde horizontal de página (la tabla
  desborda dentro de su propio contenedor, mismo patrón ya usado por la
  tabla de zonas existente debajo).

**Ningún fallo encontrado en este recorrido — cero cambios de código desde
la última build.** No se repitió el diseño ni se amplió el alcance.

## Typecheck y build

`npx vue-tsc -p tsconfig.app.json --noEmit` limpio (cero errores) y
`npx vite build` PASS, en dos corridas (antes y después del ajuste de
altura de fila).

## Archivos

- Nuevos: `src/lib/napPendingAssignment.ts`,
  `src/lib/__tests__/napPendingAssignment.test.ts`,
  `scripts/tests/olt-nap-filter-browser.mjs`,
  `scripts/zonas-pendientes-preview.mjs`,
  `scripts/tests/zonas-pendientes-entry.mjs`,
  `scripts/tests/zonas-pendientes-transport.mjs`,
  `scripts/tests/zonas-pendientes-browser.mjs`,
  `deploy/olt-nap-filtro-20261208/consolidation-release-scope.json`
  (alcance preparado, no ejecutado).
- Modificados: `src/lib/napOccupancy.ts`, `src/lib/oltDetailPresentation.ts`,
  `src/views/olt/OltDetailView.vue`, `src/views/zonas/ZonasView.vue`,
  `src/lib/__tests__/napOccupancy.test.ts`,
  `src/lib/__tests__/oltDetailPresentation.test.ts`,
  `scripts/tests/olt-detail-transport.mjs`.

**Solo los 5 archivos de `frontendSources` (`napOccupancy.ts`,
`napPendingAssignment.ts`, `oltDetailPresentation.ts`, `OltDetailView.vue`,
`ZonasView.vue`) son código de producto real** — el resto son scripts de
laboratorio/pruebas y documentación, igual que en las releases anteriores
de esta rama de trabajo.

## No hecho a propósito (fuera de alcance de esta tarea)

Sin asignación automática por nombre/dirección/puerto, sin asignación
masiva, sin convertir NAP en campo obligatorio en ningún otro flujo — tal
como lo pedía la tarea.

## Alcance de despliegue (preparado, no verificado contra producción)

Nada desplegado todavía. Candidato preparado para aprobación: commit
**`f31f28235d2f7b5bf911db4c67568a2bcc1067a4`**, frontend-only (`git diff
--stat 1a9eb80..HEAD -- src server` confirma cero archivos de
`server/` tocados). Alcance declarado en
`deploy/olt-nap-filtro-20261208/consolidation-release-scope.json`:
`backendSources: []`, `frontendSources` con los 5 archivos de producto real
listados arriba.

`frontendAssets` queda **a propósito sin completar** (marcado
`_PENDIENTE_` en el JSON) — no se adivina aquí. Motivo concreto: `napOccupancy.ts`
es un chunk **compartido** por 8 vistas/componentes además de
`OltDetailView.vue`/`ZonasView.vue` (`ClientServiceDetailView.vue`,
`ClientDetailView.vue`, `CampoTrabajoDetailView.vue`,
`InstalacionDetailView.vue`, `ClientesMapView.vue`, `AuthorizeOnuModal.vue`)
— modificar su contenido puede renombrar por cascada de hash el chunk
compilado de cualquiera de esos consumidores aunque su código fuente no
cambie en absoluto (mismo fenómeno ya documentado para `fabc136`/
`__vite__mapDeps` en `CLAUDE.md`). Adivinar esos nombres desde un build
local de este worktree sería repetir el error ya corregido en la
"graduación del graph-transition-digest" (comparar contra el manifiesto
crudo en vez del normalizado, o contra un commit base distinto al
realmente desplegado) — el procedimiento correcto, ya establecido, es
dejar que `build` del script real los reporte vía
`HISTORICAL_ASSETS_CHANGED`/`FRONTEND_SOURCE_SCOPE_MISMATCH` contra la
imagen EN VIVO en ese momento, y completarlos recién ahí.

**Rollback:** el mismo mecanismo ya usado en toda esta familia de cambios
— `prepare` del script respalda ambas imágenes (`backend`/`frontend`)
antes de tocar nada; si `verify` falla o se detecta una regresión, se
restauran esas imágenes respaldadas (nunca "revertir el archivo local").
Como es frontend-only, el backend ni siquiera se reinicia.

**Pendiente antes de poder desplegar:** autorización expresa del
propietario en el mismo turno (igual que toda esta familia de cambios) +
ejecutar `prepare`→`build` reales contra la VM para completar
`frontendAssets` con los nombres verdaderos y confirmar que ningún otro
archivo fuera de alcance cambió.
