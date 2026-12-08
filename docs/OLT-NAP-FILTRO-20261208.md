# Filtro por NAP y servicios sin NAP — Detalle OLT / Zonas (08/12/2026)

Rama `feat/olt-nap-filtro-20261208`, worktree `.worktrees/nap-filtro-20261208`,
construida sobre `fix/buscadores-foco-20261208`@`1a9eb80` (corrección de
buscadores ya desplegada en producción, candidato `7d02aec`) — la preserva
intacta.

**DESPLEGADO Y VERIFICADO EN PRODUCCIÓN (08/12/2026 ~19:59 UTC, autorizado
expresamente).** Candidato final: **`66bc0a0ca0a2e75e2c7aa46181ef843a1bc427ed`**.
Ver sección "Despliegue real" al final de este documento para el detalle
completo (cadena de 3 despliegues, 2 hallazgos reales corregidos en el
camino, verificación funcional con sesión real, respaldo y rollback).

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

## Despliegue real (08/12/2026, autorizado expresamente)

**Estado previo verificado antes de tocar nada:** `git fetch origin` +
`git ls-remote` confirmaron `fix/buscadores-foco-20261208` remoto en
`1a9eb80` (idéntico a la base local, sin avances perdidos) y `main` remoto
sin cambios (`b3c4b2ff`). En la VM: frontend corriendo
`smartrayco-frontend-consolidado:7d02aec494fb` (búsqueda sin pérdida de
foco) y backend `smartrayco-backend-wifitrial:8ff2ceb507e7` (corrección
OLT), exactamente lo documentado — nada que preservar que no estuviera ya
contemplado. El checkout git de `/opt/smartrayco` estaba desactualizado
respecto a `main` (normal: ese checkout no participa en el build de las
imágenes Docker, que se arma por `git archive` local + `scp`, nunca por
`git pull` en la VM) y tenía un cambio local sin commitear en
`deploy/Caddyfile` (una propuesta de otro trabajo, marcada
"PROPOSED ONLY"/"PROPOSAL ONLY" en el propio diff, agregando hosts para
`rayco-tv`) — **no relacionado con esta tarea, no tocado, no descartado**;
el mecanismo de build de este script nunca lee ni escribe ese archivo.

**Tres despliegues en cadena, cada uno con `prepare`→`build`→`deploy`→`verify`
reales (sin omitir controles) y origen de `frontendAssets` obtenido del
propio `build` contra la imagen EN VIVO en cada momento — nunca adivinado:**

1. **`edbdd3d1a4a34c59ed04f25801ff548cd001b1f0`** (candidato original, filtro
   NAP completo + listado de Zonas). `frontendSources` tuvo que ampliarse
   con los 3 archivos de prueba (`napOccupancy.test.ts`,
   `napPendingAssignment.test.ts`, `oltDetailPresentation.test.ts`) porque
   el contrato exige declarar *cualquier* archivo bajo `src/` que cambie,
   no solo los que Vite empaqueta. `build` real reportó
   `frontendAssets` exactos: `OltDetailView.css`, `OltDetailView.js`,
   `ZonasView.js`, `index.js` y `napOccupancy.js` (cascada de hash
   esperada: `napOccupancy.ts` es un chunk compartido por 8
   vistas/componentes más — `ClientServiceDetailView.vue`,
   `ClientDetailView.vue`, `CampoTrabajoDetailView.vue`,
   `InstalacionDetailView.vue`, `ClientesMapView.vue`,
   `AuthorizeOnuModal.vue` — pero solo esos 5 archivos cambiaron
   realmente, confirmado por `build`). Desplegado y verificado:
   `artifactsVerified:148`, `servicesChanged:["frontend"]`,
   `unauthenticatedStatus:401`, `ssidTasksSent:0`. Respaldo:
   `/opt/smartrayco-staging/frontend-consolidado-tr069-edbdd3d-4576dd85fd/{backend,frontend}-before.image.tar`
   (restaura al estado previo a esta tarea: frontend `7d02aec`, backend
   `8ff2ceb`).

2. **Hallazgo real #1, corregido en el camino — `02d1817361fd387ece9f23bfe91dbafedcea3f3e`:**
   verificando en producción, el enlace "Ubicación del servicio" de Zonas
   abría el contrato correcto pero en la pestaña "Resumen", no en
   "Ubicación" (la pestaña ya soporta `?tab=ubicacion`, solo faltaba
   pasarlo desde el enlace de Zonas). Un clic de más, ningún dato
   incorrecto. Corregido en `src/views/zonas/ZonasView.vue` (una línea),
   17/17 PASS en el laboratorio de Zonas con el `href` verificado
   incluyendo `?tab=ubicacion`. Alcance de este segundo despliegue:
   únicamente `ZonasView.vue` → `assets/ZonasView.js` (sin cascada, porque
   no se tocó ningún chunk compartido). Desplegado y verificado igual que
   el anterior. Respaldo:
   `/opt/smartrayco-staging/frontend-consolidado-tr069-02d1817-1278120a81/frontend-before.image.tar`
   (restaura al paso 1, `edbdd3d`).

