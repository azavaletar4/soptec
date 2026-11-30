# Fase 33 — Reconciliación de migraciones, corrección de prueba frágil, validación en navegador

Base: `3013592` (cierre de Fase 32C — migración de compromisos ya aplicada
en producción, autorizada expresamente). Worktree
`finanzas-fase30-integracion`, rama `feature/facturacion-fase31b-20261128`
(publicada en `origin`). Solo trabajo local en lo demás: sin merge a main,
sin nuevas escrituras en producción, sin cortes/reconexiones reales.

## 1. Reconstrucción de las 5 migraciones financieras históricas faltantes

Al leer `supabase_migrations.schema_migrations` de producción (solo
lectura) se encontró algo mejor que "reconstruir": **las 4 migraciones
reales (cubren las 5 versiones) ya existían, commiteadas, en la rama
`feat/finanzas-fase2-20261124`** — nunca fusionada a esta rama. Se
recuperaron tal cual (verificado texto por texto contra lo capturado de
producción con `pg_get_functiondef`, idéntico):

| Archivo recuperado | Versión en producción |
| --- | --- |
| `20261126140000_finance_opening_balance_phase12.sql` | `20261125202606` |
| `20261127090000_finance_opening_advance_periods_phase13_1.sql` | `20261126001316` |
| `20261127100000_finance_due_invoice_generation_phase14.sql` | `20261126034822` |
| `20261129090000_finance_fase21_mass_incorporation_guards.sql` | `20261126192135` y `20261126192320` (la segunda solo reaplicó el mismo archivo real tras un error de truncado de comentarios en un intento anterior — un solo archivo cubre ambas) |

Se insertaron en su posición cronológica correcta (entre la Fase 10 y la
Fase 29 ya existentes en esta rama). **No se reaplicaron contra
producción ni se modificó su historial** — son archivos nuevos para este
repositorio/rama, ya reales en producción.

`20261203090000_finance_recovered_rpcs_phase32c.sql` (la migración de
Fase 32C) se **recortó**: ya no redefine lo que estas 4 migraciones
recuperadas cubren (`finance_cycles_between`, `finance_last_covered_period`,
`finance_due_invoice_preview`/`finance_generate_due_invoices`/`_system`,
`finance_opening_balance_preview`/`commit`, `finance_correct_opening_anchor`,
`finance_pon_matrix`/`finance_collection_summary`/`finance_history`).
Queda solo con lo que **sigue sin archivo de origen verificable en
ninguna rama** de este repositorio:

- `finance_contract_collection_status` (7º parámetro `is_courtesy`) —
  búsqueda exhaustiva en phase7c/12/13.1/14/21/17/26: ninguna lo define
  con 7 argumentos, solo lo *llaman* así desde phase12 en adelante.
  Probablemente aplicado alguna vez vía SQL directo, no un
  `apply_migration` rastreado.
- El bloque completo de **pago mixto** (`finance_cash_status`,
  `finance_record_payment_mixed`, `finance_mixed_receipts`,
  `finance_reverse_mixed`, y las 4 tablas de soporte). Su origen real **sí
  se identificó**: `20261130090000_finance_caja_bridge_phase26.sql`
  (misma rama externa) — pero esa migración integra Caja Chica completa
  (`caja_daily_closures`, `caja_assert_open`, disparador
  `finance_cash_payment_bridge` sobre `invoice_payments`, etc.).
  **Deliberadamente no se adoptó ese archivo completo** por estar fuera de
  alcance explícito ("Caja Chica queda postergada"). Se mantiene solo el
  texto exacto ya capturado de producción para las 4 funciones de pago
  mixto, documentando su origen real en vez de ocultarlo.

**Hallazgo relevante para el propietario**: producción ya tiene el puente
completo Caja Chica ↔ Facturación en vivo (confirmado por lectura:
`caja_assert_open`, `caja_close_day`, `caja_finance_daily`,
`caja_movement_audit`, `caja_movement_guard`, `caja_owner_withdraw`,
`caja_reopen_day`, `caja_reverse_movement`, columnas nuevas en
`caja_chica_movimientos`, y un disparador `finance_cash_payment_bridge`
en `invoice_payments` que registra automáticamente en Caja Chica todo
pago en efectivo desde que el pago mixto se habilitó el 27/11). Esta
sesión **no construyó ni tocó nada de eso** — solo lo documenta porque
afecta directamente la validación del pago mixto (ver sección 4).

