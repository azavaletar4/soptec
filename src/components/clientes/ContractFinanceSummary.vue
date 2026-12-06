<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { supabase } from '@/lib/supabase';
import { useInvoicesStore } from '@/stores/invoices';
import { useAuthStore } from '@/stores/auth';
import { formatPen, penCents, penDecimal, formatDateLima } from '@/lib/financeMoney';
import { CASH_METHODS, cashMethodLabel, validateMixedParts, type MixedPaymentPart } from '@/lib/financeCash';
import PaymentReceipt from '@/components/facturacion/PaymentReceipt.vue';
import MixedPaymentReceipt from '@/components/facturacion/MixedPaymentReceipt.vue';
import type { Invoice, ServiceContract } from '@/types/domain';
import { deriveContractFinanceStatus, deriveGraceEndDate, type ContractFinanceStatus } from '@/lib/contractFinanceStatus';

// Resumen financiero de ESTE contrato en la ficha del cliente (Fase 29).
// Reutiliza las RPC y el store financiero ya existentes (finance_record_payment/
// finance_record_payment_mixed vía invoicesStore.recordPayment, los mismos
// PaymentReceipt/MixedPaymentReceipt de /facturacion) — nunca un segundo
// sistema. Cada contrato se evalúa de forma independiente: nunca mezcla
// deuda/saldo de otro servicio del mismo cliente.
const props = defineProps<{ contract: ServiceContract; invoices: Invoice[]; saldoAFavor: number; loadingInvoices?: boolean; invoicesError?: string | null }>();
const emit = defineEmits<{ changed: [] }>();
const router = useRouter();
const store = useInvoicesStore();
const auth = useAuthStore();
const canAdmin = computed(() => ['SUPERADMIN', 'ADMIN'].includes(auth.role ?? ''));

interface CycleStatus {
  contractId: string; reconciled: boolean; isCourtesy: boolean; courtesyReason?: string | null;
  monthlyFee: number; status: string; debtHoldStatus: string; billingModality?: 'adelantado' | 'cumplido';
  billingDay?: number; graceDays?: number; coveredUntil?: string; nextCycleDate?: string; graceEndDate?: string;
  promo3plus1: boolean; promoCoverageThrough?: string | null; asOf: string;
}
const cycle = ref<CycleStatus | null>(null);
const cycleError = ref('');
interface History { payments: Array<{ id: string; amount: string; method: string; reference: string | null; received_at: string; reversed_at: string | null; collector: string }>; adjustments: Array<{ id: string; tipo: string; monto: string; descripcion: string; reversed_at: string | null }>; audit: Array<{ id: string; accion: string; created_at: string; actor_id: string; motivo: string }> }
const history = ref<History | null>(null);
const mixedEnabled = ref(false);
const loading = ref(true);

function rpcErrorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') {
    return (e as { message: string }).message;
  }
  return e instanceof Error ? e.message : 'No se pudo consultar el estado financiero de este contrato.';
}

async function load() {
  loading.value = true; cycleError.value = ''; cycle.value = null;
  try {
    const [{ data: cycleData, error: cycleErr }, { data: historyData, error: historyErr }] = await Promise.all([
      supabase.rpc('finance_contract_cycle_status', { p_contract_id: props.contract.id }),
      supabase.rpc('finance_history', { p_contract_id: props.contract.id }),
    ]);
    if (cycleErr) throw cycleErr;
    cycle.value = cycleData as CycleStatus;
    if (!historyErr) history.value = historyData as History;
  } catch (e) {
    // Nunca se confunde con "sin_conciliar": un fallo de consulta (función
    // ausente, permisos, red) es un estado DISTINTO de "contrato no
    // conciliado" — cycle.value queda en null y el badge debe reflejar el
    // error, no inventar un estado comercial real a partir de un dato que
    // no se pudo leer (caso real: Diego Rojas y Roberto Gil, ambos
    // conciliados, mostraban "Pendiente de conciliación" porque la RPC
    // finance_contract_cycle_status nunca llegó a aplicarse en producción).
    cycleError.value = rpcErrorMessage(e);
  } finally { loading.value = false; }
}
onMounted(async () => {
  await load();
  try { const { data } = await supabase.rpc('finance_cash_status'); mixedEnabled.value = !!data?.enabled; } catch { mixedEnabled.value = false; }
});
watch(() => props.contract.id, load);

