<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import AppLayout from '@/components/layout/AppLayout.vue';
import { useCatalogsStore } from '@/stores/catalogs';
import { useContractsStore } from '@/stores/contracts';
import { useInfraElementosStore } from '@/stores/infraElementos';
import { useFoFibraStore } from '@/stores/foFibra';
import { useAsyncAction } from '@/composables/useAsyncAction';
import { useConfirm } from '@/composables/useConfirm';
import { useToast } from '@/composables/useToast';
import { getErrorMessage } from '@/lib/errors';
import { classifyNapServices, occupiesCommercialCapacity, buildContractNapIndex, COMMERCIAL_STATUS_LABEL, COMMERCIAL_STATUS_CLASS } from '@/lib/napOccupancy';
import { findServicesWithZoneWithoutNap } from '@/lib/napPendingAssignment';
import { NAP_CLIENT_LIMIT, ZONE_CLIENT_LIMIT, ZONE_NAP_LIMIT, type Zone } from '@/types/domain';

const catalogs = useCatalogsStore();
const contractsStore = useContractsStore();
const infraStore = useInfraElementosStore();
const fibra = useFoFibraStore();
const { confirmDialog } = useConfirm();
const toast = useToast();

// Antes: ref(true) + try/finally a mano, sin mostrar nada si fallaba. Con
// useAsyncAction (arranque de la refactorizacion gradual del patron
// loading/error) se suma el mensaje de error que faltaba, sin escribir el
// try/catch/finally de nuevo.
const { loading, error: loadError, run: load } = useAsyncAction(async () => {
  await Promise.all([
    catalogs.fetchZones(),
    contractsStore.fetchContracts(),
    infraStore.fetchElementos(),
    fibra.fetchTodosNapPuertos(),
  ]);
}, 'Error al cargar las zonas');
loading.value = true; // arranca en true (antes de que onMounted corra) para que la tabla muestre "Cargando..." de una
onMounted(load);

const search = ref('');

function fillClass(count: number, limit: number) {
  if (count >= limit) return 'bg-red-500/15 text-red-600';
  if (count >= limit * 0.9) return 'bg-amber-500/15 text-amber-700';
  return 'bg-green-500/15 text-green-600';
}

// Distribucion por cajas NAP: cada caja NAP (infra_elementos.tipo = 'caja_nap')
// puede asignarse a una zona (ver /mapa/red); la ocupacion sale de
// fo_nap_puertos, que ya queda sincronizada con el cliente asignado en cada
// puerto (modulo de fibra optica), sin duplicar el dato aca.
const napsByZone = computed(() => {
  const byZone: Record<string, ReturnType<typeof buildNap>[]> = {};
  for (const el of infraStore.elementos) {
    if (el.tipo !== 'caja_nap' || !el.zone_id) continue;
    (byZone[el.zone_id] ??= []).push(buildNap(el));
  }
  for (const zoneId in byZone) {
    byZone[zoneId].sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  }
  return byZone;

  function buildNap(el: (typeof infraStore.elementos)[number]) {
    const puertos = fibra.napPuertosPorElemento[el.id] ?? [];
    // Fase 157: cuenta SERVICIOS (contratos), no filas de puerto sueltas —
    // ver src/lib/napOccupancy.ts (serviciosOcupados) para por que hace
    // falta el dedupe.
    const { occupied: servicios, history } = classifyNapServices(puertos);
    const capacity = el.puertos_total ?? NAP_CLIENT_LIMIT;
    const toClient = (p: (typeof puertos)[number]) => ({
      id: p.client_id as string,
      contractId: p.contract_id,
      name: p.clients ? `${p.clients.first_name} ${p.clients.last_name}`.trim() : 'Cliente',
      contractNumber: p.service_contracts?.contract_number ?? null,
      status: p.service_contracts?.status,
    });
    const clients = servicios.map(toClient);
    return { id: el.id, name: el.name, used: servicios.length, capacity, clients, history: history.map(toClient) };
  }
});

// La busqueda encuentra tanto por nombre de zona como por nombre de caja NAP
// (referencia rapida: "en que zona/clientes esta la NAP X"), expandiendo
// automaticamente las zonas que coincidan mientras se escribe.
const zonesWithCount = computed(() => {
  const q = search.value.trim().toLowerCase();
  return catalogs.zones
    .map((z) => ({
      zone: z,
      count: contractsStore.contracts.filter((c) => c.zone_id === z.id && occupiesCommercialCapacity(c.status)).length,
      naps: napsByZone.value[z.id] ?? [],
    }))
    .filter((z) => !q || z.zone.name.toLowerCase().includes(q) || z.naps.some((n) => n.name.toLowerCase().includes(q)))
    .sort((a, b) => b.count - a.count);
});