**Validación en laboratorio (orden y compatibilidad)**:
`financeRecoveredRpcs.sql.test.mjs` ahora carga la **cadena real** en su
orden histórico verdadero (Fase 7C → 12 → 13.1 → 14 → fase21 → 32C
recortada) en vez de una reconstrucción propia. **10/10 subpruebas PASS**
— confirma que las 4 migraciones recuperadas aplican limpio en secuencia
y son compatibles con las funciones ya existentes en esta rama
(Fase 29/30/31b1).

## 2. Corrección de la fragilidad por zona horaria

`financeImportCommit.sql.test.mjs` calculaba `today` con `current_date`
crudo (zona horaria de la sesión/contenedor, normalmente UTC) y lo pasaba
como fecha de inicio a `finance_import_commit`, que valida contra
`(now() at time zone 'America/Lima')::date`. Entre las 00:00 y ~05:00 UTC
(19:00–00:00 del día anterior en Lima) ambas fechas caen en días de
calendario distintos y la prueba fallaba con "fecha de inicio inválidos"
— confirmado real: el commit anterior cayó exactamente en esa ventana
(2026-11-30, ~00:05–00:22 UTC).

**Causa: la prueba, nunca la lógica de negocio** — la validación de
"fecha de inicio no futura en Lima" es correcta y no se tocó.

**Corrección**: `today` ahora se calcula exactamente igual que la función
(`now() at time zone 'America/Lima'`), eliminando la dependencia de la
hora real de ejecución. Se agregó una subprueba nueva y determinista que
fija la sesión a `Pacific/Kiritimati` (UTC+14) — una brecha de 19 horas
con Lima, suficiente para garantizar días de calendario distintos **en
cualquier momento real**, sin esperar a que cambie la hora — y confirma
que `finance_import_commit` acepta la fecha de Lima y rechaza la fecha
"cruda" de la sesión cuando esta última sería futura en Lima. **7/7 PASS**,
incluida la ejecución real durante la propia ventana de divergencia.

**Hallazgo adicional, no corregido (fuera del alcance pedido)**: el mismo
patrón de bug (`current_date` crudo en vez de Lima) existe en otros 2
archivos de prueba preexistentes, confirmado real ejecutándolos durante
esta misma ventana de divergencia:

- `financeFase9CollectionSummary.sql.test.mjs` — falla "vence_hoy" porque
  `billing_day` se deriva de `extract(day from current_date)`.
- `finance31Promises.sql.test.mjs` — falla "vigente_incumplido" porque
  usa `current_date-1` para simular una fecha pasada.

No se tocaron (el pedido fue exclusivamente `financeImportCommit`); quedan
documentados como pendiente para una sesión futura con el mismo patrón de
corrección ya probado aquí.

## 3. Compromisos de pago: BD instalada vs. flujo integrado y validado

Verificado por lectura (sin tocar producción): el commit del backend
desplegado hoy en la VM es `3c93ed2` y el del frontend es `37d117a9044b`
(`docker ps` en la VM, solo lectura).

- **BD instalada: SÍ.** La migración `finance_payment_promises_phase31b1`
  está aplicada en producción (confirmado en Fase 32C): tabla + 3 RPC
  existen y responden.
- **Backend desplegado consume la protección: NO.** `debtHoldEligibility.ts`
  en el commit `3c93ed2` (desplegado) **no tiene el parámetro
  `activePromises`** ni ninguna referencia a `finance_payment_promises` —
  es una versión anterior a esa fase. `debtHoldService.ts` en ese mismo
  commit tampoco la referencia.
- **Frontend desplegado tiene UI para crear/ver compromisos: NO.** Cero
  coincidencias de `finance_save_payment_promise`/
  `finance_payment_promises_for_contract` en `src/` del commit `37d117a`.
