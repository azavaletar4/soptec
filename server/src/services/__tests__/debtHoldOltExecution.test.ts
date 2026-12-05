import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeOltCli } from './fakeOltCli';
import { TEST_USERNAME, TEST_PASSWORD } from '../../telnet/__tests__/fakeOltServer';
import { parseFullRunningConfig } from '../../ssh/zteParsers';
import { runTelnetCommands } from '../../telnet/client';
import { changeOntProfileCommands, setAdminStateCommands } from '../../ssh/zteCommands';
import { telnetTargetFor, type OltDeviceRow } from '../../lib/oltDevice';
import { withOltLock } from '../oltTelnetLock';

// Fase 39: estas pruebas NO son del mecanismo de corte por deuda (ese ya se
// implementó vía PPPoE/MikroTik, ver debtHoldService.ts — la vía OLT se
// abandonó). Siguen aquí porque validan infraestructura general de
// zteCommands.ts que SÍ sigue en uso por otras rutas reales
// (PUT /api/olt-devices/:id/onts/:ontDbId/plan, cambio de plan contratado).
//
// changeOntProfileCommands SÍ se validó contra el equipo real (05/12/2026,
// ONT de prueba "oficina ofi", 1/2/2:21) — esta prueba contra el simulador
// es la mejor regresión disponible sin volver a tocar el equipo real.
let deviceCounter = 0;
function nextDeviceId(): string {
  deviceCounter += 1;
  return `zte-commands-test-device-${deviceCounter}`;
}

test('changeOntProfileCommands: envía tcont/traffic-limit correctos y el simulador los refleja en running-config', async () => {
  const { port, close } = await startFakeOltCli({
    initialEntries: { '1/2/2:5': { onuType: 'GPT-2741GNAC', serial: 'HWTCABD21CB4', description: 'cliente', tcontProfile: 'INTERNET-UP', trafficProfile: 'INTERNET-DOWN' } },
  });
  try {
    const device: OltDeviceRow = { id: nextDeviceId(), name: 'test', host: '127.0.0.1', telnet_port: port, username: TEST_USERNAME, password: TEST_PASSWORD, brand: 'zte' };
    await withOltLock(device.id, () => runTelnetCommands(telnetTargetFor(device), changeOntProfileCommands({ shelf: 1, slot: 2, port: 2 }, 5, 'SMARTOLT-corte-UP', 'SMARTOLT-corte-DOWN')));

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

test('changeOntProfileCommands: un equipo que no responde rechaza la promesa (nunca éxito a ciegas)', async () => {
  const { port, close } = await startFakeOltCli({
    initialEntries: { '1/2/2:5': { onuType: 'GPT-2741GNAC', serial: 'HWTCABD21CB4', description: 'cliente' } },
    intercept: (line) => (line.startsWith('tcont 1 profile') ? { action: 'hang' } : null),
  });
  try {
    const device: OltDeviceRow = { id: nextDeviceId(), name: 'test', host: '127.0.0.1', telnet_port: port, username: TEST_USERNAME, password: TEST_PASSWORD, brand: 'zte' };
    await assert.rejects(() =>
      withOltLock(device.id, () => runTelnetCommands(telnetTargetFor(device), changeOntProfileCommands({ shelf: 1, slot: 2, port: 2 }, 5, 'SMARTOLT-corte-UP', 'SMARTOLT-corte-DOWN'), { timeoutMs: 600 })),
    );
  } finally {
    await close();
  }
});

test('setAdminStateCommands: forma del comando tal como quedó (NO validada contra el equipo real — ver advertencia en zteCommands.ts, no usar sin confirmar sintaxis)', () => {
  const ref = { shelf: 1, slot: 2, port: 2 };
  assert.deepEqual(setAdminStateCommands(ref, 21, false), [
    'enable', 'configure terminal', 'interface gpon-onu_1/2/2:21', 'admin-state disable', 'exit',
  ]);
  assert.deepEqual(setAdminStateCommands(ref, 21, true), [
    'enable', 'configure terminal', 'interface gpon-onu_1/2/2:21', 'admin-state enable', 'exit',
  ]);
});
