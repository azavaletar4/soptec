# Fase 31B — Implementación real sobre la base de Fase 30 (28/11/2026)

Base: rama `integration/finanzas-fase30-sobre-produccion-20261128` (commit
`8abbfd2`, igual a lo desplegado en producción). Candidato en rama propia
`feature/facturacion-fase31b-20261128`. Nada desplegado, ninguna migración
aplicada, cero escrituras en producción.

## Corrección obligatoria #1 — investigada con evidencia real, SIN bug encontrado

Se construyó una prueba de regresión real (`server/tests/financeReceiptBalance.sql.test.mjs`,
Postgres 17 real y aislado, migraciones reales fase2-4) para el escenario
exacto reportado: cobro completo de S/50 sobre deuda de S/50. Resultado:
`amount_due` queda en `0.00`, `status='paid'`, y `finance_receipt` devuelve
`periods[0].balanceAfter='0.00'` — correcto. Se revisó también el otro punto
de entrada real de pagos (`ContractFinanceSummary.vue`, ficha del cliente) —
reutiliza los mismos `PaymentReceipt.vue`/`finance_receipt`, sin lógica
propia. **No se encontró la inconsistencia descrita en el código real** — se
agregó la prueba igual, como protección permanente de este comportamiento.
Si el propietario observó el problema en el prototipo estático de Fase 31A
(datos ficticios) o en un caso con saldo a favor previo no descrito, se
necesita un caso puntual reproducible para seguir investigando.

## Matriz de cobranzas — mejoras reales en `PonCollections.vue`

- **Cobro directo**: pulsar una celda con saldo cobrable (parcial/pendiente/
  vencido) abre el formulario de cobro de una vez (reutiliza
  `finance_month_detail` + la función `pay()` ya existente) — ya no pasa por
  el modal de detalle. Pagadas/exoneradas/adelantadas/sin facturación siguen
  abriendo el detalle con historial, sin cambios.
- **Columnas Día y Mensualidad**: nuevas columnas fijas junto a Cliente/
  Contrato (datos ya existentes en `finance_pon_matrix`, solo exposición
  visual nueva).
- **Densidad Compacta/Cómoda**: selector con Compacta por defecto, filas y
  tipografía más chicas; se recuerda en `localStorage` (por dispositivo,
  nunca enviado al servidor).
- **Ordenamiento** (nombre/cintillo/día de pago) y **filtros rápidos**
  (cortesías/suspendidos/por conciliar): client-side, sobre la página
  cargada (25 contratos) — los datos ya vienen en la respuesta del RPC, no
  se tocó `finance_pon_matrix`. Limitación documentada: para zonas con más
  de 25 contratos, orden/filtro no cubren las páginas siguientes todavía;
  extenderlo a toda la zona requeriría un parámetro nuevo en el RPC
  (pendiente, no implementado en esta fase).
- **Recordar última zona y "ver año completo"**: `localStorage`.
- **Separación deuda confirmada / por conciliar**: nueva fila de totales de
  la página (`Deuda confirmada` vs `Por conciliar`), además del total ya
  existente de toda la zona filtrada. Aclarado explícitamente que "Caja neta
  del año" es dinero recibido por todos los medios, no el efectivo físico de
  Caja Chica.
- **12 meses, colores por modalidad, encabezados/columnas fijos, mes
  actual resaltado, zonas reales (no ficticias)**: ya existían, verificados
  sin cambios.

`FinanceWorkspace.vue`: la pestaña "Resumen financiero" pasa a llamarse
"Inicio" (diseño aprobado en Fase 31A). Sin otros cambios — la matriz sigue
siendo la vista principal de Cobranzas; una "Cobranza rápida" paralela
queda **pendiente** para una fase futura, no se construyó ahora.

## No reconstruido / reutilizado tal cual

Pago mixto (`finance_record_payment_mixed`, confirmado existente y
correctamente restringido en producción vía lectura solo-GET: `403
permission denied for function` — existe, service_role sin permiso, tal
como se espera), promociones 3+1, pago adelantado, permisos ADMIN/
SUPERADMIN, conciliación Excel, auditoría — **ningún cambio**, cero riesgo
nuevo introducido ahí.

## Pruebas ejecutadas

- `server/tests/financeReceiptBalance.sql.test.mjs` — 3/3 PASS (completo,
  parcial, protección contra doble registro).
- Restaurado `server/tests/financeLab.mjs` + 2 catálogos + fixture (solo
  test, sin código de producción) desde `feat/finanzas-fase2-20261124` —
  esto desbloqueó 2 suites que ya existían en este worktree pero no podían
  correr: `financeFase8ReuseLegacyBillingDay` (3/3 PASS),
  `financeFase9CollectionSummary` (6/6 PASS),
  `financeFase10Courtesy` (7/7 PASS),
  `cajaChicaResponsablesCategoriasFase30` (10/10 PASS, Fase 30).
- `npm run test:fetch-timeout` (suite frontend-lib completa) — 613/613 PASS,
  sin regresión.
- `vue-tsc -p tsconfig.app.json --noEmit` — limpio.
- `npm run build` — exitoso.

## Pendientes identificados (no simulados como resueltos)

- Orden/filtros de la matriz por PON, más allá de la página cargada
  (requeriría extender `finance_pon_matrix`).
- "Cobranza rápida" como vista paralela a la matriz.
- Separación deuda confirmada/por conciliar en los Reportes (tab aparte de
  Facturación) — hoy solo está en la propia matriz.
- Validación de pago mixto/promoción 3+1/adelantado en este ciclo: no se
  repitió (ya validada contra producción real en Fase 30.3); no se tocó su
  código en esta fase.

## Commit candidato

Rama `feature/facturacion-fase31b-20261128` sobre
`integration/finanzas-fase30-sobre-produccion-20261128` (`8abbfd2`).
Archivos modificados: `src/components/facturacion/PonCollections.vue`,
`src/components/facturacion/FinanceWorkspace.vue`. Archivos de prueba
nuevos: `server/tests/financeReceiptBalance.sql.test.mjs`,
`server/tests/financeLab.mjs`, `server/tests/financialIntegrity.fixture.sql`,
`docs/finanzas-20261124/catalogo.json`,
`docs/finanzas-20261124/catalogo-suplemento.json`.
