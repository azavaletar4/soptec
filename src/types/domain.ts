export type ConnectionTechnology = 'fiber' | 'radio' | 'cable' | 'dsl';
export type DocumentType = 'cedula' | 'ruc' | 'pasaporte';
export type ClientStatus = 'prospect' | 'active' | 'suspended' | 'retired';
export type ContractStatus = 'active' | 'suspended' | 'cancelled';
export type ContractPriority = 'high' | 'medium' | 'low';
export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed' | 'rescheduled';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TicketCategory =
  | 'no_service'
  | 'slow_speed'
  | 'billing'
  | 'installation'
  | 'equipment'
  | 'reconnection_relocation'
  | 'other';
export type TicketMotivoAveria =
  | 'bad_installation'
  | 'material_wear'
  | 'client_damage'
  | 'external_factor'
  | 'defective_equipment'
  | 'other';

/** Categorias de ticket que cuentan como averia para el ranking de puntos (Fase 27) y el cierre con motivo (Fase 49). */
export const AVERIA_TICKET_CATEGORIES: TicketCategory[] = ['no_service', 'slow_speed', 'equipment'];
export type InvoiceStatus = 'pending' | 'paid' | 'cancelled' | 'exonerada';
export type InstallationStatus = 'pending' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type RoutineStatus = 'pending' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type RoutineCategory = 'peinado_nap' | 'mantenimiento_preventivo' | 'revision_zona' | 'otro';
/** Clasificacion amplia de rutina (Fase 129) — `category` (arriba) sigue existiendo solo para datos historicos de Planta Interna. */
export type RoutineTipo = 'servicio_cliente' | 'logistica' | 'planta_interna';
/** Equipos que el tecnico debe llevar de su stock cuando la rutina es una visita comercial a un cliente (Fase 129, V1 sin descuento automatico de stock). */
export interface RoutineAdicionales {
  tv_box?: number;
  mesh?: number;
}
export type InventoryMovementType = 'ingreso' | 'egreso';
export type InventoryUnitStatus =
  | 'in_stock'
  | 'assigned'
  | 'damaged'
  | 'in_repair'
  | 'retired'
  | 'en_recupero'
  | 'pending_approval'
  /** Fase 164: entregado a un tecnico, aun no instalado en un cliente. */
  | 'with_technician'
  /** Fase 164: el tecnico solicito devolverlo, falta que administracion confirme la recepcion. */
  | 'pending_return';
export type WorkOrderPhotoStatus = 'pending_approval' | 'approved' | 'rejected';
export type InfraElementoTipo = 'caja_nap' | 'splitter' | 'manga' | 'armario' | 'poste' | 'camara' | 'otro';
export type VehiculoTipo = 'auto' | 'moto';
export type VehiculoEstado = 'activo' | 'mantenimiento' | 'inactivo';
export type MantenimientoTipo = 'preventivo' | 'correctivo';
export type AlertaNivel = 'rojo' | 'amarillo' | 'verde' | 'sin_datos';
export type ActivoCategoria = 'celular' | 'herramienta' | 'epp';
export type ActivoEstado = 'nuevo' | 'en_uso_bueno' | 'en_uso_desgastado' | 'danado' | 'baja';

/** Tope de clientes por zona de cobertura (regla de negocio, no de esquema). */
export const ZONE_CLIENT_LIMIT = 128;

/** Tope de clientes por caja NAP y de cajas NAP por zona (regla de negocio, no de esquema). */
export const NAP_CLIENT_LIMIT = 16;
export const ZONE_NAP_LIMIT = 16;

/** Umbrales del semaforo de SOAT/mantenimiento de la flota vehicular (regla de negocio, no de esquema). */
export const VEHICULO_DIAS_CRITICO = 7;
export const VEHICULO_DIAS_ADVERTENCIA = 30;
export const VEHICULO_KM_ADVERTENCIA = 500;

export interface Zone {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
}

