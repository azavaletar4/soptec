-- Fase 14 LOCAL. Requiere fases 2-13.1. No aplicada en producción, no desplegada.
-- Reemplaza el stub de invoiceScheduler.ts por un mecanismo REAL de
-- generación de mensualidades, exclusivamente sobre contratos ya
-- conciliados (finance_reconciled_at not null) y con condiciones
-- comerciales confirmadas - nunca los ~749 contratos "sin configurar" ni
-- las 26 cortesías. No genera ingreso: crea una FACTURA (amount_due), el
-- ingreso real sigue dependiendo exclusivamente de finance_record_payment
-- (invoice_payments) - exactamente la misma separación ya usada por el
-- saldo inicial de fase 12/13.1.
--
-- Reutiliza en su totalidad la arquitectura existente: finance_next_cycle_date
-- (fase 7C) para el ciclo real del contrato (28/29/30/31 días, sin arrastre
-- de mes corto), finance_opening_anchor_date (fase 12/13.1) como ancla
-- inicial para contratos recién conciliados (respeta adelantos históricos y
-- promociones 3+1 automáticamente: si ya cubre hasta una fecha futura,
-- ningún período anterior a esa fecha se factura), generate_invoice_number/
-- set_invoice_number (fase 7) para la numeración, admin_audit_log para la
-- auditoría. Cero tablas nuevas.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Último período YA cubierto de un contrato: el más reciente entre su ancla
-- de apertura (fase 12/13.1, respeta adelantos/promo 3+1) y el period_start
-- de su última factura operativa real ya emitida por este mismo mecanismo
-- (o cualquier factura operativa existente, aunque se haya creado manual).
create function public.finance_last_covered_period(p_contract_id uuid) returns date
language sql stable as $$
 select greatest(
  (select finance_opening_anchor_date from public.service_contracts where id=p_contract_id),
  (select max(period_start) from public.invoices where contract_id=p_contract_id and finance_origin in('operational','opening_balance') and status::text<>'cancelled')
 )
$$;

-- Lista, SOLO LECTURA, los períodos todavía no facturados de un contrato
-- (hasta p_max_periods, nunca ilimitado - evita una recuperación descontrolada
-- tras una caída larga del servidor). Para cada uno calcula emisión real
-- (=period_start, nunca antes), vencimiento, fin de prórroga y elegibilidad
-- para corte reutilizando finance_contract_collection_status tal cual.
create function public.finance_due_invoice_preview(p_contract_ids uuid[] default null, p_max_periods integer default 12, p_zone uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); today date; answer jsonb; c record; covered date; cursor_date date; n integer; rows jsonb:='[]'; warnings jsonb; state jsonb;
begin
 if p_zone is null and (p_contract_ids is null or cardinality(p_contract_ids)=0) then raise exception 'Selecciona una PON o al menos un contrato'; end if;
 if p_contract_ids is not null and cardinality(p_contract_ids)>500 then raise exception 'Máximo 500 contratos por vista previa'; end if;
 if p_max_periods is null or p_max_periods not between 1 and 12 then raise exception 'Máximo de períodos inválido (1-12)'; end if;
 today:=(now() at time zone 'America/Lima')::date;
 for c in select cc.id,cc.contract_number,cc.client_code,cl.first_name||' '||cl.last_name customer,cc.monthly_fee,
   cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at
  from public.service_contracts cc join public.clients cl on cl.id=cc.client_id
  where cc.status::text in('active','suspended') and (
   (p_zone is not null and cc.zone_id=p_zone) or (p_contract_ids is not null and cc.id=any(p_contract_ids))
  ) order by cc.contract_number
 loop
  warnings:='[]'::jsonb;
  if c.is_courtesy then warnings:=warnings||jsonb_build_array('Cortesía: nunca se le factura'); end if;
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
  'basis','Vista previa de solo lectura. No escribe facturas. Solo contratos conciliados (apertura financiera ya confirmada) y con condiciones comerciales confirmadas, nunca cortesías ni contratos sin configurar.');
 return answer;
end $$;
revoke all on function public.finance_due_invoice_preview(uuid[],integer,uuid) from public,anon,service_role;
grant execute on function public.finance_due_invoice_preview(uuid[],integer,uuid) to authenticated;

-- Generación real: transaccional por contrato (lock de concurrencia),
-- idempotente por lote (p_operation_id) Y naturalmente por período
-- (contract_id,period_start) - un reintento tras una caída nunca duplica,
-- sea por el mismo lote o por un lote distinto. Solo contratos conciliados,
-- con condiciones comerciales y sin cortesía - verificado de nuevo aquí,
-- nunca confía en lo que ya filtró la vista previa.
create function public.finance_generate_due_invoices(p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12) returns jsonb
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
  if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text not in('active','suspended') then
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

-- Variante para el scheduler automatizado (sin sesión de usuario real: el
-- backend llama con la service_role key, que nunca tiene auth.uid() - por
-- diseño finance_require_actor() rechazaría siempre esa llamada). Nunca se
-- adivina ni se inventa un "actor del sistema": el propietario debe
-- designar explícitamente un perfil ADMIN/SUPERADMIN real existente
-- (p_system_actor_id) - validado aquí mismo, nunca asumido. Solo
-- ejecutable por service_role (nunca por un usuario autenticado
-- cualquiera): misma lógica exacta que finance_generate_due_invoices,
-- solo cambia cómo se resuelve/valida el actor.
create function public.finance_generate_due_invoices_system(p_system_actor_id uuid, p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12) returns jsonb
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
  if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text not in('active','suspended') then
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

commit;
