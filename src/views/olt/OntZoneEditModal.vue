<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useOltStore, type OltOnt } from '@/stores/olt';
import { useCatalogsStore } from '@/stores/catalogs';
import { getErrorMessage } from '@/lib/errors';
import OntDetailIcon from './OntDetailIcon.vue';

// Edita los mismos metadatos de la ONU; conserva el contrato de guardado.
const props = defineProps<{ ont: OltOnt; deviceId: string }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const oltStore = useOltStore();
const catalogsStore = useCatalogsStore();
const panel = ref<HTMLFormElement | null>(null);
let previousFocus: HTMLElement | null = null;
let previousOverflow = '';

function handleDialogKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
    return;
  }
  if (event.key !== 'Tab' || !panel.value) return;
  const targets = [...panel.value.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary')]
    .filter(el => el.getClientRects().length > 0);
  const first = targets[0], last = targets.at(-1);
  if (!first || !last) { event.preventDefault(); panel.value.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.value || !panel.value.contains(document.activeElement))) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !panel.value.contains(document.activeElement))) {
    event.preventDefault(); first.focus();
  }
}

const form = ref({
  zone_id: props.ont.zone_id ?? '',
  splitter: props.ont.splitter ?? '',
  splitter_port: props.ont.splitter_port ?? '',
  description: props.ont.description ?? '',
  address_comment: props.ont.address_comment ?? '',
  contact: props.ont.contact ?? '',
  latitude: props.ont.latitude != null ? String(props.ont.latitude) : '',
  longitude: props.ont.longitude != null ? String(props.ont.longitude) : '',
});

const saving = ref(false);
const error = ref<string | null>(null);

const newZoneName = ref('');
const creatingZone = ref(false);

const mapUrl = computed(() => {
  if (!form.value.latitude || !form.value.longitude) return null;
  return `https://www.google.com/maps?q=${form.value.latitude},${form.value.longitude}`;
});

onMounted(() => {
  if (!catalogsStore.zones.length) catalogsStore.fetchZones();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', handleDialogKey, true);
  panel.value?.focus();
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleDialogKey, true);
  document.body.style.overflow = previousOverflow;
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
});

async function handleCreateZone() {
  if (creatingZone.value) return;
  const name = newZoneName.value.trim();
  if (!name) return;
  creatingZone.value = true;
  try {
    const zone = await catalogsStore.createZone(name);
    form.value.zone_id = zone.id;
    newZoneName.value = '';
  } catch (e) {
    error.value = getErrorMessage(e, 'Error al crear la zona');
  } finally {
    creatingZone.value = false;
  }
}

