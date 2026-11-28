# Fase 31B.2 — optimización operativa, exclusivamente local

Base aprobada visualmente: `10612aa`. Rama conservada:
`feature/facturacion-fase31b-20261128`, worktree
`D:/SmartRayco/.worktrees/finanzas-fase30-integracion`.
No se regresó al diseño anterior ni se reconstruyó el motor financiero.

## Aplicación y datos

**Aplicación real local:** <http://127.0.0.1:5192/facturacion>.

Esta URL ejecuta `index.html`, `src/main.ts`, `App.vue`, el router con sus
guardas y `FacturacionView.vue` reales. El servidor local instala antes un
adaptador de sesión/datos sintéticos mediante `scripts/tests/finance32-app.ts`.
El adaptador no forma parte de `src/main.ts`, de la compilación normal ni
del frontend productivo. No hay una API productiva detrás de esta URL.
Se deja Chrome abierto con ADMIN de prueba y el servidor activo.

El laboratorio anterior sigue en
<http://127.0.0.1:5191/scripts/tests/finance31.html#/facturacion>:
monta los mismos componentes, con una entrada de laboratorio independiente.
La validación nueva utiliza la aplicación real de 5192.

Datos de la prueba ampliada: **360 contratos, 120 por PON y más de 3000
mensualidades**, con cliente de varios servicios, pagos completos/parciales,
anticipos, mixtos, reversos, documentos por conciliar, beneficios y cortesías.
Al recargar se reinician únicamente los datos sintéticos de esa pestaña.
La CSP prohíbe conexiones externas. No se inicia el servidor operativo Hono,
el scheduler ni ninguna integración de red.

Reinicio desde el worktree:

```powershell
node scripts/finance32-preview.mjs
node scripts/tests/finance31-browser.mjs --phase32 --review
```

## Implementación en componentes reales

| Pantalla | Cambio |
| --- | --- |
| Inicio | Agenda de vencen hoy, próximos siete días, gracia, deuda vencida y compromisos. Clientes únicos y contratos separados; importes de facturas conciliadas o acuerdos, nunca mensualidades supuestas como deuda. Cada indicador abre su listado filtrado. Período inicial mensual y conservación de filtros propios al volver de Reportes. |
| Cobranzas | Menor altura de cabecera, filtros, totales y filas; doce meses permanentes, cinco columnas fijas y scroll interno. Azul adelantado/verde cumplido. Colores propios para pagado, parcial, vencido, promoción, cortesía, futuro, exonerado y por conciliar. La etiqueta de saldo vencido también tiene color vencido aunque el ciclo comercial diga al día. |
| Cobranza rápida | Una coincidencia exacta permite avanzar directamente al contrato; varias coincidencias siguen exigiendo elegir el servicio. Contexto de zona, servicio, mensualidad, deuda conciliada, último pago y próximo ciclo mediante RPC existentes. Selección inicial de la mensualidad conciliada más antigua; se conserva la selección múltiple, la confirmación y el recibo. |
| Facturas | Estados y colores para pagada, pendiente, vencida, parcial, anulada y exonerada. Menú contextual conservado; ninguna acción nueva de borrado. |
| Morosidad | Modo inicial por contrato y modo por mensualidad, desglose expandible y cobro del documento correspondiente. Filtros por PON, antigüedad, conciliación y compromiso. Totales confirmados y por conciliar separados tanto en filas como en pie y exportación. |
| Beneficios | Cantidades de beneficiarios/aplicaciones e importes de ajustes vigentes reales. Referidos, 3+1, descuentos/exoneraciones y cortesías activas; las cortesías no se convierten en ingreso ni en descuento estimado. |
| Reportes | Análisis por período, servicio, PON, medio y responsable. Comparación con período anterior al mismo corte observado. Se omiten de las series los meses posteriores al mes actual; los meses observados con cero se conservan. No se rellena una evolución histórica de deuda inexistente. |
| Auditoría | Filas cronológicas más compactas; operación, actor, cliente, fecha Perú e importe destacados. Referencias técnicas y valores anteriores/posteriores permanecen dentro del desplegable. Solo lectura. |

Los gráficos circulares incluyen total central, cantidad/importe y porcentaje
en la leyenda. Los demás incluyen tabla desplegable de valores exactos y
total de cada serie. Tooltips con importe/cantidad exacta y participación.
Inicio prioriza atención diaria; las comparaciones y distribución por medios,
servicio y responsable se concentran en Reportes.

Los avisos de éxito caducan a los 6,5 segundos. El aviso general se limpia al
cambiar de pestaña. Los errores no usan ese temporizador. El mismo mecanismo
se aplica a matriz, conciliación, mensualidades y mensajes del recibo.
Aplicar filtros manualmente vuelve a consultar datos; navegar conserva los
períodos elegidos por pantalla.

## Validación y evidencia

