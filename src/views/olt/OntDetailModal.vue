<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useOltStore, type OltOnt, type OltDevice, type Tr069EnableStatusResult } from '@/stores/olt';
import { useAuthStore } from '@/stores/auth';
import { getErrorMessage } from '@/lib/errors';
import { runSignalRefresh } from '@/lib/signalRefreshFlow';
import { enforceOntEvidence } from '@/lib/ontTelemetryEvidence';
import { useOntEvidenceClock } from '@/composables/useOntEvidenceClock';
import { formatOntDate as formatDate, ontReadingAge, formatOntPower, ontRxTone, selectOntDetailReading } from '@/lib/ontDetailPresentation';
import OntDetailIcon from './OntDetailIcon.vue';
import { gponVendorFromSerial, isThirdPartyOnt } from '@/lib/gponVendorId';
import { deriveTr069EnableStatus, canManageTr069, shouldKeepPollingTr069, TR069_ENABLE_STATUS_LABEL, type Tr069EnableStatus } from '@/lib/tr069EnableStatus';

// Ficha sobre los datos ya cargados: abrirla no consulta la OLT ni GenieACS.
const props = defineProps<{
  ont: OltOnt;
  device: OltDevice;
  zoneName: string | null;
}>();

const emit = defineEmits<{ close: []; openTr069: [ont: OltOnt]; editZone: [ont: OltOnt]; link: [ont: OltOnt] }>();

const oltStore = useOltStore();
const auth = useAuthStore();
const now = useOntEvidenceClock();
const presented = computed(() => enforceOntEvidence(props.ont, now.value));
const signalReading = computed(() => selectOntDetailReading({
  rxPower: presented.value.rx_power, txPower: presented.value.tx_power, at: presented.value.telemetry?.signalReadAt,
}, props.ont.telemetry?.historical));
const stateReadAt = computed(() => props.ont.telemetry?.stateReadAt);
const stateLabel = computed(() => props.ont.admin_state === 'disable' ? 'Deshabilitada administrativamente' : STATUS_LABEL[presented.value.status]);
const stateTone = computed(() => props.ont.admin_state === 'disable' ? 'warning' : { online: 'healthy', offline: 'danger', unknown: 'muted' }[presented.value.status]);
const canViewClient = computed(() => ['SUPERADMIN', 'ADMIN', 'SOPORTE', 'FACTURACION'].includes(auth.role ?? ''));
const linkedClient = computed(() => props.ont.client_id && props.ont.clients?.id === props.ont.client_id ? props.ont.clients : null);
const linkedContract = computed(() => props.ont.contract_id && props.ont.service_contracts?.id === props.ont.contract_id ? props.ont.service_contracts : null);

// Foco contenido en el diálogo, Escape y regreso al disparador del listado.
const panel = ref<HTMLElement | null>(null);
const confirmPanel = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';
function handleDialogKey(event: KeyboardEvent) {
  const activePanel = showEnableConfirm.value ? confirmPanel.value : panel.value;
  if (!activePanel) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (showEnableConfirm.value) showEnableConfirm.value = false;
    else emit('close');
    return;
  }
  if (event.key !== 'Tab') return;
  const targets = [...activePanel.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), summary, [tabindex="0"]')]
    .filter(el => el.getClientRects().length > 0);
  const first = targets[0];
  const last = targets.at(-1);
  if (!first || !last) { event.preventDefault(); activePanel.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === activePanel || !activePanel.contains(document.activeElement))) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !activePanel.contains(document.activeElement))) {
    event.preventDefault(); first.focus();
  }
}
const signalLoading = ref(false);
const signalError = ref<string | null>(null);

// ---- Habilitacion GUIADA de TR-069 (boton individual, 2026-10-27) ----
// Solo ADMIN/SUPERADMIN ven el boton — el backend (POST .../tr069/enable-guided,
// requireRole(...TR069_ENABLE_ROLES)) es quien realmente lo exige; esto es
// solo para no mostrar una accion que de todas formas el servidor rechazaria.
const canEnableTr069Guided = computed(() => ['SUPERADMIN', 'ADMIN'].includes(auth.role ?? ''));
// Vincular a cliente/contrato es una decision administrativa sensible —
// misma restriccion que importar (2026-11-03, ver olt.ts ONT_IMPORT_ROLES).
// El backend (POST .../link) vuelve a exigirlo; esto es solo para no
// mostrar una accion que el servidor rechazaria.
const canLinkOnt = computed(() => ['SUPERADMIN', 'ADMIN'].includes(auth.role ?? ''));

const detectedVendor = computed(() => gponVendorFromSerial(props.ont.serial));
const thirdPartyVendor = computed(() => isThirdPartyOnt(detectedVendor.value, props.device.brand));

