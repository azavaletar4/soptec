# "Ver contrato" / "Ver ficha del cliente" sin navegar — ficha de ONU (09/12/2026)

## Reporte original

El propietario reportó, con una captura real: al abrir la ficha de la ONU
`MSTC8CC69954` (posición `1/2/1:3`, OLT `RAYCO ZTE C 300`, cliente
Roberto Aredo Carmona, `CTR-2026-00005`) y hacer clic en **"Ver contrato"**,
no pasaba nada visible.

## Reproducción

Reproducido en vivo en `panel.rayconetworks.com` antes de tocar código,
usando `claude-in-chrome` sobre la sesión ya autenticada del propietario:
al hacer clic tanto en "Ver contrato" como en "Ver ficha del cliente", el
modal de la ONU se cerraba (la URL perdía `?ont=...`) pero la navegación a
`/clientes/:id` o `/clientes/:id/servicios/:contractId` nunca ocurría — el
usuario quedaba en la misma página de la OLT.

## Causa raíz

`src/views/olt/OntDetailModal.vue` tenía, en los dos enlaces:

```html
<RouterLink :to="{...}" @click="emit('close')">...</RouterLink>
```

`emit('close')` dispara `closeOntDetail()` en `OltDetailView.vue`
(`src/views/olt/OltDetailView.vue`), que hace `router.replace({ query })`
para quitar `?ont=` de la URL — es decir, una navegación. Al hacer clic se
disparaban **dos navegaciones a la vez**: el `router.push` propio del
`RouterLink` (ir al contrato/cliente) y el `router.replace` del cierre del
modal (misma ruta, sin el query). Vue Router cancela la navegación anterior
en favor de la más reciente — el `replace` ganaba la carrera y el usuario
nunca llegaba al contrato.

## Corrección

Se quitó `@click="emit('close')"` de ambos enlaces. No hace falta cerrar el
modal a mano: navegar a `/clientes/:id` o
`/clientes/:id/servicios/:contractId` desmonta toda `OltDetailView.vue`
(modal incluido), que es exactamente lo que hacía antes el `close` de forma
redundante y, en este caso, contraproducente.

Diff real (`src/views/olt/OntDetailModal.vue`):

```diff
-<RouterLink :to="{ name: 'cliente-detalle', params: { id: linkedClient.id } }" @click="emit('close')">Ver ficha del cliente <span aria-hidden="true">↗</span></RouterLink>
-<RouterLink v-if="linkedContract" :to="{ name: 'cliente-servicio-detalle', params: { id: linkedClient.id, contractId: linkedContract.id } }" @click="emit('close')">Ver contrato <span aria-hidden="true">↗</span></RouterLink>
+<RouterLink :to="{ name: 'cliente-detalle', params: { id: linkedClient.id } }">Ver ficha del cliente <span aria-hidden="true">↗</span></RouterLink>
+<RouterLink v-if="linkedContract" :to="{ name: 'cliente-servicio-detalle', params: { id: linkedClient.id, contractId: linkedContract.id } }">Ver contrato <span aria-hidden="true">↗</span></RouterLink>
```

## Rama / worktrees

- Rama: `fix/olt-ont-detail-links-sin-navegar-20261209`.
- Worktree de código: `.worktrees/fix-ont-ver-contrato-20261209`, commit
  `692a1c1` sobre `feat/olt-nap-filtro-20261208`@`66bc0a0` (exactamente el
  commit que corría en producción al momento de construir, reverificado
  sin deriva por SSH antes de tocar nada).
- Worktree de release: `.worktrees/release-ont-ver-contrato-20261209`,
  pinneado en `66bc0a0` + cherry-pick de `692a1c1` → commit final
  `61cd82d3787244182741d690c95edb1e7f4e460c`.

## Validación

- `vue-tsc -p tsconfig.app.json --noEmit`: limpio.
- `scripts/frontend-release-build.mjs --export-snapshot`: exportó
  `release-source.json` sobre el worktree limpio (399 archivos fuente).
