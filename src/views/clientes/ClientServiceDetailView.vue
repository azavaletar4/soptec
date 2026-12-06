<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useOntEvidenceClock } from '@/composables/useOntEvidenceClock';
import { enforceOntEvidence } from '@/lib/ontTelemetryEvidence';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import ClientIdentityHeader from '@/components/clientes/ClientIdentityHeader.vue';
import ClientPreferenceSwitch from '@/components/clientes/ClientPreferenceSwitch.vue';
import ClientActionIcon from '@/components/clientes/ClientActionIcon.vue';
import ClientServiceSaveBar from '@/components/clientes/ClientServiceSaveBar.vue';
import ClientServiceActions from '@/components/clientes/ClientServiceActions.vue';
import '@/components/clientes/clientDetail.css';
import ClientSectionCard from '@/components/clientes/ClientSectionCard.vue';
import ContractFinanceSummary from '@/components/clientes/ContractFinanceSummary.vue';
import RecoveryModal from '@/components/inventario/RecoveryModal.vue';
import PhotoLightbox, { type LightboxPhoto } from '@/components/PhotoLightbox.vue';
import { useClientsStore } from '@/stores/clients';
import { useContractsStore } from '@/stores/contracts';
import { useCatalogsStore } from '@/stores/catalogs';
import { useTicketsStore } from '@/stores/tickets';
import { useInvoicesStore } from '@/stores/invoices';
import { useMikrotikStore, type PppSecret } from '@/stores/mikrotik';
import { isPppoeAdminRole } from '@/lib/mikrotikDeviceRole';
import { useXuiStore, type XuiLineSummary, type XuiLineAction, type XuiBouquet } from '@/stores/xui';
import { useOltStore, type OltOnt, type UnlinkedOnt } from '@/stores/olt';
import { useInventoryUnitsStore } from '@/stores/inventoryUnits';
import { useInventoryStore } from '@/stores/inventory';
import { usePagosAdelantadosStore } from '@/stores/pagosAdelantados';
import { useDescuentosCompensacionStore } from '@/stores/descuentosCompensacion';
import { useInfraElementosStore } from '@/stores/infraElementos';
import { useFoFibraStore } from '@/stores/foFibra';
import { useClientPhotosStore, type ClientPhotoWithUrl } from '@/stores/clientPhotos';
import { useClientEquipmentPhotosStore, type ClientEquipmentPhotoWithUrl } from '@/stores/clientEquipmentPhotos';
import { useAuthStore } from '@/stores/auth';
import { getErrorMessage } from '@/lib/errors';
import { syncOltZoneForContract, OLT_ZONE_SYNC_ROLES } from '@/lib/ontZoneSync';
import { EQUIPMENT_TYPE_LABEL, EQUIPMENT_TYPE_OPTIONS } from '@/lib/equipmentPhotoType';
import { resolveOntPlanName } from '@/lib/ontPlanDisplay';
import { nextCycleDate, billingModalityLabels } from '@/lib/billingCycle';
import { formatDateLima } from '@/lib/financeMoney';
import { countOcupadosReales, occupiesCommercialCapacity, COMMERCIAL_STATUS_LABEL, COMMERCIAL_STATUS_CLASS } from '@/lib/napOccupancy';
import {
  NAP_CLIENT_LIMIT,
  ZONE_CLIENT_LIMIT,
  type ClientPhotoCategory,
  type ContractPriority,
  type ContractStatus,
  type DescuentoCompensacion,
  type EquipmentPhotoType,
  type Invoice,
  type InventoryUnit,
  type InventoryUnitStatus,
  type InvoiceStatus,
  type ServiceContract,
  type Ticket,
  type TicketStatus,
} from '@/types/domain';

// Ficha de un solo servicio. Dos formas de usarla (Fase 40):
//  - Standalone (ruta /clientes/:id/servicios/:contractId): cliente con 2+
//    servicios, entra aca desde la tarjeta de servicio elegida en el hub.
//    Con AppLayout, link "volver" y pestañas propias.
//  - `embedded` (dentro de ClientDetailView.vue): cliente con 0 o 1 servicio
//    — la inmensa mayoria — se ve TODO junto en la misma pagina, como antes
//    de la Fase 37, sin navegar a ningun lado ni pestañas que elegir. clientId
//    y contractId los pasa el padre por props en vez de leerlos de la ruta.
const props = defineProps<{
  embedded?: boolean;
  clientIdOverride?: string;
  contractIdOverride?: string;
}>();

const route = useRoute();
const router = useRouter();
const clientsStore = useClientsStore();
const contractsStore = useContractsStore();
const catalogs = useCatalogsStore();
const ticketsStore = useTicketsStore();
const invoicesStore = useInvoicesStore();
const mikrotikStore = useMikrotikStore();
// Fase 171: un contrato solo se puede vincular al router administrador
// PPPoE — un router de borde (dedicado o balanceador) no administra
// clientes, ni participa en reconciliacion ni en cortes por deuda.
const pppoeAdminMikrotikDevices = computed(() => mikrotikStore.devices.filter((d) => isPppoeAdminRole(d.device_role)));
const xuiStore = useXuiStore();
const oltStore = useOltStore();
const inventoryUnitsStore = useInventoryUnitsStore();
const inventoryStore = useInventoryStore();
const pagosAdelantadosStore = usePagosAdelantadosStore();
const descuentosStore = useDescuentosCompensacionStore();
const infraStore = useInfraElementosStore();
const fibra = useFoFibraStore();
const clientPhotosStore = useClientPhotosStore();
const clientEquipmentPhotosStore = useClientEquipmentPhotosStore();
const auth = useAuthStore();

// canDeleteContracts: eliminar el contrato en sí, ampliado a ADMIN
// (ampliación 2026-11-24) — ya estaba compartido con ADMIN por RLS
// (service_contracts_staff_only) desde antes de esta fase, solo la UI
// lo bloqueaba.
const canDeleteContracts = computed(() => auth.isAdminOrAbove);
// "Cancelar contratación no instalada" — EXCLUSIVO de SUPERADMIN, más
// estricto que la baja normal. Se evaluó ampliarlo a ADMIN junto con el
// resto de esta fase, pero el propietario pidió dejarlo exclusivo
// (decisión final 2026-11-24, antes de publicar) — la RPC
// contract_cancel_unfulfilled vuelve a exigir SUPERADMIN del lado del
// servidor; esto es solo para no mostrar un botón que el backend
// rechazaría.
const canCancelUnfulfilled = computed(() => auth.role === 'SUPERADMIN');
const inventoryAdmin = computed(() => ['ADMIN', 'SUPERADMIN'].includes(auth.role ?? ''));
function assertInventoryAdmin() {
  if (!inventoryAdmin.value) throw new Error('Estas operaciones de inventario requieren ADMIN o SUPERADMIN. Utiliza tu orden autorizada de Campo.');
}
const canRegisterAdvancePayment = computed(() => ['SUPERADMIN', 'ADMIN', 'FACTURACION'].includes(auth.role ?? ''));
const canApplyAveria = computed(() => auth.role === 'SUPERADMIN' || auth.role === 'ADMIN');
// Fase 35.2: el interruptor de corte automatico por deuda es por CONTRATO
// (nunca por cliente) y solo lo activa/desactiva ADMIN/SUPERADMIN -- mismo
// criterio que el resto de condiciones comerciales sensibles de esta ficha.
const canToggleDebtHoldAuto = computed(() => auth.role === 'SUPERADMIN' || auth.role === 'ADMIN');
const canCreateTickets = computed(() => auth.role === 'SUPERADMIN' || auth.role === 'ADMIN');
const canChangeOntPlan = computed(() => ['SUPERADMIN', 'ADMIN', 'TECNICO_RED'].includes(auth.role ?? ''));

const clientId = computed(() => props.clientIdOverride ?? (route.params.id as string));
const contractId = computed(() => props.contractIdOverride ?? (route.params.contractId as string));
const client = computed(() => clientsStore.clients.find((c) => c.id === clientId.value));
const contract = ref<ServiceContract | null>(null);
const loadingContract = ref(true);


const STATUS_LABEL: Record<ContractStatus, string> = COMMERCIAL_STATUS_LABEL;
const STATUS_CLASS: Record<ContractStatus, string> = COMMERCIAL_STATUS_CLASS;

const PRIORITY_LABEL: Record<ContractPriority, string> = {
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
};
const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
};

// Mismo criterio que dueDateForPeriod() en
// server/src/services/invoiceGenerationService.ts: dia clamped al mes +
// 7 dias — esto es solo una vista previa (el calculo real lo hace el
// backend al generar cada factura).
const emissionDuePreview = computed(() => {
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(contractForm.value.billing_day || 1, 1), daysInMonth);
  const emissionDate = new Date(now.getFullYear(), now.getMonth(), day);
  const dueDate = new Date(emissionDate);
  dueDate.setDate(dueDate.getDate() + 7);
  const fmt = (d: Date) => formatDateLima(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  return { emission: fmt(emissionDate), due: fmt(dueDate) };
});

// Ciclo COMERCIAL de cobranza (fase 7C) — concepto distinto del ejemplo de
// emision operativa de arriba (fase 2/119). Solo lectura: la modalidad/dia/
// prorroga se confirman en Cobranzas -> Confirmar condiciones
// (finance_set_billing_terms), nunca desde este formulario. Null mientras
// el contrato no tenga condiciones comerciales confirmadas.
const commercialDuePreview = computed(() => {
  const c = contract.value;
  if (!c?.finance_billing_modality || !c.finance_billing_day) return null;
  const todayISO = new Date().toISOString().slice(0, 10);
  const nextDue = nextCycleDate(todayISO, c.finance_billing_day);
  const fmt = formatDateLima;
  return {
    modality: billingModalityLabels[c.finance_billing_modality],
    due: fmt(nextDue),
    graceDays: c.finance_billing_modality === 'adelantado' ? (c.finance_grace_days ?? 7) : 0,
  };
});

async function loadContract() {
  loadingContract.value = true;
  const all = await contractsStore.fetchContractsByClient(clientId.value);
  contract.value = all.find((c) => c.id === contractId.value) ?? null;
  loadingContract.value = false;
}

type Tab = 'resumen' | 'datos' | 'ubicacion' | 'facturacion' | 'fotos' | 'soporte';
const TABS: { value: Tab; label: string }[] = [
  { value: 'resumen', label: 'Resumen' },
  { value: 'datos', label: 'Datos del servicio' },
  { value: 'ubicacion', label: 'Ubicación' },
  { value: 'facturacion', label: 'Facturación' },
  { value: 'fotos', label: 'Fotos' },
  { value: 'soporte', label: 'Soporte' },
];
// Deep link (?tab=fotos) desde "Histórico de Atendidos" al abrir una Alta
// completada — así el admin cae directo en lo que registró el técnico
// (fotos del censo) en vez de tener que buscar la pestaña a mano.
const initialTab = TABS.find((t) => t.value === route.query.tab)?.value ?? 'resumen';
const activeTab = ref<Tab>(initialTab);
function onTabKeydown(event: KeyboardEvent, tab: Tab) {
  const index = TABS.findIndex(t => t.value === tab);
  const target = event.key === 'ArrowRight' ? (index + 1) % TABS.length : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : -1;
  if (target < 0) return;
  event.preventDefault(); activeTab.value = TABS[target].value;
  document.getElementById('service-tab-' + activeTab.value)?.focus();
}

// ---- Tab General + Ubicación: un solo formulario, un solo guardado ----
const savingContract = ref(false);
const contractError = ref<string | null>(null);
const contractForm = ref({
  client_code: '',
  plan_id: '',
  monthly_fee: 0,
  billing_day: 1,
  payment_method: 'cash',
  status: 'active' as ContractStatus,
  priority: 'medium' as ContractPriority,
  is_courtesy: false,
  courtesy_reason: '',
  debt_hold_auto_enabled: false,
  mikrotik_device_id: '',
  pppoe_username: '',
  mikrotik_profile: '',
  installation_address: '',
  installation_reference: '',
  latitude: null as number | null,
  longitude: null as number | null,
  zone_id: '',
});
const modalSecrets = ref<PppSecret[]>([]);
const loadingSecrets = ref(false);
const profileNames = ref<string[]>([]);
const loadingProfiles = ref(false);
const profilesError = ref<string | null>(null);

const availableSecrets = computed(() => {
  const linked = new Set(
    contractsStore.contracts
      .filter((c) => c.mikrotik_device_id === contractForm.value.mikrotik_device_id && c.id !== contract.value?.id)
      .map((c) => c.pppoe_username),
  );
  return modalSecrets.value.filter((s) => !linked.has(s.name));
});

async function loadSecretsForModal(deviceId: string) {
  if (!deviceId) {
    modalSecrets.value = [];
    return;
  }
  loadingSecrets.value = true;
  try {
    modalSecrets.value = await mikrotikStore.fetchPppSecrets(deviceId);
  } catch (e) {
    contractError.value = getErrorMessage(e, 'Error al leer usuarios PPPoE del router');
  } finally {
    loadingSecrets.value = false;
  }
}

async function loadPppProfilesForModal(deviceId: string) {
  if (!deviceId) {
    profileNames.value = [];
    return;
  }
  loadingProfiles.value = true;
  profilesError.value = null;
  try {
    const profiles = await mikrotikStore.fetchPppProfiles(deviceId);
    profileNames.value = profiles.map((p) => p.name);
  } catch (e) {
    profilesError.value = getErrorMessage(e, 'No se pudo leer los perfiles del router');
    profileNames.value = [];
  } finally {
    loadingProfiles.value = false;
  }
}

function fillFormFromContract(c: ServiceContract) {
  contractForm.value = {
    client_code: c.client_code ?? '',
    plan_id: c.plan_id ?? '',
    monthly_fee: Number(c.monthly_fee),
    billing_day: c.billing_day,
    payment_method: c.payment_method ?? 'cash',
    status: c.status,
    priority: c.priority ?? 'medium',
    is_courtesy: c.is_courtesy ?? false,
    courtesy_reason: c.courtesy_reason ?? '',
    debt_hold_auto_enabled: c.debt_hold_auto_enabled ?? false,
    mikrotik_device_id: c.mikrotik_device_id ?? '',
    pppoe_username: c.pppoe_username ?? '',
    mikrotik_profile: c.mikrotik_profile ?? '',
    installation_address: c.installation_address ?? '',
    installation_reference: c.installation_reference ?? '',
    latitude: c.latitude ?? null,
    longitude: c.longitude ?? null,
    zone_id: c.zone_id ?? '',
  };
  napId.value = findContractNapId(c.id);
  loadSecretsForModal(contractForm.value.mikrotik_device_id);
  loadPppProfilesForModal(contractForm.value.mikrotik_device_id);
  markContractFormClean();
}

// ---- Proteccion de salida sin guardar (Datos del servicio / Ubicacion) ----
// Solo contractForm: las operaciones de equipos/fotos/IPTV/descuentos ya se
// guardan de inmediato con sus propios handlers y no entran en este borrador.
const contractFormSnapshot = ref<string | null>(null);
function markContractFormClean() {
  contractFormSnapshot.value = JSON.stringify(contractForm.value);
}
const isContractFormDirty = computed(
  () => contractFormSnapshot.value !== null && JSON.stringify(contractForm.value) !== contractFormSnapshot.value,
);
const UNSAVED_CHANGES_MESSAGE =
  'Tienes cambios sin guardar en Datos del servicio o Ubicación de este servicio. ¿Deseas salir sin guardarlos?';

onBeforeRouteLeave(() => {
  if (!isContractFormDirty.value) return true;
  return confirm(UNSAVED_CHANGES_MESSAGE);
});