const tr069Status = ref<Tr069EnableStatusResult | null>(null);
const tr069StatusLoading = ref(false);
const tr069StatusError = ref<string | null>(null);
const tr069Enabling = ref(false);
const tr069EnableError = ref<string | null>(null);
const showEnableConfirm = ref(false);
watch(() => showEnableConfirm.value, async open => {
  await nextTick();
  if (open) confirmPanel.value?.focus();
  else panel.value?.querySelector<HTMLElement>('[data-enable-tr069]')?.focus();
});


let tr069PollTimer: ReturnType<typeof setTimeout> | null = null;
let tr069PollAttempts = 0;
const TR069_POLL_MAX_ATTEMPTS = 12; // ~3 min a 15s por intento — suficiente para un primer Inform real, sin sondear para siempre.
const TR069_POLL_INTERVAL_MS = 15000;

const tr069EnableStatus = computed<Tr069EnableStatus>(() =>
  deriveTr069EnableStatus({
    tr069Enabled: props.ont.tr069_enabled,
    requestInFlight: tr069Enabling.value || (tr069Status.value?.requestInFlight ?? false),
    lastError: tr069EnableError.value,
    matchedDevice: tr069Status.value?.matchedDevice ?? null,
    enabledAt: props.ont.tr069_enabled_at ?? null,
    nowMs: now.value,
  }),
);

async function refreshTr069Status() {
  if (tr069StatusLoading.value) return;
  tr069StatusLoading.value = true;
  tr069StatusError.value = null;
  try {
    tr069Status.value = await oltStore.fetchTr069EnableStatus(props.device.id, props.ont.id);
  } catch (e) {
    tr069StatusError.value = getErrorMessage(e, 'No se pudo comprobar TR-069');
  } finally {
    tr069StatusLoading.value = false;
  }
}

function stopTr069Poll() {
  if (tr069PollTimer) clearTimeout(tr069PollTimer);
  tr069PollTimer = null;
}

function scheduleTr069Poll() {
  stopTr069Poll();
  if (tr069PollAttempts >= TR069_POLL_MAX_ATTEMPTS) return;
  tr069PollTimer = setTimeout(async () => {
    tr069PollAttempts += 1;
    await refreshTr069Status();
    if (shouldKeepPollingTr069(tr069EnableStatus.value)) scheduleTr069Poll();
  }, TR069_POLL_INTERVAL_MS);
}

async function confirmEnableTr069Guided() {
  showEnableConfirm.value = false;
  tr069Enabling.value = true;
  tr069EnableError.value = null;
  try {
    await oltStore.enableTr069Guided(props.device.id, props.ont.id);
    tr069PollAttempts = 0;
    await refreshTr069Status();
    scheduleTr069Poll();
  } catch (e) {
    tr069EnableError.value = getErrorMessage(e, 'Error al habilitar TR-069 en la OLT');
  } finally {
    tr069Enabling.value = false;
  }
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', handleDialogKey, true);
  panel.value?.focus();
});
onBeforeUnmount(() => {
  stopTr069Poll();
  document.removeEventListener('keydown', handleDialogKey, true);
  document.body.style.overflow = previousOverflow;
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
});

// ---- WAN/PPPoE por OMCI (Fase 75/76) — ver zteCommands.ts
// configureWanPppoeCommands. "Autorizar ONU" ya lo hace solo cuando tiene la
// clave en texto plano (credencial nueva, o existente si el tecnico la
// escribio ahi); este boton manual queda para el resto de los casos (ej.
// secreto existente sin clave a mano, o si el paso automatico fallo). No
// persiste username/password en ningun lado. ----
const wanPppoeOpen = ref(false);
const wanPppoeForm = ref({ username: '', password: '', vlanProfile: '' });
const wanPppoeSaving = ref(false);
const wanPppoeError = ref<string | null>(null);
const wanPppoeOk = ref(false);

const configOpen = ref(false);
const configLoading = ref(false);
const configError = ref<string | null>(null);
const configText = ref<string | null>(null);

const interfaceRef = computed(
  () => `gpon-onu_${props.ont.frame}/${props.ont.slot}/${props.ont.port}:${props.ont.ont_id}`,
);

const profileLabel = computed(() => {
  const { tcont_profile, traffic_profile } = props.ont;
  if (!tcont_profile && !traffic_profile) return 'Sin perfil registrado';
  return `${tcont_profile || '—'} / ${traffic_profile || '—'}`;
});

const clientName = computed(() => {
  const c = linkedClient.value;
  if (c) return `${c.first_name} ${c.last_name}`;
  return 'Pendiente de vincular';
});