- **Cortes reales**: siguen 100% bloqueados en código en el commit
  desplegado (`FINANCE_TECHNICAL_BLOCK`, confirmado) — sin riesgo activo
  sin importar lo anterior.

**Conclusión explícita**: "BD instalada" ✔, "flujo integrado y validado en
producción" ✘. La protección existe hoy solo como objetos de base de
datos disponibles para un futuro despliegue de código — validada de punta
a punta en el laboratorio de esta misma sesión (sección 5), no en
producción real. No se activó nada adicional ni se tocó el backend/frontend
desplegados.

## 4. Pago mixto: sin tocar el interruptor, validado

`finance_cash_settings.enabled` **no se modificó** (sigue `true`, estado
dejado por el propietario desde el 27/11). Validación de funcionamiento:

- **Laboratorio SQL** (`financeRecoveredRpcs.sql.test.mjs`): pago mixto de
  2 medios, idempotencia, rechazo de medio repetido, anulación completa
  sin duplicar, y el *gate* real (bloqueado si `enabled=false`) — todo
  dentro de las 10/10 subpruebas de la sección 1.
- **Laboratorio de navegador** (sección 5): no se ejercitó el formulario
  de pago mixto específicamente en esta sesión (sí Morosidad/compromisos,
  PON, próximas mensualidades) — queda como siguiente paso concreto, no
  como pregunta abierta que bloquee el resto.
- **Nota de compatibilidad real** (sección 1): en producción, cada pago en
  efectivo registrado desde que se habilitó (27/11) activa también
  `finance_cash_payment_bridge`, registrando un movimiento en Caja Chica
  automáticamente — confirmado por lectura de `pg_trigger`. El laboratorio
  de esta sesión no replica ese puente (fuera de alcance), así que la
  validación de pago mixto aquí cubre la función en sí, no su efecto
  colateral real en Caja Chica.

No se deja como pregunta sin resolver: el pago mixto **funciona
correctamente** en todo lo que esta sesión pudo validar; lo no cubierto
(formulario de navegador, efecto en Caja Chica) queda listado como
pendiente concreto en la sección 7, no como bloqueo.

## 5. Validación funcional en navegador (datos sintéticos, conexiones aisladas)

Se construyó un laboratorio aislado reutilizando el contenido real ya
probado (mismo fixture/catálogo que `server/tests/financeLab.mjs`, más
la cadena real de migraciones de la sección 1): Postgres 17 + PostgREST
v14.17 + Caddy (solo para anteponer `/rest/v1`, que PostgREST no sirve
nativo) en una red Docker propia, **sin ninguna credencial ni conexión a
Supabase real**. Sesión inyectada vía JWT local (HS256, secreto generado
para este laboratorio, mismo mecanismo ya usado antes en
`scripts/inventory-auth-lab/runtime/fase31b-visual-lab/mint-tokens.mjs`)
— nunca se tocó el formulario de login real ni credenciales reales.

Durante la puesta en marcha se encontraron y corrigieron 3 brechas
**del esquema sintético de laboratorio** (no de la aplicación):
`profiles.must_change_password`, `clients.phone` y 3 claves foráneas
(`invoices→clients`, `invoices→service_contracts`,
`service_contracts→zones`) que el fixture mínimo de pruebas SQL no
necesitaba pero el frontend real sí consulta.

**Validado con la aplicación Vue real, sin errores de consola**:

- **Inicio**: "Facturado en el período", "Saldo pendiente", "Vencido
  confirmado" con los montos sintéticos correctos; "Atención de hoy"
  clasificó correctamente 1 cliente con deuda vencida.
- **Morosidad**: listado real con atraso en días; **se creó un compromiso
  de pago real de punta a punta** desde el botón "Compromiso" (modal real,
  RPC `finance_save_payment_promise` real) — verificado persistido
  correctamente en la base de datos (`invoice_id`, `contract_id`, importe,
  motivo, fecha, actor) y reflejado en la UI como "Vigente".
