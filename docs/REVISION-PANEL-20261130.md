# Revisión puntual del panel de Facturación (30/11/2026)

Revisión posterior al despliegue de Fase 34 (`fbe4ca0`). **No es una fase nueva**: resuelve 4 dudas concretas sobre capturas del panel real. Todo lo siguiente es solo lectura contra producción (vía `supabaseAdmin` ejecutado dentro de un `docker exec` remoto — ninguna credencial salió del contenedor) más lectura de código/SQL local. **Cero escrituras, cero migraciones, cero despliegues, cero cambios de configuración.**

## Resultado en una línea por hallazgo

1. **S/220**: diferencia de alcance legítima (saldo inicial), no un error.
2. **Dos eventos `auto_generation_batch`**: comportamiento esperado (lote de 524 contratos dividido en 500+24), no duplicación.
3. **0 vs 310**: dos métricas distintas y ambas correctas (facturas reales vs. proyección de ciclo).
4. **193/198 vs 228/247 vs 101**: tres universos distintos y todos correctos; el único punto real de confusión es de **etiqueta**, no de cálculo (ver sección 4).

**No se encontró ningún error de lógica/backend/SQL confirmado. No se modificó ningún archivo de código esta sesión.**

---

## 1. Diferencia de S/220 en Inicio

**Causa exacta, confirmada con datos reales (no inferida):**

`finance_dashboard` (última versión real, `20261126110000_finance_collection_summary_phase9.sql`) define:

- `billed` = `sum(amount)` de facturas con `finance_origin='operational'` creadas en el período — **excluye explícitamente** `finance_origin='opening_balance'`.
- `pending`/`overdue` = `sum(amount_due)` de facturas `status='pending'` creadas en el período, **sin filtrar por `finance_origin`** — por lo tanto SÍ incluyen `opening_balance`.

Esto es intencional: "Facturado en el período" representa cargos operativos nuevos; "Saldo pendiente"/"Vencido" representan toda la deuda real pendiente, incluida la heredada (saldo inicial) al incorporar un contrato desde Excel.

**Verificado en vivo (producción, noviembre 2026, solo lectura):**

| Grupo | Facturas | Importe |
|---|---|---|
| `operational` / pendiente | 213 | S/13,360 |
| `opening_balance` / pendiente | **3** | **S/220** |
| **Total pendiente** | 216 | **S/13,580** |

Las 3 facturas de saldo inicial (`due_date` 23 y 25/11, todas antes de hoy): S/100 + S/60 + S/60 = **S/220**, exactamente la diferencia reportada.

**Verificación adicional (consistencia interna, también exacta):** vencido confirmado (S/12,585) + vence hoy (S/995) = S/13,580 = saldo pendiente. Confirmado por consulta directa agrupando por `due_date < hoy` / `= hoy`: `overdue=12585, dueToday=995, sumPending=13580`. Esto confirma que "Vencido confirmado" y "Vencen hoy" son subconjuntos exactos y correctos de "Saldo pendiente", sin solapamiento ni fuga.

**Veredicto: diferencia de alcance legítima, no un error.** Ver sección 5 para la etiqueta propuesta.

---

## 2. Generación automática y eventos de lote (30/11/2026, 07:56:38 hora Perú)

**Verificado por lectura directa de `admin_audit_log`:**

- Dos filas `auto_generation_batch`, `created_at` `12:56:38.184874Z` y `12:56:38.721678Z` (0.5s de diferencia), `entidad_id` distintos (`fae8ef6e…` y `0a756316…`), **cero contratos en común** entre sus listas `payload.contractIds` (500 y 24 contratos respectivamente, **total exacto 524** — coincide con el alcance autorizado documentado desde Fase 28).
- Causa: `server/src/services/invoiceScheduler.ts` divide la lista configurada (`FINANCE_AUTO_INVOICE_CONTRACT_IDS`) en lotes de `MAX_CONTRACTS_PER_CALL=500` (comentario del propio código: *"finance_generate_due_invoices_system rechaza más de 500 contratos por llamada... Se parte en lotes de como mucho 500"*). Cada lote usa su propio `operation_id` (`crypto.randomUUID()`) y por lo tanto genera su propia fila de auditoría — **por diseño, no por error ni por doble ejecución**.
- El disparo ocurrió exactamente 30 segundos después de que el contenedor backend arrancara (`INITIAL_DELAY_MS=30_000`), y el backend se recreó a las `12:56:06Z` durante el despliegue de Fase 34 — coincidencia de **horario**, no de causa: el scheduler solo corrió su barrido normal de arranque; Fase 34 no tocó `invoiceScheduler.ts` ni ninguna de las funciones `finance_generate_due_invoices*`.