export interface Plan {
  id: string;
  name: string;
  description: string | null;
  download_speed: number;
  upload_speed: number;
  price: number;
  technology: ConnectionTechnology;
  burst_download: number | null;
  burst_upload: number | null;
  mikrotik_profile: string | null;
  olt_tcont_profile: string | null;
  olt_traffic_profile: string | null;
  is_debt_suspension_plan: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Client {
  id: string;
  zone_id: string | null;
  client_code: string | null;
  document_type: DocumentType;
  document_number: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  phone_2: string | null;
  email: string | null;
  address: string | null;
  birthdate: string | null;
  status: ClientStatus;
  latitude: number | null;
  longitude: number | null;
  /** Credito acumulado por pagos en exceso o descuentos de referido que sobraron (Fase 33) — se consume solo en la siguiente factura. */
  saldo_a_favor: number;
  created_at: string;
  updated_at: string;
  /** Descarte administrativo de contratación nunca instalada; no es una baja de servicio. */
  prospect_discarded_at?: string | null;
  prospect_discarded_by?: string | null;
  prospect_discard_reason?: string | null;
  zones?: Pick<Zone, 'id' | 'name'> | null;
}

export type ClientPhotoCategory = 'facade' | 'service_sheet' | 'modem_position' | 'nap_box' | 'pon_power' | 'equipment_sticker';

export interface ClientPhoto {
  id: string;
  client_id: string;
  /** A que servicio/linea pertenece esta foto (Fase 38) — null en fotos viejas de clientes multi-servicio, pendientes de reasignar a mano. */
  contract_id: string | null;
  category: ClientPhotoCategory;
  storage_path: string;
  uploaded_by: string | null;
  created_at: string;
}

export type EquipmentPhotoType = 'modem' | 'tv_box' | 'mesh' | 'otro';

/** Galeria de fotos de serie/MAC por equipo (Fase 105) — a diferencia de ClientPhoto, NO es
 *  un slot unico: un cliente puede tener varias (modem + tv box + mesh) a la vez. */
export interface ClientEquipmentPhoto {
  id: string;
  contract_id: string;
  client_id: string;
  equipment_type: EquipmentPhotoType;
  storage_path: string;
  status: WorkOrderPhotoStatus;
  job_type: JobType | null;
  job_id: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export type ContractServiceType = 'internet_combo' | 'solo_iptv';

export interface ServiceContract {
  finance_reconciled_at?: string | null;
  finance_start_date?: string | null;
  id: string;
  contract_number: string | null;
  /** Internet/Combo (requiere ONT/TV Box) o Solo IPTV (Fase 45) — cliente ya tiene internet de otro proveedor, solo activa su cuenta IPTV. */
  service_type: ContractServiceType;
  /** Codigo de cliente de ESTE servicio (Fase 39) — un titular puede tener varios, uno por linea; clients.client_code queda como dato heredado. */
  client_code: string | null;
  client_id: string;
  plan_id: string | null;
  monthly_fee: number;
  status: ContractStatus;
  /** Prioridad de atencion de ESTE servicio (Fase 41), en la pestaña "General". */
  priority: ContractPriority;
  /** Servicio gratuito (Fase 47) — sus facturas se generan como 'exonerada' (S/0), no pasan por cobro. */
  is_courtesy: boolean;
  courtesy_reason: string | null;
  /** Ciclo comercial de cobranza (Fase 7C) — confirmado vía finance_set_billing_terms, distinto de billing_day (emisión operativa). Null hasta que el administrador lo confirme. */
  finance_billing_modality?: 'adelantado' | 'cumplido' | null;
  finance_billing_day?: number | null;
  finance_grace_days?: number | null;
  start_date: string;
  end_date: string | null;
  billing_day: number;
  payment_method: string | null;
  /** Ubicacion de ESTA instalacion (Fase 37) — puede diferir de la del titular si tiene mas de un servicio. */
  installation_address: string | null;
  installation_reference: string | null;
  latitude: number | null;
  longitude: number | null;
  /** Zona de ESTA instalacion (Fase 38) — clients.zone_id queda como dato heredado, ya no se edita. */
  zone_id: string | null;
  zones?: Pick<Zone, 'id' | 'name'> | null;
  mikrotik_device_id: string | null;
  pppoe_username: string | null;
  mikrotik_profile: string | null;
  xui_line_id: number | null;
  xui_username: string | null;
  debt_hold_status: DebtHoldStatus;
  /** Fase 35.2 — interruptor POR CONTRATO (nunca por cliente) para el corte automático por deuda. Apagado por defecto; la ejecución real sigue bloqueada (FINANCE_TECHNICAL_BLOCK) hasta que se decida destrabarla aparte. */
  debt_hold_auto_enabled: boolean;
  debt_hold_flagged_at: string | null;
  debt_hold_applied_at: string | null;
  debt_hold_invoice_id: string | null;
  mikrotik_profile_before_hold: string | null;
  created_at: string;
  updated_at: string;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'document_number' | 'phone'> | null;
  plans?: Pick<
    Plan,
    'id' | 'name' | 'download_speed' | 'upload_speed' | 'price' | 'mikrotik_profile' | 'olt_tcont_profile' | 'olt_traffic_profile'
  > | null;
  invoices?: Pick<Invoice, 'id' | 'invoice_number' | 'due_date' | 'amount'> | null;
}

export type DebtHoldStatus = 'none' | 'pending' | 'suspended';

export interface DebtHoldEvent {
  id: string;
  contract_id: string;
  event_type: 'flagged' | 'applied' | 'reactivated' | 'error';
  invoice_id: string | null;
  detail: string | null;
  created_by: string | null;
  created_at: string;
}

export type ProspectEstado = 'interesado' | 'por_contactar' | 'en_negociacion' | 'no_interesado' | 'convertido';

export interface Prospect {
  id: string;
  full_name: string;
  phone: string;
  zone_id: string | null;
  address: string | null;
  plan_interes_id: string | null;
  canal_contacto: string;
  estado: ProspectEstado;
  observaciones: string | null;
  proximo_seguimiento: string | null;
  converted_client_id: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  zones?: Pick<Zone, 'id' | 'name'> | null;
  plans?: Pick<Plan, 'id' | 'name'> | null;
  converted_client?: Pick<Client, 'id'> | null;
}

export interface ProspectFollowup {
  id: string;
  prospect_id: string;
  fecha: string;
  author_id: string | null;
  notas: string;
  created_at: string;
  profiles?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface StaffProfile {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  phone: string | null;
  /** Telemetria de campo (Fase 115) — bateria/GPS autoreportados desde la App de Campo, null si nunca reporto. */
  battery_level: number | null;
  latitude: number | null;
  longitude: number | null;
  last_ping_at: string | null;
}

export type StaffRole = 'SUPERADMIN' | 'ADMIN' | 'TECNICO_RED' | 'SOPORTE' | 'FACTURACION';

export interface UserAccount {
  id: string;
  email: string;
  username: string;
  full_name: string | null;
  phone: string | null;
  role: StaffRole;
  active: boolean;
  must_change_password: boolean;
  created_at: string;
}

export interface Ticket {
  id: string;
  ticket_number: string | null;
  client_id: string;
  contract_id: string | null;
  title: string;
  description: string | null;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  assigned_to: string | null;
  points: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
  /** Motivo de la averia al cerrarla (Fase 49) — solo aplica a categorias en AVERIA_TICKET_CATEGORIES. */
  motivo_averia: TicketMotivoAveria | null;
  /** Se deriva de motivo_averia en un trigger de BD — el ranking de puntos ignora las averias con esto en false. */
  imputable_a_tecnico: boolean;
  /** Justificacion obligatoria cuando el motivo es client_damage o external_factor. */
  observacion_cierre: string | null;
  /** Texto libre cuando motivo_averia = 'other' (Fase 103). */
  motivo_averia_detalle: string | null;
  /** Sospecha inicial de admin/soporte al crear el ticket (Fase 103, opcional) — pre-llena el cierre, el tecnico la puede cambiar. */
  motivo_preliminar: TicketMotivoAveria | null;
  /** Ruta dentro del bucket privado work-evidence (no una URL publica lista para usar). */
  evidencia_url: string | null;
  /** Agendamiento de hora exacta (Fase 101/B) — nullable, lo asigna despacho desde el tablero Timeline. */
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  /** Fase 132 — true una vez que el backend ya mando el aviso de "faltan 30 min" (evita duplicarlo); se resetea sola si scheduled_start_at cambia. */
  alerta_enviada: boolean;
  /** Cliente Ausente / re-agendamiento prioritario (Fase 102) — solo tiene sentido cuando status='rescheduled'. */
  rescheduled_to: string | null;
  reschedule_reason: string | null;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'phone' | 'latitude' | 'longitude'> | null;
  assigned_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface InstallationPostponement {
  id: string;
  installation_id: string;
  technician_id: string;
  postponed_at: string;
  reason: string;
  crew_snapshot: { technician_id: string; role: string }[];
  technician?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface Installation {
  /** NULL conserva la regla histórica de 10 puntos. */
  points: number | null;
  installation_postponements?: Pick<InstallationPostponement, 'id'>[];
  id: string;
  client_id: string;
  contract_id: string | null;
  status: InstallationStatus;
  /** Prioridad de despacho (Fase 108) — mismo enum/significado que Ticket.priority. */
  priority: TicketPriority;
  scheduled_date: string | null;
  scheduled_time: string | null;
  /** Agendamiento de hora exacta (Fase 101/B) — nullable, lo asigna despacho desde el tablero Timeline. */
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  /** Fase 132 — true una vez que el backend ya mando el aviso de "faltan 30 min" (evita duplicarlo); se resetea sola si scheduled_start_at cambia. */
  alerta_enviada: boolean;
  assigned_to: string | null;
  notes: string | null;
  /** Nota libre del tecnico para instalaciones "Solo IPTV" (Fase 45) — cuenta/usuario IPTV en el Smart TV del cliente. */
  iptv_account_note: string | null;
  /** Ausente antes de migrar; NULL en órdenes anteriores, sin backfill. */
  iptv_policy_version?: 1 | null;
  closure_operation_id?: string | null;
  closure_payload_hash?: string | null;
  iptv_installation_mode?: import('@/lib/installationIptv').IptvInstallationMode | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'phone' | 'phone_2' | 'address' | 'latitude' | 'longitude'> | null;
  contracts?: Pick<ServiceContract, 'id' | 'contract_number' | 'service_type'> | null;
  assigned_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

/** Mantenimiento preventivo / peinado de NAPs (Fase 101) — 3er tipo de orden,
 *  junto a Ticket (averia) e Installation (alta). A diferencia de esos dos,
 *  client_id es opcional: una rutina puede apuntar a una zona o caja NAP sin
 *  ser de un cliente puntual. */
export interface RoutineReturn {
  id: string;
  routine_id: string;
  technician_id: string;
  returned_at: string;
  reason: string;
  crew_snapshot: { technician_id: string; role: string }[];
  technician?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface Routine {
  routine_returns?: Pick<RoutineReturn, 'id'>[];
  id: string;
  routine_number: string | null;
  title: string;
  description: string | null;
  category: RoutineCategory;
  /** Fase 129 — clasificacion amplia + subtipo especifico dentro del grupo (texto libre, ver SUBTIPOS en RutinasView.vue). */
  tipo_rutina: RoutineTipo;
  subtipo: string | null;
  zone_id: string | null;
  nap_elemento_id: string | null;
  client_id: string | null;
  /** Fase 159 — contrato/servicio EXACTO que se traslada (subtipo = 'traslado_servicio'); null en el resto de rutinas. Un cliente puede tener mas de un servicio (Fase 37), nunca se elige por client_id solo. */
  contract_id: string | null;
  /** Fase 129 — destino en texto libre cuando no hay cliente/zona/NAP puntual (ej. "Agencia de Transportes Flores"). */
  direccion_destino: string | null;
  /** Fase 129 — equipos a llevar de stock cuando la rutina es una visita comercial (ver RoutineAdicionales). */
  adicionales_json: RoutineAdicionales;
  status: RoutineStatus;
  /** Prioridad de despacho (Fase 108) — mismo enum/significado que Ticket.priority. */
  priority: TicketPriority;
  /** Fase 130 — puntaje para el Ranking de tecnicos, obligatorio (>0) desde el formulario; nullable en BD solo por rutinas historicas previas a esta fase. */
  points: number | null;
  assigned_to: string | null;
  scheduled_date: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  /** Fase 132 — true una vez que el backend ya mando el aviso de "faltan 30 min" (evita duplicarlo); se resetea sola si scheduled_start_at cambia. */
  alerta_enviada: boolean;
  closure_notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'phone' | 'latitude' | 'longitude'> | null;
  zones?: Pick<Zone, 'id' | 'name'> | null;
  nap_elemento?: Pick<InfraElemento, 'id' | 'name'> | null;
  assigned_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
  /** Fase 159 — contrato trasladado, con su zona/direccion ACTUALES (antes del cierre). */
  service_contracts?:
    | (Pick<ServiceContract, 'id' | 'contract_number' | 'client_code' | 'zone_id' | 'installation_address' | 'status'> & {
        zones?: Pick<Zone, 'id' | 'name'> | null;
      })
    | null;
}

export interface InventoryCategory {
  id: string;
  slug: string;
  name: string;
  icon: string;
  color: string;
  sort_order: number;
  is_active: boolean;
}

/** Fila del RPC inventory_get_albums (Fase 44) — un álbum real (por categoría) o el virtual "por_recoger". */
export interface InventoryAlbumSummary {
  album_slug: string;
  album_name: string;
  icon: string;
  color: string;
  sort_order: number;
  item_count: number;
  low_stock: number;
  total_value: number;
}

export interface InventoryProduct {
  id: string;
  name: string;
  /** Etiqueta heredada (texto libre, pre-Fase 44). Se conserva para no romper selects existentes; la UI nueva agrupa por category_id. */
  category: string | null;
  category_id: string | null;
  unit: string;
  price: number;
  min_stock: number;
  current_stock: number;
  is_active: boolean;
  is_serialized: boolean;
  purchase_date: string | null;
  created_at: string;
  updated_at: string;
  inventory_categories?: Pick<InventoryCategory, 'id' | 'slug' | 'name' | 'icon' | 'color'> | null;
}

export interface InventoryUnit {
  id: string;
  product_id: string;
  serial_number: string | null;
  mac_address: string | null;
  status: InventoryUnitStatus;
  client_id: string | null;
  /** A que servicio/linea del cliente esta asignado este equipo (Fase 37) — null en clientes con un solo contrato historico (backfill automatico) o pendiente de asignar a mano. */
  contract_id: string | null;
  installation_id: string | null;
  /** Averia que origino la asignacion (Fase 95) — null si vino de una instalacion o de la ficha del cliente directo. */
  ticket_id: string | null;
  assigned_at: string | null;
  /** Tecnico asignado a ir a recoger el equipo (Fase 51) — solo distinto de null mientras status = 'en_recupero'. */
  pending_pickup_by: string | null;
  /** Fase 164: tecnico que tiene el equipo en su custodia — solo distinto de null mientras status es 'with_technician'/'pending_return'. */
  custody_technician_id: string | null;
  /** Fase 162: distinto de null mientras el equipo esta bajo el control exclusivo de una rutina (instalado/retirado por esa rutina) — mientras lo esta, el Kardex general (Marcar Disponible/Recupero/Averiado/Dar de baja/Reparado) lo rechaza; la unica via valida es la operacion de inventario de la propia rutina (instalar/retirar/aprobar/rechazar/desvincular/recibir). */
  routine_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** inventory_categories.slug (ej. 'onu') viaja anidado para distinguir Modem/ONT de TV Box/Mesh sin otro round-trip (Fase 71). */
  product?:
    | (Pick<InventoryProduct, 'id' | 'name' | 'category'> & { inventory_categories?: Pick<InventoryCategory, 'slug'> | null })
    | null;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'document_number'> | null;
  pending_pickup_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
  custody_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
  /** Fase 162: rutina duena del equipo mientras routine_id no sea null — solo lo necesario para enlazar a ella, nunca para decidir logica de negocio en el cliente. */
  routines?: Pick<Routine, 'id' | 'routine_number' | 'status'> | null;
}

/** Fase 164: saldo de un consumible en custodia de un tecnico (no es stock central — ver technician_material_custody_events). */
export interface TechnicianMaterialCustody {
  technician_id: string;
  product_id: string;
  quantity: number;
  updated_at: string;
  product?: Pick<InventoryProduct, 'id' | 'name' | 'unit'> | null;
}

export interface TechnicianMaterialReturnRequest {
  id: string;
  technician_id: string;
  product_id: string;
  quantity: number;
  reason: string;
  status: 'pending' | 'confirmed' | 'rejected';
  requested_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  product?: Pick<InventoryProduct, 'id' | 'name' | 'unit'> | null;
  technician?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

/** Fase 164 (Fase C): resumen de conciliacion de solo lectura — almacen vs custodia de tecnicos vs instalado. ADMIN/SUPERADMIN exclusivo. */
export interface InventoryCustodySummaryRow {
  product_id: string;
  product_name: string;
  is_serialized: boolean;
  unit: string;
  warehouse_qty: number;
  custody_qty: number;
  installed_qty: number | null;
  other_qty: number | null;
  custody_by_technician: Record<string, number>;
}

export interface MyInventoryCustody {
  units: Array<{
    id: string;
    serial_number: string | null;
    mac_address: string | null;
    status: InventoryUnitStatus;
    product: Pick<InventoryProduct, 'id' | 'name'>;
  }>;
  materials: Array<{ product: Pick<InventoryProduct, 'id' | 'name' | 'unit'>; quantity: number }>;
  pendingReturnRequests: Array<{
    id: string;
    product: Pick<InventoryProduct, 'id' | 'name'>;
    quantity: number;
    status: 'pending' | 'confirmed' | 'rejected';
    requested_at: string;
  }>;
}

export interface InventoryUnitEvent {
  id: string;
  unit_id: string;
  from_status: InventoryUnitStatus | null;
  to_status: InventoryUnitStatus;
  client_id: string | null;
  installation_id: string | null;
  ticket_id: string | null;
  /** Tecnico responsable del recojo en este evento puntual (Fase 51). */
  assigned_to: string | null;
  reason: string | null;
  created_by: string | null;
  created_at: string;
  author?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name'> | null;
  assigned_profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface InventoryMovement {
  id: string;
  product_id: string;
  movement_type: InventoryMovementType;
  quantity: number;
  reason: string | null;
  balance_after: number;
  ticket_id: string | null;
  installation_id: string | null;
  created_by: string | null;
  created_at: string;
  /** Si no es null, este movimiento es la reversion de otro (Fase 58) — referencia al original. */
  reverses_movement_id: string | null;
  author?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
  product?: Pick<InventoryProduct, 'id' | 'name' | 'unit'> | null;
}

export interface InfraElemento {
  map_removed_at?: string | null;
  id: string;
  name: string;
  tipo: InfraElementoTipo;
  potencia: string | null;
  spliteo: string | null;
  puertos_total: number | null;
  is_active: boolean;
  photo_path: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  zone_id: string | null;
  kml_ref: string | null;
  import_batch_id: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Fase 8: fibra optica (cables, hilos, fusiones, puertos NAP) ----

export type FoCableTipo = 'troncal' | 'ramal';
export const FO_HILOS_TOTAL_OPCIONES = [6, 12, 24, 48, 72, 96, 144] as const;
export type FoHilosTotal = (typeof FO_HILOS_TOTAL_OPCIONES)[number];
export type FoHiloEstadoTipo = 'libre' | 'usado' | 'reservado' | 'dañado';
export type FoFusionDestinoTipo = 'cable' | 'splitter_out' | 'terminado';
export type FoNapPuertoEstado = 'libre' | 'ocupado' | 'reservado' | 'dañado';

/** Punto GPS [lat, lng]. */
export type LatLngPoint = [number, number];

export interface FoCable {
  map_removed_at?: string | null;
  id: string;
  codigo: string;
  tipo: FoCableTipo;
  hilos_total: FoHilosTotal;
  metraje: number | null;
  path: LatLngPoint[];
  origen_olt_id: string | null;
  origen_infra_id: string | null;
  destino_olt_id: string | null;
  destino_infra_id: string | null;
  is_active: boolean;
  notes: string | null;
  kml_ref: string | null;
  import_batch_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Fase 29: registro de una importacion de mapa desde KML/KMZ. */
export interface MapImport {
  id: string;
  source_filename: string;
  summary: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
}

export interface FoHiloEstado {
  map_removed_at?: string | null;
  id: string;
  cable_id: string;
  hilo_index: number;
  estado: FoHiloEstadoTipo;
  notes: string | null;
  updated_at: string;
}

export interface FoFusion {
  map_removed_at?: string | null;
  id: string;
  infra_elemento_id: string;
  cable_a_id: string;
  hilo_a_index: number;
  destino_tipo: FoFusionDestinoTipo;
  cable_b_id: string | null;
  hilo_b_index: number | null;
  puerto_nap: number | null;
  notes: string | null;
  created_at: string;
}

export interface FoNapPuerto {
  id: string;
  infra_elemento_id: string;
  puerto_numero: number;
  estado: FoNapPuertoEstado;
  client_id: string | null;
  /** A que servicio/linea del cliente pertenece este puerto (Fase 38) — null en casos ambiguos (cliente multi-servicio) pendientes de reasignar a mano. */
  contract_id: string | null;
  fusion_id: string | null;
  notes: string | null;
  updated_at: string;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name'> | null;
  service_contracts?: Pick<ServiceContract, 'id' | 'contract_number' | 'client_code' | 'status'> | null;
}

export interface Tr069Device {
  id: string;
  genieacs_id: string;
  cpe_oui: string | null;
  cpe_product_class: string | null;
  cpe_serial: string;
  service_contract_id: string | null;
  notes: string | null;
  last_seen_at: string | null;
  model_name: string | null;
  firmware_version: string | null;
  wan_ip: string | null;
  ssid: string | null;
  created_at: string;
  updated_at: string;
  contracts?: Pick<ServiceContract, 'id' | 'contract_number'> | null;
}

export interface Tr069PerformanceMetric {
  id: string;
  tr069_device_id: string;
  rx_power: number | null;
  tx_power: number | null;
  temperature: number | null;
  uptime: number | null;
  connection_status: string | null;
  collected_at: string;
  created_at: string;
}

export interface OltTr069AcsProfile {
  id: string;
  olt_device_id: string;
  profile_name: string;
  acs_url: string;
  acs_username: string | null;
  acs_password: string | null;
  inform_interval: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface TicketComment {
  id: string;
  ticket_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
  author?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface Invoice {
  finance_reconciled?: boolean;
  /** 'operational' (scheduler/manual) vs 'opening_balance' (apertura financiera, Fase 12) — nunca un ingreso nuevo. */
  finance_origin?: 'operational' | 'opening_balance';
  id: string;
  invoice_number: string | null;
  contract_id: string;
  client_id: string;
  period_start: string;
  period_end: string;
  amount: number;
  /** Monto realmente cobrado (Fase 33) — nulo en facturas de antes de esta fase o aun no pagadas. */
  amount_paid: number | null;
  /** Saldo neto pendiente (amount menos sus invoice_adjustments) — lo mantiene un trigger (Fase 33b). */
  amount_due: number;
  due_date: string;
  status: InvoiceStatus;
  paid_at: string | null;
  payment_method: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name' | 'document_number'> | null;
  service_contracts?: (Pick<ServiceContract, 'id' | 'contract_number'> & Partial<Pick<ServiceContract, 'zone_id' | 'service_type' | 'zones' | 'plans'>>) | null;
}

export type ReferidoEstado = 'pendiente' | 'aplicado' | 'cancelado';
export type InvoiceAdjustmentTipo = 'averia' | 'referido' | 'saldo_a_favor' | 'promo_4to_gratis' | 'exoneracion';
export type ClientCreditMovementTipo =
  | 'pago_excedente'
  | 'consumo_saldo_favor'
  | 'referido_sobrante'
  | 'averia_sobrante'
  | 'ajuste_manual';
export type DescuentoCompensacionEstado = 'pendiente' | 'aplicado' | 'cancelado';
export type DescuentoCompensacionCriterio = 'zona' | 'olt' | 'nap';

/** Descuento de S/25 por recomendar un nuevo cliente (Fase 33) — se aplica solo en la siguiente factura del referente. */
export interface Referido {
  id: string;
  referente_client_id: string;
  referido_client_id: string;
  monto_descuento: number;
  estado: ReferidoEstado;
  invoice_id: string | null;
  created_by: string | null;
  created_at: string;
  applied_at: string | null;
  referido?: Pick<Client, 'id' | 'first_name' | 'last_name'> | null;
}

/** Una linea del desglose de descuentos/creditos aplicados a una factura (Fase 33). */
export interface InvoiceAdjustment {
  id: string;
  invoice_id: string;
  tipo: InvoiceAdjustmentTipo;
  descripcion: string;
  monto: number;
  referido_id: string | null;
  created_at: string;
}

/** Auditoria insert-only del saldo a favor de un cliente (Fase 33). */
export interface ClientCreditMovement {
  id: string;
  client_id: string;
  tipo: ClientCreditMovementTipo;
  monto: number;
  saldo_resultante: number;
  invoice_id: string | null;
  created_by: string | null;
  created_at: string;
}

/** Pago adelantado de 3 meses con el 4to gratis (Fase 33) — el trigger de la BD crea las 4 facturas. */
export interface PagoAdelantado {
  id: string;
  contract_id: string;
  client_id: string;
  meses_pagados: number;
  monto_total: number;
  payment_method: string | null;
  invoice_ids: string[] | null;
  created_by: string | null;
  created_at: string;
}

/** Descuento manual por averia/compensacion de servicio (Fase 34) — individual o de un lote masivo. */
export interface DescuentoCompensacion {
  id: string;
  client_id: string;
  /** null = compensacion para el cliente completo; con valor, solo aplica a facturas de ESE contrato (Fase 37). */
  contract_id: string | null;
  monto: number;
  motivo: string;
  estado: DescuentoCompensacionEstado;
  invoice_id: string | null;
  lote_id: string | null;
  created_by: string | null;
  created_at: string;
  applied_at: string | null;
  clients?: Pick<Client, 'id' | 'first_name' | 'last_name'> | null;
}

/** Metadata de una aplicacion masiva de descuento por averia (por zona/OLT/caja NAP). */
export interface DescuentoCompensacionLote {
  id: string;
  criterio: DescuentoCompensacionCriterio;
  criterio_id: string;
  motivo: string;
  monto: number | null;
  porcentaje: number | null;
  clientes_afectados: number;
  created_by: string | null;
  created_at: string;
}

export interface Vehiculo {
  id: string;
  tipo: VehiculoTipo;
  placa: string;
  marca: string;
  modelo: string | null;
  tecnico_id: string | null;
  area: string | null;
  estado: VehiculoEstado;
  soat_fecha_emision: string | null;
  soat_fecha_vencimiento: string | null;
  soat_aseguradora: string | null;
  /** Ruta del archivo dentro del bucket privado 'vehiculo-soat' (no una URL publica) — ver soatUrl en VehiculoWithUrl. */
  soat_archivo_path: string | null;
  kilometraje_actual: number;
  fecha_ultimo_mantenimiento: string | null;
  tipo_ultimo_mantenimiento: MantenimientoTipo | null;
  proximo_mantenimiento_fecha: string | null;
  proximo_mantenimiento_km: number | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  tecnico?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

/** Activo fijo (no consumible) entregado a un tecnico — celular corporativo,
 *  herramienta o indumentaria/EPP (Fase 116). A diferencia de InventoryProduct
 *  no tiene Kardex de stock: es 1:1 con un responsable mientras esta en uso.
 *  El % de vida util restante y el costo depreciado sugerido para reposicion
 *  se calculan en el frontend (ver lib/activosDepreciacion.ts) a partir de
 *  fecha_entrega + vida_util_meses + costo_compra, no se persisten. */
export interface ActivoTecnico {
  id: string;
  categoria: ActivoCategoria;
  codigo: string;
  nombre: string;
  modelo: string | null;
  costo_compra: number;
  fecha_compra: string | null;
  vida_util_meses: number;
  tecnico_id: string | null;
  fecha_entrega: string | null;
  estado: ActivoEstado;
  /** Ruta dentro del bucket privado 'activos-cargos' (no una URL publica) — ver cargoUrl en ActivoTecnicoWithUrl. */
  cargo_documento_path: string | null;
  notas: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  tecnico?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export type JobType = 'installation' | 'ticket' | 'routine';

/** Cierre de un trabajo de campo (alta o averia) — GPS del cierre, serial de
 *  ONT leido por QR y firma de conformidad. Ver Fase 32. */
export interface WorkOrderClosure {
  id: string;
  job_type: JobType;
  job_id: string;
  client_id: string;
  latitude: number | null;
  longitude: number | null;
  ont_serial: string | null;
  closure_notes: string | null;
  signature_path: string | null;
  /** Lectura manual de potencia optica (dBm) si la averia exigio recablear/revisar la fibra (Fase 95) — opcional, aparte del diagnostico en vivo. */
  potencia_dbm: number | null;
  closed_by: string | null;
  created_at: string;
}

/** Galeria de evidencia fotografica de un cierre de trabajo (no tiene slot
 *  fijo por categoria como client_photos: una averia puede visitarse mas de
 *  una vez y cada cierre conserva sus propias fotos). */
export interface WorkOrderPhoto {
  id: string;
  job_type: JobType;
  job_id: string;
  category: string;
  storage_path: string;
  /** Solo relevante para fotos de fachada/modem capturadas en una averia (Fase 95) — el resto queda 'approved' por defecto. */
  status: WorkOrderPhotoStatus;
  uploaded_by: string | null;
  created_at: string;
}

export type JobAssigneeRole = 'leader' | 'support';

/** Un integrante de la cuadrilla de un ticket/instalacion (Fase 94) — mismo
 *  patron polimorfico (job_type/job_id) que WorkOrderPhoto/WorkOrderClosure.
 *  Maximo 1 'leader' por orden (constraint en BD); el resto son 'support'.
 *  tickets.assigned_to / installations.assigned_to quedan sincronizados con
 *  el 'leader' via trigger, para no romper RLS/reportes que dependen de esa
 *  columna — esta tabla es la fuente de verdad de la cuadrilla completa. */
export interface JobAssignee {
  job_type: JobType;
  job_id: string;
  technician_id: string;
  role: JobAssigneeRole;
  created_at: string;
  profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export interface MantenimientoHistorial {
  id: string;
  vehiculo_id: string;
  fecha: string;
  tipo: MantenimientoTipo;
  descripcion: string | null;
  costo: number | null;
  taller: string | null;
  kilometraje: number | null;
  created_by: string | null;
  created_at: string;
  author?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

export type CajaChicaTipo = 'ingreso' | 'egreso';

/** Categoria editable (Fase 43) — el usuario puede crear una nueva desde el
 *  formulario y queda disponible para el resto de los movimientos. */
export interface CajaChicaCategoria {
  id: string;
  nombre: string;
  /** Fase 30: separa las categorías manuales de ingreso/egreso — las automáticas
   *  ("Cobros de clientes"=ingreso, "Retiros del propietario"=egreso) nunca
   *  aparecen en el selector manual, sin importar este valor. */
  tipo: CajaChicaTipo;
  /** Si true, el formulario ofrece vincular el movimiento a un vehiculo de Flota. */
  permite_vehiculo: boolean;
  created_at: string;
}

export interface CajaChicaMovimiento {
  id: string;
  fecha: string;
  tipo: CajaChicaTipo;
  finance_kind?: 'manual'|'collection'|'payment_reversal'|'owner_withdrawal'|'movement_reversal';
  source_payment_id?: string|null;
  source_movement_id?: string|null;
  collector_id?: string|null;
  reversed_at?: string|null;
  reversed_by?: string|null;
  reversal_reason?: string|null;
  categoria_id: string;
  monto: number;
  descripcion: string;
  responsable: string;
  vehiculo_id: string | null;
  /** Ruta dentro del bucket privado 'caja-chica-comprobantes' (no una URL publica) — ver url en CajaChicaMovimientoWithUrl. */
  comprobante_path: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  caja_chica_categorias?: Pick<CajaChicaCategoria, 'id' | 'nombre' | 'permite_vehiculo' | 'tipo'> | null;
  vehiculos?: Pick<Vehiculo, 'id' | 'placa' | 'marca' | 'modelo'> | null;
  /** Fase 30: quién usó el sistema para registrar el movimiento — separado de "responsable". */
  created_by_profile?: { id: string; full_name: string | null; email: string } | null;
  /** Fase 30.2: recibo real del pago vinculado (solo collection/payment_reversal) — para mostrar un identificador comprensible en vez del UUID. */
  linked_payment?: { receipt_number: string | null } | null;
}

// ---- Control de Asistencia (Fase 117) ----
export type AsistenciaEstado = 'Puntual' | 'Tardanza' | 'En Almuerzo' | 'Finalizado' | 'Falta';

/** Configuracion unica (1 fila) de geocerca de oficina y horarios — editable solo por SUPERADMIN/ADMIN. */
export interface CompanySettings {
  id: 1;
  oficina_lat: number;
  oficina_lng: number;
  oficina_radio_m: number;
  tolerancia_min: number;
  /** Formato HH:MM:SS (columna `time` de Postgres). */
  lunes_hora_ingreso: string;
  resto_hora_ingreso: string;
  almuerzo_min: number;
  updated_at: string;
}

export interface Feriado {
  fecha: string;
  nombre: string;
  created_by: string | null;
  created_at: string;
}

/** Marcacion de un dia (1 fila por user_id+fecha) — todos los calculos (tardanza,
 *  exceso de almuerzo, fuera de geocerca) los hace el servidor (ver funciones
 *  mark_attendance_* en Supabase), nunca el cliente. */
export interface AsistenciaRegistro {
  id: string;
  user_id: string;
  fecha: string;
  es_lunes_reunion: boolean;
  hora_ingreso: string | null;
  lat_ingreso: number | null;
  lng_ingreso: number | null;
  fuera_oficina_ingreso: boolean | null;
  inicio_almuerzo: string | null;
  fin_almuerzo: string | null;
  lat_fin_almuerzo: number | null;
  lng_fin_almuerzo: number | null;
  fuera_oficina_fin_almuerzo: boolean | null;
  duracion_almuerzo_min: number | null;
  exceso_almuerzo_min: number | null;
  hora_salida: string | null;
  lat_salida: number | null;
  lng_salida: number | null;
  minutos_tardanza: number;
  estado: AsistenciaEstado;
  created_at: string;
  updated_at: string;
  profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

// ---- Novedades de asistencia (Fase A2) ----
export type NovedadTipo = 'vacaciones' | 'descanso_programado' | 'permiso_horas' | 'media_jornada';
export type NovedadTurno = 'manana' | 'tarde';

/** Programada y aprobada en un solo paso por SUPERADMIN (no hay "pendiente"
 *  como en A1/ausencias) — ver asistencia_novedad_crear/cancelar. */
export interface AsistenciaNovedad {
  id: string;
  user_id: string;
  tipo: NovedadTipo;
  fecha_inicio: string;
  fecha_fin: string;
  turno: NovedadTurno | null;
  hora_inicio: string | null;
  hora_fin: string | null;
  motivo: string | null;
  estado: 'activa' | 'cancelada';
  version: number;
  created_by: string;
  created_at: string;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancel_motivo: string | null;
  profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}

/** Fila expandida por día de `asistencia_novedades_resumen` — sin motivo
 *  privado, para que ADMIN interprete el tablero de un colega. */
export interface NovedadResumen {
  user_id: string;
  fecha: string;
  tipo: NovedadTipo;
  turno: NovedadTurno | null;
  hora_inicio: string | null;
  hora_fin: string | null;
}

/**
 * Horario parcial RECURRENTE (semanal) por trabajador — Fase A2.1. Distinto
 * de una novedad: no es un permiso de un día, es el patrón habitual de ese
 * día de la semana (ej. todos los sábados). `dia_semana` usa el mismo
 * criterio que `extract(dow from ...)`/`diaSemanaLima` (0=domingo..6=sábado),
 * pero el servidor solo acepta 1..6 (domingo queda fuera de alcance).
 */
export interface HorarioPersonal {
  id: string;
  user_id: string;
  dia_semana: number;
  turno: NovedadTurno;
  hora_ingreso: string;
  hora_salida: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  profile?: Pick<StaffProfile, 'id' | 'full_name' | 'email'> | null;
}
