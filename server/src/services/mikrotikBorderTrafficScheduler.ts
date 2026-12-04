import {
  cleanupOldSamples,
  fetchLiveReading,
  getConfiguredBorderDevices,
  persistSampleAndEvaluateAlerts,
  updateLiveSnapshotFromReading,
} from './mikrotikBorderTrafficService';

// Fase 172 — un solo ciclo (por defecto cada 5s) sondea TODOS los routers de
// borde dedicado ya configurados y actualiza la cache "en vivo" (memoria,
// nunca Supabase) que leen las pestañas del panel — asi N admins viendo la
// misma pantalla generan una sola consulta real al router, nunca N.
//
// Cada `PERSIST_EVERY_N_TICKS` ciclos (por defecto 120 => 10 min) ese mismo
// sondeo, ya hecho, tambien se persiste en Supabase (mikrotik_interface_
// samples) y dispara la evaluacion de alertas de saturacion — sin pedirle
// una segunda vuelta al router solo para guardar historico.
//
// Decision explicita del propietario (04/12/2026, diagnostico de ingesta de
// logs de Supabase): este historico se usa solo como registro de que hubo
// saturacion, no para resolver un problema en caliente -- antes persistia
// cada 60s (el mayor contribuyente de las 3 familias de monitoreo MikroTik,
// ~5-6 escrituras/lecturas por ciclo = miles de solicitudes/dia para un solo
// router). Con 10 min la alerta de "saturacion sostenida 5 min"
// (SATURATION_MIN_DURATION_SECONDS en mikrotik/borderTraffic.ts) pierde
// precision -- puede quedar como maximo 1 muestra por ventana de 5 min, asi
// que una saturacion real y sostenida puede no confirmarse a tiempo. Cambio
// aceptado a proposito: el propietario solo necesita el historico, no la
// alerta en caliente.
//
// Mismo patron que mikrotikReconcileScheduler.ts: setInterval simple (un
// solo proceso backend, sin balanceo), flag *_ENABLED, intervalo por .env,
// guard contra solapamiento.

const LIVE_INTERVAL_MS = Number(process.env.MIKROTIK_BORDER_TRAFFIC_LIVE_INTERVAL_SECONDS ?? 5) * 1000;
const PERSIST_EVERY_N_TICKS = Number(process.env.MIKROTIK_BORDER_TRAFFIC_PERSIST_EVERY_N_TICKS ?? 120); // 120 * 5s = 600s = 10 min
// ~1 vez al dia, sea cual sea el intervalo configurado (antes un numero fijo
// -- 1440 -- que solo daba 1/dia si el ciclo de persistencia era de 60s
// exactos; con 10 min hubiera limpiado cada 10 dias en vez de 1 -- mismo
// defecto ya corregido en mikrotikBalancerDiscoveryScheduler.ts).
const RETENTION_CLEANUP_EVERY_N_PERSISTS = Math.max(1, Math.round(86_400_000 / (LIVE_INTERVAL_MS * PERSIST_EVERY_N_TICKS)));
const INITIAL_DELAY_MS = 20_000; // escalonado respecto a los otros schedulers (tr069/debtHold/reconcile/trafficAnalytics)

let tick = 0;
let persistCount = 0;
let running = false;

async function runTick() {
  if (running) return;
  running = true;
  try {
    const devices = await getConfiguredBorderDevices();
    tick += 1;
    const shouldPersist = tick % PERSIST_EVERY_N_TICKS === 0;

    for (const device of devices) {
      const reading = await fetchLiveReading(device);
      updateLiveSnapshotFromReading(device, reading);
      if (shouldPersist) {
        try {
          await persistSampleAndEvaluateAlerts(device, reading);
        } catch (e) {
          console.error(`[mikrotik-border-traffic] error al guardar historico de "${device.name}":`, e instanceof Error ? e.message : e);
        }
      }
    }

    if (shouldPersist) {
      persistCount += 1;
      if (persistCount % RETENTION_CLEANUP_EVERY_N_PERSISTS === 0) {
        await cleanupOldSamples().catch((e) => console.error('[mikrotik-border-traffic] error en limpieza de retencion:', e instanceof Error ? e.message : e));
      }
    }
  } catch (e) {
    console.error('[mikrotik-border-traffic] exception:', e instanceof Error ? e.message : e);
  } finally {
    running = false;
  }
}

export function startMikrotikBorderTrafficScheduler() {
  if (process.env.MIKROTIK_BORDER_TRAFFIC_ENABLED === 'false') {
    console.log('[mikrotik-border-traffic] desactivado (MIKROTIK_BORDER_TRAFFIC_ENABLED=false)');
    return;
  }
  console.log(`[mikrotik-border-traffic] activo: sondeo cada ${LIVE_INTERVAL_MS / 1000}s, historico cada ${(LIVE_INTERVAL_MS * PERSIST_EVERY_N_TICKS) / 1000}s`);
  setTimeout(() => void runTick(), INITIAL_DELAY_MS);
  setInterval(() => void runTick(), LIVE_INTERVAL_MS);
}
