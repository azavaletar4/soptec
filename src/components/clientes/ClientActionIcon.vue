<script setup lang="ts">
defineProps<{ name: 'courtesy' | 'power' | 'receipt' | 'advance' | 'camera' | 'ticket' | 'more' }>();
const paths = {
  courtesy: 'M3 8h18v4H3V8Zm2 4v9h14v-9M12 8v13M12 8H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z',
  power: 'M12 3v8M6.3 5.8a8 8 0 1 0 11.4 0',
  receipt: 'M7 3h10v18l-3-2-2 2-2-2-3 2V3ZM10 8h4M10 12h4M10 16h2M3 7v10',
  advance: 'M4 6h16v14H4V6ZM8 3v6m8-6v6M4 11h16M9 15h6m-3-3v6',
  camera: 'M4 7h4l2-3h4l2 3h4v13H4V7Zm12 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  ticket: 'M4 5h16v5a2 2 0 0 0 0 4v5H4v-5a2 2 0 0 0 0-4V5Zm9 3v8M8 9h2m-2 4h2',
  more: 'M5 12h.01M12 12h.01M19 12h.01M6 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm7 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm7 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
};
</script>

<template>
  <svg class="client-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]" /></svg>
</template>

<style scoped>
.client-action-icon { width: 19px; height: 19px; flex: none; }
</style>