const zonesAtLimit = computed(() => zonesWithCount.value.filter((z) => z.count >= ZONE_CLIENT_LIMIT));

// "Con zona, sin NAP" — reutiliza EXACTAMENTE la misma carga de arriba
// (contratos/infra/fibra, un solo useAsyncAction) y el mismo índice
// contrato→NAP que el filtro de OLT (napOccupancy.ts) — ninguna consulta ni
// tabla nueva. Trabaja sobre service_contracts, por eso cubre altas sin ONT
// todavía, que la tabla de la OLT por sí sola no vería.
const napByContract = computed(() => (loading.value || loadError.value ? null : buildContractNapIndex(fibra.napPuertosPorElemento, infraStore.elementos)));
const pendingNap = computed(() => findServicesWithZoneWithoutNap(contractsStore.contracts, napByContract.value));
const pendingVigenciaFilter = ref<'all' | 'vigente' | 'retirado'>('all');
const pendingNapFiltered = computed(() => pendingNap.value.services.filter((s) =>
  pendingVigenciaFilter.value === 'all' || (pendingVigenciaFilter.value === 'vigente' ? s.vigente : !s.vigente),
));

const napsAtLimit = computed(() =>
  zonesWithCount.value.flatMap((z) => z.naps.filter((n) => n.used >= n.capacity).map((n) => ({ zone: z.zone.name, nap: n.name }))),
);

const expanded = ref<Record<string, boolean>>({});
function toggleExpanded(zoneId: string) {
  expanded.value[zoneId] = !expanded.value[zoneId];
}
function isExpanded(zoneId: string) {
  return search.value.trim() ? true : !!expanded.value[zoneId];
}

const showModal = ref(false);
const editing = ref<Zone | null>(null);
const saving = ref(false);
const formError = ref<string | null>(null);
const form = ref({ name: '', description: '' });

function openCreate() {
  editing.value = null;
  form.value = { name: '', description: '' };
  formError.value = null;
  showModal.value = true;
}

function openEdit(zone: Zone) {
  editing.value = zone;
  form.value = { name: zone.name, description: zone.description ?? '' };
  formError.value = null;
  showModal.value = true;
}

function closeModal() {
  showModal.value = false;
}

async function handleSubmit() {
  saving.value = true;
  formError.value = null;
  try {
    const name = form.value.name.trim();
    const description = form.value.description.trim() || null;
    if (editing.value) {
      await catalogs.updateZone(editing.value.id, { name, description });
    } else {
      await catalogs.createZone(name, description);
    }
    showModal.value = false;
  } catch (e) {
    formError.value = getErrorMessage(e, 'Error al guardar la zona');
  } finally {
    saving.value = false;
  }
}

async function handleDelete(zone: Zone) {
  const ok = await confirmDialog({
    title: 'Eliminar zona',
    message: `¿Eliminar la zona "${zone.name}"?`,
    danger: true,
  });
  if (!ok) return;
  try {
    await catalogs.deleteZone(zone.id);
  } catch (e) {
    toast.error(getErrorMessage(e, 'Error al eliminar la zona'));
  }
}
</script>

