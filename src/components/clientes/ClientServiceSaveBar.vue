<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
defineProps<{ saving: boolean; error: string | null }>();
defineEmits<{ save: [] }>();
const bar = ref<HTMLElement | null>(null);
let observer: ResizeObserver | undefined;
let workspace: HTMLElement | null = null;
let frame = 0;
function measure() {
  workspace?.style.setProperty('--client-save-height', `${bar.value?.offsetHeight ?? 0}px`);
}
function revealFocusedField(event: FocusEvent) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !workspace?.contains(target) || !target.closest('[role="tabpanel"]')) return;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!bar.value || document.activeElement !== target) return;
    const toolbar = bar.value.getBoundingClientRect();
    const field = target.getBoundingClientRect();
    if (field.top < toolbar.bottom + 12 && field.bottom > 0) {
      window.scrollBy({ top: field.top - toolbar.bottom - 12, behavior: 'instant' });
    }
  });
}
onMounted(() => {
  workspace = bar.value?.closest<HTMLElement>('.client-workspace') ?? null;
  observer = new ResizeObserver(measure);
  if (bar.value) observer.observe(bar.value);
  document.addEventListener('focusin', revealFocusedField);
  measure();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
  document.removeEventListener('focusin', revealFocusedField);
  workspace?.style.removeProperty('--client-save-height');
});
</script>

<template>
  <div ref="bar" class="client-save" role="region" aria-label="Guardado del servicio" :aria-busy="saving">
    <div class="client-save-copy">
      <p>Guarda los campos de Datos del servicio y Ubicación.</p>
      <p v-if="error" class="client-save-error" role="alert">{{ error }}</p>
    </div>
    <button type="button" :disabled="saving" class="btn-primary shrink-0" @click="$emit('save')">{{ saving ? 'Guardando...' : 'Guardar cambios' }}</button>
  </div>
</template>
