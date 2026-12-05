import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commercialReceipt } from '../commercialReceipt';
import type { FinanceReceipt, ReceiptDocument } from '../financeReceipts';

// Fase 38: el "Concepto" del recibo debe ser el motivo escrito a mano por
// el administrador al registrar el pago (reason), no una etiqueta
// automática — pedido real del propietario ("quiero que el concepto mi
// administrador o yo lo llenemos manualmente"). Los recibos emitidos ANTES
// de esta fase nunca tuvieron `reason` en su documento — deben conservar su
// etiqueta automática anterior como respaldo histórico, nunca romperse.
function doc(overrides: Partial<ReceiptDocument> = {}): ReceiptDocument {
  return {
    version: 1, number: 'RCI-2026-00000001', business: 'Comunicaciones Rayco', paymentId: 'p1',
    receivedAt: '2026-12-02T17:21:10Z', amount: '70.00', method: 'yape', reference: '12345',
    collectorId: 'u1', kind: 'adelantado', inAdvance: true, applied: '0.00', creditGenerated: '70.00',
    contractBalanceAfter: '0.00', notice: 'Constancia interna de pago.',
    metadata: { client: { name: 'Hugo Chunga Dominguez', document: null }, contract: 'CTR-2026-00123', cintillo: '001967', service: 'internet_combo', plan: 'PLAN PREMIUM', zone: 'PON 1', collector: 'Administradora', currency: 'PEN', timezone: 'America/Lima' },
    periods: [],
    ...overrides,
  };
}
const receipt = (overrides: Partial<ReceiptDocument> = {}): FinanceReceipt => ({ document: doc(overrides), reversal: null });

test('Fase 38: con reason presente (recibo nuevo), el concepto es exactamente lo que escribió el administrador', () => {
  const r = commercialReceipt(receipt({ reason: 'Adelanto de 2 meses por viaje del cliente' }));
  assert.equal(r.concept, 'Adelanto de 2 meses por viaje del cliente');
});
test('Fase 38: reason manda incluso cuando el pago es un anticipo sin período (antes forzaba "Anticipo para próximas mensualidades")', () => {
  const r = commercialReceipt(receipt({ reason: 'Pago adelantado de enero y febrero' }));
  assert.equal(r.concept, 'Pago adelantado de enero y febrero');
});
test('Fase 38: sin reason (recibo emitido antes de esta fase), conserva la etiqueta automática histórica — nunca queda vacío', () => {
  const r = commercialReceipt(receipt({ reason: undefined }));
  assert.equal(r.concept, 'Anticipo para próximas mensualidades');
});
test('Fase 38: sin reason y con período pagado, conserva "Pago de mensualidad" como antes', () => {
  const r = commercialReceipt(receipt({
    reason: undefined, kind: 'completo', inAdvance: false,
    periods: [{ invoiceId: 'i1', invoice: 'F-1', start: '2026-12-01', end: '2026-12-31', amount: '70.00', applied: '70.00', balanceAfter: '0.00' }],
  }));
  assert.equal(r.concept, 'Pago de mensualidad');
});
test('Fase 38: reason vacío/espacios se trata como ausente (nunca un concepto en blanco)', () => {
  const r = commercialReceipt(receipt({ reason: '' }));
  assert.equal(r.concept, 'Anticipo para próximas mensualidades');
});
