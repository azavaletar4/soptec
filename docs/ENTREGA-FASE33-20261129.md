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

**Actualización (cierre de Fase 33)**: el mismo patrón de bug
(`current_date` crudo en vez de Lima) se confirmó real en otros 2
archivos de prueba preexistentes, ejecutándolos durante esta misma
ventana de divergencia:

- `finance31Promises.sql.test.mjs` — fallaba "vigente_incumplido" porque
  usaba `current_date±N` para simular fechas futuras/pasadas de
  compromisos de pago. **Corregido** con el mismo patrón (fechas en hora
  de Lima) por afectar directamente la integración de compromisos que
  prepara la Fase 34 (sección 8) — sin tocar lógica de negocio. 8/8 PASS.
- `financeFase9CollectionSummary.sql.test.mjs` — falla "vence_hoy" porque
  `billing_day` se deriva de `extract(day from current_date)`. **No
  corregido**: no afecta pago mixto, compromisos de pago ni ninguna
  comprobación de esta entrega — queda como pendiente explícito (sección
  7) para cuando se trabaje esa fase.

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

## 4. Pago mixto: formulario validado en navegador real, interruptor sin tocar

`finance_cash_settings.enabled` **no se modificó** (sigue `true`, estado
dejado por el propietario desde el 27/11) — ni la pregunta de quién lo
habilitó se dejó bloquear nada: se validó el formulario igual, con el
interruptor como lo dejó el propietario.

**Validado de punta a punta en el navegador real** (`FinanceWorkspace.vue`,
modal "Registrar pago" → método "Mixto" → `MixedPaymentReceipt.vue`),
contra el laboratorio aislado con el backend real corriendo (sección 5):

- **Registro real**: 3 pagos mixtos distintos completados de punta a
  punta (Efectivo+Yape, Efectivo+Plin, Efectivo+Otros), cada uno con su
  propio número de recibo por medio (`RCI-2026-...`), saldo aplicado
  correcto y factura marcada `paid`.
- **Importes por medio**: cada combinación sumó exacto al saldo de la
  factura (S/80.00 en los tres casos, repartido 50/30, 20/60 y 50/30
  respectivamente) — el campo "Importe recibido" se recalculó solo y de
  forma correcta en cada caso.
- **Errores**: seleccionar un solo medio con los demás en cero fue
  rechazado por el formulario ANTES de llegar al servidor, con el mensaje
  real "Selecciona entre dos y cinco medios de pago." — validación
  cliente funcionando como se espera.
- **Prevención de doble envío**: un doble clic real (acción nativa del
  navegador, no dos clics separados) sobre "Confirmar pago" produjo
  exactamente **un** pago mixto (2 filas en `invoice_payments`, no 4) —
  confirmado en la base de datos. El guardado interno del componente
  (`paying.value`) y el `request_id` fijo por apertura del modal
  protegieron el envío, consistente con la idempotencia ya probada en
  SQL (sección 1).
- **Anulación**: "Anular pago mixto" con motivo revirtió ambos medios de
  un pago real (cada recibo pasó a "Anulado" en la UI), y se confirmó en
  base de datos que la factura volvió a `amount_due=80.00`/`pending` y
  ambos `invoice_payments` quedaron con `reversed_at` no nulo.

**Hallazgo real, no un defecto de la aplicación — causa encontrada y
cerrada**: los primeros intentos de confirmar un pago mixto en el
navegador devolvían "Error 500" sin ningún rastro en los logs de
Postgres/PostgREST. Causa real: `recordPayment` (pagos simples y mixtos)
pasa por el **backend** (`POST /api/invoices/payments`), no directo a
PostgREST — y el backend de esta sesión todavía no estaba corriendo
contra el laboratorio. Al levantarlo (`dev:api`, con los 7 schedulers de
red — TR-069/MikroTik/OLT/tráfico/alertas — explícitamente desactivados
por variable de entorno, confirmado en el log de arranque, cero conexión
a infraestructura real) se encontró el motivo exacto: el backend verifica
el JWT de sesión contra un JWKS real (`/auth/v1/.well-known/jwks.json`,
ES256), no contra un secreto compartido como PostgREST. Se completó el
laboratorio con un keypair ES256 propio, un JWKS servido por Caddy, y se
re-emitieron los tokens de prueba con ese mismo keypair — después de eso,
el flujo real funcionó sin ningún cambio de código. **Ninguna línea de
`src/` o `server/` se tocó para resolver esto** — fue enteramente una
brecha de la puesta en marcha del laboratorio.
- **Nota de compatibilidad real con Caja Chica** (ver también sección 1):
  en producción, cada pago en EFECTIVO registrado desde que el pago mixto
  se habilitó (27/11) activa también `finance_cash_payment_bridge`,
  registrando un movimiento en Caja Chica automáticamente — confirmado
  por lectura de `pg_trigger` contra producción. El laboratorio de esta
  sesión **no replica ese puente** (Caja Chica permanece fuera de alcance,
  sin ampliarla) — la validación aquí cubre el pago mixto en sí
  (registro, importes, duplicidad, errores, anulación), no su efecto
  colateral real en Caja Chica cuando el medio es efectivo. Queda
  documentado como dependencia real, no como pendiente de esta entrega.

