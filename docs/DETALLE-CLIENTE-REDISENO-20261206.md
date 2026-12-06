# Detalle de cliente — propuesta local para revisión visual

Estado: implementado y probado localmente. La estética queda pendiente de aprobación del propietario. Sin push, merge ni despliegue.

Commit de implementación: `f31a49b`. El segundo commit local contiene esta entrega, el laboratorio, las pruebas y las evidencias; consultar `git log -2 --oneline` en la rama de trabajo.

## Revisión

- Worktree: `D:/SmartRayco/.worktrees/detalle-cliente-20261206`.
- Rama: `ui/detalle-cliente-20261206`.
- Ejecutar desde ese worktree: `node scripts/client-detail-preview.mjs`.
- Aplicación: <http://127.0.0.1:5196/clientes/00000000-0000-4000-8000-000000000003?scenario=multiple>.
- Galería: <http://127.0.0.1:5196/revision/index.html>.
- Capturas y resultados: `docs/evidencias/detalle-cliente-20261206/`.

La vista previa compila App, AppLayout, router, Pinia, stores y componentes reales. Solo cambia la entrada del laboratorio para instalar datos y transporte sintéticos antes de iniciar la aplicación. No carga `.env`, no utiliza cuentas reales, bloquea escrituras no simuladas y no accede a equipos. El script de navegador bloquea además toda red externa. Las fachadas son SVG sintéticos locales. No se subieron archivos ni se registraron pagos.

## Continuidad y base

Base: `9539251`, `integration/ficha-onu-aprobada-20261205`. Es la integración final aprobada, con ajuste de composición `76856bd`, editor `8a024f0`, candidato `6898b0f` y confirmación del propietario registrada en `9539251`. No se tomó la primera propuesta como referencia final. Se reutilizan su paleta (`#f1f5f9`, blanco, borde `#dbe3ed`, azul `#0284c7`), bordes, sombras y jerarquía; no se modifican componentes ONU ni Editar información.

Comparación local con `93c322a` (punta reciente de Claude, `fix/finance-aclaraciones-post34-20261130`): los árboles de `src/views/clientes`, `src/components/clientes`, `src/stores/invoices.ts`, `src/lib/contractFinanceStatus.ts` y las migraciones de altas 35/35.1 son idénticos en la base. La integración ya contiene los avances hasta corte por deuda 39b. `main` y el worktree raíz no se usaron como base ni se modificaron. Sin fetch, cherry-pick, merge, rebase o cambios a otros worktrees.

## Implementación

| Archivo | Cambio |
| --- | --- |
| `src/views/clientes/ClientDetailView.vue` | Cabecera compacta, alcance global explícito, dos tarjetas por fila, dirección principal, enlace Ver servicio y acceso directo si solo hay uno. Key del contrato en la instancia incrustada. |
| `src/views/clientes/ClientServiceDetailView.vue` | Identidad compacta al abrir un contrato, retorno a Servicios del cliente, dirección/código destacados, seis pestañas y teclado, resumen de datos existentes, formulario comercial y conectividad/equipos en columnas, ubicación en columnas, galería adaptable y tickets como enlaces nativos. Guardado al inicio y final, en flujo normal. |
| `src/components/clientes/ClientIdentityHeader.vue` | Identidad común, contacto compacto, estado del titular y saldo global; slots conservan acciones y permisos del padre. |
| `src/components/clientes/clientDetail.css` | Estilos limitados a `.client-workspace`, sin cambios de layout global ni dependencias nuevas. |
| `src/components/clientes/ClientSectionCard.vue` | Clases de presentación; estilos nuevos solo se aplican dentro de la ficha. |
| `src/components/clientes/ContractFinanceSummary.vue` | Presentación explícita de facturas del contrato y saldo global, aviso de conciliación coherente, carga/error de facturas sin presumir cero. |

Las rutas y el deep link `?tab=fotos` se conservan. Las pestañas siguen siendo locales: cambiar de pestaña mantiene el mismo formulario y no añade entradas al historial. Los accesos desde Resumen no duplican formularios ni disparan consultas nuevas para llenar tarjetas. ONT, perfiles OLT, PPPoE y plan comercial siguen siendo conceptos separados. Los controles de equipo mantienen sus operaciones inmediatas.

## Aclaración financiera, sin nuevas reglas

La contradicción original estaba en dos condiciones independientes de `ContractFinanceSummary.vue`: el aviso aparecía con `!cycle.reconciled`, pero la tarjeta Deuda pendiente se mostraba siempre sumando `amount_due` de facturas `pending`. Con una cortesía sin conciliar y ninguna factura devolvía S/ 0 aunque el aviso aseguraba que no se mostraba deuda.

