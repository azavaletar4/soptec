# Detalle de cliente — entrega local para Claude

Estado: el propietario aprobó el diseño como base. Los retoques finales solicitados están implementados y probados localmente. Sin push, merge ni despliegue.

## Entrega actual: retoques finales sobre la base aprobada

Rama: `ui/detalle-cliente-20261206`. Worktree: `D:/SmartRayco/.worktrees/detalle-cliente-20261206`. Base compatible con los avances de altas y facturación de Claude: `9539251cbcaa3dd645172752c2c009c6a9cd50e2`, integración final aprobada de ONU. No se ha modificado ningún otro worktree.

| Commit completo conservado | Contenido |
| --- | --- |
| `f31a49b7fc2b02c45daa0494c8761f2a0f973285` | Rediseño de titular, selección de servicio y seis pestañas |
| `3b05a073e4c795e36fd3b57002d2402b834b869d` | Laboratorio, pruebas y primera entrega de evidencias |
| `4b2e12d07a8682b2b8ba24853293acdaf207c5f9` | Ajuste de interruptores, descuentos, acciones de facturas y fotos |
| `e162ed87645b54df5a28c217132a5f5de66c4f01` | Retoques finales: guardado único, resumen financiero, menú, fechas y contraste; pruebas y capturas finales |

El commit documental posterior actualiza este mismo informe y el bloque de continuidad; no modifica la implementación. Identificarlo con `git log -1 --format=fuller` en esta rama. Los apartados históricos de abajo conservan sus cifras y capturas originales y no sustituyen esta entrega actual.

Vista previa actual: <http://127.0.0.1:5196/clientes/00000000-0000-4000-8000-000000000003?scenario=single&tab=datos>. Galería final: <http://127.0.0.1:5196/revision/final/index.html>. Evidencias: `docs/evidencias/detalle-cliente-20261206/retoques-finales/` (18 capturas, `resultado.json`, `regresion.json`, `validacion.json` con hashes de fuentes).

### Archivos del retoque final y comportamiento

| Archivo | Alcance |
| --- | --- |
| `src/components/clientes/ClientServiceSaveBar.vue` | Una barra persistente en flujo normal, debajo de la cabecera móvil existente. Mide su altura con `ResizeObserver` y reserva margen de desplazamiento para el foco. Conserva errores visibles y un solo texto de alcance. Emite `save`; no modifica modelos ni guarda por su cuenta. |
| `src/components/clientes/ClientServiceActions.vue` | Menú Más acciones con nombre accesible, flechas, Home/End, Escape, Tab y cierre externo. Devuelve el foco al disparador cuando corresponde. |
| `src/views/clientes/ClientServiceDetailView.vue` | Retira la segunda barra, conecta la única al mismo handler, agrupa acciones con sus condiciones originales y conserva confirmaciones. Nuevo ticket como botón con SVG y la misma ruta/permiso. Singular/plural y fechas de presentación. |
| `src/components/clientes/ContractFinanceSummary.vue` | Ocho tarjetas en 4×2 y adaptación a dos/una columna. Etiqueta de generación histórica con límites de evidencia explícitos. Fechas completas con el formateador existente. Importes, condiciones, cálculos y consultas intactos. |
| `src/components/clientes/ClientActionIcon.vue` | Iconos SVG de ticket y Más acciones, siguiendo el patrón existente. |
| `src/components/clientes/clientDetail.css` | Barra, márgenes para foco, menú, columnas financieras y aumento leve de contraste. Sin alturas forzadas, truncamientos ni scroll interno nuevo. |
| `src/lib/__tests__/financeMoneyDateFormat.test.ts` | Casos de medianoche, fin de año y día bisiesto del formateador existente. |
| `scripts/tests/client-final-checks.mjs` | Pruebas nuevas de desplazamiento, foco, guardado, menú, fechas, plural y etiquetas financieras. |
| `scripts/tests/client-detail-browser.mjs`, `scripts/tests/client-detail-transport.mjs`, `scripts/client-detail-preview.mjs` | Reutilizan la regresión anterior y habilitan evidencia sintética del menú, envío de guardado y fechas; sirven la galería final. |

