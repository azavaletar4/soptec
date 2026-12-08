<script setup lang="ts">
import { filterOltOnts, healthMetrics, ponCatalogIssueBreakdown, type OntRowWithNap } from '@/lib/oltDetailPresentation';
import { buildContractNapIndex, resolveContractNap, compareNapName, type ContractNapInfo } from '@/lib/napOccupancy';
import { filterStalePendingOnus } from '@/lib/provisioningUi';
import { computePonOccupancy } from '@/lib/oltCapacity';
import { buildOfficialPonZoneCatalog, comparePonZone, type PonZoneMatch } from '@/lib/ponZoneMapping';
import { buildPonNumberMap, evaluateOntZoneDiscrepancies, countPonPortIssues, ontsInZone, type OntZoneDiscrepancy, type OntZoneCaseStatus, type PonPortIssueCounts, } from '@/lib/ontZoneDiscrepancy';
import OntZoneDiscrepancyModal from './OntZoneDiscrepancyModal.vue';
import { buildOltAlertView, buildOltAlertLogEntryView, formatRelativeTime, formatPeruDateTime, type OltAlertView, type OltAlertLogEntryView, } from '@/lib/oltAlertPresentation';
import { computeConnectionStatusCounts, listDisconnectedLinkedClients, listSuspendedLinkedClients, filterDisconnectedClients, evaluateSyncFreshness, suspensionReasonLabel, listUnlinkedOnts, } from '@/lib/oltConnectionStatus';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import RetiredOntsPanel from '@/components/olt/RetiredOntsPanel.vue';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import { useOltStore, type OltOnt, type OltHealth, type UnconfiguredOnt, type DisabledOnt, type NewOntDetected } from '@/stores/olt';
import { useTr069Store } from '@/stores/tr069';
import { useCatalogsStore } from '@/stores/catalogs';
import { useInfraElementosStore } from '@/stores/infraElementos';
import { useFoFibraStore } from '@/stores/foFibra';
import { useAuthStore } from '@/stores/auth';
import { getErrorMessage } from '@/lib/errors';
import OntDetailModal from './OntDetailModal.vue';
import OntLinkModal from './OntLinkModal.vue';
import OntZoneEditModal from './OntZoneEditModal.vue';
import UnconfiguredOntsTab from './UnconfiguredOntsTab.vue';
import ReconnectOntsTab from './ReconnectOntsTab.vue';
import DisabledOntsTab from './DisabledOntsTab.vue';
import AuthorizeOnuModal from './AuthorizeOnuModal.vue';
const route = useRoute();
const router = useRouter();
const oltStore = useOltStore();
const tr069Store = useTr069Store();
const catalogsStore = useCatalogsStore();
const infraStore = useInfraElementosStore();
const fibra = useFoFibraStore();
const auth = useAuthStore();
// Registrar una ONT en la OLT es aprovisionamiento de red — solo
// administracion (mismo criterio que ONT_PROVISION en el backend, olt.ts).
const canAuthorizeOnt = computed(() => ['SUPERADMIN', 'ADMIN'].includes(auth.role ?? ''));
const deviceId = computed(() => route.params.id as string);
const device = computed(() => oltStore.devices.find((d) => d.id === deviceId.value));
const deviceZoneName = computed(() => catalogsStore.zones.find((z) => z.id === device.value?.zone_id)?.name ?? null);
const detailOntId = ref<string | null>(null);
const detailOnt = computed(() => oltStore.onts.find((o) => o.id === detailOntId.value) ?? null);
function openOntDetail(ont: OltOnt) {
    void router.push({ query: { ...route.query, ont: ont.id } });
}
function handleOpenTr069FromDetail(ont: OltOnt) {
    closeOntDetail();
    openTr069Modal(ont);
}
const zoneEditOntId = ref<string | null>(null);
const zoneEditOnt = computed(() => oltStore.onts.find((o) => o.id === zoneEditOntId.value) ?? null);
function openZoneEdit(ont: OltOnt) {
    zoneEditOntId.value = ont.id;
}
function handleEditZoneFromDetail(ont: OltOnt) {
    closeOntDetail();
    openZoneEdit(ont);
}
// Vincular una ONT pendiente a cliente/contrato (2026-11-03) — mismo patron
// que detailOnt/zoneEditOnt arriba (id por separado para encontrar la fila
// SIEMPRE actualizada de oltStore.onts, nunca una copia vieja).
const linkOntId = ref<string | null>(null);
const linkOnt = computed(() => oltStore.onts.find((o) => o.id === linkOntId.value) ?? null);
function openLinkOnt(ont: OltOnt) {
    linkOntId.value = ont.id;
}
function handleLinkFromDetail(ont: OltOnt) {
    closeOntDetail();
    openLinkOnt(ont);
}
function handleOntLinked() {
    linkOntId.value = null;
}
const slot = ref(1);
const port = ref(1);
const syncing = ref(false);
const syncMessage = ref<string | null>(null);
const showAuthorizeModal = ref(false);
const authorizePrefill = ref<{
    serial: string;
    slot: number;
    port: number;
    clientId?: string;
    contractId?: string;
} | null>(null);
function openAuthorize(prefill?: {
    serial: string;
    slot: number;
    port: number;
    clientId?: string;
    contractId?: string;
}) {
    // Sin prefill real (boton "+ Registrar ONT"): igual se hereda el slot/port
    // ya elegido en el selector PON de arriba, pero el serial queda vacio para
    // escribirlo a mano (AuthorizeOnuModal solo bloquea Serial/Board/Port
    // cuando el serial viene de una fila realmente escaneada).
    authorizePrefill.value = prefill ?? { serial: '', slot: slot.value, port: port.value };
    showAuthorizeModal.value = true;
}
const ontSearch = ref('');
// Mismo umbral que server/src/routes/olt.ts (LOW_SIGNAL_THRESHOLD_DBM) — se
// usa aqui solo para filtrar la tabla de abajo, el conteo real de la
// tarjeta "Señales bajas" sigue viniendo del backend.
type OntStatusFilter = 'all' | 'online' | 'offline' | 'lowSignal' | 'unknown';
const statusFilter = ref<OntStatusFilter>('all');
const STATUS_FILTER_LABEL: Record<OntStatusFilter, string> = {
    unknown: 'No confirmado',
    all: 'Todas',
    online: 'Online',
    offline: 'Total offline',
    lowSignal: 'Señales bajas',
};
const ontsTableEl = ref<HTMLElement | null>(null);
/** Usado por las tarjetas del resumen: filtra la tabla de ONTs (pestaña "Todas") y hace scroll hasta ella. */
const physicalFilter = ref('');
const zoneFilter = ref('');
const napFilter = ref('');
const page = ref(1);
const pageSize = 25;
const deviceOnts = computed(() => oltStore.onts.filter(o => o.olt_device_id === deviceId.value));
// Fuente NAP (filtro "Caja NAP"/"Sin NAP asignada"): mismo criterio que
// ClientServiceDetailView.vue (findContractNapId) — contrato "ocupado" en
// fo_nap_puertos. `null` mientras infraStore/fibra no cargaron o fallaron;
// nunca se confunde con "ninguna NAP asignada" (ver napOccupancy.ts).
const napSourceLoading = ref(true);
const napSourceError = ref<string | null>(null);
const napByContract = computed<ReadonlyMap<string, ContractNapInfo> | null>(() => {
    if (napSourceLoading.value || napSourceError.value)
        return null;
    return buildContractNapIndex(fibra.napPuertosPorElemento, infraStore.elementos);
});
async function loadNapSource() {
    napSourceLoading.value = true;
    napSourceError.value = null;
    try {
        await Promise.all([infraStore.fetchElementos(), fibra.fetchTodosNapPuertos()]);
    }
    catch (e) {
        napSourceError.value = getErrorMessage(e, 'No se pudo cargar la información de cajas NAP');
    }
    finally {
        napSourceLoading.value = false;
    }
}
const napOptionsAll = computed(() => infraStore.elementos.filter(e => e.tipo === 'caja_nap'));
/** Cascada zona→NAP (mismo patrón que ClientServiceDetailView.vue); fuera de una zona comercial puntual, se ofrecen todas. */
const napOptions = computed(() => {
    const scoped = zoneFilter.value && zoneFilter.value !== 'unassigned'
        ? napOptionsAll.value.filter(e => e.zone_id === zoneFilter.value)
        : napOptionsAll.value;
    return [...scoped].sort((a, b) => compareNapName(a.name, b.name));
});
// Al cambiar a una zona comercial puntual, una caja NAP elegida de otra zona queda incompatible — se limpia (nunca se reasigna sola).
// Mientras la fuente de NAP sigue cargando (p. ej. justo al abrir un enlace
// directo con zona+NAP en la URL), napOptionsAll todavia esta vacio — nunca
// se decide "incompatible" sobre datos incompletos, o se perderia una NAP
// valida de la URL solo por la carrera de carga inicial.
watch(zoneFilter, zf => {
    if (napSourceLoading.value || !napFilter.value || napFilter.value === 'none')
        return;
    if (zf && zf !== 'unassigned') {
        const nap = napOptionsAll.value.find(n => n.id === napFilter.value);
        if (!nap || nap.zone_id !== zf)
            napFilter.value = '';
    }
});
const ontsWithNap = computed<OntRowWithNap[]>(() => deviceOnts.value.map(o => ({ ...o, nap: resolveContractNap(o.contract_id, napByContract.value) })));
const filteredOnts = computed(() => filterOltOnts(ontsWithNap.value, { search: ontSearch.value, status: statusFilter.value, pon: physicalFilter.value, zone: zoneFilter.value, nap: napFilter.value }));
const pageCount = computed(() => Math.max(1, Math.ceil(filteredOnts.value.length / pageSize)));
const pagedOnts = computed(() => filteredOnts.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const hasFilters = computed(() => !!ontSearch.value || statusFilter.value !== 'all' || !!physicalFilter.value || !!zoneFilter.value || !!napFilter.value);
function clearFilters() { ontSearch.value = ''; statusFilter.value = 'all'; physicalFilter.value = ''; zoneFilter.value = ''; napFilter.value = ''; }
watch([ontSearch, statusFilter, physicalFilter, zoneFilter, napFilter], () => { page.value = 1; }, { flush: 'sync' });
watch(pageCount, n => { page.value = Math.min(page.value, n); });
type Section = 'onts' | 'pon' | 'telemetry' | 'alerts' | 'tools';
const sections: {
    id: Section;
    label: string;
}[] = [{ id: 'onts', label: 'ONTs' }, { id: 'pon', label: 'Puertos PON' }, { id: 'telemetry', label: 'Telemetría' }, { id: 'alerts', label: 'Alertas' }, { id: 'tools', label: 'Herramientas' }];
const section = ref<Section>('onts');
function selectPon(p: {
    slot: number;
    port: number;
}) { physicalFilter.value = p.slot + '/' + p.port; activeOntTab.value = 'all'; section.value = 'onts'; }
const ponSlots = computed(() => [...new Set(ponOccupancy.value.map(p => p.slot))]);
const canWriteOnt = computed(() => ['SUPERADMIN', 'ADMIN', 'TECNICO_RED'].includes(auth.role ?? ''));
const showColumns = ref(false);
const ontsLoading = ref(true), ontsError = ref<string | null>(null);
let ontsRequest: Promise<void> | null = null;
function loadOnts(): Promise<void> {
    if (ontsRequest)
        return ontsRequest;
    ontsLoading.value = true;
    ontsError.value = null;
    ontsRequest = oltStore.fetchOnts(deviceId.value).then(() => { page.value = Math.min(page.value, pageCount.value); }).catch(e => { ontsError.value = getErrorMessage(e, 'No se pudo cargar el listado de ONTs'); }).finally(() => { ontsLoading.value = false; ontsRequest = null; });
    return ontsRequest;
}
const deviceLoading = ref(true), deviceError = ref<string | null>(null);
const metrics = computed(() => healthMetrics(health.value));
const healthSlots = computed(() => [...new Set([...(health.value?.temperature ?? []).map(t => t.slot), ...(health.value?.load ?? []).map(t => t.slot)])].sort((a, b) => a - b));
const alertCategory = ref('offline'), alertZone = ref(''), alertSearch = ref(''), alertPage = ref(1);
const alertRows = computed(() => {
    const source = alertCategory.value === 'offline' ? listDisconnectedLinkedClients(deviceOnts.value) : alertCategory.value === 'suspended' ? listSuspendedLinkedClients(deviceOnts.value) : [];
    return filterDisconnectedClients(source, { zoneId: alertZone.value, search: alertSearch.value });
});
const otherAlertRows = computed(() => {
    if (!['unlinked', 'unknown', 'online'].includes(alertCategory.value)) return [];
    const unlinkedIds = new Set(unlinkedOnts.value.map(o => o.id));
    return deviceOnts.value.filter(o => {
        const matchesCategory = alertCategory.value === 'unlinked' ? unlinkedIds.has(o.id)
            : o.client_id && o.contract_id && o.service_contracts && o.admin_state !== 'disable' && o.status === alertCategory.value;
        const matchesZone = !alertZone.value || o.service_contracts?.zones?.id === alertZone.value;
        const text = `${o.serial} ${o.clients?.first_name ?? ''} ${o.clients?.last_name ?? ''} ${o.description ?? ''}`;
        return matchesCategory && matchesZone && (!alertSearch.value || text.toLowerCase().includes(alertSearch.value.toLowerCase()));
    });
});
const alertTotal = computed(() => ['offline', 'suspended'].includes(alertCategory.value) ? alertRows.value.length : otherAlertRows.value.length);
watch([alertCategory, alertZone, alertSearch], () => { alertPage.value = 1; });
watch(alertTotal, n => { alertPage.value = Math.min(alertPage.value, Math.max(1, Math.ceil(n / 25))); });
function closeOntDetail() {
    const query = { ...route.query };
    delete query.ont;
    void router.replace({ query });
}
const STATUS_CLASS: Record<string, string> = {
    online: 'bg-green-500/15 text-green-600',
    offline: 'bg-red-500/15 text-red-600',
    unknown: 'bg-slate-500/15 text-slate-600',
};
const STATUS_LABEL: Record<string, string> = {
    online: 'En línea',
    offline: 'Sin conexión',
    unknown: 'No confirmado',
};
interface OltSummary {
    unconfigured: number;
    online: number;
    offline: number;
    disabled: number;
    lowSignal: number;
    scanComplete: boolean;
    checkedAt: string | null;
}
const summary = ref<OltSummary | null>(null);
const summaryLoading = ref(false);
const summaryError = ref<string | null>(null);
const checkedAtLabel = computed(() => summary.value?.checkedAt ? formatPeruDateTime(summary.value.checkedAt) + ' (Perú)' : 'Sin lectura disponible');
async function loadSummary() {
    if (summaryLoading.value)
        return;
    summaryLoading.value = true;
    summaryError.value = null;
    try {
        summary.value = await oltStore.fetchSummary(deviceId.value);
    }
    catch (e) {
        summaryError.value = getErrorMessage(e, 'Error al consultar el resumen de la OLT');
    }
    finally {
        summaryLoading.value = false;
    }
}
// ---- Telemetria: uptime, temperatura, CPU/RAM por tarjeta ----
const health = ref<OltHealth | null>(null);
const healthLoading = ref(false);
const healthError = ref<string | null>(null);
async function loadHealth() {
    if (healthLoading.value)
        return;
    healthLoading.value = true;
    healthError.value = null;
    try {
        health.value = await oltStore.fetchHealth(deviceId.value);
    }
    catch (e) {
        healthError.value = getErrorMessage(e, 'Error al consultar la telemetría de la OLT');
    }
    finally {
        healthLoading.value = false;
    }
}
const unconfiguredOnts = ref<UnconfiguredOnt[]>([]);
const unconfiguredLoading = ref(false);
const unconfiguredError = ref<string | null>(null);
const unconfiguredCheckedAt = ref<string | null>(null);
const unconfiguredLive = ref(false);
async function loadUnconfigured(opts: {
    live?: boolean;
} = {}) {
    if (unconfiguredLoading.value)
        return;
    unconfiguredLoading.value = true;
    unconfiguredError.value = null;
    try {
        const res = await oltStore.fetchUnconfiguredOnts(deviceId.value, opts);
        unconfiguredOnts.value = res.items;
        unconfiguredCheckedAt.value = res.checkedAt;
        unconfiguredLive.value = res.live;
    }
    catch (e) {
        unconfiguredError.value = getErrorMessage(e, 'Error al consultar ONUs sin autorizar');
    }
    finally {
        unconfiguredLoading.value = false;
    }
}
// ONT con onu-id YA autorizado en la OLT real (ej. directo en SmartOLT) pero
// SIN ninguna fila en olt_onts todavia -- deteccion automatica (2026-11-04),
// llenada por el sync periodico de 20 min (performFullSync), nunca por esta
// llamada (100% cache, igual que loadUnconfigured sin live). Distinta de
// unlinkedOnts (esas YA tienen fila, solo falta cliente/contrato).
const newOnts = ref<NewOntDetected[]>([]);
const newOntsLoading = ref(false);
const newOntsError = ref<string | null>(null);
const newOntsCheckedAt = ref<string | null>(null);
const showNewOnts = ref(false);
const newOntsImportingKey = ref<string | null>(null);
function newOntKey(o: Pick<NewOntDetected, 'frame' | 'slot' | 'port' | 'ontId'>) {
    return `${o.frame}/${o.slot}/${o.port}:${o.ontId}`;
}
async function loadNewOnts() {
    if (newOntsLoading.value)
        return;
    newOntsLoading.value = true;
    newOntsError.value = null;
    try {
        const res = await oltStore.fetchNewOnts(deviceId.value);
        newOnts.value = res.items;
        newOntsCheckedAt.value = res.checkedAt;
    }
    catch (e) {
        newOntsError.value = getErrorMessage(e, 'Error al consultar ONT nuevas detectadas');
    }
    finally {
        newOntsLoading.value = false;
    }
}
// Mismo criterio de frescura que el resto del panel (evaluateSyncFreshness) —
// checkedAt aqui es SOLO el ultimo ciclo que de verdad completo la
// deteccion (nunca el de un intento fallido), asi que "scanComplete: true"
// es correcto: si hay fecha, ese ciclo si tuvo exito; si no hay fecha,
// cae en la rama de "sin ninguna sincronizacion registrada todavia".
const newOntsFreshness = computed(() => evaluateSyncFreshness(newOntsCheckedAt.value ? { checkedAt: newOntsCheckedAt.value, scanComplete: true } : null, Date.now(), 60));
/**
 * Importar y vincular: encadena las DOS rutas de escritura que ya existen
 * (import-existing, luego el mismo OntLinkModal que usa "ONTs pendientes de
 * vincular") -- nunca un segundo importador. Tras importar, la fila recien
 * creada aparece en oltStore.onts con el mismo frame/slot/port/ont_id; se
 * busca por ahi (nunca por id, que todavia no se conocia) para abrir el
 * modal de vinculo directamente.
 */
async function handleImportAndLink(item: NewOntDetected) {
    newOntsError.value = null;
    newOntsImportingKey.value = newOntKey(item);
    try {
        await oltStore.importExistingOnts(deviceId.value);
        await loadOnts();
        await loadNewOnts();
        const imported = oltStore.onts.find((o) => o.olt_device_id === deviceId.value && o.frame === item.frame && o.slot === item.slot && o.port === item.port && o.ont_id === item.ontId);
        if (imported)
            openLinkOnt(imported);
        else
            newOntsError.value = 'La ONT se importó, pero no se pudo ubicar automáticamente. Recarga la página y vincúlala desde "ONTs pendientes de vincular".';
    }
    catch (e) {
        newOntsError.value = getErrorMessage(e, 'No se pudo importar la ONT detectada.');
    }
    finally {
        newOntsImportingKey.value = null;
    }
}
// ---- Pestañas "Todas" / "Nuevas" / "Por reconectar" / "Deshabilitadas" ----
// Fase 3 comercial OLT: antes "Todas" vivia aparte como una tabla siempre
// visible debajo de estas otras 3 — se consolido en una sola pestaña mas
// para no mostrar el mismo listado (o un subconjunto) en 2 lugares a la vez.
type OntTab = 'all' | 'uncfg' | 'reconnect' | 'disabled' | 'retired';
const activeOntTab = ref<OntTab>('all');
const ontTabsEl = ref<HTMLElement | null>(null);
// "Sin configurar" mezcla dos cosas muy distintas: una ONU 100% nueva (nadie
// la conoce todavia) y una ONU de un cliente YA existente que se desconfiguro
// en la OLT (corte de deuda con el equipo anterior, reemplazo de ONT,
// registro perdido) — separarlas evita que un tecnico tenga que adivinar
// cual es cual, y deja reconectar sin volver a escribir los datos del
// cliente.
const visibleUnconfiguredOnts = computed(() => filterStalePendingOnus(unconfiguredOnts.value, oltStore.onts.filter(o => o.olt_device_id === deviceId.value), unconfiguredCheckedAt.value, unconfiguredLive.value));
const newUnconfiguredOnts = computed(() => visibleUnconfiguredOnts.value.filter((o) => !o.existingClient));
const reconnectOnts = computed(() => visibleUnconfiguredOnts.value.filter((o) => o.existingClient));
const disabledOnts = ref<DisabledOnt[]>([]);
const disabledLoading = ref(false);
const disabledError = ref<string | null>(null);
const disabledCheckedAt = ref<string | null>(null);
async function loadDisabled() {
    if (disabledLoading.value)
        return;
    disabledLoading.value = true;
    disabledError.value = null;
    try {
        const res = await oltStore.fetchDisabledOnts(deviceId.value);
        disabledOnts.value = res.items;
        disabledCheckedAt.value = res.checkedAt;
    }
    catch (e) {
        disabledError.value = getErrorMessage(e, 'Error al consultar ONUs deshabilitadas');
    }
    finally {
        disabledLoading.value = false;
    }
}
const enablingDisabledId = ref<string | null>(null);
async function handleEnableService(ont: DisabledOnt) {
    const ok = confirm(`¿Habilitar el servicio de la ONT ${ont.serial}?`);
    if (!ok)
        return;
    enablingDisabledId.value = ont.id;
    try {
        await oltStore.toggleOnt(deviceId.value, ont.id, true);
        await Promise.all([loadDisabled(), loadOnts(), loadSummary()]);
    }
    catch (e) {
        alert(getErrorMessage(e, 'Error al habilitar el servicio de la ONT'));
    }
    finally {
        enablingDisabledId.value = null;
    }
}
// ---- Selector de puerto PON con opcion "TODOS" ----
interface PonPortOption {
    slot: number;
    port: number;
    count: number;
}
const knownPorts = computed<PonPortOption[]>(() => {
    const map = new Map<string, PonPortOption>();
    for (const o of oltStore.onts) {
        const key = `${o.slot}/${o.port}`;
        const entry = map.get(key) ?? { slot: o.slot, port: o.port, count: 0 };
        entry.count += 1;
        map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => a.slot - b.slot || a.port - b.port);
});
// 'all' = escanear todos los puertos conocidos (reusa "Actualizar ahora");
// 'manual' = puerto recien cableado, aun sin ninguna ONT en olt_onts;
// cualquier otro valor es "slot/port" de un puerto ya conocido.
const portSelection = ref<'all' | 'manual' | string>('all');
/**
 * Fase 3 comercial OLT: ocupacion por puerto PON a simple vista (cuantos
 * onu-id libres quedan en cada puerto ya conocido) sin abrir "Registrar
 * ONT" por cada uno — hoy esa ocupacion solo se veia puerto por puerto
 * dentro de ese modal. Puramente derivado de oltStore.onts ya cargado, sin
 * llamadas nuevas al backend/OLT.
 */
const ponOccupancy = computed(() => computePonOccupancy(oltStore.onts.filter((o) => o.olt_device_id === deviceId.value)));
/**
 * Fase 3 comercial OLT — Fase A (PON↔zona, ver src/lib/ponZoneMapping.ts):
 * cada zona ya declara su número de PON en el propio nombre del catálogo
 * ("PON 4 - B6") — esa es la zona OFICIAL de ese PON, independiente de
 * cuál sea la zona predominante observada entre las ONTs ya vinculadas
 * (`dominantZone`, de computePonOccupancy). Solo compara y muestra —
 * nunca reasigna ni escribe nada.
 */
const ponZoneCatalog = computed(() => buildOfficialPonZoneCatalog(catalogsStore.zones));
type PonOccupancyPort = {
    ponNumber: number;
    dominantZone: {
        zoneId: string;
        zoneName: string;
    } | null;
};
function ponZoneStatus(p: PonOccupancyPort): PonZoneMatch {
    const observed = p.dominantZone ? { id: p.dominantZone.zoneId, name: p.dominantZone.zoneName } : null;
    return comparePonZone(p.ponNumber, observed, ponZoneCatalog.value);
}
/** Nombre de la zona oficial del catálogo cuando hay mismatch (null en cualquier otro caso) — evita castear tipos en el template. */
function ponZoneMismatchOfficialName(p: PonOccupancyPort): string | null {
    const r = ponZoneStatus(p);
    return r.status === 'mismatch' ? r.officialZone.name : null;
}
/** Cantidad de zonas que reclaman el mismo número de PON en el catálogo (null si no es ambiguo). */
function ponZoneAmbiguousCount(p: PonOccupancyPort): number | null {
    const r = ponZoneStatus(p);
    return r.status === 'ambiguous_catalog' ? r.candidates.length : null;
}
/** Que tarjeta de "Ocupación por puerto PON" tiene el desglose de zonas abierto (una a la vez, "slot/port"). */
/**
 * Fase 3 comercial OLT — Fase B (ver src/lib/ontZoneDiscrepancy.ts,
 * ESTADO_DESARROLLO.md 13al): baja la comparación de la Fase A del nivel
 * de puerto (dominantZone agregada) al nivel de CADA ONT individual,
 * cruzando con su cliente/contrato real — para no generar falsos
 * positivos cuando un puerto mezcla ONTs de varias zonas (traslados,
 * herencia SmartOLT) y para identificar exactamente qué cliente/contrato
 * está afectado. Solo compara — nunca escribe ni vincula nada.
 */
/** Numero de PON operativo por slot/puerto — compartido entre Fase B (discrepancias) y las alertas operativas (13as), un solo calculo. */
const ponNumberMap = computed(() => buildPonNumberMap(ponOccupancy.value));
const ontZoneDiscrepancies = computed<OntZoneDiscrepancy[]>(() => evaluateOntZoneDiscrepancies(oltStore.onts.filter((o) => o.olt_device_id === deviceId.value), ponNumberMap.value, ponZoneCatalog.value));
function ontsOfPort(p: {
    slot: number;
    port: number;
}): OntZoneDiscrepancy[] {
    return ontZoneDiscrepancies.value.filter((r) => r.slot === p.slot && r.port === p.port);
}
/**
 * Mejora de alertas OLT para uso administrativo (13as,
 * src/lib/oltAlertPresentation.ts): resuelve cada alerta en vivo
 * (oltStore.alerts, SSE) contra la ONT YA cargada en este panel — sin
 * consulta nueva — para mostrar fecha/hora real (horario de Perú) y
 * cliente/contrato solo cuando están verificados.
 */
const alertViews = computed<OltAlertView[]>(() => oltStore.alerts.map((a) => {
    const ont = oltStore.onts.find((o) => o.id === a.ontDbId) ?? null;
    const ponNumber = ont ? ponNumberMap.value.get(`${ont.slot}/${ont.port}`) ?? null : null;
    return buildOltAlertView(a, ont, ponNumber);
}));
function openOntFromAlert(ontDbId: string) {
    const ont = oltStore.onts.find((o) => o.id === ontDbId);
    if (ont)
        openOntDetail(ont);
}
/** Verificación final (punto 2): tiempo relativo evaluado en el momento del render — se evalua de nuevo cada vez que Vue re-renderiza la fila (no hay un timer propio, no hacia falta para este uso). */
function relativeTime(iso: string): string {
    return formatRelativeTime(iso, Date.now());
}
/**
 * Fase 5 OLT — Centro de monitoreo visual (ver ESTADO_DESARROLLO.md 13aw).
 * Pestañas dentro de la misma tarjeta "Alertas y sincronización": "Estado
 * actual" (nueva) e "Historial de alertas" (Fase 4, sin cambios). Todo lo
 * de abajo es agregación pura sobre `oltStore.onts`/`summary` YA cargados
 * en este panel — ningún endpoint/tabla/servicio nuevo.
 */
const alertsTab = ref<'estado' | 'historial' | 'session'>('estado');
const connectionCounts = computed(() => computeConnectionStatusCounts(oltStore.onts.filter((o) => o.olt_device_id === deviceId.value)));
// Detalle del conteo "ONTs pendientes de vincular" (sin esto, el indicador
// solo mostraba un número — ver 2026-11-02, incidente Gustavo Reyes). MISMO
// criterio que connectionCounts.unlinked, nunca una segunda consulta ni un
// criterio de vínculo distinto: listUnlinkedOnts reutiliza isLinked tal
// cual. Importante: esta lista solo puede mostrar ONTs que YA son una fila
// en olt_onts — una ONT que existe en la OLT real pero nunca se importó
// (p. ej. autorizada por SmartOLT directamente) no tiene fila que listar
// aquí; ver el aviso fijo más abajo en el template.
const unlinkedOnts = computed(() => listUnlinkedOnts(oltStore.onts.filter((o) => o.olt_device_id === deviceId.value)));
const syncFreshness = computed(() => evaluateSyncFreshness(summary.value, Date.now(), 60));
/**
 * "Tiempo transcurrido desde la detección" — solo si existe un evento
 * 'offline' verificable en el historial (Fase 4); si no hay ninguno para
 * esa ONT, no se muestra nada (nunca se inventa una hora).
 */
const disconnectDetectedAt = ref<Map<string, string>>(new Map());
async function loadDisconnectDetectionTimes() {
    try {
        const res = await oltStore.fetchAlertLog(deviceId.value, { kind: 'offline', limit: 200 });
        const map = new Map<string, string>();
        for (const item of res.items) {
            if (!item.oltOntId || map.has(item.oltOntId))
                continue;
            map.set(item.oltOntId, item.at);
        }
        disconnectDetectedAt.value = map;
    }
    catch {
        // Solo-lectura/best-effort: si falla, simplemente no se muestra el
        // tiempo transcurrido para esas ONTs — nunca se bloquea el panel.
    }
}
/**
 * 13ax — "Suspendidos" (admin_state='disable'), separados de "Clientes sin
 * conexión" (ver oltConnectionStatus.ts: `admin_state` manda SIEMPRE sobre
 * `status`, nunca doble conteo entre esta lista y la de desconectados).
 */
/**
 * Motivo de la suspensión — reusa tal cual `disabledOnts` (ya cargado por
 * `loadDisabled()`/`oltStore.fetchDisabledOnts` para "ONUs deshabilitadas /
 * cortadas" más abajo en este mismo panel, SIN una llamada nueva) para
 * saber si hay evidencia confiable de deuda (`reason` incluye 'billing',
 * cruzado contra `service_contracts.debt_hold_status='suspended'`) — nunca
 * se asume "por deuda" solo por `admin_state='disable'` (ver
 * suspensionReasonLabel, caso real Danner Ávalos Ventura en 13ax).
 */
const suspensionReasonByOntId = computed(() => new Map(disabledOnts.value.map((it) => [it.id, it.reason])));
function suspensionLabel(ontDbId: string): string {
    return suspensionReasonLabel(suspensionReasonByOntId.value.get(ontDbId));
}
/**
 * "Fecha/hora cuando exista" para un suspendido: `last_synced_at` de la
 * propia ONT (ya cargado, Fase B) — se actualiza SOLO cuando el sync
 * detecta un cambio real de status/admin_state para esa fila (ver
 * oltSyncService.ts). No es un evento "se suspendió a las X" verificado
 * (detectStatusAlert nunca registra alerta para una transición a
 * admin-disabled — es una acción administrativa, no una caída), por eso
 * se etiqueta como "último cambio registrado", nunca como "fecha de
 * suspensión" exacta.
 */
function ontLastSyncedAt(ontDbId: string): string | null {
    return oltStore.onts.find((o) => o.id === ontDbId)?.last_synced_at ?? null;
}
/**
 * Fase 4 OLT — historial de desconexiones/reconexiones (13at/13au, ver
 * GET /:id/alert-log). Sección dentro de la misma tarjeta "Alertas y
 * sincronización" (no un módulo aparte) — colapsada por defecto, es
 * información secundaria frente a las alertas en vivo. Filtros simples
 * reutilizando catálogos y datos ya cargados en este panel: zona
 * (catalogsStore.zones, ya cargado), cliente (derivado de las ONTs de
 * ESTE dispositivo, sin un buscador nuevo), tipo de evento, fecha.
 */
const showAlertLog = ref(false);
const alertLogItems = ref<OltAlertLogEntryView[]>([]);
const alertLogTotal = ref(0);
const alertLogLoading = ref(false);
const alertLogError = ref<string | null>(null);
const ALERT_LOG_PAGE_SIZE = 25;
const alertLogOffset = ref(0);
const alertLogFilters = ref({ from: '', to: '', clientId: '', zoneId: '', kind: '' });
/** Clientes de ESTE dispositivo con al menos una ONT vinculada — reusa oltStore.onts ya cargado, sin buscador nuevo. */
const alertLogClientOptions = computed(() => {
    const map = new Map<string, string>();
    for (const o of oltStore.onts) {
        if (o.olt_device_id !== deviceId.value || !o.client_id || !o.clients)
            continue;
        map.set(o.client_id, `${o.clients.first_name} ${o.clients.last_name}`.trim());
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
});
async function loadAlertLog(resetOffset = true) {
    if (alertLogLoading.value)
        return;
    if (resetOffset)
        alertLogOffset.value = 0;
    alertLogLoading.value = true;
    alertLogError.value = null;
    try {
        const f = alertLogFilters.value;
        const res = await oltStore.fetchAlertLog(deviceId.value, {
            from: f.from ? `${f.from}T00:00:00` : undefined,
            to: f.to ? `${f.to}T23:59:59` : undefined,
            clientId: f.clientId || undefined,
            zoneId: f.zoneId || undefined,
            kind: f.kind || undefined,
            limit: ALERT_LOG_PAGE_SIZE,
            offset: alertLogOffset.value,
        });
        alertLogItems.value = res.items.map(buildOltAlertLogEntryView);
        alertLogTotal.value = res.total;
    }
    catch (e) {
        alertLogError.value = getErrorMessage(e, 'Error al consultar el historial de alertas');
    }
    finally {
        alertLogLoading.value = false;
    }
}
function toggleAlertLog() {
    showAlertLog.value = !showAlertLog.value;
    if (showAlertLog.value && !alertLogItems.value.length)
        void loadAlertLog();
}
function alertLogNextPage() {
    alertLogOffset.value += ALERT_LOG_PAGE_SIZE;
    void loadAlertLog(false);
}
function alertLogPrevPage() {
    alertLogOffset.value = Math.max(0, alertLogOffset.value - ALERT_LOG_PAGE_SIZE);
    void loadAlertLog(false);
}
function openOntFromAlertLog(ontDbId: string | null) {
    if (ontDbId)
        openOntFromAlert(ontDbId);
}
/**
 * Correción puntual (13aq): contadores SEPARADOS — nunca mezclar
 * "pendiente de vincular" (normal durante la migración SmartOLT) con una
 * discrepancia de zona real, ver `countPonPortIssues`.
 */
function ponPortIssues(p: {
    slot: number;
    port: number;
}): PonPortIssueCounts {
    return countPonPortIssues(ontsOfPort(p));
}
const discrepancyModalPort = ref<{
    label: string;
    rows: OntZoneDiscrepancy[];
} | null>(null);
/** `filterStatus` opcional — "consultar el detalle de cada categoría" por separado, sin mezclar. */
function openDiscrepancyModal(p: {
    slot: number;
    port: number;
    ponNumber: number;
}, filterStatus?: OntZoneCaseStatus | 'ambiguous') {
    const all = ontsOfPort(p);
    const rows = !filterStatus
        ? all
        : filterStatus === 'ambiguous'
            ? all.filter((r) => r.caseStatus === 'ambiguous_catalog' || r.caseStatus === 'no_official')
            : all.filter((r) => r.caseStatus === filterStatus);
    discrepancyModalPort.value = {
        label: `PON ${String(p.ponNumber).padStart(2, '0')} (Slot ${p.slot} / Puerto ${p.port})`,
        rows,
    };
}
/**
 * Ajuste puntual (13ar): cuántas ONTs de este puerto no tienen ninguna
 * zona propia asignada — exactamente las que `computePonOccupancy` deja
 * fuera de `zoneBreakdown` (ver oltCapacity.ts), por eso el total del
 * puerto podía no coincidir con la suma del desglose. Mismo dato, nunca
 * una resta: `ontsInZone(..., null)` filtra por la MISMA condición
 * (`!ontZone`) que usa `computePonOccupancy` para omitirlas.
 */
function sinZonaCount(p: {
    slot: number;
    port: number;
}): number {
    return ontsInZone(ontsOfPort(p), null).length;
}
/** Abre el detalle ya existente, pero filtrado por la zona PROPIA de la ONT (la misma que cuenta el desglose) — no por caseStatus ni por la zona oficial del PON. */
function openPonZoneDetail(p: {
    slot: number;
    port: number;
    ponNumber: number;
}, zoneId: string | null, zoneLabel: string) {
    discrepancyModalPort.value = {
        label: `PON ${String(p.ponNumber).padStart(2, '0')} (Slot ${p.slot} / Puerto ${p.port}) — zona: ${zoneLabel}`,
        rows: ontsInZone(ontsOfPort(p), zoneId),
    };
}
function handleViewOntFromDiscrepancy(ontDbId: string) {
    const ont = oltStore.onts.find((o) => o.id === ontDbId);
    discrepancyModalPort.value = null;
    if (ont)
        openOntDetail(ont);
}
function handlePortSync() {
    if (portSelection.value !== 'manual' && portSelection.value !== 'all') {
        const [s, p] = portSelection.value.split('/').map(Number);
        slot.value = s;
        port.value = p;
    }
    return handleSync();
}
// "Actualizar ahora": ya no hace Telnet en vivo desde el navegador (Fase
// 40) — encola un sync completo en el backend (202 inmediato) y espera a
// que llegue por SSE (connectOltEvents) para refrescar summary/health/onts
// desde la cache ya actualizada. syncStatusPoll es solo un respaldo por si
// el SSE se desconecta.
const fullSyncing = ref(false);
const fullSyncMessage = ref<string | null>(null);
const fullSyncError = ref(false);
let syncStatusPoll: ReturnType<typeof setInterval> | undefined;
let statusRequestPending = false;
// Keep list context in this route so links and browser Back restore the same page.
// Updating query parameters never remounts a section or restarts subscriptions.
let restoringRoute = false;
watch(() => route.query, q => {
    restoringRoute = true;
    section.value = sections.some(s => s.id === q.section) ? q.section as Section : 'onts';
    ontSearch.value = typeof q.q === 'string' ? q.q : '';
    statusFilter.value = ['online', 'offline', 'lowSignal', 'unknown'].includes(String(q.filter)) ? q.filter as OntStatusFilter : 'all';
    physicalFilter.value = typeof q.pon === 'string' ? q.pon : '';
    zoneFilter.value = typeof q.zone === 'string' ? q.zone : '';
    napFilter.value = typeof q.nap === 'string' ? q.nap : '';
    activeOntTab.value = ['all', 'uncfg', 'reconnect', 'disabled', 'retired'].includes(String(q.list)) ? q.list as OntTab : 'all';
    page.value = Math.max(1, Math.floor(Number(q.page) || 1));
    detailOntId.value = typeof q.ont === 'string' ? q.ont : null;
    restoringRoute = false;
}, { immediate: true });
watch([section, ontSearch, statusFilter, physicalFilter, zoneFilter, napFilter, activeOntTab, page], () => {
    if (restoringRoute)
        return;
    const query = { ...route.query, section: section.value, q: ontSearch.value || undefined, filter: statusFilter.value === 'all' ? undefined : statusFilter.value, pon: physicalFilter.value || undefined, zone: zoneFilter.value || undefined, nap: napFilter.value || undefined, list: activeOntTab.value === 'all' ? undefined : activeOntTab.value, page: page.value > 1 ? String(page.value) : undefined };
    const expected = router.resolve({ query }).fullPath;
    if (expected !== route.fullPath)
        void router.replace({ query });
}, { flush: 'post' });
async function handleTriggerFullSync() {
    if (fullSyncing.value || oltWriteBusy.value)
        return;
    fullSyncing.value = true;
    fullSyncError.value = false;
    fullSyncMessage.value = null;
    try {
        const res = await oltStore.triggerFullSync(deviceId.value);
        if (disposed)
            return;
        fullSyncMessage.value =
            res.status === 'already_running' ? 'Ya hay una sincronización en curso.' : 'Sincronización en curso en segundo plano...';
        clearInterval(syncStatusPoll);
        syncStatusPoll = setInterval(async () => {
            if (statusRequestPending || disposed)
                return;
            statusRequestPending = true;
            try {
                const status = await oltStore.fetchSyncStatus(deviceId.value);
                if (disposed)
                    return;
                if (!status.running) {
                    clearInterval(syncStatusPoll);
                    fullSyncing.value = false;
                    fullSyncMessage.value = null;
                    await Promise.all([loadSummary(), loadHealth(), loadOnts(), loadUnconfigured(), loadNewOnts(), loadDisabled()]);
                }
            }
            catch {
                // se reintenta en el proximo tick; si el SSE sigue vivo, tambien se
                // entera por ahi sin depender de este sondeo.
            }
            finally {
                statusRequestPending = false;
            }
        }, 5000);
    }
    catch (e) {
        fullSyncing.value = false;
        fullSyncError.value = true;
        fullSyncMessage.value = getErrorMessage(e, 'Error al iniciar la sincronización');
    }
}
let disposed = false;
onMounted(async () => {
    // Llegando desde el Dashboard (ej. tarjeta "Total offline") con
    // ?filter=offline|online|lowSignal — aplica el filtro de una vez.
    const queryFilter = route.query.filter;
    if (queryFilter === 'online' || queryFilter === 'offline' || queryFilter === 'lowSignal') {
        statusFilter.value = queryFilter;
    }
    try {
        if (!oltStore.devices.length)
            await oltStore.fetchDevices();
    }
    catch (e) {
        deviceError.value = getErrorMessage(e, 'No se pudo consultar la OLT');
    }
    finally {
        deviceLoading.value = false;
    }
    if (disposed)
        return;
    // Los 5 son lecturas de cache (Fase 40) — ya no hacen Telnet en vivo, por
    // eso si pueden ir en paralelo sin riesgo de chocar contra la OLT.
    await Promise.allSettled([
        loadOnts(),
        loadSummary(),
        loadHealth(),
        catalogsStore.fetchZones(),
        loadUnconfigured(),
        loadNewOnts(),
        loadDisabled(),
        loadDisconnectDetectionTimes(),
        loadNapSource(),
    ]);
    // Tiempo real: cuando el sync en background (o una accion manual desde
    // otra pestana) cambia una ONT, se refleja sola en la tabla; cuando
    // cambia el resumen/salud cacheados, se vuelven a pedir (son baratos).
    if (disposed)
        return;
    void oltStore.connectOltEvents(deviceId.value, () => {
        void loadSummary();
        void loadHealth();
    });
});
onUnmounted(() => {
    disposed = true;
    oltStore.disconnectOltEvents();
    clearInterval(syncStatusPoll);
});
async function handleSync() {
    if (oltWriteBusy.value)
        return;
    syncing.value = true;
    syncMessage.value = null;
    try {
        const res = await oltStore.syncOnts(deviceId.value, slot.value, port.value);
        syncMessage.value = `La OLT reporta ${res.foundInOlt} ONT(s) en el puerto ${slot.value}/${port.value}. Se actualizo el estado de ${res.synced} ya registradas aqui.${res.notInDb.length ? ` ${res.notInDb.length} mas existen en la OLT pero no en SmartRayco (IDs: ${res.notInDb.join(', ')}) — registralas manualmente si son tuyas.` : ''}`;
        await loadOnts();
    }
    catch (e) {
        syncMessage.value = getErrorMessage(e, 'Error al sincronizar con la OLT');
    }
    finally {
        syncing.value = false;
    }
}
const importing = ref(false);
const importMessage = ref<string | null>(null);
async function handleImportExisting() {
    if (!canAuthorizeOnt.value || oltWriteBusy.value)
        return;
    const ok = confirm('Esto lee TODA la OLT y trae/actualiza en SmartRayco serial, tipo, nombre, plan, VLAN y señal de todas las ONTs. No reconfigura los equipos. Con cientos de ONTs puede tardar varios minutos. ¿Continuar?');
    if (!ok)
        return;
    importing.value = true;
    importMessage.value = null;
    try {
        const res = await oltStore.importExistingOnts(deviceId.value);
        importMessage.value = `Escaneadas ${res.scanned} ONTs en ${res.ports} puertos PON. Importadas/actualizadas: ${res.imported}.${res.failedPorts.length ? ` Fallaron ${res.failedPorts.length} puertos: ${res.failedPorts.join(', ')}.` : ''}${res.conflicts.length
            ? ` ⚠ ${res.conflicts.length} posición(es) ya vinculada(s) a un cliente reportan OTRO serial en la OLT (posible ONT reemplazada/trasladada) — no se modificaron, revisar manualmente: ${res.conflicts
                .map((c) => `${c.position} (antes ${c.previousSerial}, ahora ${c.scannedSerial})`)
                .join('; ')}.`
            : ''}`;
        await Promise.all([loadOnts(), loadNewOnts()]);
    }
    catch (e) {
        importMessage.value = getErrorMessage(e, 'Error al importar las ONTs existentes');
    }
    finally {
        importing.value = false;
    }
}
async function handleAuthorized() {
    // "live: true" fuerza un escaneo en vivo en vez de leer la cache del sync
    // periodico (cada 20 min) — si no, la ONU recien autorizada sigue
    // apareciendo en "Sin autorizar" hasta el proximo sync automatico, aunque
    // el registro en la OLT ya haya salido exitoso.
    await Promise.all([loadOnts(), loadUnconfigured({ live: true }), loadDisabled(), loadSummary()]);
}
const togglingId = ref<string | null>(null);
const deletingId = ref<string | null>(null);
// El backend ya serializa cualquier comando Telnet contra la misma OLT
// (withOltLock), asi que nunca se van a chocar dos acciones entre si — pero
// antes de esto no habia NINGUN indicador de "en curso" en Activar/
// Desactivar/Eliminar, asi que un tecnico podia hacer doble clic sin
// enterarse de que la primera peticion seguia en el aire. oltWriteBusy
// tambien desactiva Sincronizar/Importar/Registrar mientras otra escritura
// esta en curso, para que la fila de botones sea clara sobre que se puede
// tocar en cada momento.
const oltWriteBusy = computed(() => syncing.value || importing.value || !!togglingId.value || !!deletingId.value || tr069Saving.value);
async function handleToggle(ont: OltOnt) {
    if (!canWriteOnt.value || oltWriteBusy.value)
        return;
    // OJO: se decide por admin_state (lo que este boton realmente cambia en la
    // OLT), no por status (online/offline/unknown, que solo refleja el ultimo
    // sync) — una ONU recien registrada queda admin_state='enable' pero
    // status='unknown' hasta el proximo sync, y con status el boton mostraba
    // "Activar" para una ONU que ya estaba habilitada.
    const activate = ont.admin_state !== 'enable';
    const ok = confirm(`¿${activate ? 'Activar' : 'Desactivar'} la ONT ${ont.serial}?`);
    if (!ok)
        return;
    togglingId.value = ont.id;
    try {
        await oltStore.toggleOnt(deviceId.value, ont.id, activate);
        await loadOnts();
    }
    catch (e) {
        alert(getErrorMessage(e, 'Error al cambiar el estado de la ONT'));
    }
    finally {
        togglingId.value = null;
    }
}
async function handleDelete(ont: OltOnt) {
    if (!canWriteOnt.value || oltWriteBusy.value)
        return;
    const ok = confirm(`¿Eliminar la ONT ${ont.serial}? Esto tambien la borra de la OLT (comando "no onu").`);
    if (!ok)
        return;
    deletingId.value = ont.id;
    try {
        await oltStore.deleteOnt(deviceId.value, ont.id);
        await loadOnts();
    }
    catch (e) {
        alert(getErrorMessage(e, 'Error al eliminar la ONT'));
    }
    finally {
        deletingId.value = null;
    }
}
// ---- TR-069: asignar/quitar el ACS (GenieACS) de una ONT ----
const tr069Modal = ref<OltOnt | null>(null);
const tr069AcsUrl = ref('');
const tr069Veip = ref(1);
const tr069Saving = ref(false);
const tr069Error = ref<string | null>(null);
async function openTr069Modal(ont: OltOnt) {
    tr069Modal.value = ont;
    tr069Error.value = null;
    tr069Veip.value = 1;
    if (ont.tr069_acs_url) {
        tr069AcsUrl.value = ont.tr069_acs_url;
        return;
    }
    try {
        const profile = await tr069Store.fetchAcsProfile(deviceId.value);
        tr069AcsUrl.value = profile?.acs_url ?? '';
    }
    catch {
        tr069AcsUrl.value = '';
    }
}
async function handleTr069Assign() {
    if (!tr069Modal.value || !tr069AcsUrl.value)
        return;
    tr069Saving.value = true;
    tr069Error.value = null;
    try {
        await oltStore.assignTr069(deviceId.value, tr069Modal.value.id, tr069AcsUrl.value, tr069Veip.value);
        tr069Modal.value = null;
    }
    catch (e) {
        tr069Error.value = getErrorMessage(e, 'Error al asignar el ACS en la OLT');
    }
    finally {
        tr069Saving.value = false;
    }
}
async function handleTr069Remove() {
    if (!tr069Modal.value)
        return;
    tr069Saving.value = true;
    tr069Error.value = null;
    try {
        await oltStore.removeTr069(deviceId.value, tr069Modal.value.id, tr069Veip.value);
        tr069Modal.value = null;
    }
    catch (e) {
        tr069Error.value = getErrorMessage(e, 'Error al desactivar TR-069 en la OLT');
    }
    finally {
        tr069Saving.value = false;
    }
}
// ---- Perfil ACS (GenieACS) por defecto de esta OLT ----
const showAcsProfileModal = ref(false);
const acsProfileId = ref<string | null>(null);
const acsProfileForm = ref({
    acs_url: '',
    acs_username: '',
    acs_password: '',
    inform_interval: 300,
});
const acsProfileLoading = ref(false);
const acsProfileSaving = ref(false);
const acsProfileError = ref<string | null>(null);
const acsProfileSaved = ref(false);
async function openAcsProfileModal() {
    showAcsProfileModal.value = true;
    acsProfileError.value = null;
    acsProfileSaved.value = false;
    acsProfileLoading.value = true;
    try {
        const profile = await tr069Store.fetchAcsProfile(deviceId.value);
        acsProfileId.value = profile?.id ?? null;
        acsProfileForm.value = {
            acs_url: profile?.acs_url ?? '',
            acs_username: profile?.acs_username ?? '',
            acs_password: profile?.acs_password ?? '',
            inform_interval: profile?.inform_interval ?? 300,
        };
    }
    catch (e) {
        acsProfileError.value = getErrorMessage(e, 'Error al cargar el perfil ACS');
    }
    finally {
        acsProfileLoading.value = false;
    }
}
async function handleSaveAcsProfile() {
    if (!acsProfileForm.value.acs_url)
        return;
    acsProfileSaving.value = true;
    acsProfileError.value = null;
    acsProfileSaved.value = false;
    try {
        const saved = await tr069Store.saveAcsProfile(deviceId.value, acsProfileForm.value, acsProfileId.value ?? undefined);
        acsProfileId.value = saved.id;
        acsProfileSaved.value = true;
    }
    catch (e) {
        acsProfileError.value = getErrorMessage(e, 'Error al guardar el perfil ACS');
    }
    finally {
        acsProfileSaving.value = false;
    }
}
</script>

<template>
  <AppLayout class="olt-layout">
    <div class="olt-detail">
      <p v-if="deviceLoading" class="olt-empty" role="status">Cargando OLT…</p>
      <p v-else-if="deviceError" class="olt-notice error" role="alert">{{ deviceError }} <button @click="router.go(0)">Reintentar</button>
</p>
      <p v-else-if="!device" class="olt-empty">OLT no encontrada.</p>
      <template v-if="device">
        <header class="olt-header">
          <div class="olt-title">
<span class="olt-device-icon" aria-hidden="true">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
<rect x="3" y="4" width="18" height="6" rx="1.5"/>
<rect x="3" y="14" width="18" height="6" rx="1.5"/>
<path d="M7 7h2m-2 10h2m4-10h5m-5 10h5"/>
</svg>
</span>
<div>
<p class="olt-eyebrow">Equipo de acceso</p>
<h1>{{ device.name }}</h1>
<p>{{ device.brand.toUpperCase() }} · Modelo no informado · {{ device.host }}:{{ device.telnet_port }}</p>
</div>
</div>
          <div class="olt-refresh">
<button class="btn-primary" :disabled="fullSyncing || oltWriteBusy" :aria-busy="fullSyncing" @click="handleTriggerFullSync">{{ fullSyncing ? 'Actualizando…' : 'Actualizar ahora' }}</button>
<span>Sincronizar la OLT en segundo plano</span>
</div>
        </header>
        <p v-if="fullSyncMessage" class="olt-notice" :class="{ error: fullSyncError }" :role="fullSyncError ? 'alert' : 'status'">{{ fullSyncMessage }}</p>
        <div class="olt-reading">
<span>Última sincronización: <strong>{{ checkedAtLabel }}</strong>
<span v-if="summary?.checkedAt"> · {{ relativeTime(summary.checkedAt) }}</span>
</span>
<span v-if="summary && (!summary.scanComplete || syncFreshness.stale)" class="olt-warning">{{ !summary.scanComplete ? 'Lectura parcial' : 'Datos antiguos' }}</span>
</div>
        <div class="olt-stats" aria-label="Resumen de ONTs de la última sincronización">
          <div v-for="stat in [{key:'online',label:'En línea',tone:'online'}, {key:'offline',label:'Sin conexión',tone:'offline'}, {key:'lowSignal',label:'Rx ONU baja',tone:'warning'}, {key:'unconfigured',label:'Sin autorizar',tone:'blue'}, {key:'disabled',label:'Deshabilitadas',tone:'muted'}]" :key="stat.key" class="olt-stat">
<span :class="['olt-dot',stat.tone]">
</span>
<span>{{ stat.label }}</span>
<strong>{{ summaryLoading && !summary ? '…' : summary ? summary[stat.key as keyof OltSummary] : '—' }}</strong>
</div>
        </div>
        <p v-if="summaryError" class="olt-notice error" role="alert">{{ summaryError }}{{ summary ? ' · Se conserva la lectura anterior.' : '' }}</p>
        <details class="olt-calculation">
<summary>ONTs del resumen guardado · Cómo se cuentan estos indicadores</summary>
<p>Son conteos de ONTs del resumen guardado. Rx ONU baja usa el umbral existente de −27 dBm. Pueden solaparse: una ONT deshabilitada puede figurar sin conexión. No se suman. Las listas usan registros y lecturas propios; sus cifras pueden diferir.</p>
<button :disabled="summaryLoading" @click="loadSummary">{{ summaryLoading ? 'Consultando…' : 'Volver a consultar solo el resumen guardado' }}</button>
</details>
        <nav class="olt-tabs" aria-label="Secciones del detalle de OLT">
<button v-for="tab in sections" :key="tab.id" :aria-current="section === tab.id ? 'page' : undefined" :class="{ selected: section === tab.id }" @click="section = tab.id">{{ tab.label }}<span v-if="tab.id === 'onts'">{{ ontsError || ontsLoading ? '—' : deviceOnts.length }}</span>
</button>
</nav>

        <section v-show="section === 'onts'" ref="ontsTableEl" class="olt-surface" aria-label="Listado de ONTs">
          <div class="olt-section-heading">
<div>
<h2>ONTs</h2>
<p>Localiza un equipo por serial, cliente, descripción o posición física.</p>
</div>
<button class="btn-secondary" @click="showColumns = !showColumns" :aria-pressed="showColumns">{{ showColumns ? 'Ocultar' : 'Mostrar' }} columnas secundarias</button>
</div>
          <div ref="ontTabsEl" class="olt-subtabs">
<button v-for="t in [{id:'all',label:'Registradas'}, {id:'uncfg',label:'Nuevas por autorizar'}, {id:'reconnect',label:'Por reconectar'}, {id:'disabled',label:'Deshabilitadas'}, {id:'retired',label:'Retiradas / historial'}]" :key="t.id" :class="{ selected: activeOntTab === t.id }" :aria-pressed="activeOntTab === t.id" @click="activeOntTab = t.id as OntTab">{{ t.label }}</button>
</div>
          <RetiredOntsPanel v-if="activeOntTab === 'retired'" :device-id="deviceId" />
          <template v-if="activeOntTab === 'all'">
            <div class="olt-filters">
<label class="olt-search">Buscar ONT<input v-model="ontSearch" type="search" placeholder="Serial, cliente, descripción o 1/2/1:8" />
</label>
<label>Estado<select v-model="statusFilter">
<option v-for="(label, key) in STATUS_FILTER_LABEL" :key="key" :value="key">{{ label }}</option>
</select>
</label>
<label>Puerto físico<select v-model="physicalFilter">
<option value="">Todos los puertos</option>
<option v-for="p in ponOccupancy" :key="p.slot+'/'+p.port" :value="p.slot+'/'+p.port">Slot {{ p.slot }} / Puerto {{ p.port }}</option>
</select>
</label>
<label>Zona comercial<select v-model="zoneFilter">
<option value="">Todas las zonas</option>
<option v-for="z in catalogsStore.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
<option value="unassigned">Sin zona vinculada</option>
</select>
</label>
<label>Caja NAP<select v-model="napFilter" :disabled="napSourceLoading || !!napSourceError">
<option value="">Todas las NAP</option>
<option value="none">Sin NAP asignada</option>
<option v-for="n in napOptions" :key="n.id" :value="n.id">{{ n.name }}</option>
</select>
<small v-if="napSourceError">{{ napSourceError }} <button type="button" @click="loadNapSource">Reintentar</button></small>
</label>
</div>
            <div class="olt-results">
<span>{{ ontsLoading ? 'Cargando registros…' : ontsError ? 'Listado no disponible' : filteredOnts.length + ' resultados de ' + deviceOnts.length + ' ONTs cargadas' }}</span>
<div class="olt-chips">
<span v-if="ontSearch">Búsqueda: {{ ontSearch }}</span>
<span v-if="statusFilter !== 'all'">{{ STATUS_FILTER_LABEL[statusFilter] }}</span>
<button v-if="physicalFilter" @click="physicalFilter = ''">Slot/puerto {{ physicalFilter }} ×</button>
<button v-if="zoneFilter" @click="zoneFilter = ''">{{ zoneFilter === 'unassigned' ? 'Sin zona' : catalogsStore.zones.find(z => z.id === zoneFilter)?.name }} ×</button>
<button v-if="napFilter" @click="napFilter = ''">{{ napFilter === 'none' ? 'Sin NAP asignada' : napOptionsAll.find(n => n.id === napFilter)?.name }} ×</button>
<button v-if="hasFilters" @click="clearFilters">Limpiar</button>
</div>
</div>
            <p v-if="ontsError" class="olt-notice error" role="alert">{{ ontsError }} <button :disabled="ontsLoading" @click="loadOnts">Reintentar listado</button>
</p>
            <p v-else-if="ontsLoading && !deviceOnts.length" class="olt-empty" role="status">Cargando ONTs…</p>
            <p v-else-if="!filteredOnts.length" class="olt-empty">{{ hasFilters ? 'Sin resultados para los filtros seleccionados.' : 'No hay ONTs registradas en esta OLT.' }}</p>
            <div v-else class="olt-table-wrap">
<table class="olt-table">
<thead>
<tr>
<th>Posición / serial</th>
<th>Cliente / zona comercial</th>
<th>Estado</th>
<th>Señal ONU · dBm</th>
<th v-if="showColumns">VLAN / modelo / alta</th>
<th v-if="showColumns">TR-069</th>
<th>Acciones</th>
</tr>
</thead>
<tbody>
              <tr v-for="ont in pagedOnts" :key="ont.id" :data-ont-id="ont.id">
<td data-label="Posición / serial">
<strong class="olt-mono">{{ ont.frame }}/{{ ont.slot }}/{{ ont.port }}:{{ ont.ont_id }}</strong>
<span class="olt-mono">{{ ont.serial }}</span>
</td>
<td data-label="Cliente / zona">
<strong>{{ ont.clients ? ont.clients.first_name + ' ' + ont.clients.last_name : ont.description || 'Sin cliente vinculado' }}</strong>
<span>{{ ont.zones?.name || 'Sin zona vinculada' }}<span v-if="!ont.clients"> · Descripción de OLT, sin vínculo verificado</span> · <span class="olt-nap">{{ ont.nap.status === 'resolved' ? ont.nap.nap.name : ont.nap.status === 'none' ? 'Sin NAP asignada' : 'NAP no disponible' }}</span>
</span>
</td>
<td data-label="Estado">
<span class="badge" :class="STATUS_CLASS[ont.status]">{{ STATUS_LABEL[ont.status] ?? ont.status }}<template v-if="ont.last_synced_at"> · {{ relativeTime(ont.last_synced_at) }}</template></span>
<small v-if="ont.admin_state === 'disable'">Administrativamente deshabilitada</small>
</td>
<td data-label="Señal ONU">
<span>Rx ONU <b>{{ ont.rx_power ?? '—' }}</b>
</span>
<span>Tx ONU <b>{{ ont.tx_power ?? '—' }}</b>
</span>
</td>
<td v-if="showColumns" data-label="Datos secundarios">VLAN {{ ont.vlan ?? '—' }}<span>{{ ont.onu_type || 'Modelo no disponible' }}</span>
<span>{{ formatPeruDateTime(ont.created_at) }} (Perú)</span>
</td>
<td v-if="showColumns" data-label="TR-069">{{ ont.tr069_enabled ? 'Configurado' : 'Sin configurar' }}</td>
<td class="olt-actions" data-label="Acciones">
<button class="olt-link" @click="openOntDetail(ont)">Ver detalle</button>
<details class="olt-menu">
<summary :aria-label="'Más acciones para ' + ont.serial">Más</summary>
<div>
<button :disabled="!canWriteOnt || oltWriteBusy" @click="handleToggle(ont)">{{ togglingId === ont.id ? 'Aplicando…' : ont.admin_state === 'enable' ? 'Desactivar' : 'Activar' }}</button>
<button :disabled="!canWriteOnt || oltWriteBusy" class="olt-danger" @click="handleDelete(ont)">{{ deletingId === ont.id ? 'Eliminando…' : 'Eliminar' }}</button>
<span v-if="!canWriteOnt">Sin permiso de operación</span>
</div>
</details>
</td>
</tr>
            </tbody>
</table>
</div>
            <div v-if="!ontsError && filteredOnts.length" class="olt-pagination">
<span>{{ (page-1)*pageSize+1 }}–{{ Math.min(page*pageSize, filteredOnts.length) }} de {{ filteredOnts.length }} · Página {{ page }} / {{ pageCount }}</span>
<div>
<button :disabled="page === 1" @click="page--">Anterior</button>
<button :disabled="page >= pageCount" @click="page++">Siguiente</button>
</div>
</div>
          </template>
        <UnconfiguredOntsTab
          v-else-if="activeOntTab === 'uncfg'"
          :onts="newUnconfiguredOnts"
          :loading="unconfiguredLoading"
          :error="unconfiguredError"
          :checked-at="unconfiguredCheckedAt"
          :live="unconfiguredLive"
          @refresh="loadUnconfigured()"
          @refresh-live="loadUnconfigured({ live: true })"
          @authorize="openAuthorize($event)"
        />
        <ReconnectOntsTab
          v-else-if="activeOntTab === 'reconnect'"
          :onts="reconnectOnts"
          :loading="unconfiguredLoading"
          :error="unconfiguredError"
          :checked-at="unconfiguredCheckedAt"
          :live="unconfiguredLive"
          @refresh="loadUnconfigured()"
          @refresh-live="loadUnconfigured({ live: true })"
          @reauthorize="openAuthorize($event)"
        />
        <DisabledOntsTab
          v-else-if="activeOntTab === 'disabled'"
          :items="disabledOnts"
          :loading="disabledLoading"
          :error="disabledError"
          :checked-at="disabledCheckedAt"
          :enabling-id="enablingDisabledId"
          @refresh="loadDisabled"
          @enable-service="handleEnableService"
        />

        </section>

        <section v-show="section === 'pon'" class="olt-surface" aria-label="Puertos PON">
<div class="olt-section-heading">
<div>
<h2>Puertos PON</h2>
<p>Ocupación de registros sincronizados. Selecciona un puerto para ver sus ONTs.</p>
</div>
</div>
<details class="olt-calculation">
<summary>Cómo se calcula</summary>
<p>Se agrupan los registros por slot y puerto físico. La numeración operativa PON corresponde a los puertos conocidos y puede desplazarse; no es una identidad estable. La capacidad de 128 procede del límite GPON ZTE usado por la aplicación; otros fabricantes se muestran sin capacidad confirmada. No es una medición de puertos físicos vacíos ni de equipos todavía sin importar.</p>
</details>
<p v-if="ontsError" class="olt-notice error">{{ ontsError }}</p>
<p v-else-if="ontsLoading" class="olt-empty">Cargando puertos…</p>
<p v-else-if="!ponOccupancy.length" class="olt-empty">Sin registros sincronizados para agrupar por puerto.</p>
<div v-for="slotNumber in ponSlots" :key="slotNumber" class="olt-slot">
<h3>Slot {{ slotNumber }} <span>{{ ponOccupancy.filter(p => p.slot === slotNumber).length }} puertos conocidos</span>
</h3>
<div class="olt-pon-grid">
<article v-for="p in ponOccupancy.filter(p => p.slot === slotNumber)" :key="p.slot+'/'+p.port" class="olt-pon-card">
<button class="olt-pon-select" @click="selectPon(p)">
<strong>Puerto {{ p.port }}</strong>
<span>PON {{ String(p.ponNumber).padStart(2,'0') }} · operativo</span>
<b>{{ p.count }} <small>ONTs registradas</small>
</b>
</button>
<template v-if="device.brand.toLowerCase() === 'zte'">
<div class="olt-bar">
<i :style="{width: p.pct+'%'}">
</i>
</div>
<p>{{ p.count }} / {{ p.max }} · referencia GPON de la aplicación</p>
<p>Capacidad configurada/verificada: no disponible</p>
</template>
<p v-else>Capacidad no confirmada</p>
<button v-if="p.dominantZone" class="olt-plain" @click="openPonZoneDetail(p, p.dominantZone.zoneId, p.dominantZone.zoneName)">{{ p.dominantZone.zoneName }} · {{ p.dominantZone.count }} predominantes</button>
<p v-else>Sin zona predominante</p>
<details>
<summary>{{ p.otherZonesCount }} otras zonas · {{ sinZonaCount(p) }} sin zona</summary>
<button v-for="z in p.zoneBreakdown.slice(1)" :key="z.zoneId" class="olt-plain" @click="openPonZoneDetail(p,z.zoneId,z.zoneName)">{{ z.zoneName }} · {{ z.count }}</button>
<button class="olt-plain" @click="openPonZoneDetail(p,null,'Sin zona identificada')">Sin zona · {{ sinZonaCount(p) }}</button>
</details>
<button v-if="ponPortIssues(p).pendienteVinculacion > 0" class="olt-plain" @click="openDiscrepancyModal(p,'unlinked')">Revisar vínculos · {{ ponPortIssues(p).pendienteVinculacion }} pendientes</button>
<button v-else class="olt-plain" @click="openDiscrepancyModal(p)">Ver registros del puerto</button>
<button v-if="ponPortIssues(p).discrepanciaReal" class="olt-warning" @click="openDiscrepancyModal(p,'zone_mismatch')">{{ ponPortIssues(p).discrepanciaReal }} discrepancias de zona</button>
<details v-if="ponPortIssues(p).datosAmbiguos" class="olt-catalog-issues">
<summary>{{ ponPortIssues(p).datosAmbiguos }} ONTs con referencia de zona sin resolver</summary>
<p>La referencia procede del catálogo para el número operativo PON {{ String(p.ponNumber).padStart(2,'0') }}. No confirma una falla del puerto físico ni una discrepancia del cliente.</p>
<div v-for="issue in ponCatalogIssueBreakdown(ontsOfPort(p))" :key="issue.status">
<button class="olt-plain" @click="openDiscrepancyModal(p,issue.status)">{{ issue.count }} ONTs {{ issue.label }} · Ver desglose</button>
<p v-if="issue.zones.length">Zonas declaradas: {{ issue.zones.join(' · ') }}</p>
</div>
</details>
<p v-if="ponZoneMismatchOfficialName(p)" class="olt-warning">Zona de catálogo: {{ ponZoneMismatchOfficialName(p) }}</p>
<p v-if="ponZoneAmbiguousCount(p)" class="olt-warning">{{ ponZoneAmbiguousCount(p) }} zonas de catálogo para este número operativo</p>
</article>
</div>
</div>
</section>

        <section v-show="section === 'telemetry'" class="olt-surface" aria-label="Telemetría">
<div class="olt-section-heading">
<div>
<h2>Telemetría</h2>
<p>Lectura guardada · {{ health?.checkedAt ? formatPeruDateTime(health.checkedAt) + ' (Perú)' : 'Sin fecha de lectura' }}</p>
</div>
<button class="btn-secondary" :disabled="healthLoading" @click="loadHealth">{{ healthLoading ? 'Consultando…' : 'Consultar telemetría guardada' }}</button>
</div>
<p v-if="healthError" class="olt-notice error" role="alert">{{ healthError }}{{ health ? ' · Se conserva la lectura anterior.' : '' }}</p>
<p v-if="healthLoading && !health" class="olt-empty">Cargando telemetría…</p>
<div class="olt-health-grid">
<article v-for="m in metrics" :key="m.label" class="olt-health">
<h3>{{ m.label }}</h3>
<strong>{{ m.value ?? '—' }} <small>{{ m.unit }}</small>
</strong>
<div v-if="m.value != null" class="olt-bar">
<i :style="{width: Math.min(100,Math.max(0,m.value/m.max*100))+'%',background: m.value >= m.danger ? '#dc2626' : m.value >= m.warn ? '#b7791f' : '#2673b8'}">
</i>
</div>
<p>{{ m.value == null ? 'Sin lectura disponible' : m.note }}</p>
<span v-if="m.value != null && m.value >= m.warn" class="olt-warning">{{ m.value >= m.danger ? 'Umbral crítico' : 'Umbral de alerta' }}</span>
</article>
<article class="olt-health">
<h3>Tiempo encendido</h3>
<strong>{{ health?.uptime ? Math.round(health.uptime.totalHours) : '—' }} <small>h</small>
</strong>
<p>{{ health?.uptime?.raw || 'Sin lectura disponible' }}</p>
</article>
</div>
<div class="olt-table-wrap">
<table class="olt-table">
<thead>
<tr>
<th>Tarjeta / slot</th>
<th>Temperatura · °C</th>
<th>CPU · % / 5 min</th>
<th>RAM · %</th>
</tr>
</thead>
<tbody>
<tr v-for="s in healthSlots" :key="s">
<td data-label="Tarjeta">Slot {{ s }}</td>
<td data-label="Temperatura">{{ health?.temperature.find(t => t.slot === s)?.tempC ?? '—' }}</td>
<td data-label="CPU">{{ health?.load.find(t => t.slot === s)?.cpuPercent ?? '—' }}</td>
<td data-label="RAM">{{ health?.load.find(t => t.slot === s)?.memPercent ?? '—' }}</td>
</tr>
</tbody>
</table>
</div>
<p v-if="!healthSlots.length" class="olt-empty">Sin lecturas por tarjeta.</p>
<details class="olt-calculation">
<summary>Fuentes y umbrales</summary>
<p>Lectura de salud sincronizada de la OLT. Temperatura máxima; CPU y RAM medias entre las tarjetas informadas. Umbrales conservados: temperatura 50/65 °C; CPU y RAM 70/85 %. Sin histórico ni tendencia.</p>
</details>
</section>

        <section v-show="section === 'alerts'" class="olt-surface" aria-label="Alertas">
<div class="olt-section-heading">
<div>
<h2>Alertas</h2>
<p>Incidencias y suspensiones separadas. La detección no indica el instante exacto de desconexión.</p>
</div>
</div>
<div class="olt-subtabs">
<button :class="{selected: alertsTab === 'estado'}" @click="alertsTab = 'estado'">Estado registrado</button>
<button :class="{selected: alertsTab === 'historial'}" @click="alertsTab = 'historial'">Historial</button>
<button :class="{selected: alertsTab === 'session'}" @click="alertsTab = 'session'">Notificaciones de esta sesión · {{ alertViews.length }}</button>
</div>
          <template v-if="alertsTab === 'estado'">
<div class="olt-filters">
<label>Categoría<select v-model="alertCategory">
<option value="offline">Conectividad · {{ ontsError ? '—' : connectionCounts.linkedOffline }}</option>
<option value="suspended">Suspensión administrativa · {{ ontsError ? '—' : connectionCounts.linkedSuspended }}</option>
<option value="online">Conectadas · {{ ontsError ? '—' : connectionCounts.linkedOnline }}</option>
<option value="unknown">Estado no confirmado · {{ ontsError ? '—' : connectionCounts.linkedUnknown }}</option>
<option value="unlinked">Sin vínculo verificado · {{ ontsError ? '—' : connectionCounts.unlinked }}</option>
</select>
</label>
<label>Zona comercial<select v-model="alertZone">
<option value="">Todas las zonas</option>
<option v-for="z in catalogsStore.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
</select>
</label>
<label class="olt-search">Cliente<input v-model="alertSearch" placeholder="Buscar cliente por nombre" />
</label>
</div>
<p class="olt-results">{{ ontsError || ontsLoading ? 'Lectura de ONTs no disponible' : alertTotal + ' registros de ONTs con vínculo cliente/contrato evaluado' }}</p>
<p v-if="ontsError" class="olt-notice error">{{ ontsError }}</p>
<div v-else class="olt-table-wrap">
<table class="olt-table">
<thead>
<tr>
<th>Cliente / contrato</th>
<th>ONT / puerto físico</th>
<th>Estado registrado</th>
<th>Detección / lectura · Perú</th>
<th>Accesos</th>
</tr>
</thead>
<tbody>
<tr v-for="r in alertRows.slice((alertPage-1)*25,alertPage*25)" :key="r.ontDbId">
<td data-label="Cliente / contrato">
<strong>{{ r.client.name }}</strong>
<span>{{ r.contract.contractNumber || 'Sin número' }} · {{ r.contract.clientCode }}</span>
<span>{{ r.zoneName || 'Sin zona' }}</span>
</td>
<td data-label="ONT / puerto">
<span class="olt-mono">{{ r.serial }}</span>
<span>Slot {{ r.slot }} / Puerto {{ r.port }} : {{ r.ontId }}</span>
</td>
<td data-label="Estado">{{ alertCategory === 'suspended' ? suspensionLabel(r.ontDbId) : 'Sin conexión' }}</td>
<td data-label="Detección / lectura">{{ alertCategory === 'offline' ? (disconnectDetectedAt.get(r.ontDbId) ? 'Detectado: ' + formatPeruDateTime(disconnectDetectedAt.get(r.ontDbId)!) : 'Detección no disponible') : (ontLastSyncedAt(r.ontDbId) ? 'Último cambio registrado: ' + formatPeruDateTime(ontLastSyncedAt(r.ontDbId)!) : 'Fecha no disponible') }}</td>
<td data-label="Accesos">
<div class="olt-row-links">
<router-link :to="'/clientes/'+r.client.id+'/servicios/'+r.contract.id">Ver cliente</router-link>
<button class="olt-link" @click="openOntFromAlert(r.ontDbId)">Ver ONU</button>
</div>
</td>
</tr>
<tr v-for="o in otherAlertRows.slice((alertPage-1)*25,alertPage*25)" :key="o.id">
<td data-label="Cliente">{{ o.clients ? o.clients.first_name+' '+o.clients.last_name : o.description || 'Sin cliente' }}<span>{{ o.service_contracts?.contract_number || 'Sin contrato verificado' }}</span>
</td>
<td data-label="ONT / puerto">
<span>{{ o.serial }}</span>
<span>Slot {{ o.slot }} / Puerto {{ o.port }} : {{ o.ont_id }}</span>
</td>
<td data-label="Estado">{{ alertCategory === 'unlinked' ? (o.client_id ? 'Cliente sin contrato verificado' : 'Sin cliente vinculado') : alertCategory === 'online' ? 'En línea' : 'Estado no confirmado' }}</td>
<td data-label="Lectura">{{ o.last_synced_at ? formatPeruDateTime(o.last_synced_at) : 'Fecha no disponible' }}</td>
<td data-label="Accesos">
<div class="olt-row-links">
<button class="olt-link" @click="openOntDetail(o)">Ver ONU</button>
</div>
</td>
</tr>
</tbody>
</table>
</div>
<p v-if="!ontsError && !ontsLoading && !alertTotal" class="olt-empty">Sin registros en esta categoría con los filtros seleccionados.</p>
<div v-if="alertTotal > 25" class="olt-pagination">
<span>{{ alertTotal }} resultados · Página {{ alertPage }}</span>
<div>
<button :disabled="alertPage === 1" @click="alertPage--">Anterior</button>
<button :disabled="alertPage*25 >= alertTotal" @click="alertPage++">Siguiente</button>
</div>
</div>
</template>
          <div v-if="alertsTab === 'session'" class="olt-session">
<p>Solo eventos recibidos mientras esta pantalla está abierta. Se pierden al recargar.</p>
<p v-if="!alertViews.length" class="olt-empty">Sin notificaciones en esta sesión.</p>
<article v-for="a in alertViews" :key="a.id">
<strong>{{ a.kindLabel }}</strong>
<span>{{ a.client?.name || 'Sin vínculo verificado' }} · {{ a.contract?.contractNumber || 'Sin contrato' }} · {{ a.serial }} · Slot {{ a.slot }} / Puerto {{ a.port }} · {{ a.zoneName || 'Sin zona' }}</span>
<span>Detectado: {{ a.atFormatted }} (Perú)</span>
<div class="olt-row-links">
<router-link v-if="a.client && a.contract" :to="'/clientes/'+a.client.id+'/servicios/'+a.contract.id">Ver cliente</router-link>
<button class="olt-link" @click="openOntFromAlert(a.ontDbId)">Ver ONU</button>
<button @click="oltStore.dismissAlert(a.id)" :aria-label="'Descartar notificación ' + a.kindLabel">Descartar</button>
</div>
</article>
</div>
        <div v-show="alertsTab === 'historial'" class="rounded-xl border border-slate-200 bg-white p-4 mb-4">
          <button class="flex items-center justify-between w-full text-left" @click="toggleAlertLog">
            <h3 class="text-sm font-semibold">Historial de alertas</h3>
            <span class="text-xs text-sky-600">{{ showAlertLog ? 'Ocultar ▲' : 'Ver historial ▼' }}</span>
          </button>

          <div v-if="showAlertLog" class="mt-3">
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">
              <div>
                <label class="block text-[11px] text-slate-500 mb-1">Desde</label>
                <input v-model="alertLogFilters.from" type="date" class="field-input text-xs" />
              </div>
              <div>
                <label class="block text-[11px] text-slate-500 mb-1">Hasta</label>
                <input v-model="alertLogFilters.to" type="date" class="field-input text-xs" />
              </div>
              <div>
                <label class="block text-[11px] text-slate-500 mb-1">Cliente</label>
                <select v-model="alertLogFilters.clientId" class="field-input text-xs">
                  <option value="">Todos</option>
                  <option v-for="c in alertLogClientOptions" :key="c.id" :value="c.id">{{ c.name }}</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-slate-500 mb-1">Zona</label>
                <select v-model="alertLogFilters.zoneId" class="field-input text-xs">
                  <option value="">Todas</option>
                  <option v-for="z in catalogsStore.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-slate-500 mb-1">Evento</label>
                <select v-model="alertLogFilters.kind" class="field-input text-xs">
                  <option value="">Todos</option>
                  <option value="offline">Internet desconectado</option>
                  <option value="recovered">Internet reconectado</option>
                  <option value="lowSignal">Señal óptica baja</option>
                  <option value="signalRecovered">Señal óptica recuperada</option>
                </select>
              </div>
            </div>
            <button class="btn-secondary text-xs mb-3" :disabled="alertLogLoading" @click="loadAlertLog()">
              {{ alertLogLoading ? 'Consultando...' : 'Filtrar' }}
            </button>
            <p v-if="alertLogError" class="text-xs text-red-600 mb-2">{{ alertLogError }}</p>

            <div v-if="alertLogItems.length" class="space-y-2">
              <div
                v-for="h in alertLogItems"
                :key="h.id"
                class="rounded-lg border px-3 py-2 text-sm"
                :class="h.severity === 'critical' ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50'"
              >
                <div class="flex items-start justify-between gap-3">
                  <span class="font-semibold text-xs" :class="h.severity === 'critical' ? 'text-red-800' : 'text-emerald-800'">Evento registrado: {{ h.kindLabel }}</span>
                  <span class="text-xs text-slate-500 whitespace-nowrap">{{ relativeTime(h.at) }} · {{ h.atFormatted }} (Perú)</span>
                </div>
                <div class="olt-row-links mt-1 text-slate-800 text-sm">
                  <router-link
                    v-if="h.client && h.contract"
                    :to="`/clientes/${h.client.id}/servicios/${h.contract.id}`"
                    class="font-medium text-sky-700 hover:underline"
                  >
                    👤 {{ h.client.name }}
                  </router-link>
                  <span v-else class="text-slate-500">⬜ Pendiente de vincular</span>
                  <span v-if="h.contract?.clientCode" class="text-slate-400"> · código {{ h.contract.clientCode }}</span>
                  <button v-if="h.oltOntId && !h.retired" class="ml-2 text-xs text-sky-600 hover:underline" @click="openOntFromAlertLog(h.oltOntId)">
                    Ver ONT
                  </button>
                </div>
                <p class="mt-1 text-[11px] text-slate-500">
                  <span v-if="h.zoneName">{{ h.zoneName }} · </span>
                  <span v-if="h.durationMinutes != null">duración aprox. {{ h.durationMinutes }} min · </span>
                  <span :class="h.retired ? 'font-semibold text-amber-800' : ''">{{ h.currentStatusLabel }} · </span>
                  <span v-if="h.ont?.slot != null">{{ h.retired ? 'Última posición histórica: ' : 'Posición registrada: ' }}Slot {{ h.ont.slot }}/Puerto {{ h.ont.port }}/ONU {{ h.ont.ontId }} · </span>
                  <span v-if="h.ont?.serial">{{ h.ont.serial }}</span>
                  <span v-if="h.retired && h.ont?.retiredAt"> · retiro: {{ relativeTime(h.ont.retiredAt) }}</span>
                </p>
                <p v-if="h.detail" class="mt-1 text-xs text-slate-600">Dato registrado en el evento: {{ h.detail }}
                </p>
              </div>
            </div>
            <p v-else-if="!alertLogLoading" class="text-xs text-slate-500">Sin eventos en el rango consultado.</p>

            <div v-if="alertLogTotal > ALERT_LOG_PAGE_SIZE" class="flex items-center justify-between mt-3 text-xs text-slate-500">
              <button class="btn-secondary text-xs" :disabled="alertLogOffset === 0 || alertLogLoading" @click="alertLogPrevPage">← Anterior</button>
              <span>{{ alertLogOffset + 1 }}–{{ Math.min(alertLogOffset + ALERT_LOG_PAGE_SIZE, alertLogTotal) }} de {{ alertLogTotal }}</span>
              <button
                class="btn-secondary text-xs"
                :disabled="alertLogOffset + ALERT_LOG_PAGE_SIZE >= alertLogTotal || alertLogLoading"
                @click="alertLogNextPage"
              >
                Siguiente →
              </button>
            </div>
          </div>
        </div>


        </section>
        <section v-show="section === 'tools'" class="olt-surface olt-tools" aria-label="Herramientas">
<div class="olt-section-heading">
<div>
<h2>Herramientas</h2>
<p>Ejecuta cada operación de forma explícita. El alcance y el progreso se indican junto a sus controles.</p>
</div>
</div>
<article>
<h3>Configuración ACS</h3>
<p>Servidor GenieACS utilizado para configurar TR-069 en las ONTs.</p>
<button class="btn-secondary" @click="openAcsProfileModal">ACS (GenieACS) por defecto</button>
</article>
        <div class="rounded-xl border border-slate-200 bg-slate-100 p-4 mb-4">
          <h3 class="text-sm font-semibold mb-3">Consultar puerto GPON</h3>
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="block text-xs text-slate-600 mb-1">Puerto PON</label>
              <select v-model="portSelection" class="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm">
                <option value="all">TODOS los puertos</option>
                <option v-for="p in knownPorts" :key="`${p.slot}/${p.port}`" :value="`${p.slot}/${p.port}`">
                  Slot {{ p.slot }} · Puerto {{ p.port }} ({{ p.count }})
                </option>
                <option value="manual">Otro puerto...</option>
              </select>
            </div>
            <template v-if="portSelection === 'manual'">
              <div>
                <label class="block text-xs text-slate-600 mb-1">Slot</label>
                <input v-model.number="slot" type="number" min="1" class="w-24 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm" />
              </div>
              <div>
                <label class="block text-xs text-slate-600 mb-1">Puerto</label>
                <input v-model.number="port" type="number" min="1" class="w-24 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm" />
              </div>
            </template>
            <button v-if="portSelection === 'all'" :disabled="oltWriteBusy || fullSyncing" class="btn-secondary" @click="handleTriggerFullSync">
              {{ fullSyncing ? 'Escaneando...' : 'Escanear todos los puertos' }}
            </button>
            <button v-else :disabled="oltWriteBusy" class="btn-secondary" @click="handlePortSync">
              {{ syncing ? 'Sincronizando...' : 'Sincronizar este puerto' }}
            </button>
            <button v-if="canAuthorizeOnt" :disabled="oltWriteBusy" class="btn-primary" @click="openAuthorize()">
              + Registrar ONT
            </button>
          </div>
          <p v-if="portSelection === 'all' && fullSyncMessage" class="text-xs text-slate-600 mt-3">{{ fullSyncMessage }}</p>
          <p v-if="syncMessage" class="text-xs text-slate-600 mt-3">{{ syncMessage }}</p>
          <p class="text-xs text-slate-500 mt-3">
            Selecciona un puerto físico conocido o indica otro slot y puerto. El escaneo completo se ejecuta en segundo plano y puede tardar varios minutos.
          </p>
        </div>

        <div class="rounded-xl border border-amber-800/40 bg-amber-950/20 p-4">
          <h3 class="text-sm font-semibold mb-1">Importar o actualizar ONTs</h3>
          <p>Lee la OLT e incorpora o actualiza sus registros en SmartRayco, sin reconfigurar los equipos.</p>
          <details><summary>Alcance de la importación</summary>
          <p class="text-xs text-slate-600 mb-3">
            Si esta OLT ya tenia ONTs configuradas desde antes de usar SmartRayco (ej. desde SmartOLT), no
            apareceran aqui hasta importarlas. Trae serial, tipo, nombre (de la OLT), plan, VLAN y señal
            Rx/Tx de todas. Esto solo lee la OLT (sin cambiar nada) y puede tardar varios minutos con
            cientos de ONTs — se puede repetir cuando quieras para refrescar todo.
          </p>
          </details>
          <button v-if="canAuthorizeOnt" :disabled="oltWriteBusy" class="btn-secondary" @click="handleImportExisting">
            {{ importing ? 'Importando...' : 'Importar / actualizar ONTs desde la OLT' }}
          </button>
          <p v-else class="text-xs text-slate-500">Solo ADMIN/SUPERADMIN puede importar ONTs desde la OLT.</p>
          <p v-if="importMessage" class="text-xs text-slate-600 mt-3">{{ importMessage }}</p>
        </div>

          <article>
<h3>Autorizadas fuera de SmartRayco</h3>
<p>Detección guardada de ONTs con ONU-ID que todavía no se han importado. Distinta de las nuevas por autorizar y de las pendientes de vínculo.</p>
<button class="btn-secondary" :aria-expanded="showNewOnts" @click="showNewOnts = !showNewOnts">{{ showNewOnts ? 'Ocultar detección' : 'Ver detección guardada' }} · {{ newOntsError ? '—' : newOnts.length }}</button>
          <div v-if="showNewOnts" class="rounded-xl border border-sky-200 bg-white p-4 mb-4">
            <h3 class="text-sm font-semibold mb-1">Nuevas ONT detectadas</h3>
            <p class="text-xs text-slate-500 mb-3">
              ONT ya autorizadas en la OLT real (por ejemplo, directamente en SmartOLT) que SmartRayco detectó solo
              ahora — todavía no tienen ninguna fila registrada. Se actualiza cada 20 minutos junto con el resto de la
              sincronización; nunca hace una consulta nueva a la OLT solo por abrir esta sección.
            </p>
            <div
              v-if="!newOntsFreshness.scanComplete || newOntsFreshness.stale"
              class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 mb-3"
            >
              <span v-if="!newOntsFreshness.checkedAtIso">⚠ Todavía no se completó ninguna detección de ONT nuevas para esta OLT.</span>
              <span v-else>
                ⚠ La última detección exitosa fue hace más de una hora ({{ relativeTime(newOntsFreshness.checkedAtIso) }}) — puede
                haber ONT autorizadas más recientemente que todavía no aparecen aquí.
              </span>
            </div>
            <p v-else class="text-xs text-slate-500 mb-3">
              Última detección: <strong>{{ relativeTime(newOntsFreshness.checkedAtIso!) }} · {{ formatPeruDateTime(newOntsFreshness.checkedAtIso!) }} (Perú)</strong>
            </p>
            <p v-if="newOntsError" class="text-xs text-red-600 mb-3">{{ newOntsError }}</p>
            <p v-if="!newOnts.length" class="text-xs text-slate-500">No hay ninguna ONT nueva detectada en este momento.</p>
            <div v-else class="space-y-2">
              <div v-for="o in newOnts" :key="newOntKey(o)" class="flex items-start justify-between gap-3 rounded-lg border border-sky-200 px-3 py-2 text-sm">
                <div>
                  <div class="font-medium">
                    {{ o.name || 'Sin nombre configurado' }}
                    <span class="font-mono text-xs text-slate-500">· {{ o.serial }}</span>
                  </div>
                  <div class="text-xs text-slate-500">
                    {{ o.frame }}/{{ o.slot }}/{{ o.port }}:{{ o.ontId }} ·
                    {{ o.status === 'online' ? 'En línea' : o.status === 'offline' ? 'Sin conexión' : 'Estado desconocido' }}
                  </div>
                </div>
                <div class="flex flex-col items-end gap-1 shrink-0">
                  <button
                    v-if="canAuthorizeOnt"
                    type="button"
                    class="text-emerald-700 hover:underline text-xs whitespace-nowrap disabled:opacity-50"
                    :disabled="newOntsImportingKey === newOntKey(o)"
                    @click="handleImportAndLink(o)"
                  >
                    {{ newOntsImportingKey === newOntKey(o) ? 'Importando...' : 'Importar y vincular' }}
                  </button>
                  <span v-else class="text-[11px] text-slate-400 text-right">Solo ADMIN/SUPERADMIN puede importar.</span>
                </div>
              </div>
            </div>
          </div>


          </article>
        </section>
      </template>
    </div>
    <Teleport to="body">
      <div v-if="tr069Modal" class="modal-overlay">
        <form class="w-full max-w-md modal-panel" @submit.prevent="handleTr069Assign">
          <h2 class="text-lg font-semibold mb-1">TR-069 — {{ tr069Modal.serial }}</h2>
          <p class="text-xs text-slate-500 mb-4">
            Asigna el servidor ACS (GenieACS) a esta ONT via OMCI. Requiere una ONT con VEIP (ej. ZTE-F660).
          </p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">URL del ACS</label>
            <input v-model="tr069AcsUrl" placeholder="http://192.168.100.136:7547" required class="field-input" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">VEIP</label>
            <input v-model.number="tr069Veip" type="number" min="1" class="field-input" />
          </div>

          <p v-if="tr069Error" class="text-sm text-red-600 mb-3">{{ tr069Error }}</p>

          <div class="flex justify-between gap-2">
            <button
              v-if="tr069Modal.tr069_enabled"
              type="button"
              class="text-red-600 hover:underline text-xs"
              :disabled="tr069Saving"
              @click="handleTr069Remove"
            >
              Desactivar TR-069
            </button>
            <div class="flex gap-2 ml-auto">
              <button type="button" class="btn-ghost" @click="tr069Modal = null">Cancelar</button>
              <button type="submit" :disabled="tr069Saving || !tr069AcsUrl" class="btn-primary">
                {{ tr069Saving ? 'Guardando...' : 'Asignar' }}
              </button>
            </div>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showAcsProfileModal" class="modal-overlay">
        <form class="w-full max-w-md modal-panel" @submit.prevent="handleSaveAcsProfile">
          <h2 class="text-lg font-semibold mb-1">ACS (GenieACS) por defecto</h2>
          <p class="text-xs text-slate-500 mb-4">
            Se usa para prellenar la URL del ACS al asignar TR-069 a cualquier ONT de esta OLT.
          </p>

          <p v-if="acsProfileLoading" class="text-xs text-slate-500 mb-3">Cargando...</p>
          <template v-else>
            <div class="mb-3">
              <label class="block text-xs text-slate-600 mb-1">URL del ACS</label>
              <input v-model="acsProfileForm.acs_url" required placeholder="http://192.168.100.136:7547" class="field-input" />
            </div>
            <div class="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label class="block text-xs text-slate-600 mb-1">Usuario (opcional)</label>
                <input v-model="acsProfileForm.acs_username" class="field-input" />
              </div>
              <div>
                <label class="block text-xs text-slate-600 mb-1">Contraseña (opcional)</label>
                <input v-model="acsProfileForm.acs_password" type="password" class="field-input" />
              </div>
            </div>
            <div class="mb-4">
              <label class="block text-xs text-slate-600 mb-1">Intervalo de Inform (segundos)</label>
              <input v-model.number="acsProfileForm.inform_interval" type="number" min="30" class="field-input" />
            </div>
          </template>

          <p v-if="acsProfileError" class="text-sm text-red-600 mb-3">{{ acsProfileError }}</p>
          <p v-if="acsProfileSaved" class="text-sm text-emerald-600 mb-3">Guardado.</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showAcsProfileModal = false">Cerrar</button>
            <button type="submit" :disabled="acsProfileSaving || acsProfileLoading || !acsProfileForm.acs_url" class="btn-primary">
              {{ acsProfileSaving ? 'Guardando...' : 'Guardar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <AuthorizeOnuModal
      v-if="showAuthorizeModal"
      :device-id="deviceId"
      :olt-name="device?.name ?? ''"
      :prefill="authorizePrefill"
      @close="showAuthorizeModal = false"
      @authorized="handleAuthorized"
    />

    <OntDetailModal
      v-if="detailOnt && device"
      :ont="detailOnt"
      :device="device"
      :zone-name="detailOnt.zones?.name ?? deviceZoneName"
      @close="closeOntDetail"
      @open-tr069="handleOpenTr069FromDetail"
      @edit-zone="handleEditZoneFromDetail"
      @link="handleLinkFromDetail"
    />

    <OntLinkModal
      v-if="linkOnt && device"
      :ont="linkOnt"
      :device="device"
      @close="linkOntId = null"
      @linked="handleOntLinked"
    />

    <OntZoneEditModal
      v-if="zoneEditOnt"
      :ont="zoneEditOnt"
      :device-id="deviceId"
      @close="zoneEditOntId = null"
      @saved="zoneEditOntId = null"
    />

    <OntZoneDiscrepancyModal
      v-if="discrepancyModalPort"
      :port-label="discrepancyModalPort.label"
      :rows="discrepancyModalPort.rows"
      @close="discrepancyModalPort = null"
      @view-ont="handleViewOntFromDiscrepancy"
    />
  </AppLayout>
</template>

<style scoped src="./olt-detail.css">
</style>
