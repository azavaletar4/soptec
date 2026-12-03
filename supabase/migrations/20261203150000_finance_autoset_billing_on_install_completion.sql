-- Fase 35 (candidato, no desplegado): cierra el hueco de facturacion de
-- Altas nuevas -- pero SOLO la mitad que es un hecho objetivo, nunca una
-- decision comercial, y nunca la generacion de la primera factura en si.
--
-- Causa raiz completa (verificada leyendo el codigo real, no asumida):
-- 1. `convert_prospect_with_installation` crea el contrato sin ningun
--    campo finance_* (confirmado: ninguna fila de la migracion lo toca).
-- 2. Sin `finance_reconciled_at`, el contrato queda "no conciliado" para
--    siempre -- `finance_due_invoice_preview`/`finance_generate_due_invoices`
--    lo rechazan con el aviso explicito "Contrato no conciliado: debe
--    abrirse primero (apertura financiera)", el mismo hueco que ya
--    resolvemos a mano para los 255 contratos migrados del Excel.
-- 3. Sin `finance_billing_modality`, lo mismo: ambas funciones lo saltan
--    con "Sin condiciones comerciales confirmadas" / `skipped:'no_elegible'`.
-- 4. El scheduler automatico (`invoiceScheduler.ts`) SOLO procesa los
--    contratos listados explicitamente en `FINANCE_AUTO_INVOICE_CONTRACT_IDS`
--    -- por diseno deliberado, nunca "todos los contratos elegibles". Esta
--    migracion NO toca esa lista ni ese mecanismo: un Alta nueva nunca
--    generara su primera factura por el scheduler solo por estar bien
--    configurada. La via real para una Alta nueva es la ya existente
--    "Facturacion -> Cobranzas -> Proximas mensualidades"
--    (`finance_due_invoice_preview`/`finance_generate_due_invoices`,
--    FinanceDueInvoices.vue), exactamente la misma que ya usa cualquier
--    administrador para cualquier otro contrato -- no se crea nada nuevo.
--
-- Que automatiza esta migracion (solo hechos objetivos, verificables, sin
-- juicio de negocio):
-- - `finance_billing_day`: reusa el dia de emision YA EXISTENTE en el
--   contrato (`service_contracts.billing_day`, Fase 2/119 -- el mismo
--   campo que el propio administrador llena hoy en la ficha del servicio,
--   "Fecha de emision (dia del mes)", ClientServiceDetailView.vue). No se
--   inventa un dia nuevo: se reusa el que ya existe, mismo patron que la
--   Fase 8 (finance_reuse_legacy_billing_day) ya aplica como SUGERENCIA en
--   el formulario manual -- aqui simplemente se copia, nunca se adivina.
-- - `finance_opening_anchor_date` / `finance_reconciled_at` /
--   `finance_start_date`: la fecha real de hoy (America/Lima) -- un
--   contrato que arranca hoy no tiene ningun periodo anterior que
--   reconciliar, a diferencia del backlog migrado del Excel.
--
-- Que NO automatiza (decision pendiente, nunca default silencioso):
-- - `finance_billing_modality` / `finance_grace_days` (adelantado/cumplido,
--   dias de gracia). Se buscó una regla ya confirmada que defina la
--   modalidad por defecto para un cliente NUEVO (a diferencia de
--   DECISIONES_FINANCIERAS.md, que documenta decisiones YA TOMADAS para
--   clientes especificos ya migrados, caso por caso) y no existe ninguna.
--   Por eso esta funcion deja la modalidad en null a proposito -- el
--   contrato sigue mostrandose "Sin configurar" (el mismo aviso visible
--   que ya usa todo el proyecto, nada nuevo) hasta que un administrador la
--   confirme en "Facturacion -> Cobranzas -> Editar condiciones
--   comerciales" -- ese formulario ya sugiere el dia (ahora ya
--   pre-llenado por esta funcion), solo falta un clic para la modalidad.
--
-- Seguridad (en orden de prioridad):
-- 1. Nunca bloquea el cierre tecnico real de una instalacion -- todo va
--    dentro de EXCEPTION WHEN OTHERS; un fallo aqui nunca revierte la
--    transaccion de cierre. La recuperacion es la misma ya existente para
--    cualquier contrato mal configurado: queda visible como "Sin
--    configurar"/"no conciliado" en Facturacion, y el administrador lo
--    corrige con las pantallas ya existentes (Editar condiciones
--    comerciales / Conciliar Excel -> ancla directa) -- nunca se
--    construye un mecanismo de reintento nuevo, se reusa el que ya existe
--    para el backlog migrado.
-- 2. Cada campo se evalua y preserva de forma INDEPENDIENTE -- nunca se
--    asume que "falta todo" solo porque la modalidad esta vacia. Si un
--    administrador ya puso a mano cualquiera de estos campos (dia, ancla,
--    conciliacion, o incluso la modalidad completa) antes de completar la
--    instalacion, esta funcion no los toca.
-- 3. Nunca toca contratos de cortesia.
-- 4. Nunca se re-dispara en una instalacion que ya estaba completada (solo
--    en la transicion real hacia 'completed').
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

  if touched <> '{}'::jsonb then
    perform public.log_admin_audit('service_contracts', 'installation_billing_bootstrap', c.id::text,
      jsonb_build_object('billingDay', c.finance_billing_day, 'openingAnchorDate', c.finance_opening_anchor_date, 'reconciledAt', c.finance_reconciled_at),
      jsonb_build_object('payload', jsonb_build_object('contract', c.id, 'installationId', new.id, 'completedAt', today_lima), 'result', touched),
      'Automatico (instalacion ' || new.id::text || ' completada ' || to_char(today_lima, 'DD/MM/YYYY') ||
        '): se completaron solo los datos objetivos (dia de emision reusado del contrato, ancla y conciliacion de apertura = hoy). ' ||
        'La modalidad comercial (adelantado/cumplido) sigue pendiente a proposito -- ningun valor por defecto confirmado para clientes nuevos; ' ||
        'confirmala en Facturacion -> Cobranzas -> Editar condiciones comerciales antes de que el contrato sea elegible para su primera factura.');
  end if;

  return new;
exception when others then
  raise warning 'finance_autoset_billing_on_install_completion: % (installation %, contract %)', sqlerrm, new.id, new.contract_id;
  return new;
end;
$$;

revoke all on function public.finance_autoset_billing_on_install_completion() from public, anon, authenticated;

drop trigger if exists trg_installations_finance_autoset_billing on public.installations;
create trigger trg_installations_finance_autoset_billing
  after update on public.installations
  for each row
  when (new.status = 'completed'::installation_status and old.status is distinct from 'completed'::installation_status)
  execute function public.finance_autoset_billing_on_install_completion();
