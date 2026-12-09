<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { formatPeruDateTime } from '@/lib/oltAlertPresentation';
import { friendlyInventoryErrorMessage, matchesEquipmentFilter, UNIT_LOCATION_LABELS } from '@/lib/inventoryPresentation';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/components/layout/AppLayout.vue';
import MoveAlbumMenu from '@/components/inventario/MoveAlbumMenu.vue';
import RecoveryModal from '@/components/inventario/RecoveryModal.vue';
import { useInventoryStore } from '@/stores/inventory';
import { useInventoryUnitsStore } from '@/stores/inventoryUnits';
import { useClientsStore } from '@/stores/clients';
import { useContractsStore } from '@/stores/contracts';
import { useCatalogsStore } from '@/stores/catalogs';
import { useAuthStore } from '@/stores/auth';
import { useAsyncAction } from '@/composables/useAsyncAction';
import { useConfirm } from '@/composables/useConfirm';
import { getErrorMessage } from '@/lib/errors';
import type {
  InventoryMovement,
  InventoryMovementType,
  InventoryUnit,
  InventoryUnitEvent,
  InventoryUnitStatus,
  ServiceContract,
} from '@/types/domain';

const route = useRoute();
const router = useRouter();
const inventoryStore = useInventoryStore();
const inventoryUnitsStore = useInventoryUnitsStore();
const clientsStore = useClientsStore();
const contractsStore = useContractsStore();
const catalogs = useCatalogsStore();
const auth = useAuthStore();
const { confirmDialog } = useConfirm();

const technicians = computed(() => catalogs.staff.filter((s) => s.role === 'TECNICO_RED'));

// Fase 58: eliminar productos/unidades y revertir el Kardex queda acotado a
// SUPERADMIN — ADMIN y el resto del staff conservan crear/editar productos
// y registrar movimientos (+Ingreso/-Egreso), pero ya no eliminan nada.
const canDelete = computed(() => auth.isAdminOrAbove);

const productId = computed(() => route.params.id as string);
const product = computed(() => inventoryStore.products.find((p) => p.id === productId.value));
const detailLoading = ref(true);
const detailError = ref<string | null>(null);
const productMissing = ref(false);
let detailEpoch = 0;

const movements = ref<InventoryMovement[]>([]);
const movementsLoading = ref(true);

const showEditModal = ref(false);
const editForm = ref({ name: '', category: '', unit: '', price: 0, min_stock: 0, purchase_date: '' });

const showMovementModal = ref(false);
const movementType = ref<InventoryMovementType>('ingreso');
const movementForm = ref({ quantity: 1, reason: '' });

const MOVEMENT_LABEL: Record<InventoryMovementType, string> = { ingreso: 'Ingreso', egreso: 'Egreso' };
const MOVEMENT_CLASS: Record<InventoryMovementType, string> = {
  ingreso: 'bg-green-500/15 text-green-600',
  egreso: 'bg-red-500/15 text-red-600',
};

const isLowStock = computed(() => !!product.value && product.value.current_stock <= product.value.min_stock);

async function loadMovements() {
  const epoch = detailEpoch, id = productId.value;
  movementsLoading.value = true;
  try {
    const result = await inventoryStore.fetchMovements(id);
    if (epoch === detailEpoch && id === productId.value) movements.value = result;
  } finally {
    if (epoch === detailEpoch) movementsLoading.value = false;
  }
}

// ---- Revertir un movimiento del Kardex (Fase 58, solo SUPERADMIN) ----
// El Kardex es insert-only (no se borra ninguna fila): "eliminar" un
// movimiento en realidad inserta el movimiento opuesto, que recalcula el
// stock solo (mismo trigger de siempre). La fila original se conserva
// tachada para auditoria.
const revertingId = ref<string | null>(null);
const revertError = ref<string | null>(null);
const revertedSourceIds = computed(() => new Set(movements.value.map((m) => m.reverses_movement_id).filter((id): id is string => !!id)));

async function handleRevertMovement(m: InventoryMovement) {
  if (!canDelete.value) return;
  const ok = await confirmDialog({
    title: 'Revertir movimiento del Kardex',
    message:
      '¿Revertir este movimiento? Se registrará un movimiento inverso y el stock actual se recalculará automáticamente. El registro original se conserva (tachado) para auditoría.',
    danger: true,
  });
  if (!ok) return;
  revertingId.value = m.id;
  revertError.value = null;
  try {
    await inventoryStore.revertMovement(m);
    await loadMovements();
  } catch (e) {
    revertError.value = getErrorMessage(e, 'Error al revertir el movimiento');
  } finally {
    revertingId.value = null;
  }
}

// ---- Unidades serializadas (control por numero de serie / MAC) ----
const units = ref<InventoryUnit[]>([]);
const unitsLoading = ref(true);
const equipmentQuery = ref(''), equipmentStatus = ref(''), equipmentPage = ref(0);
watch([equipmentQuery, equipmentStatus], () => { equipmentPage.value = 0; });

const UNIT_STATUS_LABEL: Record<InventoryUnitStatus, string> = {
  in_stock: 'En bodega',
  assigned: 'Asignado',
  damaged: 'Dañado',
  in_repair: 'En reparación',
  retired: 'Dado de baja',
  en_recupero: 'Por Recoger',
  pending_approval: 'Pendiente de aprobación',
  with_technician: 'En custodia de técnico',
  pending_return: 'Devolución en espera',
};
const UNIT_STATUS_CLASS: Record<InventoryUnitStatus, string> = {
  in_stock: 'bg-green-500/15 text-green-600',
  assigned: 'bg-sky-500/15 text-sky-700',
  damaged: 'bg-red-500/15 text-red-600',
  in_repair: 'bg-amber-500/15 text-amber-700',
  retired: 'bg-slate-500/15 text-slate-600',
  en_recupero: 'bg-rose-500/15 text-rose-700',
  pending_approval: 'bg-orange-500/15 text-orange-700',
  with_technician: 'bg-indigo-500/15 text-indigo-700',
  pending_return: 'bg-orange-500/15 text-orange-700',
};

const unitKpis = computed(() => {
  const counts: Record<string, number> = {};
  for (const u of units.value) counts[u.status] = (counts[u.status] ?? 0) + 1;
  return {
    total: units.value.length,
    in_stock: counts.in_stock ?? 0,
    assigned: counts.assigned ?? 0,
    damaged: counts.damaged ?? 0,
    in_repair: counts.in_repair ?? 0,
    retired: counts.retired ?? 0,
    en_recupero: counts.en_recupero ?? 0,
    custody: (counts.with_technician ?? 0) + (counts.pending_return ?? 0),
    review: counts.pending_approval ?? 0,
  };
});

