-- Fase 35.2 (candidato, no desplegado): interruptor POR CONTRATO para el
-- corte automatico por deuda -- a proposito SOLO el dato, nunca la
-- ejecucion. `debtHoldService.ts` sigue bloqueado con FINANCE_TECHNICAL_BLOCK
-- (fase de conciliacion del backlog de Excel, sin terminar) -- este switch
-- no dispara nada mientras ese bloqueo siga en pie; queda guardado y listo
-- para cuando se decida en una sesion aparte destrabar la ejecucion real.
--
-- Por que por CONTRATO y no por cliente (decision explicita del propietario,
-- 04/12/2026): un mismo titular puede tener varios servicios (Fase 39) y la
-- elegibilidad de corte ya se evalua por contract_id exacto en
-- debtHoldEligibility.ts (nunca por client_id) -- este interruptor sigue el
-- mismo criterio, para no "contagiar" la decision de una linea a las demas
-- del mismo cliente.
--
-- Apagado por defecto (false): activar el corte automatico es un acto
-- explicito del administrador para ESE contrato, nunca un comportamiento
-- que aparezca solo.
alter table public.service_contracts
  add column if not exists debt_hold_auto_enabled boolean not null default false;

comment on column public.service_contracts.debt_hold_auto_enabled is
  'Fase 35.2: interruptor por contrato (nunca por cliente) para el corte automatico por deuda. Mientras debtHoldService.ts tenga FINANCE_TECHNICAL_BLOCK activo, este valor no dispara ninguna suspension real -- solo queda registrado.';
