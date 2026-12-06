<script setup lang="ts">
defineProps<{ name: 'close' | 'signal' | 'edit' | 'config' | 'link' | 'network' | 'check' | 'onu' | 'back' }>();
const paths = {
  onu: 'M6 14h12a2 2 0 0 1 2 2v4H4v-4a2 2 0 0 1 2-2ZM12 14V9M9 9a4 4 0 0 1 6 0M6 6a8 8 0 0 1 12 0',
  back: 'm14 5-7 7 7 7',
  close: 'm6 6 12 12M6 18 18 6',
  signal: 'M3 12h4l3-8 4 16 3-8h4',
  edit: 'm16 3 5 5-12 12H4v-5L16 3ZM13 6l5 5',
  config: 'M14 2H5v20h14V7l-5-5ZM14 2v5h5M10 11l-3 3 3 3m4-6 3 3-3 3',
  link: 'm10 13 4-4M8 15l-2 2a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m4 0 2-2a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0',
  network: 'M9 3h6v6H9V3ZM3 15h6v6H3v-6Zm12 0h6v6h-6v-6ZM12 9v3m-6 3v-3h12v3',
  check: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1',
};
</script>

<template>
  <svg class="onu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]" /></svg>
</template>

<style scoped>
.onu-icon { width: 1.125rem; height: 1.125rem; flex: none; }
</style>