const pendingInvoices = computed(() => props.invoices.filter((i) => i.status === 'pending'));
const deudaPendienteCents = computed(() => pendingInvoices.value.reduce((n, i) => n + penCents(i.amount_due), 0));
const lastPayment = computed(() => history.value?.payments.find((p) => !p.reversed_at) ?? null);
const autoBilled = computed(() => props.invoices.some((i) => i.finance_origin === 'operational' || i.finance_origin === undefined));
// Este indicador heredado solo encuentra antecedentes de facturas. El tipo
// Invoice documenta operational como scheduler/manual; undefined tampoco
// identifica su origen. No prueba generación automática ni scheduler activo.

// Estado visual y "Plazo de gracia" — delegados a src/lib/contractFinanceStatus.ts
// (puro, con pruebas aisladas) para que ambos usen SIEMPRE la misma base: la
// factura PENDIENTE REAL más antigua (su propio due_date), nunca el
// pronóstico de próximo ciclo de la RPC (cycle.nextCycleDate/graceEndDate) —
// ese pronóstico avanza en cuanto el contrato ya fue facturado, sin importar
// si esa factura se pagó. Caso real: Roberto Gil Gil (CTR-2026-00679),
// FAC-2026-00106 vencida 2026-11-26, mostraba "gracia hasta 2027-01-02" (un
// ciclo completo adelantado) en vez de 2026-12-03 (vencimiento real + 7
// días de gracia) — y antes de la corrección anterior (Fase 29.1), el
// mismo pronóstico habría mostrado "Al día" pese a la deuda real.
// "cargando"/"error" son estados DISTINTOS de "sin_conciliar": un fallo de
// consulta nunca se muestra como si fuera un dato comercial real (ver nota
// en load()).
type Status = 'cargando' | 'error' | ContractFinanceStatus;
const status = computed<Status>(() => {
  if (loading.value || props.loadingInvoices) return 'cargando';
  if (props.invoicesError) return 'error';
  if (cycleError.value || !cycle.value) return 'error';
  const c = cycle.value;
  return deriveContractFinanceStatus(
    { isCourtesy: c.isCourtesy, reconciled: c.reconciled, contractStatus: c.status, billingModality: c.billingModality, graceDays: c.graceDays, asOf: c.asOf },
    pendingInvoices.value,
  );
});
const displayGraceEndDate = computed<string | null>(() => {
  if (!cycle.value) return null;
  return deriveGraceEndDate({ billingModality: cycle.value.billingModality, graceDays: cycle.value.graceDays }, pendingInvoices.value, cycle.value.graceEndDate);
});
const STATUS_LABEL: Record<Status, string> = {
  cargando: 'Verificando…', error: 'Error al consultar', cortesia: 'Cortesía',
  sin_conciliar: 'Pendiente de conciliación', suspendido: 'Suspendido', moroso: 'Moroso',
  en_gracia: 'Dentro del plazo de gracia', al_dia: 'Al día',
};
const STATUS_CLASS: Record<Status, string> = {
  cargando: 'bg-slate-300/20 text-slate-500', error: 'bg-red-500/15 text-red-700',
  cortesia: 'bg-sky-500/15 text-sky-700', sin_conciliar: 'bg-slate-400/15 text-slate-600',
  suspendido: 'bg-slate-700/15 text-slate-700', moroso: 'bg-red-500/15 text-red-600',
  en_gracia: 'bg-amber-500/15 text-amber-700', al_dia: 'bg-green-500/15 text-green-600',
};

