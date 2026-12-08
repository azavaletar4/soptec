// Pruebas focalizadas de GET /:id/summary y /:id/health (hallazgo Codex #3 y
// su aplicacion simetrica a /health): un fallo real de Supabase nunca debe
// verse igual que "sin datos todavia". Usa mock.module (nativo de node:test,
// requiere --experimental-test-module-mocks) para sustituir supabaseAdmin y
// el middleware de auth por dobles minimos — no se crea un framework nuevo,
// solo se reutiliza el runner de pruebas ya usado en el resto del backend.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeOltSupabase, type FakeOltSupabaseConfig } from './fakeOltSummaryHealthSupabase';

const DEVICE_ID = 'device-1';
const DEVICE_ROW = { id: DEVICE_ID, name: 'OLT prueba' };

async function loadOltRoutes(config: FakeOltSupabaseConfig) {
  mock.restoreAll();
  const fake = createFakeOltSupabase({ olt_devices: { data: DEVICE_ROW, error: null }, ...config });
  mock.module('../../lib/supabaseAdmin.ts', {
    namedExports: { supabaseAdmin: fake },
  });
  mock.module('../../middleware/auth.ts', {
    namedExports: {
      requireAuth: async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
        c.set('user', { id: 'test-user', role: 'ADMIN' });
        await next();
      },
      requireRole: () => async (_c: unknown, next: () => Promise<void>) => { await next(); },
      invalidateProfileCache: () => {},
    },
  });
  const { oltRoutes } = await import(`../olt.ts?case=${Math.random()}`);
  return { oltRoutes, fake };
}

test('GET /:id/summary — cache con datos: responde igual que siempre', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: {
      data: { unconfigured: 2, online: 10, offline: 1, disabled: 0, low_signal: 0, scan_complete: true, checked_at: '2026-12-08T00:00:00Z' },
      error: null,
    },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/summary`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { unconfigured: 2, online: 10, offline: 1, disabled: 0, lowSignal: 0, scanComplete: true, checkedAt: '2026-12-08T00:00:00Z' });
});

test('GET /:id/summary — sin cache y sin ONTs: 0 reales, nunca un error', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: { data: null, error: null },
    olt_onts: { data: [], error: null },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/summary`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { unconfigured: 0, online: 0, offline: 0, disabled: 0, lowSignal: 0, scanComplete: false, checkedAt: null });
});

test('GET /:id/summary — falla la consulta principal (olt_sync_cache): 502 explicito, nunca ceros', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: { data: null, error: { message: 'exceed_egress_quota' } },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/summary`);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
  assert.ok(!('unconfigured' in body), 'un 502 no debe traer forma de resumen valido');
});

test('GET /:id/summary — cache ausente y falla el fallback a olt_onts: 502 explicito, nunca ceros', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: { data: null, error: null },
    olt_onts: { data: null, error: { message: 'exceed_egress_quota' } },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/summary`);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
});

test('GET /:id/health — cache con datos: responde igual que siempre', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: {
      data: { uptime_hours: 100, uptime_raw: '4d 4h', temperature: [55], load: [{ cpu: 10 }], checked_at: '2026-12-08T00:00:00Z' },
      error: null,
    },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { uptime: { raw: '4d 4h', totalHours: 100 }, temperature: [55], load: [{ cpu: 10 }], checkedAt: '2026-12-08T00:00:00Z' });
});

test('GET /:id/health — sin cache todavia: forma vacia valida (no es un error)', async () => {
  const { oltRoutes } = await loadOltRoutes({ olt_sync_cache: { data: null, error: null } });
  const res = await oltRoutes.request(`/${DEVICE_ID}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { uptime: null, temperature: [], load: [], checkedAt: null });
});

test('GET /:id/health — falla la consulta de cache: 502 explicito, nunca un estado "sano" vacio', async () => {
  const { oltRoutes } = await loadOltRoutes({
    olt_sync_cache: { data: null, error: { message: 'exceed_egress_quota' } },
  });
  const res = await oltRoutes.request(`/${DEVICE_ID}/health`);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
  assert.ok(!('uptime' in body), 'un 502 no debe traer forma de salud valida');
});
