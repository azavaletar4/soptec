<script setup lang="ts">
import type { Client } from '@/types/domain';
defineProps<{ client: Client; compact?: boolean }>();
const documents = { cedula: 'DNI', ruc: 'RUC', pasaporte: 'Pasaporte' };
const states = { prospect: 'Prospecto', active: 'Activo', suspended: 'Suspendido', retired: 'Baja' };
</script>

<template>
  <header class="client-identity" :class="{ 'client-identity-compact': compact }">
    <div class="client-avatar" aria-hidden="true">{{ client.first_name.charAt(0) }}{{ client.last_name.charAt(0) }}</div>
    <div class="client-person">
      <p class="client-eyebrow">Titular de los servicios</p>
      <h1>{{ client.first_name }} {{ client.last_name }}</h1>
      <div class="client-contact">
        <span>{{ documents[client.document_type] }} {{ client.document_number }}</span>
        <a v-if="client.phone" :href="`tel:${client.phone}`">{{ client.phone }}</a>
        <a v-if="client.phone_2" :href="`tel:${client.phone_2}`">{{ client.phone_2 }}</a>
        <a v-if="client.email" :href="`mailto:${client.email}`">{{ client.email }}</a>
        <span v-if="!client.phone && !client.email">Sin contacto registrado</span>
      </div>
      <p v-if="!compact && client.address" class="client-contact-address">Contacto: {{ client.address }}</p>
    </div>
    <div class="client-global">
      <div class="client-state"><span class="client-label">Estado del cliente</span><slot name="status"><strong>{{ states[client.status] }}</strong></slot></div>
      <div class="client-credit"><span class="client-label">Saldo a favor global · cliente</span><strong>S/ {{ Number(client.saldo_a_favor).toFixed(2) }}</strong><slot name="credit" /></div>
    </div>
    <div v-if="$slots.actions" class="client-identity-actions"><slot name="actions" /></div>
  </header>
</template>
