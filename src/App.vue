<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useTechTelemetry } from '@/composables/useTechTelemetry';

const route = useRoute();

// Rutas cuyo cambio de query (buscador, filtros, paginación) NUNCA debe
// remontar la vista — route.fullPath como key la destruye y recrea en cada
// router.replace, robando el foco de cualquier input en edición (bug real
// confirmado en Clientes/Inventario, 08/12/2026; mismo criterio ya aplicado
// a 'olt-detalle'). Cada vista en esta lista sincroniza su propio
// route.query con su estado reactivo (watcher dedicado, ver
// ClientesView.vue/InventarioView.vue/OltDetailView.vue) para que
// Atrás/Adelante del navegador sigan funcionando sin el remonte.
const NO_REMOUNT_ON_QUERY_CHANGE = new Set(['olt-detalle', 'clientes', 'inventario']);

// Fase 115: autoreporte de bateria/GPS del tecnico — vive aca (raiz, nunca
// se desmonta) y no en AppLayout/CampoLayout porque un tecnico pasa por
// AMBOS layouts (Operaciones de Hoy via AppLayout, App de Campo via
// CampoLayout) durante la misma sesion.
useTechTelemetry();
</script>

<template>
  <router-view v-slot="{ Component }">
    <component :is="Component" :key="NO_REMOUNT_ON_QUERY_CHANGE.has(route.name as string) ? route.path : route.fullPath" />
  </router-view>
</template>
