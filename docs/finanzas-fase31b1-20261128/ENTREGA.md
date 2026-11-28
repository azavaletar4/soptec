# Facturación — Fase 31B.1 · candidato local para revisión

Base recuperada: `da08674`, rama `feature/facturacion-fase31b-20261128`,
worktree `D:/SmartRayco/.worktrees/finanzas-fase30-integracion`.
El checkout principal y sus cambios ajenos se conservaron. No hubo push,
merge, despliegue, consultas a producción ni migraciones en Supabase Cloud.

## Revisar

URL: <http://127.0.0.1:5191/scripts/tests/finance31.html#/facturacion>.
Frontend Vue real, sidebar real y sesión ADMIN sintética. Servidor y navegador
se dejan activos por petición del propietario. El transporte de esta URL es
exclusivamente sintético; no usa credenciales ni inicia la API productiva.
No es otro prototipo HTML: la entrada de laboratorio monta `FacturacionView.vue`.

Para volver a iniciarlo, desde el worktree:

```powershell
node scripts/finance31-preview.mjs
node scripts/tests/finance31-browser.mjs --review
```

El laboratorio reutiliza las fixtures anteriores de las fases 3, 4 y 26:
96 contratos en tres PON, más de 25 por PON, doce meses, mensualidades
conciliadas y por conciliar, pagos, reversos, beneficios, cortesías y anticipos.
Las fixtures solo se importan desde `scripts/tests`; no forman parte del
grafo de entrada productivo. La CSP impide conexiones externas reales.
Recargar la página reinicia los datos sintéticos.

## Cambios por pantalla

| Pantalla | Resultado |
| --- | --- |
| Inicio | Cinco indicadores propios; comparación de emisión/recaudación, evolución de ingresos, estados del ciclo, medios y PON; alertas que abren morosidad, conciliación y condiciones comerciales. |
| Cobranzas | Matriz anual compacta, cinco columnas fijas, modalidad celeste/verde, celda pendiente abre cobro y celda liquidada abre historial. Orden y filtros procesan la PON completa, con paginación visual posterior. Cobranza rápida utiliza el formulario existente; se conservan Excel, anticipos y condiciones. |
| Facturas | Documentos y mensualidades, sin indicadores repetidos. Menú contextual, cobro bloqueado sin conciliación, edición limitada y eliminación deshabilitada para preservar documentos. Los controles SQL y RLS existentes siguen vigentes. |
| Morosidad | Listado de mensualidades vencidas, cliente/contrato, PON, importe, atraso, vencimiento y compromiso; cobrar, historial y copia manual de mensaje. Gráficos de antigüedad y PON. Separación confirmada/por conciliar. |
| Beneficios | Pantalla propia de referidos S/25, 3+1, descuentos, exoneraciones y cortesías; historial de ajustes reales y accesos a los flujos vigentes. No se aplica un referido sin instalación confirmada desde una función nueva. |
| Reportes | Apertura anual para comparar meses; emisión, recepción bruta, reversos, recaudación neta, aplicaciones, recuperación histórica y ajustes diferenciados. Ingresos por servicio/PON/medio/responsable. CSV con alcance identificado. |
| Auditoría | Cronología de solo lectura, responsable, identidad cuando hay vínculo, operación, importe disponible, motivo y valores anteriores/posteriores. Fecha Perú y filtros por rango, usuario, cliente y operación. |

“Al día” del ciclo y deuda de una factura son conceptos distintos. La matriz
ahora prioriza la etiqueta **Saldo vencido** cuando hay una mensualidad
confirmada atrasada, sin cambiar el algoritmo comercial ni ejecutar acciones
técnicas. El indicador de ciclo del dashboard dice explícitamente que no
representa el saldo de las facturas.

La separación de importes por conciliar consulta las facturas directamente:
el RPC de matriz vigente excluye esos documentos de sus celdas monetarias.
No se mezclan con saldo confirmado. Si cambian los totales o aparecen
contratos duplicados durante la lectura de páginas, se solicita actualizar.

## Compromisos: cambio de esquema únicamente en laboratorio

`scripts/lab/finance31-payment-promises.sql` crea una tabla de acuerdos y
`finance_save_payment_promise`. Es necesaria porque el esquema previo no
almacena fecha/importe prometido. No está en `supabase/migrations` y no se
aplicó en ningún entorno compartido.

El RPC exige usuario financiero activo, factura pendiente conciliada,
importe hasta el saldo, fecha válida y motivo. Es idempotente, conserva
acuerdos anteriores, audita y no modifica pagos, deuda, equipos o servicios.
Solo se concede lectura directa; toda escritura pasa por el RPC.
El frontend detecta la ausencia del esquema y deshabilita Compromiso sin
impedir la consulta de morosidad. Activarlo fuera del laboratorio requiere
revisión y autorización de una migración separada.

