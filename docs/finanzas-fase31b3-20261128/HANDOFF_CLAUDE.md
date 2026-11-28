# HANDOFF_CLAUDE — Facturación 31B.3

## Punto de partida y autorización

Continuar en `D:/SmartRayco/.worktrees/finanzas-fase30-integracion`, rama
`feature/facturacion-fase31b-20261128`. Base de este pulido: **b1cfaa1**.
El diseño general de siete pestañas está aprobado para continuar. Esta fase
solo autoriza trabajo local, datos sintéticos y revisión visual.

**No autoriza push, despliegue, migraciones remotas, activación de compromisos,
cambios financieros, RLS, scheduler, cortes o comunicaciones reales.**
El SHA final está en el recibo local ignorado por Git:
`scripts/inventory-auth-lab/runtime/finance33/CANDIDATO.json`.

## Qué cambió

- `PonCollections.vue`, `finance32-matrix.css`: medidas coherentes de las cinco
  columnas fijas en compacto/cómodo, capas sticky de encabezado/esquinas/totales,
  importes tabulares más legibles y columna del mes actual discreta, solo para
  el año actual. No se alteró carga, filtrado, saldo ni flujo de cobro.
- `FinanceControl.vue`: los grupos de hoy/próximo ciclo/gracia muestran
  **importe del ciclo no disponible** y, separadamente, saldo acumulado de
  todos los períodos. El acumulado nunca se rotula como exigible del día.
- `FinanceWorkspace.vue`, `FinanceDebtList.vue`: Morosidad conserva PON,
  agrupación/detalle y antigüedad. Se ocultan sus controles de período y se
  informa que consulta deuda vencida acumulada a la fecha actual de Perú.
- `FinancePlot.vue`, `financeChartLabels.ts`: moneda sobre barras únicamente
  si el ancho por categoría/serie permite leerla; fondo de contraste y
  ocultación en móvil. Tooltips, porcentajes, totales y tablas exactas siguen.
- `FinanceOverview.vue`: comparación muestra ambos rangos exactos; advierte
  cuando el actual contiene fechas futuras y el anterior tiene otro corte.
- `finance32.css`: alineación de indicadores, filtros/textos consistentes,
  foco visible y cronología de auditoría más compacta, sin acciones de edición.

Los cambios son de presentación. No cambiaron `server/`, `supabase/`, API,
RPC, RLS, scheduler, store de pagos ni dependencias.

## Pendiente lógico 1: importe exigible del ciclo

**Evidencia:** `finance_pon_matrix.rows[].collection` expone estado comercial,
`nextDueDate`, `graceEndDate` y fecha del último pago. La respuesta incluye
mensualidad de lista y celdas mensuales, pero no identifica qué facturas
constituyen el importe exigible de ese ciclo comercial.

`FinanceControl.amount()` suma facturas pendientes conciliadas de los
contratos del grupo. Para hoy/próximos/gracia comprende todos los períodos,
incluidas mensualidades futuras ya emitidas. Eso es **saldo acumulado**,
no importe que vence hoy. Tampoco la suma de `monthly_fee` del resumen de
cobranza demuestra deuda exigible.

No inferir ese importe usando `monthly_fee`, último pago, suma del mes ni
igualdad casual entre `due_date` y `nextDueDate`. No hacer una regla comercial
nueva en el frontend. La interfaz mantiene “no disponible” hasta tener una
fuente autorizada que vincule ciclo, facturas y saldo exigible.

**Para una fase backend autorizada:** acordar qué documentos pertenecen al
ciclo y cómo intervienen parciales, anticipos, apertura histórica, cortesías,
3+1 y gracia. Solo después proponer una respuesta con importe y documentos
verificables, manteniendo aparte saldo acumulado y deuda vencida.

**Pruebas necesarias:** cliente con deuda histórica y ciclo actual pagado;
histórico + ciclo pendiente; parcial; anticipo; varios servicios del mismo
cliente; cortesía; apertura; 3+1; documento por conciliar; vencimiento sin
factura. Comprobar importes contra documentos, nunca contra tarifa supuesta.

## Pendiente lógico 2: comparación de períodos

El rango actual de `FinanceOverview` es `from/to` del filtro. El rango anterior
lo prepara `comparisonPeriod()` con corte en `min(to, hoy Perú)`.

Ejemplo al 28/11/2026:

- Actual mensual: **01/11–30/11**, anterior: **01/10–28/10**.
- Actual anual: **01/01–31/12/2026**, anterior: **01/01–28/11/2025**.

Por tanto, “mismo corte” no está garantizado si el actual incluye días futuros.
Se muestran los dos rangos y una advertencia; no se cambió cálculo financiero
ni parámetros del RPC en esta fase. Ocultar meses futuros del gráfico no
normaliza por sí solo los totales de la consulta ni los vuelve comparables.

