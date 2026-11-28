# Fase 32B — Finalización prioritaria de Facturación

Base: `79cd5f8` (Codex, conservado íntegro) + Fase 32 (`1700843`,
`d5c4f1c`, `ce7a614`, `dce434b`). Candidato actual: **`ca3a662`**.
Worktree `finanzas-fase30-integracion`, rama
`feature/facturacion-fase31b-20261128`. Solo trabajo local — sin push,
sin migraciones en producción, sin escrituras en Supabase productivo,
sin cortes/reconexiones reales, sin operaciones sobre OLT/MikroTik/PPPoE,
sin activar schedulers productivos, sin envío real de WhatsApp.

## Cambio de prioridades (sección 1)

Respetado: no se tocó Caja Chica (rediseño, cierres diarios, retiros,
custodia/rendición de técnicos, integración avanzada con Facturación).
Se verificó — sin modificar nada — que efectivo/Yape/Plin/transferencia y
pagos mixtos siguen funcionando igual desde Facturación
(`finance_record_payment`/`finance_record_payment_mixed`, sin cambios).

## 1. Funcionalidades terminadas en esta fase (32 + 32B)

- **Importe real del ciclo** (Fase 32): "Vencen hoy"/"Próximos 7 días"/
  "En gracia" ya muestran el importe de la factura real que los origina,
  nunca `monthly_fee` ni una proyección.
- **Compromisos de pago completos**: persistencia real (migración local),
  cancelación explícita auditada, estado derivado en lectura
  (`vigente_pendiente`/`vigente_cumplido`/`vigente_incumplido`/
  `reemplazado`/`cancelado`), protección contra cortes indebidos
  (`debtHoldEligibility.ts`) — **verificado visualmente de punta a punta**
  en el laboratorio: crear un compromiso desde Morosidad lo marca
  "Vigente" con fecha/importe correctos.
- **Corrección de regresión propia**: un compromiso cancelado dejó de
  mostrarse como vigente en los dos lugares del frontend que todavía no
  filtraban por `cancelled_at` (Morosidad y la agenda de Inicio).
- **Comparación de períodos con el mismo tramo** (Fase 32, Reportes).
- **Conciliación desde Excel validada con pruebas reales** (antes sin
  ninguna prueba automatizada pese a ser, por pedido explícito del
  propietario, la prioridad operativa de esta fase): 6 subpruebas SQL
  contra Postgres real confirman que `finance_import_commit` reconcilia
  correctamente, es idempotente por lote, rechaza duplicados entre
  lotes distintos, crea aperturas de deuda sin duplicarlas y —la
  garantía más crítica— **nunca permite que una factura histórica
  pendiente de un contrato ya abierto se cobre como deuda actual**.
- **Verificación de seguridad (bloque 9)**: confirmado por lectura de
  código (sin necesidad de cambios, ya estaba correcto en los tres
  niveles) que TECNICO_RED no tiene acceso a Facturación ni en el router
  (`/facturacion` y `/cortes` exigen `['SUPERADMIN','ADMIN']`), ni en los
  RPC (`finance_require_actor()` nunca acepta ese rol), ni en RLS
  (`invoices_select_staff`/`insert`/`update`/`delete` solo
  SUPERADMIN/ADMIN/FACTURACION).
- **Verificación de concurrencia/doble clic (bloque 3)**: confirmado por
  código que el flujo de cobro ya usa `operationId` (`crypto.randomUUID`)
  de punta a punta hasta el candado consultivo (`pg_advisory_xact_lock`)
  en cada RPC financiera — sin cambios necesarios.
- **Verificación de promociones (bloque 6)**: `referidos.referido_client_id`
  tiene restricción `unique` (un cliente solo puede ser referido una vez,
  nunca duplicado), el sobrante de un referido ya se suma al saldo a
  favor para mensualidades posteriores — confirmado por lectura, sin
  cambios.
- **WhatsApp manual (bloque 3)**: confirmado ya implementado en Morosidad
  y en los recibos — genera el mensaje y lo copia al portapapeles, la
  propia pantalla indica "Esta pantalla no envía mensajes".

## 2. Hallazgo importante — RPCs financieras ausentes de este worktree

Al auditar sistemáticamente **todas** las llamadas `rpc('finance_...')`
del frontend contra las migraciones locales (`supabase/migrations/`), se
confirmaron **8 funciones que el frontend ya usa en producción pero que
no existen en ningún archivo de este worktree**:

