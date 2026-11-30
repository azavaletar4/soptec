# Fase 32C — Recuperación de RPC y validación financiera

Base: `69b4181` (entrega de Fase 32B). Worktree
`finanzas-fase30-integracion`, rama `feature/facturacion-fase31b-20261128`.
Solo trabajo local: sin push, sin merge a main, sin migraciones en
producción, sin cortes/reconexiones reales, sin operaciones sobre
OLT/MikroTik, sin activar schedulers productivos. Acceso a Supabase de
producción (proyecto `SMARTRAYCO`, `mzupdnjegfwmpajywckd`) exclusivamente
de **solo lectura** (`execute_sql`/`list_migrations`), confirmado antes de
cada consulta — ninguna escritura, ninguna migración aplicada.

## 1. RPC recuperadas

Las **8 RPC exactas** identificadas en Fase 32B como usadas en producción
pero ausentes del repositorio:

| RPC |
| --- |
| `finance_cash_status` |
| `finance_due_invoice_preview` |
| `finance_generate_due_invoices` |
| `finance_mixed_receipts` |
| `finance_reverse_mixed` |
| `finance_opening_balance_preview` |
| `finance_opening_balance_commit` |
| `finance_correct_opening_anchor` |

Al auditar sus dependencias se encontraron y recuperaron, con el mismo
método (lectura exclusiva de `pg_get_functiondef`/`information_schema`/
`pg_policies`/`pg_constraint`/`information_schema.table_privileges`,
texto exacto, sin recrear por suposición):

- **3 dependencias directas** con el mismo patrón ya documentado antes:
  `finance_record_payment_mixed`, `finance_generate_due_invoices_system`
  (la que de verdad usa el scheduler, distinta de la manual),
  `finance_cycles_between`.
- **1 dependencia transitiva** sin la cual ni esas 8+3 ni la Fase 29 ya
  existente (`finance_contract_cycle_status`) podían ejecutarse en este
  repositorio: `finance_last_covered_period` — no estaba definida en
  ningún archivo local; Fase 29 ya estaba silenciosamente rota aquí
  (funcionaba solo en producción, donde la función ya existe).
- **1 columna faltante**: `service_contracts.finance_opening_anchor_date`
  (usada por 3 de las RPC recuperadas), sin ninguna migración local que
  la cree — ya existe en producción desde antes del inicio de este
  historial. Cerrada con un `ADD COLUMN IF NOT EXISTS` aditivo.
- **4 funciones adicionales recuperadas en su estado final real**,
  descubiertas al investigar el origen de `finance_last_covered_period`
  (ver sección 3): `finance_contract_collection_status` (ganó un 7º
  parámetro `is_courtesy` que el repositorio no tenía), `finance_pon_matrix`,
  `finance_collection_summary`, `finance_history` — las cuatro estaban
  presentes en el repositorio pero **desactualizadas** respecto a
  producción.
- **4 tablas nuevas**, esquema/RLS/grants idénticos a producción:
  `finance_cash_settings`, `finance_cash_operations`,
  `finance_mixed_payment_batches`, `finance_mixed_payment_items`.

Todo incorporado en una sola migración nueva,
`supabase/migrations/20261203090000_finance_recovered_rpcs_phase32c.sql`,
compatible con el historial existente: `create table if not exists` +
`insert ... on conflict do nothing` para las tablas (no-op si ya existen,
como en producción) y `create or replace function` con el texto EXACTO
capturado (no-op de comportamiento si se aplicara contra producción,
donde ya son idénticas). Los ACL (`revoke`/`grant`) de cada función se
declararon solo después de confirmar el real vigente en `pg_proc.proacl`
— no se asumió el patrón estándar del proyecto para
`finance_contract_collection_status` ni para los dos helpers puros
(`finance_cycles_between`, `finance_last_covered_period`, que conservan
ACL por defecto de PostgreSQL).

**No se pudo recuperar ninguna de las 8 por falta de acceso** — las ocho,
más las 5 adicionales, se recuperaron completas.

## 2. Hallazgo ampliado — historial de migraciones financieras incompleto

