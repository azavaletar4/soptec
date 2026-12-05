import { flagOverdueContracts, autoApplyFlaggedContracts } from './debtHoldService';

// Fase 39 final: barrido automático real, deliberadamente DESACTIVADO por
// defecto (mismo patrón que invoiceScheduler.ts — DEBT_HOLD_AUTO_ENABLED
// debe ser exactamente 'true'). Decisión expresa del propietario
// (05/12/2026): sus administradores no se dan abasto para revisar cada
// contrato vencido uno por uno, así que el corte real debe aplicarse solo
// para los contratos donde ELLOS ya prendieron a mano el interruptor
// "Corte automático por deuda" en la ficha del servicio
// (service_contracts.debt_hold_auto_enabled) — nunca para todos. Los que no
// lo tienen encendido se siguen marcando 'pending' (para que aparezcan en
// "Cortes por deuda") pero esperan una confirmación manual ahí.
//
// Cada corrida: 1) flagOverdueContracts() marca TODOS los contratos
// realmente elegibles (eligibilidad completa: conciliación, cortesía,
// compromisos de pago vigentes, identidad PPPoE exacta por contract_id) —
// nunca toca ningún equipo. 2) autoApplyFlaggedContracts() aplica el corte
// real (cambio de perfil PPPoE/MikroTik, validado en vivo) SOLO a los recién
// marcados que además tienen el interruptor encendido.
//
// La reactivación al pagar es un mecanismo aparte (maybeAutoReactivateAfterPayment,
// disparado directamente desde POST /api/invoices/payments) — no corre aquí,
// no espera al siguiente barrido.

const SCAN_INTERVAL_MS = Number(process.env.DEBT_HOLD_SCAN_INTERVAL_MINUTES ?? 30) * 60_000;
const INITIAL_DELAY_MS = 45_000;
let scanRunning = false;

async function runScan() {
  if (scanRunning) return;
  scanRunning = true;
  try {
    const flagResult = await flagOverdueContracts();
    const applyResult = await autoApplyFlaggedContracts();
    if (flagResult.flagged > 0 || applyResult.applied > 0 || flagResult.errors > 0 || applyResult.errors > 0) {
      // eslint-disable-next-line no-console
      console.log(`[debt-hold-scheduler] marcados ${flagResult.flagged}/${flagResult.scanned} (${flagResult.errors} errores) · corte automático aplicado a ${applyResult.applied}/${applyResult.scanned} (${applyResult.errors} errores)`);
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[debt-hold-scheduler] exception:', e);
  } finally {
    scanRunning = false;
  }
}

/** Llamar una vez al arrancar el backend (ver server/src/index.ts). Permanece inerte salvo DEBT_HOLD_AUTO_ENABLED=true. */
export function startDebtHoldScheduler() {
  if (process.env.DEBT_HOLD_AUTO_ENABLED !== 'true') {
    // eslint-disable-next-line no-console
    console.info('[debt-hold-scheduler] pausado (DEBT_HOLD_AUTO_ENABLED no es "true") — ningún contrato se marca ni corta solo');
    return;
  }
  // eslint-disable-next-line no-console
  console.log(`[debt-hold-scheduler] activo: escaneo cada ${SCAN_INTERVAL_MS / 60_000} min — solo marca/corta contratos con debt_hold_auto_enabled=true por contrato`);
  setTimeout(() => void runScan(), INITIAL_DELAY_MS);
  setInterval(() => void runScan(), SCAN_INTERVAL_MS);
}