| RPC | Usada en |
| --- | --- |
| `finance_cash_status` | `ContractFinanceSummary.vue`, `FinanceWorkspace.vue` |
| `finance_due_invoice_preview` | `FinanceDueInvoices.vue` |
| `finance_generate_due_invoices` | `FinanceDueInvoices.vue` |
| `finance_mixed_receipts` | `MixedPaymentReceipt.vue` |
| `finance_reverse_mixed` | `MixedPaymentReceipt.vue` |
| `finance_opening_balance_preview` | `FinanceReconciliation.vue` |
| `finance_opening_balance_commit` | `FinanceReconciliation.vue` |
| `finance_correct_opening_anchor` | `FinanceReconciliation.vue` |

Mismo patrón ya documentado antes para `finance_record_payment_mixed` y
`finance_generate_due_invoices_system` (la que de verdad usa el
scheduler real, `invoiceScheduler.ts` — **no** `finance_generate_due_invoices`,
que es otra función, usada por la pantalla manual
`FinanceDueInvoices.vue`). **No se intentó recrear ninguna** desde
memoria o suposición — sería arriesgado para código que corre contra
producción real. Se deja registrado como el principal pendiente de
higiene de repositorio: una próxima sesión debería capturar su
definición real desde producción (misma vía de solo lectura ya usada
antes) para que **todo** el flujo de conciliación/mixtos/cobranza rápida
sea reproducible y probable en este laboratorio local.

**Consecuencia práctica para esta fase**: no se pudo escribir una prueba
SQL para la mitad de apertura de saldos del asistente de conciliación
(`finance_opening_balance_preview`/`commit`) ni para pagos
mixtos/cobranza rápida — sí se probó, con Postgres real, la mitad que
corre en este repo (`finance_import_commit`, el motor de filas
Excel→SmartRayco).

## 3. Archivos modificados en Fase 32B (sobre lo ya entregado de Fase 32)

| Archivo | Cambio |
| --- | --- |
| `server/tests/financeImportCommit.sql.test.mjs` | Nuevo — 6 pruebas SQL reales |
| `src/components/facturacion/FinanceOperations.vue` | Filtra `cancelled_at` (regresión propia) |
| `src/lib/financeOperationsData.ts` | Filtra `cancelled_at` + tipo actualizado |

## 4. Migraciones locales preparadas

Ninguna nueva en esta sub-fase — se reutilizó la de Fase 32
(`20261202100000_finance_payment_promises_phase31b1.sql`), ahora
**verificada funcionando de punta a punta en el laboratorio real**
(creación de compromiso visible como "Vigente" con fecha/importe
correctos, consola sin errores). Sigue sin aplicarse en producción ni
habilitada en la interfaz pública — autorización pendiente.

## 5. Resultados de pruebas (ejecutadas en esta sub-fase)

| Suite | Resultado |
| --- | --- |
| `node --import tsx --test src/lib/__tests__/*.test.ts` | **628/628 PASS** |
| `node --import tsx --test server/src/services/__tests__/*.test.ts` | **375/375 PASS** |
| `node --import tsx --test server/tests/finance*.sql.test.mjs` | **37/37 PASS** (incluye las 6 nuevas de conciliación) |
| `npx vue-tsc -p tsconfig.app.json --noEmit` | PASS, sin errores |
| `npx vite build` | PASS (misma advertencia preexistente de chunks de ApexCharts, no nueva) |
| Navegador real contra laboratorio aislado (Postgres+PostgREST+Vite, cero credenciales de producción) | Compromiso de pago creado de punta a punta desde Morosidad, mostrado "Vigente" con fecha/importe reales; consola sin errores |

## 6. Commits locales (Fase 32 + 32B completos sobre `79cd5f8`)

```
ca3a662 fix(finanzas): un compromiso cancelado deja de mostrarse como vigente
da84053 test(finanzas): regresión SQL para conciliación desde Excel (finance_import_commit)
dce434b docs(finanzas): entrega de Fase 32 (bloques 1/2/4 implementados, pendientes registrados)
ce7a614 fix(finanzas): comparación de períodos usa el mismo tramo observado en ambos lados
d5c4f1c feat(finanzas): persistencia real de compromisos de pago y protección contra cortes indebidos
1700843 fix(finanzas): resolver importe exigible del ciclo con facturas reales
```

Todos sobre `79cd5f8`, misma rama. Sin push, sin merge a main.

## 7. Bloque 5 — Cortes y pagos de campo pendientes de validación (solo documentado, nada implementado)

Los cortes reales siguen **completamente deshabilitados en código**
(`debtHoldService.ts`, `FINANCE_TECHNICAL_BLOCK`) — no hay riesgo activo
hoy. No existe en el esquema actual ningún concepto de "pago recibido
por un técnico pendiente de validación administrativa" (ni tabla, ni
columna, ni estado) — no se inventó uno.

