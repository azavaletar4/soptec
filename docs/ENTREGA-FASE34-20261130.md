# Fase 34 — Despliegue real de Facturación + compromisos de pago

**Fecha:** 30/11/2026, ~12:56–13:10 UTC. **Autorización:** expresa del propietario en este turno ("Autorizo avanzar con la Fase 34 y desplegar la entrega validada de Facturación").

## 1. Commit exacto de la integración de compromisos de pago

Identificado en Git antes de tocar producción:

- `d5c4f1c` — `feat(finanzas): persistencia real de compromisos de pago y protección contra cortes indebidos`. Modifica `server/src/services/debtHoldEligibility.ts` (acepta `activePromises`, excluye facturas protegidas de `hasVerifiedOverdue`) y `debtHoldService.ts` (`previewDebtService` ahora lee `finance_payment_promises` y pasa el resultado).
- `a6eb9b1` — `docs(finanzas): documentar y probar que el compromiso de pago también protege el cobro de campo sin registrar (Fase 32C, bloque 3)`. Solo comentarios y una prueba adicional; sin cambio de comportamiento (confirmado por diff).

Ambos confirmados ancestros de `HEAD` (`fbe4ca0`) antes de declarar el alcance, con `git merge-base --is-ancestor`.

## 2. Versión desplegada

- Commit fuente: **`fbe4ca0cd3f2c870e81232dfc7df49a21ee481c2`**, rama `feature/facturacion-fase31b-20261128`.
- Publicado en GitHub por *fast-forward* normal (`3013592..2fd6fb2` y luego el commit de corrección `fbe4ca0`), sin `force`/`merge`/`rebase`.
- Base previa en producción confirmada por lectura en vivo (`docker ps`): frontend `37d117a`, backend `3c93ed2` — ambos ancestros directos de `fbe4ca0` (sin divergencia, sin sobrescribir trabajo ajeno).

## 3. Alcance declarado (`deploy/consolidation-release-scope.json`)

**Frontend (22 archivos)** — exactamente el diff real `git diff 37d117a..fbe4ca0` sobre las rutas de origen del release (sin archivos adivinados):

```
src/components/facturacion/FinanceControl.vue
src/components/facturacion/FinanceDebtList.vue
src/components/facturacion/FinanceDueInvoices.vue
src/components/facturacion/FinanceOperations.vue
src/components/facturacion/FinanceOverview.vue
src/components/facturacion/FinancePlot.vue
src/components/facturacion/FinanceReconciliation.vue
src/components/facturacion/FinanceWorkspace.vue
src/components/facturacion/PaymentReceipt.vue
src/components/facturacion/PonCollections.vue
src/components/facturacion/finance.css
src/components/facturacion/finance32-matrix.css
src/components/facturacion/finance32.css
src/lib/__tests__/financeChartLabels.test.ts
src/lib/__tests__/financeCycleAmount.test.ts
src/lib/__tests__/financeExperience.test.ts
src/lib/__tests__/financeExperience32.test.ts
src/lib/financeChartLabels.ts
src/lib/financeCycleAmount.ts
src/lib/financeExperience.ts
src/lib/financeNotice.ts
src/lib/financeOperationsData.ts
```

**Backend (overlay exacto, 2 archivos)** — único mecanismo backend de este release es un overlay de archivos declarados sobre la imagen base en vivo, no un rebuild completo:

```
server/src/services/debtHoldEligibility.ts
server/src/services/debtHoldService.ts
```

Sin rutas Hono nuevas, sin cambios a schedulers, sin RLS, sin migraciones nuevas.

## 4. Hallazgo real durante `build` (mecánico, no adivinado)

Primer intento de `build` falló con `HISTORICAL_ASSETS_STRUCTURE_CHANGED:added=assets/vue.runtime.esm-bundler.js`. Causa real: `FinanceWorkspace.vue` llamaba `await import('vue').then(v=>v.nextTick())` dos veces en vez de importar `nextTick` estáticamente (ya importaba `computed`, `defineAsyncComponent`, `onMounted`, `ref`, `watch` de `'vue'` en la misma línea) — el import dinámico generaba un chunk de Vite nuevo e innecesario. Corregido en commit **`fbe4ca0`** (mismo comportamiento, `vue-tsc --noEmit -p tsconfig.app.json` limpio después). Único cambio de código de esta sesión, fuera de la configuración de despliegue.

Segundo intento de `build` señaló los assets realmente cambiados (`HISTORICAL_ASSETS_CHANGED`), declarados en `frontendAssets`:

