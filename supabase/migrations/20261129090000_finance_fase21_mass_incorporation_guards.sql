-- Fase 21 LOCAL. Requiere fases 2-14/17. No aplicada en producción, no
-- desplegada. Dos correcciones puntuales encontradas al preparar la
-- incorporación financiera masiva (server/tests/financeFase21MassIncorporation.sql.test.mjs,
-- 8/8 PASS en Postgres real aislado):
--
-- 1) finance_due_invoice_preview/finance_generate_due_invoices/_system aceptaban status IN
--    ('active','suspended') igual que el resto del módulo (apertura, pagos,
--    compensaciones) — correcto ahí porque un suspendido sigue pudiendo
--    pagar deuda anterior o recibir su apertura, pero la regla comercial 8
--    es explícita: "Suspendidos: no acumulan nuevas mensualidades durante
--    la suspensión. Conservar deuda anterior verificada." Sin este cambio,
--    un contrato suspendido ya conciliado generaría mensualidades nuevas en
--    cuanto se incorporara al scheduler. Única función tocada; el resto del
--    módulo (opening_balance, record_payment, compensación) sigue
--    aceptando 'suspended' sin cambios — ahí es correcto.
-- 2) finance_opening_balance_preview no mostraba si un contrato ya tenía
--    facturas históricas preexistentes (finance_origin='operational',
--    anteriores a este módulo — el lote de 98 facturas/85 contratos
--    documentado en Fase 20/20.1/21) antes de que el administrador decida
--    el ancla y la deuda inicial. Puramente informativo/aditivo: agrega
--    'legacyInvoices' (count/pendingAmount/paidAmount) y una advertencia
--    nueva — nunca bloquea ni cambia ningún otro campo de salida existente.
--    No se intentó bloquear el commit: la decisión de cuánta deuda abrir
--    sigue siendo del administrador, visible ahora con esta evidencia.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create or replace function public.finance_due_invoice_preview(p_contract_ids uuid[] default null, p_max_periods integer default 12, p_zone uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); today date; answer jsonb; c record; covered date; cursor_date date; n integer; rows jsonb:='[]'; warnings jsonb; state jsonb;
begin
 if p_zone is null and (p_contract_ids is null or cardinality(p_contract_ids)=0) then raise exception 'Selecciona una PON o al menos un contrato'; end if;
 if p_contract_ids is not null and cardinality(p_contract_ids)>500 then raise exception 'Máximo 500 contratos por vista previa'; end if;
 if p_max_periods is null or p_max_periods not between 1 and 12 then raise exception 'Máximo de períodos inválido (1-12)'; end if;
 today:=(now() at time zone 'America/Lima')::date;
 for c in select cc.id,cc.contract_number,cc.client_code,cl.first_name||' '||cl.last_name customer,cc.monthly_fee,
   cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
  from public.service_contracts cc join public.clients cl on cl.id=cc.client_id
  where cc.status::text in('active','suspended') and (
   (p_zone is not null and cc.zone_id=p_zone) or (p_contract_ids is not null and cc.id=any(p_contract_ids))
  ) order by cc.contract_number
 loop
  warnings:='[]'::jsonb;
  if c.is_courtesy then warnings:=warnings||jsonb_build_array('Cortesía: nunca se le factura'); end if;
  -- Fase 21: un contrato suspendido sigue visible (puede pagar deuda
  -- anterior), pero YA NO es elegible para una mensualidad nueva mientras
  -- dure la suspensión (regla comercial 8) - antes esta vista previa no lo
  -- distinguía y ofrecía el período como facturable.
  if c.status::text='suspended' then warnings:=warnings||jsonb_build_array('Suspendido: no acumula mensualidades nuevas mientras dure la suspensión'); end if;
  if c.finance_reconciled_at is null then warnings:=warnings||jsonb_build_array('Contrato no conciliado: debe abrirse primero (apertura financiera)'); end if;
  if c.billing_modality is null then warnings:=warnings||jsonb_build_array('Sin condiciones comerciales confirmadas'); end if;
  if jsonb_array_length(warnings)>0 then
   rows:=rows||jsonb_build_array(jsonb_build_object('contractId',c.id,'contractNumber',c.contract_number,'clientCode',c.client_code,'customer',c.customer,'eligible',false,'warnings',warnings,'periods','[]'::jsonb));
   continue;
  end if;
  covered:=public.finance_last_covered_period(c.id);
  cursor_date:=covered; n:=0;
  state:='[]'::jsonb;
  -- Misma regla que la generación real: nunca factura un período que todavía
  -- no empezó (en ambas modalidades) - "pago adelantado" es sobre pagar antes
  -- de CONSUMIR el período vigente, nunca sobre facturar varios ciclos por
  -- delante. Recupera, en orden, todos los períodos ya vencidos sin facturar
  -- (hasta p_max_periods) tras una caída del servidor.
  while n<p_max_periods loop
   cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
   exit when cursor_date>today;
   if not exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then
    state:=state||jsonb_build_array(jsonb_build_object(
     'periodStart',cursor_date,'periodEnd',public.finance_next_cycle_date(cursor_date,c.billing_day),
     'issueDate',cursor_date,'dueDate',cursor_date,
     'graceEndDate',case when c.billing_modality='adelantado' then cursor_date+coalesce(c.grace_days,7) else null end,
     'amount',c.monthly_fee,'eligibleForSuspension',cursor_date<today and c.billing_modality='cumplido'));
   end if;
   n:=n+1;
  end loop;
  rows:=rows||jsonb_build_array(jsonb_build_object('contractId',c.id,'contractNumber',c.contract_number,'clientCode',c.client_code,'customer',c.customer,'eligible',true,'warnings','[]'::jsonb,'periods',state));
 end loop;
 answer:=jsonb_build_object('asOf',today,'rows',rows,
  'basis','Vista previa de solo lectura. No escribe facturas. Solo contratos conciliados (apertura financiera ya confirmada), con condiciones comerciales confirmadas y activos (no cortesía, no suspendido mientras dure la suspensión).');
 return answer;