**Configuración efectiva confirmada en el `.env` real de la VM (`/opt/smartrayco/.env`, no tocado por el despliegue — el overlay de Fase 34 solo reemplaza 2 archivos `.ts` de servicios ajenos a este scheduler):**

```
FINANCE_AUTO_INVOICE_ENABLED=true
FINANCE_AUTO_INVOICE_SCAN_INTERVAL_MINUTES=1440
```

**Evidencia de estado anterior al despliegue:** el mismo patrón de 2 filas `auto_generation_batch` por corrida, separadas por menos de 1 segundo, se repite **todos los días** desde el 26/11/2026 (confirmado leyendo el historial completo de `admin_audit_log`: pares el 26, 27 (×2), 28, 29 y hoy 30/11) — **anterior y ajeno a esta sesión**, no introducido por Fase 34.

**¿Facturas duplicadas?** Verificado por consulta directa: cero grupos `(contract_id, period_start)` con más de una factura no cancelada en noviembre 2026 (`duplicateGroups: 0` sobre 214 facturas). El propio mecanismo SQL ya es naturalmente idempotente entre lotes distintos: cada factura se crea solo si `not exists(... i.contract_id=c.id and i.period_start=cursor_date and i.status<>'cancelled')`, independientemente del `operation_id` usado.

**Veredicto: comportamiento correcto y preexistente. Sin duplicación de facturas. Sin bloqueo real.**

---

## 3. Próximos 7 días (tarjeta, 0) vs Próximo ciclo (gráfico, 310)

Son **dos mecanismos completamente distintos**, confirmado leyendo el código:

- **"Próximos 7 días"** (`FinanceControl.vue`, tarjeta "Atención de hoy"): cuenta contratos con una **factura real ya existente** (`invoices`, `status='pending'`) cuyo `due_date` cae entre hoy y hoy+7 (`financeCycleAmount.ts`: `i.due_date > today && i.due_date <= soonThrough`). La consulta que trae las facturas (`readOperationalSnapshot` en `financeOperationsData.ts`) **no tiene ningún filtro de mes/período** — trae *todas* las facturas `pending` del sistema, así que no hay recorte por "noviembre". El cálculo de "hoy+7 días" usa aritmética real de `Date` (`Date.parse(...)+7*86400000`), por lo que el cruce de mes (30/11→07/12) se calcula de forma nativa y correcta, sin bug de desborde de día.
  - **Por qué da 0 hoy**: por diseño, `finance_generate_due_invoices_system` nunca crea una factura con período futuro (`exit when cursor_date>today`). Ninguna factura de diciembre existe todavía el 30/11 porque su ciclo todavía no llega — 0 es el valor correcto, no una falla.
- **"Próximo ciclo"** (gráfico de Inicio, bucket `pendiente_futuro` de `finance_collection_summary`/`finance_contract_collection_status`): es una **proyección** sobre la modalidad/día de facturación y el último pago real del contrato — nunca mira si existe un documento de factura. Cuenta contratos cuyo ciclo comercial todavía no vence (ni está en gracia, ni vencido), sin importar si ya tienen una factura emitida para ese ciclo.

**Veredicto: ambas correctas. Ningún defecto de corte mensual ni de cruce de mes. Son universos distintos (facturas reales vs. proyección de ciclo) — no deben igualarse.**

---

## 4. Contadores y alcances de morosidad