const UNIT_STATUS_SORT_ORDER: Record<InventoryUnitStatus, number> = {
  in_stock: 0,
  in_repair: 1,
  damaged: 2,
  en_recupero: 3,
  pending_approval: 4,
  with_technician: 5,
  pending_return: 6,
  assigned: 7,
  retired: 8,
};

const sortedUnits = computed(() =>
  units.value.filter(unit => matchesEquipmentFilter(unit, equipmentQuery.value, equipmentStatus.value)).sort((a, b) => UNIT_STATUS_SORT_ORDER[a.status] - UNIT_STATUS_SORT_ORDER[b.status]),
);
const visibleUnits = computed(() => sortedUnits.value.slice(equipmentPage.value * 25, (equipmentPage.value + 1) * 25));

const unitsError = ref<string | null>(null);

async function loadUnits() {
  const epoch = detailEpoch, id = productId.value;
  unitsLoading.value = true;
  try {
    const result = await inventoryUnitsStore.fetchUnitsByProduct(id, { includeCustodyProfile: true });
    if (epoch !== detailEpoch || id !== productId.value) return;
    units.value = result;
    equipmentPage.value = Math.min(equipmentPage.value, Math.max(0, Math.ceil(sortedUnits.value.length / 25) - 1));
  } finally {
    if (epoch === detailEpoch) unitsLoading.value = false;
  }
}

const showUnitModal = ref(false);
const unitForm = ref({ serial_number: '', mac_address: '', notes: '' });
const unitSaving = ref(false);
const unitFormError = ref<string | null>(null);

function openCreateUnit() {
  unitForm.value = { serial_number: '', mac_address: '', notes: '' };
  unitFormError.value = null;
  showUnitModal.value = true;
}

async function handleCreateUnit() {
  if (!unitForm.value.serial_number.trim() && !unitForm.value.mac_address.trim()) {
    unitFormError.value = 'Ingresa al menos el número de serie o la dirección MAC';
    return;
  }
  unitSaving.value = true;
  unitFormError.value = null;
  try {
    await inventoryUnitsStore.createUnit({
      productId: productId.value,
      serialNumber: unitForm.value.serial_number.trim(),
      macAddress: unitForm.value.mac_address.trim(),
      notes: unitForm.value.notes.trim(),
    });
    showUnitModal.value = false;
    await loadUnits();
  } catch (e) {
    unitFormError.value = getErrorMessage(e, 'Error al registrar el equipo (revisa que la serie/MAC no esté repetida)');
  } finally {
    unitSaving.value = false;
  }
}

// ---- Editar equipo (serie/MAC/notas) ----
const showEditUnitModal = ref(false);
const editUnitTarget = ref<InventoryUnit | null>(null);
const editUnitForm = ref({ serial_number: '', mac_address: '', notes: '' });
const editUnitSaving = ref(false);
const editUnitError = ref<string | null>(null);

function openEditUnit(unit: InventoryUnit) {
  editUnitTarget.value = unit;
  editUnitForm.value = {
    serial_number: unit.serial_number ?? '',
    mac_address: unit.mac_address ?? '',
    notes: unit.notes ?? '',
  };
  editUnitError.value = null;
  showEditUnitModal.value = true;
}

async function handleEditUnit() {
  if (!editUnitTarget.value) return;
  if (!editUnitForm.value.serial_number.trim() && !editUnitForm.value.mac_address.trim()) {
    editUnitError.value = 'Ingresa al menos el número de serie o la dirección MAC';
    return;
  }
  editUnitSaving.value = true;
  editUnitError.value = null;
  try {
    await inventoryUnitsStore.updateUnit(editUnitTarget.value.id, {
      serialNumber: editUnitForm.value.serial_number.trim(),
      macAddress: editUnitForm.value.mac_address.trim(),
      notes: editUnitForm.value.notes.trim(),
    });
    showEditUnitModal.value = false;
    await loadUnits();
  } catch (e) {
    editUnitError.value = getErrorMessage(e, 'Error al actualizar el equipo (revisa que la serie/MAC no esté repetida)');
  } finally {
    editUnitSaving.value = false;
  }
}

// ---- Asignar a cliente ----
const showAssignModal = ref(false);
const assignUnitTarget = ref<InventoryUnit | null>(null);
const assignClientFilter = ref('');
const assignClientId = ref('');
const assignContractId = ref('');
const assignContracts = ref<ServiceContract[]>([]);
const loadingAssignContracts = ref(false);
const assignSaving = ref(false);
const assignError = ref<string | null>(null);

const filteredAssignClients = computed(() => {
  const q = assignClientFilter.value.trim().toLowerCase();
  const list = clientsStore.clients;
  if (!q) return list.slice(0, 30);
  return list.filter((c) => `${c.first_name} ${c.last_name} ${c.document_number}`.toLowerCase().includes(q)).slice(0, 30);
});

async function openAssign(unit: InventoryUnit) {
  assignUnitTarget.value = unit;
  assignClientFilter.value = '';
  assignClientId.value = '';
  assignContractId.value = '';
  assignContracts.value = [];
  assignError.value = null;
  showAssignModal.value = true;
  if (!clientsStore.clients.length) await clientsStore.fetchClients();
}

// Un cliente puede tener mas de un servicio (Fase 37): al elegirlo, se
// carga sus contratos para que el equipo quede vinculado al que
// corresponde y no se mezcle con el de otra linea del mismo cliente.
async function onAssignClientChange() {
  assignContractId.value = '';
  assignContracts.value = [];
  if (!assignClientId.value) return;
  loadingAssignContracts.value = true;
  try {
    assignContracts.value = await contractsStore.fetchContractsByClient(assignClientId.value);
    if (assignContracts.value.length === 1) assignContractId.value = assignContracts.value[0].id;
  } finally {
    loadingAssignContracts.value = false;
  }
}

async function handleAssign() {
  if (!assignUnitTarget.value || !assignClientId.value) return;
  if (!await confirmDialog({ title: 'Confirmar asignación a cliente', message: 'Se registrará un movimiento y el equipo dejará de estar disponible en almacén. Confirma que corresponde al cliente y servicio elegidos.' })) return;
  assignSaving.value = true;
  assignError.value = null;
  try {
    await inventoryUnitsStore.assignUnit(assignUnitTarget.value.id, assignClientId.value, {
      contractId: assignContractId.value || undefined,
    });
    showAssignModal.value = false;
    await loadUnits();
  } catch (e) {
    assignError.value = getErrorMessage(e, 'Error al asignar el equipo');
  } finally {
    assignSaving.value = false;
  }
}