end $$;
revoke all on function public.finance_due_invoice_preview(uuid[],integer,uuid) from public,anon,service_role;
grant execute on function public.finance_due_invoice_preview(uuid[],integer,uuid) to authenticated;

create or replace function public.finance_generate_due_invoices(p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); prior record; payload jsonb; c record; covered date; cursor_date date; today date; n integer;
 invoice_id uuid; created jsonb:='[]'; skipped jsonb:='[]';
begin
 if p_operation_id is null or p_contract_ids is null or cardinality(p_contract_ids)=0 or cardinality(p_contract_ids)>500
  or length(btrim(coalesce(p_reason,''))) not between 10 and 500 then raise exception 'Lote, contratos o motivo inválidos'; end if;
 if p_max_periods is null or p_max_periods not between 1 and 12 then raise exception 'Máximo de períodos inválido (1-12)'; end if;
 payload:=jsonb_build_object('contractIds',p_contract_ids,'reason',p_reason,'maxPeriods',p_max_periods);
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,11));
 select actor_id,nuevo into prior from public.admin_audit_log where tabla='invoices' and accion='auto_generation_batch' and entidad_id=p_operation_id::text;
 if found then
  if prior.actor_id<>actor or prior.nuevo->'payload'<>payload then raise exception 'Clave de lote usada con otra revisión'; end if;
  return prior.nuevo->'result';
 end if;
 today:=(now() at time zone 'America/Lima')::date;
 for c in select cc.id,cc.contract_number,cc.client_id,cc.monthly_fee,cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,
   cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
  from public.service_contracts cc where cc.id=any(p_contract_ids) for update
 loop
  -- Bloqueo por contrato: dos llamadas concurrentes (ej. el scheduler y un
  -- reintento manual) nunca generan la misma factura dos veces.
  perform pg_advisory_xact_lock(hashtextextended(c.id::text,12));
  -- Fase 21: 'suspended' ya NO es elegible aquí (regla comercial 8) — sigue
  -- siéndolo en apertura/pago/compensación, donde es correcto.
  if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text<>'active' then
   skipped:=skipped||jsonb_build_array(jsonb_build_object('contractId',c.id,'reason','no_elegible'));continue;
  end if;
  covered:=public.finance_last_covered_period(c.id);
  cursor_date:=covered; n:=0;
  while n<p_max_periods loop
   cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
   exit when cursor_date>today;
   if exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then
    n:=n+1; continue;
   end if;
   insert into public.invoices(contract_id,client_id,amount,amount_due,period_start,period_end,due_date,finance_reconciled,finance_origin,notes,created_by)
    values(c.id,c.client_id,c.monthly_fee,c.monthly_fee,cursor_date,public.finance_next_cycle_date(cursor_date,c.billing_day),cursor_date,true,'operational',p_reason,actor)
    returning id into invoice_id;
   perform public.log_admin_audit('invoices','auto_generated',invoice_id::text,null,
    jsonb_build_object('contractId',c.id,'periodStart',cursor_date,'dueDate',cursor_date,'amount',c.monthly_fee,'batch',p_operation_id),p_reason);
   created:=created||jsonb_build_array(jsonb_build_object('contractId',c.id,'invoiceId',invoice_id,'periodStart',cursor_date,'amount',c.monthly_fee));
   n:=n+1;
  end loop;
 end loop;
 payload:=jsonb_build_object('operationId',p_operation_id,'created',created,'skipped',skipped);
 perform public.log_admin_audit('invoices','auto_generation_batch',p_operation_id::text,null,jsonb_build_object('payload',jsonb_build_object('contractIds',p_contract_ids,'reason',p_reason,'maxPeriods',p_max_periods),'result',payload),p_reason);
 return payload;