// Recargar o cerrar la pestaña no pasa por el router: aviso nativo del
// navegador (sin texto personalizado, los navegadores modernos lo ignoran).
// Solo previene el cierre mientras isContractFormDirty sea cierto; deja de
// bloquear en cuanto el formulario se guarda, se descarta (fillFormFromContract)
// o el componente se desmonta (listener retirado explícitamente más abajo).
function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!isContractFormDirty.value) return;
  event.preventDefault();
  event.returnValue = '';
}
window.addEventListener('beforeunload', handleBeforeUnload);
onBeforeUnmount(() => window.removeEventListener('beforeunload', handleBeforeUnload));

// ---- Zona + Caja NAP: por servicio (Fase 38) ----
const showNewZone = ref(false);
const newZoneName = ref('');
const savingZone = ref(false);
const napId = ref('');
const zoneNapError = ref<string | null>(null);

function zoneServiceCount(zoneId: string, excludeContractId?: string | null) {
  return contractsStore.contracts.filter((c) => c.zone_id === zoneId && c.id !== excludeContractId && occupiesCommercialCapacity(c.status)).length;
}

const selectedZoneCount = computed(() =>
  contractForm.value.zone_id ? zoneServiceCount(contractForm.value.zone_id, contract.value?.id) : null,
);

// Cajas NAP disponibles, filtradas por la zona ya elegida (primero zona,
// luego NAP, igual que antes en la ficha de cliente).
const napOptionsAll = computed(() =>
  infraStore.elementos
    .filter((e) => e.tipo === 'caja_nap')
    .map((e) => {
      const puertos = fibra.napPuertosPorElemento[e.id] ?? [];
      const used = countOcupadosReales(puertos);
      const capacity = e.puertos_total ?? NAP_CLIENT_LIMIT;
      return { id: e.id, name: e.name, used, capacity, zoneId: e.zone_id };
    })
    .sort((a, b) => a.name.localeCompare(b.name)),
);
const napOptions = computed(() => napOptionsAll.value.filter((n) => n.zoneId === contractForm.value.zone_id));

const currentNapMismatch = computed(() => {
  if (!napId.value) return null;
  const nap = napOptionsAll.value.find((n) => n.id === napId.value);
  return nap && nap.zoneId !== contractForm.value.zone_id ? nap : null;
});

function findContractNapId(cId: string): string {
  for (const puertos of Object.values(fibra.napPuertosPorElemento)) {
    const found = puertos.find((p) => p.contract_id === cId && p.estado === 'ocupado');
    if (found) return found.infra_elemento_id;
  }
  return '';
}

function onZoneChange() {
  if (napId.value && !napOptions.value.some((n) => n.id === napId.value)) napId.value = '';
}

async function handleCreateZone() {
  const name = newZoneName.value.trim();
  if (!name) return;
  savingZone.value = true;
  zoneNapError.value = null;
  try {
    const zone = await catalogs.createZone(name);
    contractForm.value.zone_id = zone.id;
    showNewZone.value = false;
    newZoneName.value = '';
  } catch (e) {
    zoneNapError.value = getErrorMessage(e, 'Error al crear la zona');
  } finally {
    savingZone.value = false;
  }
}

// Fase 158: los 3 roles operativos reales de SmartRayco (ver aclaración
// del usuario) tienen la via transaccional NAP+zona-de-ONT; SOPORTE/
// FACTURACION (si llegaran a usar esta pantalla) siguen exactamente como
// antes — no se les desarrolla ni amplia nada nuevo aca. Lista centralizada
// en ontZoneSync.ts (Fase C, ver ESTADO_DESARROLLO.md 13am) — campo.ts usa
// la misma, nunca 2 copias que puedan desincronizarse.
const canSyncOltZone = computed(() => (OLT_ZONE_SYNC_ROLES as readonly string[]).includes(auth.role ?? ''));

/** Traduce el resultado de la via transaccional (Fase 158) a log/alerta — nunca se calla un caso ambiguo. */
function reportOltZoneSync(c: ServiceContract, ontZone: { ontZoneSynced: boolean; ontZoneSkipReason: string | null }) {
  if (ontZone.ontZoneSynced || !ontZone.ontZoneSkipReason) return;
  if (ontZone.ontZoneSkipReason === 'sin_ont_vinculada') {
    // eslint-disable-next-line no-console
    console.info(`[zona-ont] contrato ${c.id}: sin ONT vinculada por contract_id todavia — no hay nada que sincronizar.`);
  } else {
    // eslint-disable-next-line no-console
    console.warn(`[zona-ont] contrato ${c.id}: ${ontZone.ontZoneSkipReason} — ambiguo, no se tocó ninguna ONT. Revisar manualmente.`);
  }
}

// Se llama despues de guardar el contrato (ya tiene id real). Un fallo aca
// no debe perder los demas datos ya guardados — solo se avisa.
async function syncNap(c: ServiceContract) {
  try {
    if (napId.value) {
      const nap = napOptions.value.find((n) => n.id === napId.value);
      if (canSyncOltZone.value) {
        // Fase 158: NAP + zona de la ONT en UNA sola transaccion — si cualquiera
        // de las 2 partes falla, ambas se revierten (ver assign_contract_nap_sync_ont_zone).
        const { ontZone } = await fibra.assignContractToNapAndSyncOntZone(napId.value, c.id, c.client_id);
        reportOltZoneSync(c, ontZone);
      } else {
        await fibra.assignContractToNap(napId.value, c.id, c.client_id, nap?.capacity ?? NAP_CLIENT_LIMIT);
      }
    } else {
      await fibra.unassignContract(c.id);
      // Sin NAP de por medio no hay nada que combinar transaccionalmente —
      // sigue siendo best-effort, pero solo para los 3 roles permitidos.
      if (canSyncOltZone.value) await syncOltZone(c);
    }
  } catch (e) {
    alert(
      getErrorMessage(
        e,
        canSyncOltZone.value
          ? 'El servicio se guardo, pero no se pudo asignar la caja NAP ni sincronizar la zona de la ONT (se revirtió todo)'
          : 'El servicio se guardo, pero no se pudo asignar la caja NAP',
      ),
    );
  }
}

/**
 * Fase 3 comercial OLT — olt_onts.zone_id es un dato independiente del
 * contrato que nadie mantenia sincronizado (ver ESTADO_DESARROLLO.md
 * 13ac/13ad/13ae): un traslado de zona/NAP dejaba la zona de la ONT en la
 * OLT desactualizada para siempre, sin aviso. Esto la sincroniza, pero
 * SOLO para la ONT inequivocamente vinculada por contract_id (ver
 * syncOltZoneForContract/resolveOntForZoneSync en ontZoneSync.ts) — nunca
 * por client_id solo, un cliente puede tener mas de un servicio/ONT.
 *
 * Usado SOLO cuando se quita la NAP (sin destino que reservar, nada que
 * combinar transaccionalmente) — el caso con NAP usa la via transaccional
 * de arriba (Fase 158, assign_contract_nap_sync_ont_zone). Best-effort y
 * NO transaccional con el guardado del contrato de arriba: son 2 backends
 * distintos (Supabase directo para el contrato, el backend Hono propio
 * para olt_onts) sin una transaccion de BD comun disponible para este
 * caso puntual. Por eso se avisa explicito cuando este paso no se pudo
 * completar — nunca se presenta como "todo sincronizado" si quedo parcial.
 */
async function syncOltZone(c: ServiceContract) {
  const result = await syncOltZoneForContract(
    { fetchOntsByClient: (clientId) => oltStore.fetchOntsByClient(clientId), updateOntMeta: oltStore.updateOntMeta },
    { contractId: c.id, clientId: c.client_id, targetZoneId: c.zone_id ?? null },
  );
  if (result.status === 'skipped_none') {
    // eslint-disable-next-line no-console
    console.info(`[zona-ont] contrato ${c.id}: sin ONT vinculada por contract_id todavia — no hay nada que sincronizar.`);
  } else if (result.status === 'skipped_ambiguous') {
    // eslint-disable-next-line no-console
    console.warn(`[zona-ont] contrato ${c.id}: ${result.detail} ONTs vinculadas por contract_id — ambiguo, no se tocó ninguna. Revisar manualmente.`);
  } else if (result.status === 'failed_fetch') {
    // result.detail ya es el mensaje de error extraido (ver syncOltZoneForContract) — no un `unknown`
    // de catch, por eso se concatena directo en vez de pasar por getErrorMessage.
    alert(`El servicio se guardo, pero no se pudo verificar si hay que actualizar la zona de su ONT en la OLT: ${result.detail}`);
  } else if (result.status === 'failed_update') {
    alert(
      `El servicio se guardo, pero no se pudo actualizar la zona en la ONT de la OLT — corrígela manualmente desde el panel OLT ("Editar zona"): ${result.detail}`,
    );
  }
}

function onMikrotikDeviceChange() {
  contractForm.value.pppoe_username = '';
  loadSecretsForModal(contractForm.value.mikrotik_device_id);
  loadPppProfilesForModal(contractForm.value.mikrotik_device_id);
}

function onPlanChange() {
  const plan = catalogs.plans.find((p) => p.id === contractForm.value.plan_id);
  if (plan) contractForm.value.monthly_fee = Number(plan.price);
}

async function syncMikrotikProfile(c: ServiceContract, previousProfile: string | null) {
  if (c.status !== 'active') return;
  if (!c.mikrotik_device_id || !c.pppoe_username || !c.mikrotik_profile) return;
  const secret = modalSecrets.value.find((s) => s.name === c.pppoe_username);
  if (!secret) return;
  try {
    await mikrotikStore.setPppSecretProfile(c.mikrotik_device_id, secret['.id'], c.mikrotik_profile);
  } catch (e) {
    alert(getErrorMessage(e, 'Se guardo, pero no se pudo sincronizar el profile PPPoE en el MikroTik'));
    return;
  }
  if (c.mikrotik_profile === previousProfile) return;
  try {
    const active = await mikrotikStore.fetchPppActive(c.mikrotik_device_id);
    const session = active.find((a) => a.name === c.pppoe_username);
    if (session) await mikrotikStore.disconnectPppActive(c.mikrotik_device_id, session['.id']);
  } catch (e) {
    alert(getErrorMessage(e, 'El profile se actualizo, pero no se pudo forzar la reconexion PPPoE'));
  }
}

async function syncXuiLineStatus(c: ServiceContract, previousStatus: ContractStatus | null) {
  if (!c.xui_line_id || c.status === previousStatus) return;
  const action: XuiLineAction | null =
    c.status === 'active' ? 'enable' : c.status === 'suspended' || c.status === 'cancelled' ? 'disable' : null;
  if (!action) return;
  try {
    await xuiStore.lineAction(c.xui_line_id, action);
  } catch (e) {
    alert(getErrorMessage(e, 'Se guardo, pero no se pudo sincronizar el estado de la linea IPTV en XUI'));
  }
}

const emit = defineEmits<{ commercialCancelled: [contract: ServiceContract] }>();

async function handleAdministrativeCancellation() {
  if (!contract.value || savingContract.value || contract.value.status === 'cancelled') return;
  const previousStatus = contract.value.status;
  if (!inventoryAdmin.value) {
    contractForm.value.status = previousStatus;
    contractError.value = 'La baja administrativa requiere ADMIN/SUPERADMIN.';
    return;
  }
  if (!confirm('Este contrato pasará a Cancelado y liberará su ocupación en la NAP. ¿Confirmar?')) {
    contractForm.value.status = previousStatus;
    return;
  }
  savingContract.value = true;
  contractError.value = null;
  try {
    const saved = await contractsStore.cancelContractAdministrative(contract.value.id, contract.value.updated_at);
    contract.value = { ...contract.value, ...saved };
    emit('commercialCancelled', contract.value);
    fillFormFromContract(contract.value);
    // Sólo caché local: conservar cada vínculo histórico sin desasignar puertos.
    for (const rows of Object.values(fibra.napPuertosPorElemento)) {
      for (const row of rows) if (row.contract_id === saved.id && row.service_contracts) row.service_contracts.status = 'cancelled';
    }
    try { await clientsStore.fetchClients(); }
    catch { contractError.value = 'Baja confirmada. No se pudo refrescar Clientes; recarga la vista. No repitas la baja.'; }
  } catch (e) {
    contractForm.value.status = previousStatus;
    contractError.value = getErrorMessage(e, 'No se pudo confirmar la baja. Recarga la ficha antes de reintentar.');
  } finally { savingContract.value = false; }
}

function handleContractStatusSelection() {
  if (contractForm.value.status === 'cancelled') void handleAdministrativeCancellation();
}

// ---- Cancelar contratación no instalada (distinta de la baja de arriba:
// solo para una línea que nunca llegó a recibir servicio) ----
const showCancelUnfulfilledModal = ref(false);
const cancelUnfulfilledReason = ref('');
const cancelUnfulfilledSaving = ref(false);
const cancelUnfulfilledError = ref<string | null>(null);

function openCancelUnfulfilledModal() {
  if (!contract.value || contract.value.status === 'cancelled') return;
  cancelUnfulfilledReason.value = '';
  cancelUnfulfilledError.value = null;
  showCancelUnfulfilledModal.value = true;
}

async function handleCancelUnfulfilled() {
  if (!contract.value) return;
  const reason = cancelUnfulfilledReason.value.trim();
  if (reason.length < 5) {
    cancelUnfulfilledError.value = 'Ingresa un motivo (mínimo 5 caracteres).';
    return;
  }
  if (!confirm(`Se cancelará la línea ${contract.value.contract_number} por no haberse instalado. El cliente volverá a Prospecto si no tiene otro servicio vigente. ¿Confirmar?`)) return;
  cancelUnfulfilledSaving.value = true;
  cancelUnfulfilledError.value = null;
  try {
    const { contract: saved } = await contractsStore.cancelContractUnfulfilled(contract.value.id, contract.value.updated_at, reason);
    contract.value = { ...contract.value, ...saved };
    emit('commercialCancelled', contract.value);
    fillFormFromContract(contract.value);
    showCancelUnfulfilledModal.value = false;
    try { await clientsStore.fetchClients(); }
    catch { cancelUnfulfilledError.value = 'Cancelación confirmada. No se pudo refrescar Clientes; recarga la vista. No repitas la acción.'; }
  } catch (e) {
    cancelUnfulfilledError.value = getErrorMessage(e, 'No se pudo cancelar esta contratación. Recarga la ficha antes de reintentar.');
  } finally {
    cancelUnfulfilledSaving.value = false;
  }
}