**Alcance real de guardar:** `handleSaveContract()` (`ClientServiceDetailView.vue:580`) conserva byte a byte su implementación previa. Guarda los campos de Datos del servicio y Ubicación en el payload del contrato seleccionado y después conserva las sincronizaciones existentes de perfil, IPTV y NAP. La barra dice “Guarda los campos de Datos del servicio y Ubicación.” Las operaciones explícitas de equipos/IPTV siguen aplicándose inmediatamente por sus handlers propios. No se añadieron autosave, permisos, confirmaciones, validaciones ni procesos. La barra conserva disabled/enviando y errores; existe una sola tanto en Datos como en Ubicación. Las pruebas recorren principio, medio y final, Tab y corrección de errores con los campos visibles debajo de la barra.

**Fuente de “Ya se generaron facturas automáticas”:** el indicador heredado `autoBilled` en `ContractFinanceSummary.vue:77` evalúa `finance_origin === 'operational' || finance_origin === undefined` en las facturas cargadas. `Invoice.finance_origin` (`src/types/domain.ts`) documenta expresamente que operational incluye scheduler **y manual**. Por tanto no demuestra siquiera el origen automático de cada registro y tampoco consulta el scheduler. Se conserva el predicado y la condición de cortesía; solo cambia la presentación a “Generación automática registrada”, “Hay facturas; origen automático sin confirmar” o “Sin antecedentes identificados”, más “No indica si la automatización está habilitada.” No se afirma “Con registros de generación automática” con un dato que no lo identifica. Sin nuevas consultas, banderas ni cambios de scheduler.

**Fechas:** se reutiliza `formatDateLima()` de `src/lib/financeMoney.ts`, que reordena el prefijo ISO sin `new Date()`. Facturas, periodos, tickets, último pago, auditoría y fechas ISO de la gestión IPTV conservan el día escrito. Las previsiones mantienen su cálculo; para la emisión construida con `Date` local se extraen año/mes/día locales antes de formatear, sin `toISOString()` que desplace el día. No se tocan inputs, payloads, fechas almacenadas ni reglas de vencimiento. La ficha muestra fechas completas `dd/mm/aaaa`.

### Validación actual

- Typecheck `node ../../node_modules/vue-tsc/bin/vue-tsc.js -b`: PASS.
- Build normal `node ../../node_modules/vite/bin/vite.js build --outDir dist/client-detail-production`: PASS; persiste la advertencia previa de chunks grandes.
- Build de la vista previa real con transporte sintético: PASS.
- Pruebas focalizadas: **42/42 PASS** (las 41 anteriores más el caso de fechas de medianoche/cambio de año/bisiesto).
- Navegador: **191 comprobaciones PASS**, incluidas la regresión anterior y las nuevas; **76 verificaciones focalizadas** registradas por el módulo final, además de sus acciones y las comprobaciones generales. `validacion.json` conserva las cifras exactas.
- Resoluciones: 1366 y 1600 px (4 columnas/2 filas); 1024 px (2 columnas); móvil 390 px (1 columna). Campos y errores accesibles con la barra presente; menú y confirmación de eliminar cancelada; permiso de SUPERADMIN/ADMIN/SOPORTE conservado; Nuevo ticket conserva contrato/ruta.
- Fechas verificadas con `Pacific/Honolulu`, `Asia/Tokyo` y `America/Lima`: mismo día visible para periodos almacenados y timestamps próximos a medianoche/fin de año. Sin modificar los datos.
- Se reutiliza la evidencia anterior de cortesía/Motivo, descuentos/subida de fotos y sus estados en `ajustes-controles/` cuando no ha cambiado su implementación. No se repite una auditoría de otros módulos.
- Sin datos reales, escrituras en producción, pagos reales ni operaciones sobre OLT/MikroTik. La confirmación de eliminación se descarta desde el laboratorio antes de escribir. Backend, stores, tipos, esquema y rutas se conservan intactos.

Repetir desde el worktree: iniciar `node scripts/client-detail-preview.mjs`; en otra terminal PowerShell, `$env:CLIENT_DETAIL_OUTPUT='dist/client-final-regression'` y `node scripts/tests/client-detail-browser.mjs --final`. Chrome y tsx requieren el permiso de ejecución local ya utilizado por este laboratorio.

### Dos hallazgos funcionales pendientes para Claude, separados del retoque visual

**1. Salida sin protección de cambios sin guardar — PENDIENTE.** Ubicación: `ClientServiceDetailView.vue`, `contractForm` y cambio de ruta; `ClientDetailView.vue` monta el servicio incrustado y `src/App.vue` remonta con `:key="route.fullPath"`. Estas vistas no incorporan dirty guard, `onBeforeRouteLeave` ni `beforeunload`. Reproducción local con datos sintéticos: abrir `?scenario=multiple`, elegir CTR-DEMO-001, entrar en Datos y cambiar mensualidad de 79 a 85 sin guardar; cambiar de pestaña y volver conserva el borrador. Pulsar Servicios del cliente y volver a abrir ese contrato descarta el borrador y muestra 79, sin confirmación. La barra única no introduce protección de salida. Claude debe revisar esa política aparte, no asumir que quedó resuelta.

