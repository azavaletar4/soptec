import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyInventoryErrorMessage } from '../inventoryPresentation';

// Caso real: "Carlos Castillo Rebaza" / MESH WIFI 6 — el equipo quedo en
// en_recupero por una rutina ya completada (RUT-2026-00306); "Marcar
// Disponible" (y los demas botones genericos de InventarioProductoView.vue)
// disparaban este mensaje crudo de Postgres. El boton ya queda oculto
// cuando el equipo esta vinculado a una rutina (routine_id), pero esta
// funcion es la red de seguridad si de todas formas llega a dispararse
// (ej. lista desactualizada en otra pestana).
test('friendlyInventoryErrorMessage traduce el mensaje crudo del guard de rutina a una explicacion accionable', () => {
  const raw = { message: 'Use la operacion especifica de inventario de rutina' };
  const result = friendlyInventoryErrorMessage(raw, 'Error al marcar el equipo disponible');
  assert.notEqual(result, 'Error al marcar el equipo disponible');
  assert.match(result, /vinculado a una rutina/i);
  assert.match(result, /enlace/i);
});

test('friendlyInventoryErrorMessage no toca ningun otro mensaje de error', () => {
  const cases: unknown[] = [
    { message: 'Error al dar de baja el equipo' },
    { message: 'Solo se puede asignar 1 ONT/Módem por instalación.' },
    new Error('Fallo de red'),
    null,
    undefined,
    {},
  ];
  for (const e of cases) {
    assert.equal(friendlyInventoryErrorMessage(e, 'fallback'), 'fallback');
  }
});