Antes de corregir cálculos, Claude debe acordar si se comparan períodos
completos o el mismo tramo observado y aplicar esa definición a ambos lados.
No corregirlo sustituyendo dinero recibido por aplicado o por ajustes.

Además, `pending`, `overdue` y ajustes vigentes son valores actuales de los
documentos de la cohorte; no prueban el saldo que existía en un cierre pasado.
**Evolución histórica mensual de deuda sigue pendiente de snapshots.**

**Pruebas necesarias:** mes en curso, mes cerrado, año en curso, rango libre,
febrero/año bisiesto, fecha Perú frente a UTC, registros futuros, reversos
recibidos en otro período y ausencia de datos previos. Verificar límites
exactos de ambos RPC y coincidencia de gráficos, totales y CSV.

## Contratos API/RPC que se conservan

| Fuente | Entrada / salida relevante | Uso y limitación |
| --- | --- | --- |
| `finance_pon_matrix` | `p_zone`, `p_year`, `p_page`, `p_search`, `p_state`; devuelve `rows`, `total`, `totals`, `monthlyTotals` | Paginación de 25 del servidor; frontend ordena/filtra la zona completa. Meses por inicio de período. `collection` no trae importe exigible del ciclo. |
| `finance_dashboard` | `p_from`, `p_to`, `p_zone`; `billed`, `received`, `receivedGross`, `reversed`, `pending`, `overdue`, `discounts`, `historicalRecovery`, `series`, `methods`, `zones`, `administrators` | Emisión, recepción/reverso y saldos actuales son conceptos diferentes; las fechas del filtro deben explicitarse. |
| `finance_search_contracts` | `p_search`, `p_zone`; contratos con identidad, servicio, mensualidad y conciliación | Búsqueda existente por nombre/DNI/cintillo/contrato. Se mantiene selección explícita cuando hay varios contratos. |
| `finance_history` | `p_contract_id`; pagos, ajustes, créditos y auditoría | Último pago e historial; respetar límites y estados de reversión. |
| `finance_contract_cycle_status` | `p_contract_id`; mensualidad y siguiente ciclo/cobertura | Contexto de cobro rápido; no convertir mensualidad en deuda. |
| REST autorizado `invoices` | Facturas con saldo/conciliación y relación `service_contracts!contract_id` | Morosidad lee pendientes vencidas de todos los períodos; el filtro temporal de otras pestañas no se aplica. |
| `finance_payment_promises` / `finance_save_payment_promise` | Lectura/RPC de la propuesta local de 31B.1 | **No habilitado en producción.** Su ausencia se presenta sin soporte disponible; no migrarlo automáticamente. |
| `POST /api/invoices/payments` | `requestId`, `contractId`, `invoiceIds`, `amount`, `method`, `reference`, `reason`, `parts` si mixto | Flujo existente, confirmación y recibo. Sin modificación de idempotencia, permisos, transacción o conexión a equipos. |

La lectura completa de matrices/facturas se conserva. Optimizarla con un RPC
agregado por cliente puede ser útil a mayor escala, pero requiere otra fase
autorizada; no sustituirla por totales de la página visible.

## Validación de esta fase

- **624 pruebas frontend PASS**, incluyendo dos pruebas nuevas de espacio
  disponible para etiquetas monetarias y supresión en móvil/series vacías.
- **Typecheck y build PASS**; advertencia existente de chunks ApexCharts.
- **85 comprobaciones Chrome PASS**, consola `[]`, entrada y router Vue reales.
- **360 contratos sintéticos, 120/PON**; navegación, cinco páginas de la zona,
  compacto/cómodo, desplazamiento horizontal/vertical y posiciones sticky
  verificadas mediante coordenadas del navegador, no solo estilos declarados.
- Siete pestañas en **1366×768**, **1920×1080** y **390×844**. Se mantiene la
  regresión de cobros completo/parcial/mixto/anticipado y recibos del ensayo.
- No se repitieron auditorías SQL generales: el backend no cambió y su
  validación de 31B.2 se conserva como antecedente, no como prueba nueva.

Las pruebas de UI usan transporte sintético aislado; no certifican operaciones
reales ni reemplazan autorización para producción. No se aplicó ninguna
migración. Evidencias y capturas: `ENTREGA.md` y `NAVEGADOR.json` de esta carpeta.

## Retomar y revisar

Aplicación Vue real: <http://127.0.0.1:5192/facturacion>, sesión ADMIN y datos
de prueba. Se dejan servidor y Chrome abiertos. Reinicio desde este worktree:

```powershell
node scripts/finance32-preview.mjs
node scripts/tests/finance31-browser.mjs --phase33 --review
```

La entrada real ejecuta `src/main.ts`, App y router. El bootstrap sintético
está fuera del grafo productivo; el servidor local no carga credenciales
productivas y bloquea conexiones externas. Recargar reinicia solo datos de
prueba. Cualquier publicación o cambio de esquema debe detenerse para recibir
autorización expresa, sin deducirla de la aprobación visual.