// ---- Registrar pago (mismo mecanismo que /facturacion, acotado a este contrato) ----
const payOpen = ref(false), paying = ref(false), review = ref(false), payError = ref('');
const selected = ref<string[]>([]), payAmount = ref(''), method = ref('cash'), reference = ref(''), reason = ref('Cobro registrado desde la ficha del cliente'), requestId = ref('');
const mixedParts = ref<MixedPaymentPart[]>(CASH_METHODS.map((m) => ({ method: m, amount: '', reference: '' })));
const amountTouched = ref(false);
const receiptView = ref<InstanceType<typeof PaymentReceipt> | null>(null);
const mixedReceipt = ref<InstanceType<typeof MixedPaymentReceipt> | null>(null);
const mixedSelection = () => validateMixedParts(mixedParts.value.filter((r) => { if (!r.amount.trim()) return false; try { return penCents(r.amount) !== 0; } catch { return true; } }));
watch([method, mixedParts], () => { if (method.value === 'mixed') { try { payAmount.value = penDecimal(mixedParts.value.reduce((n, p) => n + (p.amount.trim() ? penCents(p.amount) : 0), 0)); } catch { payAmount.value = ''; } } }, { deep: true });
const pendingSumCents = computed(() => pendingInvoices.value.filter((i) => selected.value.includes(i.id)).reduce((s, i) => s + penCents(i.amount_due), 0));
const receivedCents = computed(() => { try { return penCents(payAmount.value); } catch { return 0; } });
watch(selected, () => { if (method.value !== 'mixed' && !amountTouched.value) payAmount.value = pendingSumCents.value ? penDecimal(pendingSumCents.value) : ''; }, { deep: true });
function touchAmount() { amountTouched.value = true; }
function openPayment() {
  payOpen.value = true; review.value = false; payError.value = ''; requestId.value = crypto.randomUUID(); reference.value = ''; method.value = 'cash';
  selected.value = pendingInvoices.value.map((i) => i.id); amountTouched.value = false;
  payAmount.value = deudaPendienteCents.value ? penDecimal(deudaPendienteCents.value) : '';
  mixedParts.value = CASH_METHODS.map((m) => ({ method: m, amount: '', reference: '' }));
}
function reviewPayment() {
  payError.value = '';
  try {
    if (penCents(payAmount.value) <= 0) throw Error('Indica el importe recibido.');
    if (method.value === 'mixed') { const p = mixedSelection(); if (p.totalCents !== penCents(payAmount.value)) throw Error('Revisa la suma de los medios.'); }
    else if (method.value !== 'cash' && !reference.value.trim()) throw Error('Registra el número de operación.');
    if (reason.value.trim().length < 5) throw Error('Indica el motivo de la operación.');
    review.value = true;
  } catch (e) { payError.value = e instanceof Error ? e.message : 'Pago inválido'; }
}
async function confirmPayment() {
  if (paying.value) return; paying.value = true; payError.value = '';
  try {
    const result = await store.recordPayment({
      requestId: requestId.value, contractId: props.contract.id, invoiceIds: selected.value,
      amount: penDecimal(penCents(payAmount.value)), method: method.value, reference: reference.value, reason: reason.value,
      ...(method.value === 'mixed' ? { parts: mixedSelection().parts } : {}),
    });
    payOpen.value = false;
    if (result.groupId) void mixedReceipt.value?.open(result.groupId); else void receiptView.value?.open(result.paymentId);
    await load(); emit('changed');
  } catch (e) { payError.value = e instanceof Error ? e.message : 'No se pudo registrar el pago. Reintenta con esta misma operación.'; } finally { paying.value = false; }
}
const dateLabel = formatDateLima;
// cycle.coveredUntil/nextCycleDate/graceEndDate/promoCoverageThrough son DATE
// puras (YYYY-MM-DD) ya calculadas en hora de Perú por el propio RPC —
// formatDateLima (src/lib/financeMoney.ts, Fase 30) las reordena a
// DD/MM/AAAA sin pasar por `new Date()`, compartido con PonCollections.vue
// y FinanceDueInvoices.vue para que toda la UI financiera use el mismo
// formato (antes esta función solo vivía aquí, duplicada/ausente en las
// otras dos vistas).
</script>