async function handleSaveContract() {
  if (!contract.value || savingContract.value) return;
  if (contractForm.value.status === 'cancelled' && contract.value.status !== 'cancelled') {
    await handleAdministrativeCancellation();
    return;
  }
  if (contractForm.value.billing_day < 1 || contractForm.value.billing_day > 31) {
    contractError.value = 'El día de emisión debe estar entre 1 y 31';
    return;
  }
  if (contractForm.value.zone_id) {
    const count = zoneServiceCount(contractForm.value.zone_id, contract.value.id);
    if (count >= ZONE_CLIENT_LIMIT) {
      contractError.value = `Esa zona ya tiene ${count}/${ZONE_CLIENT_LIMIT} servicios (límite alcanzado). Elige otra zona o libera cupo primero.`;
      return;
    }
  }
  savingContract.value = true;
  contractError.value = null;
  const previousProfile = contract.value.mikrotik_profile ?? null;
  const previousStatus = contract.value.status;
  const payload = {
    client_code: contractForm.value.client_code.trim() || null,
    plan_id: contractForm.value.plan_id || null,
    monthly_fee: contractForm.value.monthly_fee,
    billing_day: contractForm.value.billing_day,
    payment_method: contractForm.value.payment_method,
    status: contractForm.value.status,
    priority: contractForm.value.priority,
    is_courtesy: contractForm.value.is_courtesy,
    courtesy_reason: contractForm.value.is_courtesy ? contractForm.value.courtesy_reason.trim() || null : null,
    debt_hold_auto_enabled: canToggleDebtHoldAuto.value ? contractForm.value.debt_hold_auto_enabled : contract.value.debt_hold_auto_enabled,
    mikrotik_device_id: contractForm.value.mikrotik_device_id || null,
    pppoe_username: contractForm.value.pppoe_username || null,
    mikrotik_profile: contractForm.value.mikrotik_profile || null,
    installation_address: contractForm.value.installation_address || null,
    installation_reference: contractForm.value.installation_reference || null,
    latitude: contractForm.value.latitude,
    longitude: contractForm.value.longitude,
    zone_id: contractForm.value.zone_id || null,
  };
  try {
    const saved = await contractsStore.updateContract(contract.value.id, payload);
    contract.value = saved;
    markContractFormClean();
    if (saved.status === 'cancelled') return;
    await syncMikrotikProfile(saved, previousProfile);
    await syncXuiLineStatus(saved, previousStatus);
    await syncNap(saved);
  } catch (e) {
    contractError.value = getErrorMessage(e, 'Error al actualizar el contrato');
  } finally {
    savingContract.value = false;
  }
}

async function handleDeleteContract() {
  if (!contract.value) return;
  const ok = confirm(
    `¿Eliminar el contrato ${contract.value.contract_number}? Esta acción no se puede deshacer y también elimina sus facturas e instalación asociadas (no afecta nada en la OLT ni en el router).`,
  );
  if (!ok) return;
  try {
    await contractsStore.deleteContract(contract.value.id);
    router.push(`/clientes/${clientId.value}`);
  } catch (e) {
    alert(getErrorMessage(e, 'Error al eliminar el contrato'));
  }
}

// ---- Equipo: ONT (OLT) + inventario, scoped a este contrato ----
const clientOnts = ref<OltOnt[]>([]);
const loadingOnts = ref(true);
const assignedUnits = ref<InventoryUnit[]>([]);
const loadingUnits = ref(true);

async function loadOnts() {
  loadingOnts.value = true;
  try {
    clientOnts.value = await oltStore.fetchOntsByClient(clientId.value);
  } catch {
    clientOnts.value = [];
  } finally {
    loadingOnts.value = false;
  }
}

async function loadUnits() {
  if (!inventoryAdmin.value) { assignedUnits.value = []; loadingUnits.value = false; return; }
  const actor = auth.user?.id;
  loadingUnits.value = true;
  const data = await inventoryUnitsStore.fetchUnitsByClient(clientId.value);
  if (inventoryAdmin.value && auth.user?.id === actor) assignedUnits.value = data;
  loadingUnits.value = false;
}

const ontEvidenceNow = useOntEvidenceClock();
const presentedClientOnts = computed(() => clientOnts.value.map(o => enforceOntEvidence(o, ontEvidenceNow.value)));
const contractOnts = computed(() => presentedClientOnts.value.filter((o) => o.contract_id === contract.value?.id));
const contractOtherOnts = computed(() => presentedClientOnts.value.filter((o) => o.contract_id !== contract.value?.id));
const contractUnits = computed(() => assignedUnits.value.filter((u) => u.contract_id === contract.value?.id));
// Maximo 1 Modem/ONT/Router principal (categoria 'onu') por CONTRATO/linea
// (Fase 71 lo hizo por instalacion; Fase 72 extiende lo mismo aca) — un
// cliente con varios contratos si puede tener un ONT por cada uno, nunca 2
// en la misma linea. TV Box/Mesh sin este limite.
const hasOntForContract = computed(() => contractUnits.value.some((u) => u.product?.inventory_categories?.slug === 'onu'));
const contractOtherUnits = computed(() => {
  const others = assignedUnits.value.filter((u) => u.contract_id !== contract.value?.id);
  // Si esta linea ya tiene su Modem/ONT, no ofrecer vincular OTRO (de otra
  // linea del mismo cliente) en el selector de reasignacion.
  return hasOntForContract.value ? others.filter((u) => u.product?.inventory_categories?.slug !== 'onu') : others;
});

function ontPlanName(ont: OltOnt): string | null {
  return resolveOntPlanName(ont, contract.value?.plans ?? null);
}

const reassignOntId = ref('');
const reassignUnitId = ref('');
const equipoTabError = ref<string | null>(null);
const equipoTabSaving = ref(false);

async function handleAssignOntToContract() {
  if (!reassignOntId.value || !contract.value) return;
  const ont = clientOnts.value.find((o) => o.id === reassignOntId.value);
  if (!ont) return;
  equipoTabSaving.value = true;
  equipoTabError.value = null;
  try {
    const updated = await oltStore.setOntContract(ont.olt_device_id, ont.id, contract.value.id);
    const idx = clientOnts.value.findIndex((o) => o.id === updated.id);
    if (idx !== -1) clientOnts.value[idx] = { ...clientOnts.value[idx], ...updated };
    reassignOntId.value = '';
  } catch (e) {
    equipoTabError.value = getErrorMessage(e, 'Error al vincular la ONT a este contrato');
  } finally {
    equipoTabSaving.value = false;
  }
}

async function handleUnassignOntFromContract(ont: OltOnt) {
  equipoTabSaving.value = true;
  equipoTabError.value = null;
  try {
    const updated = await oltStore.setOntContract(ont.olt_device_id, ont.id, null);
    const idx = clientOnts.value.findIndex((o) => o.id === updated.id);
    if (idx !== -1) clientOnts.value[idx] = { ...clientOnts.value[idx], ...updated };
  } catch (e) {
    equipoTabError.value = getErrorMessage(e, 'Error al desvincular la ONT de este contrato');
  } finally {
    equipoTabSaving.value = false;
  }
}

async function handleAssignUnitToContract() {
  assertInventoryAdmin();
  if (!reassignUnitId.value || !contract.value) return;
  equipoTabSaving.value = true;
  equipoTabError.value = null;
  try {
    const updated = await inventoryUnitsStore.setUnitContract(reassignUnitId.value, contract.value.id);
    const idx = assignedUnits.value.findIndex((u) => u.id === updated.id);
    if (idx !== -1) assignedUnits.value[idx] = updated;
    reassignUnitId.value = '';
  } catch (e) {
    equipoTabError.value = getErrorMessage(e, 'Error al vincular el equipo a este contrato');
  } finally {
    equipoTabSaving.value = false;
  }
}

async function handleUnassignUnitFromContract(unit: InventoryUnit) {
  assertInventoryAdmin();
  equipoTabSaving.value = true;
  equipoTabError.value = null;
  try {
    const updated = await inventoryUnitsStore.setUnitContract(unit.id, null);
    const idx = assignedUnits.value.findIndex((u) => u.id === updated.id);
    if (idx !== -1) assignedUnits.value[idx] = updated;
  } catch (e) {
    equipoTabError.value = getErrorMessage(e, 'Error al desvincular el equipo de este contrato');
  } finally {
    equipoTabSaving.value = false;
  }
}

// ---- Buscar un equipo en bodega (stock) por modelo y asignarlo directo a
// esta linea: cubre router/ONU/TV Box/Mesh ya registrados en inventario
// (ej. de un import masivo) que todavia no tienen cliente. Antes solo existia
// este flujo para ONT (OLT); para el resto del inventario solo se podia
// reasignar equipo que YA fuera de este mismo cliente, o crear uno nuevo
// a mano — sin forma de tomar algo que ya estaba en bodega.
const stockProducts = computed(() => {
  const base = inventoryStore.products.filter((p) => p.is_serialized);
  return hasOntForContract.value ? base.filter((p) => p.inventory_categories?.slug !== 'onu') : base;
});
const stockProductId = ref('');
const stockAvailableUnits = ref<InventoryUnit[]>([]);
const loadingStockUnits = ref(false);
const stockUnitId = ref('');

async function handleStockProductChange() {
  assertInventoryAdmin();
  stockUnitId.value = '';
  stockAvailableUnits.value = [];
  if (!stockProductId.value) return;
  loadingStockUnits.value = true;
  try {
    const units = await inventoryUnitsStore.fetchUnitsByProduct(stockProductId.value);
    stockAvailableUnits.value = units.filter((u) => u.status === 'in_stock');
  } finally {
    loadingStockUnits.value = false;
  }
}

async function handleAssignStockUnitToContract() {
  assertInventoryAdmin();
  if (!stockUnitId.value || !contract.value) return;
  equipoTabSaving.value = true;
  equipoTabError.value = null;
  try {
    await inventoryUnitsStore.assignUnit(stockUnitId.value, clientId.value, {
      contractId: contract.value.id,
      reason: 'Asignacion desde ficha de servicio (equipo en bodega)',
    });
    stockProductId.value = '';
    stockUnitId.value = '';
    stockAvailableUnits.value = [];
    await loadUnits();
  } catch (e) {
    equipoTabError.value = getErrorMessage(e, 'Error al asignar el equipo');
  } finally {
    equipoTabSaving.value = false;
  }
}

const ontSearchQuery = ref('');
const ontSearchResults = ref<UnlinkedOnt[]>([]);
const searchingOnt = ref(false);
const linkingOntId = ref<string | null>(null);
const ontLinkError = ref<string | null>(null);

async function handleSearchOnt() {
  const q = ontSearchQuery.value.trim();
  if (q.length < 3) {
    ontLinkError.value = 'Ingresa al menos 3 caracteres del numero de serie';
    return;
  }
  searchingOnt.value = true;
  ontLinkError.value = null;
  try {
    ontSearchResults.value = await oltStore.searchUnlinkedOnts(q);
    if (!ontSearchResults.value.length) ontLinkError.value = 'Sin resultados (o ya esta vinculada a otro cliente)';
  } catch (e) {
    ontLinkError.value = getErrorMessage(e, 'Error al buscar en la OLT');
  } finally {
    searchingOnt.value = false;
  }
}

async function handleLinkOnt(unlinked: UnlinkedOnt) {
  if (!contract.value) return;
  linkingOntId.value = unlinked.id;
  ontLinkError.value = null;
  try {
    await oltStore.linkOntToClient(unlinked.olt_device_id, unlinked.id, clientId.value, contract.value.id);
    ontSearchQuery.value = '';
    ontSearchResults.value = [];
    await loadOnts();
  } catch (e) {
    ontLinkError.value = getErrorMessage(e, 'Error al vincular la ONT');
  } finally {
    linkingOntId.value = null;
  }
}

// ---- Cambio de plan (ancho de banda real, OLT) — solo afecta ESTE contrato ----
const plansWithOltProfile = computed(() => catalogs.plans.filter((p) => p.olt_tcont_profile && p.olt_traffic_profile));
const showOntPlanModal = ref(false);
const ontPlanTarget = ref<OltOnt | null>(null);
const ontPlanValue = ref('');
const savingOntPlan = ref(false);
const ontPlanError = ref<string | null>(null);

function openOntPlanModal(ont: OltOnt) {
  ontPlanTarget.value = ont;
  ontPlanValue.value = ont.plan_id ?? '';
  ontPlanError.value = null;
  showOntPlanModal.value = true;
}

async function handleSaveOntPlan() {
  if (!ontPlanTarget.value || !contract.value) return;
  const plan = catalogs.plans.find((p) => p.id === ontPlanValue.value);
  if (!plan?.olt_tcont_profile || !plan?.olt_traffic_profile) {
    ontPlanError.value = 'Selecciona un plan con perfiles OLT configurados (ver seccion Planes)';
    return;
  }
  savingOntPlan.value = true;
  ontPlanError.value = null;
  try {
    const updated = await oltStore.changeOntPlan(ontPlanTarget.value.olt_device_id, ontPlanTarget.value.id, {
      tcontProfile: plan.olt_tcont_profile,
      trafficProfile: plan.olt_traffic_profile,
      planId: plan.id,
    });
    const idx = clientOnts.value.findIndex((o) => o.id === updated.id);
    if (idx !== -1) clientOnts.value[idx] = updated;

    // A diferencia de la version anterior (que sincronizaba TODOS los
    // contratos activos del cliente, arrastrando un bug real en clientes
    // multi-servicio), aca solo se actualiza ESTE contrato — es el unico en
    // alcance de esta pagina.
    if (plan.id !== contract.value.plan_id) {
      try {
        contract.value = await contractsStore.updateContract(contract.value.id, { plan_id: plan.id, monthly_fee: Number(plan.price) });
        fillFormFromContract(contract.value);
      } catch (e) {
        alert(getErrorMessage(e, 'El plan se aplico en la OLT, pero no se pudo actualizar el contrato'));
      }
    }
    showOntPlanModal.value = false;
  } catch (e) {
    ontPlanError.value = getErrorMessage(e, 'Error al cambiar el plan en la OLT');
  } finally {
    savingOntPlan.value = false;
  }
}

// ---- Equipo de inventario: agregar equipo nuevo directo a este contrato ----
const UNIT_STATUS_LABEL: Record<InventoryUnitStatus, string> = {
  in_stock: 'En bodega',
  assigned: 'Asignado',
  damaged: 'Dañado',
  in_repair: 'En reparación',
  retired: 'Dado de baja',
  en_recupero: 'Por Recoger',
  pending_approval: 'Pendiente de aprobación',
  with_technician: 'En custodia de técnico',
  pending_return: 'Devolución en espera',
};
const UNIT_STATUS_CLASS: Record<InventoryUnitStatus, string> = {
  in_stock: 'bg-green-500/15 text-green-600',
  assigned: 'bg-sky-500/15 text-sky-700',
  damaged: 'bg-red-500/15 text-red-600',
  in_repair: 'bg-amber-500/15 text-amber-700',
  retired: 'bg-slate-500/15 text-slate-600',
  en_recupero: 'bg-rose-500/15 text-rose-700',
  pending_approval: 'bg-orange-500/15 text-orange-700',
  with_technician: 'bg-indigo-500/15 text-indigo-700',
  pending_return: 'bg-orange-500/15 text-orange-700',
};

const technicians = computed(() => catalogs.staff.filter((s) => s.role === 'TECNICO_RED'));

const showReturnModal = ref(false);
const returnUnitTarget = ref<InventoryUnit | null>(null);
const returnForm = ref({ condition: 'damaged' as 'in_stock' | 'damaged' | 'in_repair', reason: '' });
const returnSaving = ref(false);
const returnError = ref<string | null>(null);

function openReturn(unit: InventoryUnit) {
  assertInventoryAdmin();
  returnUnitTarget.value = unit;
  returnForm.value = { condition: 'damaged', reason: '' };
  returnError.value = null;
  showReturnModal.value = true;
}

async function handleReturn() {
  assertInventoryAdmin();
  if (!returnUnitTarget.value) return;
  returnSaving.value = true;
  returnError.value = null;
  try {
    await inventoryUnitsStore.returnUnit(
      returnUnitTarget.value.id,
      returnForm.value.condition,
      returnForm.value.reason || undefined,
      returnUnitTarget.value.client_id ?? undefined,
    );
    showReturnModal.value = false;
    await loadUnits();
  } catch (e) {
    returnError.value = getErrorMessage(e, 'Error al registrar el movimiento');
  } finally {
    returnSaving.value = false;
  }
}