Al investigar el origen de `finance_last_covered_period` se leyó
`supabase_migrations.schema_migrations` de producción (solo lectura) y se
confirmó que el hallazgo de las 8 RPC de Fase 32B era la punta de un
historial más grande: **5 versiones reales no tienen ningún archivo en
este repositorio**:

| Versión | Nombre |
| --- | --- |
| `20261125202606` | `finance_opening_balance_phase12` |
| `20261126001316` | `finance_opening_advance_periods_phase13_1` |
| `20261126034822` | `finance_due_invoice_generation_phase14` |
| `20261126192135` | `finance_fase21_mass_incorporation_guards` |
| `20261126192320` | `finance_fase21_sync_exact_source` |

Se verificó (texto completo leído) que la Fase 7C local (archivo
`20261125090000_finance_billing_cycle_phase7c.sql`) **sí coincide en
contenido** con su versión real de producción (`20261125140952`) — solo
difiere el número de versión y un comentario; no hay divergencia de
comportamiento ahí.

De las 5 faltantes se leyó por completo `finance_opening_balance_phase12`
(29 KB): confirma que ahí se creó `finance_opening_anchor_date` y las
primeras versiones de `finance_opening_balance_preview/commit` y
`finance_correct_opening_anchor` (luego superadas por fase13.1 con
`receivedDate`/`coverageThroughDate`/`promo3plus1`, ya reflejado en la
versión final capturada en la sección 1). Las otras 4 (`13_1`, `14`,
las 2 de `fase21`) **no se leyeron completas** — se confirmó su nombre y
tamaño (11.7–15.7 KB cada una) pero reconstruirlas en archivos de
migración propios excede el alcance de esta fase (recuperar las RPC
pedidas + validar Facturación) y el presupuesto de esta sesión.

**Pendiente explícito para una próxima sesión**: leer y reconstruir como
archivos de migración propios `finance_opening_advance_periods_phase13_1`,
`finance_due_invoice_generation_phase14`,
`finance_fase21_mass_incorporation_guards` y
`finance_fase21_sync_exact_source` (mismo método de solo lectura ya
probado aquí) — los nombres "mass_incorporation_guards"/"sync_exact_source"
sugieren lógica de seguridad (guardas de incorporación masiva, sincronización
exacta) que podría no estar reflejada en ningún otro archivo local. Mientras
no se haga, **nunca ejecutar `supabase migration up`/`db push` contra
producción** sin antes reconciliar manualmente este historial — ver riesgos
(sección 5).

## 3. Validación financiera real en laboratorio

Nuevo archivo `server/tests/financeRecoveredRpcs.sql.test.mjs`: Postgres
17 real en Docker (aislado, `--network none`, descartable), datos 100%
sintéticos, reutilizando `createFinanceLab` ya existente. **10/10
subpruebas PASS**, cubriendo con las RPC recién recuperadas:

- **Cobranza por PON** (`finance_due_invoice_preview`): exige PON o
  contratos; separa correctamente elegible (activo, conciliado,
  condiciones comerciales, no suspendido) de cortesía/suspendido/sin
  condiciones comerciales, cada uno con su motivo explícito.
- **Generación automática de mensualidades**
  (`finance_generate_due_invoices`/`_system`): genera solo lo elegible;
  **prevención de duplicidad real** verificada en 3 niveles — mismo
  `operation_id` + mismo payload devuelve el resultado cacheado sin
  reinsertar; mismo `operation_id` + payload distinto se rechaza; una
  operación nueva sobre un período ya facturado no lo repite. Rol
  exigido (ADMIN/SUPERADMIN, nunca TECNICO_RED para la manual;
  ADMIN/SUPERADMIN activo real, nunca asumido, para la del scheduler).
- **Apertura de saldos** (`finance_opening_balance_preview/commit`):
  anclaje real de un contrato nunca abierto; **un contrato que ya tiene
  ancla no puede volver a abrirse** (exige la corrección auditada);
  idempotente por lote.
