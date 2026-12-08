# Detalle OLT — hallazgos funcionales para Claude

Revisión acotada de las fuentes necesarias para el rediseño. Evidencia de código de la base `9183c45`, sin consultas a datos reales. Estos puntos no autorizan cambios operativos y no se corrigieron alterando reglas ni cálculos.

## Qué cuenta cada cifra

| Cifra/lista | Unidad real y origen | Relación con otras cifras |
| --- | --- | --- |
| Resumen Sin autorizar | Filas ONUs de `unconfiguredList.length` guardadas en `olt_sync_cache` por el sync; lectura `/:id/summary` | No es el número exclusivo de nuevas sin cliente |
| Nuevas por autorizar | Filas de `fetchUnconfiguredOnts`, filtradas por `filterStalePendingOnus`, luego `!existingClient` | Solo un subconjunto del listado de no configuradas |
| Desconfiguradas / Por reconectar | Mismo listado filtrado, con `existingClient` | Serial de cliente ya conocido; no implica necesariamente deuda |
| Nuevas detectadas externas | `new_onts_detected`, con ONU-ID ya asignado, sin fila importada | Ya autorizadas fuera de SmartRayco; no forman parte de las nuevas por autorizar |
| Pendientes de vínculo | Registros `olt_onts` sin cliente+contrato resuelto | Ya importadas. Se diferencia falta de cliente de cliente sin contrato verificable |
| Resumen online/offline | Conteos del ciclo guardado en caché | Pueden divergir de un listado cuyo estado haya expirado después |
| Rx ONU baja | ONTs con `rx_power < -27`; resumen guardado | Puede solaparse con otros estados. Ausencia de señal no es cero |
| Resumen deshabilitadas | `disabledCount` del ciclo | No obliga a coincidir con la lista deshabilitada/cortada |
| Lista deshabilitada/cortada | Respuesta de `fetchDisabledOnts`, con motivo manual/billing/both | Incluye clasificación administrativa/comercial propia |
| Conectividad/suspensión/conectadas/desconocidas en Alertas | Conteos por **fila de ONT** de `computeConnectionStatusCounts`, con vínculo verificado | No son clientes únicos ni contratos deduplicados; `admin_state=disable` tiene prioridad sobre online/offline |
| Ocupación PON | Registros sincronizados agrupados por slot/puerto | No enumera hardware vacío ni ONTs todavía sin importar |

No se suman categorías solapadas ni se fuerza coincidencia. Los contadores del resumen se dejaron informativos porque no comparten necesariamente lectura/población exacta con el filtro local.

## Diferencias que requieren evidencia independiente

1. **Resumen y listados no tienen una instantánea común.** `oltSyncService.ts` guarda `unconfiguredList.length`, pero la UI elimina pendientes anteriores a un alta confirmada y divide por `existingClient`. El laboratorio ilustra 7 sin autorizar frente a 1 nueva + 1 reconexión; esa diferencia es deliberada del fixture y no representa datos productivos. No se conoce una diferencia actual real sin consultar fuentes reales, fuera del alcance. Referencias: `src/lib/provisioningUi.ts`, `src/views/olt/OltDetailView.vue`, `server/src/services/oltSyncService.ts`.

2. **Estado guardado y evidencia vigente.** `enforceOntEvidence` transforma evidencia expirada en `unknown` y vacía señal; el resumen cacheado puede mantener el online/offline del ciclo anterior. No igualar totales ni volver a inventar offline para que coincidan. Referencia: `src/lib/ontTelemetryEvidence.ts`, endpoint summary y store OLT.