```
assets/FacturacionView.js
assets/FacturacionView.css
assets/FinanceDueInvoices.js
assets/FinanceReconciliation.css
assets/FinanceReconciliation.js
assets/MixedPaymentReceipt.vue_vue_type_script_setup_true_lang.js
assets/finance.css
assets/index.js
```

## 5. Resultado de cada fase del procedimiento

| Fase | Resultado |
|---|---|
| `package` | `{"localOnly":true,"productionWrites":0}` |
| `prepare` | `{"prepared":true,"rollbackTested":true,"servicesChanged":false}` |
| `build` | `{"built":true,"reproducible":true,"contractGuardValidatedReadOnly":true,"artifactCount":146,"servicesChanged":false}` |
| `deploy` | Servicios recreados: frontend `sha256:e50de778...`, backend `sha256:d9fa35fe...`; Caddy/Mongo/GenieACS sin reiniciar. `unauthenticatedStatus:401`, `ssidTasksSent:0` |
| `verify` | 11 rutas PASS, 146 artefactos verificados, `401`, `ssidTasksSent:0` |

## 6. Respaldo y rollback

- Imágenes anteriores respaldadas en `/opt/smartrayco-staging/frontend-consolidado-tr069-fbe4ca0-f16d0d7071/backend-before.image.tar` y `frontend-before.image.tar` (VM de producción, `192.168.55.201`).
- Rollback probado (`rollbackTested:true`) durante `prepare`, no ejecutado (no fue necesario).
- Procedimiento de reversión: `node scripts/frontend-consolidation-release.cjs rollback` contra el mismo `stage`, documentado y reutilizado sin cambios de este release.

## 7. Verificado EN PRODUCCIÓN (no solo por el contrato de release)

Comprobado por HTTP directo contra `https://panel.rayconetworks.com/` (resuelto a `127.0.0.1` desde la propia VM, igual que el `probe()` del proyecto), después del deploy:

- `GET /` → 200, referencia `assets/index-DPDZI98k.js`.
- Ese entry referencia `assets/FacturacionView-BvrqHaIf.js` / `.css`.
- `GET /assets/FacturacionView-BvrqHaIf.js` → 200; contiene literalmente `finance_save_payment_promise` y `promisesEnabled` (la integración de compromisos SÍ está en el bundle que se sirve a los clientes).
- Ese mismo archivo ya **no** contiene ninguna referencia a `vue.runtime.esm-bundler` (confirma que la corrección del import dinámico quedó en el bundle real).
- Tabla `finance_payment_promises` confirmada existente en producción por lectura solo-esquema: REST con `anon` devuelve `42501 permission denied` (RLS activa), no `42P01`/`PGRST205` (que indicarían tabla inexistente).
- `unauthenticatedStatus:401` en la ruta protegida que `verify`/`deploy` siempre comprueban.
- `ssidTasksSent:0` — cero tareas enviadas a GenieACS en todo el proceso.

## 8. Validado SOLO EN LABORATORIO (no repetido contra producción esta sesión)

Por restricción expresa ("no registres pagos ni operaciones ficticias sobre clientes reales"), lo siguiente sigue siendo evidencia de laboratorio (Fase 33, `docs/ENTREGA-FASE33-20261129.md`), no una repetición contra datos reales:

- Flujo completo de pago mixto en navegador (registro con combinaciones de medios, importes por medio, prevención de doble envío, anulación).
- Interacción real de un compromiso de pago bloqueando un corte simulado.

## 9. Restricciones respetadas (confirmado, no solo declarado)

- Sin migraciones nuevas ni `db push` — cero comandos de migración ejecutados esta sesión.
- Sin activar cortes/reconexiones: `flagOverdueContracts` sigue retornando `blocked:true,reason:FINANCE_TECHNICAL_BLOCK` (sin cambios).
- Sin ampliar facturación automática: `invoice-scheduler`/`FINANCE_AUTO_INVOICE_ENABLED` no tocados.
- Sin modificar el interruptor de pago mixto: `finance_cash_settings` no aparece en el diff desplegado.
- Caja Chica: ningún archivo de Caja Chica en el alcance declarado ni en el diff.
- Sin force push, sin sobrescribir cambios ajenos: confirmado por `git merge-base --is-ancestor` antes de desplegar.

## 10. Pendiente

- Confirmación visual del propietario sobre el panel real de Facturación (compromisos visibles, UI).
- Decidir si se repite alguna prueba funcional contra producción con datos reales del propietario (fuera del alcance de este agente).