| Cifra | Universo exacto | Fuente |
|---|---|---|
| Inicio: 193 clientes / **198 contratos** | Contratos con **al menos una factura real vencida y confirmada** (`finance_reconciled && due_date<hoy`) | `FinanceControl.vue`, grupo `overdue` |
| Morosidad, encabezado: 228 clientes / 247 mensualidades | **Todas** las facturas vencidas pasadas al componente — confirmada **y** por conciliar juntas | `FinanceDebtList.vue` línea de cabecera, usa `props.invoices` directo (no aplica el filtro `situation`) |
| Exportación: **198 registros** | Facturas vencidas agrupadas por contrato, filtradas a `situation==='confirmed'` (el filtro por defecto) | `FinanceDebtList.vue`, `exportRows()` sobre `groups.value` |
| Gráfico de ciclo: 101 contratos "Ciclo vencido" | Proyección `vencido_sin_prorroga` (modalidad/día/último pago) — **no** mira facturas reales acumuladas | `finance_collection_summary` |

**Confirmado por lectura del código:**

- **198 (Inicio) = 198 (exportación)**: coincide exactamente porque ambos aplican el mismo criterio ("confirmada", agrupado por contrato) sobre el mismo universo de facturas vencidas. Esto es la prueba de consistencia interna que el pedido original pedía verificar.
- **228/247 ≠ 198**: el encabezado de Morosidad **no respeta el filtro** `situation` (`Deuda confirmada`/`Por conciliar`/`Con compromiso`) — siempre suma ambas situaciones juntas, por diseño del componente (sirve como "panorama completo" por encima de la tabla filtrada). Esto es consistente, pero es la única causa real de que el encabezado parezca "no coincidir" con el filtro visible encima de él. **No es un error de cálculo, es una etiqueta ambigua** (ver Codex, punto A).
- **101 ≠ 198**: "Ciclo vencido" es la proyección de UN ciclo comercial (vía modalidad/día/último pago), mientras que "198 contratos con deuda vencida" es la cuenta real de **todas** las mensualidades vencidas acumuladas, incluidas varias de un mismo contrato y contratos sin modalidad confirmada (que el gráfico manda aparte a `sin_configurar`, nunca a `vencido_sin_prorroga`, por diseño explícito de `finance_contract_collection_status`: *"Un contrato sin modalidad/dia confirmado NUNCA se cuenta como al dia ni como vencido"*). Son métricas legítimamente distintas: deuda acumulada real vs. estado del ciclo vigente.

**Veredicto: sin errores de cálculo. Tres universos distintos y correctos. Un solo punto de confusión real: el encabezado de Morosidad no indica que ignora el filtro de situación.**

---

## 5. Especificación para Codex (solo texto/UI — ningún cambio de lógica)

### A. Aclarar alcances de indicadores y contadores

- `src/components/facturacion/FinanceOverview.vue`: en las tarjetas "Facturado en el período" y "Saldo pendiente del período" (línea ~54), agregar un `title`/subtítulo explícito: *"Facturado"* = solo cargos nuevos del período (excluye saldo inicial heredado); *"Saldo pendiente"* / *"Vencido confirmado"* = toda la deuda real pendiente, **incluye saldo inicial** de incorporaciones Excel. Sugerencia de texto: `<small>Cargos operativos conciliados (no incluye saldo inicial)</small>` / `<small>Incluye saldo inicial heredado</small>`.
- `src/components/facturacion/FinanceOverview.vue` línea 48 (`bucketNames`): agregar un tooltip/leyenda junto al gráfico de ciclo aclarando que es una **proyección por modalidad de facturación**, no un conteo de facturas reales vencidas — para no compararlo mentalmente con el contador de "Con deuda vencida".
- `src/components/facturacion/FinanceControl.vue` grupo `soon` (línea 22, "Próximos 7 días"): agregar subtítulo *"Solo facturas ya emitidas; los ciclos futuros todavía no generan factura"* para que no se lea como "nadie vence pronto".
- `src/components/facturacion/FinanceDebtList.vue` línea 25 (cabecera `<small>{{clientes}} · {{mensualidades}}</small>`): aclarar explícitamente que esa cifra es la suma de **ambas situaciones** (confirmada + por conciliar) sin importar el filtro activo — texto sugerido: `<small title="Incluye deuda confirmada y por conciliar, sin importar el filtro de situación activo">{{...}} clientes · {{...}} mensualidades (todas las situaciones)</small>`.

### B. Nombres comprensibles en Auditoría para `auto_generated`/`auto_generation_batch`

- `src/components/facturacion/FinanceOperations.vue` línea 61 (`eventLabels`): faltan las dos claves. Agregar:
  ```
  auto_generated: 'Factura generada automáticamente',
  auto_generation_batch: 'Lote de generación automática',
  ```