## Validación

| Comprobación | Resultado |
| --- | --- |
| `npm.cmd run test:fetch-timeout` | 617/617, incluidas cuatro pruebas nuevas de paginación global, respuesta incompleta, etiqueta de atraso y centavos/fechas. |
| `vue-tsc -p tsconfig.app.json --noEmit` | PASS. |
| `npm.cmd run build` | PASS. Advertencia de tamaño de chunks de ApexCharts; sin dependencias añadidas. |
| Recibo/saldo + resumen de cobranza + cortesías | 19/19 nodos de prueba, PostgreSQL 17 aislado sin red. |
| Nuevos compromisos | 6/6 nodos, SQL real: idempotencia, conservación de deuda/dinero, sustitución histórica, roles, escritura directa y entradas inválidas. |
| Integridad financiera existente | 23/23 nodos, SQL real. |
| Caja y pagos mixtos existentes | 16/16 nodos, SQL real. |
| Matriz, anticipos y promoción 3+1 existentes | 25/25 nodos, SQL real. |
| Navegador | 46 comprobaciones: siete pantallas, escritorio 1600 px y móvil 390 px, consola sin errores, paginación y filtros sobre más de 25 contratos, celdas, compromisos, cuatro cobros y recibos. Evidencia: `NAVEGADOR.json`. |

Las tres suites históricas de integridad, Caja y PON se ejecutaron desde
`.worktrees/finanzas-fase2-20261124`, reutilizando sus fixtures y la migración
de Caja ya existente allí. Se verificó equivalencia de contenido, normalizando
solo CRLF/LF, de las migraciones financieras 2/3/4, ruta de pagos, store y
componentes de recibo entre ambos worktrees. No se reconstruyó ese motor.

Las pruebas SQL y el navegador tienen alcances diferentes: el navegador
comprueba los componentes reales con transporte sintético; las suites SQL
comprueban transacciones y permisos contra PostgreSQL. No se certificaron
operaciones productivas ni se usaron datos reales.

La primera ejecución frontend dentro del sandbox falló en `uv_os_get_passwd`
del cargador tsx de Windows; la misma suite pasó fuera del sandbox. Un fallo
inicial de responsive se corrigió y se repitió la revisión completa. No se
ocultan fallos pendientes bajo un resultado de compilación.

## Capturas

- [Inicio](01-inicio.png)
- [Cobranzas](02-cobranzas.png)
- [Facturas](03-facturas.png)
- [Morosidad](04-morosidad.png)
- [Beneficios](05-beneficios.png)
- [Reportes](06-reportes.png)
- [Auditoría](07-auditoria.png)

## Archivos y alcance

Producto: `FinanceWorkspace.vue`, `PonCollections.vue`, `finance.css`;
nuevos `FinanceOverview.vue`, `FinanceOperations.vue`, `FinancePlot.vue` y
`src/lib/financeExperience.ts`. Se utilizan Vue, Supabase, ApexCharts y los
flujos financieros existentes. No hay cambios de dependencias, scheduler,
servicios de red, store de pagos ni componentes de recibo.

Validación: `financeExperience.test.ts`, `finance31Promises.sql.test.mjs`,
`scripts/lab/finance31-payment-promises.sql`, `scripts/finance31-preview.mjs`,
`scripts/tests/finance31*` y cuatro fixtures reutilizadas de fases anteriores.
Continuidad: `ESTADO_DESARROLLO.md` y este directorio de evidencias.
El SHA exacto del candidato queda en el recibo local
`scripts/inventory-auth-lab/runtime/finance31/CANDIDATO.json` tras el commit.

## Límites y pendientes reales

- Revisión visual del propietario pendiente; no supone autorización de publicación.
- Evolución histórica mensual de morosidad pendiente: faltan cortes históricos
  de saldo. Se informa en Reportes, sin inventar una serie a partir del saldo actual.
- Compromisos requieren aplicar la propuesta SQL por separado antes de
  habilitarse fuera de laboratorio. No existe ejecución automática de promesas.
- La lectura completa de PON y listados prioriza exactitud de filtros; una zona
  muy grande requiere varias consultas y puede necesitar agregación específica
  de backend en una fase autorizada posterior.
- Exportar Facturas incluye la página visible; matriz exporta la PON del filtro
  de servidor; morosidad/auditoría exportan todos los resultados filtrados;
  Reportes exporta agregados y comparación del período, no documentos individuales.
- Referidos muestra hasta 100 registros recientes globales con alcance explícito;
  los créditos disponibles se consultan en el historial del contrato existente.
- Ninguna acción envía WhatsApp, corta/reconecta o modifica Caja Chica como si
  todos los medios fueran efectivo. Mensajes manuales solo se preparan para copiar.

No desplegar, fusionar ni avanzar de fase sin autorización expresa.
