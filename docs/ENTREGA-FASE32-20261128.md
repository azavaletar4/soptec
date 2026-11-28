# Fase 32 — Integración y consolidación de lógica financiera

Base: `79cd5f8`, worktree `finanzas-fase30-integracion`, rama
`feature/facturacion-fase31b-20261128`. Continúa 31B/31B.1/31B.2/31B.3
(Codex). Candidato actual: **`ce7a614`**. Solo trabajo local — sin push,
sin migraciones en producción, sin escrituras en Supabase productivo, sin
activación de automatizaciones ni operaciones reales sobre MikroTik/OLT.

## 1. Funcionalidades existentes reutilizadas

- Motor financiero completo de fases 2–10/29/30 (RPCs `finance_record_payment`,
  `finance_pon_matrix`, `finance_dashboard`, `finance_contract_collection_status`,
  `finance_billing_state`, `finance_history`, `finance_receipt`, Caja Chica
  fase 30) — **sin tocar ninguno**.
- `financeLab.mjs` (arma Postgres real aislado con las migraciones reales)
  como base de todas las pruebas SQL nuevas, igual criterio que fases
  anteriores.
- Esquema de compromisos de pago ya propuesto en
  `scripts/lab/finance31-payment-promises.sql` (31B.1) — promovido, no
  reescrito desde cero.
- `inspectDebtService`/`debtHoldEligibility.ts` (lectura pura, sin
  ejecución) como punto único de verdad para "elegible para corte" —
  extendido, no duplicado.

## 2. Correcciones implementadas

### Bloque 1 — Agenda operativa (pendiente lógico 1 de 31B.3)

`FinanceControl.vue` mostraba "Importe del ciclo: no disponible" porque
`collection.bucket`/`nextDueDate` es una proyección comercial informativa,
nunca un vínculo verificado a una factura real — Codex documentó
explícitamente que no debía inferirse ese importe por igualdad casual de
fechas. Se agrega `src/lib/financeCycleAmount.ts`
(`selectCycleInvoices`), que agrupa facturas **reales** (pendientes,
conciliadas, ya cargadas por `readOperationalSnapshot`) por su propio
`due_date` — nunca por `monthly_fee` ni por la proyección. Los grupos
"Vencen hoy"/"Próximos 7 días" ahora se arman con ese mismo criterio
documental; "En gracia" conserva su definición por modalidad comercial
(no tiene equivalente de factura) pero muestra el importe de la factura
real vencida que la origina. Cuando la proyección no tiene factura real
vinculada, se informa la discrepancia ("Sin factura vinculada") en vez de
ocultarla o inventar un número.

### Bloque 2 — Compromisos de pago

Migración real (local, `supabase/migrations/20261202100000_finance_payment_promises_phase31b1.sql`,
**no aplicada en producción ni habilitada en la interfaz pública**):

- `finance_payment_promises` (responsable, contrato, importe, fecha
  comprometida, motivo, historial vía `superseded_at`/`cancelled_at`).
- `finance_save_payment_promise` (ya existía en el borrador de 31B.1,
  conservado tal cual: guarda/sustituye = "modificación").
- `finance_cancel_payment_promise` (nuevo: cancelación explícita,
  auditada, idempotente).
- `finance_payment_promises_for_contract` (nuevo: estado **derivado en
  lectura**, nunca almacenado ni transicionado por un job —
  `vigente_pendiente`/`vigente_cumplido`/`vigente_incumplido`/
  `reemplazado`/`cancelado`, basado en el saldo real de la factura y la
  fecha comprometida, nunca en una fecha de pago supuesta).

`debtHoldEligibility.ts` (`inspectDebtService`) ahora recibe los
compromisos vigentes de un contrato y excluye las facturas protegidas de
"deuda vencida verificada" — nunca borra la deuda ni toca el día de
facturación. De paso se corrigió una omisión real: la función **no**
consultaba `is_courtesy`, así que un contrato de cortesía con factura
vencida podía evaluarse como elegible para corte; ahora se excluye
explícitamente. Los cortes reales siguen **completamente deshabilitados**
(`debtHoldService.ts`, `FINANCE_TECHNICAL_BLOCK`, sin cambios).

### Bloque 4 — Reportes (pendiente lógico 2 de 31B.3)

`comparisonPeriod()` ya truncaba el período **anterior** al corte real de
hoy (Perú) antes de restar meses/días, pero el período **actual** de la
comparación seguía usando el rango completo elegido (incluidas fechas
futuras) — comparando, por ejemplo, 30 días de noviembre contra 28 de
octubre. Se decidió completar la misma definición ya elegida por Codex
("mismo tramo observado", nunca "período completo") en el lado que
faltaba: `FinanceOverview.vue` pide un `finance_dashboard` adicional
truncado al mismo corte específicamente para la tarjeta de comparación
(sin tocar el resto del reporte, que intencionalmente sigue mostrando el
rango completo elegido). La evolución histórica de morosidad (snapshots
de cierres pasados) sigue sin dato que reconstruir — no se inventó nada
ahí, sigue señalado como pendiente real.

## 3. Archivos y migraciones modificados

| Archivo | Cambio |
| --- | --- |
| `src/lib/financeCycleAmount.ts` | Nuevo — selección de facturas reales por ciclo |
| `src/lib/__tests__/financeCycleAmount.test.ts` | Nuevo — 4 pruebas |
| `src/components/facturacion/FinanceControl.vue` | Importe del ciclo real (bloque 1) |
| `src/components/facturacion/finance32.css` | Estilo celda de importe real |
| `src/components/facturacion/FinanceOverview.vue` | Comparación con mismo tramo (bloque 4) |
| `supabase/migrations/20261202100000_finance_payment_promises_phase31b1.sql` | Nueva — LOCAL, no aplicada en producción |
| `server/tests/finance31Promises.sql.test.mjs` | Actualizado — 8 subpruebas (guardar/sustituir/rechazos/estado/cancelación) |
| `server/src/services/debtHoldEligibility.ts` | `is_courtesy` + compromisos vigentes |
| `server/src/services/debtHoldService.ts` | Pasa `is_courtesy` y compromisos a `inspectDebtService` |
| `server/src/services/__tests__/debtHoldEligibility.test.ts` | Nuevo — 5 pruebas |

