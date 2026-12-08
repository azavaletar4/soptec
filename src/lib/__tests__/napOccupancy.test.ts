import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countOcupadosReales, serviciosOcupados, classifyNapServices, occupiesCommercialCapacity, buildContractNapIndex, resolveContractNap, compareNapName } from '../napOccupancy';

test('NAP occupancy: counts only ocupado ports that still have a client_id', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'c1' },
    { estado: 'ocupado', client_id: null }, // residuo: cliente/contrato eliminado (ON DELETE SET NULL)
    { estado: 'ocupado', client_id: null },
    { estado: 'libre', client_id: null },
    { estado: 'reservado', client_id: null },
    { estado: 'ocupado', client_id: 'c2' },
  ] as const;
  assert.equal(countOcupadosReales(puertos), 2);
});

test('NAP occupancy: real-world case (caja NAP - 01) — 9 filas ocupado, 5 residuos sin cliente', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'cliente-1' },
    { estado: 'ocupado', client_id: null },
    { estado: 'ocupado', client_id: null },
    { estado: 'ocupado', client_id: null },
    { estado: 'ocupado', client_id: null },
    { estado: 'ocupado', client_id: null },
    { estado: 'ocupado', client_id: 'cliente-2' },
    { estado: 'ocupado', client_id: 'cliente-3' },
    { estado: 'ocupado', client_id: 'cliente-4' },
  ] as const;
  assert.equal(countOcupadosReales(puertos), 4);
});

test('NAP occupancy: sin residuos, el conteo no cambia', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'c1' },
    { estado: 'ocupado', client_id: 'c2' },
    { estado: 'libre', client_id: null },
  ] as const;
  assert.equal(countOcupadosReales(puertos), 2);
});

test('NAP occupancy: caja vacia', () => {
  assert.equal(countOcupadosReales([]), 0);
});

test('comercial: activos/suspendidos ocupan, cancelados sólo historial; no muta vínculos', () => {
 const rows = ['active','suspended','cancelled'].map((status,i)=>({estado:'ocupado' as const,client_id:'same-client',contract_id:'contract-'+i,puerto_numero:i,service_contracts:{status:status as 'active'|'suspended'|'cancelled'}}));
 const before=JSON.stringify(rows), result=classifyNapServices(rows);
 assert.equal(countOcupadosReales(rows),2);assert.equal(serviciosOcupados(rows).length,2);assert.equal(result.history.length,1);
 assert.equal(JSON.stringify(rows),before);assert.ok(occupiesCommercialCapacity('suspended'));assert.equal(occupiesCommercialCapacity('cancelled'),false);
 // Repetir vínculo histórico no duplica ocupación ni historial.
 assert.equal(classifyNapServices([...rows,rows[2]]).history.length,1);
});

test('Fase 157 — serviciosOcupados: sin duplicados, devuelve un puerto por servicio', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'c1', contract_id: 'ctr1', puerto_numero: 2 },
    { estado: 'ocupado', client_id: 'c2', contract_id: 'ctr2', puerto_numero: 1 },
    { estado: 'libre', client_id: null, contract_id: null, puerto_numero: 3 },
  ] as const;
  const result = serviciosOcupados(puertos);
  assert.equal(result.length, 2);
  // Ordenado por puerto_numero, aunque el numero en si no se use en la UI.
  assert.deepEqual(result.map((r) => r.contract_id), ['ctr2', 'ctr1']);
});

test('Fase 157 — serviciosOcupados: el mismo contrato en 2 puertos cuenta UNA sola vez (edicion manual fuera del flujo normal)', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'c1', contract_id: 'ctr1', puerto_numero: 5 },
    { estado: 'ocupado', client_id: 'c1', contract_id: 'ctr1', puerto_numero: 1 },
    { estado: 'ocupado', client_id: 'c2', contract_id: 'ctr2', puerto_numero: 3 },
  ] as const;
  const result = serviciosOcupados(puertos);
  assert.equal(result.length, 2);
  // Se queda con el de menor puerto_numero (representante estable).
  assert.equal(result.find((r) => r.contract_id === 'ctr1')?.puerto_numero, 1);
});

test('Fase 157 — serviciosOcupados: caso ambiguo (client_id sin contract_id) dedupe por client_id', () => {
  const puertos = [
    { estado: 'ocupado', client_id: 'c1', contract_id: null, puerto_numero: 2 },
    { estado: 'ocupado', client_id: 'c1', contract_id: null, puerto_numero: 4 },
  ] as const;
  const result = serviciosOcupados(puertos);
  assert.equal(result.length, 1);
  assert.equal(result[0].puerto_numero, 2);
});