### C. "Sistema" como responsable solo cuando los datos lo acrediten

- Mismo archivo, línea 45 (`actor_name:...??e.actor_id`): hoy, si `actor_id` es `null`, se muestra vacío (nunca "Sistema"). Cambiar la resolución para mostrar **"Sistema"** únicamente cuando `e.nuevo?.systemGenerated===true` (marca explícita que solo pone `finance_generate_due_invoices_system`, nunca la variante de usuario real `finance_generate_due_invoices`) **y** `e.actor_id` es `null` — nunca inferir "Sistema" de un `actor_id` nulo por sí solo (podría tener otra causa). Ejemplo: `actor_name: people.data?.find(...)?.full_name ?? (e.nuevo?.systemGenerated ? 'Sistema' : e.actor_id)`.

### D. Diferenciar "lote sin cliente" de un vínculo de cliente realmente faltante

- Mismo archivo, líneas 42-46: para una fila `auto_generation_batch`, `entidad_id` es el **id del lote** (nunca una factura ni un contrato), por lo que `customer`/`contract` quedan vacíos y hoy se muestran como *"Cliente sin vínculo disponible"* (línea 78) — el mismo texto que usaría una factura real con un vínculo roto. Agregar un caso explícito: cuando `e.accion==='auto_generation_batch'`, mostrar en vez de eso algo como *"Lote de `{{contractIds.length}}` contratos"* (dato ya disponible en `e.nuevo.payload.contractIds`), y reservar *"Cliente sin vínculo disponible"* exclusivamente para filas de un solo documento (`auto_generated`, `payment`, etc.) sin cliente resuelto.

### E. Aclarar Desde/Hasta y Emisión/Vencimiento en Facturas

- `src/components/facturacion/FinanceWorkspace.vue` línea 98 (filtro "Desde"/"Hasta"): filtra por `created_at` (vía RPC `finance_list`, `i.created_at>=p_from...`), **no** por el período que cubre la factura (`period_start`/`period_end`) ni por su vencimiento. Agregar texto de ayuda junto al filtro: *"Filtra por la fecha en que la factura quedó registrada en el sistema, no por el período que cubre."*
- Línea 103 (columna "Emisión / vence"): "Emisión" muestra `created_at` (momento real de inserción en el sistema) y "vence" muestra `due_date`. Para facturas generadas automáticamente, `due_date` coincide siempre con `period_start` (mismo valor por diseño de `finance_generate_due_invoices_system`), pero `created_at` puede ser **posterior** si la generación se recuperó tras una caída o se agrupó en un lote tardío — igual que ocurrió hoy mismo (ver sección 2). Agregar un `title` a la columna: *"Emisión = fecha de registro en el sistema (puede ser posterior al período si hubo una recuperación); Período = ciclo que cubre; vence = fecha de vencimiento (coincide con el inicio del período en facturas automáticas)"*.

**Ningún campo, columna ni archivo backend/SQL necesita cambiar para lo anterior — es exclusivamente texto/tooltips sobre datos ya calculados correctamente.**

---

## 6. Validación y resultado

- **Reutilizado**: lectura de las definiciones SQL reales (`finance_dashboard`, `finance_collection_summary`, `finance_contract_collection_status`, `finance_generate_due_invoices_system`) ya cubiertas por `server/tests/financeFase9CollectionSummary.sql.test.mjs` y `server/tests/financeRecoveredRpcs.sql.test.mjs` — no se repitió esa suite completa porque no se encontró ningún defecto que la vuelva necesaria.
- **Verificación específica de esta revisión**: 4 consultas de solo lectura contra producción (agrupación de facturas de noviembre por origen/estado, lectura de los 2 eventos `auto_generation_batch` y su historial, chequeo de duplicados por `(contract_id, period_start)`, lectura del `.env` real del backend) — todas ejecutadas dentro de un `docker exec` remoto, nunca con la credencial de servicio en este contexto.
- **Archivos modificados**: ninguno.
- **Commits locales**: ninguno (nada que commitear).
- **Bloqueo real**: ninguno. No hay nada que detenga la incorporación progresiva desde Excel por este motivo — los 4 puntos revisados son, en conjunto, comportamiento correcto con oportunidades de aclaración textual (sección 5), no defectos funcionales.