// ---- Averiado / Mantenimiento / devolucion en buen estado ----
const showReturnModal = ref(false);
const returnUnitTarget = ref<InventoryUnit | null>(null);
const returnForm = ref({ condition: 'in_stock' as 'in_stock' | 'damaged' | 'in_repair', reason: '' });
const returnSaving = ref(false);
const returnError = ref<string | null>(null);

function openReturn(unit: InventoryUnit) {
  returnUnitTarget.value = unit;
  returnForm.value = { condition: 'damaged', reason: '' };
  returnError.value = null;
  showReturnModal.value = true;
}

async function handleReturn() {
  if (!returnUnitTarget.value) return;
  if (!await confirmDialog({ title: 'Confirmar recepción o cambio de estado', message: `Se registrará el estado ${UNIT_LOCATION_LABELS[returnForm.value.condition]}. Confirma la condición física del equipo.`, danger: true })) return;
  returnSaving.value = true;
  returnError.value = null;
  try {
    await inventoryUnitsStore.returnUnit(
      returnUnitTarget.value.id,
      returnForm.value.condition,
      returnForm.value.reason || undefined,
      returnUnitTarget.value.client_id ?? undefined,
    );
    showReturnModal.value = false;
    await loadUnits();
  } catch (e) {
    returnError.value = friendlyInventoryErrorMessage(e, getErrorMessage(e, 'Error al registrar el movimiento'));
  } finally {
    returnSaving.value = false;
  }
}

// ---- Marcar para Recupero (Fase 51): baja de servicio, recojo pendiente ----
const showRecoveryModal = ref(false);
const recoveryUnitTarget = ref<InventoryUnit | null>(null);
const recoveryError = ref<string | null>(null);

function openRecovery(unit: InventoryUnit) {
  recoveryUnitTarget.value = unit;
  recoveryError.value = null;
  showRecoveryModal.value = true;
}

async function handleRecoveryConfirm(payload: { technicianId: string; reason: string }) {
  if (!recoveryUnitTarget.value) return;
  try {
    await inventoryUnitsStore.markForRecovery(recoveryUnitTarget.value.id, {
      clientId: recoveryUnitTarget.value.client_id ?? undefined,
      technicianId: payload.technicianId,
      reason: payload.reason,
    });
    showRecoveryModal.value = false;
    await loadUnits();
  } catch (e) {
    recoveryError.value = friendlyInventoryErrorMessage(e, getErrorMessage(e, 'Error al marcar el equipo para recupero'));
  }
}

async function handleMarkRepaired(unit: InventoryUnit) {
  if (!await confirmDialog({ title: 'Confirmar equipo reparado', message: 'El equipo volverá a estar disponible en almacén y se registrará un movimiento.' })) return;
  try {
    await inventoryUnitsStore.markRepaired(unit.id);
    await loadUnits();
  } catch (e) {
    unitsError.value = friendlyInventoryErrorMessage(e, getErrorMessage(e, 'Error al marcar el equipo como reparado'));
  }
}

async function handleRetire(unit: InventoryUnit) {
  if (!confirm('¿Dar de baja este equipo? Ya no podrá reasignarse.')) return;
  try {
    await inventoryUnitsStore.retireUnit(unit.id);
    await loadUnits();
  } catch (e) {
    unitsError.value = friendlyInventoryErrorMessage(e, getErrorMessage(e, 'Error al dar de baja el equipo'));
  }
}

// Correccion manual de emergencia (Fase 59, solo SUPERADMIN): por si un
// equipo quedo trabado en un estado que no es "en bodega" por un error (ej.
// una instalacion eliminada antes de que existiera la devolucion
// automatica) y necesita volver a disponible ya, sin pasar por el flujo de
// devolucion/reparacion normal. Reusa markRepaired (mismo destino: in_stock).
async function handleForceAvailable(unit: InventoryUnit) {
  if (!canDelete.value) return;
  const ok = await confirmDialog({
    title: 'Marcar equipo disponible',
    message: '¿Forzar este equipo a "Disponible / en bodega"? Úsalo solo para corregir un estado que quedó mal por error.',
    danger: true,
  });
  if (!ok) return;
  try {
    await inventoryUnitsStore.markRepaired(unit.id, 'Corrección manual de SUPERADMIN: marcado disponible');
    await loadUnits();
  } catch (e) {
    unitsError.value = friendlyInventoryErrorMessage(e, getErrorMessage(e, 'Error al marcar el equipo disponible'));
  }
}

// Borrado real (no "dar de baja"): para limpiar equipos de prueba, no
// bajas reales — esas van por handleRetire, que conserva el historial.
async function handleDeleteUnit(unit: InventoryUnit) {
  const label = unit.serial_number || unit.mac_address || 'este equipo';
  if (!confirm(`¿Eliminar definitivamente ${label}? Esta acción no se puede deshacer (borra su historial).`)) return;
  try {
    await inventoryUnitsStore.deleteUnit(unit.id);
    await loadUnits();
  } catch (e) {
    unitsError.value = getErrorMessage(e, 'Error al eliminar el equipo');
  }
}

// ---- Historial (kardex) por unidad ----
const showHistoryModal = ref(false);
const historyUnitTarget = ref<InventoryUnit | null>(null);
const historyEvents = ref<InventoryUnitEvent[]>([]);
const historyLoading = ref(false);
const historyError = ref<string | null>(null);

async function openHistory(unit: InventoryUnit) {
  historyUnitTarget.value = unit;
  showHistoryModal.value = true;
  historyLoading.value = true;
  historyEvents.value = [];
  historyError.value = null;
  try {
    historyEvents.value = await inventoryUnitsStore.fetchEvents(unit.id);
  } catch (e) {
    historyError.value = getErrorMessage(e, 'No se pudo cargar el historial del equipo');
  } finally {
    historyLoading.value = false;
  }
}

async function openLinkedEquipment() {
  const unitId = typeof route.query.unit === 'string' ? route.query.unit : null;
  if (!unitId) return;
  const unit = units.value.find(item => item.id === unitId && item.product_id === productId.value);
  if (unit) await openHistory(unit);
}
watch(() => route.query.unit, openLinkedEquipment);