**2. Falta de carga inicial de descuentos — PENDIENTE.** Ubicación: `ClientServiceDetailView.vue:1054` (`loadContractDiscounts()`); su invocación existente está en el éxito de `handleContractAveriaSubmit()` (`:1074`), no en la inicialización `onMounted()` (`:1514`). El mensaje Sin descuentos pendientes se basa en el arreglo local vacío (`:2066`). Reproducción únicamente en el laboratorio: abrir `?scenario=single&tab=facturacion`, aplicar un descuento sintético con importe/motivo y comprobar que aparece; después, desde la consola local, ejecutar `__clientLab.router.push('/clientes/' + __clientLab.id(3) + '/servicios/' + __clientLab.id(4) + '?tab=facturacion')`. La instancia nueva no consulta `descuentos_compensacion` y puede mostrar Sin descuentos pendientes aunque el transporte conserva el registro recién creado. Revisar las llamadas en `__clientLab.calls` o las consultas de red simuladas; no repetir el experimento en producción. El retoque conserva esta carga y no certifica que un listado inicial vacío signifique ausencia real de descuentos. Claude debe revisar la lectura inicial y sus errores en una tarea funcional separada.

## Histórico: ajuste visual de controles (`4b2e12d`) después de `3b05a07`

Se conserva la misma rama y los commits `f31a49b` y `3b05a07`. Este ajuste solo modifica la presentación de condiciones, descuentos/acciones de facturas y fotos de serie. No rehace la ficha. Capturas actuales: `docs/evidencias/detalle-cliente-20261206/ajustes-controles/`; galería: <http://127.0.0.1:5196/revision/controles/index.html>.

- Cortesía y corte por deuda: no se encontró un componente de interruptor reutilizable en el proyecto. Se añade `ClientPreferenceSwitch.vue`, un checkbox nativo con `role="switch"`, nombre y descripción accesibles, estado textual, foco visible, activación por Espacio y disabled nativo. Conserva los mismos `v-model`, permisos, condición de aparición y guardado explícito. Motivo mantiene su condición y su validación opcional. Ayuda extensa en `details`/`summary`, accesible por teclado y móvil. El valor guardado del corte se distingue del borrador y de la disponibilidad del proceso.
- **Fuente del aviso de automatización:** el párrafo anterior era texto estático en `ClientServiceDetailView.vue`, sin consulta ni bandera de disponibilidad. El backend real (`server/src/services/debtHoldScheduler.ts`, líneas 47–53) depende de `DEBT_HOLD_AUTO_ENABLED === 'true'`; el default apagado no demuestra el estado del despliegue. La revisión local adicional de continuidad `93c322a` documenta expresamente que se habilitó en producción y se confirmó su arranque en logs. Se leyó con `git show`; no se integró ni modificó otra rama. Por ello **no hay evidencia actual para afirmar “Automatización no habilitada”**. La ficha muestra “Disponibilidad de la automatización no verificada en esta ficha”, tanto con la preferencia apagada como encendida. No se inventa consulta, bandera ni prioridad financiera. La documentación de activación no se presenta como verificación en vivo durante este ajuste; no se accedió a producción.
- Fechas: se separan emisión/vencimiento del cargo y próximo vencimiento comercial, conservando exactamente `emissionDuePreview` y `commercialDuePreview`. Explicación en Cómo se calculan.
- Descuentos: listado/estado y formulario en dos zonas; importe con prefijo S/, motivo flexible y Aplicar natural. Campos apilados en móvil, mismos estados de envío/error/disabled. No se modifica la carga inicial pendiente.
- Facturas: 3+1 secundario con borde y Nueva factura principal azul, iconos SVG del mismo patrón del proyecto, altura 42 px. Se conserva el acceso existente de Nueva factura y los permisos de 3+1, sus rutas y modales. Tabla intacta.
- Fotos: Tipo de equipo con etiqueta visible, selector de 220 px y acción contigua de 42 px en escritorio; filas consecutivas en móvil. Agregar foto de equipo sigue siendo el mismo input de archivo y la misma subida directa; no crea categorías. Conserva tipo, contrato, aprobación, grid, carga y error. Se deshabilita nativamente el input durante su estado de envío existente.

