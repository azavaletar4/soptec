import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findServicesWithZoneWithoutNap } from '../napPendingAssignment';
import { buildContractNapIndex } from '../napOccupancy';

const zone = { id: 'north', name: 'PON 1 - Norte' };
const contract = (changes: Record<string, unknown>) => ({
  id: 'ctr1', client_id: 'cli1', contract_number: 'CTR-2026-00001', client_code: 'C-001',
  installation_address: 'Av. Siempre Viva 123', status: 'active' as const, zone_id: zone.id, zones: zone,
  clients: { id: 'cli1', first_name: 'Mariana', last_name: 'Torres', document_number: '12345678', phone: '999999999' },
  ...changes,
});

test('servicio con zona y sin NAP (sin ONT vinculada) aparece en el listado', () => {
  const result = findServicesWithZoneWithoutNap([contract({})], new Map());
  assert.equal(result.dataAvailable, true);
  assert.equal(result.services.length, 1);
  assert.equal(result.services[0]!.contractId, 'ctr1');
  assert.equal(result.inconsistentCount, 0);
});

test('servicio con zona y NAP ya ocupada no aparece (ya resuelto, con o sin ONT da igual)', () => {
  const napByContract = new Map([['ctr1', { infraElementoId: 'nap-a', name: 'PON 1 - 01', zoneId: zone.id }]]);
  const result = findServicesWithZoneWithoutNap([contract({})], napByContract);
  assert.deepEqual(result.services, []);
});

test('servicio sin zona confirmada queda fuera de alcance de este listado', () => {
  const result = findServicesWithZoneWithoutNap([contract({ zone_id: null, zones: null })], new Map());
  assert.deepEqual(result.services, []);
  assert.equal(result.inconsistentCount, 0);
});

test('ONT sin contrato/servicio vinculado nunca entra aqui (este listado solo mira service_contracts)', () => {
  // Un ONT huérfano no tiene fila en service_contracts — no hay nada que pasarle a esta función
  // para ese caso; se confirma que la lista de contratos vacía da un resultado vacío, no un error.
  const result = findServicesWithZoneWithoutNap([], new Map());
  assert.deepEqual(result.services, []);
  assert.equal(result.dataAvailable, true);
});

test('relacion cliente inconsistente (client_id sin fila clients) se cuenta aparte, nunca mezclada con services', () => {
  const result = findServicesWithZoneWithoutNap([contract({ clients: null })], new Map());
  assert.deepEqual(result.services, []);
  assert.equal(result.inconsistentCount, 1);
});

test('consulta fallida (fuente de NAP no disponible) nunca se clasifica como "sin NAP" — dataAvailable:false, listas vacias', () => {
  const result = findServicesWithZoneWithoutNap([contract({})], null);
  assert.equal(result.dataAvailable, false);
  assert.deepEqual(result.services, []);
  assert.equal(result.inconsistentCount, 0);
});

test('distingue vigente (active/suspended) de retirado/cancelado sin ocultarlo de la lista', () => {
  const vigente = contract({ id: 'ctr-vigente', status: 'suspended' as const });
  const cancelado = contract({ id: 'ctr-cancelado', status: 'cancelled' as const });
  const result = findServicesWithZoneWithoutNap([vigente, cancelado], new Map());
  assert.equal(result.services.length, 2);
  assert.equal(result.services.find(s => s.contractId === 'ctr-vigente')?.vigente, true);
  assert.equal(result.services.find(s => s.contractId === 'ctr-cancelado')?.vigente, false);
});

test('mismo titular con dos servicios en NAP distintas: cada contrato se evalua por separado, no se mezclan', () => {
  const servicioA = contract({ id: 'ctr-a' });
  const servicioB = contract({ id: 'ctr-b' });
  const napByContract = buildContractNapIndex(
    { 'nap-b': [{ estado: 'ocupado', contract_id: 'ctr-b', infra_elemento_id: 'nap-b' }] },
    [{ id: 'nap-b', name: 'PON 2 - 01', zone_id: zone.id }],
  );
  const result = findServicesWithZoneWithoutNap([servicioA, servicioB], napByContract);
  assert.deepEqual(result.services.map(s => s.contractId), ['ctr-a']);
});

test('caja NAP con el mismo nombre en zonas diferentes no hace que un contrato parezca resuelto por error', () => {
  const elementos = [
    { id: 'nap-north', name: 'PON 1 - 01', zone_id: 'north' },
    { id: 'nap-south', name: 'PON 1 - 01', zone_id: 'south' },
  ];
  const napByContract = buildContractNapIndex(
    { 'nap-south': [{ estado: 'ocupado', contract_id: 'ctr-other-zone', infra_elemento_id: 'nap-south' }] },
    elementos,
  );
  // El contrato 'ctr1' (zona north) sigue sin NAP propia aunque exista una caja con el mismo
  // nombre ocupada por otro contrato en la zona sur.
  const result = findServicesWithZoneWithoutNap([contract({})], napByContract);
  assert.equal(result.services.length, 1);
  assert.equal(result.services[0]!.contractId, 'ctr1');
});