// ---- Menu de acciones por fila (Fase 83) ----
// Antes cada fila mostraba todos sus botones sueltos en la celda: con varios
// estados a la vez (Recupero, Averiado, Marcar Disponible...) quedaba
// amontonado. Se reemplaza por un solo boton "⋮" que abre un menu, teleportado
// a <body> y posicionado con las coordenadas reales del boton (no con
// absolute dentro de la celda) para que no lo recorte el overflow-x-auto de
// .table-shell.
const actionsMenuUnit = ref<InventoryUnit | null>(null);
const actionsMenuStyle = ref({ top: '0px', left: '0px' });

function toggleActionsMenu(unit: InventoryUnit, event: MouseEvent) {
  if (actionsMenuUnit.value?.id === unit.id) {
    actionsMenuUnit.value = null;
    return;
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const MENU_WIDTH = 220;
  const MENU_HEIGHT_ESTIMATE = 260;
  const openUpwards = rect.bottom + MENU_HEIGHT_ESTIMATE > window.innerHeight;
  actionsMenuStyle.value = {
    left: `${Math.max(8, rect.right - MENU_WIDTH)}px`,
    top: openUpwards ? `${rect.top - MENU_HEIGHT_ESTIMATE}px` : `${rect.bottom + 4}px`,
  };
  actionsMenuUnit.value = unit;
}

function closeActionsMenu() {
  actionsMenuUnit.value = null;
}

function runUnitAction(action: (unit: InventoryUnit) => void, unit: InventoryUnit) {
  closeActionsMenu();
  action(unit);
}

async function loadDetail() {
  const epoch = ++detailEpoch, id = productId.value;
  detailLoading.value = true;
  detailError.value = null;
  productMissing.value = false;
  try {
    const loaded = await inventoryStore.fetchProduct(id);
    if (epoch !== detailEpoch) return;
    if (!loaded) { productMissing.value = true; return; }
    await Promise.all([
      inventoryStore.categories.length ? Promise.resolve() : inventoryStore.fetchCategories(),
      catalogs.fetchStaff(),
      loaded.is_serialized ? loadUnits() : loadMovements(),
    ]);
    if (epoch === detailEpoch && loaded.is_serialized) await openLinkedEquipment();
  } catch {
    if (epoch === detailEpoch) detailError.value = 'No se pudieron actualizar los datos. Comprueba tu conexión y sesión e inténtalo de nuevo.';
  } finally {
    if (epoch === detailEpoch) detailLoading.value = false;
  }
}
watch([productId, () => auth.user?.id, () => auth.role], () => {
  units.value = []; movements.value = [];
  showHistoryModal.value = false; historyEvents.value = [];
  closeActionsMenu();
  void loadDetail();
}, { immediate: true, flush: 'sync' });
onBeforeUnmount(() => { detailEpoch++; });

// ---- Mover a otro álbum (Fase 44) — solo cambia category_id, no toca inventory_units ni clientes ----
const showMoveMenu = ref(false);
const moveError = ref<string | null>(null);
async function moveToCategory(categoryId: string) {
  if (!product.value) return;
  if (!await confirmDialog({ title: 'Cambiar categoría del modelo', message: 'Cambia la categoría de este producto. No cambia la ubicación de sus unidades.' })) return;
  try {
    await inventoryStore.updateProductCategory(product.value.id, categoryId);
    showMoveMenu.value = false;
  } catch (e) {
    moveError.value = getErrorMessage(e, 'Error al mover el producto de álbum');
  }
}

function openEdit() {
  if (!product.value) return;
  editForm.value = {
    name: product.value.name,
    category: product.value.category ?? '',
    unit: product.value.unit,
    price: Number(product.value.price),
    min_stock: Number(product.value.min_stock),
    purchase_date: product.value.purchase_date ?? '',
  };
  editError.value = null;
  showEditModal.value = true;
}

// useAsyncAction (mismo molde que las otras pantallas) — esta pantalla
// tiene varios formularios parecidos (unidad, asignar, devolver...); este es
// el primero migrado, los demas quedan para otra pasada.
const { loading: editSaving, error: editError, run: submitEdit } = useAsyncAction(async () => {
  if (!product.value) return;
  await inventoryStore.updateProduct(product.value.id, {
    name: editForm.value.name,
    category: editForm.value.category || null,
    unit: editForm.value.unit,
    price: editForm.value.price,
    min_stock: editForm.value.min_stock,
    purchase_date: editForm.value.purchase_date || null,
  });
}, 'Error al actualizar el producto');

async function handleEdit() {
  await submitEdit();
  if (!editError.value) showEditModal.value = false;
}

function openMovement(type: InventoryMovementType) {
  movementType.value = type;
  movementForm.value = { quantity: 1, reason: '' };
  movementError.value = null;
  showMovementModal.value = true;
}

// useAsyncAction (segundo de los ~7 formularios de esta vista migrados al
// molde — ver comentario junto a handleEdit).
const { loading: movementSaving, error: movementError, run: submitMovement } = useAsyncAction(async () => {
  if (!product.value) return;
  await inventoryStore.registerMovement({
    productId: product.value.id,
    type: movementType.value,
    quantity: movementForm.value.quantity,
    reason: movementForm.value.reason,
  });
  await loadMovements();
}, 'Error al registrar el movimiento');

async function handleMovement() {
  if (!product.value || movementForm.value.quantity <= 0) {
    movementError.value = 'La cantidad debe ser mayor a 0';
    return;
  }
  if (!await confirmDialog({ title: 'Confirmar movimiento de existencias', message: `Se registrará ${MOVEMENT_LABEL[movementType.value]} de ${movementForm.value.quantity} ${product.value.unit}. Esta operación cambia las existencias.`, danger: movementType.value === 'egreso' })) return;
  await submitMovement();
  if (!movementError.value) showMovementModal.value = false;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
}

async function handleDeleteProduct() {
  if (!product.value || !canDelete.value) return;
  const ok = confirm(`¿Eliminar "${product.value.name}"? Dejará de aparecer en el inventario, pero se conserva su historial (Kardex/equipos) para auditoría.`);
  if (!ok) return;
  try {
    await inventoryStore.deactivateProduct(product.value.id);
    router.push('/inventario');
  } catch (e) {
    inventoryStore.error = getErrorMessage(e, 'Error al eliminar el producto');
  }
}
</script>

<template>
  <AppLayout>
    <button class="text-sm text-slate-600 hover:text-slate-900 mb-4" @click="router.push(typeof route.query.returnTo === 'string' && /^\/inventario(?:\/custodia|\/conciliacion|\/album\/[a-z0-9_-]+)?(?:\?|$)/.test(route.query.returnTo) ? route.query.returnTo : '/inventario')">← Volver a Inventario</button>

    <p v-if="detailLoading" class="text-slate-500" role="status">Cargando datos del producto...</p>
    <div v-if="detailError" class="surface p-4 mb-4" role="alert">
      <p>{{ detailError }}</p>
      <p v-if="product" class="text-sm text-slate-500">Se muestran los últimos datos cargados.</p>
      <button class="btn-secondary mt-2" @click="loadDetail">Reintentar</button>
    </div>
    <div v-if="!detailLoading && !detailError && productMissing" class="text-slate-500">Producto no encontrado o no disponible para tu sesión.</div>
    <div v-if="!product && !detailLoading && !detailError && !productMissing" class="surface p-4" role="status">
      <p>Los datos del producto no están disponibles temporalmente.</p>
      <button class="btn-secondary mt-2" @click="loadDetail">Reintentar</button>
    </div>
    <template v-if="product">
      <div class="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h1 class="text-2xl font-semibold mb-1">
            <span v-if="product.inventory_categories">{{ product.inventory_categories.icon }}</span> {{ product.name }}
          </h1>
          <p class="text-slate-600 text-sm">
            {{ product.inventory_categories?.name ?? product.category ?? 'Sin álbum' }} · {{ product.unit }} · S/ {{ Number(product.price).toFixed(2) }}
            <span v-if="product.purchase_date"> · Compra: {{ product.purchase_date }}</span>
          </p>
          <p v-if="moveError" class="text-xs text-red-600 mt-1">{{ moveError }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <router-link to="/inventario/conciliacion" class="btn-secondary">Revisar diferencias</router-link>
          <button class="btn-secondary" @click="showMoveMenu = true">🔀 Mover a otro álbum</button>
          <button class="btn-secondary" @click="openEdit">Editar producto</button>
          <button v-if="canDelete" class="px-3 py-1.5 rounded-lg text-sm text-red-600 hover:bg-red-500/10" @click="handleDeleteProduct">Eliminar</button>
        </div>
      </div>

      <p v-if="inventoryStore.error" class="mb-4 text-sm text-red-600">{{ inventoryStore.error }}</p>

      <template v-if="!product.is_serialized">
        <div class="grid gap-4 mb-6" style="grid-template-columns: repeat(auto-fit, minmax(180px, 1fr))">
          <div class="surface p-4">
            <div class="text-3xl font-bold" :class="isLowStock ? 'text-amber-600' : 'text-green-600'">{{ product.current_stock }}</div>
            <div class="text-xs text-slate-500 mt-1">Stock actual ({{ product.unit }})</div>
          </div>
          <div class="surface p-4">
            <div class="text-3xl font-bold text-slate-700">{{ product.min_stock }}</div>
            <div class="text-xs text-slate-500 mt-1">Stock mínimo</div>
          </div>
          <div class="surface p-4 flex items-center gap-2">
            <button class="btn-primary flex-1" @click="openMovement('ingreso')">+ Ingreso</button>
            <button class="btn-secondary flex-1" @click="openMovement('egreso')">− Egreso</button>
          </div>
        </div>

        <p v-if="isLowStock" class="text-sm text-amber-600 mb-4">⚠ El stock está en o por debajo del mínimo configurado.</p>

        <h2 class="text-lg font-semibold mb-3">Kardex</h2>
        <p v-if="revertError" class="text-sm text-red-600 mb-2">{{ revertError }}</p>
        <div class="table-shell">
          <table class="w-full text-sm min-w-[680px]">
            <thead class="bg-slate-100 text-slate-600 text-xs uppercase">
              <tr>
                <th class="text-left px-4 py-3">Fecha</th>
                <th class="text-left px-4 py-3">Tipo</th>
                <th class="text-right px-4 py-3">Cantidad</th>
                <th class="text-right px-4 py-3">Saldo</th>
                <th class="text-left px-4 py-3">Motivo</th>
                <th class="text-left px-4 py-3">Usuario</th>
                <th v-if="canDelete" class="text-right px-4 py-3">Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="movementsLoading">
                <td :colspan="canDelete ? 7 : 6" class="px-4 py-6 text-center text-slate-500">Cargando...</td>
              </tr>
              <tr v-else-if="!movements.length">
                <td :colspan="canDelete ? 7 : 6" class="px-4 py-6 text-center text-slate-500">Sin movimientos todavía.</td>
              </tr>
              <tr
                v-for="m in movements"
                :key="m.id"
                class="border-t border-slate-200"
                :class="{ 'opacity-50': revertedSourceIds.has(m.id) }"
              >
                <td class="px-4 py-3 text-slate-500 text-xs">{{ formatDate(m.created_at) }}</td>
                <td class="px-4 py-3">
                  <span class="badge" :class="MOVEMENT_CLASS[m.movement_type]">{{ MOVEMENT_LABEL[m.movement_type] }}</span>
                  <span v-if="m.reverses_movement_id" class="badge ml-1 bg-slate-500/15 text-slate-600">reversión</span>
                </td>
                <td class="px-4 py-3 text-right font-mono" :class="{ 'line-through': revertedSourceIds.has(m.id) }">
                  {{ m.movement_type === 'ingreso' ? '+' : '−' }}{{ m.quantity }}
                </td>
                <td class="px-4 py-3 text-right font-mono text-slate-900">{{ m.balance_after }}</td>
                <td class="px-4 py-3 text-slate-600">{{ m.reason ?? '—' }}</td>
                <td class="px-4 py-3 text-slate-600 text-xs">{{ m.author?.full_name || m.author?.email || '—' }}</td>
                <td v-if="canDelete" class="px-4 py-3 text-right">
                  <span v-if="revertedSourceIds.has(m.id)" class="text-xs text-slate-400">Ya revertido</span>
                  <button
                    v-else
                    type="button"
                    class="text-rose-600 hover:text-rose-700 disabled:opacity-50"
                    :disabled="revertingId === m.id"
                    title="Revertir este movimiento"
                    @click="handleRevertMovement(m)"
                  >
                    🗑️
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else>
        <div class="surface p-4 mb-4 text-sm text-slate-600"><strong>Modelo: {{ product.name }}.</strong> Cada fila representa una unidad física. Los indicadores muestran estados registrados, no confirman la ubicación física. Las diferencias se revisan en Conciliación.</div>
        <div class="grid gap-4 mb-6" style="grid-template-columns: repeat(auto-fit, minmax(140px, 1fr))">
          <div class="surface p-4">
            <div class="text-2xl font-bold text-slate-900">{{ unitKpis.total }}</div>
            <div class="text-xs text-slate-500 mt-1">Total equipos</div>
          </div>
          <div class="surface p-4">
            <div class="text-2xl font-bold text-green-600">{{ unitKpis.in_stock }}</div>
            <div class="text-xs text-slate-500 mt-1">En bodega</div>
          </div>
          <div class="surface p-4">
            <div class="text-2xl font-bold text-sky-600">{{ unitKpis.assigned }}</div>
            <div class="text-xs text-slate-500 mt-1">Asignados</div>
          </div>
          <div class="surface p-4">
            <div class="text-2xl font-bold text-rose-600">{{ unitKpis.en_recupero }}</div>
            <div class="text-xs text-slate-500 mt-1">Por Recoger</div>
          </div>
          <div class="surface p-4">
            <div class="text-2xl font-bold text-amber-600">{{ unitKpis.damaged + unitKpis.in_repair }}</div>
            <div class="text-xs text-slate-500 mt-1">Averiados / En Reparación</div>
          </div>
          <div class="surface p-4 flex items-center">
            <button class="btn-primary w-full" @click="openCreateUnit">+ Registrar equipo</button>
          </div>
          <div class="surface p-4"><div class="text-2xl font-bold text-indigo-700">{{ unitKpis.custody }}</div><div class="text-xs text-slate-500 mt-1">Bajo custodia (incluye devolución pendiente)</div></div>
          <div class="surface p-4"><div class="text-2xl font-bold text-amber-700">{{ unitKpis.review }}</div><div class="text-xs text-slate-500 mt-1">Por revisar / pendiente de aprobación</div></div>
        </div>

        <p v-if="unitsError" class="text-sm text-red-600 mb-3">{{ unitsError }}</p>
        <p v-if="recoveryError" class="text-sm text-red-600 mb-3">{{ recoveryError }}</p>

        <h2 class="text-lg font-semibold mb-3">Equipos (serie / MAC)</h2>
        <div class="flex flex-wrap gap-3 mb-3">
          <label class="text-xs flex-1 min-w-[180px]">Buscar unidad<input v-model="equipmentQuery" class="field-input mt-1" placeholder="Serie, MAC o cliente" /></label>
          <label class="text-xs">Ubicación / estado<select v-model="equipmentStatus" class="field-input mt-1"><option value="">Todos los estados</option><option v-for="(label, value) in UNIT_LOCATION_LABELS" :key="value" :value="value">{{ label }}</option></select></label>
        </div>
        <p class="text-xs text-slate-500 mb-3">{{ sortedUnits.length }} de {{ units.length }} unidades · Los filtros no cambian los totales.</p>
        <div class="table-shell">
          <table class="w-full text-sm min-w-[760px]">
            <thead class="bg-slate-100 text-slate-600 text-xs uppercase">
              <tr>
                <th class="text-left px-4 py-3">Serie</th>
                <th class="text-left px-4 py-3">MAC</th>
                <th class="text-left px-4 py-3">Estado</th>
                <th class="text-left px-4 py-3">Cliente o técnico vinculado</th>
                <th class="text-left px-4 py-3">Notas</th>
                <th class="text-center px-4 py-3">Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="unitsLoading">
                <td colspan="6" class="px-4 py-6 text-center text-slate-500">Cargando...</td>
              </tr>
              <tr v-else-if="!sortedUnits.length">
                <td colspan="6" class="px-4 py-6 text-center text-slate-500">Sin equipos que coincidan con los filtros.</td>
              </tr>
              <tr v-for="u in visibleUnits" :key="u.id" class="border-t border-slate-200">
                <td class="px-4 py-3 font-mono text-xs"><button class="text-sky-700 underline" @click="openHistory(u)">{{ u.serial_number || 'Ver Kardex' }}</button></td>
                <td class="px-4 py-3 font-mono text-xs whitespace-nowrap"><button class="text-sky-700 underline" @click="openHistory(u)">{{ u.mac_address || '—' }}</button></td>
                <td class="px-4 py-3">
                  <span class="badge" :class="UNIT_STATUS_CLASS[u.status]">{{ UNIT_STATUS_LABEL[u.status] }}</span>
                </td>
                <td class="px-4 py-3 text-slate-600">
                  <router-link v-if="u.clients" :to="`/clientes/${u.clients.id}`" class="text-sky-600 hover:underline">
                    {{ u.clients.first_name }} {{ u.clients.last_name }}
                  </router-link>
                  <span v-else-if="u.custody_technician_id && u.custody_profile?.id === u.custody_technician_id">Técnico: {{ u.custody_profile.full_name || u.custody_profile.email || 'Nombre no disponible' }}</span>
                  <span v-else-if="u.pending_pickup_by && u.pending_pickup_profile?.id === u.pending_pickup_by">Recojo: {{ u.pending_pickup_profile.full_name || u.pending_pickup_profile.email }}</span>
                  <span v-else class="text-xs text-slate-500">Sin responsable vinculado</span>
                </td>
                <td class="px-4 py-3 text-slate-600 text-xs max-w-[220px] truncate" :title="u.notes ?? ''">{{ u.notes || '—' }}</td>
                <td class="px-4 py-3 text-center">
                  <button
                    type="button"
                    class="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    aria-label="Acciones del equipo"
                    @click="toggleActionsMenu(u, $event)"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="5" r="1.8" />
                      <circle cx="12" cy="12" r="1.8" />
                      <circle cx="12" cy="19" r="1.8" />
                    </svg>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="sortedUnits.length > 25" class="flex justify-between items-center mt-3 text-xs"><button class="btn-secondary" :disabled="equipmentPage === 0" @click="equipmentPage--">Anterior</button><span>Página {{ equipmentPage + 1 }} de {{ Math.ceil(sortedUnits.length / 25) }}</span><button class="btn-secondary" :disabled="(equipmentPage + 1) * 25 >= sortedUnits.length" @click="equipmentPage++">Siguiente</button></div>
        <Teleport to="body">
          <div v-if="actionsMenuUnit" class="fixed inset-0 z-40" @click="closeActionsMenu"></div>
          <div
            v-if="actionsMenuUnit"
            class="fixed z-50 w-[220px] rounded-xl border border-slate-200 bg-white shadow-lg py-1.5 flex flex-col"
            :style="actionsMenuStyle"
          >
            <button class="text-left text-sm px-3 py-2 text-slate-600 hover:bg-slate-100" @click="runUnitAction(openHistory, actionsMenuUnit)">
              Historial
            </button>
            <button class="text-left text-sm px-3 py-2 text-sky-700 hover:bg-slate-100" @click="runUnitAction(openEditUnit, actionsMenuUnit)">
              Editar
            </button>
            <button
              v-if="actionsMenuUnit.status === 'in_stock'"
              class="text-left text-sm px-3 py-2 text-sky-700 hover:bg-slate-100"
              @click="runUnitAction(openAssign, actionsMenuUnit)"
            >
              Asignar
            </button>
            <div v-if="actionsMenuUnit.routine_id" class="px-3 py-2 text-xs text-slate-600 border-t border-slate-100">
              Vinculado a la rutina
              <RouterLink
                class="font-medium text-sky-700 hover:underline"
                :to="{ name: 'rutina-detalle', params: { id: actionsMenuUnit.routine_id } }"
                @click="closeActionsMenu"
              >{{ actionsMenuUnit.routines?.routine_number || 'ver rutina' }}</RouterLink>.
              <template v-if="actionsMenuUnit.status === 'en_recupero'">Para completar la devolución, confirma la recepción física desde la sección "Materiales y equipos de la rutina" de esa página.</template>
              <template v-else>Mientras esté vinculado, su estado se cambia solo desde esa rutina — no desde aquí.</template>
            </div>
            <button
              v-if="actionsMenuUnit.status === 'assigned' && !actionsMenuUnit.routine_id"
              class="text-left text-sm px-3 py-2 text-rose-700 hover:bg-slate-100"
              @click="runUnitAction(openRecovery, actionsMenuUnit)"
            >
              🔁 Marcar para Recupero
            </button>
            <button
              v-if="actionsMenuUnit.status === 'assigned' && !actionsMenuUnit.routine_id"
              class="text-left text-sm px-3 py-2 text-amber-700 hover:bg-slate-100"
              @click="runUnitAction(openReturn, actionsMenuUnit)"
            >
              ⚠ Averiado / Mantenimiento
            </button>
            <button
              v-if="actionsMenuUnit.status === 'in_repair' && !actionsMenuUnit.routine_id"
              class="text-left text-sm px-3 py-2 text-green-600 hover:bg-slate-100"
              @click="runUnitAction(handleMarkRepaired, actionsMenuUnit)"
            >
              Marcar reparado
            </button>
            <button
              v-if="(actionsMenuUnit.status === 'damaged' || actionsMenuUnit.status === 'in_repair' || actionsMenuUnit.status === 'en_recupero') && !actionsMenuUnit.routine_id"
              class="text-left text-sm px-3 py-2 text-red-600 hover:bg-slate-100"
              @click="runUnitAction(handleRetire, actionsMenuUnit)"
            >
              Dar de baja
            </button>
            <button
              v-if="canDelete && actionsMenuUnit.status !== 'in_stock' && actionsMenuUnit.status !== 'retired' && !actionsMenuUnit.routine_id"
              class="text-left text-sm px-3 py-2 text-emerald-700 hover:bg-slate-100"
              title="Corrección manual: forzar a disponible"
              @click="runUnitAction(handleForceAvailable, actionsMenuUnit)"
            >
              ✅ Marcar Disponible
            </button>
            <button
              v-if="canDelete"
              class="text-left text-sm px-3 py-2 text-red-600 hover:bg-slate-100"
              @click="runUnitAction(handleDeleteUnit, actionsMenuUnit)"
            >
              Eliminar
            </button>
          </div>
        </Teleport>
      </template>
    </template>

    <Teleport to="body">
      <div v-if="showEditModal" class="modal-overlay">
        <form class="w-full max-w-md modal-panel max-h-[90vh] overflow-y-auto" @submit.prevent="handleEdit">
          <h2 class="text-lg font-semibold mb-4">Editar producto</h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Nombre</label>
            <input v-model="editForm.name" required class="field-input" />
          </div>

          <div class="grid grid-cols-2 gap-3 mb-3">
            <div>
              <label class="block text-xs text-slate-600 mb-1">Categoría</label>
              <input v-model="editForm.category" class="field-input" />
            </div>
            <div>
              <label class="block text-xs text-slate-600 mb-1">Unidad</label>
              <input v-model="editForm.unit" class="field-input" />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3 mb-3">
            <div>
              <label class="block text-xs text-slate-600 mb-1">Precio</label>
              <input v-model.number="editForm.price" type="number" step="0.01" min="0" class="field-input" />
            </div>
            <div>
              <label class="block text-xs text-slate-600 mb-1">Stock mínimo</label>
              <input v-model.number="editForm.min_stock" type="number" step="1" min="0" class="field-input" />
            </div>
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Fecha de compra</label>
            <input v-model="editForm.purchase_date" type="date" class="field-input" />
          </div>

          <p v-if="editError" class="text-sm text-red-600 mb-3">{{ editError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showEditModal = false">Cancelar</button>
            <button type="submit" :disabled="editSaving" class="btn-primary">
              {{ editSaving ? 'Guardando...' : 'Guardar cambios' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showMovementModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleMovement">
          <h2 class="text-lg font-semibold mb-4">
            {{ movementType === 'ingreso' ? 'Registrar ingreso' : 'Registrar egreso' }}
          </h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Cantidad ({{ product?.unit }})</label>
            <input v-model.number="movementForm.quantity" type="number" step="0.01" min="0.01" required class="field-input" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Motivo</label>
            <input
              v-model="movementForm.reason"
              :placeholder="movementType === 'ingreso' ? 'ej. Compra, devolución...' : 'ej. Instalación, reparación...'"
              class="field-input"
            />
          </div>

          <p v-if="movementError" class="text-sm text-red-600 mb-3">{{ movementError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showMovementModal = false">Cancelar</button>
            <button type="submit" :disabled="movementSaving" class="btn-primary">
              {{ movementSaving ? 'Guardando...' : 'Registrar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showUnitModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleCreateUnit">
          <h2 class="text-lg font-semibold mb-4">Registrar equipo</h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Número de serie</label>
            <input v-model="unitForm.serial_number" class="field-input" placeholder="ej. ZTEGC1234567" />
          </div>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Dirección MAC</label>
            <input v-model="unitForm.mac_address" class="field-input" placeholder="ej. AA:BB:CC:DD:EE:FF" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Notas</label>
            <input v-model="unitForm.notes" class="field-input" placeholder="Opcional" />
          </div>

          <p v-if="unitFormError" class="text-sm text-red-600 mb-3">{{ unitFormError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showUnitModal = false">Cancelar</button>
            <button type="submit" :disabled="unitSaving" class="btn-primary">
              {{ unitSaving ? 'Guardando...' : 'Registrar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showEditUnitModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleEditUnit">
          <h2 class="text-lg font-semibold mb-4">Editar equipo</h2>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Número de serie</label>
            <input v-model="editUnitForm.serial_number" class="field-input" placeholder="ej. ZTEGC1234567" />
          </div>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Dirección MAC</label>
            <input v-model="editUnitForm.mac_address" class="field-input" placeholder="ej. AA:BB:CC:DD:EE:FF" />
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Notas</label>
            <input v-model="editUnitForm.notes" class="field-input" placeholder="Opcional" />
          </div>

          <p v-if="editUnitError" class="text-sm text-red-600 mb-3">{{ editUnitError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showEditUnitModal = false">Cancelar</button>
            <button type="submit" :disabled="editUnitSaving" class="btn-primary">
              {{ editUnitSaving ? 'Guardando...' : 'Guardar cambios' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showAssignModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel max-h-[90vh] overflow-y-auto" @submit.prevent="handleAssign">
          <h2 class="text-lg font-semibold mb-1">Asignar equipo</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">{{ assignUnitTarget?.serial_number || assignUnitTarget?.mac_address }}</p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Buscar cliente</label>
            <input v-model="assignClientFilter" class="field-input" placeholder="Nombre o documento..." />
          </div>

          <select v-model="assignClientId" required size="6" class="field-input mb-4" @change="onAssignClientChange">
            <option v-for="c in filteredAssignClients" :key="c.id" :value="c.id">
              {{ c.first_name }} {{ c.last_name }} · {{ c.document_number }}
            </option>
          </select>

          <div v-if="assignClientId" class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Servicio/contrato</label>
            <select v-model="assignContractId" class="field-input" :disabled="loadingAssignContracts">
              <option value="">{{ loadingAssignContracts ? 'Cargando...' : 'Sin vincular a un contrato especifico' }}</option>
              <option v-for="ct in assignContracts" :key="ct.id" :value="ct.id">
                {{ ct.contract_number }} — {{ ct.installation_address || 'Sin direccion' }}
              </option>
            </select>
            <p v-if="assignContracts.length > 1" class="text-xs text-amber-700 mt-1">
              Este cliente tiene {{ assignContracts.length }} servicios — elige a cual va este equipo.
            </p>
          </div>

          <p v-if="assignError" class="text-sm text-red-600 mb-3">{{ assignError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showAssignModal = false">Cancelar</button>
            <button type="submit" :disabled="assignSaving || !assignClientId" class="btn-primary">
              {{ assignSaving ? 'Asignando...' : 'Asignar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="showReturnModal" class="modal-overlay">
        <form class="w-full max-w-sm modal-panel" @submit.prevent="handleReturn">
          <h2 class="text-lg font-semibold mb-1">Registrar avería / mantenimiento</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">{{ returnUnitTarget?.serial_number || returnUnitTarget?.mac_address }}</p>

          <div class="mb-3">
            <label class="block text-xs text-slate-600 mb-1">Condición del equipo</label>
            <select v-model="returnForm.condition" class="field-input">
              <option value="damaged">Dañado</option>
              <option value="in_repair">Enviar a reparación</option>
              <option value="in_stock">Buen estado (retorno directo a bodega)</option>
            </select>
          </div>

          <div class="mb-4">
            <label class="block text-xs text-slate-600 mb-1">Motivo</label>
            <input v-model="returnForm.reason" class="field-input" placeholder="ej. Falla de hardware, upgrade de equipo..." />
          </div>

          <p v-if="returnError" class="text-sm text-red-600 mb-3">{{ returnError }}</p>

          <div class="flex justify-end gap-2">
            <button type="button" class="btn-ghost" @click="showReturnModal = false">Cancelar</button>
            <button type="submit" :disabled="returnSaving" class="btn-primary">
              {{ returnSaving ? 'Guardando...' : 'Registrar' }}
            </button>
          </div>
        </form>
      </div>
    </Teleport>

    <RecoveryModal
      v-if="showRecoveryModal && recoveryUnitTarget"
      :unit="recoveryUnitTarget"
      :technicians="technicians"
      @close="showRecoveryModal = false"
      @confirm="handleRecoveryConfirm"
    />

    <Teleport to="body">
      <div v-if="showHistoryModal" class="modal-overlay">
        <div class="w-full max-w-md modal-panel max-h-[90vh] overflow-y-auto">
          <h2 class="text-lg font-semibold mb-1">Historial del equipo</h2>
          <p class="text-xs text-slate-500 mb-4 font-mono">{{ historyUnitTarget?.serial_number || historyUnitTarget?.mac_address }}</p>

          <p v-if="historyLoading" class="text-slate-500 text-sm">Cargando...</p>
          <p v-else-if="historyError" class="text-red-600 text-sm">{{ historyError }}</p>
          <p v-else-if="!historyEvents.length" class="text-slate-500 text-sm">Sin eventos registrados.</p>
          <ul v-else class="space-y-3">
            <li v-for="ev in historyEvents" :key="ev.id" class="text-xs border-l-2 border-slate-300 pl-3">
              <div class="flex items-center gap-2">
                <span class="badge" :class="UNIT_STATUS_CLASS[ev.to_status]">{{ UNIT_STATUS_LABEL[ev.to_status] }}</span>
                <span class="text-slate-500">{{ formatPeruDateTime(ev.created_at) }} (Perú)</span>
              </div>
              <p v-if="ev.reason" class="text-slate-600 mt-1">{{ ev.reason }}</p>
              <p v-if="ev.clients" class="text-slate-500 mt-0.5">Cliente: {{ ev.clients.first_name }} {{ ev.clients.last_name }}</p>
              <p v-if="ev.assigned_profile" class="text-slate-500 mt-0.5">Técnico vinculado al movimiento: {{ ev.assigned_profile.full_name || ev.assigned_profile.email }}</p>
              <p class="text-slate-400 mt-0.5">{{ ev.author?.full_name || ev.author?.email || '—' }}</p>
            </li>
          </ul>

          <div class="flex justify-end mt-4">
            <button class="btn-ghost" @click="showHistoryModal = false">Cerrar</button>
          </div>
        </div>
      </div>
    </Teleport>

    <MoveAlbumMenu
      v-if="showMoveMenu && product"
      mode="product"
      :categories="inventoryStore.categories"
      :current-category-id="product.category_id"
      @close="showMoveMenu = false"
      @move-category="moveToCategory"
    />
  </AppLayout>
</template>