| Verificación | Resultado |
| --- | --- |
| `npm.cmd run test:fetch-timeout` | **622/622 PASS**, incluidas cinco pruebas nuevas de estados, ausencia de factura, cortesías/promociones, exclusión de meses futuros, corte comparable y fechas válidas. |
| Typecheck `vue-tsc -p tsconfig.app.json --noEmit` | PASS. |
| `npm.cmd run build` | PASS; advertencia de tamaño de chunks ApexCharts, sin dependencias nuevas. |
| Recibo/saldo, resumen comercial y cortesías | **19/19 nodos de prueba PASS**, PostgreSQL aislado sin red. Pruebas existentes, sin alterar SQL. |
| Chrome, aplicación real | **67 comprobaciones PASS**, errores de consola `[]`; evidencia en `NAVEGADOR.json`. |

La revisión de Chrome cubre 1366×768, 1920×1080 y 390×844; paginación de
120 contratos por PON, filtros globales, cobro desde celda, dos modos de
morosidad, suma exacta por contrato, importes no conciliados bloqueados,
indicadores verificables de beneficios, CSV sin meses futuros, auditoría,
cobros completo/parcial/mixto/anticipado y recibos. Comprueba que un éxito
desaparece y que un error de pago sigue visible después del mismo intervalo.
La validación responsive espera el reajuste asíncrono de ApexCharts.

Las capturas de la ventana visible anterior se bloquearon en el capturador
de Chrome; se obtuvieron las evidencias en una instancia aislada headless
del mismo Chrome. La sesión visible se reabre para revisión del propietario.
Los fallos de inicialización del adaptador local y de sincronización del
ensayo responsive se corrigieron antes del PASS final; no se modificaron
guardas de autenticación de la aplicación.

La prueba visual usa transporte sintético. La regresión SQL comprueba
permisos e integridad del mecanismo existente por separado; no se certifica
ningún cobro real ni integración productiva desde estas pruebas.

## Capturas

- [Inicio, 1366×768](01-inicio-1366.png)
- [Cobranzas, 1366×768](02-cobranzas-1366.png)
- [Cobranzas, 1920×1080](02-cobranzas-1920.png)
- [Facturas](03-facturas.png)
- [Morosidad por contrato](04-morosidad-contratos.png)
- [Beneficios](05-beneficios.png)
- [Reportes](06-reportes.png)
- [Auditoría](07-auditoria.png)

## Archivos modificados

Producto:

- `FinanceWorkspace.vue`: navegación, períodos, búsqueda/cobro, estados y avisos.
- `FinanceControl.vue` nuevo: agenda operativa y acceso a sus listados.
- `FinanceOperations.vue`, `FinanceDebtList.vue` nuevo: morosidad, beneficios y auditoría.
- `PonCollections.vue`, `finance32-matrix.css` nuevo: densidad, etiquetas y colores.
- `FinanceOverview.vue`, `FinancePlot.vue`, `finance32.css` nuevo: gráficos y análisis.
- `FinanceReconciliation.vue`, `FinanceDueInvoices.vue`, `PaymentReceipt.vue`: avisos temporales.
- `financeExperience.ts`, `financeNotice.ts` y `financeOperationsData.ts`: presentación,
  fechas, lectura paginada y reutilización de consultas existentes.

Pruebas: `financeExperience32.test.ts`, `scripts/finance32-preview.mjs`,
`scripts/tests/finance32-app.ts`, `scripts/tests/finance32-browser.mjs`,
adaptaciones del ejecutor `finance31-browser.mjs` y fixtures reutilizadas.
Continuidad: `ESTADO_DESARROLLO.md` y este directorio.

No cambiaron servidor, API, definiciones RPC, RLS, migraciones, scheduler,
store de pagos, reglas comerciales ni integraciones OLT/MikroTik/WhatsApp.
El SHA del candidato queda en
`scripts/inventory-auth-lab/runtime/finance32/CANDIDATO.json` tras el commit.

## Pendientes para Claude Code y publicación

1. **Compromisos en producción siguen deshabilitados.** Se reutiliza únicamente
   la consulta/flujo de laboratorio preparado en 31B.1. La ausencia de tabla
   se presenta como soporte no disponible. No se preparó ni aplicó SQL nuevo.
2. **Evolución mensual de deuda:** faltan snapshots de saldos; requiere backend
   y definición de captura histórica. No se simula desde los saldos actuales.
3. **Escalabilidad del centro de control:** clientes únicos e importes se
   obtienen con matriz paginada y facturas autorizadas existentes. Si se
   necesitan tiempos menores con muchas zonas/varios miles de contratos,
   Claude Code deberá proponer un RPC agregado equivalente. No se amplió la API.
4. **Comparación sin base previa:** se informa ausencia de base positiva;
   no se inventa crecimiento ni se convierte un ajuste en recaudación.

La aprobación favorable de 31B.1 autoriza esta continuación local, no la
publicación de 31B.2. Requiere revisión visual final y autorización expresa
antes de cualquier acción en producción. Sin push, merge ni despliegue.