// ---- Marcar para Recupero (Fase 51): baja de servicio, recojo pendiente ----
const showRecoveryModal = ref(false);
const recoveryUnitTarget = ref<InventoryUnit | null>(null);
const recoveryError = ref<string | null>(null);

function openRecovery(unit: InventoryUnit) {
  assertInventoryAdmin();
  recoveryUnitTarget.value = unit;
  recoveryError.value = null;
  showRecoveryModal.value = true;
}

async function handleRecoveryConfirm(payload: { technicianId: string; reason: string }) {
  assertInventoryAdmin();
  if (!recoveryUnitTarget.value) return;
  try {
    await inventoryUnitsStore.markForRecovery(recoveryUnitTarget.value.id, {
      clientId: recoveryUnitTarget.value.client_id ?? undefined,
      technicianId: payload.technicianId,
      reason: payload.reason,
    });
    showRecoveryModal.value = false;
    await loadUnits();
  } catch (e) {
    recoveryError.value = getErrorMessage(e, 'Error al marcar el equipo para recupero');
  }
}

const showAddUnitModal = ref(false);
const addUnitForm = ref({ product_id: '', serial_number: '', mac_address: '' });
const addUnitSaving = ref(false);
const addUnitError = ref<string | null>(null);
// Mismo limite de 1 ONU por contrato (Fase 72) aplicado al registro manual
// de un equipo nuevo — si esta linea ya tiene su Modem/ONT, no se puede ni
// elegir otro de esa categoria aca.
const addUnitProductOptions = computed(() =>
  hasOntForContract.value ? inventoryStore.products.filter((p) => p.inventory_categories?.slug !== 'onu') : inventoryStore.products,
);

function openAddUnit() {
  assertInventoryAdmin();
  addUnitForm.value = { product_id: addUnitProductOptions.value[0]?.id ?? '', serial_number: '', mac_address: '' };
  addUnitError.value = null;
  showAddUnitModal.value = true;
}

async function handleAddUnit() {
  assertInventoryAdmin();
  if (!contract.value) return;
  if (!addUnitForm.value.product_id) {
    addUnitError.value = 'Selecciona el modelo del equipo';
    return;
  }
  if (!addUnitForm.value.serial_number.trim() && !addUnitForm.value.mac_address.trim()) {
    addUnitError.value = 'Ingresa al menos el número de serie o la dirección MAC';
    return;
  }
  addUnitSaving.value = true;
  addUnitError.value = null;
  try {
    const unit = await inventoryUnitsStore.createUnit({
      productId: addUnitForm.value.product_id,
      serialNumber: addUnitForm.value.serial_number.trim(),
      macAddress: addUnitForm.value.mac_address.trim(),
    });
    await inventoryUnitsStore.assignUnit(unit.id, clientId.value, {
      contractId: contract.value.id,
      reason: 'Asignacion directa desde ficha de servicio',
    });
    showAddUnitModal.value = false;
    await loadUnits();
  } catch (e) {
    addUnitError.value = getErrorMessage(e, 'Error al registrar el equipo (revisa que la serie/MAC no esté repetida)');
  } finally {
    addUnitSaving.value = false;
  }
}

// ---- Descuentos: pendientes que aplicarian a la SIGUIENTE factura de este contrato ----
const contractDiscounts = ref<DescuentoCompensacion[]>([]);
const loadingContractDiscounts = ref(true);
const contractDiscountsError = ref<string | null>(null);
const contractApplicableDiscounts = computed(() =>
  contractDiscounts.value.filter((d) => d.estado === 'pendiente' && (d.contract_id === contract.value?.id || d.contract_id === null)),
);

async function loadContractDiscounts() {
  loadingContractDiscounts.value = true;
  contractDiscountsError.value = null;
  try {
    contractDiscounts.value = await descuentosStore.fetchPendientesByClient(clientId.value);
  } catch (e) {
    contractDiscountsError.value = getErrorMessage(e, 'No se pudieron consultar los descuentos de este cliente');
  } finally {
    loadingContractDiscounts.value = false;
  }
}

const contractAveriaForm = ref({ monto: 0, motivo: '' });
const contractAveriaSaving = ref(false);
const contractAveriaError = ref<string | null>(null);

async function handleContractAveriaSubmit() {
  if (!contract.value || contractAveriaForm.value.monto <= 0 || !contractAveriaForm.value.motivo.trim()) return;
  contractAveriaSaving.value = true;
  contractAveriaError.value = null;
  try {
    await descuentosStore.createIndividual(clientId.value, contractAveriaForm.value.monto, contractAveriaForm.value.motivo.trim(), contract.value.id);
    contractAveriaForm.value = { monto: 0, motivo: '' };
    await loadContractDiscounts();
  } catch (e) {
    contractAveriaError.value = getErrorMessage(e, 'Error al registrar el descuento');
  } finally {
    contractAveriaSaving.value = false;
  }
}

// ---- Fotos de instalacion de esta línea (Fase 38) ----
const PHOTO_CATEGORIES: { value: ClientPhotoCategory; label: string }[] = [
  { value: 'facade', label: 'Fachada' },
  { value: 'service_sheet', label: 'Hoja de servicio' },
  { value: 'modem_position', label: 'Posicion del modem' },
  { value: 'nap_box', label: 'Caja NAP' },
  { value: 'pon_power', label: 'Potencia Óptica Recibida' },
];
const photos = ref<Partial<Record<ClientPhotoCategory, ClientPhotoWithUrl>>>({});
const loadingPhotos = ref(true);
const uploadingCategory = ref<ClientPhotoCategory | null>(null);
const photoError = ref<string | null>(null);

async function loadPhotos() {
  loadingPhotos.value = true;
  try {
    const list = await clientPhotosStore.fetchPhotos(contractId.value);
    photos.value = Object.fromEntries(list.map((p) => [p.category, p]));
  } catch (e) {
    photoError.value = getErrorMessage(e, 'Error al cargar las fotos');
  } finally {
    loadingPhotos.value = false;
  }
}

async function handlePhotoChange(category: ClientPhotoCategory, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploadingCategory.value = category;
  photoError.value = null;
  try {
    const previous = photos.value[category];
    const updated = await clientPhotosStore.uploadPhoto(clientId.value, contractId.value, category, file, previous?.storage_path);
    photos.value[category] = updated;
  } catch (e) {
    photoError.value = getErrorMessage(e, 'Error al subir la foto');
  } finally {
    uploadingCategory.value = null;
    input.value = '';
  }
}

async function handleDeletePhoto(category: ClientPhotoCategory) {
  const photo = photos.value[category];
  if (!photo) return;
  const ok = confirm('¿Eliminar esta foto?');
  if (!ok) return;
  try {
    await clientPhotosStore.deletePhoto(photo.id, photo.storage_path);
    delete photos.value[category];
  } catch (e) {
    photoError.value = getErrorMessage(e, 'Error al eliminar la foto');
  }
}

// ---- Fotos de serie de equipos (Fase 105): galeria dinamica, no un slot
// unico — un cliente puede tener varias (modem + tv box + mesh) a la vez.
// A diferencia de la App de Campo, aca el admin la sube directo (sin paso
// de aprobacion, el mismo criterio que PHOTO_CATEGORIES arriba). ----
const equipmentPhotos = ref<ClientEquipmentPhotoWithUrl[]>([]);
const loadingEquipmentPhotos = ref(true);
const equipmentPhotoError = ref<string | null>(null);
const uploadingEquipmentType = ref<EquipmentPhotoType | null>(null);
const newEquipmentType = ref<EquipmentPhotoType>('modem');
const deletingEquipmentId = ref<string | null>(null);

async function loadEquipmentPhotos() {
  loadingEquipmentPhotos.value = true;
  try {
    equipmentPhotos.value = await clientEquipmentPhotosStore.fetchByContract(contractId.value);
  } catch (e) {
    equipmentPhotoError.value = getErrorMessage(e, 'Error al cargar las fotos de equipos');
  } finally {
    loadingEquipmentPhotos.value = false;
  }
}

async function handleAddEquipmentPhoto(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploadingEquipmentType.value = newEquipmentType.value;
  equipmentPhotoError.value = null;
  try {
    const added = await clientEquipmentPhotosStore.uploadDirect(clientId.value, contractId.value, newEquipmentType.value, file);
    equipmentPhotos.value.unshift(added);
  } catch (e) {
    equipmentPhotoError.value = getErrorMessage(e, 'Error al subir la foto');
  } finally {
    uploadingEquipmentType.value = null;
    input.value = '';
  }
}

async function handleDeleteEquipmentPhoto(photo: ClientEquipmentPhotoWithUrl) {
  if (!confirm('¿Eliminar esta foto de equipo?')) return;
  deletingEquipmentId.value = photo.id;
  try {
    await clientEquipmentPhotosStore.deletePhoto(photo.id, photo.storage_path);
    equipmentPhotos.value = equipmentPhotos.value.filter((p) => p.id !== photo.id);
  } catch (e) {
    equipmentPhotoError.value = getErrorMessage(e, 'Error al eliminar la foto');
  } finally {
    deletingEquipmentId.value = null;
  }
}

// ---- Lightbox (Fase 105) — reusado para las fotos de slot fijo y la galeria de equipos. ----
const lightboxPhotos = ref<LightboxPhoto[]>([]);
const lightboxIndex = ref(0);
function openLightbox(items: LightboxPhoto[], startId: string) {
  lightboxPhotos.value = items;
  lightboxIndex.value = Math.max(0, items.findIndex((p) => p.id === startId));
}

// ---- Tickets de esta línea ----
const tickets = ref<Ticket[]>([]);
const loadingTickets = ref(true);
const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: 'Abierto',
  in_progress: 'En progreso',
  resolved: 'Resuelto',
  closed: 'Cerrado',
  rescheduled: 'Reprogramado',
};
const TICKET_STATUS_CLASS: Record<TicketStatus, string> = {
  open: 'bg-yellow-500/15 text-yellow-600',
  in_progress: 'bg-sky-500/15 text-sky-700',
  resolved: 'bg-green-500/15 text-green-600',
  closed: 'bg-slate-500/15 text-slate-600',
  rescheduled: 'bg-red-500/15 text-red-600',
};

async function loadTickets() {
  loadingTickets.value = true;
  tickets.value = await ticketsStore.fetchTicketsByContract(contractId.value);
  loadingTickets.value = false;
}

// ---- Facturas de esta línea ----
const invoices = ref<Invoice[]>([]);
const loadingInvoices = ref(true);
const invoicesError = ref<string | null>(null);
const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: 'Pendiente',
  paid: 'Pagada',
  cancelled: 'Cancelada',
  exonerada: 'Exonerada',
};
const INVOICE_STATUS_CLASS: Record<InvoiceStatus, string> = {
  pending: 'bg-yellow-500/15 text-yellow-600',
  paid: 'bg-green-500/15 text-green-600',
  cancelled: 'bg-slate-500/15 text-slate-600',
  exonerada: 'bg-sky-500/15 text-sky-700',
};

async function loadInvoices() {
  loadingInvoices.value = true;
  invoicesError.value = null;
  try {
    invoices.value = await invoicesStore.fetchInvoicesByContract(contractId.value);
  } catch (e) {
    invoices.value = [];
    invoicesError.value = getErrorMessage(e, 'No se pudieron consultar las facturas de este contrato');
  } finally {
    loadingInvoices.value = false;
  }
}

// ---- Pago adelantado (3+1) — ya contextualizado a este contrato ----
const showAdvanceModal = ref(false);
const advanceForm = ref({ montoTotal: 0, paymentMethod: '' });
const advanceSaving = ref(false);
const advanceError = ref<string | null>(null);
const advanceResult = ref<number | null>(null);

function openAdvanceModal() {
  if (!contract.value) return;
  advanceForm.value = { montoTotal: Number(contract.value.monthly_fee) * 3, paymentMethod: '' };
  advanceError.value = null;
  advanceResult.value = null;
  showAdvanceModal.value = true;
}

async function handleAdvanceSubmit() {
  if (!contract.value) return;
  advanceSaving.value = true;
  advanceError.value = null;
  try {
    const pago = await pagosAdelantadosStore.create({
      contractId: contract.value.id,
      clientId: clientId.value,
      montoTotal: advanceForm.value.montoTotal,
      paymentMethod: advanceForm.value.paymentMethod || undefined,
    });
    advanceResult.value = pago.invoice_ids?.length ?? 0;
    await loadInvoices();
  } catch (e) {
    advanceError.value = getErrorMessage(e, 'Error al registrar el pago adelantado');
  } finally {
    advanceSaving.value = false;
  }
}

// ---- IPTV (línea en XUI) ----
const showIptvModal = ref(false);
const iptvDetail = ref<XuiLineSummary | null>(null);
const iptvLoadingDetail = ref(false);
const iptvSaving = ref(false);
const iptvError = ref<string | null>(null);
const iptvSearchQuery = ref('');
const iptvSearchResults = ref<XuiLineSummary[]>([]);
const iptvSearching = ref(false);
const iptvCreateForm = ref({ username: '', password: '', maxConnections: '2', noExpire: true, expDate: '' });
const iptvEditForm = ref({ username: '', password: '', maxConnections: '1', noExpire: true, expDate: '', bouquetIds: [] as number[] });
const iptvBouquets = ref<XuiBouquet[]>([]);
const iptvBouquetsLoading = ref(false);
const iptvSelectedBouquets = ref<number[]>([]);

