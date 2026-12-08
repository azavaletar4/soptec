# Detalle de OLT — alcance de release y procedimiento de despliegue/rollback

Continuación de `docs/DETALLE-OLT-REDISENO-20261208.md` y
`docs/DETALLE-OLT-HALLAZGOS-CLAUDE-20261208.md`. Este documento cubre
exclusivamente lo nuevo de esta pasada: la corrección del hallazgo #3 de
Codex (backend) y el alcance de un eventual despliegue. No repite la
evidencia visual ya entregada.

## Qué cambia frente a la pasada anterior

Hasta el commit `2ed8768` el alcance era **frontend-only**
(`backendSources: []`). A partir de `413dc8a`/`befc378` el alcance real
incluye **un archivo de backend puntual**: `server/src/routes/olt.ts`
(dos endpoints, `GET /:id/summary` y `GET /:id/health`). Cualquier release
de esta rama **debe declarar ambos lados** — tratarlo como frontend-only
desplegaría el frontend nuevo contra un backend que sigue devolviendo
ceros/estado-sano ante un fallo real de Supabase.

## Candidato final

- Rama: `ui/detalle-olt-20261208`.
- Commit final: `befc378` (sobre `413dc8a`, sobre `2ed8768`).
- Working tree limpio, sin pendientes de commitear.
- Alcance declarado: `deploy/detalle-olt-20261208/consolidation-release-scope.json`
  (`backendSources: ["server/src/routes/olt.ts"]`,
  `frontendSources`: las 8 rutas de producto ya documentadas).

## Qué preservar (configuración y servicios)

Esta corrección **no agrega variables de entorno, migraciones, tablas ni
cambia ninguna regla/umbral existente** — es exclusivamente manejo de
errores en dos lecturas que ya existían. Por lo tanto, el `prepare`/`build`
de un release real debe confirmar (mismo criterio que `probe()` del script
existente, ya usado en los releases anteriores de esta rama):

1. El hash del entorno efectivo del backend (incluye
   `FINANCE_AUTO_INVOICE_CONTRACT_IDS` y cualquier otra variable ya en
   `.env` de producción) **no cambia** entre la imagen anterior y la nueva.
2. Caddy, Mongo y GenieACS conservan el mismo `Id` de contenedor y el mismo
   `started` — este release no los toca.
3. Los schedulers (`olt-sync-scheduler`, `debt-hold-scheduler`,
   `tr069-scheduler`, etc.) siguen arrancando igual — el cambio está
   aislado a dos rutas HTTP, ningún scheduler llama a `/:id/summary` ni
   `/:id/health` directamente.

## Respaldo y rollback (de los artefactos desplegados, no de un archivo local)

**Revertir `server/src/routes/olt.ts` en el working tree NO es un
procedimiento de rollback de producción** — la producción corre una
*imagen* construida, no el archivo fuente. El procedimiento real, igual
al ya usado en los releases anteriores de esta rama
(`docs/TR069-HOSTS-VITE-VERIFICADOR-CORREGIDO-20261028.md`, detalle de
cliente `06/12`):

1. `prepare` del script `scripts/frontend-consolidation-release.cjs`
   contra la VM: respalda **ambas imágenes en vivo en ese momento**
   (backend y frontend, como tarball — `backend-before.image.tar` /
   `frontend-before.image.tar`, bajo `/opt/smartrayco-staging/...`) y dejar
   `rollbackTested:true` antes de construir nada. Esto es obligatorio aquí
   porque, a diferencia de los releases anteriores de esta rama
   (frontend-only), ahora también se reconstruye el backend.
2. `build`: compilar ambos lados declarados en el `consolidation-release-scope.json`
   de esta carpeta. El frontend probablemente dispare el mismo efecto
   cascada de renombrado de chunks por hash ya documentado el 06/12
   (`frontendAssets` puede crecer más allá de los 4 archivos heredados
   anotados en el scope) — **no asumir la lista actual como definitiva**,
   reconfirmarla con el `build` real.
3. `deploy`: recrear backend y frontend con las imágenes nuevas.
4. `verify`: además de las 11 rutas/`401`/`ssidTasksSent:0` habituales,
   confirmar explícitamente `GET /:id/summary` y `/:id/health` reales
   (OLT de prueba, no un cliente real) devuelven 200 con datos, para
   descartar una regresión del propio fix antes de dar el release por
   bueno.
5. **Rollback** (si algo falla después de desplegar): restaurar ambas
   imágenes desde los tarballs de `prepare` (`docker load` +
   `docker compose up -d --no-build` apuntando a los tags anteriores) —
   nunca "deshacer el commit y reconstruir", porque eso no es
   necesariamente bit-a-bit la imagen que corría antes. Confirmar después
   el mismo hash de entorno efectivo y los `Id` de Caddy/Mongo/GenieACS
   sin cambios.

**Nada de esto se ejecutó en esta tarea** — ni `prepare`, ni `build`, ni
`deploy`, ni `verify`, ni rollback real. Es la preparación documental para
cuando el propietario autorice expresamente el release, siguiendo la
misma disciplina de sincronización ya establecida en `CLAUDE.md`.

## Limitaciones de esta pasada

- No se agregó prueba automatizada de ruta HTTP previamente — esta pasada
  introduce la primera (`server/src/routes/__tests__/oltSummaryHealth.test.ts`),
  acotada a estos dos endpoints; no se generalizó a las demás rutas de
  `olt.ts` que comparten el mismo patrón sin verificar `error` (ninguna
  otra fue señalada por Codex; no se amplió el alcance).
- Los 2 errores de TypeScript preexistentes siguen sin resolver, sin
  relación con este cambio (ver sección siguiente) — no impidieron
  preparar este candidato.
- El estado real de egress/cuota de Supabase en producción sigue sin
  verificarse como parte de esta tarea — no se asume resuelto.

## Los dos errores de TypeScript preexistentes (identificados, no resueltos)

`node ../../node_modules/typescript/bin/tsc -p tsconfig.server.json --noEmit`
reporta, antes y después de este cambio (confirmado comparando con/sin el
fix via `git stash`):

1. `server/tests/workOrderSchedule.sql.test.ts(5,82): error TS5097: An
   import path can only end with a '.ts' extension when
   'allowImportingTsExtensions' is enabled.`
2. `src/types/domain.ts(361,35): error TS2307: Cannot find module
   '@/lib/installationIptv' or its corresponding type declarations.`

Ninguno de los dos está en un archivo tocado por esta rama ni por esta
corrección; no impidieron typecheck/build de la aplicación (`vue-tsc -b`)
ni la ejecución de las pruebas de backend. No se intentó resolverlos.