end $$;
revoke all on function public.finance_generate_due_invoices(uuid,uuid[],text,integer) from public,anon,service_role;
grant execute on function public.finance_generate_due_invoices(uuid,uuid[],text,integer) to authenticated;

create or replace function public.finance_generate_due_invoices_system(p_system_actor_id uuid, p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid; prior record; payload jsonb; c record; covered date; cursor_date date; today date; n integer;
 invoice_id uuid; created jsonb:='[]'; skipped jsonb:='[]';
begin
 select id into actor from public.profiles where id=p_system_actor_id and active and role::text in('ADMIN','SUPERADMIN');
 if actor is null then raise exception 'Perfil de actor del sistema inválido, inactivo o sin permisos'; end if;
 if p_operation_id is null or p_contract_ids is null or cardinality(p_contract_ids)=0 or cardinality(p_contract_ids)>500
  or length(btrim(coalesce(p_reason,''))) not between 10 and 500 then raise exception 'Lote, contratos o motivo inválidos'; end if;
 if p_max_periods is null or p_max_periods not between 1 and 12 then raise exception 'Máximo de períodos inválido (1-12)'; end if;
 payload:=jsonb_build_object('contractIds',p_contract_ids,'reason',p_reason,'maxPeriods',p_max_periods);
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,11));
 select actor_id,nuevo into prior from public.admin_audit_log where tabla='invoices' and accion='auto_generation_batch' and entidad_id=p_operation_id::text;
 if found then
  if prior.actor_id<>actor or prior.nuevo->'payload'<>payload then raise exception 'Clave de lote usada con otra revisión'; end if;
  return prior.nuevo->'result';
 end if;
 today:=(now() at time zone 'America/Lima')::date;
 for c in select cc.id,cc.contract_number,cc.client_id,cc.monthly_fee,cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,
   cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
  from public.service_contracts cc where cc.id=any(p_contract_ids) for update
 loop
  perform pg_advisory_xact_lock(hashtextextended(c.id::text,12));
  if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text<>'active' then
   skipped:=skipped||jsonb_build_array(jsonb_build_object('contractId',c.id,'reason','no_elegible'));continue;
  end if;
  covered:=public.finance_last_covered_period(c.id);
  cursor_date:=covered; n:=0;
  while n<p_max_periods loop
   cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
   exit when cursor_date>today;
   if exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then
    n:=n+1; continue;
   end if;
   insert into public.invoices(contract_id,client_id,amount,amount_due,period_start,period_end,due_date,finance_reconciled,finance_origin,notes,created_by)
    values(c.id,c.client_id,c.monthly_fee,c.monthly_fee,cursor_date,public.finance_next_cycle_date(cursor_date,c.billing_day),cursor_date,true,'operational',p_reason,actor)
    returning id into invoice_id;
   perform public.log_admin_audit('invoices','auto_generated',invoice_id::text,null,
    jsonb_build_object('contractId',c.id,'periodStart',cursor_date,'dueDate',cursor_date,'amount',c.monthly_fee,'batch',p_operation_id,'systemGenerated',true),p_reason);
   created:=created||jsonb_build_array(jsonb_build_object('contractId',c.id,'invoiceId',invoice_id,'periodStart',cursor_date,'amount',c.monthly_fee));
   n:=n+1;
  end loop;
 end loop;
 payload:=jsonb_build_object('operationId',p_operation_id,'created',created,'skipped',skipped);
 perform public.log_admin_audit('invoices','auto_generation_batch',p_operation_id::text,null,jsonb_build_object('payload',jsonb_build_object('contractIds',p_contract_ids,'reason',p_reason,'maxPeriods',p_max_periods),'result',payload,'systemGenerated',true),p_reason);
 return payload;
