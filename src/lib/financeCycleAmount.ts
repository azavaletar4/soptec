// Fase 32, pendiente lógico 1 (ver docs/finanzas-fase31b3-20261128/HANDOFF_CLAUDE.md):
// el "importe exigible del ciclo" no puede inferirse de monthly_fee, del
// último pago, ni de una igualdad casual entre due_date y la proyección de
// ciclo comercial (collection.bucket/nextDueDate de finance_contract_collection_status,
// que es informativa — nunca certifica qué factura real vence). Esta función
// NUNCA usa esa proyección: solo agrupa facturas reales (ya filtradas por el
// llamador: pendientes, conciliadas, saldo>0) por su propio due_date, el
// único dato documental y verificable disponible.
export type CycleGroupKey = 'today' | 'soon' | 'grace';

export interface CycleCandidateInvoice {
  due_date: string;
}

export function selectCycleInvoices<T extends CycleCandidateInvoice>(
  invoices: T[],
  key: CycleGroupKey,
  today: string,
  soonThrough: string,
): T[] {
  if (key === 'today') return invoices.filter((i) => i.due_date === today);
  if (key === 'soon') return invoices.filter((i) => i.due_date > today && i.due_date <= soonThrough);
  return invoices.filter((i) => i.due_date < today);
}