## 5. Validación funcional en navegador (datos sintéticos, conexiones aisladas)

Se construyó un laboratorio aislado reutilizando el contenido real ya
probado (mismo fixture/catálogo que `server/tests/financeLab.mjs`, más
la cadena real de migraciones de la sección 1): Postgres 17 + PostgREST
v14.17 + Caddy + el **backend real** (`server/src/index.ts`, `dev:api`)
en una red Docker/proceso propio, **sin ninguna credencial ni conexión a
Supabase real**. Los 7 schedulers que tocan infraestructura real
(TR-069, MikroTik ×3, OLT, tráfico, alertas) se arrancaron
explícitamente desactivados por variable de entorno — confirmado en el
log de arranque, cero conexión a OLT/MikroTik/GenieACS real en ningún
momento; `debt-hold-scheduler` ya es un no-op permanente por diseño
(fase de conciliación); `invoice-scheduler` quedó inerte por su propio
default (requiere `FINANCE_AUTO_INVOICE_ENABLED=true` explícito, no
presente). Sesión y verificación de API vía un keypair ES256 propio de
este laboratorio (JWKS servido por Caddy en
`/auth/v1/.well-known/jwks.json`, igual al mecanismo real de Supabase
Auth que el backend ya exige) — nunca se tocó el formulario de login real
ni credenciales reales.

Durante la puesta en marcha se encontraron y corrigieron 4 brechas
**del esquema sintético de laboratorio** (no de la aplicación):
`profiles.must_change_password`, `clients.phone`, `service_contracts.plan_id`
sin su clave foránea a `plans` y 3 claves foráneas más
(`invoices→clients`, `invoices→service_contracts`,
`service_contracts→zones`) que el fixture mínimo de pruebas SQL no
necesitaba pero el frontend real sí consulta (PostgREST exige las FK
para resolver los `select=*,tabla(...)` anidados que usa la app).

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
- **Registrar pago → Mixto**: ver detalle completo en sección 4 (registro,
  importes por medio, error de validación, doble envío, anulación) — el
  único flujo que exigió completar el laboratorio con el backend real y
  el JWKS ES256.

Laboratorio completamente desmontado al terminar (contenedores Docker,
red Docker, proceso `dev:api` y proceso `dev:web` de este laboratorio,
todos detenidos); `.env` restaurado a Supabase real tal como el
propietario lo dejó tras su propio login; la pestaña de prueba se cerró,
dejando intacta la pestaña donde el propietario ya había iniciado sesión
real.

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
| `server/tests/finance31Promises.sql.test.mjs` | Mismo patrón de fecha determinista en hora de Lima |
| `ESTADO_DESARROLLO.md` | Bloque de continuidad actualizado in-place |

## 7. Pendientes concretos

1. Decidir y, si se autoriza, desplegar el código (backend + frontend) que
   integra compromisos de pago — hoy solo vive en este repositorio local
   (ver preparación completa en sección 10).
2. Aplicar el mismo patrón de corrección de zona horaria a
   `financeFase9CollectionSummary.sql.test.mjs` (mismo bug confirmado, no
   corregido por no afectar esta entrega).
3. Confirmar con el propietario si el pago mixto habilitado el 27/11 fue
   intencional (pendiente desde Fase 32C, sigue sin resolver — no se tocó
   el interruptor; no bloqueó la validación de esta fase).
4. `20261203090000` (recortada) sigue sin aplicarse en producción — no
   urgente (producción ya tiene todo lo que recrea), pero su aplicación
   formal cerraría la reproducibilidad total de un entorno nuevo.
5. Reconstruir `finance_contract_collection_status` (7 args) como
   migración propia — sigue sin archivo de origen verificable en ninguna
   rama (sección 1); bajo riesgo porque ya está capturada y probada en
   `20261203090000`, pero la "higiene de repositorio" queda incompleta.

## 8. Commits locales (sobre `3013592`)

```
701830c fix(finanzas): corrige fragilidad por zona horaria en finance31Promises.sql.test.mjs (Fase 33, cierre)
3cf7016 docs(finanzas): entrega de Fase 33 (reconciliación de migraciones, prueba determinista, validación real en navegador)
7764f5b fix(finanzas): corrige fragilidad por zona horaria en financeImportCommit.sql.test.mjs (Fase 33, bloque 2)
cc69467 feat(finanzas): recuperar las 4 migraciones financieras reales faltantes y reconciliar Fase 32C (Fase 33, bloque 1)
```

