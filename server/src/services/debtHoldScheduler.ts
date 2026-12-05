// Fase 39: la conciliación financiera ya se cerró (0 contratos reales sin
// modalidad/día, verificado 05/12/2026) y applyDebtHold/reactivateContract
// ya tienen su implementación real y VALIDADA EN VIVO (PPPoE/MikroTik, por
// contrato — ver debtHoldService.ts): confirmado real que corta y restaura
// internet correctamente, sin ensuciar el log del router. Sigue pausado a
// propósito: falta la decisión final explícita del propietario de activar
// el barrido automático (flagOverdueContracts ya respeta
// debt_hold_auto_enabled por contrato, pero nadie lo dispara todavía solo)
// antes de que este scheduler marque/corte nada sin que un administrador
// lo confirme caso por caso.
/** Conserva el punto de arranque del backend; sigue sin programar nada. */
export function startDebtHoldScheduler() {
  console.info('[debt-hold-scheduler] pausado: decisión final pendiente del propietario para activar el barrido automático; sin operaciones técnicas');
}