async function handleSave() {
  if (saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    await oltStore.updateOntMeta(props.deviceId, props.ont.id, {
      zone_id: form.value.zone_id || null,
      splitter: form.value.splitter || null,
      splitter_port: form.value.splitter_port || null,
      description: form.value.description || null,
      address_comment: form.value.address_comment || null,
      contact: form.value.contact || null,
      latitude: form.value.latitude ? Number(form.value.latitude) : null,
      longitude: form.value.longitude ? Number(form.value.longitude) : null,
    });
    emit('saved');
  } catch (e) {
    error.value = getErrorMessage(e, 'Error al guardar');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay onu-edit-overlay" @click.self="emit('close')">
      <form ref="panel" class="onu-edit-panel" role="dialog" aria-modal="true" aria-labelledby="onu-edit-title" tabindex="-1" :aria-busy="saving" @submit.prevent="handleSave">
        <header class="onu-edit-header">
          <div class="onu-edit-icon"><OntDetailIcon name="edit" /></div>
          <div class="onu-edit-heading">
            <h2 id="onu-edit-title">Editar información</h2>
            <p>ONU {{ ont.serial }} <span aria-hidden="true">·</span> {{ ont.frame }}/{{ ont.slot }}/{{ ont.port }}:{{ ont.ont_id }}</p>
          </div>
          <button type="button" class="onu-edit-close" aria-label="Cerrar edición de ONU" @click="emit('close')"><OntDetailIcon name="close" /></button>
        </header>

        <div class="onu-edit-content">
          <fieldset class="onu-edit-section">
            <legend>Zona y topología</legend>
            <div class="onu-edit-grid">
              <div class="onu-edit-wide">
                <label for="onu-edit-zone">Zona</label>
                <select id="onu-edit-zone" v-model="form.zone_id" class="field-input">
                  <option value="">Sin zona</option>
                  <option v-for="z in catalogsStore.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
                </select>
                <details class="onu-edit-new-zone">
                  <summary>Crear una zona</summary>
                  <div class="onu-edit-create-row">
                    <div><label for="onu-edit-new-zone">Nombre de la nueva zona</label><input id="onu-edit-new-zone" v-model="newZoneName" placeholder="Escribe el nombre de la zona" class="field-input" /></div>
                    <button type="button" class="onu-edit-button" :disabled="!newZoneName.trim() || creatingZone" @click="handleCreateZone">{{ creatingZone ? 'Creando…' : 'Crear zona' }}</button>
                  </div>
                </details>
              </div>
              <div><label for="onu-edit-splitter">Splitter</label><input id="onu-edit-splitter" v-model="form.splitter" placeholder="Ej. NAP 2" class="field-input" aria-describedby="onu-edit-splitter-help" /></div>
              <div><label for="onu-edit-port">Puerto del splitter</label><input id="onu-edit-port" v-model="form.splitter_port" class="field-input" aria-describedby="onu-edit-splitter-help" /></div>
            </div>
            <p id="onu-edit-splitter-help" class="onu-edit-hint">Referencias de texto de la ONU. La asignación NAP real del contrato se gestiona desde la ficha del cliente.</p>
          </fieldset>

          <fieldset class="onu-edit-section">
            <legend>Datos de la ONU</legend>
            <div class="onu-edit-grid">
              <div><label for="onu-edit-name">Nombre / descripción</label><input id="onu-edit-name" v-model="form.description" class="field-input" /></div>
              <div><label for="onu-edit-contact">Contacto</label><input id="onu-edit-contact" v-model="form.contact" class="field-input" /></div>
              <div class="onu-edit-wide"><label for="onu-edit-address">Dirección o comentario</label><input id="onu-edit-address" v-model="form.address_comment" class="field-input" /></div>
            </div>
            <p class="onu-edit-hint">Estos datos pertenecen a la ONU. La ficha del cliente se edita por separado.</p>
          </fieldset>

          <fieldset class="onu-edit-section">
            <legend>Ubicación</legend>
            <div class="onu-edit-grid">
              <div><label for="onu-edit-latitude">Latitud</label><input id="onu-edit-latitude" v-model="form.latitude" type="text" inputmode="decimal" class="field-input" /></div>
              <div><label for="onu-edit-longitude">Longitud</label><input id="onu-edit-longitude" v-model="form.longitude" type="text" inputmode="decimal" class="field-input" /></div>
            </div>
            <a v-if="mapUrl" :href="mapUrl" target="_blank" rel="noopener" class="onu-edit-map">Ver ubicación en el mapa <span aria-hidden="true">↗</span></a>
          </fieldset>
        </div>
        <p v-if="error" class="onu-edit-error" role="alert">{{ error }}</p>
        <footer class="onu-edit-footer">
          <button type="button" class="onu-edit-button" @click="emit('close')">Cancelar</button>
          <button type="submit" :disabled="saving" class="onu-edit-button onu-edit-save"><OntDetailIcon name="edit" />{{ saving ? 'Guardando…' : 'Guardar cambios' }}</button>
        </footer>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.onu-edit-overlay { padding: 24px; }
.onu-edit-panel { display: flex; flex-direction: column; width: 100%; max-width: 720px; max-height: calc(100dvh - 48px); overflow: hidden; background: white; border: 1px solid #dce4ed; border-radius: 18px; box-shadow: 0 22px 72px #0f172a30; color: #334155; }
.onu-edit-header { display: flex; align-items: center; gap: 14px; flex: none; padding: 20px 24px; border-top: 4px solid #0284c7; border-bottom: 1px solid #e2e8f0; background: linear-gradient(110deg, #f0f9ff, white 65%); }
.onu-edit-icon { display: grid; place-items: center; width: 48px; height: 48px; flex: none; border-radius: 15px; background: #0284c7; color: white; box-shadow: 0 4px 10px #0284c724; }
.onu-edit-icon :deep(.onu-icon) { width: 25px; height: 25px; }
.onu-edit-heading { flex: 1; min-width: 0; }
.onu-edit-heading h2 { color: #0f172a; font-size: 23px; font-weight: 700; line-height: 1.3; }
.onu-edit-heading p { margin-top: 4px; color: #64748b; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.onu-edit-heading p span { margin: 0 4px; color: #94a3b8; }
.onu-edit-close { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 10px; color: #64748b; flex: none; cursor: pointer; }
.onu-edit-close:hover { background: #e0f2fe; color: #0369a1; }
.onu-edit-content { overflow-y: auto; min-height: 0; overscroll-behavior: contain; padding: 20px 26px; background: #fff; }
.onu-edit-section { padding: 0; border: none; min-width: 0; }
.onu-edit-section + .onu-edit-section { border-top: 1px solid #edf2f7; margin-top: 18px; padding-top: 16px; }
.onu-edit-section legend { float: left; width: 100%; padding: 0; margin-bottom: 12px; color: #0f172a; font-size: 15px; line-height: 1.4; font-weight: 650; }
.onu-edit-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px 18px; clear: both; }
.onu-edit-grid > div { min-width: 0; }
.onu-edit-wide { grid-column: 1 / -1; }
.onu-edit-panel label { display: block; color: #475569; font-size: 13px; font-weight: 500; margin-bottom: 6px; }
.onu-edit-panel .field-input { min-height: 41px; border-color: #cbd5e1; border-radius: 9px; font-size: 14px; color: #1e293b; }
.onu-edit-panel select.field-input { text-overflow: ellipsis; }
.onu-edit-hint { font-size: 12px; color: #64748b; line-height: 1.6; margin-top: 9px; overflow-wrap: anywhere; }
.onu-edit-new-zone { margin-top: 6px; }
.onu-edit-new-zone summary { display: list-item; width: fit-content; padding: 3px 0; font-size: 12px; font-weight: 500; color: #0369a1; cursor: pointer; }
.onu-edit-create-row { display: flex; align-items: flex-end; gap: 10px; padding: 12px; margin-top: 6px; background: #f0f9ff; border: 1px solid #e0f2fe; border-radius: 10px; }
.onu-edit-create-row > div { flex: 1; min-width: 0; }
.onu-edit-map { display: inline-flex; gap: 6px; color: #0369a1; font-size: 12px; font-weight: 500; margin-top: 10px; text-decoration: underline; text-underline-offset: 3px; }
.onu-edit-footer { display: flex; justify-content: flex-end; align-items: center; gap: 10px; padding: 13px 24px; border-top: 1px solid #e2e8f0; background: #f8fafc; flex: none; }
.onu-edit-button { display: inline-flex; justify-content: center; align-items: center; gap: 8px; min-height: 42px; padding: 10px 17px; font-size: 14px; line-height: 1.4; font-weight: 600; background: white; color: #475569; border: 1px solid #cbd5e1; border-radius: 10px; cursor: pointer; }
.onu-edit-button:hover:not(:disabled) { color: #0369a1; background: #f0f9ff; border-color: #7dd3fc; }
.onu-edit-save { color: white; background: #0284c7; border-color: #0284c7; box-shadow: 0 3px 8px #0284c725; }
.onu-edit-save:hover:not(:disabled) { background: #0369a1; border-color: #0369a1; color: white; }
.onu-edit-button:disabled { opacity: .6; cursor: wait; }
.onu-edit-create-row .onu-edit-button { font-size: 12px; min-height: 41px; padding: 9px 12px; }
.onu-edit-error { margin: 0 24px 12px; flex: none; padding: 10px 12px; border: 1px solid #fecaca; border-radius: 9px; color: #b91c1c; background: #fef2f2; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.onu-edit-panel :is(button, summary, a):focus-visible { outline: 3px solid #38bdf8; outline-offset: 3px; }
.onu-edit-panel:focus { outline: none; }
@media (min-width: 760px) {
  .onu-edit-content { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 24px; }
  .onu-edit-section + .onu-edit-section { margin-top: 0; padding-top: 0; border-top: none; }
  .onu-edit-section:nth-child(2) { border-left: 1px solid #edf2f7; padding-left: 24px; }
  .onu-edit-section:nth-child(2) .onu-edit-grid { grid-template-columns: 1fr; }
  .onu-edit-section:nth-child(3) { grid-column: 1 / -1; border-top: 1px solid #edf2f7; padding-top: 16px; }
}
@media (max-width: 640px) {
  .onu-edit-overlay { padding: 8px; }
  .onu-edit-panel { max-height: calc(100dvh - 16px); border-radius: 15px; }
  .onu-edit-header { padding: 16px; gap: 11px; }
  .onu-edit-icon { width: 42px; height: 42px; border-radius: 13px; }
  .onu-edit-heading h2 { font-size: 19px; }
  .onu-edit-heading p { font-size: 11px; }
  .onu-edit-close { width: 30px; }
  .onu-edit-content { padding: 18px 16px; }
  .onu-edit-grid { grid-template-columns: 1fr; gap: 12px; }
  .onu-edit-panel .field-input { min-height: 44px; font-size: 16px; }
  .onu-edit-footer { padding: 12px 16px; gap: 9px; }
  .onu-edit-footer .onu-edit-button { flex: 1; padding: 11px 10px; min-height: 44px; font-size: 13px; }
  .onu-edit-create-row { flex-wrap: wrap; }
  .onu-edit-create-row > div { flex-basis: 100%; }
  .onu-edit-create-row .onu-edit-button { width: 100%; min-height: 44px; }
  .onu-edit-error { margin: 0 16px 10px; }
}
</style>
