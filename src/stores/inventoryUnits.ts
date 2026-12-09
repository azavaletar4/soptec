import { defineStore } from 'pinia';
import { ref } from 'vue';
import { supabase } from '@/lib/supabase';
import type { InventoryUnit, InventoryUnitEvent, InventoryUnitStatus } from '@/types/domain';

const UNIT_SELECT =
  '*, product:inventory_products(id, name, category, inventory_categories(slug)), clients(id, first_name, last_name, document_number), pending_pickup_profile:profiles!inventory_units_pending_pickup_by_fkey(id, full_name, email), routines(id, routine_number, status)';
const EVENT_SELECT =
  '*, author:profiles!inventory_unit_events_created_by_fkey(id, full_name, email), clients(id, first_name, last_name), assigned_profile:profiles!inventory_unit_events_assigned_to_fkey(id, full_name, email)';

export const useInventoryUnitsStore = defineStore('inventoryUnits', () => {
  const loading = ref(false);
  const error = ref<string | null>(null);

  async function fetchUnitsByProduct(productId: string, opts?: { includeCustodyProfile?: boolean }) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select(opts?.includeCustodyProfile ? `${UNIT_SELECT}, custody_profile:profiles!inventory_units_custody_technician_id_fkey(id, full_name, email)` : UNIT_SELECT)
      .eq('product_id', productId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  async function fetchUnitsByInstallation(installationId: string) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select(UNIT_SELECT)
      .eq('installation_id', installationId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  /** Equipos vinculados a UNA averia puntual (Fase 95) — tipicamente el/los entrante(s) registrados en ese ticket. */
  async function fetchUnitsByTicket(ticketId: string) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select(UNIT_SELECT)
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  async function fetchUnitsByClient(clientId: string) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select(UNIT_SELECT)
      .eq('client_id', clientId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  /** Equipos asignados a UN servicio/contrato puntual (Fase 37) — subconjunto de fetchUnitsByClient. */
  async function fetchUnitsByContract(contractId: string) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select(UNIT_SELECT)
      .eq('contract_id', contractId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  /** Unidades por estado (o lista de estados) — usado por el modulo de Devoluciones. */
  async function fetchUnitsByStatus(status: InventoryUnitStatus | InventoryUnitStatus[]) {
    let query = supabase.from('inventory_units').select(UNIT_SELECT);
    query = Array.isArray(status) ? query.in('status', status) : query.eq('status', status);
    const { data, error: err } = await query.order('updated_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnit[];
  }

  /**
   * Conteo de unidades 'in_stock' por producto (una sola consulta) — usado
   * por la vista de álbum (Fase 44) para mostrar el "stock" de productos
   * serializados, que no vive en inventory_products.current_stock (Fase 11c).
   */
  async function fetchInStockCounts(productIds: string[]) {
    const counts: Record<string, number> = {};
    if (!productIds.length) return counts;
    const { data, error: err } = await supabase
      .from('inventory_units')
      .select('product_id')
      .in('product_id', productIds)
      .eq('status', 'in_stock');
    if (err) throw err;
    for (const row of (data ?? []) as { product_id: string }[]) {
      counts[row.product_id] = (counts[row.product_id] ?? 0) + 1;
    }
    return counts;
  }

  async function fetchEvents(unitId: string) {
    const { data, error: err } = await supabase
      .from('inventory_unit_events')
      .select(EVENT_SELECT)
      .eq('unit_id', unitId)
      .order('created_at', { ascending: false });
    if (err) throw err;
    return (data ?? []) as unknown as InventoryUnitEvent[];
  }

  /** Registra el equipo (ONU, router, antena) e inserta el evento inicial de ingreso a bodega. */
  async function createUnit(payload: { productId: string; serialNumber?: string; macAddress?: string; notes?: string }) {
    loading.value = true;
    error.value = null;
    try {
      const { data, error: err } = await supabase
        .from('inventory_units')
        .insert({
          product_id: payload.productId,
          serial_number: payload.serialNumber || null,
          mac_address: payload.macAddress || null,
          notes: payload.notes || null,
        })
        .select(UNIT_SELECT)
        .single();
      if (err) throw err;
      const unit = data as unknown as InventoryUnit;

      const { error: eventErr } = await supabase.from('inventory_unit_events').insert({
        unit_id: unit.id,
        to_status: 'in_stock',
        reason: 'Ingreso a bodega',
      });
      if (eventErr) throw eventErr;

      return unit;
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      loading.value = false;
    }
  }

  async function registerEvent(params: {
    unitId: string;
    toStatus: InventoryUnitStatus;
    clientId?: string;
    contractId?: string;
    installationId?: string;
    ticketId?: string;
    assignedTo?: string;
    reason?: string;
  }) {
    const { data, error: err } = await supabase
      .from('inventory_unit_events')
      .insert({
        unit_id: params.unitId,
        to_status: params.toStatus,
        client_id: params.clientId || null,
        contract_id: params.contractId || null,
        installation_id: params.installationId || null,
        ticket_id: params.ticketId || null,
        assigned_to: params.assignedTo || null,
        reason: params.reason || null,
      })
      .select(EVENT_SELECT)
      .single();
    if (err) throw err;
    return data as unknown as InventoryUnitEvent;
  }

  /**
   * Asocia una unidad al perfil de un cliente, tipicamente al momento de la
   * instalacion. `contractId` (Fase 37) deja constancia de a que servicio/
   * linea del cliente pertenece este equipo — importante en clientes con
   * mas de un contrato, para no mezclar el equipo de una casa con otra.
   */
  function assignUnit(
    unitId: string,
    clientId: string,
    opts?: { installationId?: string; contractId?: string; ticketId?: string; reason?: string },
  ) {
    return registerEvent({
      unitId,
      toStatus: 'assigned',
      clientId,
      installationId: opts?.installationId,
      contractId: opts?.contractId,
      ticketId: opts?.ticketId,
      reason: opts?.reason || 'Asignacion a cliente',
    });
  }

  /**
   * Equipo entrante registrado en una averia (Fase 95): queda
   * 'pending_approval' (NO oficial todavia) hasta que un admin lo apruebe
   * con approveUnit — la BD ya rechaza que un TECNICO_RED salte este paso e
   * inserte 'assigned' directo cuando el evento trae ticketId.
   */
  function stageUnitFromTicket(unitId: string, clientId: string, opts: { contractId?: string; ticketId: string; reason?: string }) {
    return registerEvent({
      unitId,
      toStatus: 'pending_approval',
      clientId,
      contractId: opts.contractId,
      ticketId: opts.ticketId,
      reason: opts.reason || 'Equipo entrante registrado en averia — pendiente de aprobacion',
    });
  }

  /** Aprueba un equipo 'pending_approval': lo deja 'assigned' de verdad, con el mismo cliente/contrato/ticket que ya tenia. */
  function approveUnit(unit: InventoryUnit, reason?: string) {
    if (!unit.client_id) throw new Error('El equipo pendiente no tiene cliente asociado');
    return registerEvent({
      unitId: unit.id,
      toStatus: 'assigned',
      clientId: unit.client_id,
      contractId: unit.contract_id ?? undefined,
      installationId: unit.installation_id ?? undefined,
      ticketId: unit.ticket_id ?? undefined,
      reason: reason || 'Aprobado por administracion',
    });
  }

  /** Rechaza un equipo 'pending_approval': vuelve a bodega, libre para reasignar. */
  function rejectUnit(unitId: string, reason?: string) {
    return registerEvent({ unitId, toStatus: 'in_stock', reason: reason || 'Rechazado por administracion' });
  }

  /** Devolucion de un cliente: el equipo vuelve a bodega en buen estado, dañado o para reparar. */
  function returnUnit(
    unitId: string,
    condition: 'in_stock' | 'damaged' | 'in_repair',
    reason?: string,
    clientId?: string,
    ticketId?: string,
  ) {
    return registerEvent({ unitId, toStatus: condition, clientId, ticketId, reason: reason || 'Devolucion de cliente' });
  }

  /**
   * Marca el equipo para recojo (Fase 51): el cliente dio de baja el
   * servicio, no pago, o migro de equipo — el tecnico indicado debe ir a
   * retirarlo fisicamente. Entra a la bandeja "Equipos por Recoger / En
   * Recupero" hasta que alguien registre su condicion real al recibirlo
   * (Cambiar estado, ya en bodega).
   */
  function markForRecovery(unitId: string, params: { clientId?: string; technicianId?: string; reason: string }) {
    return registerEvent({
      unitId,
      toStatus: 'en_recupero',
      clientId: params.clientId,
      assignedTo: params.technicianId,
      reason: params.reason,
    });
  }

  /** El equipo salio de reparacion y queda listo para volver a asignarse. */
  function markRepaired(unitId: string, reason?: string) {
    return registerEvent({ unitId, toStatus: 'in_stock', reason: reason || 'Reparacion completada' });
  }

  /** Baja definitiva: el equipo ya no se reasigna. */
  function retireUnit(unitId: string, reason?: string) {
    return registerEvent({ unitId, toStatus: 'retired', reason: reason || 'Baja de equipo' });
  }

  /**
   * Aclara a que servicio/linea del cliente pertenece un equipo YA asignado
   * (Fase 37), sin tocar su estado ni disparar un evento de Kardex — no es
   * un cambio de estado, es solo precisar la metadata (mismo criterio que
   * updateUnit para serie/MAC/notas).
   */
  async function setUnitContract(unitId: string, contractId: string | null) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .update({ contract_id: contractId })
      .eq('id', unitId)
      .select(UNIT_SELECT)
      .single();
    if (err) throw err;
    return data as unknown as InventoryUnit;
  }

  /** Corrige los datos identificativos del equipo (serie/MAC/notas), sin afectar su estado ni historial. */
  async function updateUnit(unitId: string, payload: { serialNumber?: string; macAddress?: string; notes?: string }) {
    const { data, error: err } = await supabase
      .from('inventory_units')
      .update({
        serial_number: payload.serialNumber || null,
        mac_address: payload.macAddress || null,
        notes: payload.notes || null,
      })
      .eq('id', unitId)
      .select(UNIT_SELECT)
      .single();
    if (err) throw err;
    return data as unknown as InventoryUnit;
  }

  /**
   * Borrado real (no "dar de baja"): saca la unidad y su historial de
   * eventos por completo. Para limpiar equipos de prueba, no para bajas
   * de equipos reales (ahi corresponde retireUnit). Solo SUPERADMIN/ADMIN
   * (RLS lo exige, ver Fase 19).
   */
  async function deleteUnit(unitId: string) {
    const { error: err } = await supabase.from('inventory_units').delete().eq('id', unitId);
    if (err) throw err;
  }

  return {
    loading,
    error,
    fetchUnitsByProduct,
    fetchUnitsByInstallation,
    fetchUnitsByTicket,
    fetchUnitsByClient,
    fetchUnitsByContract,
    fetchUnitsByStatus,
    fetchInStockCounts,
    fetchEvents,
    createUnit,
    updateUnit,
    registerEvent,
    assignUnit,
    stageUnitFromTicket,
    approveUnit,
    rejectUnit,
    setUnitContract,
    returnUnit,
    markForRecovery,
    markRepaired,
    retireUnit,
    deleteUnit,
  };
});