3. **Un error interno puede quedar oculto por un HTTP exitoso — RESUELTO (08/12/2026, commits `413dc8a`/`befc378`).** `GET /:id/summary` (consulta de caché y el fallback a `olt_onts`) y `GET /:id/health` (consulta de caché) ahora verifican el `error` de Supabase antes de responder: si la consulta falla, responden `502 {error: "..."}` en vez de la forma vacía/cero de siempre. "Sin fila todavía" (cache ausente, sin ONTs) sigue siendo la forma vacía válida de siempre — no se convirtió en error. El frontend ya tenía manejo de error simétrico (`summaryError`/`healthError`, conserva la lectura anterior sin pisarla) — sin cambios de UI. Pruebas nuevas y focalizadas: `server/src/routes/__tests__/oltSummaryHealth.test.ts`, 7/7 PASS, con un doble mínimo de `supabaseAdmin` vía `mock.module` nativo de `node:test` (sin frameworks nuevos); cubre consulta con datos, consulta sin registros, fallo de la consulta principal y fallo del fallback. 379/379 backend y 100/100 del laboratorio de navegador existente sin regresión. Detalle y alcance de release: `docs/DETALLE-OLT-RELEASE-20261208.md`.

4. **Capacidad y catálogo no son inventario físico.** `computePonOccupancy` usa 128 globalmente y agrupa por slot/puerto, sin descubrir capacidad de tarjeta ni puertos vacíos. La presentación limita ese dato al fabricante ZTE, lo llama referencia GPON de la aplicación y declara por separado que la capacidad configurada/verificada no está disponible. `ponNumber` depende del orden de puertos conocidos y puede desplazarse. No usarlo como clave estable ni renumerar equipos. Un escenario con varios frames exigiría revisar el agrupamiento heredado por separado.

5. **Referencia del catálogo: semántica aclarada, reglas conservadas.** `countPonPortIssues` agrupa `ambiguous_catalog` y `no_official`. Los “40 datos ambiguos” del laboratorio son 40 filas ONT clasificadas `no_official`, porque sus nombres de zona no declaran un número PON. No son 40 causas distintas ni 40 discrepancias físicas verificadas. En la pasada final se presenta el mismo total como ONTs con referencia de zona sin resolver, con explicación y desglose explícito por esos dos estados. Para duplicación se muestran los nombres de las zonas candidatas ya disponibles; no se inventan causas. El escenario sintético `catalog` prueba ambos estados y pendientes positivos. Punto funcional para Claude que permanece: `evaluateOntZoneDiscrepancies` comprueba ausencia/duplicación del catálogo **antes** del vínculo cliente/contrato, así que esas filas pueden producir cero en `pendienteVinculacion` aunque su vínculo no esté resuelto. La UI retira el aviso de cero, conserva el acceso neutral a los registros y no afirma que todo esté vinculado. Cambiar esa prioridad o adoptar una relación estable puerto físico→zona exige una tarea de negocio aparte; no se modificó aquí.

6. **Detección histórica limitada.** `loadDisconnectDetectionTimes` consulta los últimos 200 eventos offline, no una fecha completa por cada ONT. Si no hay evento para una fila, se muestra detección no disponible. Para suspensión se presenta `last_synced_at` como último cambio registrado, nunca como hora exacta de suspensión. No se añadieron consultas para completar las fechas.

7. **Permisos de API y ruta no son iguales.** El backend permite ONT_WRITE a ADMIN/SUPERADMIN/TECNICO_RED, pero `NOT_TECNICO` excluye TECNICO_RED de la ruta OLT y lo redirige a Campo. Se preservó ese comportamiento, comprobado con router real y transporte sintético. SOPORTE puede leer y sus acciones de escritura aparecen deshabilitadas; no se otorgaron permisos nuevos.

8. **Filtros de fechas del historial.** El formato visible es Perú, pero las entradas from/to siguen usando las cadenas locales sin offset que ya construía la vista (`T00:00:00`/`T23:59:59`). La interpretación del backend no se cambió ni se validó contra producción. Revisar el contrato horario como tarea funcional aparte si se requiere garantía del rango por día Perú.

## Restricciones preservadas

Sin cambios de backend, SQL, estado, umbrales, permisos, scheduler o comandos de red. Sin deducción de deuda a partir de suspensión manual. Sin sustitución de Rx ONU por Rx OLT. Sin aumento de polling ni consultas para llenar el diseño.

La situación actual de egress de Supabase sigue sin verificar en esta tarea. La comprobación pública del frontend únicamente confirma el código servido `9060081`; no confirma salud de Supabase, estado de OLT ni facturación real.
