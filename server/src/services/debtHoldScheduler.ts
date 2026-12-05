// Fase 39: la conciliación financiera ya se cerró (0 contratos reales sin
// modalidad/día, verificado 05/12/2026) y applyDebtHold/reactivateContract
// ya tienen su implementación real (solo OLT, por contrato — ver
// debtHoldService.ts). Sigue pausado a propósito: el comando de la OLT que
// reconfigura una ONU YA ACTIVA (changeOntProfileCommands) todavía no se
// validó contra el equipo real — falta esa prueba manual, más la decisión
// final explícita del propietario de activar el barrido automático, antes
// de que este scheduler dispare nada solo.
/** Conserva el punto de arranque del backend; sigue sin programar nada. */
export function startDebtHoldScheduler() {
  console.info('[debt-hold-scheduler] pausado: comando OLT sin validar contra equipo real + decisión final pendiente del propietario; sin operaciones técnicas');
}
