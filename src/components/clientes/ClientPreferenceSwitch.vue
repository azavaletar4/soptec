<script setup lang="ts">
defineProps<{ modelValue: boolean; disabled?: boolean; labelledby: string; describedby?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
function onChange(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <label class="client-preference-switch" :class="{ 'is-disabled': disabled }">
    <input type="checkbox" role="switch" :checked="modelValue" :aria-checked="modelValue"
      :disabled="disabled" :aria-labelledby="labelledby" :aria-describedby="describedby" @change="onChange" />
    <span class="client-switch-track" aria-hidden="true"><span /></span>
    <span class="client-switch-state">{{ modelValue ? 'Activado' : 'Desactivado' }}</span>
  </label>
</template>

<style scoped>
.client-preference-switch { position: relative; display: grid; justify-items: center; gap: 4px; flex: none; min-width: 82px; padding: 5px 2px; cursor: pointer; }
.client-preference-switch input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: inherit; margin: 0; }
.client-switch-track { width: 44px; height: 26px; border-radius: 99px; border: 1px solid #94a3b8; background: #cbd5e1; padding: 3px; }
.client-switch-track > span { display: block; width: 18px; height: 18px; border-radius: 50%; background: white; box-shadow: 0 1px 3px #0f172a20; transition: transform .15s; }
input:checked + .client-switch-track { background: #0284c7; border-color: #0284c7; }
input:checked + .client-switch-track > span { transform: translateX(18px); }
input:focus-visible + .client-switch-track { outline: 3px solid #38bdf8; outline-offset: 3px; }
.client-switch-state { font-size: 12px; color: #475569; line-height: 1.4; }
.is-disabled { cursor: not-allowed; opacity: .65; }
@media (prefers-reduced-motion: reduce) { .client-switch-track > span { transition: none; } }
</style>
