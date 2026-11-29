export interface FinancialService {
  id: string; client_id: string; status: string; service_type?: string;
  finance_reconciled_at?: string | null; finance_start_date?: string | null;
  mikrotik_device_id?: string | null; pppoe_username?: string | null;
  is_courtesy?: boolean | null;
}
export interface LinkedOnt { id: string; client_id: string | null; contract_id: string | null; retired_at?: string | null }
export interface DebtBalance { contract_id: string; finance_reconciled?: boolean; amount_due: string | number; due_date: string; status: string; id?: string }
// Fase 32, bloque 6: un compromiso de pago vigente protege contra cortes
// indebidos (no elimina la deuda, solo impide que cuente como "vencida
// verificada" mientras siga vigente — nunca modifica el día de facturación
// ni el saldo). Solo requiere el invoice_id protegido; vigente = no
// cancelado ni reemplazado por otro compromiso (ver finance_payment_promises).
//
// Fase 32C, sección 3: esta misma protección —genérica por invoice_id, sin
// importar el motivo— ya cubre el caso de un cliente que entregó dinero a
// un técnico en campo y cuyo pago todavía no fue registrado por
// administración: mientras se confirma/registra el cobro real,
// administración puede crear un compromiso de pago sobre esa factura
// (RPC ya productiva `finance_save_payment_promise`, mismo rol exigido
// ADMIN/SUPERADMIN/FACTURACION, ya expuesta en Morosidad) para impedir que
// cuente como "vencida verificada". No se creó custodia de efectivo,
// rendición ni tabla nueva — se evaluó y se reutiliza el mecanismo
// existente porque su semántica (protege una factura puntual, auditado,
// mismos permisos) y sus permisos ya son compatibles. Los cortes reales
// siguen bloqueados en código (`debtHoldService.ts`,
// FINANCE_TECHNICAL_BLOCK) sin importar este mecanismo.
export interface ActivePromise { invoice_id: string }
/** Plan puro de lectura. Ningún adaptador de ejecución. */
export function inspectDebtService(
  contract: FinancialService,
  onts: LinkedOnt[],
  invoices: DebtBalance[],
  today: string,
  activePromises: ActivePromise[] = [],
) {
  const reasons: string[] = [];
  if (!contract.finance_reconciled_at || !contract.finance_start_date || contract.finance_start_date > today) reasons.push('Contrato sin conciliación inicial aprobada.');
  if (!['active', 'suspended'].includes(contract.status)) reasons.push('Estado comercial no elegible.');
  if (contract.is_courtesy) reasons.push('Contrato de cortesía: excluido de cortes por deuda.');
  const exact = onts.filter(o => o.contract_id === contract.id && !o.retired_at);
  if (exact.length !== 1 || exact.some(o => o.client_id !== contract.client_id)) reasons.push('La ONT no tiene una relación inequívoca con este contrato.');
  if (!contract.mikrotik_device_id || !contract.pppoe_username) reasons.push('Falta identificar el servicio PPPoE exacto.');
  if (contract.service_type?.toLowerCase().includes('iptv') || contract.service_type?.toLowerCase().includes('duo')) reasons.push('El alcance IPTV/Dúo requiere validación independiente antes de operar.');
  const relevant = invoices.filter(i => i.contract_id === contract.id && i.status === 'pending');
  if (relevant.some(i => !i.finance_reconciled)) reasons.push('Hay deuda histórica no conciliada.');
  const promisedInvoiceIds = new Set(activePromises.map(p => p.invoice_id));
  const overdueAll = relevant.filter(i => i.finance_reconciled && i.due_date < today && Number(i.amount_due) > 0);
  const overdue = overdueAll.filter(i => !i.id || !promisedInvoiceIds.has(i.id));
  if (overdueAll.length > 0 && overdue.length === 0) reasons.push('Compromiso de pago vigente protege este contrato.');
  return { contractId: contract.id, ontId: exact.length === 1 ? exact[0].id : null, hasVerifiedOverdue: overdue.length > 0 && reasons.length === 0, reasons, technicalState: 'unknown', executionEnabled: false as const };
}
