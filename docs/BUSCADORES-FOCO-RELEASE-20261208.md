# Buscadores pierden el foco — corrección, release y verificación

Rama `fix/buscadores-foco-20261208`, worktree
`.worktrees/buscadores-foco-20261208`, construida sobre el candidato OLT
ya publicado (`fce1d13`/`8ff2ceb`) — lo preserva intacto, no lo repite.
Hallazgo/corrección en `docs/ERRORES-CAMPO.md` (fila 2026-12-08).

## Candidato y versión previa

- **Candidato:** `7d02aec494fb944e14276424a26adfc65da746af`.
- **Versión previa (confirmada antes de tocar nada):** frontend y backend
  `8ff2ceb507e752854da696133ad12db1a538452a` (el deploy de OLT), sin avance
  desde entonces — `origin/ui/detalle-olt-20261208` seguía en `fce1d13`,
  `origin/main` sin cambios.

## Alcance — frontend-only

`deploy/buscadores-foco-20261208/consolidation-release-scope.json`:
`backendSources: []`, `frontendSources` con los 4 archivos tocados
(`src/App.vue`, `src/views/clientes/ClientesView.vue`,
`src/views/inventario/InventarioView.vue`,
`src/components/inventario/InventorySearchResults.vue`). `build` exigió
agregar `InventorySearchResults.vue_vue_type_script_setup_true_lang.js`
a `frontendAssets` (compila a su propio chunk, igual que cualquier
componente no-vista) — corregido antes de reintentar, sin relajar el
contrato.

## DESPLEGADO Y VERIFICADO EN PRODUCCIÓN (08/12/2026 ~17:21 UTC, autorizado expresamente)

`package`→`prepare`→`build`→`deploy`→`verify` del script existente, sin
omitir ningún control.

- **Respaldo:** ambas imágenes anteriores en
  `/opt/smartrayco-staging/frontend-consolidado-tr069-7d02aec-a7c17d1cc2/`
  (`backend-before.image.tar`, `frontend-before.image.tar`).
  `rollbackTested:true` antes de construir nada.
- **Build:** `reproducible:true` (doble build idéntico),
  `contractGuardValidatedReadOnly:true`, `frontendChangedAssets`:
  `ClientesView.js`, `InventarioView.js`,
  `InventorySearchResults.vue_vue_type_script_setup_true_lang.js`,
  `index.js`.
- **Deploy/verify:** `servicesChanged:["frontend"]` únicamente —
  backend/Caddy/Mongo/GenieACS con el mismo `Id`/imagen/`started` antes y
  después (confirmado también por fuera del script). Backend sigue en
  `8ff2ceb507e7`, sin recrear. `artifactsVerified:148`,
  `unauthenticatedStatus:401`, `ssidTasksSent:0`, 11 rutas (incluida
  `/olt`) con el hash de `index.html` esperado.
- **Configuración preservada:** hash del entorno efectivo del backend
  (`.Config.Env`, por variable) idéntico antes y después — confirma que
  `FINANCE_AUTO_INVOICE_CONTRACT_IDS` y el resto de variables no
  cambiaron. Sin tocar Supabase, sin tareas GenieACS, sin comandos de
  red.
- **Manifiesto público:** `commit: 7d02aec...`. Confirmado además
  descargando los chunks reales servidos: el bundle principal contiene
  literalmente `"olt-detalle","clientes","inventario"]` (el `Set` de
  `App.vue` que excluye esas rutas del remonte por `route.fullPath`) —
  evidencia directa de que el código corregido es el que se está
  sirviendo, no solo lo que dice el manifiesto.

## Verificación funcional — sesión real ya autenticada (sin pedir ni adivinar credenciales)

**Clientes** (`/clientes`, datos reales — 788 vigentes):
- Un solo clic en el buscador + escritura real carácter por carácter
  ("D","o","r","is") sin volver a hacer clic entre letras — cada
  pulsación llegó al campo, filtró correctamente hasta "Doris Quispe
  Leyva", foco visible (anillo azul) en todo momento.
- Backspace x2 + seguir escribiendo sin reclic ("Dor"→"Dorra").
- Edición en medio del texto: flechas izquierda + inserción → "DorXra"
  en la posición correcta del cursor, foco conservado, "0 resultados"
  mostrado correctamente ("Sin resultados para ese filtro/búsqueda").
- Recuperación: seleccionar todo + reescribir "Doris" → vuelve a filtrar
  bien.
- Cambiar el filtro "Estado" a "Activo" sin perder la búsqueda "Doris"
  (sin remonte).
- Abrir la ficha de "Doris Quispe Leyva" y volver con "← Volver a
  clientes": la lista se restaura con `q=Doris&status=active` intactos.
- Pasar a otro control (clic en el select "Servicios") sin que el
  buscador recupere el foco solo, incluso después de que el debounce de
  300 ms terminó de escribir la URL.
- Cero errores de consola en todo el recorrido.

**Inventario** (`/inventario`, datos reales — 91 ítems):
- Escritura real carácter por carácter ("O","N") sin reclic — búsqueda
  remota real devolvió productos reales (ASKEY WIFI 6, HUAWEI EG8145V5,
  etc.), foco conservado.
- Backspace + seguir escribiendo ("ON"→"Otros") sin reclic, "Sin
  coincidencias" mostrado correctamente con paginación visible.
- Tab mueve el foco fuera del buscador (al icono de notificaciones) sin
  que vuelva solo.
- Cero errores de consola.

**Nota sobre Atrás/Adelante "puro" (mismo resultado que en el laboratorio
local):** como `syncFiltersToUrl`/el watcher de búsqueda usan siempre
`router.replace` (nunca crean una entrada de historial por cada tecla, a
propósito, para no llenar el historial), un `history.back()` inmediato
después de solo escribir no tiene a dónde volver dentro de la app — eso
es el diseño existente, no una regresión. El escenario real de
"Atrás/Adelante" que sí importa (abrir una ficha y volver) se verificó
explícitamente arriba y funciona.

**No se hizo ninguna escritura de datos de negocio** — ningún clic en
Editar/Eliminar/Guardar/Nuevo cliente/Nuevo producto; solo navegación y
búsquedas de lectura.

## Rollback

No fue necesario — todo pasó limpio. Procedimiento disponible, igual que
en el release de OLT: restaurar `frontend-before.image.tar` del `stage`
de `prepare` (`docker load` + `docker compose up -d --no-build` con esa
imagen), nunca "revertir el commit y reconstruir". El backend no se tocó
en este release, así que un rollback solo afecta al contenedor
`frontend`.

## Limitaciones reales

- `scripts/tests/clientes-lifecycle-browser.mjs` (prueba existente, no
  tocada) sigue fallando igual contra esta base que antes del fix
  (confirmado con `git stash` comparando antes/después) — drift
  preexistente del fixture de esa prueba contra el texto real de la
  vista, no causado ni resuelto por este cambio. No se investigó más a
  fondo por estar fuera de alcance.
- El escenario "Atrás/Adelante" probado en producción fue el de
  abrir/cerrar una ficha (el real y documentado desde antes); el caso de
  "Atrás" sin salir de la lista se verificó en el laboratorio local
  (`search-focus-browser.mjs`, con un `router.push` explícito simulando
  una navegación externa) porque `replace` no genera una entrada de
  historial propia por diseño.
