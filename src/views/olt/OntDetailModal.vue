<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useOltStore, type OltOnt, type OltDevice, type Tr069EnableStatusResult } from '@/stores/olt';
import { useAuthStore } from '@/stores/auth';
import { getErrorMessage } from '@/lib/errors';
import { runSignalRefresh } from '@/lib/signalRefreshFlow';
import { enforceOntEvidence } from '@/lib/ontTelemetryEvidence';
import { useOntEvidenceClock } from '@/composables/useOntEvidenceClock';
import { formatOntDate as formatDate, ontReadingAge, formatOntPower, ontRxTone } from '@/lib/ontDetailPresentation';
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
        <header class="onu-header">
          <div class="onu-heading">
            <span class="onu-kicker">Detalle del equipo</span>
            <h2 id="onu-title">ONU <span>{{ ont.serial }}</span></h2>
            <p>{{ ont.onu_type || 'Tipo no registrado' }} <span aria-hidden="true">·</span> {{ device.name }} <span aria-hidden="true">·</span> {{ ont.frame }}/{{ ont.slot }}/{{ ont.port }}:{{ ont.ont_id }}</p>
          </div>
          <button class="onu-close" aria-label="Cerrar ficha ONU" @click="emit('close')"><OntDetailIcon name="close" /></button>
        </header>
        <div class="onu-content">
          <section class="onu-card onu-operational" aria-label="Resumen operativo">
            <div class="onu-state-row">
              <div>
                <span class="onu-kicker">Estado de la ONU</span>
                <div class="onu-state" :class="'tone-' + stateTone"><span class="onu-dot"></span>{{ stateLabel }}</div>
              </div>
              <div class="onu-check-time">
                <span>Última lectura de estado · {{ ontReadingAge(stateReadAt, now) }}</span>
                <time v-if="stateReadAt" :datetime="stateReadAt">{{ formatDate(stateReadAt) }} · Lima</time>
                <span v-else>Sin comprobación registrada</span>
              </div>
            </div>
            <div class="onu-signal-row" :aria-busy="signalLoading">
              <div class="onu-power">
                <span class="onu-label">Rx ONU <span>· recepción</span></span>
                <strong :class="'tone-' + ontRxTone(presented.rx_power)">{{ formatOntPower(presented.rx_power) }}</strong>
              </div>
              <div class="onu-power">
                <span class="onu-label">Tx ONU <span>· transmisión</span></span>
                <strong>{{ formatOntPower(presented.tx_power) }}</strong>
              </div>
              <button class="onu-button onu-button-primary" :disabled="signalLoading" @click="refreshSignal">
                <OntDetailIcon name="signal" />{{ signalLoading ? 'Consultando…' : 'Consultar señal' }}
              </button>
            </div>
            <div class="onu-reading-notes" aria-live="polite">
              <p v-if="presented.telemetry?.signalOutcome === 'valid' && ont.telemetry?.signalReadAt" class="onu-caption">
                Señal leída {{ ontReadingAge(ont.telemetry.signalReadAt, now) }} · {{ formatDate(ont.telemetry.signalReadAt) }} · Lima
              </p>
              <p v-if="presented.telemetry?.outcome !== 'valid'" class="onu-notice">
                Sin lectura vigente atribuible a este serial. {{ EVIDENCE_LABEL[presented.telemetry?.outcome ?? 'unconfirmed'] || 'Pendiente de verificación' }}.
                <template v-if="ont.telemetry?.observedSerial">Serial observado: {{ ont.telemetry.observedSerial }}.</template>
              </p>
              <div v-if="ont.telemetry?.historical" class="onu-history">
                <strong>Lectura guardada · no es una medición actual</strong>
                <p>Rx ONU: {{ formatOntPower(ont.telemetry.historical.rxPower, 'Sin dato') }} <span aria-hidden="true">·</span> Tx ONU: {{ formatOntPower(ont.telemetry.historical.txPower, 'Sin dato') }}</p>
                <p>{{ formatDate(ont.telemetry.historical.at) }}<template v-if="typeof ont.telemetry.historical.at === 'string' && Number.isFinite(Date.parse(ont.telemetry.historical.at))"> · Lima</template></p>
              </div>
              <p v-if="signalLoading" class="onu-caption" role="status">Consulta en curso. Espera el resultado antes de volver a consultar.</p>
              <p v-if="signalError" class="onu-error" role="alert">{{ signalError }}</p>
            </div>
            <div class="onu-service-overview" aria-label="Cliente y perfil del servicio">
              <div><span class="onu-label">Cliente vinculado</span><p>{{ clientName }}</p></div>
              <div><span class="onu-label">Perfil T-CONT / tráfico</span><p>{{ profileLabel }}</p></div>
            </div>
          </section>
          <div class="onu-info-grid">
            <section class="onu-card onu-client" aria-labelledby="onu-client-title">
              <h3 id="onu-client-title">Cliente</h3>
              <p class="onu-client-name">{{ clientName }}</p>
              <p v-if="!linkedClient && ont.description" class="onu-caption">Descripción de la OLT, sin vínculo verificado: {{ ont.description }}</p>
              <dl class="onu-data">
                <div><dt>Dirección</dt><dd>{{ linkedClient?.address || ont.address_comment || 'Sin dirección registrada' }}</dd></div>
                <div><dt>Contacto</dt><dd>{{ linkedClient?.phone || ont.contact || 'Sin contacto registrado' }}</dd></div>
                <div v-if="linkedContract"><dt>Contrato</dt><dd>{{ linkedContract.contract_number || 'Sin número registrado' }}</dd></div>
                <div v-if="linkedContract?.client_code"><dt>Código de cliente</dt><dd>{{ linkedContract.client_code }}</dd></div>
              </dl>
              <div v-if="linkedClient && canViewClient" class="onu-client-links">
                <RouterLink :to="{ name: 'cliente-detalle', params: { id: linkedClient.id } }" @click="emit('close')">Ver ficha del cliente <span aria-hidden="true">↗</span></RouterLink>
                <RouterLink v-if="linkedContract" :to="{ name: 'cliente-servicio-detalle', params: { id: linkedClient.id, contractId: linkedContract.id } }" @click="emit('close')">Ver contrato <span aria-hidden="true">↗</span></RouterLink>
              </div>
            </section>
            <section class="onu-card" aria-labelledby="onu-network-title">
              <h3 id="onu-network-title">Red y servicio</h3>
              <dl class="onu-data">
                <div><dt>OLT</dt><dd>{{ device.name }}</dd></div>
                <div><dt>Slot / puerto PON / ONU</dt><dd>{{ ont.slot }} / {{ ont.port }} / {{ ont.ont_id }}</dd></div>
                <div><dt>Zona</dt><dd>{{ zoneName || 'Sin zona registrada' }}</dd></div>
                <div><dt>Splitter / puerto</dt><dd>{{ ont.splitter || 'Sin registrar' }}<template v-if="ont.splitter_port"> / {{ ont.splitter_port }}</template></dd></div>
                <div><dt>VLAN</dt><dd>{{ ont.vlan ?? 'Sin registrar' }}</dd></div>
                <div class="onu-profile"><dt>Perfil T-CONT / tráfico</dt><dd>{{ profileLabel }}</dd></div>
              </dl>
            </section>
            <section class="onu-card onu-equipment" aria-labelledby="onu-equipment-title">
              <div>
                <h3 id="onu-equipment-title">Equipo</h3>
                <dl class="onu-data">
                  <div><dt>Tipo / modelo</dt><dd>{{ ont.onu_type || 'Sin registrar' }}</dd></div>
                  <div><dt>Registrado · Lima</dt><dd>{{ formatDate(ont.created_at) }}</dd></div>
                </dl>
              </div>
              <div class="onu-tr069">
                <h3>Gestión TR-069</h3>
                <span class="badge" :class="{
                  conectado: 'bg-emerald-500/15 text-emerald-700', configurado: 'bg-sky-500/15 text-sky-700',
                  esperando_conexion: 'bg-amber-500/15 text-amber-700', sin_comunicacion_reciente: 'bg-orange-500/15 text-orange-700',
                  habilitando: 'bg-amber-500/15 text-amber-700', error: 'bg-red-500/15 text-red-600', no_habilitado: 'bg-slate-200 text-slate-600',
                }[tr069EnableStatus]">{{ ont.tr069_enabled && !tr069Status && !tr069Enabling && !tr069EnableError ? 'Habilitado · sin comprobar' : TR069_ENABLE_STATUS_LABEL[tr069EnableStatus] }}</span>
                <p v-if="ont.tr069_enabled && !tr069Status" class="onu-caption">Comunicación sin comprobar en esta ficha.</p>
                <p v-if="tr069Status?.matchedDevice?.last_seen_at" class="onu-caption">Último contacto: {{ formatDate(tr069Status.matchedDevice.last_seen_at) }} · Lima</p>
                <div class="onu-tr069-actions">
                  <button v-if="ont.tr069_enabled" class="onu-button" :disabled="tr069StatusLoading" @click="refreshTr069Status"><OntDetailIcon name="check" />{{ tr069StatusLoading ? 'Comprobando…' : 'Comprobar TR-069' }}</button>
                  <button v-if="canManageTr069(tr069EnableStatus)" class="onu-button" @click="emit('openTr069', ont)"><OntDetailIcon name="network" />Administrar TR-069</button>
                  <button v-else-if="canEnableTr069Guided && (tr069EnableStatus === 'no_habilitado' || tr069EnableStatus === 'error')" class="onu-button" data-enable-tr069 @click="showEnableConfirm = true"><OntDetailIcon name="network" />Habilitar TR-069</button>
                  <button v-else-if="tr069Enabling || (tr069Status && (tr069EnableStatus === 'habilitando' || tr069EnableStatus === 'esperando_conexion'))" class="onu-button" disabled>{{ TR069_ENABLE_STATUS_LABEL[tr069EnableStatus] }}</button>
                </div>
                <p v-if="tr069EnableError || tr069StatusError" class="onu-error" role="alert">{{ tr069EnableError || tr069StatusError }}</p>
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
          </div>
          <section class="onu-card onu-actions" aria-label="Acciones de la ONU">
            <button class="onu-button" @click="emit('editZone', ont)"><OntDetailIcon name="edit" />Editar información</button>
            <button class="onu-button" :aria-expanded="configOpen" aria-controls="onu-config" @click="toggleConfig"><OntDetailIcon name="config" />{{ configOpen ? 'Ocultar configuración' : 'Ver configuración' }}</button>
            <button v-if="!ont.client_id && canLinkOnt" class="onu-button" @click="emit('link', ont)"><OntDetailIcon name="link" />Vincular a cliente</button>
          </section>
          <section v-if="configOpen" id="onu-config" class="onu-card" aria-label="Configuración de la ONU" :aria-busy="configLoading">
            <h3>Configuración de la ONU</h3>
            <p v-if="configLoading" role="status" class="onu-caption">Consultando configuración…</p>
            <p v-else-if="configError" class="onu-error" role="alert">{{ configError }}</p>
            <pre v-else class="onu-config">{{ configText }}</pre>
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
        </div>
        <footer class="onu-footer"><span>SMART RAYCO <span aria-hidden="true">·</span> Ficha ONU</span><button class="onu-button" @click="emit('close')">Cerrar ficha</button></footer>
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
.onu-panel { width: 100%; max-width: 1000px; max-height: calc(100dvh - 48px); display: flex; flex-direction: column; background: #f3f6fa; border: 1px solid #dce4ed; border-radius: 20px; box-shadow: 0 24px 80px #0f172a30; color: #1e293b; overflow: hidden; }
.onu-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 22px 26px; background: white; border-top: 4px solid #0284c7; border-bottom: 1px solid #e2e8f0; flex: none; }
.onu-heading { min-width: 0; }
.onu-kicker { display: block; font-size: 10px; font-weight: 700; letter-spacing: .09em; text-transform: uppercase; color: #64748b; }
.onu-heading h2 { margin: 4px 0 5px; font-size: 23px; line-height: 1.3; font-weight: 750; color: #0f172a; overflow-wrap: anywhere; }
.onu-heading h2 span { margin-left: 4px; }
.onu-heading p { font-size: 13px; line-height: 1.6; color: #64748b; overflow-wrap: anywhere; }
.onu-heading p > span { margin: 0 6px; color: #cbd5e1; }
.onu-close { display: grid; place-items: center; width: 40px; height: 40px; flex: none; border-radius: 10px; border: 1px solid #e2e8f0; background: white; color: #475569; cursor: pointer; }
.onu-close:hover { background: #f1f5f9; }
.onu-content { padding: 20px 26px; overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
.onu-card { min-width: 0; padding: 20px; border-radius: 14px; background: white; border: 1px solid #e2e8f0; box-shadow: 0 2px 4px #0f172a04; }
.onu-card h3 { color: #0f172a; font-size: 14px; font-weight: 700; margin-bottom: 14px; }
.onu-state-row { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.onu-state { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 650; margin-top: 6px; }
.onu-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }
.onu-check-time { display: grid; gap: 4px; text-align: right; font-size: 11px; color: #64748b; }
.onu-signal-row { display: grid; grid-template-columns: 1fr 1fr auto; align-items: center; gap: 18px; padding-top: 18px; margin-top: 16px; border-top: 1px solid #edf2f7; }
.onu-power { display: grid; gap: 6px; min-width: 0; }
.onu-label { font-size: 12px; font-weight: 600; color: #475569; }
.onu-label span { font-weight: 400; color: #64748b; }
.onu-power strong { font-size: 19px; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
.onu-reading-notes { display: grid; gap: 9px; margin-top: 14px; }
.onu-service-overview { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; border-top: 1px solid #edf2f7; padding-top: 12px; margin-top: 14px; }
.onu-service-overview > div { min-width: 0; }
.onu-service-overview p { font-size: 12px; font-weight: 600; color: #334155; line-height: 1.6; margin-top: 4px; overflow-wrap: anywhere; }
.onu-caption { font-size: 11px; color: #64748b; line-height: 1.65; overflow-wrap: anywhere; }
.onu-notice { font-size: 12px; color: #92400e; line-height: 1.6; overflow-wrap: anywhere; }
.onu-history { border: 1px solid #fde6b2; border-radius: 9px; padding: 10px 12px; color: #92400e; background: #fffbeb; font-size: 11px; line-height: 1.65; overflow-wrap: anywhere; }
.onu-history strong { font-weight: 650; }
.onu-history p > span { padding: 0 5px; }
.onu-error { color: #b91c1c; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.tone-healthy { color: #047857; }
.tone-warning { color: #b45309; }
.tone-danger { color: #b91c1c; }
.tone-muted { color: #64748b; }
.onu-info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
.onu-client-name { font-size: 17px; line-height: 1.45; font-weight: 650; margin-bottom: 14px; overflow-wrap: anywhere; }
.onu-data { font-size: 12px; line-height: 1.65; }
.onu-data > div { display: grid; grid-template-columns: minmax(100px, .8fr) minmax(0, 1.2fr); gap: 12px; padding: 5px 0; }
.onu-data dt { color: #64748b; }
.onu-data dd { text-align: right; font-weight: 500; overflow-wrap: anywhere; }
.onu-profile { margin-top: 7px; padding-top: 11px !important; border-top: 1px solid #edf2f7; }
.onu-client-links { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 18px; }
.onu-client-links a { color: #0369a1; font-size: 12px; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.onu-equipment { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; }
.onu-tr069 { border-left: 1px solid #edf2f7; padding-left: 26px; min-width: 0; }
.onu-tr069 h3 { margin-bottom: 10px; }
.onu-tr069 .badge { max-width: 100%; white-space: normal; }
.onu-tr069 .onu-caption { margin-top: 7px; }
.onu-tr069-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.onu-tr069-actions .onu-button { font-size: 12px; padding: 8px 10px; }
.onu-technical { grid-column: 1 / -1; border-top: 1px solid #edf2f7; padding-top: 12px; margin-top: 16px; }
.onu-technical summary { color: #475569; font-size: 12px; font-weight: 600; cursor: pointer; padding: 3px 0; }
.onu-technical .onu-data { margin-top: 10px; }
.onu-mono { font-family: ui-monospace, monospace; font-size: 11px; }
.onu-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 16px; padding: 14px 20px; }
.onu-button { display: inline-flex; justify-content: center; align-items: center; gap: 8px; border: 1px solid #cbd5e1; border-radius: 9px; padding: 10px 14px; min-height: 40px; background: white; font-size: 12px; font-weight: 600; line-height: 1.4; color: #334155; cursor: pointer; }
.onu-button:hover:not(:disabled) { background: #f8fafc; border-color: #94a3b8; }
.onu-button-primary { color: white; background: #0284c7; border-color: #0284c7; box-shadow: 0 3px 8px #0284c725; }
.onu-button-primary:hover:not(:disabled) { background: #0369a1; border-color: #0369a1; }
.onu-button:disabled { opacity: .6; cursor: wait; }
.onu-panel :is(button, a, summary):focus-visible, .onu-confirm :is(button, input):focus-visible { outline: 3px solid #38bdf8; outline-offset: 3px; }
.onu-panel:focus, .onu-confirm:focus { outline: none; }
.onu-config { font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; line-height: 1.7; }
#onu-config { margin-top: 16px; }
.onu-advanced { margin-top: 18px; padding: 0 2px; }
.onu-advanced-toggle { margin-top: 5px; font-size: 11px; font-weight: 600; color: #92400e; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; padding: 8px 0; text-align: left; }
.onu-advanced-form { margin-top: 10px; border-color: #fcd34d; }
.onu-advanced-form form { margin-top: 16px; }
.onu-footer { padding: 12px 26px; display: flex; justify-content: space-between; align-items: center; gap: 12px; background: white; border-top: 1px solid #e2e8f0; flex: none; }
.onu-footer > span { color: #64748b; font-size: 10px; font-weight: 600; letter-spacing: .04em; }
.onu-footer > span span { margin: 0 5px; }
.onu-confirm { max-height: calc(100dvh - 32px); overflow-y: auto; overflow-wrap: anywhere; }
@media (min-width: 1000px) {
  .onu-info-grid { grid-template-columns: 1fr 1.1fr 1fr; }
  .onu-equipment { display: block; grid-column: auto; }
  .onu-tr069 { margin-top: 14px; padding: 14px 0 0; border-left: 0; border-top: 1px solid #edf2f7; }
  .onu-data > div { grid-template-columns: minmax(75px, .8fr) minmax(0, 1.2fr); gap: 10px; }
  .onu-data dd { text-align: left; }
  .onu-profile { display: block !important; }
  .onu-profile dd { margin-top: 4px; }
  .onu-client-links { flex-direction: column; gap: 10px; }
}
@media (max-width: 640px) {
  .onu-overlay { padding: 8px; }
  .onu-panel { max-height: calc(100dvh - 16px); border-radius: 14px; }
  .onu-header { padding: 16px; gap: 8px; }
  .onu-heading h2 { font-size: 19px; }
  .onu-heading p { font-size: 11px; }
  .onu-content { padding: 12px; }
  .onu-card { padding: 16px; border-radius: 12px; }
  .onu-state-row { align-items: flex-start; flex-direction: column; gap: 10px; }
  .onu-check-time { text-align: left; }
  .onu-signal-row { grid-template-columns: 1fr 1fr; gap: 16px 12px; }
  .onu-signal-row > button { grid-column: 1 / -1; }
  .onu-power strong { font-size: 16px; }
  .onu-service-overview { grid-template-columns: 1fr; }
  .onu-label { display: grid; gap: 2px; }
  .onu-info-grid, .onu-equipment { grid-template-columns: 1fr; gap: 12px; }
  .onu-tr069 { border-left: 0; border-top: 1px solid #edf2f7; padding: 16px 0 0; margin-top: 4px; }
  .onu-data > div { grid-template-columns: minmax(90px, .8fr) minmax(0, 1.2fr); gap: 10px; }
  .onu-technical { margin-top: 4px; }
  .onu-actions { display: grid; grid-template-columns: 1fr; gap: 8px; }
  .onu-button, .onu-close { min-height: 44px; }
  .onu-tr069-actions { display: grid; }
  .onu-footer { padding: 10px 16px; }
}
</style>
