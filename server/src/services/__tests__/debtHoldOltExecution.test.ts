import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeOntProfileOnDevice } from '../debtHoldService';
import { startFakeOltCli } from './fakeOltCli';
import { TEST_USERNAME, TEST_PASSWORD } from '../../telnet/__tests__/fakeOltServer';
import { parseFullRunningConfig } from '../../ssh/zteParsers';
import { runTelnetCommands } from '../../telnet/client';
import { setAdminStateCommands } from '../../ssh/zteCommands';

// Fase 39: changeOntProfileCommands YA SE VALIDÓ contra el equipo real
// (05/12/2026, ONT de prueba "oficina ofi", 1/2/2:21) — esta prueba es la mejor
// aproximación disponible sin equipo real: confirma que la secuencia exacta
// de comandos se envía y se interpreta tal cual por el mismo simulador de
// CLI ya usado para el alta (registerOntCommands, confirmado contra
// producción) — NO reemplaza una prueba manual contra una ONT real de bajo
// riesgo, que sigue pendiente antes de usar esto con cualquier cliente.
let deviceCounter = 0;
function nextDeviceId(): string {
  deviceCounter += 1;
  return `debt-hold-test-device-${deviceCounter}`;
}

test('changeOntProfileOnDevice: envía tcont/traffic-limit correctos y el simulador los refleja en running-config', async () => {
  const { port, close } = await startFakeOltCli({
    initialEntries: { '1/2/2:5': { onuType: 'GPT-2741GNAC', serial: 'HWTCABD21CB4', description: 'cliente', tcontProfile: 'INTERNET-UP', trafficProfile: 'INTERNET-DOWN' } },
  });
  try {
    const device = { id: nextDeviceId(), host: '127.0.0.1', telnet_port: port, username: TEST_USERNAME, password: TEST_PASSWORD };
    const result = await changeOntProfileOnDevice(device, { shelf: 1, slot: 2, port: 2 }, 5, 'SMARTOLT-corte-UP', 'SMARTOLT-corte-DOWN');
    assert.equal(result.ok, true, result.error);

    const [raw] = await runTelnetCommands({ host: '127.0.0.1', port, username: TEST_USERNAME, password: TEST_PASSWORD }, ['show running-config']);
    const config = parseFullRunningConfig(raw!);
    const iface = config.get('1/2/2:5');
    assert.ok(iface, 'la interfaz de la ONU 5 debe seguir existiendo tras el cambio');
    assert.equal(iface!.tcontProfile, 'SMARTOLT-corte-UP');
    assert.equal(iface!.trafficProfile, 'SMARTOLT-corte-DOWN');
  } finally {
    await close();
  }
});

test('changeOntProfileOnDevice: falla con mensaje claro si el equipo no responde (nunca declara éxito a ciegas)', async () => {
  const { port, close } = await startFakeOltCli({
    initialEntries: { '1/2/2:5': { onuType: 'GPT-2741GNAC', serial: 'HWTCABD21CB4', description: 'cliente' } },
    intercept: (line) => (line.startsWith('tcont 1 profile') ? { action: 'hang' } : null),
  });
  try {
    const device = { id: nextDeviceId(), host: '127.0.0.1', telnet_port: port, username: TEST_USERNAME, password: TEST_PASSWORD };
    const result = await changeOntProfileOnDevice(
      device, { shelf: 1, slot: 2, port: 2 }, 5, 'SMARTOLT-corte-UP', 'SMARTOLT-corte-DOWN', 'interactive', 600,
    );
    assert.equal(result.ok, false);
    assert.ok(result.error);
  } finally {
    await close();
  }
});

test('setAdminStateCommands: entra a la interfaz PROPIA de la ONU (no al puerto PON) — forma corregida tras el rechazo real del equipo', () => {
  const ref = { shelf: 1, slot: 2, port: 2 };
  assert.deepEqual(setAdminStateCommands(ref, 21, false), [
    'enable', 'configure terminal', 'interface gpon-onu_1/2/2:21', 'admin-state disable', 'exit',
  ]);
  assert.deepEqual(setAdminStateCommands(ref, 21, true), [
    'enable', 'configure terminal', 'interface gpon-onu_1/2/2:21', 'admin-state enable', 'exit',
  ]);
});