<template>
  <div class="mb-6">
    <div class="flex items-center justify-between mb-3">
      <span class="badge" :class="STATUS_CLASS[status]">{{ STATUS_LABEL[status] }}</span>
    </div>
    <p v-if="status === 'cargando'" class="text-sm text-slate-500 mb-3">Cargando resumen financiero…</p>
    <p v-if="status === 'error'" class="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 flex items-center justify-between gap-3">
      <span>No se pudo consultar el estado financiero de este contrato (mensualidad, modalidad, cobertura, gracia). {{ cycleError || invoicesError }} Los importes de abajo requieren que las facturas se hayan podido consultar.</span>
      <button type="button" class="btn-ghost shrink-0" @click="invoicesError ? emit('changed') : load()">Reintentar</button>
    </p>
    <template v-if="cycle">
      <p v-if="!cycle.reconciled" class="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
        Este contrato todavía no está conciliado. La cobertura, la próxima mensualidad y la deuda total no están confirmadas. El importe de abajo corresponde únicamente a las facturas registradas; no incluye saldos históricos sin conciliar.
      </p>
      <p v-if="cycle.isCourtesy" class="text-sm text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 mb-3">
        Servicio de cortesía{{ cycle.courtesyReason ? ' — ' + cycle.courtesyReason : '' }}. La cortesía no genera nuevos cargos ni facturas automáticas. Los importes ya registrados se consultan por separado.
      </p>
      <div v-if="cycle.reconciled" class="client-finance-cycle-grid">
        <div class="surface p-3"><div class="text-xs text-slate-500">Mensualidad vigente</div><div class="text-lg font-semibold">{{ formatPen(cycle.monthlyFee) }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Modalidad</div><div class="text-sm font-medium">{{ cycle.billingModality === 'adelantado' ? 'Pago adelantado' : cycle.billingModality === 'cumplido' ? 'Pago cumplido' : '—' }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Día contractual</div><div class="text-sm font-medium">{{ cycle.billingDay ?? '—' }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Último pago verificado</div><div class="text-sm font-medium">{{ lastPayment ? formatPen(lastPayment.amount) + ' · ' + dateLabel(lastPayment.received_at) : 'Sin pagos en el libro nuevo' }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Servicio cubierto hasta</div><div class="text-sm font-medium">{{ formatDateLima(cycle.coveredUntil) }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Próxima mensualidad</div><div class="text-sm font-medium">{{ formatDateLima(cycle.nextCycleDate) }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Plazo de gracia</div><div class="text-sm font-medium">{{ displayGraceEndDate ? 'Hasta ' + formatDateLima(displayGraceEndDate) : (cycle.billingModality === 'cumplido' ? 'No aplica (pago cumplido)' : '—') }}</div></div>
        <div class="surface p-3"><div class="text-xs text-slate-500">Generación automática registrada</div><div class="text-sm font-medium">{{ cycle.isCourtesy ? 'No aplica (cortesía)' : autoBilled ? 'Hay facturas; origen automático sin confirmar' : 'Sin antecedentes identificados' }}</div><p class="text-xs text-slate-500 mt-1">No indica si la automatización está habilitada.</p></div>
      </div>
      <div v-if="cycle.promo3plus1" class="text-sm text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-3 py-2 mb-4">
        Promoción 3+1 aplicada{{ cycle.promoCoverageThrough ? ' — cobertura hasta ' + formatDateLima(cycle.promoCoverageThrough) : '' }}.
      </div>
    </template>
    <!-- Deuda, saldo a favor y Registrar pago se derivan de las facturas ya
         cargadas por la ficha (prop invoices/saldoAFavor) — disponibles
         SIEMPRE, incluso si la consulta de ciclo de arriba falló. -->
    <div class="grid gap-3 mb-4" style="grid-template-columns: repeat(auto-fit, minmax(170px, 1fr))">
      <div class="surface p-3" :class="{ 'ring-1 ring-red-300': deudaPendienteCents > 0 }"><div class="text-xs text-slate-500">Pendiente en facturas del contrato</div><div class="text-lg font-semibold" :class="deudaPendienteCents > 0 ? 'text-red-600' : ''">{{ invoicesError ? 'No disponible' : loadingInvoices ? 'Cargando…' : formatPen(penDecimal(deudaPendienteCents)) }}</div><p class="text-xs text-slate-500 mt-1">{{ invoicesError ? 'No se pudieron consultar las facturas. No se presume un importe cero.' : loadingInvoices ? 'Consultando facturas registradas.' : 'Solo facturas registradas. No certifica la deuda total ni que el servicio esté al día.' }}</p></div>
      <div class="surface p-3"><div class="text-xs text-slate-500">Saldo a favor global · cliente</div><div class="text-sm font-medium">{{ formatPen(saldoAFavor) }}</div></div>
    </div>
    <div class="flex gap-2 mb-4">
      <button v-if="canAdmin && pendingInvoices.length" type="button" class="btn-primary" @click="openPayment">Registrar pago</button>
      <button type="button" class="btn-ghost" @click="router.push('/facturacion')">Ver en Facturación →</button>
    </div>
    <details v-if="history" class="mb-2">
      <summary class="text-xs text-slate-500 cursor-pointer">Auditoría financiera ({{ history.audit.length }})</summary>
      <p v-for="a in history.audit" :key="a.id" class="text-xs text-slate-500 py-1 border-t border-slate-100">{{ dateLabel(a.created_at) }} · {{ a.accion }} · {{ a.motivo }}</p>
      <p v-if="!history.audit.length" class="text-xs text-slate-400">Sin registros de auditoría todavía.</p>
    </details>
  </div>
  <PaymentReceipt ref="receiptView" />
  <MixedPaymentReceipt ref="mixedReceipt" @changed="load(); emit('changed')" />
  <Teleport to="body">
    <div v-if="payOpen" class="modal-overlay">
      <section class="modal-panel finance-dialog" role="dialog" aria-modal="true" aria-labelledby="client-payment-title">
        <div class="finance-dialog-head"><h2 id="client-payment-title">{{ review ? 'Confirmar pago' : 'Registrar pago' }}</h2><button :disabled="paying" aria-label="Cerrar pago" @click="payOpen = false">×</button></div>
        <p class="finance-help">{{ contract.contract_number }} · pagos parciales, completos o adelantados.</p>
        <template v-if="!review">
          <div v-if="pendingInvoices.length" class="finance-invoice-options">
            <label v-for="i in pendingInvoices" :key="i.id"><input v-model="selected" type="checkbox" :value="i.id"><span>{{ i.invoice_number }} · {{ formatDateLima(i.period_start) }}</span><b>{{ formatPen(i.amount_due) }}</b></label>
          </div>
          <p v-else class="finance-help">Sin facturas pendientes — el dinero se registrará como anticipo (saldo a favor).</p>
          <div v-if="method === 'mixed'" class="finance-form-grid finance-mixed-parts">
            <label v-for="part in mixedParts" :key="part.method">{{ cashMethodLabel(part.method) }}<input v-model="part.amount" inputmode="decimal" :aria-label="'Importe ' + cashMethodLabel(part.method)" placeholder="0.00"><input v-if="part.method !== 'cash'" v-model="part.reference" :aria-label="'Operación ' + cashMethodLabel(part.method)" placeholder="Número de operación" maxlength="100"></label>
          </div>
          <div class="finance-form-grid">
            <label>Importe recibido (PEN)<input :readonly="method === 'mixed'" v-model="payAmount" inputmode="decimal" placeholder="0.00" @input="touchAmount"></label>
            <label>Método<select v-model="method"><option value="cash">Efectivo</option><option value="yape">Yape</option><option value="plin">Plin</option><option value="transfer">Transferencia</option><option value="other">Otros</option><option v-if="mixedEnabled" value="mixed">Mixto</option></select></label>
            <label v-if="method !== 'mixed'">Número de operación<input v-model="reference" maxlength="100" placeholder="Requerido para medios digitales"></label>
            <label>Motivo<input v-model="reason" maxlength="500"></label>
          </div>
        </template>
        <!-- Fase 30: confirmación con desglose completo antes de aplicar el
             pago — antes solo se veía el total (A aplicar/Saldo restante/
             Saldo a favor), sin método, número de operación ni qué facturas
             se afectan. El cálculo del importe total (mixedParts) y los
             permisos/idempotencia no cambian, solo se muestra más detalle. -->
        <template v-if="review">
          <div class="finance-confirm-summary">
            <h3>Facturas afectadas</h3>
            <p v-for="i in pendingInvoices.filter((i) => selected.includes(i.id))" :key="i.id">
              {{ i.invoice_number }} · {{ formatDateLima(i.period_start) }} <b>{{ formatPen(i.amount_due) }}</b>
            </p>
            <p v-if="!selected.length" class="finance-help">Sin facturas seleccionadas — se registrará como anticipo (saldo a favor).</p>
            <h3>Desglose del pago</h3>
            <template v-if="method === 'mixed'">
              <p v-for="part in mixedParts.filter((p) => p.amount.trim() && penCents(p.amount) !== 0)" :key="part.method">
                {{ cashMethodLabel(part.method) }}<span v-if="part.reference"> · op. {{ part.reference }}</span> <b>{{ formatPen(part.amount) }}</b>
              </p>
            </template>
            <p v-else>{{ cashMethodLabel(method) }}<span v-if="reference"> · op. {{ reference }}</span> <b>{{ formatPen(payAmount) }}</b></p>
          </div>
        </template>
        <p v-if="payAmount" class="finance-help">A aplicar {{ formatPen(penDecimal(Math.min(pendingSumCents, receivedCents))) }} · Saldo restante {{ formatPen(penDecimal(Math.max(0, pendingSumCents - receivedCents))) }} · Saldo a favor nuevo {{ formatPen(penDecimal(Math.max(0, receivedCents - pendingSumCents))) }}</p>
        <p v-if="payError" class="finance-error" role="alert">{{ payError }}</p>
        <div class="finance-dialog-actions">
          <button v-if="review" class="btn-ghost" :disabled="paying" @click="review = false">Volver</button>
          <button v-if="!review" class="btn-primary" @click="reviewPayment">Revisar pago</button>
          <button v-else class="btn-primary" :disabled="paying" @click="confirmPayment">{{ paying ? 'Registrando…' : 'Confirmar pago' }}</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>
<style src="@/components/facturacion/finance.css"></style>