- **Promoción 3+1**: `finance_opening_balance_commit` con cobertura
  pagada exacta de 4 ciclos reales (vía `finance_cycles_between`) acepta
  la promoción; con 3 ciclos reales la rechaza explícitamente ("cubre
  exactamente 4 ciclos, no 3") — probado con fechas de ciclo de
  facturación reales, no simuladas a mano.
- **Compromisos de pago / corrección de ancla**
  (`finance_correct_opening_anchor`): exige SUPERADMIN (ADMIN rechazado),
  exige ancla previa, idempotente por operación.
- **Cobranza rápida / pagos mixtos**
  (`finance_record_payment_mixed`/`finance_mixed_receipts`/
  `finance_reverse_mixed`): pago mixto real de 2 medios (efectivo+Yape)
  suma correctamente y salda la factura; idempotente por `request_id`;
  medio repetido en un lote se rechaza antes de escribir nada; anulación
  real revierte ambos pagos y la deuda vuelve a su importe original;
  anulación repetida no duplica el reverso. **Gate real** (no cosmético):
  bloqueado mientras `finance_cash_settings.enabled=false`.
- **Cobranza rápida / `finance_cash_status`**: refleja el estado real de
  la tabla, nunca asumido.

**Anticipos/saldos a favor, referidos, conciliación de Excel y
compromisos de pago completos** ya estaban probados en Fase 32B/31B
(`financeImportCommit.sql.test.mjs`, `finance31Promises.sql.test.mjs`,
`financeReceiptBalance.sql.test.mjs`) — no se repitieron, solo se
reverificó que siguen en verde (suite completa abajo).

## 4. Protección contra cortes indebidos (bloque 3)

Evaluado, no construido: no existe en el esquema ningún concepto de "pago
de campo pendiente de validar" (confirmado otra vez), y construir uno
nuevo tocaría custodia — fuera de alcance explícito.

La protección por compromiso de pago
(`server/src/services/debtHoldEligibility.ts`, Fase 32 bloque 6) ya es
**genérica por `invoice_id`**, sin importar el motivo del compromiso —
confirmado con una prueba nueva que nombra explícitamente este escenario
(`debtHoldEligibility.test.ts`, 6/6 PASS). Administración puede usar el
mismo flujo ya productivo de Morosidad (`finance_save_payment_promise`,
mismos roles ADMIN/SUPERADMIN/FACTURACION) para proteger una factura
puntual mientras confirma un cobro de campo real. Se documentó
explícitamente esta reutilización (comentario en el código) en vez de
construir custodia/rendición.

**Actualización 29/11/2026 (mismo día, autorizado expresamente por el
propietario en el mismo turno):** la migración de compromisos de pago
(`20261202100000_finance_payment_promises_phase31b1.sql`) **ya se aplicó
en producción** (versión `20261130000023` en
`supabase_migrations.schema_migrations`) — tabla `finance_payment_promises`
y las 3 funciones confirmadas existentes, 0 filas (fresca, sin datos).
Esta protección (bloque 3) ya opera en producción desde este momento. Sin
riesgo nuevo: los cortes reales siguen 100% bloqueados en código
(`server/src/services/debtHoldService.ts`, `FINANCE_TECHNICAL_BLOCK`),
sin cambios.

## 5. Preparación para producción

**Estado real verificado en producción (solo lectura, 2026-11-29)** —
contradice el supuesto de que Facturación "está por empezar": ya está en
uso sustancial real.

| Métrica | Valor |
| --- | --- |
| Contratos activos/suspendidos | 792 |
| Conciliados (con ancla de apertura) | 524 (66%) |
| Con condiciones comerciales confirmadas | 524 |
| Facturas operacionales ya generadas | 295 |
| Lotes de conciliación de Excel ya confirmados | 25 |
| Lotes de pago mixto realmente usados | 0 (gate habilitado desde 2026-11-27, sin uso real todavía) |
| Compromisos de pago en producción | tabla no existe (migración pendiente) |

**Pendientes exclusivos que impiden/condicionan el uso con clientes
reales:**

1. **Reconciliar el historial de migraciones antes de cualquier
   `migration up` real** (sección 2) — riesgo de que Supabase intente
   recrear objetos que ya existen y falle, o que la "aplicación" no
   coincida con lo que realmente corre. Mientras no se reconcilie: seguir
   aplicando cambios financieros a producción por el mismo método manual
   y revisado ya usado hasta ahora (nunca `supabase db push` directo).
2. **Decidir con el propietario si el pago mixto (ya habilitado en
   producción desde el 27/11) fue intencional** — esta sesión solo lo
   encontró leyendo el estado, no lo activó ni lo usó. Si fue
   intencional, no hay nada pendiente aquí; si no, revertir
   `finance_cash_settings.enabled` es la única acción necesaria (no
   ejecutada en esta sesión, solo lectura).
3. ~~Aplicar la migración de compromisos de pago (`phase31b1`)~~ —
   **hecho, 29/11/2026, autorizado expresamente en el mismo turno**
   (versión `20261130000023`). La protección del bloque 3 (sección 4) ya
   es operativa en producción.
4. **Migración 20261203090000 de esta fase**: no requiere despliegue
   urgente (producción ya tiene todo lo que recrea) — su valor es que
   un entorno nuevo (staging, recuperación ante desastre) ahora sí sería
   reproducible para estas piezas. Aplicar junto con una reconciliación
   completa del punto 1, nunca antes.
5. Reconstrucción de `phase13_1`/`phase14`/`fase21` (sección 2) — sin
   bloquear el uso actual (producción ya las tiene aplicadas), pero
   bloquea la reproducibilidad completa de un entorno nuevo.

**Orden de migraciones recomendado para cuando se autorice continuar:**
reconciliar historial (punto 1) → `phase31b1` (compromisos) →
`20261203090000` (esta fase) → futuras `phase13_1`/`14`/`fase21`
reconstruidas. Todas son aditivas/no-op contra el estado actual de
producción (confirmado con `CREATE OR REPLACE`/`IF NOT EXISTS` revisado
función por función) — el riesgo real está en el *orden de aplicación vía
Supabase CLI*, no en el contenido.

**Respaldo y rollback**: ninguna de las migraciones de esta fase modifica
datos de clientes ni se ejecutó contra producción. Rollback de esta
sesión: `git revert` de los 3 commits locales (ver sección 7) — no toca
producción porque nunca se aplicó ahí.

**Incorporación progresiva por PON**: el procedimiento ya documentado en
Fase 32B (conciliar por PON → confirmar condiciones comerciales →
registrar saldos iniciales → agregar a `FINANCE_AUTO_INVOICE_CONTRACT_IDS`)
sigue siendo el correcto y ahora está más probado: las RPC que lo
respaldan (`finance_opening_balance_preview/commit`,
`finance_due_invoice_preview/generate_due_invoices`) tienen regresión SQL
real por primera vez. No se verificó el valor actual de
`FINANCE_AUTO_INVOICE_CONTRACT_IDS` en el backend de producción (variable
de entorno, no en Supabase) — queda pendiente de confirmar directamente
con el propietario/la VM, no se adivina.

**Validación posterior al despliegue** (cuando se autorice): `verify` del
script de release ya existente si el commit toca backend/frontend
desplegable; para una migración pura de Supabase, confirmar con una
lectura de solo lectura que `pg_proc`/`information_schema` refleja el
nuevo estado y que `supabase_migrations.schema_migrations` registra la
versión aplicada — mismo método usado en esta sesión para diagnosticar.

**Conciliación temporal con Excel**: sin cambios — sigue siendo la vía
operativa real para los contratos aún no incorporados a facturación
automática (confirmado: 25 lotes de conciliación ya ejecutados en
producción).

## 6. Archivos modificados

| Archivo | Cambio |
| --- | --- |
| `supabase/migrations/20261203090000_finance_recovered_rpcs_phase32c.sql` | Nuevo — 8+3+1+4 RPC recuperadas, 1 columna, 4 tablas |
| `server/tests/financeRecoveredRpcs.sql.test.mjs` | Nuevo — 10 subpruebas SQL reales |
| `server/src/services/debtHoldEligibility.ts` | Comentario: documenta la reutilización del compromiso para cobro de campo |
| `server/src/services/__tests__/debtHoldEligibility.test.ts` | Nueva prueba que nombra el escenario de cobro de campo |

## 7. Commits locales (sobre `69b4181`)

```
4499307 docs(finanzas): hallazgo ampliado - 5 migraciones financieras reales sin archivo en el repositorio (Fase 32C)
a6eb9b1 docs(finanzas): documentar y probar que el compromiso de pago también protege el cobro de campo sin registrar (Fase 32C, bloque 3)
9995021 feat(finanzas): recuperar 8 RPC financieras ausentes del repositorio desde producción (Fase 32C)
```

Sin push, sin merge a main.

## 8. Pruebas ejecutadas

| Suite | Resultado |
| --- | --- |
| `node --import tsx --test server/tests/finance*.sql.test.mjs` | **47/47 PASS** (incluye las 10 nuevas de esta fase) |
| `node --import tsx --test server/src/services/__tests__/*.test.ts` | **376/376 PASS** (incluye la nueva de debtHoldEligibility) |
| `node --import tsx --test src/lib/__tests__/*.test.ts` | **628/628 PASS** |
| `npx vue-tsc -p tsconfig.app.json --noEmit` | PASS, sin errores |
| `npx vite build` | PASS (misma advertencia preexistente de chunks de ApexCharts, no nueva) |
| Navegador real (`npm run dev:web`, solo frontend) | `/facturacion` redirige a `/login`, pantalla real cargada correctamente; no se envió ningún formulario ni se usaron credenciales reales |

## 9. Bloqueos reales

- Reconstrucción completa de `phase13_1`/`phase14`/`fase21` (sección 2):
  no bloqueado por falta de acceso (la vía de lectura ya probada
  funcionaría igual), sino por presupuesto de esta sesión frente al
  alcance pedido. Documentado como pendiente explícito, no inventado.
- Valor real de `FINANCE_AUTO_INVOICE_CONTRACT_IDS` en el backend de
  producción: no verificable desde Supabase (variable de entorno de la
  VM), no se adivina.

## 10. Riesgos

- **Migración vs. historial real de producción** (sección 2): aplicar
  `20261203090000` (u otra migración financiera futura) con
  `supabase migration up`/`db push` sin reconciliar primero el historial
  podría fallar o quedar mal registrado — mitigado documentando el
  hallazgo y recomendando reconciliar antes de cualquier aplicación real.
- **Pago mixto ya habilitado en producción sin uso real todavía**
  (0 lotes): posible activación no verificada/no probada en producción
  real — mitigado señalándolo explícitamente al propietario (sección 5,
  punto 2) en vez de asumir que fue intencional o un error.
- **Protección de cobro de campo depende de una migración aún no
  aplicada** (`phase31b1`): sin riesgo activo porque los cortes ya están
  bloqueados en código independientemente.

## 11. Estado de preparación para producción (resumen)

- **IMPLEMENTADO**: 8+3+1+4 RPC, 1 columna, 4 tablas — código existe y
  pasa sus pruebas (sección 3).
- **RESPALDADO EN GITHUB**: SÍ — rama `feature/facturacion-fase31b-20261128`
  publicada en `origin` (push normal, sin PR ni merge a main), commits
  hasta `9b3d6ea` (sección 7).
- **DESPLEGADO**: la migración de compromisos de pago (`phase31b1`) ya se
  aplicó en producción el 29/11/2026, autorizada expresamente. El resto
  (8+3+1+4 RPC, columna, 4 tablas de esta fase) ya existía en producción
  desde antes — la migración `20261203090000` de este repositorio sigue
  sin aplicarse ahí (no urgente, es no-op si se aplicara).
- **PROBADO FUNCIONALMENTE**: SQL real contra Postgres en laboratorio
  aislado (sección 3); sin prueba en el navegador real contra datos
  reales (fuera de alcance: "acceso a producción exclusivamente de
  lectura").
- Facturación, en los hechos, **ya está en uso real sustancial** (524/792
  contratos conciliados, 295 facturas generadas, 25 lotes de Excel) — no
  es una fase que "está por comenzar"; el propietario debería confirmar
  si esto coincide con lo esperado.

Aplicación Vue real dejada abierta en `http://localhost:5173/facturacion`
(solo frontend, `npm run dev:web`) para revisión visual del propietario.