- **Cobranza por PON**: matriz de 3 contratos sintéticos mostrando
  correctamente cortesía (Jorge Quispe, todos los meses "Cortesía"), sin
  condiciones comerciales (Lucía Mendoza, "Sin configurar") y vencido
  (Rosa Fernández, "S/ 80.00 Vencido" en el mes real correspondiente).
- **Próximas mensualidades**: vista previa de `finance_due_invoice_preview`
  con el mensaje real "3 contratos revisados. Ningún dato se escribió
  todavía", mostrando el único período pendiente elegible y 0 para
  cortesía/sin configurar — sin ejecutar la generación real.

Laboratorio desmontado al terminar (contenedores y red Docker
eliminados); `.env` restaurado a Supabase real tal como el propietario lo
dejó tras su propio login.

## 6. Archivos modificados

| Archivo | Cambio |
| --- | --- |
| `supabase/migrations/20261126140000_finance_opening_balance_phase12.sql` | Nuevo — recuperado de `feat/finanzas-fase2-20261124` |
| `supabase/migrations/20261127090000_finance_opening_advance_periods_phase13_1.sql` | Nuevo — ídem |
| `supabase/migrations/20261127100000_finance_due_invoice_generation_phase14.sql` | Nuevo — ídem |
| `supabase/migrations/20261129090000_finance_fase21_mass_incorporation_guards.sql` | Nuevo — ídem |
| `supabase/migrations/20261203090000_finance_recovered_rpcs_phase32c.sql` | Recortada: solo pago mixto + helper sin origen |
| `server/tests/financeRecoveredRpcs.sql.test.mjs` | Carga la cadena real de migraciones en vez de una reconstrucción propia |
| `server/tests/financeImportCommit.sql.test.mjs` | Fecha determinista en hora de Lima + subprueba de zona horaria |

## 7. Pendientes concretos

1. Validar el formulario de pago mixto en el navegador (no solo en SQL) —
   siguiente paso directo, infraestructura de laboratorio ya lista.
2. Decidir y, si se autoriza, desplegar el código (backend + frontend) que
   integra compromisos de pago — hoy solo vive en este repositorio local.
3. Aplicar el mismo patrón de corrección de zona horaria a
   `financeFase9CollectionSummary.sql.test.mjs` y
   `finance31Promises.sql.test.mjs` (mismo bug, no corregido por alcance).
4. Confirmar con el propietario si el pago mixto habilitado el 27/11 fue
   intencional (pendiente desde Fase 32C, sigue sin resolver — no se tocó
   el interruptor).
5. `20261203090000` (recortada) sigue sin aplicarse en producción — no
   urgente (producción ya tiene todo lo que recrea), pero su aplicación
   formal cerraría la reproducibilidad total de un entorno nuevo.

## 8. Commits locales (sobre `3013592`)

```
7764f5b fix(finanzas): corrige fragilidad por zona horaria en financeImportCommit.sql.test.mjs (Fase 33, bloque 2)
cc69467 feat(finanzas): recuperar las 4 migraciones financieras reales faltantes y reconciliar Fase 32C (Fase 33, bloque 1)
```

Sin merge a main. Pendiente publicar a `origin` (push normal) si se
autoriza en el mismo turno.

## 9. ¿Listo para solicitar autorización de Fase 34?

**Parcialmente.** El fundamento de RPC financieras ahora está reconciliado
con producción y probado en orden real (sección 1), la fragilidad de
prueba pedida está resuelta de forma determinista (sección 2), y hay
validación real de navegador de los flujos centrales (sección 5). Pero
**no** están cerrados: la integración desplegada de compromisos de pago
(sección 3, "BD instalada" ≠ "flujo integrado"), la confirmación del
propietario sobre el pago mixto (pendiente 4), ni la validación de
navegador del propio formulario de pago mixto (pendiente 1). Recomendación:
cerrar los pendientes 1 y 4 (ambos rápidos) antes de pedir autorización de
Fase 34; los pendientes 2, 3 y 5 pueden esperar a una fase posterior sin
bloquear nada operativo hoy.