La comparación del bloque `<script setup>` contra `3b05a07` es idéntica después de excluir las dos nuevas importaciones de presentación. Sin cambios a handlers, cálculos, stores, backend, esquema, rutas ni procesos. Los datos ampliados de descuentos y fotos pertenecen exclusivamente al transporte sintético del laboratorio.

Validación del ajuste: typecheck `vue-tsc -b` y build de aplicación normal PASS; 41/41 pruebas unitarias anteriores PASS y 161 comprobaciones de navegador PASS, reutilizando las 104 anteriores y añadiendo verificación focalizada. Se prueban teclado/foco, cortesía/Motivo, guardado explícito, permisos, estados enviando/error/éxito de descuento y subida sintética, rutas originales y geometría a 1366, 1600 y 390 px. Sin desbordamientos de página ni solapamiento de los campos y sus acciones. Capturas específicas de controles y estados guardado/sin guardar; resultados en la subcarpeta de evidencias.

Repetir: `CLIENT_DETAIL_OUTPUT=dist/client-controls-regression` y `node scripts/tests/client-detail-browser.mjs --controls` (en PowerShell: `$env:CLIENT_DETAIL_OUTPUT='dist/client-controls-regression'`). El servidor se inicia con el mismo `node scripts/client-detail-preview.mjs`. La subida de prueba usa un SVG sintético temporal y un transporte enteramente simulado; cero escrituras a producción o equipos.

**Hallazgos previos todavía pendientes:** salida con borradores sin protección y falta de carga inicial de descuentos. Este ajuste visual no resuelve ninguno de los dos; se conservan las notas detalladas de abajo. La aprobación estética sigue correspondiendo al propietario.

## Revisión

- Worktree: `D:/SmartRayco/.worktrees/detalle-cliente-20261206`.
- Rama: `ui/detalle-cliente-20261206`.
- Ejecutar desde ese worktree: `node scripts/client-detail-preview.mjs`.
- Aplicación: <http://127.0.0.1:5196/clientes/00000000-0000-4000-8000-000000000003?scenario=multiple>.
- Galería actual: <http://127.0.0.1:5196/revision/final/index.html>. Las galerías anteriores se conservan en `/revision/index.html` y `/revision/controles/index.html`.
- Capturas y resultados: `docs/evidencias/detalle-cliente-20261206/`.

La vista previa compila App, AppLayout, router, Pinia, stores y componentes reales. Solo cambia la entrada del laboratorio para instalar datos y transporte sintéticos antes de iniciar la aplicación. No carga `.env`, no utiliza cuentas reales, bloquea escrituras no simuladas y no accede a equipos. El script de navegador bloquea además toda red externa. Las fachadas son SVG sintéticos locales. No se subieron archivos ni se registraron pagos en producción.

## Continuidad y base

Base: `9539251`, `integration/ficha-onu-aprobada-20261205`. Es la integración final aprobada, con ajuste de composición `76856bd`, editor `8a024f0`, candidato `6898b0f` y confirmación del propietario registrada en `9539251`. No se tomó la primera propuesta como referencia final. Se reutilizan su paleta (`#f1f5f9`, blanco, borde `#dbe3ed`, azul `#0284c7`), bordes, sombras y jerarquía; no se modifican componentes ONU ni Editar información.

Comparación local con `93c322a` (punta reciente de Claude, `fix/finance-aclaraciones-post34-20261130`): los árboles de `src/views/clientes`, `src/components/clientes`, `src/stores/invoices.ts`, `src/lib/contractFinanceStatus.ts` y las migraciones de altas 35/35.1 son idénticos en la base. La integración ya contiene los avances hasta corte por deuda 39b. `main` y el worktree raíz no se usaron como base ni se modificaron. Sin fetch, cherry-pick, merge, rebase o cambios a otros worktrees.

## Implementación

| Archivo | Cambio |
| --- | --- |
| `src/views/clientes/ClientDetailView.vue` | Cabecera compacta, alcance global explícito, dos tarjetas por fila, dirección principal, enlace Ver servicio y acceso directo si solo hay uno. Key del contrato en la instancia incrustada. |
| `src/views/clientes/ClientServiceDetailView.vue` | Identidad compacta al abrir un contrato, retorno a Servicios del cliente, dirección/código destacados, seis pestañas y teclado, resumen de datos existentes, formulario comercial y conectividad/equipos en columnas, ubicación en columnas, galería adaptable y tickets como enlaces nativos. Una barra de guardado persistente compartida por Datos y Ubicación, con protección del foco. |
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
