-- Fase 35.1 (candidato, no desplegado): decision explicita del propietario
-- (03/12/2026) -- la modalidad por defecto para un cliente NUEVO es
-- 'adelantado', 7 dias de gracia. Hasta esta migracion esa decision no
-- existia confirmada en ningun lado (ver 20261203150000, que a proposito
-- dejaba la modalidad sin tocar por falta de esa regla) -- queda ahora
-- registrada aqui, como fuente explicita, no como supuesto silencioso.
--
-- Reemplaza unicamente la funcion de la migracion anterior (mismo
-- trigger, mismo disparador, mismas protecciones): se agrega el llenado
-- de finance_billing_modality/finance_grace_days bajo las MISMAS reglas
-- de independencia por campo ya vigentes --
-- * Solo si finance_billing_modality esta vacio (nunca pisa 'cumplido' ni
--   ningun otro valor ya confirmado a mano, sea cual sea el estado de los
--   demas campos).
-- * Nunca se aplica a cortesias.
-- * Un fallo aqui nunca bloquea el cierre tecnico de la instalacion
--   (sigue dentro del mismo EXCEPTION WHEN OTHERS).
-- * El contrato sigue quedando visible en Facturacion con su modalidad ya
--   aplicada -- un administrador puede corregirla a 'cumplido' en
--   cualquier momento desde "Editar condiciones comerciales", exactamente
--   como ya corrige cualquier otra condicion comercial hoy.
create or replace function public.finance_autoset_billing_on_install_completion()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $$
declare
  c public.service_contracts%rowtype;
  today_lima date;
  reused_day integer;
  touched jsonb := '{}'::jsonb;
begin
  if new.contract_id is null then
    return new;
  end if;

  select * into c from public.service_contracts where id = new.contract_id for update;
  if not found or c.is_courtesy then
    return new;
  end if;

  today_lima := (now() at time zone 'America/Lima')::date;

  if c.finance_billing_day is null then
    reused_day := greatest(least(coalesce(c.billing_day, 1), 31), 1);
    update public.service_contracts set finance_billing_day = reused_day where id = c.id;
    touched := touched || jsonb_build_object('billingDay', reused_day, 'billingDaySource', 'legacy_billing_day');
  end if;

  if c.finance_opening_anchor_date is null then
    update public.service_contracts set finance_opening_anchor_date = today_lima where id = c.id;
    touched := touched || jsonb_build_object('openingAnchorDate', today_lima);
  end if;

  if c.finance_reconciled_at is null then
    update public.service_contracts set finance_reconciled_at = now(), finance_start_date = today_lima where id = c.id;
    touched := touched || jsonb_build_object('reconciledAt', now(), 'startDate', today_lima);
  end if;

  -- Fase 35.1: decision explicita del propietario (03/12/2026) -- nunca
  -- pisa una modalidad ya confirmada, sea cual sea.
  if c.finance_billing_modality is null then
    update public.service_contracts set finance_billing_modality = 'adelantado', finance_grace_days = 7 where id = c.id;
    touched := touched || jsonb_build_object('billingModality', 'adelantado', 'graceDays', 7, 'modalitySource', 'default_confirmado_propietario_20261203');
  end if;

  if touched <> '{}'::jsonb then
    perform public.log_admin_audit('service_contracts', 'installation_billing_bootstrap', c.id::text,
      jsonb_build_object('billingModality', c.finance_billing_modality, 'billingDay', c.finance_billing_day, 'graceDays', c.finance_grace_days,
        'openingAnchorDate', c.finance_opening_anchor_date, 'reconciledAt', c.finance_reconciled_at),
      jsonb_build_object('payload', jsonb_build_object('contract', c.id, 'installationId', new.id, 'completedAt', today_lima), 'result', touched),
      'Automatico (instalacion ' || new.id::text || ' completada ' || to_char(today_lima, 'DD/MM/YYYY') ||
        '): dia de emision reusado del contrato, ancla/conciliacion de apertura = hoy, y modalidad adelantado/7 dias de gracia aplicada ' ||
        'por defecto para clientes nuevos (decision explicita del propietario, 03/12/2026, Fase 35.1) -- no pisa ninguna condicion ya confirmada antes. ' ||
        'Revisar/corregir en Facturacion -> Cobranzas -> Editar condiciones comerciales si este cliente necesita modalidad cumplido.');
  end if;

  return new;
exception when others then
  raise warning 'finance_autoset_billing_on_install_completion: % (installation %, contract %)', sqlerrm, new.id, new.contract_id;
  return new;
end;
$$;