end $$;
revoke all on function public.finance_generate_due_invoices_system(uuid,uuid,uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.finance_generate_due_invoices_system(uuid,uuid,uuid[],text,integer) to service_role;

-- Fase 21: agrega 'legacyInvoices' (solo lectura, informativo) a la vista
-- previa de apertura — cuerpo real de Fase 17 (último que tocó esta
-- función) copiado íntegro, con ese único campo nuevo agregado al jsonb de
-- cada fila y una advertencia adicional cuando corresponde.
create or replace function public.finance_opening_balance_preview(p_zone uuid default null, p_contract_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); today date; answer jsonb;
begin
 if p_zone is null and (p_contract_ids is null or cardinality(p_contract_ids)=0) then raise exception 'Selecciona una PON o al menos un contrato'; end if;
 if p_contract_ids is not null and cardinality(p_contract_ids)>200 then raise exception 'Máximo 200 contratos por vista previa'; end if;
 today:=(now() at time zone 'America/Lima')::date;
 with base as materialized(
  select c.id,c.client_id,c.contract_number,c.client_code,c.service_type,c.monthly_fee,c.status,
   c.finance_billing_modality,c.finance_billing_day,c.finance_grace_days,c.is_courtesy,c.finance_opening_anchor_date,c.billing_day legacy_billing_day,
   cl.first_name||' '||cl.last_name customer
  from public.service_contracts c join public.clients cl on cl.id=c.client_id
  where c.status::text in ('active','suspended') and (
   (p_zone is not null and c.zone_id=p_zone) or (p_contract_ids is not null and c.id=any(p_contract_ids))
  )
 ), last_payment as materialized(
  select p.contract_id,max((p.received_at at time zone 'America/Lima')::date) last_date
  from public.invoice_payments p join base b on b.id=p.contract_id where p.reversed_at is null group by p.contract_id
 ), legacy as materialized(
  select i.contract_id,count(*) n,
   coalesce(sum(i.amount_due) filter(where i.status::text='pending'),0) pending_amount,
   coalesce(sum(i.amount_paid) filter(where i.status::text='paid'),0) paid_amount
  from public.invoices i join base b on b.id=i.contract_id where i.finance_origin='operational' group by i.contract_id
 )
 select jsonb_build_object('asOf',today,'contractsCount',(select count(*) from base),
  'rows',coalesce((select jsonb_agg(jsonb_build_object(
   'contractId',b.id,'contractNumber',b.contract_number,'clientCode',b.client_code,'customer',b.customer,
   'monthlyFee',b.monthly_fee,'billingModality',b.finance_billing_modality,'billingDay',b.finance_billing_day,'graceDays',b.finance_grace_days,
   'legacyBillingDay',b.legacy_billing_day,
   'isCourtesy',b.is_courtesy,
   'billingTermsConfirmed',b.finance_billing_modality is not null,
   'alreadyAnchored',b.finance_opening_anchor_date is not null,
   'existingAnchorDate',b.finance_opening_anchor_date,
   'hasRealPayment',lp.last_date is not null,
   'alreadyOpened',exists(select 1 from public.invoices i where i.contract_id=b.id and i.finance_origin='opening_balance'),
   'legacyInvoices',jsonb_build_object('count',coalesce(lg.n,0),'pendingAmount',coalesce(lg.pending_amount,0),'paidAmount',coalesce(lg.paid_amount,0)),
   'warnings',(select coalesce(jsonb_agg(w),'[]'::jsonb) from unnest(array_remove(array[
     case when b.finance_billing_modality is null then 'Sin condiciones comerciales confirmadas - confirmar primero en Cobranzas' end,
     case when b.is_courtesy then 'Servicio de cortesía: no necesita apertura financiera' end,
     case when b.finance_opening_anchor_date is not null then 'Ya tiene un ancla de apertura confirmada - usar corrección auditada para cambiarla' end,
     case when exists(select 1 from public.invoices i where i.contract_id=b.id and i.finance_origin='opening_balance') then 'Ya tiene un saldo inicial registrado' end,
     case when coalesce(lg.n,0)>0 then 'Tiene '||lg.n||' factura(s) histórica(s) previas a este módulo (S/ '||coalesce(lg.pending_amount,0)||' pendiente, S/ '||coalesce(lg.paid_amount,0)||' pagado) - revisar que el ancla/deuda inicial no las duplique' end
    ],null)) w)
  ) order by b.customer,b.id) from base b left join last_payment lp on lp.contract_id=b.id left join legacy lg on lg.contract_id=b.id),'[]'::jsonb)
 ) into answer;
 return answer;
end $$;
revoke all on function public.finance_opening_balance_preview(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.finance_opening_balance_preview(uuid,uuid[]) to authenticated;

commit;
