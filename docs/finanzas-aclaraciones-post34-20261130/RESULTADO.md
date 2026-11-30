# Aclaraciones visuales posteriores a Fase 34

Implementación local de la sección 5 de [REVISION-PANEL-20261130.md](../REVISION-PANEL-20261130.md). No constituye una nueva fase funcional ni una corrección de los cálculos auditados por Claude.

## Aislamiento y base

- Base: commit local de Claude `4624012a56dc99a80d68a9245c36d581f565a0ab`, rama `feature/facturacion-fase31b-20261128`, worktree original limpio al iniciar.
- Rama de este trabajo: `fix/finance-aclaraciones-post34-20261130`.
- Worktree independiente: `D:/SmartRayco/.worktrees/finance-aclaraciones-post34`. No se modificaron los archivos del worktree de Claude ni los cambios previos del worktree principal.
- No se encontró `AGENTS.md` en el repositorio, en la base seleccionada ni en los directorios padre. Se siguieron las restricciones explícitas del pedido y el informe.
- Sin push, merge ni despliegue. No se conectó a producción para esta implementación.

## Archivos de aplicación

| Archivo en `src/components/facturacion/` | Aclaración |
| --- | --- |
| `FinanceOverview.vue` | Cargos nuevos sin saldo inicial; pendiente y vencido incluyen apertura heredada. El gráfico cuenta contratos previstos por modalidad, separado de facturas emitidas y deuda vencida acumulada. |
| `FinanceControl.vue` | “Facturas por vencer · 7 días” y ayuda visible sobre facturas ya emitidas frente a ciclos futuros. Las unidades siguen siendo clientes y contratos. |
| `FinanceDebtList.vue` | Total general de clientes y mensualidades con ambas situaciones; explica que los filtros de tabla afectan resultados y exportación. Exportación y pie indican contratos o mensualidades según el modo. |
| `FinanceOperations.vue` | Etiquetas comprensibles para eventos automáticos. “Sistema” exige actor nulo y `systemGenerated === true`; conserva nombres o identificadores registrados. Los lotes muestran la cantidad disponible, o explican que falta ese dato, y los documentos sin cliente conservan su aviso de vínculo faltante. El detalle mantiene el tipo técnico. |
| `FinanceWorkspace.vue` | Ayuda de Desde/Hasta sobre fecha de registro, columna “Emisión / vencimiento” y tooltip que distingue registro, período y vencimiento, incluida recuperación tardía. |

No se modificaron backend, SQL, importes, cálculos, filtros, scheduler, permisos, Caja Chica ni pagos mixtos. La diferencia legítima por saldos iniciales se explica; no se ajusta ni se oculta.

## Validación

- `npm.cmd run build`: PASS. Ejecuta `vue-tsc -b` (typecheck de aplicación y configuración) y `vite build`. Vite conserva su aviso de chunks mayores de 500 kB; no bloquea el build.
- `git diff --check`: PASS.
- `node scripts/tests/finance-post34-browser.mjs`: PASS, 31 comprobaciones. Resultados detallados en [NAVEGADOR.json](NAVEGADOR.json).
- Aplicación, router y componentes reales servidos por `node scripts/finance32-preview.mjs`, con el transporte sintético existente. URL de Supabase `.invalid`, sin `.env`, sin backend y con CSP que bloquea conexiones externas. Cero solicitudes externas registradas por CDP; cero operaciones sobre clientes reales.
- Chrome usa un perfil temporal independiente. En este entorno requiere ejecución fuera del sandbox: el primer intento restringido agotó el tiempo de `Runtime.enable`; la ejecución autorizada pasó y generó la evidencia.
- Comprobados escritorio de 1366 y 1920 px y móvil de 390 px: sin desbordamiento horizontal de página. Las tablas mantienen su desplazamiento interno existente.
- Casos específicos: lotes de 500 y 24 contratos, lote sin cantidad disponible, documento con cliente, vínculo faltante, actor nulo con marca booleana verdadera/falsa o texto `"true"`, actor humano con marca automática e identificador de actor sin perfil resuelto. No se inventan responsables ni cantidades.
- Comprobado que el total general de Morosidad permanece igual al cambiar la situación de tabla; la exportación expresa su unidad y la deuda por conciliar sigue con cobro bloqueado.

El laboratorio utiliza cifras sintéticas. Las capturas validan presentación y comportamiento de la interfaz; no reproducen los importes de producción ni sustituyen el diagnóstico de Claude.

## Evidencia visual

- [Inicio y alcance de importes](01-inicio-1366.png).
- [Morosidad confirmada](02-morosidad-confirmada.png) y [por conciliar](03-morosidad-por-conciliar.png), con el mismo total general.
- [Fechas de Facturas](04-facturas-fechas.png).
- [Auditoría: lotes y responsables](05-auditoria-lotes.png) y [detalle técnico](06-auditoria-detalle.png).
- Móvil: [agenda de facturas emitidas](movil-inicio-aclaracion.png), [proyección de ciclos](movil-ciclos-previstos.png), [ayuda de fechas](movil-facturas-aclaracion.png), [alcances de Morosidad](movil-morosidad-aclaracion.png) y [Auditoría](movil-auditoria-aclaracion.png).

El script de navegador y esta evidencia acompañan el commit local para revisión previa a cualquier publicación.
