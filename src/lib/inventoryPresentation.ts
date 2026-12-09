export const UNIT_LOCATION_LABELS: Record<string, string> = {
  in_stock: 'En almacén', assigned: 'Asignado a cliente', with_technician: 'Bajo custodia de técnico',
  pending_return: 'Devolución de custodia pendiente', pending_approval: 'Por revisar / pendiente de aprobación',
  en_recupero: 'Por recoger', damaged: 'Averiado', in_repair: 'En reparación', retired: 'Dado de baja',
};
// Fase 162: red de seguridad para cuando un equipo vinculado a una rutina
// llega a intentar un cambio de estado genérico pese al filtrado de botones
// en InventarioProductoView.vue (ej. una lista desactualizada en otra
// pestaña) — el trigger real de BD (guard_routine_inventory_unit) sigue
// siendo la autoridad; esto solo traduce su mensaje crudo a uno accionable,
// nunca cambia su comportamiento.
const ROUTINE_GUARD_RAW_MESSAGE = 'Use la operacion especifica de inventario de rutina';
export function friendlyInventoryErrorMessage(e: unknown, fallback: string): string {
  const raw = typeof e === 'object' && e !== null && 'message' in e ? String((e as { message?: unknown }).message ?? '') : '';
  if (raw.includes(ROUTINE_GUARD_RAW_MESSAGE)) {
    return 'Este equipo está vinculado a una rutina de recupero. Actualiza la lista y usa el enlace a esa rutina para completar la devolución desde ahí.';
  }
  return fallback;
}

export function matchesEquipmentFilter(unit: { status: string; serial_number: string | null; mac_address: string | null; clients?: { first_name: string; last_name: string } | null }, term: string, status: string) {
  const text = `${unit.serial_number ?? ''} ${unit.mac_address ?? ''} ${unit.clients?.first_name ?? ''} ${unit.clients?.last_name ?? ''}`.toLocaleLowerCase();
  const macTerm = term.replace(/[:.\-\s]/g, '').toUpperCase();
  const macMatch = /^[0-9A-F]{12}$/.test(macTerm) && (unit.mac_address ?? '').replace(/[:.\-\s]/g, '').toUpperCase() === macTerm;
  return (!status || status === unit.status) && (text.includes(term.trim().toLocaleLowerCase()) || macMatch);
}