test('Fase 157 — serviciosOcupados: puertos fantasma (sin client_id) e inactivos se excluyen igual que countOcupadosReales', () => {
  const puertos = [
    { estado: 'ocupado', client_id: null, contract_id: null, puerto_numero: 1 },
    { estado: 'reservado', client_id: 'c1', contract_id: 'ctr1', puerto_numero: 2 },
    { estado: 'ocupado', client_id: 'c2', contract_id: 'ctr2', puerto_numero: 3 },
  ] as const;
  const result = serviciosOcupados(puertos);
  assert.equal(result.length, 1);
  assert.equal(result[0].contract_id, 'ctr2');
});

test('buildContractNapIndex: cliente con dos servicios en NAP distintas resuelve cada contrato a su propia caja', () => {
  const elementos = [
    { id: 'nap-a', name: 'PON 1 - 01', zone_id: 'north', tipo: 'caja_nap' },
    { id: 'nap-b', name: 'PON 2 - 01', zone_id: 'north', tipo: 'caja_nap' },
  ];
  const napPuertosPorElemento = {
    'nap-a': [{ estado: 'ocupado' as const, contract_id: 'ctr1', infra_elemento_id: 'nap-a' }],
    'nap-b': [{ estado: 'ocupado' as const, contract_id: 'ctr2', infra_elemento_id: 'nap-b' }],
  };
  const index = buildContractNapIndex(napPuertosPorElemento, elementos);
  assert.equal(index.get('ctr1')?.infraElementoId, 'nap-a');
  assert.equal(index.get('ctr2')?.infraElementoId, 'nap-b');
});

test('buildContractNapIndex: misma caja NAP (nombre) en zonas distintas no se confunde — se indexa por id, no por nombre', () => {
  const elementos = [
    { id: 'nap-north-01', name: 'PON 1 - 01', zone_id: 'north', tipo: 'caja_nap' },
    { id: 'nap-south-01', name: 'PON 1 - 01', zone_id: 'south', tipo: 'caja_nap' },
  ];
  const napPuertosPorElemento = {
    'nap-north-01': [{ estado: 'ocupado' as const, contract_id: 'ctr-north', infra_elemento_id: 'nap-north-01' }],
    'nap-south-01': [{ estado: 'ocupado' as const, contract_id: 'ctr-south', infra_elemento_id: 'nap-south-01' }],
  };
  const index = buildContractNapIndex(napPuertosPorElemento, elementos);
  assert.equal(index.get('ctr-north')?.infraElementoId, 'nap-north-01');
  assert.equal(index.get('ctr-south')?.infraElementoId, 'nap-south-01');
  assert.equal(index.get('ctr-north')?.zoneId, 'north');
  assert.equal(index.get('ctr-south')?.zoneId, 'south');
});

test('buildContractNapIndex: ignora puertos libres/reservados y residuos sin contract_id', () => {
  const elementos = [{ id: 'nap-a', name: 'PON 1 - 01', zone_id: 'north', tipo: 'caja_nap' }];
  const napPuertosPorElemento = {
    'nap-a': [
      { estado: 'libre' as const, contract_id: null, infra_elemento_id: 'nap-a' },
      { estado: 'reservado' as const, contract_id: 'ctr-reservado', infra_elemento_id: 'nap-a' },
      { estado: 'ocupado' as const, contract_id: null, infra_elemento_id: 'nap-a' },
    ],
  };
  const index = buildContractNapIndex(napPuertosPorElemento, elementos);
  assert.equal(index.size, 0);
});

test('resolveContractNap: distingue resuelto / sin NAP / fuente no disponible (consulta fallida nunca es "sin NAP")', () => {
  const index = new Map([['ctr1', { infraElementoId: 'nap-a', name: 'PON 1 - 01', zoneId: 'north' }]]);
  assert.deepEqual(resolveContractNap('ctr1', index), { status: 'resolved', nap: { infraElementoId: 'nap-a', name: 'PON 1 - 01', zoneId: 'north' } });
  assert.deepEqual(resolveContractNap('ctr-sin-nap', index), { status: 'none' });
  assert.deepEqual(resolveContractNap(null, index), { status: 'none' });
  assert.deepEqual(resolveContractNap('ctr1', null), { status: 'unavailable' });
});

test('compareNapName: orden natural "PON 1, PON 2... PON 10", nunca alfabetico puro', () => {
  const names = ['PON 10 - 01', 'PON 2 - 01', 'PON 1 - 01'];
  assert.deepEqual([...names].sort(compareNapName), ['PON 1 - 01', 'PON 2 - 01', 'PON 10 - 01']);
});