3. **Hallazgo real #2, corregido en el camino — `66bc0a0ca0a2e75e2c7aa46181ef843a1bc427ed`:**
   verificando un enlace directo (carga en frío, no navegación SPA) con
   `?zone=...&nap=...` ya en la URL, el filtro de NAP se perdía: el
   `watch(zoneFilter, ...)` que limpia una NAP "incompatible" al cambiar de
   zona se disparaba antes de que `napOptionsAll` terminara de cargar
   (`infraStore`/`fibra` seguían en vuelo) y, al no encontrar todavía esa
   NAP, la trataba como incompatible y la borraba — perdiendo el filtro
   que el enlace pedía. **Esta carrera nunca se manifestaba en las pruebas
   anteriores** porque todas cambiaban el filtro vía UI con los datos ya
   cargados, nunca cargando ambos parámetros juntos desde cero — exactamente
   el tipo de caso que esta verificación en producción estaba pensada para
   encontrar. Corregido ignorando esa limpieza mientras
   `napSourceLoading` sigue en `true`. Prueba de regresión agregada
   (enlace directo con zona+NAP juntos desde la primera carga): 20/20 PASS,
   100/100 sin regresión en el laboratorio existente, 664/664 de la suite
   completa. Alcance: `OltDetailView.vue` → `assets/OltDetailView.js` +
   `assets/OltDetailView.css` (el CSS cambió de hash por el mismo archivo
   `.vue`, sin cambio de estilos). Desplegado y verificado. Respaldo:
   `/opt/smartrayco-staging/frontend-consolidado-tr069-66bc0a0-de8f226c1b/frontend-before.image.tar`
   (restaura al paso 2, `02d1817`).

**Candidato final en producción:** `66bc0a0ca0a2e75e2c7aa46181ef843a1bc427ed`.
Backend, Caddy, Mongo y GenieACS confirmados sin tocar en los 3 pasos
(mismo `Id` de contenedor y mismo `started` antes y después de cada uno).
Ninguna migración, ninguna variable de entorno, ningún permiso, cero
tareas a GenieACS (`ssidTasksSent:0` en los 3).

**Verificación funcional con sesión real ya autenticada en el navegador**
(sin pedir ni adivinar credenciales), datos reales de producción:
- Detalle OLT (`RAYCO ZTE C 300`, 804 ONTs reales): cascada zona→NAP
  funcionando (zona "PON 1 - AO" ofrece sus ~15 cajas NAP reales); filtro
  por una NAP puntual (`NAP - AO - 13`) trae exactamente sus 3 ONTs reales;
  "Sin NAP asignada" dentro de una zona (2 resultados) y entre todas las
  zonas (14 resultados, varias zonas) correcto y distinto; estado de
  conexión ("En línea · hace 21 min", "Sin conexión · hace 5 h") separado
  en su propia línea de "Administrativamente deshabilitada"; filtros
  conservados al abrir una ONU real y volver; enlace directo con
  zona+NAP en la URL conservado tras el hallazgo #2 corregido.
- Zonas: "Con zona, sin NAP" lista 15 servicios reales, vigente/cancelado
  distinguidos, "Pendiente de vincular" para direcciones sin dato (nunca
  inventado); enlace "Ubicación del servicio" abre el contrato correcto en
  su pestaña Ubicación (confirmado tras el hallazgo #1: Zona/NAP reales
  del formulario coinciden con lo mostrado en Zonas) **sin guardar nada**
  (navegación posterior sin bloqueo ni diálogo de cambios sin guardar).
- Buscadores de Clientes (790 clientes reales) e Inventario (90 ítems
  reales): se escribió una palabra completa en cada uno y
  `document.activeElement` se verificó programáticamente — el campo de
  búsqueda sigue siendo el elemento enfocado después de que la lista se
  re-renderizó, confirmando que la corrección de foco ya desplegada sigue
  intacta.
- Versión y assets: `/release-manifest.json` público confirmó
  `commit: 66bc0a0...` y el hash real de `OltDetailView-t-8iP4nG.js`
  coincide con el artefacto realmente servido (`Network` del navegador).
  Cero errores nuevos de consola en cargas limpias; un único mensaje
  transitorio ("Error en la conexión de eventos de la OLT: network error")
  apareció una vez durante navegaciones muy rápidas consecutivas de esta
  misma verificación (abrir/cerrar la conexión SSE de telemetría en vivo
  repetidamente) — no se repitió en una carga limpia posterior y no está
  relacionado con el código tocado en esta tarea (`connectOltEvents` en
  `oltStore` no se modificó).

**Limitación real encontrada, no corregida a propósito (fuera del alcance
pedido — "corrige únicamente los fallos", esto no es un fallo):** en la
zona real "PON 1 - AO", los nombres de caja NAP tienen dos convenciones de
espaciado inconsistentes en los datos ya existentes (`"NAP - AO - 08"` con
espacio antes del número vs. `"NAP - AO -03"` sin espacio) — el orden
natural (`compareNapName`, ya probado con nombres consistentes) agrupa
primero las de un formato y después las del otro en vez de intercalar
1,2,3...16 de corrido. No es un error de la función de orden: con nombres
formateados de manera consistente SÍ ordena 1,2,3...10 correctamente (caso
cubierto por las pruebas unitarias y por el laboratorio de navegador). Es
una inconsistencia real y preexistente en cómo se nombraron esas cajas NAP
hace tiempo — normalizarla (en los datos o en la comparación) es una
mejora de alcance distinto, no incluida en esta tarea.

**Rollback disponible y probado (`rollbackTested:true` en los 3
`prepare`):** restaurar la imagen `frontend-before.image.tar` del paso que
se quiera deshacer (comando `docker load` + recrear el contenedor con esa
imagen, mismo procedimiento ya usado en todas las releases anteriores de
esta familia). Para deshacer **todo** el filtro de NAP de una vez, usar el
respaldo del paso 1 (`.../frontend-consolidado-tr069-edbdd3d-4576dd85fd/`),
que restaura el frontend exactamente a `7d02aec` (búsqueda sin pérdida de
foco, sin el filtro de NAP). El backend nunca cambió en ningún paso, así
que un rollback de frontend no requiere tocarlo ni reiniciarlo.
