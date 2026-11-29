import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectDebtService } from '../debtHoldEligibility';

const contract = {
  id: 'c1', client_id: 'cl1', status: 'active', service_type: 'internet_combo',
  finance_reconciled_at: '2026-01-01', finance_start_date: '2026-01-01',
  mikrotik_device_id: 'mk1', pppoe_username: 'user1',
};
const ont = [{ id: 'o1', client_id: 'cl1', contract_id: 'c1', retired_at: null }];
const today = '2026-11-28';
const overdueInvoice = { contract_id: 'c1', id: 'inv1', finance_reconciled: true, amount_due: 50, due_date: '2026-11-01', status: 'pending' };

test('deuda vencida y conciliada sin ningún bloqueo -> elegible', () => {
  const r = inspectDebtService(contract, ont, [overdueInvoice], today);
  assert.equal(r.hasVerifiedOverdue, true);
  assert.deepEqual(r.reasons, []);
});

test('contrato de cortesía (bloque 6, Fase 32) -> nunca elegible aunque tenga factura vencida', () => {
  const r = inspectDebtService({ ...contract, is_courtesy: true }, ont, [overdueInvoice], today);
  assert.equal(r.hasVerifiedOverdue, false);
  assert.ok(r.reasons.includes('Contrato de cortesía: excluido de cortes por deuda.'));
});

test('compromiso de pago vigente sobre la factura vencida -> protege contra el corte sin borrar la deuda', () => {
  const r = inspectDebtService(contract, ont, [overdueInvoice], today, [{ invoice_id: 'inv1' }]);
  assert.equal(r.hasVerifiedOverdue, false);
  assert.ok(r.reasons.includes('Compromiso de pago vigente protege este contrato.'));
});

test('compromiso vigente sobre OTRA factura no protege la que sí está vencida', () => {
  const r = inspectDebtService(contract, ont, [overdueInvoice], today, [{ invoice_id: 'otra-factura' }]);
  assert.equal(r.hasVerifiedOverdue, true);
  assert.ok(!r.reasons.includes('Compromiso de pago vigente protege este contrato.'));
});

test('sin compromisos: se comporta exactamente igual que antes (compatibilidad)', () => {
  const r = inspectDebtService(contract, ont, [overdueInvoice], today, []);
  assert.equal(r.hasVerifiedOverdue, true);
});

test('Fase 32C, bloque 3: cobro de campo pendiente de registrar por administración -> mismo mecanismo de compromiso protege contra el corte', () => {
  // Administración creó un compromiso sobre la factura (mismo RPC/rol que
  // Morosidad ya usa) mientras confirma el pago que el cliente dice haber
  // entregado al técnico. La protección es genérica por invoice_id: no
  // distingue el motivo del compromiso, solo que está vigente.
  const r = inspectDebtService(contract, ont, [overdueInvoice], today, [{ invoice_id: overdueInvoice.id }]);
  assert.equal(r.hasVerifiedOverdue, false);
  assert.ok(r.reasons.includes('Compromiso de pago vigente protege este contrato.'));
});
