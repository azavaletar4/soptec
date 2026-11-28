# Facturación 31B.3 — pulido local para revisión visual

Base: `b1cfaa1`, worktree `finanzas-fase30-integracion`, rama
`feature/facturacion-fase31b-20261128`. Diseño aprobado conservado.

## Resultado

- Cobranzas: encabezados, cinco columnas y totales fijos verificados por
  coordenadas durante ambos desplazamientos y en las dos densidades.
  Importes más legibles y mes actual destacado sin alterar colores de estado.
- Inicio: importe del ciclo explícitamente no disponible; saldo acumulado
  separado y rotulado. No se deduce importe del día de una deuda histórica.
- Morosidad: selector temporal oculto, fecha de corte Perú y alcance de todos
  los períodos visibles; se conservan contrato/mensualidad y PON.
- Reportes: etiquetas monetarias sobre barras cuando cabe su texto, con fondo
  de contraste; desactivadas en móvil. Valores exactos, porcentajes y totales
  conservados. Rangos comparados explícitos y diferencia de corte documentada.
- Auditoría: menor separación vertical, detalles técnicos desplegables y
  lectura únicamente. Tipografía, botones, foco y filtros armonizados.

Pendientes lógicos, contratos API, archivos y pruebas para Claude:
[HANDOFF_CLAUDE.md](HANDOFF_CLAUDE.md).

## Pruebas

| Comprobación | Resultado |
| --- | --- |
| Suite frontend existente y nuevas pruebas | 624/624 PASS |
| Typecheck y build | PASS; advertencia existente por tamaño de chunks ApexCharts |
| Chrome real, entrada/router reales | 85 comprobaciones PASS; consola sin errores |
| Datos | 360 contratos, 120 por PON, más de 3000 mensualidades sintéticas |
| Tamaños | 1366×768, 1920×1080 y 390×844 |
| Cobros | Regresión completo, parcial, mixto, anticipado y recibos incluida |

El ensayo comprueba encabezados/esquinas, columnas y totales antes/después de
scroll, ambas densidades, última página de 20 contratos de una zona de 120,
alcance de Morosidad, etiqueta de importe no disponible y supresión monetaria
en móvil. Se usa el backend existente mediante transporte de prueba aislado;
no se acredita operación productiva. No se repitieron auditorías generales.

## Capturas

- [Inicio](01-inicio-1366.png)
- [Cobranzas, 1366](02-cobranzas-1366.png) · [1920](02-cobranzas-1920.png)
- [Scroll compacto](02-scroll-compacta.png) · [Scroll cómodo](02-scroll-comoda.png)
- [Facturas](03-facturas.png)
- [Morosidad](04-morosidad-contratos.png)
- [Beneficios](05-beneficios.png)
- [Reportes](06-reportes.png)
- [Auditoría](07-auditoria.png)

## Revisar

<http://127.0.0.1:5192/facturacion> — aplicación Vue real, con sesión ADMIN
y datos sintéticos aislados. Servidor y Chrome abiertos para revisión.
Código de laboratorio fuera de la compilación normal.

Cambios de producto limitados a ocho componentes/estilos de Facturación y
`src/lib/financeChartLabels.ts`; pruebas nuevas y documentación en esta carpeta.
Sin dependencias nuevas ni cambios de servidor, RPC, RLS, reglas, scheduler,
cortes o compromisos productivos. Sin migraciones, push ni despliegue.
El SHA exacto queda en el recibo local
`scripts/inventory-auth-lab/runtime/finance33/CANDIDATO.json` tras el commit.

La fase queda preparada para revisión visual; no autoriza producción.