function parseBouquetIds(raw: string): number[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

async function loadIptvBouquets() {
  if (iptvBouquets.value.length || iptvBouquetsLoading.value) return;
  iptvBouquetsLoading.value = true;
  try {
    iptvBouquets.value = await xuiStore.listBouquets();
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al cargar los bouquets de XUI');
  } finally {
    iptvBouquetsLoading.value = false;
  }
}

function toggleIptvBouquet(id: number) {
  const idx = iptvSelectedBouquets.value.indexOf(id);
  if (idx === -1) iptvSelectedBouquets.value.push(id);
  else iptvSelectedBouquets.value.splice(idx, 1);
}

function toggleIptvEditBouquet(id: number) {
  const idx = iptvEditForm.value.bouquetIds.indexOf(id);
  if (idx === -1) iptvEditForm.value.bouquetIds.push(id);
  else iptvEditForm.value.bouquetIds.splice(idx, 1);
}

async function loadIptvDetail() {
  if (!contract.value?.xui_line_id) return;
  iptvLoadingDetail.value = true;
  iptvError.value = null;
  try {
    const [form, matches] = await Promise.all([
      xuiStore.getLine(contract.value.xui_line_id),
      contract.value.xui_username ? xuiStore.searchLines(contract.value.xui_username) : Promise.resolve([]),
      loadIptvBouquets(),
    ]);
    iptvDetail.value = matches.find((l) => l.id === contract.value?.xui_line_id) ?? null;
    iptvEditForm.value = {
      username: form.username,
      password: form.password,
      maxConnections: form.max_connections,
      noExpire: form.no_expire,
      expDate: form.exp_date,
      bouquetIds: parseBouquetIds(form.bouquets_selected),
    };
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al consultar la linea en XUI');
  } finally {
    iptvLoadingDetail.value = false;
  }
}

function openIptvModal() {
  if (!contract.value) return;
  iptvError.value = null;
  iptvDetail.value = null;
  iptvSearchQuery.value = '';
  iptvSearchResults.value = [];
  iptvCreateForm.value = {
    username: contract.value?.client_code ?? '',
    password: '',
    maxConnections: '2',
    noExpire: true,
    expDate: '',
  };
  iptvSelectedBouquets.value = [];
  showIptvModal.value = true;
  loadIptvBouquets();
  if (contract.value.xui_line_id) loadIptvDetail();
}

async function handleIptvSearch() {
  const q = iptvSearchQuery.value.trim();
  if (q.length < 2) {
    iptvError.value = 'Ingresa al menos 2 caracteres para buscar';
    return;
  }
  iptvSearching.value = true;
  iptvError.value = null;
  try {
    iptvSearchResults.value = await xuiStore.searchLines(q);
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al buscar en XUI');
  } finally {
    iptvSearching.value = false;
  }
}

async function handleIptvLink(line: XuiLineSummary) {
  if (!contract.value) return;
  iptvSaving.value = true;
  iptvError.value = null;
  try {
    contract.value = await contractsStore.updateContract(contract.value.id, { xui_line_id: line.id, xui_username: line.username });
    showIptvModal.value = false;
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al vincular la linea');
  } finally {
    iptvSaving.value = false;
  }
}

async function handleIptvCreate() {
  if (!contract.value) return;
  if (!iptvSelectedBouquets.value.length) {
    iptvError.value = 'Elegi al menos un bouquet (si no, el cliente no tiene canales)';
    return;
  }
  iptvSaving.value = true;
  iptvError.value = null;
  try {
    const result = await xuiStore.createLine({
      username: iptvCreateForm.value.username.trim() || undefined,
      password: iptvCreateForm.value.password.trim() || undefined,
      maxConnections: iptvCreateForm.value.maxConnections,
      noExpire: iptvCreateForm.value.noExpire,
      expDate: iptvCreateForm.value.noExpire ? undefined : iptvCreateForm.value.expDate,
      contact: client.value ? `${client.value.first_name} ${client.value.last_name}`.trim() : undefined,
      bouquetIds: iptvSelectedBouquets.value,
    });
    if (!result.id) throw new Error('XUI no devolvio el id de la nueva linea');
    const created = await xuiStore.getLine(result.id);
    contract.value = await contractsStore.updateContract(contract.value.id, { xui_line_id: result.id, xui_username: created.username });
    showIptvModal.value = false;
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al crear la linea en XUI');
  } finally {
    iptvSaving.value = false;
  }
}

async function handleIptvSave() {
  if (!contract.value?.xui_line_id) return;
  if (!iptvEditForm.value.bouquetIds.length) {
    iptvError.value = 'Elegi al menos un bouquet (si no, el cliente se queda sin canales)';
    return;
  }
  const lineId = contract.value.xui_line_id;
  const requestedUsername = iptvEditForm.value.username.trim();
  iptvSaving.value = true;
  iptvError.value = null;
  try {
    await xuiStore.updateLine(lineId, {
      username: requestedUsername || undefined,
      password: iptvEditForm.value.password.trim() || undefined,
      maxConnections: iptvEditForm.value.maxConnections,
      noExpire: iptvEditForm.value.noExpire,
      expDate: iptvEditForm.value.noExpire ? undefined : iptvEditForm.value.expDate,
      bouquetIds: iptvEditForm.value.bouquetIds,
    });

    const actual = await xuiStore.getLine(lineId);
    if (actual.username !== contract.value.xui_username) {
      contract.value = await contractsStore.updateContract(contract.value.id, { xui_username: actual.username });
    }
    await loadIptvDetail();

    const notApplied: string[] = [];
    if (requestedUsername && actual.username !== requestedUsername) notApplied.push(`usuario (pediste "${requestedUsername}")`);
    if (actual.max_connections !== iptvEditForm.value.maxConnections) notApplied.push('conexiones simultaneas');
    if (!iptvEditForm.value.noExpire && actual.exp_date !== iptvEditForm.value.expDate) notApplied.push('vencimiento');
    if (notApplied.length) {
      iptvError.value = `XUI dijo que guardo, pero no aplico: ${notApplied.join(', ')}. No es un bug de SmartRayco — probalo de nuevo en un rato.`;
    }
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al guardar los cambios de la linea');
  } finally {
    iptvSaving.value = false;
  }
}

async function handleIptvAction(action: XuiLineAction) {
  if (!contract.value?.xui_line_id) return;
  iptvSaving.value = true;
  iptvError.value = null;
  try {
    await xuiStore.lineAction(contract.value.xui_line_id, action);
    await loadIptvDetail();
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al ejecutar la accion sobre la linea');
  } finally {
    iptvSaving.value = false;
  }
}

async function handleIptvUnlink() {
  if (!contract.value) return;
  if (!confirm('¿Desvincular esta linea IPTV del contrato? La linea sigue existiendo en XUI, solo se quita la referencia aqui.')) return;
  iptvSaving.value = true;
  iptvError.value = null;
  try {
    contract.value = await contractsStore.updateContract(contract.value.id, { xui_line_id: null, xui_username: null });
    showIptvModal.value = false;
  } catch (e) {
    iptvError.value = getErrorMessage(e, 'Error al desvincular');
  } finally {
    iptvSaving.value = false;
  }
}

watch(() => [auth.user?.id, auth.role], () => {
  assignedUnits.value = []; stockAvailableUnits.value = [];
  showAddUnitModal.value = false; returnUnitTarget.value = null; recoveryUnitTarget.value = null;
});
onMounted(async () => {
  if (!clientsStore.clients.length) await clientsStore.fetchClients();
  // fetchContracts() trae TODOS los contratos de la empresa (hace falta para
  // checkZoneCapacity, que cuenta cupo por zona contra todos los clientes,
  // no solo este) — pero repetirlo cada vez que se abre la ficha de UN
  // cliente es un viaje de red caro y evitable si ya se cargaron antes en
  // esta sesion (mismo criterio que clientsStore arriba).
  if (!contractsStore.contracts.length) await contractsStore.fetchContracts();
  await Promise.all([
    catalogs.fetchPlans(),
    catalogs.fetchZones(),
    catalogs.fetchStaff(),
    loadContract(),
    loadTickets(),
    loadInvoices(),
    loadUnits(),
    loadOnts(),
    loadPhotos(),
    loadEquipmentPhotos(),
    loadContractDiscounts(),
    mikrotikStore.fetchDevices(),
    oltStore.fetchDevices().catch(() => {}),
    !inventoryAdmin.value || inventoryStore.products.length ? Promise.resolve() : inventoryStore.fetchProducts(),
    infraStore.fetchElementos(),
    fibra.fetchTodosNapPuertos(),
  ]);
  if (contract.value) fillFormFromContract(contract.value);
});
</script>

<template>
  <component :is="embedded ? 'div' : AppLayout" class="client-workspace">
    <template v-if="!embedded">
      <router-link :to="`/clientes/${clientId}`" class="client-back">← Servicios del cliente</router-link>
      <ClientIdentityHeader v-if="client" :client="client" compact />
    </template>

    <p v-if="loadingContract" class="text-slate-500">Cargando...</p>
    <div v-else-if="!contract" class="text-slate-500">Servicio no encontrado.</div>
    <template v-else>
      <section class="client-service-banner" aria-label="Servicio seleccionado">
        <div><p class="client-eyebrow">Servicio seleccionado · {{ contract.contract_number }}</p><h2>{{ contract.installation_address || 'Sin dirección de instalación' }}</h2><p>{{ contract.plans?.name || 'Sin plan registrado' }} · S/ {{ Number(contract.monthly_fee).toFixed(2) }} al mes <span v-if="contract.client_code">· {{ contract.client_code }}</span></p></div>
        <div class="client-service-actions"><div class="client-service-status"><span>Estado del servicio</span><span class="badge" :class="STATUS_CLASS[contract.status]">{{ STATUS_LABEL[contract.status] }}</span></div>
          <ClientServiceActions v-if="canDeleteContracts || (canCancelUnfulfilled && contract.status !== 'cancelled')" v-slot="{ close }">
          <button
            v-if="canCancelUnfulfilled && contract.status !== 'cancelled'"
            type="button"
            role="menuitem" tabindex="-1" class="client-menu-warning"
            @click="close(); openCancelUnfulfilledModal()"
          >
            Cancelar contratación no instalada
          </button>
          <button v-if="canDeleteContracts" type="button" role="menuitem" tabindex="-1" class="client-menu-danger" @click="close(); handleDeleteContract()">
            Eliminar servicio
          </button>
          </ClientServiceActions>

        </div>
      </section>

      <nav class="client-tabs" role="tablist" aria-label="Pestañas del servicio">
        <button
          v-for="tab in TABS"
          :key="tab.value"
          type="button"
          :id="'service-tab-' + tab.value" role="tab" :aria-selected="activeTab === tab.value" :aria-controls="'service-panel-' + tab.value" :tabindex="activeTab === tab.value ? 0 : -1" @keydown="onTabKeydown($event, tab.value)"
          @click="activeTab = tab.value"
        >
          {{ tab.label }}
        </button>
      </nav>

      <!-- Barra de guardado (Datos del servicio / Ubicación comparten el mismo contractForm) -->
      <ClientServiceSaveBar
        v-if="activeTab === 'datos' || activeTab === 'ubicacion'"
        :saving="savingContract" :error="contractError" @save="handleSaveContract"
      />

      <section :id="'service-panel-' + activeTab" role="tabpanel" :aria-labelledby="'service-tab-' + activeTab" tabindex="0">
      <!-- ---- Resumen ---- -->
      <div v-if="activeTab === 'resumen'">
        <div class="client-summary-grid">
          <ClientSectionCard title="Condiciones del servicio" subtitle="Información comercial del contrato seleccionado">
            <template #actions><button class="client-link" @click="activeTab = 'datos'">Ver datos →</button></template>
            <dl class="client-summary-data"><div><dt>Plan comercial</dt><dd>{{ contract.plans?.name || 'Sin plan registrado' }}</dd></div><div><dt>Mensualidad</dt><dd>S/ {{ Number(contract.monthly_fee).toFixed(2) }}</dd></div><div><dt>Prioridad</dt><dd>{{ PRIORITY_LABEL[contract.priority] }}</dd></div><div><dt>Método de pago</dt><dd>{{ contract.payment_method ? (PAYMENT_METHOD_LABEL[contract.payment_method] ?? contract.payment_method) : 'Sin registrar' }}</dd></div></dl>
          </ClientSectionCard>
          <ClientSectionCard title="Ubicación de instalación" subtitle="Dirección propia de este servicio">
            <template #actions><button class="client-link" @click="activeTab = 'ubicacion'">Ver ubicación →</button></template>
            <p class="text-sm font-medium mb-2">{{ contract.installation_address || 'Sin dirección de instalación' }}</p><p class="text-sm text-slate-500">{{ contract.installation_reference || 'Sin referencia registrada' }}</p><p class="text-sm text-slate-500 mt-3">{{ contract.zones?.name || 'Sin zona asignada' }}</p>
          </ClientSectionCard>
          <ClientSectionCard title="Equipos vinculados" subtitle="Equipos asignados exclusivamente a este contrato">
            <template #actions><button class="client-link" @click="activeTab = 'datos'">Ver equipos →</button></template>
            <p v-if="loadingOnts || loadingUnits" class="text-sm text-slate-500">Cargando equipos…</p>
            <template v-else><p v-for="ont in contractOnts" :key="ont.id" class="text-sm mb-2"><strong class="font-mono">{{ ont.serial }}</strong> · {{ ontPlanName(ont) || 'Plan OLT sin identificar' }}</p><p v-for="unit in contractUnits" :key="unit.id" class="text-sm mb-2">{{ unit.product?.name || 'Equipo' }} · {{ unit.serial_number || unit.mac_address || 'Sin serie' }}</p><p v-if="!contractOnts.length && !contractUnits.length" class="text-sm text-slate-500">Sin equipos vinculados disponibles.</p></template>
          </ClientSectionCard>
          <ClientSectionCard title="Facturación del contrato" subtitle="El estado administrativo no confirma conexión ni ausencia de deuda">
            <template #actions><button class="client-link" @click="activeTab = 'facturacion'">Ver facturación →</button></template>
            <p class="text-sm mb-2">{{ contract.is_courtesy ? 'Servicio de cortesía' : contract.finance_reconciled_at ? 'Apertura financiera registrada' : 'Pendiente de conciliación financiera' }}</p>
            <p class="text-sm text-slate-500">{{ invoicesError ? 'Facturas no disponibles.' : loadingInvoices ? 'Cargando facturas…' : invoices.length + (invoices.length === 1 ? ' factura registrada' : ' facturas registradas') + ' en este contrato.' }} Consulta deuda, cobertura y pagos en Facturación.</p>
          </ClientSectionCard>
        </div>
        <div class="client-summary-links"><button class="client-link" @click="activeTab = 'fotos'">Ver fotos de instalación →</button><button class="client-link" @click="activeTab = 'soporte'">Ver soporte del servicio →</button></div>
      </div>

      <!-- ---- Datos del servicio ---- -->
      <div v-if="activeTab === 'datos'">
      <ClientSectionCard title="Datos del servicio" subtitle="Condiciones y conectividad del contrato seleccionado">
      <div class="client-form-grid">
        <div class="client-form-group"><h4>Condiciones del servicio</h4>
        <div class="mb-3">
          <label for="service-priority" class="block text-xs text-slate-600 mb-1">Prioridad</label>
          <select id="service-priority" v-model="contractForm.priority" class="field-input">
            <option v-for="(label, value) in PRIORITY_LABEL" :key="value" :value="value">{{ label }}</option>
          </select>
        </div>

        <div class="mb-3">
          <label for="service-client_code" class="block text-xs text-slate-600 mb-1">Código de cliente (de este servicio)</label>
          <input id="service-client_code" v-model="contractForm.client_code" placeholder="Ej. CL-0001" class="field-input" />
          <p class="text-xs text-slate-400 mt-1">Un mismo titular puede tener varios servicios, cada uno con su propio código.</p>
        </div>

        <div class="mb-3">
          <label for="service-status" class="block text-xs text-slate-600 mb-1">Estado del servicio</label>
          <select id="service-status" v-model="contractForm.status" class="field-input" :disabled="savingContract" @change="handleContractStatusSelection">
            <option v-for="(label, value) in STATUS_LABEL" :key="value" :value="value" :disabled="value === 'cancelled' && !inventoryAdmin">{{ label }}</option>
          </select>
        </div>

        <div class="mb-3">
          <label for="service-plan_id" class="block text-xs text-slate-600 mb-1">Plan comercial</label>
          <select id="service-plan_id" v-model="contractForm.plan_id" required class="field-input" @change="onPlanChange">
            <option value="" disabled>Selecciona un plan</option>
            <option v-for="p in catalogs.plans" :key="p.id" :value="p.id">
              {{ p.name }} — ↓{{ p.download_speed }}/↑{{ p.upload_speed }} Mbps — S/ {{ Number(p.price).toFixed(2) }}
            </option>
          </select>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
          <div>
            <label for="service-monthly_fee" class="block text-xs text-slate-600 mb-1">Mensualidad (S/)</label>
            <input id="service-monthly_fee" v-model.number="contractForm.monthly_fee" type="number" step="0.01" min="0" required class="field-input" />
          </div>
          <div>
            <label for="service-billing_day" class="block text-xs text-slate-600 mb-1">Fecha de emisión (día del mes)</label>
            <input id="service-billing_day" v-model.number="contractForm.billing_day" type="number" min="1" max="31" required class="field-input" />
            <p class="text-[11px] text-slate-400 mt-1">
              En meses más cortos (ej. febrero) se emite el último día del mes.
            </p>
          </div>
        </div>

        <div v-if="!contractForm.is_courtesy" class="client-billing-dates">
          <div class="client-date-group">
            <h5>Emisión y vencimiento del cargo</h5>
            <dl><div><dt>Emisión</dt><dd>{{ emissionDuePreview.emission }}</dd></div><div><dt>Vencimiento</dt><dd>{{ emissionDuePreview.due }}</dd></div></dl>
          </div>
          <div class="client-date-group">
            <h5>Próximo vencimiento comercial</h5>
            <template v-if="commercialDuePreview">
              <dl><div><dt>Vencimiento</dt><dd>{{ commercialDuePreview.due }}</dd></div><div><dt>Modalidad</dt><dd>{{ commercialDuePreview.modality }}</dd></div><div><dt>Prórroga</dt><dd>{{ commercialDuePreview.graceDays > 0 ? commercialDuePreview.graceDays + ' días' : 'Sin prórroga' }}</dd></div></dl>
            </template>
            <p v-else>Condiciones comerciales sin confirmar.</p>
          </div>
          <details class="client-inline-help">
            <summary>Cómo se calculan</summary>
            <p>El ejemplo de emisión usa el día configurado en el mes actual; si el mes es más corto, se emite el último día. El vencimiento del cargo es emisión + 7 días. No representa el ciclo comercial de cobranza.</p>
            <p>El próximo vencimiento comercial usa las condiciones confirmadas en Cobranzas → Confirmar condiciones: pago adelantado con prórroga o pago cumplido sin prórroga, exigible el mismo día.</p>
          </details>
        </div>
        <div v-else class="mb-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-500">
          Servicio gratuito (cortesía): no se emite cobro, el ejemplo de vencimiento no aplica.
        </div>

        <div class="mb-3">
          <label for="service-payment_method" class="block text-xs text-slate-600 mb-1">Metodo de pago</label>
          <select id="service-payment_method" v-model="contractForm.payment_method" class="field-input">
            <option value="cash">Efectivo</option>
            <option value="transfer">Transferencia</option>
            <option value="card">Tarjeta</option>
          </select>
        </div>

        <section class="client-preference" aria-labelledby="courtesy-title">
          <div class="client-preference-row">
            <ClientActionIcon name="courtesy" />
            <div class="client-preference-copy"><h5 id="courtesy-title">Servicio de cortesía</h5><p id="courtesy-description">Servicio gratuito: sus facturas quedan exoneradas.</p></div>
            <ClientPreferenceSwitch v-model="contractForm.is_courtesy" labelledby="courtesy-title" describedby="courtesy-description" />
          </div>
          <details class="client-inline-help">
            <summary>Más información</summary>
            <p>Ej. módem de oficina, familiar o trabajador con beneficio. Las facturas que se generen para este servicio quedan como “Exonerada” (S/ 0.00), sin pasar por “Registrar pago”.</p>
          </details>
          <div v-if="contractForm.is_courtesy" class="mt-2">
            <label for="service-courtesy_reason" class="block text-xs text-slate-600 mb-1">Motivo</label>
            <input id="service-courtesy_reason" v-model="contractForm.courtesy_reason" placeholder="Ej. módem de oficina" class="field-input" />
          </div>
        </section>

        <section v-if="!contractForm.is_courtesy" class="client-preference" aria-labelledby="debt-auto-title">
          <div class="client-preference-row">
            <ClientActionIcon name="power" />
            <div class="client-preference-copy"><h5 id="debt-auto-title">Corte automático por deuda</h5><p id="debt-auto-description">Configuración exclusiva de este servicio</p></div>
            <ClientPreferenceSwitch v-model="contractForm.debt_hold_auto_enabled" :disabled="!canToggleDebtHoldAuto" labelledby="debt-auto-title" describedby="debt-auto-description debt-auto-availability" />
          </div>
          <p class="client-preference-saved">Preferencia guardada: <strong>{{ contract.debt_hold_auto_enabled ? 'Activada' : 'Desactivada' }}</strong><span v-if="contractForm.debt_hold_auto_enabled !== !!contract.debt_hold_auto_enabled"> · Cambio sin guardar</span></p>
          <!-- Aviso anterior estático, no provenía de una consulta. El commit de
               continuidad 93c322a registra el scheduler habilitado posteriormente.
               Esta ficha no consulta DEBT_HOLD_AUTO_ENABLED: no afirmar un estado actual. -->
          <p id="debt-auto-availability" class="client-automation-notice">Disponibilidad de la automatización no verificada en esta ficha.</p>
          <details class="client-inline-help">
            <summary>Más información</summary>
            <p>La preferencia solo afecta a este contrato. Requiere Guardar cambios y no ejecuta un corte al accionar el interruptor. Su valor no confirma que el proceso automático esté disponible ni que se haya ejecutado un corte.</p>
            <p>El proceso del backend depende de DEBT_HOLD_AUTO_ENABLED y de las reglas de elegibilidad. Cuando corresponde, cambia el servicio a un perfil restringido en el router y restaura el perfil al reactivar. La disponibilidad de ese proceso no se consulta desde esta pantalla.</p>
          </details>
          <p v-if="!canToggleDebtHoldAuto" class="text-xs text-slate-500 mt-2">Solo ADMIN/SUPERADMIN puede activarlo.</p>
        </section>
</div>
        <div class="client-form-group"><h4>Conectividad · PPPoE e IPTV</h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
          <div>
            <label for="service-mikrotik_device_id" class="block text-xs text-slate-600 mb-1">Router MikroTik</label>
            <select id="service-mikrotik_device_id" v-model="contractForm.mikrotik_device_id" class="field-input" @change="onMikrotikDeviceChange">
              <option value="">Sin vincular</option>
              <option v-for="d in pppoeAdminMikrotikDevices" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
          </div>
          <div>
            <label for="service-pppoe_username" class="block text-xs text-slate-600 mb-1">Usuario PPPoE</label>
            <select id="service-pppoe_username"
              v-model="contractForm.pppoe_username"
              :disabled="!contractForm.mikrotik_device_id || loadingSecrets"
              class="field-input disabled:opacity-60"
            >
              <option value="">{{ loadingSecrets ? 'Cargando...' : 'Sin vincular' }}</option>
              <option v-for="s in availableSecrets" :key="s['.id']" :value="s.name">{{ s.name }}</option>
            </select>
          </div>
        </div>

        <div class="mb-4">
          <div class="flex items-center justify-between mb-1">
            <label for="service-mikrotik_profile" class="block text-xs text-slate-600">Perfil PPPoE (MikroTik)</label>
            <button
              v-if="contractForm.mikrotik_device_id"
              type="button"
              class="text-xs text-sky-700 hover:underline whitespace-nowrap"
              :disabled="loadingProfiles"
              @click="loadPppProfilesForModal(contractForm.mikrotik_device_id)"
            >
              {{ loadingProfiles ? 'Sincronizando...' : 'Sincronizar perfiles' }}
            </button>
          </div>
          <input id="service-mikrotik_profile"
            v-model="contractForm.mikrotik_profile"
            list="contract-mikrotik-profile-options"
            :disabled="!contractForm.mikrotik_device_id"
            class="field-input disabled:opacity-60"
            placeholder="Nombre del profile en RouterOS"
          />
          <datalist id="contract-mikrotik-profile-options">
            <option v-for="name in profileNames" :key="name" :value="name" />
          </datalist>
          <p class="text-xs text-slate-500 mt-1">
            Solo cambia el profile PPPoE en MikroTik (el ancho de banda del cliente se controla desde la OLT).
          </p>
          <p v-if="profilesError" class="text-xs text-amber-700 mt-1">{{ profilesError }} — puedes escribir el nombre manualmente.</p>
        </div>

        <div
          class="mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3"
          :class="contract.xui_line_id ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-200 bg-slate-50'"
        >
          <div class="flex items-center gap-3">
            <span
              class="w-11 h-11 rounded-full flex items-center justify-center text-2xl shrink-0"
              :class="contract.xui_line_id ? 'bg-emerald-500/15 text-emerald-700' : 'bg-slate-300/50 text-slate-500'"
            >
              TV
            </span>
            <div>
              <div class="text-sm font-semibold" :class="contract.xui_line_id ? 'text-emerald-700' : 'text-slate-500'">IPTV</div>
              <div class="text-sm" :class="contract.xui_line_id ? 'text-slate-700 font-mono' : 'text-slate-400'">
                {{ contract.xui_username || 'Sin vincular' }}
              </div>
            </div>
          </div>
          <button type="button" class="btn-secondary text-xs whitespace-nowrap" @click="openIptvModal">
            {{ contract.xui_line_id ? 'Gestionar' : 'Vincular' }}
          </button>
        </div>

        <h4 class="mt-5">ONT e inventario del contrato</h4>
        <p class="text-xs text-slate-500 mb-3">Las operaciones de equipos se aplican de inmediato.</p>
        <p v-if="equipoTabError" class="text-sm text-red-600 mb-3">{{ equipoTabError }}</p>

        <h3 class="text-sm font-semibold mb-2">ONT (OLT)</h3>
        <p v-if="loadingOnts" class="text-sm text-slate-500 mb-3">Cargando...</p>
        <template v-else>
          <div
            v-for="ont in contractOnts"
            :key="ont.id"
            class="client-equipment-row flex items-center justify-between text-sm border border-slate-200 rounded-lg px-3 py-2 mb-2"
          >
            <div>
              <span class="font-mono text-xs">{{ ont.serial }}</span>
              <span class="text-slate-500 text-xs ml-2">{{ ontPlanName(ont) || 'Plan OLT sin identificar' }}</span>
              <p class="text-xs text-slate-500 mt-1">Perfiles OLT: {{ ont.tcont_profile || 'Sin tcont' }} / {{ ont.traffic_profile || 'Sin traffic' }}</p>
              <span
                class="badge ml-2"
                :title="ont.telemetry?.outcome === 'expired' ? 'Lectura vencida; estado no confirmado' : ont.status === 'unknown' ? 'Sin evidencia vigente del serial' : 'Estado verificado por serial'"
                :class="ont.status === 'online' ? 'bg-green-500/15 text-green-600' : ont.status === 'offline' ? 'bg-red-500/15 text-red-600' : 'bg-slate-500/15 text-slate-600'"
              >
                {{ ont.status === 'online' ? 'En linea' : ont.status === 'offline' ? 'Desconectada' : 'No confirmado' }}
              </span>
            </div>
            <div class="flex items-center gap-2">
              <button v-if="canChangeOntPlan" type="button" class="text-xs text-sky-700 hover:underline" @click="openOntPlanModal(ont)">
                Cambiar plan
              </button>
              <button type="button" class="text-xs text-red-600 hover:underline" :disabled="equipoTabSaving" @click="handleUnassignOntFromContract(ont)">
                Quitar
              </button>
            </div>
          </div>
          <p v-if="!contractOnts.length" class="text-sm text-slate-500 mb-2">Sin ONT vinculada a esta línea.</p>

          <div v-if="contractOtherOnts.length" class="flex gap-2 mb-4">
            <select aria-label="ONT del titular para vincular" v-model="reassignOntId" class="field-input">
              <option value="">Vincular una ONT del cliente...</option>
              <option v-for="ont in contractOtherOnts" :key="ont.id" :value="ont.id">
                {{ ont.serial }} {{ ont.contract_id ? '(en otra línea)' : '(sin línea asignada)' }}
              </option>
            </select>
            <button type="button" class="btn-ghost whitespace-nowrap" :disabled="!reassignOntId || equipoTabSaving" @click="handleAssignOntToContract">
              Asignar
            </button>
          </div>

          <div v-if="canChangeOntPlan" class="mb-6">
            <p class="text-xs text-slate-500 mb-2">
              O busca una ONT nueva ya registrada en la OLT (la mayoría vienen de un import masivo sin cliente asignado):
            </p>
            <div class="flex gap-2 mb-2 max-w-md">
              <input aria-label="N?mero de serie de ONT" v-model="ontSearchQuery" placeholder="Numero de serie (min. 3 caracteres)" class="field-input" @keyup.enter="handleSearchOnt" />
              <button type="button" class="btn-secondary whitespace-nowrap" :disabled="searchingOnt" @click="handleSearchOnt">
                {{ searchingOnt ? 'Buscando...' : 'Buscar' }}
              </button>
            </div>
            <p v-if="ontLinkError" class="text-xs text-amber-700 mb-2">{{ ontLinkError }}</p>
            <div v-if="ontSearchResults.length" class="table-shell max-w-lg">
              <table class="w-full text-sm">
                <tbody>
                  <tr v-for="r in ontSearchResults" :key="r.id" class="border-t border-slate-200">
                    <td class="px-3 py-2 font-mono text-xs">{{ r.serial }}</td>
                    <td class="px-3 py-2 text-xs text-slate-600">{{ r.olt_devices?.name }} · {{ r.slot }}/{{ r.port }}</td>
                    <td class="px-3 py-2 text-right">
                      <button type="button" class="text-xs text-sky-700 hover:underline" :disabled="linkingOntId === r.id" @click="handleLinkOnt(r)">
                        {{ linkingOntId === r.id ? 'Vinculando...' : 'Vincular a esta línea' }}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>

        <template v-if="inventoryAdmin">
        <div class="flex items-center justify-between mb-2">
          <h3 class="text-sm font-semibold">Equipo de inventario (router/ONU/TV Box)</h3>
          <button type="button" class="text-xs text-sky-700 hover:text-sky-700" @click="openAddUnit">+ Agregar equipo</button>
        </div>
        <p v-if="recoveryError" class="text-sm text-red-600 mb-2">{{ recoveryError }}</p>
        <p v-if="loadingUnits" class="text-sm text-slate-500">Cargando...</p>
        <template v-else>
          <div v-for="u in contractUnits" :key="u.id" class="client-equipment-row flex items-center justify-between text-sm border border-slate-200 rounded-lg px-3 py-2 mb-2">
            <div>
              <span class="font-mono text-xs">{{ u.serial_number || u.mac_address }}</span>
              <span class="text-slate-500 text-xs ml-2">{{ u.product?.name ?? 'Equipo' }}</span>
              <span class="badge ml-2" :class="UNIT_STATUS_CLASS[u.status]">{{ UNIT_STATUS_LABEL[u.status] }}</span>
            </div>
            <div class="flex items-center gap-2">
              <button v-if="u.status === 'assigned'" type="button" class="text-xs text-rose-700 hover:text-rose-700" @click="openRecovery(u)">
                Marcar para Recupero
              </button>
              <button v-if="u.status === 'assigned'" type="button" class="text-xs text-amber-700 hover:text-amber-700" @click="openReturn(u)">
                Averiado / Mantenimiento
              </button>
              <button type="button" class="text-xs text-red-600 hover:underline" :disabled="equipoTabSaving" @click="handleUnassignUnitFromContract(u)">
                Quitar
              </button>
            </div>
          </div>
          <p v-if="!contractUnits.length" class="text-sm text-slate-500 mb-2">Sin equipo de inventario vinculado a esta línea.</p>
          <p v-if="hasOntForContract" class="text-xs text-slate-500 mb-2">
            Esta línea ya tiene su Módem/ONT — solo se permite 1 por línea (otro contrato del mismo cliente sí puede
            tener el suyo). Si te equivocaste, usa "Quitar" antes de vincular uno nuevo. TV Box y repetidores sí
            pueden ser más de uno.
          </p>

          <div v-if="contractOtherUnits.length" class="flex gap-2">
            <select aria-label="Equipo del titular para vincular" v-model="reassignUnitId" class="field-input">
              <option value="">Vincular un equipo del cliente...</option>
              <option v-for="u in contractOtherUnits" :key="u.id" :value="u.id">
                {{ u.serial_number || u.mac_address }} {{ u.contract_id ? '(en otra línea)' : '(sin línea asignada)' }}
              </option>
            </select>
            <button type="button" class="btn-ghost whitespace-nowrap" :disabled="!reassignUnitId || equipoTabSaving" @click="handleAssignUnitToContract">
              Asignar
            </button>
          </div>

          <div class="mt-2">
            <p class="text-xs text-slate-500 mb-2">
              O busca un equipo nuevo ya registrado en inventario (la mayoría vienen de un import masivo sin cliente asignado):
            </p>
            <div class="flex flex-wrap gap-2">
              <select aria-label="Modelo de inventario" v-model="stockProductId" class="field-input" @change="handleStockProductChange">
                <option value="">Selecciona el modelo...</option>
                <option v-for="p in stockProducts" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
              <select aria-label="Equipo disponible" v-model="stockUnitId" class="field-input" :disabled="!stockProductId || loadingStockUnits">
                <option value="">{{ loadingStockUnits ? 'Cargando...' : 'Equipo disponible...' }}</option>
                <option v-for="u in stockAvailableUnits" :key="u.id" :value="u.id">{{ u.serial_number || u.mac_address }}</option>
              </select>
              <button
                type="button"
                class="btn-ghost whitespace-nowrap"
                :disabled="!stockUnitId || equipoTabSaving"
                @click="handleAssignStockUnitToContract"
              >
                Asignar
              </button>
            </div>
            <p v-if="stockProductId && !loadingStockUnits && !stockAvailableUnits.length" class="text-xs text-amber-700 mt-1">
              No hay unidades de este modelo disponibles en bodega.
            </p>
          </div>
        </template>
        </template>

</div>
      </div>
      </ClientSectionCard>
      </div>

      <!-- ---- Ubicación ---- -->
      <div v-if="activeTab === 'ubicacion'">
      <ClientSectionCard title="Ubicación, zona y NAP" subtitle="Datos de instalación del servicio seleccionado">
      <div class="client-form-grid"><div class="client-form-group"><h4>Dirección y coordenadas</h4>
        <p class="text-xs text-slate-500 mb-3">
          Ubicación de ESTA instalación — si el cliente tiene más de un servicio, cada uno tiene su propia dirección/GPS.
        </p>
        <div class="mb-3">
          <label for="service-installation_address" class="block text-xs text-slate-600 mb-1">Dirección</label>
          <input id="service-installation_address" v-model="contractForm.installation_address" class="field-input" placeholder="Calle, número, sector" />
        </div>
        <div class="mb-3">
          <label for="service-installation_reference" class="block text-xs text-slate-600 mb-1">Referencia</label>
          <input id="service-installation_reference" v-model="contractForm.installation_reference" class="field-input" placeholder="Ej. casa azul, portón negro" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-2">
          <div>
            <label for="service-latitude" class="block text-xs text-slate-600 mb-1">Latitud</label>
            <input id="service-latitude" v-model.number="contractForm.latitude" type="number" step="any" class="field-input" />
          </div>
          <div>
            <label for="service-longitude" class="block text-xs text-slate-600 mb-1">Longitud</label>
            <input id="service-longitude" v-model.number="contractForm.longitude" type="number" step="any" class="field-input" />
          </div>
        </div>
        <a
          v-if="contractForm.latitude && contractForm.longitude"
          :href="`https://www.google.com/maps?q=${contractForm.latitude},${contractForm.longitude}`"
          target="_blank"
          rel="noopener"
          class="text-xs text-sky-700 hover:underline mb-4 inline-block"
        >
          Ver en Google Maps
        </a>

        </div><div class="client-form-group"><h4>Zona y asignación NAP</h4><div class="grid gap-3 mb-3">
          <div>
            <div class="flex items-center justify-between mb-1">
              <label for="service-zone_id" class="block text-xs text-slate-600">Zona</label>
              <button type="button" class="text-xs text-sky-700 hover:text-sky-700" @click="showNewZone = !showNewZone">
                {{ showNewZone ? 'Cancelar' : '+ Nueva zona' }}
              </button>
            </div>
            <select id="service-zone_id" v-if="!showNewZone" v-model="contractForm.zone_id" class="field-input" @change="onZoneChange">
              <option value="">Sin asignar</option>
              <option v-for="z in catalogs.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
            </select>
            <p
              v-if="selectedZoneCount !== null"
              class="text-xs mt-1"
              :class="selectedZoneCount >= ZONE_CLIENT_LIMIT ? 'text-red-600' : selectedZoneCount >= ZONE_CLIENT_LIMIT * 0.9 ? 'text-amber-600' : 'text-slate-400'"
            >
              {{ selectedZoneCount }} / {{ ZONE_CLIENT_LIMIT }} servicios en esa zona
              <span v-if="selectedZoneCount >= ZONE_CLIENT_LIMIT">— límite alcanzado</span>
            </p>
            <div v-if="showNewZone" class="flex gap-2 mt-1">
              <input
                aria-label="Nombre de la nueva zona" v-model="newZoneName"
                placeholder="Nombre de la zona"
                class="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                @keydown.enter.prevent="handleCreateZone"
              />
              <button
                type="button"
                :disabled="savingZone || !newZoneName.trim()"
                class="px-3 py-2 rounded-lg bg-sky-500 text-slate-950 text-sm font-semibold disabled:opacity-60"
                @click="handleCreateZone"
              >
                {{ savingZone ? '...' : 'Agregar' }}
              </button>
            </div>
          </div>
          <div>
            <label for="service-nap" class="block text-xs text-slate-600 mb-1">Caja NAP</label>
            <select id="service-nap" v-model="napId" class="field-input" :disabled="!contractForm.zone_id">
              <option value="">Sin asignar</option>
              <option v-for="n in napOptions" :key="n.id" :value="n.id">
                {{ n.name }} — {{ n.used }}/{{ n.capacity }}{{ n.used >= n.capacity ? ' (LLENA)' : '' }}
              </option>
            </select>
            <p v-if="!contractForm.zone_id" class="text-xs text-slate-400 mt-1">Elige primero una zona para ver sus cajas NAP.</p>
            <p v-else-if="!napOptions.length" class="text-xs text-slate-400 mt-1">Esa zona no tiene cajas NAP asignadas (ver /mapa/red).</p>
            <p v-if="currentNapMismatch" class="text-xs text-amber-700 mt-1">
              Sigue asignado a "{{ currentNapMismatch.name }}", que ya no pertenece a esta zona.
            </p>
          </div>
        </div>
        <p v-if="zoneNapError" class="text-sm text-red-600 mb-3">{{ zoneNapError }}</p>
      </div></div>
      </ClientSectionCard>
      </div>


      <!-- ---- Facturación: Resumen financiero (Fase 29) ---- -->
      <div v-if="activeTab === 'facturacion'">
      <ClientSectionCard v-if="contract && client" title="Resumen financiero del contrato">
        <ContractFinanceSummary :contract="contract" :invoices="invoices" :loading-invoices="loadingInvoices" :invoices-error="invoicesError" :saldo-a-favor="client.saldo_a_favor" @changed="loadInvoices" />
      </ClientSectionCard>

      <!-- ---- Facturación: Descuentos ---- -->
      <ClientSectionCard title="Descuentos">
      <div class="client-discounts-layout">
      <div class="client-discounts-list">
        <h4>Próxima factura</h4>
        <p v-if="loadingContractDiscounts" class="text-sm text-slate-500 mb-2">Cargando...</p>
        <p v-else-if="contractDiscountsError" class="text-sm text-red-700 mb-2" role="alert">{{ contractDiscountsError }} <button type="button" class="client-link" @click="loadContractDiscounts">Reintentar</button></p>
        <p v-else-if="!contractApplicableDiscounts.length" class="text-sm text-slate-500 mb-2">Sin descuentos pendientes.</p>
        <div v-for="d in contractApplicableDiscounts" :key="d.id" class="text-sm border border-slate-200 rounded-lg px-3 py-2 mb-2">
          <div class="flex items-center justify-between">
            <span>{{ d.motivo }}</span>
            <span class="font-mono">S/ {{ Number(d.monto).toFixed(2) }}</span>
          </div>
          <span class="text-[11px] text-slate-500">{{ d.contract_id ? 'Solo esta línea' : 'Todo el cliente' }}</span>
        </div>
      </div>

        <div v-if="canApplyAveria" class="client-discount-entry">
          <h4>Nuevo descuento para esta línea</h4>
          <div class="client-discount-fields">
            <div><label for="contract-discount-amount">Importe</label><div class="client-money-input"><span aria-hidden="true">S/</span><input id="contract-discount-amount" aria-label="Monto del descuento de este contrato" v-model.number="contractAveriaForm.monto" type="number" step="0.01" min="0.01" placeholder="0.00" class="field-input" /></div></div>
            <div><label for="contract-discount-reason">Motivo</label><input id="contract-discount-reason" aria-label="Motivo del descuento de este contrato" v-model="contractAveriaForm.motivo" placeholder="Ej. avería de fibra" class="field-input" /></div>
            <button
              type="button"
              class="btn-primary client-compact-action"
              :disabled="contractAveriaSaving || contractAveriaForm.monto <= 0 || !contractAveriaForm.motivo.trim()"
              @click="handleContractAveriaSubmit"
            >
              {{ contractAveriaSaving ? 'Guardando...' : 'Aplicar' }}
            </button>
          </div>
          <p v-if="contractAveriaError" class="text-sm text-red-600" role="alert">{{ contractAveriaError }}</p>
          <p class="text-xs text-slate-500 mt-1">Solo afecta las facturas de esta línea, no las demás del cliente.</p>
        </div>
      </div>
      </ClientSectionCard>

      <!-- ---- Facturación: Facturas ---- -->
      <ClientSectionCard title="Facturas" class="client-invoices-section">
        <template #actions>
          <div class="client-invoice-actions">
            <button v-if="canRegisterAdvancePayment" type="button" class="client-invoice-action client-invoice-action-secondary" @click="openAdvanceModal">
              <ClientActionIcon name="advance" />
              Pago adelantado (3+1)
            </button>
            <router-link to="/facturacion" class="client-invoice-action client-invoice-action-primary"><ClientActionIcon name="receipt" />Nueva factura</router-link>
          </div>
        </template>
        <p v-if="loadingInvoices" class="text-slate-500 text-sm">Cargando...</p>
        <p v-else-if="invoicesError" class="text-red-700 text-sm" role="alert">{{ invoicesError }} <button type="button" class="client-link" @click="loadInvoices">Reintentar</button></p>
        <p v-else-if="!invoices.length" class="text-slate-500 text-sm">Esta línea aun no tiene facturas.</p>
        <div v-else class="table-shell">
          <table class="w-full text-sm min-w-[560px]">
            <thead class="bg-slate-100 text-slate-600 text-xs uppercase">
              <tr>
                <th class="text-left px-4 py-3">Factura</th>
                <th class="text-left px-4 py-3">Periodo</th>
                <th class="text-left px-4 py-3">Monto</th>
                <th class="text-left px-4 py-3">Vence</th>
                <th class="text-left px-4 py-3">Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="inv in invoices" :key="inv.id" class="border-t border-slate-200 hover:bg-slate-50 cursor-pointer" @click="router.push('/facturacion')">
                <td class="px-4 py-3 font-mono text-xs">{{ inv.invoice_number }}</td>
                <td class="px-4 py-3 text-slate-600 text-xs">{{ formatDateLima(inv.period_start) }} → {{ formatDateLima(inv.period_end) }}</td>
                <td class="px-4 py-3">S/ {{ Number(inv.amount).toFixed(2) }}</td>
                <td class="px-4 py-3 text-slate-600">{{ formatDateLima(inv.due_date) }}</td>
                <td class="px-4 py-3">
                  <span class="badge" :class="INVOICE_STATUS_CLASS[inv.status]">{{ INVOICE_STATUS_LABEL[inv.status] }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </ClientSectionCard>
      </div>

      <!-- ---- Fotos ---- -->
      <div v-if="activeTab === 'fotos'">
      <ClientSectionCard title="Fotos de instalación">
        <p v-if="photoError" class="mb-3 text-sm text-red-600">{{ photoError }}</p>
        <div class="client-gallery">
          <div v-for="cat in PHOTO_CATEGORIES" :key="cat.value" class="surface p-4">
            <div class="text-slate-500 text-xs mb-2">{{ cat.label }}</div>
            <button
              v-if="photos[cat.value]?.url"
              type="button"
              class="block w-full"
              @click="
                openLightbox(
                  PHOTO_CATEGORIES.filter((c) => photos[c.value]?.url).map((c) => ({ id: c.value, url: photos[c.value]!.url!, label: c.label })),
                  cat.value,
                )
              "
            >
              <img :alt="cat.label" :src="photos[cat.value]!.url!" class="w-full h-32 object-cover rounded-lg mb-2" />
            </button>
            <label
              v-else
              class="w-full h-32 rounded-lg border-2 border-dashed border-slate-300 flex flex-col items-center justify-center gap-1 text-xs text-slate-400 mb-2 cursor-pointer transition-colors hover:border-sky-400 hover:bg-sky-50/50 hover:text-sky-700"
              :class="{ 'opacity-60 pointer-events-none': uploadingCategory === cat.value }"
            >
              <span class="text-2xl"></span>
              <span>{{ uploadingCategory === cat.value ? 'Subiendo...' : 'Sin foto' }}</span>
              <input type="file" accept="image/*" :aria-label="'Subir foto: ' + cat.label" class="hidden" @change="handlePhotoChange(cat.value, $event)" />
            </label>
            <div class="flex gap-2">
              <label
                class="flex-1 text-center px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs cursor-pointer"
                :class="{ 'opacity-60 pointer-events-none': uploadingCategory === cat.value }"
              >
                {{ uploadingCategory === cat.value ? 'Subiendo...' : photos[cat.value] ? 'Reemplazar' : 'Subir foto' }}
                <input type="file" accept="image/*" :aria-label="'Subir o reemplazar foto: ' + cat.label" class="hidden" @change="handlePhotoChange(cat.value, $event)" />
              </label>
              <button
                v-if="photos[cat.value]"
                class="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-red-500/20 text-red-600 text-xs"
                @click="handleDeletePhoto(cat.value)"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      </ClientSectionCard>

      <ClientSectionCard title="Fotos de serie de equipos" class="client-equipment-photos-section">
        <p class="text-xs text-slate-500 mb-3">Una foto por cada equipo de este servicio (módem, TV Box, mesh...).</p>
        <p v-if="equipmentPhotoError" class="mb-3 text-sm text-red-600">{{ equipmentPhotoError }}</p>
        <p v-if="loadingEquipmentPhotos" class="text-sm text-slate-500">Cargando...</p>
        <div v-else class="client-gallery mb-4">
          <div v-for="p in equipmentPhotos" :key="p.id" class="surface p-3">
            <button
              type="button"
              class="block w-full"
              @click="
                openLightbox(
                  equipmentPhotos.map((ep) => ({ id: ep.id, url: ep.url ?? '', label: EQUIPMENT_TYPE_LABEL[ep.equipment_type] })),
                  p.id,
                )
              "
            >
              <img :alt="EQUIPMENT_TYPE_LABEL[p.equipment_type]" :src="p.url ?? undefined" class="w-full h-24 object-cover rounded-lg mb-2" />
            </button>
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-slate-600">{{ EQUIPMENT_TYPE_LABEL[p.equipment_type] }}</span>
              <button
                type="button"
                class="text-xs text-red-600 hover:text-red-700"
                :disabled="deletingEquipmentId === p.id"
                @click="handleDeleteEquipmentPhoto(p)"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
        <div class="client-equipment-photo-controls">
          <div class="client-equipment-photo-type"><label for="equipment-photo-type">Tipo de equipo</label><select id="equipment-photo-type" aria-label="Tipo de equipo de la foto" v-model="newEquipmentType" class="field-input">
            <option v-for="opt in EQUIPMENT_TYPE_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select></div>
          <label class="client-equipment-photo-upload client-invoice-action client-invoice-action-secondary" :class="{ 'is-uploading': uploadingEquipmentType }">
            <ClientActionIcon name="camera" />{{ uploadingEquipmentType ? 'Subiendo...' : 'Agregar foto de equipo' }}
            <input type="file" accept="image/*" aria-label="Agregar foto de equipo" :disabled="!!uploadingEquipmentType" @change="handleAddEquipmentPhoto" />
          </label>
        </div>
      </ClientSectionCard>
      </div>

      <!-- ---- Soporte ---- -->
      <div v-if="activeTab === 'soporte'">
      <ClientSectionCard title="Tickets de soporte">
        <template #actions>
          <router-link
            v-if="canCreateTickets"
            :to="`/soporte?client_id=${clientId}&contract_id=${contractId}`"
            class="client-invoice-action client-invoice-action-primary"
          >
            <ClientActionIcon name="ticket" />Nuevo ticket
          </router-link>
        </template>
        <p v-if="loadingTickets" class="text-slate-500 text-sm">Cargando...</p>
        <p v-else-if="!tickets.length" class="text-slate-500 text-sm">Sin tickets registrados para este servicio.</p>
        <div v-else class="client-tickets"><router-link v-for="t in tickets" :key="t.id" :to="`/soporte/${t.id}`" class="client-ticket"><div><small>{{ t.ticket_number }} · {{ formatDateLima(t.created_at) }}</small><strong>{{ t.title }}</strong><small>Ver ticket →</small></div><span class="badge" :class="TICKET_STATUS_CLASS[t.status]">{{ TICKET_STATUS_LABEL[t.status] }}</span></router-link></div>
      </ClientSectionCard>
      </div>
      </section>
    </template>

    <Teleport to="body">
      <div v-if="showIptvModal" class="modal-overlay">
        <div class="w-full max-w-md modal-panel max-h-[90vh] overflow-y-auto">
          <h2 class="text-lg font-semibold mb-1">IPTV (XUI)</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">{{ contract?.contract_number }}</p>

          <p v-if="iptvError" class="text-sm text-red-600 mb-3">{{ iptvError }}</p>

          <template v-if="contract?.xui_line_id">
            <p v-if="iptvLoadingDetail" class="text-sm text-slate-500 mb-3">Consultando XUI...</p>
            <div v-else-if="iptvDetail" class="mb-4 text-sm space-y-1">
              <p><span class="text-slate-500">Usuario:</span> <span class="font-mono">{{ iptvDetail.username }}</span></p>
              <p><span class="text-slate-500">Password:</span> <span class="font-mono">{{ iptvDetail.password }}</span></p>
              <p><span class="text-slate-500">Estado:</span> {{ iptvDetail.status || '—' }}</p>
              <p><span class="text-slate-500">Conexiones max:</span> {{ iptvDetail.maxConnections || '—' }}</p>
              <p><span class="text-slate-500">Vencimiento:</span> {{ iptvDetail.expiration ? formatDateLima(iptvDetail.expiration) : 'Sin vencimiento' }}</p>
              <p><span class="text-slate-500">Ultima conexion:</span> {{ formatDateLima(iptvDetail.lastConnection) }}</p>
            </div>
            <p v-else class="text-sm text-amber-600 mb-3">No se pudo cargar el detalle de la linea.</p>

            <div class="flex flex-wrap gap-2 mb-4">
              <button type="button" class="btn-ghost text-xs" :disabled="iptvSaving" @click="handleIptvAction('disable')">Suspender</button>
              <button type="button" class="btn-ghost text-xs" :disabled="iptvSaving" @click="handleIptvAction('enable')">Reactivar</button>
              <button type="button" class="btn-ghost text-xs" :disabled="iptvSaving" @click="handleIptvAction('kill')">Matar conexiones</button>
            </div>

            <form class="mb-4 border-t border-slate-200 pt-3 space-y-2" @submit.prevent="handleIptvSave">
              <label class="block text-xs text-slate-600 mb-1">Editar linea</label>
              <div>
                <label class="block text-xs text-slate-500 mb-1">Usuario</label>
                <input v-model="iptvEditForm.username" class="field-input" />
              </div>
              <div>
                <label class="block text-xs text-slate-500 mb-1">Password</label>
                <input v-model="iptvEditForm.password" class="field-input" />
              </div>
              <div>
                <label class="block text-xs text-slate-500 mb-1">Conexiones simultaneas</label>
                <input v-model="iptvEditForm.maxConnections" type="number" min="1" class="field-input" />
              </div>
              <div>
                <label class="block text-xs text-slate-500 mb-1">Bouquets (canales)</label>
                <p v-if="iptvBouquetsLoading" class="text-xs text-slate-500">Cargando bouquets...</p>
                <p v-else-if="!iptvBouquets.length" class="text-xs text-amber-700">No hay bouquets configurados en XUI.</p>
                <div v-else class="space-y-1 border border-slate-200 rounded p-2">
                  <label v-for="bq in iptvBouquets" :key="bq.id" class="flex items-center gap-2 text-xs">
                    <input type="checkbox" :checked="iptvEditForm.bouquetIds.includes(bq.id)" @change="toggleIptvEditBouquet(bq.id)" />
                    {{ bq.name }} <span class="text-slate-400">({{ bq.streamCount }} canales)</span>
                  </label>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <input id="iptv-no-expire" v-model="iptvEditForm.noExpire" type="checkbox" />
                <label for="iptv-no-expire" class="text-xs text-slate-600">Sin vencimiento</label>
              </div>
              <input v-if="!iptvEditForm.noExpire" v-model="iptvEditForm.expDate" type="text" placeholder="YYYY-MM-DD HH:MM:SS" class="field-input" />
              <button type="submit" :disabled="iptvSaving" class="btn-primary text-xs w-full">
                {{ iptvSaving ? 'Guardando...' : 'Guardar cambios' }}
              </button>
            </form>

            <button type="button" class="text-xs text-red-600 hover:underline" @click="handleIptvUnlink">Desvincular del contrato</button>
          </template>

          <template v-else>
            <div class="mb-4">
              <label class="block text-xs text-slate-600 mb-1">Buscar linea existente por usuario</label>
              <div class="flex gap-2">
                <input v-model="iptvSearchQuery" class="field-input" placeholder="usuario XUI" @keyup.enter="handleIptvSearch" />
                <button type="button" class="btn-ghost text-xs whitespace-nowrap" :disabled="iptvSearching" @click="handleIptvSearch">
                  {{ iptvSearching ? 'Buscando...' : 'Buscar' }}
                </button>
              </div>
              <ul v-if="iptvSearchResults.length" class="mt-2 divide-y divide-slate-200 border border-slate-200 rounded">
                <li v-for="line in iptvSearchResults" :key="line.id" class="flex items-center justify-between px-2 py-1.5 text-xs">
                  <span class="font-mono">{{ line.username }} <span class="text-slate-400">({{ line.owner }})</span></span>
                  <button type="button" class="text-sky-600 hover:underline" :disabled="iptvSaving" @click="handleIptvLink(line)">Vincular</button>
                </li>
              </ul>
            </div>

            <div class="border-t border-slate-200 pt-3">
              <p class="text-xs text-slate-600 mb-2">O crear una linea nueva</p>
              <form class="space-y-2" @submit.prevent="handleIptvCreate">
                <input v-model="iptvCreateForm.username" class="field-input" placeholder="Usuario (vacio = autogenerar)" />
                <input v-model="iptvCreateForm.password" class="field-input" placeholder="Password (vacio = autogenerar)" />
                <input v-model="iptvCreateForm.maxConnections" type="number" min="1" class="field-input" placeholder="Conexiones simultaneas" />
                <div class="flex items-center gap-2">
                  <input id="iptv-create-no-expire" v-model="iptvCreateForm.noExpire" type="checkbox" />
                  <label for="iptv-create-no-expire" class="text-xs text-slate-600">Sin vencimiento</label>
                </div>
                <input v-if="!iptvCreateForm.noExpire" v-model="iptvCreateForm.expDate" type="text" placeholder="YYYY-MM-DD HH:MM:SS" class="field-input" />
                <div>
                  <label class="block text-xs text-slate-600 mb-1">Bouquets (canales a asignar)</label>
                  <p v-if="iptvBouquetsLoading" class="text-xs text-slate-500">Cargando bouquets...</p>
                  <p v-else-if="!iptvBouquets.length" class="text-xs text-amber-700">No hay bouquets configurados en XUI.</p>
                  <div v-else class="space-y-1 border border-slate-200 rounded p-2">
                    <label v-for="bq in iptvBouquets" :key="bq.id" class="flex items-center gap-2 text-xs">
                      <input type="checkbox" :checked="iptvSelectedBouquets.includes(bq.id)" @change="toggleIptvBouquet(bq.id)" />
                      {{ bq.name }} <span class="text-slate-400">({{ bq.streamCount }} canales)</span>
                    </label>
                  </div>
                </div>
                <button type="submit" :disabled="iptvSaving" class="btn-primary text-xs w-full">
                  {{ iptvSaving ? 'Creando...' : 'Crear linea' }}
                </button>
              </form>
            </div>
          </template>

          <div class="flex justify-end mt-4">
            <button type="button" class="btn-ghost" @click="showIptvModal = false">Cerrar</button>
          </div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showOntPlanModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleSaveOntPlan">
          <h2 class="text-lg font-semibold mb-1">Cambiar plan</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">ONT {{ ontPlanTarget?.serial }}</p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Plan comercial</label>
            <select v-model="ontPlanValue" required class="field-input">
              <option value="" disabled>Selecciona un plan</option>
              <option v-for="p in plansWithOltProfile" :key="p.id" :value="p.id">
                {{ p.name }} — ↓{{ p.download_speed }}/↑{{ p.upload_speed }} Mbps
              </option>
            </select>
            <p v-if="!plansWithOltProfile.length" class="text-xs text-amber-700 mt-1">
              Ningun plan tiene perfiles OLT configurados todavia (ver seccion Planes → Perfiles de ancho de banda).
            </p>
            <p class="text-xs text-slate-500 mt-1">
              Aplica de inmediato el ancho de banda real en la OLT (perfiles tcont/traffic del plan elegido).
            </p>
          </div>

          <p v-if="ontPlanError" class="text-sm text-red-600 mb-3">{{ ontPlanError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showOntPlanModal = false">Cancelar</button>
            <button type="submit" :disabled="savingOntPlan || !plansWithOltProfile.length" class="btn-primary">
              {{ savingOntPlan ? 'Aplicando...' : 'Aplicar plan' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showReturnModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleReturn">
          <h2 class="text-lg font-semibold mb-1">Registrar avería / mantenimiento</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">{{ returnUnitTarget?.serial_number || returnUnitTarget?.mac_address }}</p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Condición del equipo</label>
            <select v-model="returnForm.condition" class="field-input">
              <option value="damaged">Dañado</option>
              <option value="in_repair">Enviar a reparación</option>
              <option value="in_stock">Buen estado (retorno directo a bodega)</option>
            </select>
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Motivo</label>
            <input v-model="returnForm.reason" class="field-input" placeholder="ej. Falla de hardware, upgrade de equipo..." />
          </div>

          <p v-if="returnError" class="text-sm text-red-600 mb-3">{{ returnError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showReturnModal = false">Cancelar</button>
            <button type="submit" :disabled="returnSaving" class="btn-primary">
              {{ returnSaving ? 'Guardando...' : 'Registrar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showCancelUnfulfilledModal && contract" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleCancelUnfulfilled">
          <h2 class="text-lg font-semibold mb-1">Cancelar contratación no instalada</h2>
          <p class="text-sm text-slate-600 mb-3">
            Línea <span class="font-mono font-medium">{{ contract.contract_number }}</span> —
            solo para una contratación que nunca llegó a recibir servicio. Si el cliente ya fue
            instalado, usa en vez de esto el cambio de estado a Cancelado desde la pestaña Datos.
          </p>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Motivo de la cancelación (obligatorio)</label>
            <textarea
              v-model="cancelUnfulfilledReason"
              class="field-input"
              rows="3"
              placeholder="ej. Rechazó la instalación cuando llegó el técnico"
            ></textarea>
          </div>

          <p v-if="cancelUnfulfilledError" class="text-sm text-red-600 mb-3">{{ cancelUnfulfilledError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showCancelUnfulfilledModal = false">Cancelar</button>
            <button type="submit" :disabled="cancelUnfulfilledSaving || cancelUnfulfilledReason.trim().length < 5" class="btn-primary">
              {{ cancelUnfulfilledSaving ? 'Guardando...' : 'Confirmar cancelación' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <RecoveryModal
      v-if="showRecoveryModal && recoveryUnitTarget"
      :unit="recoveryUnitTarget"
      :technicians="technicians"
      @close="showRecoveryModal = false"
      @confirm="handleRecoveryConfirm"
    />

    <Teleport to="body">
      <div v-if="showAddUnitModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleAddUnit">
          <h2 class="text-lg font-semibold mb-3">Agregar equipo</h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Modelo</label>
            <select v-model="addUnitForm.product_id" class="field-input">
              <option value="" disabled>Selecciona un modelo</option>
              <option v-for="p in addUnitProductOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </div>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Número de serie</label>
            <input v-model="addUnitForm.serial_number" class="field-input" placeholder="ej. ZTEGC1234567" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Dirección MAC</label>
            <input v-model="addUnitForm.mac_address" class="field-input" placeholder="ej. AA:BB:CC:DD:EE:FF" />
          </div>

          <p v-if="addUnitError" class="text-sm text-red-600 mb-3">{{ addUnitError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showAddUnitModal = false">Cancelar</button>
            <button type="submit" :disabled="addUnitSaving" class="btn-primary">
              {{ addUnitSaving ? 'Guardando...' : 'Agregar y asignar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showAdvanceModal" class="modal-overlay" @click.self="showAdvanceModal = false">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleAdvanceSubmit">
          <h2 class="text-lg font-semibold mb-1">Pago adelantado (3+1)</h2>
          <p class="text-xs text-slate-500 mb-4">Paga 3 mensualidades y la 4ta se genera gratis.</p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Monto total recibido (S/)</label>
            <input v-model.number="advanceForm.montoTotal" type="number" step="0.01" min="0" required class="field-input" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Método de pago</label>
            <input v-model="advanceForm.paymentMethod" placeholder="ej. Efectivo, transferencia..." class="field-input" />
          </div>

          <p v-if="advanceError" class="text-sm text-red-600 mb-3">{{ advanceError }}</p>
          <p v-if="advanceResult !== null" class="text-sm text-green-600 mb-3">
            Listo: se generaron {{ advanceResult }} facturas (3 pagadas + el 4to mes gratis).
          </p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showAdvanceModal = false">
              {{ advanceResult !== null ? 'Cerrar' : 'Cancelar' }}
            </button>
            <button v-if="advanceResult === null" type="submit" :disabled="advanceSaving" class="btn-primary">
              {{ advanceSaving ? 'Registrando...' : 'Registrar pago' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <PhotoLightbox v-if="lightboxPhotos.length" :photos="lightboxPhotos" :start-index="lightboxIndex" @close="lightboxPhotos = []" />
  </component>
</template>