- Build real con el `deploy/Dockerfile.frontend` de producción (Docker
  Desktop local, arquitectura `x86_64 linux`, igual a la VM), con los
  mismos `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` que producción
  (confirmado por hash SHA-256 contra el `configurationHashes` público del
  `/release-manifest.json` en vivo, sin exponer ningún valor) y
  `VITE_MATERIAL_CUSTODY_LIVE_SINCE=""` (también confirmado por hash contra
  el mismo manifiesto — sigue sin activarse, no se adelantó esa fase).
- Comparación `release-manifest.json` candidato vs. el servido en vivo:
  `sourceFiles` difiere en exactamente 1 ruta (`OntDetailModal.vue`), sin
  archivos agregados ni eliminados. Los ~100 `assets/*.js` con nombre
  distinto son la cascada esperada del hash de contenido de Vite
  (`__vite__mapDeps` del chunk compartido) — mismo mecanismo ya
  documentado para `fabc136`/`f87aeef` (ver `ESTADO_DESARROLLO.md`,
  sección TR-069 WiFi 28/10/2026): el chunk de la vista modificada cambia
  de hash y ese nombre se propaga a todo lo que lo importa, sin que su
  lógica cambie.
- Imagen construida localmente y transferida a la VM con
  `docker save | ssh ... docker load`; `Image Id` idéntico en ambos lados
  (`sha256:f4c734428b50be4ecc8fc6401f2e532f157c25528b1fcb3fabb983e7874f8d6f`).

## Despliegue

No se usó `scripts/frontend-consolidation-release.cjs`: su
`deploy/consolidation-release-scope.json` tenía cargado el alcance de la
fase de facturación en curso (otro trabajo, sin desplegar) y tocarlo habría
mezclado fases. En su lugar, mismo patrón manual ya usado en despliegues
puntuales previos (cola offline 23/11, InvalidBlob 24/11):

1. Se creó `/opt/smartrayco-staging/frontend-ont-ver-contrato-20261209/release.override.json`:
   ```json
   {"services": {"frontend": {"image": "smartrayco-frontend-consolidado:61cd82d378724418"}}}
   ```
2. Se ejecutó, desde `/opt/smartrayco`:
   ```
   docker compose -f docker-compose.onprem.yml \
     -f <...8 overrides previos, en orden, terminando en ".../frontend-consolidado-tr069-66bc0a0-de8f226c1b/release.override.json"...> \
     -f /opt/smartrayco-staging/frontend-ont-ver-contrato-20261209/release.override.json \
     -p smartrayco up -d --no-deps --no-build --pull never frontend
   ```
   Solo el contenedor `frontend` se recreó. `--no-deps` confirma que
   backend/Caddy/Mongo/GenieACS no se tocaron (mismo `Up` de antes).
3. Imagen anterior `smartrayco-frontend-consolidado:66bc0a0ca0a2` queda
   intacta en el host (no se borró ninguna imagen) — rollback es reaplicar
   el mismo comando con su propio override ya existente
   (`.../frontend-consolidado-tr069-66bc0a0-de8f226c1b/release.override.json`
   en vez del nuevo). No fue necesario.

## Verificación

- `docker ps`: `smartrayco-frontend-1` corriendo con la imagen nueva.
- Rutas `/`, `/olt`, `/clientes`, `/dashboard`, `/login` → HTTP 200.
- `/release-manifest.json` público: `commit` = `61cd82d...`.
- Verificación funcional real (sesión ya autenticada del propietario, sin
  pedir ni adivinar credenciales): reproducido el caso exacto reportado
  (ONU `MSTC8CC69954` / Roberto Aredo Carmona) **antes** del despliegue —
  confirmado el fallo — y **después** del despliegue — "Ver contrato" ya
  navega a `/clientes/<id>/servicios/<contractId>` y carga el detalle de
  servicio de Roberto Aredo Carmona.

Sin SQL/migraciones, sin tareas a GenieACS, sin comandos reales sobre
OLT/MikroTik.

## Pendiente

Publicar la rama `fix/olt-ont-detail-links-sin-navegar-20261209` en
GitHub (push normal, sin force ni merge a `main`) — no autorizado todavía
en esta sesión.