<template>
  <AppLayout>
    <div class="flex flex-wrap items-center justify-between gap-3 mb-6">
      <div>
        <h1 class="text-2xl font-semibold">Zonas</h1>
        <p class="text-slate-600 text-sm mt-1">
          {{ zonesWithCount.length }} zonas · límite de {{ ZONE_CLIENT_LIMIT }} servicios por zona · máx.
          {{ ZONE_NAP_LIMIT }} cajas NAP por zona · máx. {{ NAP_CLIENT_LIMIT }} servicios por NAP
        </p>
      </div>
      <button class="btn-primary" @click="openCreate()">+ Agregar zona</button>
    </div>

    <div class="mb-4 max-w-xs">
      <label class="field-label">Buscar</label>
      <input v-model="search" class="field-input" placeholder="Nombre de zona o de caja NAP" />
    </div>

    <p class="mb-4 text-xs text-slate-500">
      Utilice zonas para agrupar a los clientes por ciudad, barrio o pueblo. Despliegue una zona para ver sus cajas
      NAP, cuántos clientes tiene cada una y cuáles son (asignados desde el mapa de fibra en /mapa/red). Buscar por
      el nombre de una NAP expande directamente la zona donde está.
    </p>

    <p v-if="zonesAtLimit.length" class="mb-2 text-sm text-red-600">
      ⚠ {{ zonesAtLimit.length }} zona(s) llegaron al límite de {{ ZONE_CLIENT_LIMIT }} servicios:
      {{ zonesAtLimit.map((z) => z.zone.name).join(', ') }}. No se podrán asignar más servicios ahí hasta liberar
      cupo.
    </p>

    <p v-if="napsAtLimit.length" class="mb-4 text-sm text-red-600">
      ⚠ {{ napsAtLimit.length }} caja(s) NAP llenas ({{ NAP_CLIENT_LIMIT }} servicios):
      {{ napsAtLimit.map((n) => `${n.nap} (${n.zone})`).join(', ') }}.
    </p>

    <p v-if="loadError" class="mb-4 text-sm text-red-600">{{ loadError }}</p>

    <div class="table-shell mb-6 p-4">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-2">
        <h2 class="text-sm font-semibold text-slate-800">
          Con zona, sin NAP
          <span v-if="pendingNap.dataAvailable" class="badge ml-1" :class="pendingNap.services.length ? 'bg-amber-500/15 text-amber-700' : 'bg-green-500/15 text-green-600'">{{ pendingNap.services.length }}</span>
        </h2>
        <div v-if="pendingNap.dataAvailable && pendingNap.services.length" class="flex gap-1 text-xs">
          <button
            v-for="opt in [{ v: 'all', l: 'Todos' }, { v: 'vigente', l: 'Vigentes' }, { v: 'retirado', l: 'Retirados/cancelados' }]"
            :key="opt.v"
            class="px-2 py-1 rounded"
            :class="pendingVigenciaFilter === opt.v ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'"
            @click="pendingVigenciaFilter = opt.v as typeof pendingVigenciaFilter"
          >{{ opt.l }}</button>
        </div>
      </div>
      <p class="text-xs text-slate-500 mb-3">
        Servicios con zona comercial confirmada y sin ninguna caja NAP ocupada para su contrato — incluye altas sin
        ONT instalada todavía, que el listado de ONTs de la OLT no cubre por sí solo. Complete la NAP desde
        "Ubicación del servicio" en la ficha de cada cliente.
      </p>
      <p v-if="!pendingNap.dataAvailable" class="text-sm text-amber-700">
        No se pudo cargar la información de NAP para este listado — no se muestra "0 pendientes" porque no es un
        resultado confiable. <button class="underline" @click="load">Reintentar</button>
      </p>
      <template v-else>
        <p v-if="!pendingNap.services.length" class="text-xs text-slate-400">
          No hay servicios con zona confirmada y sin NAP en este momento.
        </p>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm min-w-[640px]">
            <thead class="bg-slate-50 text-slate-500 text-xs uppercase">
              <tr>
                <th class="text-left px-3 py-2">Titular</th>
                <th class="text-left px-3 py-2">Servicio</th>
                <th class="text-left px-3 py-2">Dirección</th>
                <th class="text-left px-3 py-2">Zona</th>
                <th class="text-left px-3 py-2">Estado</th>
                <th class="text-right px-3 py-2">Acción</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in pendingNapFiltered" :key="s.contractId" class="border-t border-slate-100">
                <td class="px-3 py-2">
                  <router-link :to="`/clientes/${s.clientId}`" class="text-sky-700 hover:underline">{{ s.clientName }}</router-link>
                </td>
                <td class="px-3 py-2 text-slate-600">{{ s.contractNumber ?? s.clientCode ?? 'Sin código' }}</td>
                <td class="px-3 py-2 text-slate-600">{{ s.installationAddress ?? 'Pendiente de vincular' }}</td>
                <td class="px-3 py-2 text-slate-600">{{ s.zone.name }}</td>
                <td class="px-3 py-2">
                  <span class="badge" :class="COMMERCIAL_STATUS_CLASS[s.status]">{{ COMMERCIAL_STATUS_LABEL[s.status] }}</span>
                </td>
                <td class="px-3 py-2 text-right">
                  <router-link :to="{ path: `/clientes/${s.clientId}/servicios/${s.contractId}`, query: { tab: 'ubicacion' } }" class="text-xs text-sky-700 hover:underline">
                    Ubicación del servicio
                  </router-link>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="pendingNap.inconsistentCount" class="mt-2 text-xs text-slate-500">
          {{ pendingNap.inconsistentCount }} servicio(s) con zona y sin NAP pero con datos no disponibles o relación
          inconsistente (sin cliente verificable) — no se muestran en la tabla porque no hay titular confirmado para
          mostrar.
        </p>
      </template>
    </div>

    <div class="table-shell mb-6">
      <table class="w-full text-sm min-w-[560px]">
        <thead class="bg-slate-100 text-slate-600 text-xs uppercase">
          <tr>
            <th class="text-left px-4 py-3">Nombre</th>
            <th class="text-left px-4 py-3">Carga</th>
            <th class="text-left px-4 py-3">Cajas NAP</th>
            <th class="text-right px-4 py-3">Acción</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading">
            <td colspan="4" class="px-4 py-6 text-center text-slate-500">Cargando...</td>
          </tr>
          <tr v-else-if="!zonesWithCount.length">
            <td colspan="4" class="px-4 py-6 text-center text-slate-500">No hay zonas registradas.</td>
          </tr>
          <template v-for="z in zonesWithCount" :key="z.zone.id">
            <tr class="border-t border-slate-200 hover:bg-slate-50">
              <td class="px-4 py-3 font-medium text-slate-900">{{ z.zone.name }}</td>
              <td class="px-4 py-3">
                <span class="badge" :class="fillClass(z.count, ZONE_CLIENT_LIMIT)">{{ z.count }} / {{ ZONE_CLIENT_LIMIT }}</span>
              </td>
              <td class="px-4 py-3">
                <button
                  v-if="z.naps.length"
                  class="inline-flex items-center gap-1 text-xs text-sky-700 hover:underline"
                  @click="toggleExpanded(z.zone.id)"
                >
                  <span>{{ isExpanded(z.zone.id) ? '▾' : '▸' }}</span>
                  {{ z.naps.length }} / {{ ZONE_NAP_LIMIT }} NAPs
                </button>
                <span v-else class="text-xs text-slate-400">Sin cajas NAP asignadas</span>
              </td>
              <td class="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                <button class="text-slate-600 hover:text-slate-900 text-xs" @click="openEdit(z.zone)">Editar</button>
                <button class="text-red-500/80 hover:text-red-600 text-xs" @click="handleDelete(z.zone)">Borrar</button>
              </td>
            </tr>
            <tr v-if="isExpanded(z.zone.id) && z.naps.length" class="border-t border-slate-100 bg-slate-50/60">
              <td colspan="4" class="px-4 py-3">
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  <div v-for="n in z.naps" :key="n.id" class="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <div class="flex items-center justify-between gap-2 mb-1.5">
                      <router-link
                        :to="`/mapa/red?nap=${n.id}`"
                        class="text-xs font-medium text-slate-700 hover:text-sky-700 hover:underline truncate"
                        :title="`Ver ${n.name} en el mapa`"
                      >
                        {{ n.name }}
                      </router-link>
                      <span class="badge shrink-0" :class="fillClass(n.used, n.capacity)">{{ n.used }} / {{ n.capacity }}</span>
                    </div>
                    <ul v-if="n.clients.length" class="space-y-0.5 max-h-28 overflow-y-auto">
                      <li v-for="c in n.clients" :key="c.contractId ?? c.id">
                        <router-link
                          :to="c.contractId ? `/clientes/${c.id}/servicios/${c.contractId}` : `/clientes/${c.id}`"
                          class="block truncate text-xs text-sky-700 hover:underline"
                          :title="c.name"
                        >
                          {{ c.name }} <span v-if="c.contractNumber" class="text-slate-400">({{ c.contractNumber }})</span>
                          <span v-if="c.status" class="badge ml-1" :class="COMMERCIAL_STATUS_CLASS[c.status]">{{ COMMERCIAL_STATUS_LABEL[c.status] }}</span>
                          <span v-else class="text-slate-500"> · Sin verificar</span>
                        </router-link>
                      </li>
                    </ul>
                    <p v-else class="text-xs text-slate-400">Sin servicios vigentes</p>
                    <details v-if="n.history.length" class="mt-2 border-t border-slate-100 pt-1 text-xs">
                      <summary class="cursor-pointer text-slate-500">Historial: {{ n.history.length }} cancelado(s) · sin ocupación</summary>
                      <ul class="mt-1 space-y-1 max-h-28 overflow-y-auto">
                        <li v-for="c in n.history" :key="c.contractId ?? c.id">
                          <router-link :to="`/clientes/${c.id}/servicios/${c.contractId}`" class="text-slate-600 hover:underline">
                            {{ c.name }} <span v-if="c.contractNumber">({{ c.contractNumber }})</span>
                          </router-link>
                          <span class="badge ml-1" :class="COMMERCIAL_STATUS_CLASS.cancelled">Cancelado</span>
                        </li>
                      </ul>
                    </details>
                  </div>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <Teleport to="body">
      <div v-if="showModal" class="modal-overlay">
        <form class="w-full max-w-md modal-panel" @submit.prevent="handleSubmit">
          <h2 class="text-lg font-semibold mb-3">{{ editing ? 'Editar zona' : 'Nueva zona' }}</h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Nombre</label>
            <input v-model="form.name" required class="field-input" />
          </div>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Descripción</label>
            <textarea v-model="form.description" rows="2" class="field-input" />
          </div>

          <p v-if="formError" class="text-sm text-red-600 mb-3">{{ formError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-secondary" @click="closeModal">Cancelar</button>
            <button type="submit" class="btn-primary" :disabled="saving">{{ saving ? 'Guardando...' : 'Guardar' }}</button>
          </div>
        </form>
      </div>
    </Teleport>
  </AppLayout>
</template>
