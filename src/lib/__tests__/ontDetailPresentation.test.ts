import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatOntDate, ontReadingAge, formatOntPower, ontRxTone } from '../ontDetailPresentation';

test('fechas guardadas se presentan en Lima incluso con otra zona del dispositivo', () => {
  assert.equal(formatOntDate('2026-12-02T20:54:04.841+00:00'), new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima',
  }).format(new Date('2026-12-02T15:54:04-05:00')));
  for (const value of [null, undefined, '', 'inválida', 42]) assert.equal(formatOntDate(value), 'Sin fecha disponible');
});
test('antigüedad usa la fecha de evidencia, nunca la de apertura', () => {
  const now = Date.parse('2026-12-05T20:00:00Z');
  assert.equal(ontReadingAge('2026-12-02T20:00:00Z', now), 'hace 3 d');
  assert.equal(ontReadingAge('2026-12-05T19:50:00Z', now), 'hace 10 min');
  assert.equal(ontReadingAge(null, now), 'Sin fecha disponible');
});
test('señal ausente no se convierte en cero y se conserva el umbral existente', () => {
  for (const value of [null, undefined, NaN, '0']) assert.equal(formatOntPower(value), 'Sin lectura actual');
  assert.equal(formatOntPower(0), '0 dBm');
  assert.equal(formatOntPower(-22.29), '-22.29 dBm');
  assert.equal(ontRxTone(null), 'muted');
  assert.equal(ontRxTone(-27), 'healthy');
  assert.equal(ontRxTone(-27.01), 'warning');
});