const STATUS_LABEL: Record<OltOnt['status'], string> = { online: 'En línea', offline: 'Desconectada', unknown: 'No confirmado' };
const EVIDENCE_LABEL: Record<string, string> = { failed: 'Consulta fallida', absent: 'Serial no encontrado en la OLT', moved: 'Serial detectado en otra posición', conflict: 'La posición corresponde a otro serial', ambiguous: 'Identidad ambigua', unconfirmed: 'Pendiente de verificación', expired: 'Lectura vencida' };

async function refreshSignal() {
  if (signalLoading.value) return;
  signalLoading.value = true;
  signalError.value = null;
  // runSignalRefresh() usa el rx/tx que devuelve getSignal() para actualizar
  // esta ONU en memoria (sin red) y dispara el refresco del listado completo
  // EN SEGUNDO PLANO, sin esperarlo — asi "Consultando..." se libera apenas
  // termina la consulta de señal (que ya tiene su propio timeout), nunca
  // detras de una recarga de todo el listado (ver src/lib/signalRefreshFlow.ts).
  const result = await runSignalRefresh({
    getSignal: () => oltStore.getSignal(props.device.id, props.ont.id),
    patchOntSignal: (rx, tx) => oltStore.patchOntSignal(props.ont.id, rx, tx),
    refreshList: () => oltStore.fetchOnts(props.device.id),
  });
  if (!result.ok) signalError.value = result.error ?? 'Error al leer la señal óptica';
  signalLoading.value = false;
}

async function submitWanPppoe() {
  wanPppoeSaving.value = true;
  wanPppoeError.value = null;
  wanPppoeOk.value = false;
  try {
    await oltStore.configureWanPppoe(props.device.id, props.ont.id, { ...wanPppoeForm.value });
    await oltStore.fetchOnts(props.device.id);
    wanPppoeOk.value = true;
  } catch (e) {
    wanPppoeError.value = getErrorMessage(e, 'Error al configurar el WAN/PPPoE en la OLT');
  } finally {
    wanPppoeSaving.value = false;
  }
}