**Recomendación documentada para cuando se autorice una fase de cortes
reales** (no implementada aquí):

1. Antes de activar cualquier corte real, el flujo formal de cobranza en
   campo debe existir primero — un pago sin registrar en SmartRayco es
   invisible para cualquier chequeo automático, sin importar qué tan
   cuidadosa sea la lógica de elegibilidad.
2. Extender `debtHoldEligibility.inspectDebtService` con el mismo patrón
   ya usado para facturas no conciliadas (`relevant.some(i =>
   !i.finance_reconciled)`) y para compromisos vigentes: una nueva
   bandera por factura (p. ej. `pending_field_validation`) debe excluirla
   de "deuda vencida verificada", nunca borrarla.
3. Mientras ese flujo no exista, la única protección responsable es
   **procedimental, no de código**: exigir a los técnicos registrar el
   mismo día cualquier cobro recibido en campo (aunque sea manual, vía
   WhatsApp a administración) y cruzarlo contra la lista de elegibles
   antes de cualquier corte — nunca asumir que "no está en el sistema"
   equivale a "no pagó".
4. No habilitar cortes masivos hasta que (2) exista y tenga su propia
   prueba de regresión — habilitarlos solo con la protección
   procedimental de (3) sería exactamente el "corte masivo inseguro" que
   esta fase pide evitar.

## 8. Pendientes que impiden pasar a producción

- Las 8 RPCs de la sección 2 no están en este repositorio — sin
  capturarlas, no se puede garantizar reproducibilidad del despliegue ni
  escribir sus pruebas.
- La migración de compromisos de pago sigue sin aplicarse en producción
  y sin habilitarse en la interfaz pública — requiere autorización
  explícita y, antes de eso, decidir cómo se expone (hoy el frontend ya
  tolera su ausencia, así que no bloquea nada mientras tanto).
- Ninguno de los cambios de esta fase requiere una migración para
  desplegarse salvo la ya mencionada — pero de todas formas no se
  desplegó nada: falta la revisión visual del propietario y su
  autorización expresa.

## 9. Pendientes secundarios postergados (por decisión del propietario)

Caja Chica (rediseño, cierres, retiros, custodia/rendición de técnicos,
integración avanzada con Facturación) — explícitamente fuera de alcance
de esta fase, sin tocar.

## 10. Riesgos, respaldo y rollback

- Ningún riesgo nuevo sobre datos reales: todo el trabajo se validó con
  datos sintéticos en un laboratorio Postgres aislado (puerto 5544,
  contenedor descartable) y con Postgres efímero dentro de cada prueba
  SQL (`financeLab.mjs`, sin red, se destruye solo).
- Rollback de esta fase: `git revert` de los 2 commits de Fase 32B
  (`ca3a662`, `da84053`) o de los 6 en conjunto (`1700843`..`ca3a662`)
  — ninguno toca `server/` fuera de `debtHoldEligibility.ts`/
  `debtHoldService.ts` (ambos ya seguros por diseño, fail-closed) ni
  altera ninguna tabla real todavía.

## 11. Procedimiento propuesto para incorporar progresivamente contratos reales

Ya existe y es el correcto — no se propone uno nuevo, se documenta el
que ya está construido:

1. **Conciliar por PON** en `FinanceReconciliation.vue` (Excel → vista
   previa → revisión fila por fila → commit en lote, auditado,
   idempotente).
2. **Confirmar condiciones comerciales** (modalidad/día/prórroga) con
   sugerencia por color del Excel, nunca automática.
3. **Registrar saldos iniciales** (deuda histórica o saldo a favor) sin
   convertir historial en ingreso actual (garantía ahora probada,
   sección 2).
4. Recién entonces, **incorporar el contrato a la facturación
   automática real** agregando su `id` a la variable de entorno
   `FINANCE_AUTO_INVOICE_CONTRACT_IDS` del backend (nunca "todos los
   contratos", por diseño de `invoiceScheduler.ts`) y reiniciando el
   backend — exactamente el mismo mecanismo manual y deliberadamente
   conservador que ya se usó para incorporar 17→159 contratos
   (`DECISIONES_FINANCIERAS.md`). Operar en paralelo con Excel durante
   hasta 30 días por PON antes de dar por buena la incorporación,
   pudiendo cerrarse antes si la validación es satisfactoria.

La aplicación local (Vite + laboratorio Postgres/PostgREST aislado) sigue
disponible para revisión visual en `http://localhost:5173/facturacion`.
No se requiere `HANDOFF_CODEX.md`: ningún cambio de esta fase alteró el
diseño visual entregado por Codex.