Ahora se llama **Pendiente en facturas del contrato** y explica que solo incluye registros cargados y no certifica deuda total ni estar al día. El aviso de conciliación conserva que deuda total, cobertura y próximo ciclo no están confirmados. La cortesía conserva su estado y su aviso propio; no oculta posibles facturas existentes. No se cambia la precedencia existente en `deriveContractFinanceStatus`, ni sumas, cobros, conciliación, cobertura, gracia, promociones, descuentos, cortes o automatizaciones.

Un fallo al consultar facturas muestra **No disponible** y permite reintentar; no presenta el arreglo vacío de recuperación como S/ 0 ni como Al día. Un fallo del ciclo conserva visibles las facturas consultadas correctamente. Son estados de transporte, no decisiones financieras.

## Correcciones funcionales acotadas

1. `fillFormFromContract` deja de sustituir dirección, GPS o zona ausentes por datos de contacto del titular. El formulario representa exclusivamente la instalación. Nuevo servicio también inicia esos campos en null, para no crear una ubicación supuesta. El resto de campos, validaciones y payload de guardado se mantiene.
2. La consulta de facturas tiene error explícito y `finally`, para no bloquear la inicialización del formulario ni convertir un fallo en cero. Sin cambios al store ni al backend.

## Hallazgos previos separados del diseño

- **Cambios sin guardar:** no existía `onBeforeRouteLeave`, dirty guard ni `beforeunload` en estas vistas. Los borradores sobreviven entre pestañas, pero se pierden al abandonar la ficha. Se conserva y prueba ese comportamiento; no se introdujo una nueva confirmación. `App.vue` ya usa `:key="route.fullPath"`, que desmonta la ficha al cambiar ruta/contrato; la prueba retrasa respuestas de la instancia anterior para verificar el aislamiento real.
- **Descuentos al abrir:** `loadContractDiscounts()` ya existía, pero en la base solo se invoca después de crear un descuento del contrato; no se llama en el montaje inicial. El listado inicialmente vacío puede decir Sin descuentos pendientes sin haber consultado. No se modificó esa carga ni su cálculo en esta propuesta. Pendiente para Claude: revisar ese punto de entrada y su tratamiento de errores antes de asumir que un listado inicial vacío confirma ausencia de descuentos.
- Las operaciones existentes de guardado pueden sincronizar NAP/zona y perfiles en los equipos si corresponde. No se reescribieron. El laboratorio solo ejecuta guardados con PPPoE sin vincular y ONT ya en la misma zona; la liberación de NAP se simula. No se validó ejecución contra OLT/MikroTik ni se debe interpretar la prueba local como evidencia sobre ellos.

## Validación y límites

- Typecheck: `node ../../node_modules/vue-tsc/bin/vue-tsc.js -b`.
- Build de aplicación normal: `node ../../node_modules/vite/bin/vite.js build --outDir dist/client-detail-production`.
- Build de vista previa: `scripts/client-detail-preview.mjs`, sin variables productivas.
- Navegador: `node scripts/tests/client-detail-browser.mjs`; 104 comprobaciones PASS, resultados concretos en `resultado.json`.
- Pruebas focalizadas de dinero/fechas, importes de ciclo, nombre de plan ONT y sincronización de zona: 41/41 PASS. Se reutilizan pruebas existentes, sin reescribir reglas.
- Escenarios: uno/múltiples servicios; direcciones, planes y estados distintos; incompleto; cortesía conciliada y sin conciliar; no conciliado con/sin facturas; facturas pendientes confirmadas; error de facturas; error de ciclo; respuestas tardías.
- Navegación de ida y vuelta, selección por Enter, flechas de pestañas, borrador entre pestañas, validación, error y éxito de guardado conjunto, creación sintética de Nuevo servicio sin ubicación supuesta, apertura y cierre de fotos con Escape, contrato exacto del payload, inventario/ONT/fotos/tickets/facturas correctos y controles por rol.
- Capturas: las seis pestañas a 1366×768, versiones completas de escritorio y las seis móviles a 390 px, selector móvil y verificación de ancho de página a 360 px. Sin scroll horizontal de página. Las tablas conservan su contenedor horizontal cuando es necesario.
- Pruebas de permisos son de UI y usan roles sintéticos; no sustituyen una prueba de RLS/backend en producción. No se modifican permisos de backend ni esquemas.
- No se prueba subida real de fotos, cobro real, sincronización con equipos ni otros módulos. El build conserva la advertencia previa de chunks grandes.
- Limitaciones del entorno resueltas: Chrome requiere permiso de ejecución; `tsx` falló dentro del sandbox con `uv_os_get_passwd ENOMEM` y sus 41 pruebas pasaron al repetir fuera del sandbox.

La comprobación automática de layout y la inspección de capturas son evidencia de implementación y adaptación; la aprobación estética corresponde al propietario.