## 4. Resultados de pruebas

| Suite | Resultado |
| --- | --- |
| `node --import tsx --test src/lib/__tests__/*.test.ts` | **628/628 PASS** (624 + 4 nuevas) |
| `npx vue-tsc -p tsconfig.app.json --noEmit` | PASS, sin errores |
| `node --import tsx --test server/tests/finance31Promises.sql.test.mjs` | **8/8 PASS** |
| `node --import tsx --test server/src/services/__tests__/*.test.ts` | **375/375 PASS** (incluye 5 nuevas de `debtHoldEligibility`) |
| `node --import tsx --test server/tests/financeFase{8,9,10}*.sql.test.mjs server/tests/financeReceiptBalance.sql.test.mjs` | **23/23 PASS** (bloque 3, sin cambios — confirmado que sigue intacto) |
| `npx tsc --noEmit -p tsconfig.server.json` | Sin errores nuevos (2 preexistentes, no relacionados, confirmados en archivos no tocados) |
| Revisión visual en navegador real (Vue real, no prototipo) contra laboratorio aislado | Importe del ciclo real confirmado en "Próximos 7 días" (S/ 70.00, 1 factura real); comparación de períodos muestra el tramo truncado correctamente; consola sin errores |

## 5. Commits locales

```
ce7a614 fix(finanzas): comparación de períodos usa el mismo tramo observado en ambos lados
d5c4f1c feat(finanzas): persistencia real de compromisos de pago y protección contra cortes indebidos
1700843 fix(finanzas): resolver importe exigible del ciclo con facturas reales
```

Todos sobre `79cd5f8` (base entregada por Codex), en la misma rama
`feature/facturacion-fase31b-20261128`. Sin push, sin merge a main.

## 6. Pendientes y riesgos reales (no inventados, registrados para continuar)

- **"Pagos de campo pendientes de validación administrativa"** (bloques 5
  y 6): no existe ningún soporte en el código actual (ni tabla, ni
  columna, ni concepto) — no se construyó esta funcionalidad desde cero
  en esta fase porque la regla comercial exacta (quién registra, qué
  estado tiene, cómo se valida) no está documentada. Requiere decisión
  explícita del propietario antes de implementarse.
- **Caja Chica (bloque 5)**: se verificó que categorías/responsables
  (fase 30) ya son reales y auditables y que `finance_record_payment`
  sigue siendo el único punto donde el efectivo entra a Caja Chica. No se
  hizo una auditoría exhaustiva de todo el módulo dentro del tiempo de
  esta fase — si el propietario tiene un pendiente concreto ahí, indicarlo
  para la siguiente pasada.
- **Seguridad y permisos (bloque 6)**: se verificó puntualmente la RLS de
  `finance_payment_promises` (mismo patrón que el resto de tablas
  financieras: solo ADMIN/SUPERADMIN/FACTURACION) y que
  `debtHoldEligibility`/`debtHoldService` siguen bloqueando toda operación
  real. No se hizo una auditoría de permisos de punta a punta de los 3
  roles sobre las 7 pestañas — pendiente si se requiere evidencia
  exhaustiva.
- **Evolución histórica de morosidad** (snapshots mensuales, bloque 4):
  sigue sin existir ningún corte histórico que reconstruir. Preparar
  snapshots requeriría activar una captura periódica — eso sí sería una
  automatización productiva nueva, fuera del alcance autorizado de esta
  fase ("no activar automatizaciones productivas").
- **Prorrateos autorizados** (bloque 3): no se encontró en esta fase
  ningún caso reportado pendiente distinto de lo ya validado en 31B.2; si
  el propietario tiene un caso real concreto, indicarlo.

## 7. Cambios visuales que deba atender Codex

Ninguno. Los tres cambios de esta fase son correcciones de datos
(importe real en vez de "no disponible", comparación con el tramo
correcto) dentro de los componentes ya diseñados por Codex — no se alteró
layout, tipografía, ni la estructura de las 7 pestañas.

## 8. Preparación necesaria para respaldo, despliegue y rollback

**Nada de esta fase está listo para producción todavía** — ni siquiera se
preguntó, por diseño:

- La migración de compromisos de pago es local y explícitamente **"no
  habilitada en producción"** — antes de considerarla, falta decidir cómo
  se expone en la interfaz (hoy el frontend ya tolera su ausencia vía
  `readPromises()`/`available:false`).
- Los cambios de `FinanceControl.vue`/`FinanceOverview.vue` no requieren
  ninguna migración — son compatibles con la producción actual tal cual
  está, pero de todas formas no se desplegó nada: falta la autorización
  expresa de despliegue del propietario, y antes de eso, su revisión
  visual.
- Recomendación para cuando se autorice: mismo procedimiento ya usado en
  fases anteriores (`scripts/frontend-consolidation-release.cjs`
  `prepare`/`build`/`deploy`/`verify`), alcance explícito en
  `deploy/consolidation-release-scope.json` limitado a los archivos de
  esta tabla, y la migración de compromisos se aplica aparte (con su
  propia autorización) solo cuando se decida habilitar esa
  funcionalidad en la interfaz real.

La aplicación local (Vite + laboratorio Postgres/PostgREST aislado) sigue
disponible para revisión visual, tal como se dejó en la sesión anterior.
