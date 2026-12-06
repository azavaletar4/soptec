<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import ClientActionIcon from './ClientActionIcon.vue';
const open = ref(false);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const menuId = useId();
function items() { return [...(menu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]; }
function close(restoreFocus = true) { open.value = false; if (restoreFocus) trigger.value?.focus(); }
async function show(last = false) { open.value = true; await nextTick(); const buttons = items(); (last ? buttons.at(-1) : buttons[0])?.focus(); }
function keydown(event: KeyboardEvent) {
  const buttons = items();
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  else if (event.key === 'Tab') close();
  else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
}
function outside(event: PointerEvent) { if (event.target instanceof Node && !root.value?.contains(event.target)) close(false); }
onMounted(() => document.addEventListener('pointerdown', outside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside));
</script>

<template>
  <div ref="root" class="client-service-menu">
    <button ref="trigger" type="button" class="client-more-actions" aria-haspopup="menu" :aria-controls="menuId" :aria-expanded="open" @click="open ? close() : show()" @keydown.down.prevent="show()" @keydown.up.prevent="show(true)"><ClientActionIcon name="more" />Más acciones</button>
    <div v-if="open" :id="menuId" ref="menu" class="client-service-menu-panel" role="menu" aria-label="Acciones del servicio" @keydown="keydown"><slot :close="close" /></div>
  </div>
</template>