async function toggleConfig() {
  configOpen.value = !configOpen.value;
  if (configOpen.value && configText.value == null) {
    configLoading.value = true;
    configError.value = null;
    try {
      const res = await oltStore.fetchRunningConfig(props.device.id, props.ont.id);
      configText.value = res.raw || '(sin salida)';
    } catch (e) {
      configError.value = getErrorMessage(e, 'Error al leer la configuración de la OLT');
    } finally {
      configLoading.value = false;
    }
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay onu-overlay" @click.self="emit('close')">
      <div ref="panel" class="onu-panel" role="dialog" aria-modal="true" aria-labelledby="onu-title" tabindex="-1" :inert="showEnableConfirm">
        <div class="onu-topbar">
          <button class="onu-return" aria-label="Cerrar ficha ONU" @click="emit('close')"><OntDetailIcon name="back" />Volver a las ONUs</button>
          <button class="onu-close" aria-label="Cerrar" @click="emit('close')"><OntDetailIcon name="close" /></button>
        </div>
        <div class="onu-content">
          <section class="onu-card onu-operational" aria-label="Resumen operativo">
            <div class="onu-summary-top">
              <div class="onu-state-block">
                <span class="onu-state" :class="'tone-' + stateTone"><span class="onu-dot"></span>{{ stateLabel }}</span>
                <span class="onu-state-age" :title="stateReadAt ? formatDate(stateReadAt) + ' · Lima' : undefined">Estado: {{ ontReadingAge(stateReadAt, now) }}</span>
              </div>
              <div class="onu-signal-row" :aria-busy="signalLoading">
                <div class="onu-power"><span>Rx ONU</span><strong :class="'tone-' + ontRxTone(signalReading.rx)">{{ formatOntPower(signalReading.rx, 'Sin datos') }}</strong></div>
                <div class="onu-power"><span>Tx ONU</span><strong>{{ formatOntPower(signalReading.tx, 'Sin datos') }}</strong></div>
              </div>
              <div class="onu-reading-meta" :class="{ 'onu-history': signalReading.kind === 'saved' }">
                <strong>{{ signalReading.kind === 'saved' ? 'Última lectura guardada' : signalReading.kind === 'current' ? 'Señal consultada' : 'Sin datos de señal' }}</strong>
                <span v-if="signalReading.kind !== 'none'">{{ formatDate(signalReading.at) }}<template v-if="typeof signalReading.at === 'string' && Number.isFinite(Date.parse(signalReading.at))"> · Lima · {{ ontReadingAge(signalReading.at, now) }}</template></span>
                <span v-if="signalReading.kind === 'saved'" class="onu-notice">No es una medición actual.</span>
              </div>
            </div>
            <div class="onu-service-overview" aria-label="Cliente y perfil del servicio">
              <p><span>Cliente:</span> <strong>{{ clientName }}</strong></p>
              <p><span>Perfil:</span> {{ profileLabel }}</p>
            </div>
            <p v-if="presented.telemetry?.outcome !== 'valid'" class="onu-evidence-note">{{ EVIDENCE_LABEL[presented.telemetry?.outcome ?? 'unconfirmed'] || 'Pendiente de verificación' }}. Estado sin lectura vigente atribuible a este serial.<template v-if="ont.telemetry?.observedSerial"> Serial observado: {{ ont.telemetry.observedSerial }}.</template></p>
          </section>

          <section class="onu-card onu-hero" aria-label="Equipo y acciones">
            <header class="onu-header">
              <div class="onu-equipment-icon"><OntDetailIcon name="onu" /></div>
              <div class="onu-heading">
                <h2 id="onu-title">ONU {{ ont.serial }}</h2>
                <p>{{ ont.onu_type || 'Tipo no registrado' }} <span aria-hidden="true">·</span> {{ device.name }} <span aria-hidden="true">·</span> {{ ont.frame }}/{{ ont.slot }}/{{ ont.port }}:{{ ont.ont_id }}</p>
              </div>
            </header>
            <div class="onu-actions" aria-label="Acciones de la ONU">
              <button class="onu-button onu-button-primary" :disabled="signalLoading" @click="refreshSignal"><OntDetailIcon name="signal" />{{ signalLoading ? 'Consultando…' : 'Consultar señal' }}</button>
              <button class="onu-button onu-button-accent" @click="emit('editZone', ont)"><OntDetailIcon name="edit" />Editar información</button>
              <button class="onu-button" :aria-expanded="configOpen" aria-controls="onu-config" @click="toggleConfig"><OntDetailIcon name="config" />{{ configOpen ? 'Ocultar configuración' : 'Ver configuración' }}</button>
              <button v-if="ont.tr069_enabled" class="onu-button" :disabled="tr069StatusLoading" @click="refreshTr069Status"><OntDetailIcon name="check" />{{ tr069StatusLoading ? 'Comprobando…' : 'Comprobar TR-069' }}</button>
              <button v-if="canManageTr069(tr069EnableStatus)" class="onu-button" @click="emit('openTr069', ont)"><OntDetailIcon name="network" />Administrar TR-069</button>
              <button v-else-if="canEnableTr069Guided && (tr069EnableStatus === 'no_habilitado' || tr069EnableStatus === 'error')" class="onu-button" data-enable-tr069 @click="showEnableConfirm = true"><OntDetailIcon name="network" />Habilitar TR-069</button>
              <button v-else-if="tr069Enabling || (tr069Status && (tr069EnableStatus === 'habilitando' || tr069EnableStatus === 'esperando_conexion'))" class="onu-button" disabled>{{ TR069_ENABLE_STATUS_LABEL[tr069EnableStatus] }}</button>
              <button v-if="!ont.client_id && canLinkOnt" class="onu-button" @click="emit('link', ont)"><OntDetailIcon name="link" />Vincular a cliente</button>
            </div>
            <div class="onu-action-feedback" aria-live="polite">
              <p v-if="signalLoading" class="onu-caption" role="status">Consulta en curso. Espera el resultado antes de volver a consultar.</p>
              <p v-if="signalError" class="onu-error" role="alert">{{ signalError }}</p>
              <p v-if="tr069EnableError || tr069StatusError" class="onu-error" role="alert">{{ tr069EnableError || tr069StatusError }}</p>
            </div>
            <div class="onu-tr069-status">
              <span>TR-069</span>
              <span class="badge" :class="{
                conectado: 'bg-emerald-500/15 text-emerald-700', configurado: 'bg-sky-500/15 text-sky-700',
                esperando_conexion: 'bg-amber-500/15 text-amber-700', sin_comunicacion_reciente: 'bg-orange-500/15 text-orange-700',
                habilitando: 'bg-amber-500/15 text-amber-700', error: 'bg-red-500/15 text-red-600', no_habilitado: 'bg-slate-200 text-slate-600',
              }[tr069EnableStatus]">{{ ont.tr069_enabled && !tr069Status && !tr069Enabling && !tr069EnableError ? 'Habilitado · sin comprobar' : TR069_ENABLE_STATUS_LABEL[tr069EnableStatus] }}</span>
              <span v-if="ont.tr069_enabled && !tr069Status">Comunicación sin comprobar en esta ficha.</span>
              <span v-if="tr069Status?.matchedDevice?.last_seen_at">Último contacto: {{ formatDate(tr069Status.matchedDevice.last_seen_at) }} · Lima</span>
            </div>
          </section>

          <section v-if="configOpen" id="onu-config" class="onu-card onu-config-card" aria-label="Configuración de la ONU" :aria-busy="configLoading">
            <h3>Configuración de la ONU</h3>
            <p v-if="configLoading" role="status" class="onu-caption">Consultando configuración…</p>
            <p v-else-if="configError" class="onu-error" role="alert">{{ configError }}</p>
            <pre v-else class="onu-config">{{ configText }}</pre>
          </section>

          <section class="onu-card onu-details" aria-labelledby="onu-details-title">
            <h3 id="onu-details-title">Detalles de la ONU</h3>
            <p v-if="!linkedClient && ont.description" class="onu-caption">Descripción de la OLT, sin vínculo verificado: {{ ont.description }}</p>
            <dl class="onu-data">
              <div><dt>Dirección</dt><dd>{{ linkedClient?.address || ont.address_comment || 'Sin dirección registrada' }}</dd></div>
              <div><dt>Contacto</dt><dd>{{ linkedClient?.phone || ont.contact || 'Sin contacto registrado' }}</dd></div>
              <div><dt>Zona</dt><dd>{{ zoneName || 'Sin zona registrada' }}</dd></div>
              <div><dt>Splitter / puerto</dt><dd>{{ ont.splitter || 'Sin registrar' }}<template v-if="ont.splitter_port"> / {{ ont.splitter_port }}</template></dd></div>
              <div v-if="linkedContract"><dt>Contrato</dt><dd>{{ linkedContract.contract_number || 'Sin número registrado' }}</dd></div>
              <div v-if="linkedContract?.client_code"><dt>Código de cliente</dt><dd>{{ linkedContract.client_code }}</dd></div>
              <div><dt>VLAN</dt><dd>{{ ont.vlan ?? 'Sin registrar' }}</dd></div>
              <div><dt>Registrado · Lima</dt><dd>{{ formatDate(ont.created_at) }}</dd></div>
            </dl>
            <div v-if="linkedClient && canViewClient" class="onu-client-links">
              <RouterLink :to="{ name: 'cliente-detalle', params: { id: linkedClient.id } }" @click="emit('close')">Ver ficha del cliente <span aria-hidden="true">↗</span></RouterLink>
              <RouterLink v-if="linkedContract" :to="{ name: 'cliente-servicio-detalle', params: { id: linkedClient.id, contractId: linkedContract.id } }" @click="emit('close')">Ver contrato <span aria-hidden="true">↗</span></RouterLink>
            </div>
            <details class="onu-technical">
              <summary>Datos técnicos adicionales</summary>
              <dl class="onu-data">
                <div><dt>Interfaz GPON</dt><dd class="onu-mono">{{ interfaceRef }}</dd></div>
                <div><dt>Canal</dt><dd>GPON</dd></div>
                <div v-if="ont.tr069_enabled"><dt>ACS</dt><dd class="onu-mono">{{ ont.tr069_acs_url || 'Sin registrar' }}</dd></div>
              </dl>
            </details>
          </section>
          <div class="onu-advanced">
            <p class="onu-caption">Uso habitual: configurar WAN/PPPoE manualmente en la web de la ONT.</p>
            <button class="onu-advanced-toggle" :aria-expanded="wanPppoeOpen" aria-controls="onu-wan" @click="wanPppoeOpen = !wanPppoeOpen">{{ wanPppoeOpen ? 'Ocultar configuración avanzada' : 'Configurar WAN/PPPoE desde la OLT' }}</button>
            <div v-if="wanPppoeOpen" id="onu-wan" class="onu-card onu-advanced-form">
              <p class="onu-notice">Acceso avanzado existente: envía WAN/PPPoE por OMCI a esta ONT. El VLAN-profile debe existir en la OLT. Usa la configuración manual del equipo para el trabajo habitual.</p>
            <form class="grid sm:grid-cols-3 gap-3" @submit.prevent="submitWanPppoe">
              <div>
                <label for="onu-wan-user" class="block text-xs text-slate-600 mb-1">Usuario PPPoE</label>
                <input id="onu-wan-user" v-model="wanPppoeForm.username" required class="field-input text-sm" />
              </div>
              <div>
                <label for="onu-wan-password" class="block text-xs text-slate-600 mb-1">Clave PPPoE</label>
                <input id="onu-wan-password" v-model="wanPppoeForm.password" type="password" autocomplete="new-password" required class="field-input text-sm" />
              </div>
              <div>
                <label for="onu-wan-profile" class="block text-xs text-slate-600 mb-1">VLAN-profile (ya existente en la OLT)</label>
                <input id="onu-wan-profile" v-model="wanPppoeForm.vlanProfile" required class="field-input text-sm" placeholder="Nombre real del perfil, ej. 120" />
              </div>
              <div class="sm:col-span-3">
                <button type="submit" :disabled="wanPppoeSaving" class="btn-secondary text-sm">
                  {{ wanPppoeSaving ? 'Configurando...' : 'Enviar a la OLT' }}
                </button>
              </div>
            </form>
            <p v-if="wanPppoeError" class="text-xs text-red-600 mt-2">{{ wanPppoeError }}</p>
            <p v-if="wanPppoeOk" class="text-xs text-emerald-600 mt-2">
              Comando enviado a la OLT. Revisá si el equipo ya empieza a navegar.
            </p>
            </div>
          </div>
          <div class="onu-bottom-close"><button class="onu-return" @click="emit('close')">Cerrar ficha</button></div>
        </div>
      </div>
    </div>
  </Teleport>
  <!-- Confirmacion de habilitacion guiada de TR-069 (boton individual, 2026-10-27) -->
  <Teleport to="body">
    <div v-if="showEnableConfirm" class="modal-overlay" @click.self="showEnableConfirm = false">
      <div ref="confirmPanel" class="w-full max-w-md modal-panel onu-confirm" role="dialog" aria-modal="true" aria-labelledby="onu-confirm-title" tabindex="-1">
        <h2 id="onu-confirm-title" class="text-lg font-semibold mb-1">Habilitar TR-069 — {{ ont.serial }}</h2>
        <p class="text-xs text-slate-500 font-mono mb-4">{{ interfaceRef }}</p>

        <dl class="space-y-2 text-sm mb-4">
          <div class="flex justify-between gap-3">
            <dt class="text-slate-500">Fabricante detectado</dt>
            <dd class="text-right">{{ detectedVendor.name ?? `Desconocido (${detectedVendor.prefix || '—'})` }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-slate-500">Metodo</dt>
            <dd class="text-right">OMCI via OLT (pon-onu-mng / tr069-mgmt)</dd>
          </div>
        </dl>

        <p v-if="thirdPartyVendor" class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
          <strong>Compatibilidad no verificada:</strong> esta ONT es {{ detectedVendor.name ?? 'de un fabricante distinto' }},
          no {{ device.brand.toUpperCase() }} (la marca de esta OLT). El comando OMCI que se va a ejecutar nunca se
          confirmó de punta a punta contra un equipo de este fabricante — puede que no reporte a GenieACS aunque la
          OLT acepte el comando sin error. Esta es la primera prueba real.
        </p>
        <p class="text-xs text-slate-600 mb-4">
          Solo se configura <strong>esta ONT</strong>: no se toca Internet, la VLAN de servicio, PPPoE ni ninguna
          otra ONT. Se usa siempre el perfil ACS por defecto de esta OLT. Se vuelve a verificar el serial en vivo en
          esta posición antes de escribir nada — si no coincide, se detiene sin aplicar ningún cambio.
        </p>
        <p v-if="tr069EnableError" class="text-xs text-red-600 mb-4">{{ tr069EnableError }}</p>

        <div class="flex justify-end gap-2">
          <button class="btn-ghost" :disabled="tr069Enabling" @click="showEnableConfirm = false">Cancelar</button>
          <button class="btn-primary" :disabled="tr069Enabling" @click="confirmEnableTr069Guided">
            {{ tr069Enabling ? 'Habilitando...' : 'Confirmar y habilitar' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.onu-overlay { padding: 24px; }
.onu-panel { width: 100%; max-width: 960px; max-height: calc(100dvh - 48px); display: flex; flex-direction: column; background: #f1f5f9; border: 1px solid #dbe3ed; border-radius: 20px; box-shadow: 0 22px 72px #0f172a30; color: #1e293b; overflow: hidden; }
.onu-topbar { display: flex; align-items: center; justify-content: space-between; padding: 12px 22px 0; flex: none; }
.onu-return, .onu-close { display: inline-flex; align-items: center; justify-content: center; gap: 7px; cursor: pointer; color: #475569; border-radius: 10px; min-height: 38px; }
.onu-return { font-size: 14px; font-weight: 600; padding: 8px 12px; background: white; border: 1px solid #e2e8f0; box-shadow: 0 2px 3px #0f172a05; }
.onu-close { width: 38px; }
.onu-return:hover, .onu-close:hover { color: #0369a1; background: #e0f2fe; }
.onu-content { padding: 14px 22px 18px; overflow-y: auto; min-height: 0; overscroll-behavior: contain; }
.onu-card { background: white; border: 1px solid #e0e7ef; border-radius: 17px; box-shadow: 0 3px 8px #0f172a05; min-width: 0; }
.onu-operational { padding: 16px 20px; }
.onu-summary-top { display: flex; align-items: center; gap: 16px 24px; flex-wrap: wrap; }
.onu-state-block { display: grid; gap: 6px; justify-items: start; }
.onu-state { display: inline-flex; align-items: center; gap: 7px; padding: 5px 11px; border-radius: 99px; font-size: 14px; line-height: 1.5; font-weight: 650; background: #f1f5f9; }
.onu-state.tone-healthy { background: #d1fae5; }
.onu-state.tone-danger { background: #fee2e2; }
.onu-state.tone-warning { background: #fef3c7; }
.onu-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }
.onu-state-age { font-size: 12px; color: #64748b; }
.onu-signal-row { display: flex; flex-wrap: wrap; gap: 12px 24px; }
.onu-power { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
.onu-power > span { color: #64748b; font-size: 14px; }
.onu-power strong { font-size: 20px; line-height: 1.4; font-weight: 650; color: #334155; }
.onu-reading-meta { display: grid; gap: 3px; margin-left: auto; font-size: 12px; line-height: 1.5; color: #64748b; }
.onu-reading-meta strong { font-size: 13px; font-weight: 600; color: #475569; }
.onu-history strong, .onu-notice { color: #a16207; }
.onu-service-overview { display: flex; flex-wrap: wrap; gap: 5px 22px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; font-size: 13px; line-height: 1.6; }
.onu-service-overview p { min-width: 0; overflow-wrap: anywhere; }
.onu-service-overview p:first-child { flex: 1 1 250px; }
.onu-service-overview p:last-child { flex: 1 1 340px; }
.onu-service-overview span { color: #64748b; margin-right: 5px; }
.onu-service-overview strong { color: #0369a1; font-weight: 600; }
.onu-evidence-note { color: #92400e; font-size: 12px; margin-top: 7px; line-height: 1.5; overflow-wrap: anywhere; }
.onu-hero { position: relative; margin-top: 16px; padding: 24px; overflow: hidden; }
.onu-hero::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg, #0284c7, #38bdf8); }
.onu-header { display: flex; align-items: center; gap: 18px; padding-bottom: 20px; margin-bottom: 18px; border-bottom: 1px solid #edf2f7; }
.onu-equipment-icon { width: 62px; height: 62px; border-radius: 19px; display: grid; place-items: center; flex: none; color: white; background: linear-gradient(145deg, #0ea5e9, #0284c7); box-shadow: 0 5px 12px #0284c724; }
.onu-equipment-icon :deep(.onu-icon) { width: 34px; height: 34px; }
.onu-heading { min-width: 0; }
.onu-heading h2 { font-size: 28px; font-weight: 750; line-height: 1.25; color: #0f172a; overflow-wrap: anywhere; }
.onu-heading p { font-size: 14px; line-height: 1.5; color: #64748b; margin-top: 7px; overflow-wrap: anywhere; }
.onu-heading p > span { margin: 0 5px; color: #94a3b8; }
.onu-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.onu-button { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-width: 0; min-height: 48px; padding: 12px 16px; border: 1px solid #d5dee9; border-radius: 12px; box-shadow: 0 2px 4px #0f172a08; font-size: 15px; line-height: 1.4; font-weight: 600; color: #475569; background: white; cursor: pointer; }
.onu-button :deep(.onu-icon) { width: 21px; height: 21px; }
.onu-button:hover:not(:disabled) { border-color: #7dd3fc; background: #f0f9ff; color: #0369a1; }
.onu-button-primary { color: white; border-color: #0284c7; background: #0284c7; box-shadow: 0 4px 10px #0284c725; }
.onu-button-primary:hover:not(:disabled) { background: #0369a1; color: white; border-color: #0369a1; }
.onu-button-accent { color: #0369a1; border-color: #bae6fd; background: #f0f9ff; }
.onu-button:disabled { opacity: .6; cursor: wait; }
.onu-action-feedback:empty { display: none; }
.onu-action-feedback p { margin-top: 10px; }
.onu-tr069-status { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 9px; margin-top: 14px; font-size: 12px; color: #64748b; }
.onu-tr069-status .badge { font-size: 12px; white-space: normal; }
.onu-details, .onu-config-card { margin-top: 16px; padding: 18px 22px; }
.onu-card h3 { font-size: 15px; font-weight: 650; color: #334155; margin-bottom: 10px; }
.onu-data { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 30px; font-size: 13px; line-height: 1.6; }
.onu-data > div { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 10px; padding: 4px 0; min-width: 0; }
.onu-data dt { color: #64748b; }
.onu-data dd { color: #334155; overflow-wrap: anywhere; }
.onu-client-links { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-top: 12px; }
.onu-client-links a { color: #0369a1; font-size: 13px; font-weight: 500; text-decoration: underline; text-underline-offset: 3px; }
.onu-technical { border-top: 1px solid #edf2f7; padding-top: 11px; margin-top: 14px; }
.onu-technical summary { font-size: 13px; font-weight: 500; color: #475569; cursor: pointer; padding: 3px 0; }
.onu-technical .onu-data { margin-top: 8px; }
.onu-mono { font-family: ui-monospace, monospace; font-size: 12px; }
.onu-caption { font-size: 12px; line-height: 1.6; color: #64748b; overflow-wrap: anywhere; }
.onu-error { color: #b91c1c; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.onu-notice { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.onu-power .tone-healthy, .tone-healthy { color: #047857; }
.onu-power .tone-warning, .tone-warning { color: #b45309; }
.tone-danger { color: #b91c1c; }
.onu-power .tone-muted, .tone-muted { color: #64748b; }
.onu-panel :is(button, a, summary):focus-visible, .onu-confirm :is(button, input):focus-visible { outline: 3px solid #38bdf8; outline-offset: 3px; }
.onu-panel:focus, .onu-confirm:focus { outline: none; }
.onu-config { font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; line-height: 1.7; }
.onu-advanced { margin-top: 16px; padding: 0 3px; }
.onu-advanced-toggle { margin-top: 2px; color: #92400e; font-size: 12px; line-height: 1.5; font-weight: 500; padding: 8px 0; text-align: left; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.onu-advanced-form { margin-top: 10px; padding: 18px; border-color: #fcd34d; }
.onu-advanced-form form { margin-top: 14px; }
.onu-bottom-close { display: flex; justify-content: flex-end; margin-top: 10px; }
.onu-bottom-close .onu-return { font-size: 12px; min-height: 32px; padding: 5px 10px; background: transparent; border: none; box-shadow: none; }
.onu-confirm { max-height: calc(100dvh - 32px); overflow-y: auto; overflow-wrap: anywhere; }
@media (max-width: 900px) {
  .onu-reading-meta { margin-left: 0; }
  .onu-data { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .onu-overlay { padding: 8px; }
  .onu-panel { max-height: calc(100dvh - 16px); border-radius: 16px; }
  .onu-topbar { padding: 8px 12px 0; }
  .onu-return { font-size: 13px; }
  .onu-content { padding: 10px 12px 12px; }
  .onu-operational { padding: 14px 16px; }
  .onu-summary-top { gap: 10px; }
  .onu-state-block { display: flex; flex-wrap: wrap; align-items: center; gap: 7px 12px; width: 100%; }
  .onu-state { font-size: 13px; }
  .onu-state-age { font-size: 11px; }
  .onu-signal-row { gap: 6px 18px; }
  .onu-power { gap: 5px; }
  .onu-power > span { font-size: 13px; }
  .onu-power strong { font-size: 17px; }
  .onu-reading-meta { gap: 1px; font-size: 11px; }
  .onu-reading-meta strong { font-size: 12px; }
  .onu-service-overview { margin-top: 10px; padding-top: 8px; font-size: 12px; }
  .onu-service-overview p { flex-basis: 100% !important; }
  .onu-hero { padding: 18px 16px; margin-top: 12px; }
  .onu-header { gap: 12px; padding-bottom: 16px; margin-bottom: 14px; align-items: flex-start; }
  .onu-equipment-icon { width: 48px; height: 48px; border-radius: 15px; }
  .onu-equipment-icon :deep(.onu-icon) { width: 28px; height: 28px; }
  .onu-heading h2 { font-size: 21px; }
  .onu-heading p { font-size: 12px; margin-top: 5px; }
  .onu-actions { gap: 9px; }
  .onu-button { font-size: 13px; padding: 11px 8px; min-height: 50px; gap: 7px; border-radius: 10px; }
  .onu-button :deep(.onu-icon) { width: 18px; height: 18px; }
  .onu-tr069-status { margin-top: 12px; font-size: 11px; }
  .onu-details, .onu-config-card { padding: 16px; margin-top: 12px; }
  .onu-data { font-size: 12px; gap: 2px; }
  .onu-data > div { grid-template-columns: 100px minmax(0, 1fr); }
}
@media (max-width: 359px) {
  .onu-actions { grid-template-columns: 1fr; }
  .onu-heading h2 { font-size: 19px; }
  .onu-header { gap: 9px; }
}
</style>