Sin merge a main. Pendiente publicar a `origin` (push normal) si se
autoriza en el mismo turno.

## 10. Preparación para Fase 34 (integración de compromisos de pago — BD ya instalada)

**Alcance de Fase 34** (propuesto, no iniciado): desplegar el código
backend + frontend que hace operativa la protección de compromisos de
pago (sección 3) — hoy la BD existe en producción pero ningún código
desplegado la consume.

**Commits exactos involucrados** — ninguno nuevo que crear: el código ya
existe en este worktree desde Fase 31B/32 (previo a esta sesión). Verificar
con `git log --oneline -- server/src/services/debtHoldEligibility.ts
src/components/facturacion` cuál es el rango exacto de commits a
incluir en el release antes de ejecutar nada; esta sesión no modificó
ese código (solo lo leyó para la comparación de la sección 3).

**Cambios pendientes de desplegar:**
- Backend: `debtHoldEligibility.ts` con el parámetro `activePromises`
  (protege por `invoice_id`, genérico, ya usado también para el caso de
  cobro de campo sin registrar — Fase 32C bloque 3) + el endpoint/lectura
  que alimenta `finance_payment_promises_for_contract` al llamador.
- Frontend: el componente de Morosidad con el botón "Compromiso" y su
  modal (validado end-to-end en el laboratorio de esta sesión, sección 5).

**Dependencias:**
- La migración `finance_payment_promises_phase31b1` **ya está aplicada en
  producción** (Fase 32C) — sin dependencia pendiente de base de datos.
- Ninguna dependencia de Caja Chica, pago mixto ni OLT/MikroTik.
- Los cortes reales deben seguir bloqueados en código
  (`FINANCE_TECHNICAL_BLOCK`) después del despliegue — confirmar que el
  commit a desplegar no lo retira (no hay ninguna indicación de que lo
  haga; verificar explícitamente como parte de `prepare`/`build`).

**Respaldo y rollback:**
- Respaldo: imágenes Docker actuales de `smartrayco-backend-wifitrial` y
  `smartrayco-frontend-consolidado` (commits `3c93ed2`/`37d117a`,
  confirmados corriendo hoy) antes de cualquier `deploy`.
- Rollback: volver a esas dos imágenes exactas — ninguna migración nueva
  se revertiría (la BD de compromisos ya estaba antes de este posible
  despliegue y seguiría existiendo después de un rollback, sin perder
  datos ya creados).
- Sin migraciones nuevas que acompañen este despliegue (la BD ya está).

**Verificaciones posteriores al despliegue (cuando se autorice):**
1. `verify` del script de release (`scripts/frontend-consolidation-release.cjs`)
   en verde.
2. Confirmar en vivo (lectura) que `debtHoldEligibility`'s `activePromises`
   sí se está consultando — p. ej. crear un compromiso de prueba
   desechable sobre un contrato sintético/de prueba ya existente (nunca
   uno real) y confirmar que aparece en la respuesta de elegibilidad.
3. Confirmar que `FINANCE_TECHNICAL_BLOCK` sigue presente — cortes
   todavía no deben ejecutarse después de este despliegue.
4. Confirmar en el panel real (navegador, usuario del propietario) que el
   botón "Compromiso" aparece en Morosidad y permite crear/cancelar un
   compromiso real, igual que se validó en el laboratorio de esta sesión.

**No se ejecuta nada de lo anterior en esta sesión** — queda preparado
para que el propietario autorice expresamente `prepare`/`build`/`deploy`
en un turno futuro.

## 11. ¿Listo para solicitar autorización de Fase 34?

**Sí, con una condición.** Todo lo pedido para cerrar esta fase está
hecho: pago mixto validado de punta a punta en navegador real (sección 4),
dependencia con Caja Chica documentada sin ampliar ese módulo (secciones
1 y 4), las dos pruebas de zona horaria revisadas (una corregida por
afectar esta entrega, la otra documentada y dejada fuera por alcance —
sección 2), y la preparación completa de Fase 34 (sección 10) con
commits, dependencias, respaldo, rollback y verificaciones.

**Bloqueo concreto restante, no técnico**: la Fase 34 tal como está
preparada en la sección 10 depende de código (`debtHoldEligibility.ts`
con `activePromises` + la UI de Morosidad) que ya existe en este
repositorio pero que esta sesión **no verificó en qué commit exacto
quedaría empaquetado** para el release — es un paso de 5 minutos
(`git log`/`git diff` contra el commit real desplegado) antes de
ejecutar `prepare`, no una investigación nueva. Ningún otro pendiente de
los listados en la sección 7 bloquea pedir autorización: son todos
mejoras de higiene o decisiones del propietario sin urgencia operativa.
