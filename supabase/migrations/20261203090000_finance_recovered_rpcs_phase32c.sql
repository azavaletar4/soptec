-- Fase 32C — recuperación de 8 RPC financieras que el frontend ya usa en
-- producción pero que no existían en ningún archivo de este repositorio
-- (hallazgo de Fase 32B, docs/ENTREGA-FASE32B-20261128.md sección 2), más 3
-- dependencias directas con el mismo patrón ya documentado antes
-- (finance_record_payment_mixed, finance_generate_due_invoices_system,
-- finance_cycles_between), 1 dependencia transitiva sin la cual ni esas 8+3
-- ni la Fase 29 ya existente podían ejecutarse (finance_last_covered_period)
-- y, al investigar el origen de esa dependencia, el hallazgo de que el
-- historial real de migraciones financieras de producción tiene al menos
-- 5 versiones sin archivo alguno en este repositorio (ver sección 3 más
-- abajo) — de ahí se recuperan además las 4 funciones que quedaron
-- desactualizadas en este repositorio (finance_contract_collection_status,
-- finance_pon_matrix, finance_collection_summary, finance_history).
-- Capturadas desde Supabase de producción (proyecto SMARTRAYCO,
-- exclusivamente de solo lectura vía pg_get_functiondef/
-- information_schema/pg_policies/pg_constraint/
-- information_schema.table_privileges/supabase_migrations.schema_migrations)
-- el 2026-11-29. Texto exacto, sin recrear por suposición.
--
-- Las 4 tablas de esta migración (finance_cash_settings,
-- finance_cash_operations, finance_mixed_payment_batches,
-- finance_mixed_payment_items) YA EXISTEN en producción con esta misma
-- definición — `create table if not exists` + `insert ... on conflict do
-- nothing` la hacen un no-op segura ahí; en este repositorio/laboratorio
-- local las crea por primera vez. Las 11 funciones usan `create or
-- replace function` con el texto EXACTO ya vigente en producción — en
-- producción esto reemplaza la función por una idéntica a sí misma (no
-- hay cambio de comportamiento); aquí las define por primera vez.
-- `finance_import_batches`/`finance_import_items`/`admin_audit_log` ya
-- existían en este repositorio (Fase 5/6/7c) con el mismo esquema exacto
-- verificado contra producción — no se tocan.

-- 0. Columna faltante detectada al recuperar estas RPC: las tres
-- funciones de apertura de saldos (finance_opening_balance_preview/
-- commit, finance_correct_opening_anchor) leen/escriben
-- service_contracts.finance_opening_anchor_date, pero ninguna migración
-- de este repositorio la crea — ya existe en producción (nullable, sin
-- default) desde antes del inicio de este historial de migraciones,
-- mismo patrón que billing_day (Fase 2) e is_courtesy (Fase 47).
-- Aditiva y segura: no-op en producción, la crea aquí por primera vez.
alter table public.service_contracts add column if not exists finance_opening_anchor_date date;

-- Segunda función faltante detectada: finance_last_covered_period se usa
-- en 3 de las RPC recuperadas (finance_due_invoice_preview,
-- finance_generate_due_invoices, finance_generate_due_invoices_system) Y
-- en la ya existente finance_contract_cycle_status (Fase 29,
-- 20261201090000) — ninguna migración de este repositorio la define, así
-- que Fase 29 ya estaba silenciosamente rota en este laboratorio local
-- (funciona en producción solo porque la función ya existe ahí). Mismo
-- patrón de hallazgo que las 8+3 de arriba, capturada igual el
-- 2026-11-29.
create or replace function public.finance_last_covered_period(p_contract_id uuid)
 returns date
 language sql
 stable
as $function$
 select greatest(
  (select finance_opening_anchor_date from public.service_contracts where id=p_contract_id),
  (select max(period_start) from public.invoices where contract_id=p_contract_id and finance_origin in('operational','opening_balance') and status::text<>'cancelled')
 )
$function$;
-- Sin revoke/grant: en producción conserva el ACL por defecto (PUBLIC).

-- 1. Tablas nuevas (idénticas a producción)

create table if not exists public.finance_cash_settings(
  singleton boolean primary key default true,
  enabled boolean not null default false,
  activated_at timestamptz,
  constraint finance_cash_settings_singleton_check check (singleton),
  constraint finance_cash_settings_check check ((not enabled) or (activated_at is not null))
);
revoke all on public.finance_cash_settings from public,anon,authenticated,service_role;
-- Seed: nunca se activa sola. Si ya existe (producción), no se toca.
insert into public.finance_cash_settings(singleton,enabled) values(true,false)
  on conflict (singleton) do nothing;

create table if not exists public.finance_cash_operations(
  id uuid primary key,
  actor_id uuid not null references public.profiles(id),
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.finance_cash_operations enable row level security;
revoke all on public.finance_cash_operations from public,anon,authenticated,service_role;

create table if not exists public.finance_mixed_payment_batches(
  id uuid primary key,
  actor_id uuid not null references public.profiles(id),
  contract_id uuid not null references public.service_contracts(id),
  payload jsonb not null,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.finance_mixed_payment_batches enable row level security;
revoke all on public.finance_mixed_payment_batches from public,anon,authenticated,service_role;

create table if not exists public.finance_mixed_payment_items(
  batch_id uuid not null references public.finance_mixed_payment_batches(id),
  payment_id uuid not null unique references public.invoice_payments(id),
  ordinal integer not null,
  primary key(batch_id,ordinal)
);
alter table public.finance_mixed_payment_items enable row level security;
revoke all on public.finance_mixed_payment_items from public,anon,authenticated,service_role;

-- 2. Funciones recuperadas (texto exacto capturado en producción)

create or replace function public.finance_cash_status()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
begin perform public.finance_require_actor(false);return (select jsonb_build_object('enabled',enabled) from public.finance_cash_settings where singleton);end $function$;
revoke all on function public.finance_cash_status() from public,anon,service_role;
grant execute on function public.finance_cash_status() to authenticated;

create or replace function public.finance_cycles_between(p_from date, p_billing_day integer, p_through date)
 returns integer
 language plpgsql
 immutable
as $function$
declare d date:=p_from; n integer:=0;
begin
 if p_billing_day not between 1 and 31 or p_through<=p_from then return null; end if;
 while n<12 loop
  d:=public.finance_next_cycle_date(d,p_billing_day); n:=n+1;
  if d=p_through then return n; end if;
  if d>p_through then return null; end if;
 end loop;
 return null;
end $function$;
-- Sin revoke/grant explícito: en producción esta función conserva el ACL
-- por defecto de Postgres (PUBLIC), igual que al crearla aquí.

create or replace function public.finance_due_invoice_preview(p_contract_ids uuid[] default null::uuid[], p_max_periods integer default 12, p_zone uuid default null::uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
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
end $function$;
revoke all on function public.finance_due_invoice_preview(uuid[],integer,uuid) from public,anon,service_role;
grant execute on function public.finance_due_invoice_preview(uuid[],integer,uuid) to authenticated;

create or replace function public.finance_generate_due_invoices(p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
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
end $function$;
revoke all on function public.finance_generate_due_invoices(uuid,uuid[],text,integer) from public,anon,service_role;
grant execute on function public.finance_generate_due_invoices(uuid,uuid[],text,integer) to authenticated;

create or replace function public.finance_generate_due_invoices_system(p_system_actor_id uuid, p_operation_id uuid, p_contract_ids uuid[], p_reason text, p_max_periods integer default 12)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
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
end $function$;
revoke all on function public.finance_generate_due_invoices_system(uuid,uuid,uuid[],text,integer) from public,anon,authenticated;
grant execute on function public.finance_generate_due_invoices_system(uuid,uuid,uuid[],text,integer) to service_role;

create or replace function public.finance_mixed_receipts(p_group_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare actor uuid:=public.finance_require_actor(false);b public.finance_mixed_payment_batches%rowtype;begin
 select * into b from public.finance_mixed_payment_batches where id=p_group_id;if not found then raise exception 'Pago mixto no encontrado';end if;
 return jsonb_build_object('groupId',b.id,'received',b.result->'received','createdAt',b.created_at,'collector',(select full_name from public.profiles where id=b.actor_id),'receipts',(select jsonb_agg(jsonb_build_object('paymentId',p.id,'method',p.method,'amount',p.amount,'number',p.receipt_number,'reversed',p.reversed_at is not null) order by i.ordinal) from public.finance_mixed_payment_items i join public.invoice_payments p on p.id=i.payment_id where i.batch_id=b.id));
end $function$;
revoke all on function public.finance_mixed_receipts(uuid) from public,anon,service_role;
grant execute on function public.finance_mixed_receipts(uuid) to authenticated;

create or replace function public.finance_opening_balance_preview(p_zone uuid default null::uuid, p_contract_ids uuid[] default null::uuid[])
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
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
end $function$;
revoke all on function public.finance_opening_balance_preview(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.finance_opening_balance_preview(uuid,uuid[]) to authenticated;

create or replace function public.finance_opening_balance_commit(p_batch_id uuid, p_label text, p_opening_date date, p_reason text, p_rows jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare actor uuid:=public.finance_require_actor(true); prior public.finance_import_batches%rowtype; v_payload jsonb; r jsonb;
 c public.service_contracts%rowtype; v_anchor date; v_debt numeric(14,2); v_credit numeric(14,2); v_due date;
 v_received date; v_coverage date; v_promo boolean; v_cycles integer;
 key text; item public.finance_import_items%rowtype; invoice_id uuid; movement_id uuid; balance numeric(14,2);
 result jsonb:='[]'; row_reason text;
begin
 if p_batch_id is null or length(btrim(coalesce(p_label,''))) not between 3 and 120 or length(btrim(coalesce(p_reason,''))) not between 10 and 500
  or p_opening_date is null or p_opening_date>(now() at time zone 'America/Lima')::date then
  raise exception 'Lote, motivo o fecha de apertura inválidos';
 end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'Selecciona entre 1 y 200 contratos'; end if;
 v_payload:=jsonb_build_object('rows',p_rows,'label',p_label,'openingDate',p_opening_date,'reason',p_reason);
 perform pg_advisory_xact_lock(hashtextextended(p_batch_id::text,9));
 select * into prior from public.finance_import_batches where id=p_batch_id;
 if found then
  if prior.actor_id<>actor or prior.payload<>v_payload then raise exception 'Clave de lote usada con otra revisión'; end if;
  return prior.result;
 end if;
 insert into public.finance_import_batches values(p_batch_id,p_label,p_opening_date,actor,now(),p_reason,v_payload,'{}');
 for r in select value from jsonb_array_elements(p_rows) order by value->>'contractId' loop
  if nullif(r->>'contractId','') is null then raise exception 'Contrato requerido en cada fila'; end if;
  v_anchor:=nullif(r->>'anchorDate','')::date;
  v_received:=nullif(r->>'receivedDate','')::date;
  v_coverage:=nullif(r->>'coverageThroughDate','')::date;
  v_promo:=coalesce((r->>'promo3plus1')::boolean,false);
  v_debt:=coalesce(nullif(r->>'debtAmount','')::numeric,0); v_credit:=coalesce(nullif(r->>'creditAmount','')::numeric,0);
  v_due:=nullif(r->>'debtDueDate','')::date; row_reason:=coalesce(nullif(btrim(r->>'rowReason'),''),p_reason);
  if length(row_reason) not between 10 and 500 then raise exception 'Motivo de fila inválido (contrato %)',r->>'contractId'; end if;
  if v_coverage is not null then
   if v_received is null then raise exception 'Fecha real de recepción requerida junto con la cobertura pagada (contrato %)',r->>'contractId'; end if;
   if v_received>(now() at time zone 'America/Lima')::date then raise exception 'La fecha real de recepción no puede ser futura (contrato %)',r->>'contractId'; end if;
   v_anchor:=v_coverage;
  elsif v_anchor is null then
   raise exception 'Fecha ancla requerida (contrato %)',r->>'contractId';
  elsif v_anchor>(now() at time zone 'America/Lima')::date then
   raise exception 'La fecha ancla no puede ser futura (contrato %)',r->>'contractId';
  end if;
  if v_debt<0 or v_credit<0 then raise exception 'Importes negativos no admitidos (contrato %)',r->>'contractId'; end if;
  if v_debt>0 and v_due is null then raise exception 'Vencimiento requerido cuando hay deuda inicial (contrato %)',r->>'contractId'; end if;
  select * into c from public.service_contracts where id=(r->>'contractId')::uuid and status::text in ('active','suspended') for update;
  if not found then raise exception 'Contrato % no elegible (inactivo o inexistente)',r->>'contractId'; end if;
  if c.is_courtesy then raise exception 'Contrato % es cortesía: no necesita apertura financiera',c.contract_number; end if;
  if c.finance_billing_modality is null then raise exception 'Contrato %: confirma condiciones comerciales antes de abrir saldo',c.contract_number; end if;
  if c.finance_opening_anchor_date is not null then raise exception 'Contrato % ya tiene un ancla de apertura - usar la corrección auditada para cambiarla',c.contract_number; end if;
  v_cycles:=null;
  if v_coverage is not null then
   v_cycles:=public.finance_cycles_between(v_received,c.finance_billing_day,v_coverage);
   if v_cycles is null then raise exception 'La cobertura pagada no corresponde a un número entero de ciclos de facturación del contrato (máx. 12) (contrato %)',c.contract_number; end if;
   if v_promo and v_cycles<>4 then raise exception 'La promoción 3+1 cubre exactamente 4 ciclos, no % (contrato %)',v_cycles,c.contract_number; end if;
  end if;
  key:=md5('opening_v2:'||c.id::text||':anchor');
  select * into item from public.finance_import_items where event_key=key;
  if found then result:=result||jsonb_build_array(jsonb_build_object('contractId',c.id,'state','already_opened'));continue;end if;
  update public.service_contracts set finance_opening_anchor_date=v_anchor where id=c.id;
  insert into public.finance_import_items(batch_id,event_key,source_key,contract_id,kind,result) values(p_batch_id,key,c.contract_number,c.id,'opening_anchor',
   jsonb_build_object('anchorDate',v_anchor,'receivedDate',v_received,'coverageThroughDate',v_coverage,'advanceCycles',v_cycles,'promo3plus1',v_promo));
  perform public.log_admin_audit('service_contracts','opening_anchor',c.id::text,jsonb_build_object('anchorDate',null),
   jsonb_build_object('anchorDate',v_anchor,'receivedDate',v_received,'coverageThroughDate',v_coverage,'advanceCycles',v_cycles,'promo3plus1',v_promo,'batch',p_batch_id),row_reason);
  if c.finance_reconciled_at is null then
   update public.service_contracts set finance_reconciled_at=now(),finance_start_date=p_opening_date where id=c.id;
   perform public.log_admin_audit('service_contracts','financial_reconciliation',c.id::text,jsonb_build_object('reconciled',false),jsonb_build_object('start',p_opening_date,'batch',p_batch_id),row_reason);
  end if;
  invoice_id:=null;movement_id:=null;
  if v_debt>0 then
   key:=md5('opening_v2:'||c.id::text||':debt');
   if not exists(select 1 from public.finance_import_items where event_key=key) then
    if exists(select 1 from public.invoices i where i.contract_id=c.id and i.finance_origin='opening_balance') then raise exception 'Contrato %: ya existe un saldo inicial, no se duplica',c.contract_number; end if;
    insert into public.invoices(contract_id,client_id,amount,amount_due,period_start,period_end,due_date,finance_reconciled,finance_origin,notes,created_by)
     values(c.id,c.client_id,v_debt,v_debt,p_opening_date,p_opening_date,v_due,true,'opening_balance',row_reason,actor) returning id into invoice_id;
    insert into public.finance_import_items(batch_id,event_key,source_key,contract_id,kind,result) values(p_batch_id,key,c.contract_number,c.id,'opening_debt',jsonb_build_object('invoiceId',invoice_id,'amount',v_debt));
    perform public.log_admin_audit('invoices','opening_balance',invoice_id::text,null,jsonb_build_object('invoiceId',invoice_id,'openingDebt',v_debt),row_reason);
   end if;
  end if;
  if v_credit>0 then
   key:=md5('opening_v2:'||c.id::text||':credit');
   if not exists(select 1 from public.finance_import_items where event_key=key) then
    update public.clients set saldo_a_favor=saldo_a_favor+v_credit where id=c.client_id returning saldo_a_favor into balance;
    insert into public.client_credit_movements(client_id,tipo,monto,saldo_resultante,created_by) values(c.client_id,'ajuste_manual',v_credit,balance,actor) returning id into movement_id;
    insert into public.finance_import_items(batch_id,event_key,source_key,contract_id,kind,result) values(p_batch_id,key,c.contract_number,c.id,'opening_credit',jsonb_build_object('creditMovementId',movement_id,'amount',v_credit));
    perform public.log_admin_audit('clients','opening_credit',c.client_id::text,jsonb_build_object('credit',balance-v_credit),jsonb_build_object('creditMovementId',movement_id,'openingCredit',v_credit),row_reason);
   end if;
  end if;
  result:=result||jsonb_build_array(jsonb_build_object('contractId',c.id,'state','opened','anchorDate',v_anchor,'receivedDate',v_received,'advanceCycles',v_cycles,'invoiceId',invoice_id,'creditMovementId',movement_id));
 end loop;
 v_payload:=jsonb_build_object('batchId',p_batch_id,'rows',result);
 update public.finance_import_batches set result=v_payload where id=p_batch_id;
 perform public.log_admin_audit('finance_import_batches','opening_balance_committed',p_batch_id::text,null,jsonb_build_object('count',jsonb_array_length(p_rows)),p_reason);
 return v_payload;
end $function$;
revoke all on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) from public,anon,service_role;
grant execute on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) to authenticated;

create or replace function public.finance_correct_opening_anchor(p_operation_id uuid, p_contract_id uuid, p_new_anchor_date date, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare actor uuid:=public.finance_require_actor(true); role_ text; c public.service_contracts%rowtype; payload jsonb; previous record;
begin
 select role::text into role_ from public.profiles where id=actor;
 if role_<>'SUPERADMIN' then raise exception 'Solo SUPERADMIN puede corregir un ancla de apertura ya confirmada' using errcode='42501'; end if;
 if p_operation_id is null or p_new_anchor_date is null or p_new_anchor_date>(now() at time zone 'America/Lima')::date
  or length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Fecha o motivo de corrección inválidos'; end if;
 payload:=jsonb_build_object('contract',p_contract_id,'newAnchorDate',p_new_anchor_date,'reason',p_reason);
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,10));
 select actor_id,nuevo into previous from public.admin_audit_log where tabla='service_contracts' and accion='opening_anchor_correction' and entidad_id=p_operation_id::text;
 if found then
  if previous.actor_id<>actor or previous.nuevo->'payload'<>payload then raise exception 'Clave usada por otro cambio'; end if;
  return previous.nuevo->'result';
 end if;
 select * into strict c from public.service_contracts where id=p_contract_id for update;
 if c.finance_opening_anchor_date is null then raise exception 'El contrato % no tiene un ancla de apertura que corregir',c.contract_number; end if;
 update public.service_contracts set finance_opening_anchor_date=p_new_anchor_date where id=c.id;
 perform public.log_admin_audit('service_contracts','opening_anchor_correction',p_operation_id::text,
  jsonb_build_object('previousAnchorDate',c.finance_opening_anchor_date),
  jsonb_build_object('payload',payload,'result',jsonb_build_object('newAnchorDate',p_new_anchor_date)),p_reason);
 return jsonb_build_object('newAnchorDate',p_new_anchor_date);
end $function$;
revoke all on function public.finance_correct_opening_anchor(uuid,uuid,date,text) from public,anon,service_role;
grant execute on function public.finance_correct_opening_anchor(uuid,uuid,date,text) to authenticated;

create or replace function public.finance_record_payment_mixed(p_request_id uuid, p_contract_id uuid, p_invoice_ids uuid[], p_parts jsonb, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare actor uuid:=public.finance_require_actor(false);prior public.finance_mixed_payment_batches%rowtype;payload jsonb;part jsonb;outcome jsonb;results jsonb:='[]';child uuid;remaining uuid[];n integer:=0;total numeric:=0;applied numeric:=0;credit numeric:=0;seen text[]:='{}';begin
 if p_request_id is null or p_contract_id is null or p_invoice_ids is null or length(btrim(coalesce(p_reason,''))) not between 5 and 500 or jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts) not between 2 and 5 then raise exception 'Pago mixto: selecciona contrato, motivo y entre dos y cinco medios';end if;
 if not exists(select 1 from public.finance_cash_settings where singleton and enabled) then raise exception 'Los pagos mixtos están pendientes de habilitación';end if;
 payload:=jsonb_build_object('contractId',p_contract_id,'invoices',p_invoice_ids,'parts',p_parts,'reason',p_reason);
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,26));
 select * into prior from public.finance_mixed_payment_batches where id=p_request_id;
 if found then if prior.actor_id<>actor or prior.payload<>payload then raise exception 'La operación mixta ya se usó con otros datos';end if;return prior.result;end if;
 -- Se validan todos los componentes antes de escribir el primero.
 for part in select value from jsonb_array_elements(p_parts) loop
  if part->>'method' not in ('cash','yape','plin','transfer','other') or part->>'method'=any(seen) or part->>'method' is null then raise exception 'Cada medio debe aparecer una sola vez';end if;
  if coalesce(part->>'amount','') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' or (part->>'amount')::numeric<=0 then raise exception 'Importe mixto inválido';end if;
  if part->>'method'<>'cash' and (length(btrim(coalesce(part->>'reference','')))=0 or length(part->>'reference')>100) then raise exception 'Referencia requerida para cada medio digital';end if;
  seen:=array_append(seen,part->>'method');total:=total+(part->>'amount')::numeric;
 end loop;
 insert into public.finance_mixed_payment_batches(id,actor_id,contract_id,payload) values(p_request_id,actor,p_contract_id,payload);
 for part in select value from jsonb_array_elements(p_parts) loop
  n:=n+1;child:=md5('mixed:'||p_request_id::text||':'||n::text)::uuid;
  select coalesce(array_agg(id order by id),'{}') into remaining from public.invoices where id=any(p_invoice_ids) and contract_id=p_contract_id and status='pending' and amount_due>0;
  -- La RPC existente verifica conciliación/identidad y asigna saldo/anticipo.
  if n=1 then remaining:=p_invoice_ids;end if;
  outcome:=public.finance_record_payment(child,p_contract_id,remaining,(part->>'amount')::numeric,part->>'method',nullif(btrim(part->>'reference'),''),p_reason);
  applied:=applied+(outcome->>'applied')::numeric;credit:=credit+(outcome->>'credit')::numeric;
  insert into public.finance_mixed_payment_items values(p_request_id,child,n);
  results:=results||jsonb_build_array(jsonb_build_object('paymentId',child,'method',part->>'method','amount',(part->>'amount')::numeric));
 end loop;
 outcome:=jsonb_build_object('groupId',p_request_id,'paymentId',results->0->>'paymentId','payments',results,'received',total,'applied',applied,'credit',credit,'reactivation',jsonb_build_object('attempted',false));
 update public.finance_mixed_payment_batches set result=outcome where id=p_request_id;
 perform public.log_admin_audit('finance_mixed_payment_batches','mixed_payment',p_request_id::text,null,outcome,p_reason);return outcome;
end $function$;
revoke all on function public.finance_record_payment_mixed(uuid,uuid,uuid[],jsonb,text) from public,anon,service_role;
grant execute on function public.finance_record_payment_mixed(uuid,uuid,uuid[],jsonb,text) to authenticated;

create or replace function public.finance_reverse_mixed(p_operation_id uuid, p_group_id uuid, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare actor uuid:=public.finance_require_actor(true);prior public.finance_cash_operations%rowtype;payload jsonb;p record;results jsonb:='[]';result jsonb;begin
 if p_operation_id is null or length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Operación y motivo de anulación requeridos';end if;
 payload:=jsonb_build_object('kind','reverse_mixed','group',p_group_id,'reason',p_reason);perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,26));
 select * into prior from public.finance_cash_operations where id=p_operation_id;if found then if prior.actor_id<>actor or prior.payload<>payload then raise exception 'Operación usada con otros datos';end if;return prior.result;end if;
 if not exists(select 1 from public.finance_mixed_payment_batches where id=p_group_id) then raise exception 'Pago mixto no encontrado';end if;
 for p in select pay.id,pay.reversed_at from public.finance_mixed_payment_items i join public.invoice_payments pay on pay.id=i.payment_id where i.batch_id=p_group_id order by pay.id loop
  if p.reversed_at is null then perform public.finance_reverse_payment(md5(p_operation_id::text||':'||p.id::text)::uuid,p.id,p_reason);end if;
  results:=results||jsonb_build_array(p.id);
 end loop;
 result:=jsonb_build_object('groupId',p_group_id,'reversed',true,'payments',results);insert into public.finance_cash_operations values(p_operation_id,actor,payload,result,now());perform public.log_admin_audit('finance_mixed_payment_batches','mixed_payment_reversal',p_group_id::text,null,result,p_reason);return result;
end $function$;
revoke all on function public.finance_reverse_mixed(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.finance_reverse_mixed(uuid,uuid,text) to authenticated;

-- 3. Hallazgo adicional, más amplio que las 8+3+1 de arriba: el historial
-- de migraciones de producción (supabase_migrations.schema_migrations,
-- leído de solo lectura) incluye versiones que NO EXISTEN como archivo en
-- este repositorio en absoluto: 20261125202606 (finance_opening_balance_phase12),
-- 20261126001316 (finance_opening_advance_periods_phase13_1),
-- 20261126034822 (finance_due_invoice_generation_phase14),
-- 20261126192135 (finance_fase21_mass_incorporation_guards) y
-- 20261126192320 (finance_fase21_sync_exact_source). Es decir: el hallazgo
-- de Fase 32B (8 RPC ausentes) era la punta de un historial de migraciones
-- financieras completo que nunca se guardó como archivo aquí — confirmado
-- leyendo su `name`/tamaño reales desde esa tabla, sin ejecutar nada.
-- Se verificó con pg_get_functiondef (2026-11-29) que fase7c local
-- coincide en contenido con su versión real de producción (20261125140952,
-- solo difiere el número de versión/comentario). Reconstruir fase12/13.1/14/
-- fase21 completas excede el alcance de esta fase (recuperar RPC + validar
-- Facturación) y no se intentó por presupuesto de tiempo — queda como
-- pendiente explícito en docs/ENTREGA-FASE32C-20261129.md. Lo que SÍ se
-- cerró aquí, por ser de bajo riesgo y alto valor (mismo método de lectura
-- exacta, sin suposición): las 4 funciones que fase12 demostró estaban
-- desactualizadas en este repositorio porque dependen de
-- finance_opening_anchor_date/is_courtesy/legacy billing_day y nunca se
-- habían vuelto a capturar tras fase12 — se capturan aquí en su estado
-- FINAL real (ya reflejan cualquier ajuste posterior de fase13.1/14/21,
-- verificado porque es exactamente lo que pg_get_functiondef devuelve HOY).
create or replace function public.finance_contract_collection_status(
  p_billing_modality text, p_billing_day integer, p_grace_days integer,
  p_last_payment date, p_today date, p_already_paid boolean, p_is_courtesy boolean default false
) returns jsonb
language plpgsql immutable as $$
declare base jsonb; bucket text;
begin
 if p_is_courtesy then
  return jsonb_build_object('bucket','cortesia','nextDueDate',null,'graceEndDate',null,
   'eligibleForSuspension',false,'lastPaymentDate',p_last_payment);
 end if;
 if p_billing_modality is null or p_billing_day is null or p_last_payment is null then
  return jsonb_build_object('bucket','sin_configurar','nextDueDate',null,'graceEndDate',null,
   'eligibleForSuspension',false,'lastPaymentDate',p_last_payment);
 end if;
 base:=public.finance_billing_state(p_billing_modality,p_billing_day,p_grace_days,p_last_payment,p_today,p_already_paid);
 bucket:=case when base->>'state'<>'pendiente_no_vencido' then base->>'state'
  when (base->>'daysPastDue')::integer=0 then 'vence_hoy' else 'pendiente_futuro' end;
 return base||jsonb_build_object('bucket',bucket,'lastPaymentDate',p_last_payment);
end $$;
-- El 7º parámetro con default es una extensión válida de la misma función
-- (no crea un overload nuevo), confirmado leyendo pg_get_function_identity_arguments.
-- El ACL (revoke/grant) NO se reinicia al extender con REPLACE: conserva el
-- ya fijado por Fase 7C para la firma de 6 argumentos — confirmado leyendo
-- pg_proc.proacl real (postgres+authenticated, nunca PUBLIC/anon), por eso
-- se declara aquí explícitamente para el repositorio en vez de asumir.
revoke all on function public.finance_contract_collection_status(text,integer,integer,date,date,boolean,boolean) from public,anon,service_role;
grant execute on function public.finance_contract_collection_status(text,integer,integer,date,date,boolean,boolean) to authenticated;

create or replace function public.finance_pon_matrix(p_zone uuid,p_year integer,p_page integer default 1,p_search text default '',p_state text default '') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(); start_at date; end_at date; today date; answer jsonb;
begin
 if p_zone is null or p_year is null or p_year not between 2020 and 2100 or p_page is null or p_page not between 1 and 100000 or length(coalesce(p_search,''))>100 or coalesce(p_state,'') not in ('','pagado','parcial','vencido','pendiente','adelantado','exonerado','sin_facturacion') then raise exception 'Seleccione una PON/zona, año y filtros válidos'; end if;
 start_at:=make_date(p_year,1,1);end_at:=make_date(p_year+1,1,1);
 today:=(now() at time zone 'America/Lima')::date;
 with base as materialized(
  select c.id,c.client_id,c.contract_number,c.client_code,c.service_type,c.monthly_fee,c.status,pl.name plan,
   c.finance_billing_modality,c.finance_billing_day,c.finance_grace_days,c.billing_day legacy_billing_day,c.debt_hold_status::text debt_hold_status,
   c.is_courtesy,c.courtesy_reason,c.finance_opening_anchor_date,
   cl.first_name||' '||cl.last_name customer
  from public.service_contracts c join public.clients cl on cl.id=c.client_id left join public.plans pl on pl.id=c.plan_id
  where c.zone_id=p_zone and (coalesce(p_search,'')='' or position(lower(p_search) in lower(coalesce(c.contract_number,'')||' '||coalesce(c.client_code,'')||' '||cl.first_name||' '||cl.last_name||' '||coalesce(cl.document_number,'')))>0)
 ), last_payment as materialized(
  select p.contract_id,max((p.received_at at time zone 'America/Lima')::date) last_date
  from public.invoice_payments p join base b on b.id=p.contract_id where p.reversed_at is null group by p.contract_id
 ), inv as materialized(
  select i.* from public.invoices i join base b on b.id=i.contract_id where i.finance_reconciled and i.period_start>=start_at and i.period_start<end_at and i.status<>'cancelled'
 ), payment_info as(
  select a.invoice_id,sum(a.amount) allocated,bool_and((p.received_at at time zone 'America/Lima')::date<i.period_start) advance
  from public.invoice_payment_allocations a join inv i on i.id=a.invoice_id join public.invoice_payments p on p.id=a.payment_id and p.reversed_at is null group by a.invoice_id
 ), reductions as(
  select a.invoice_id,sum(a.monto) filter(where a.tipo<>'saldo_a_favor') amount,sum(a.monto) filter(where a.source_credit_movement_id is not null) credit,bool_or(a.tipo='promo_4to_gratis') promotion
  from public.invoice_adjustments a join inv i on i.id=a.invoice_id where a.reversed_at is null group by a.invoice_id
 ), monthly as(
  select i.contract_id,extract(month from i.period_start)::integer as month,count(*) count,
   sum(i.amount) amount,sum(case when i.finance_origin='operational' then i.amount else 0 end) issued,bool_or(i.finance_origin='opening_balance') opening,sum(coalesce(i.amount_paid,0)) paid,sum(i.amount_due) due,sum(coalesce(r.credit,0)) credit,
   bool_or(i.amount_due>0 and i.due_date<(now() at time zone 'America/Lima')::date) overdue,
   bool_or(not i.finance_reconciled) unreconciled,
   bool_and(i.status::text='exonerada' or coalesce(r.amount,0)>=i.amount) exempt,
   bool_or(coalesce(r.promotion,false)) promotion,
   bool_and(coalesce(pi.advance,false) and coalesce(pi.allocated,0)=coalesce(i.amount_paid,0)) advance
  from inv i left join payment_info pi on pi.invoice_id=i.id left join reductions r on r.invoice_id=i.id group by i.contract_id,extract(month from i.period_start)
 ), cells as materialized(
  select b.id,g.month,coalesce(m.issued,0) issued,coalesce(m.amount,0) amount,coalesce(m.paid,0) paid,coalesce(m.due,0) due,
   jsonb_build_object('openingCreditApplied',coalesce(m.credit,0)::text,'opening',coalesce(m.opening,false),'month',g.month,'amount',coalesce(m.amount,0)::text,'paid',coalesce(m.paid,0)::text,'due',coalesce(m.due,0)::text,'invoiceCount',coalesce(m.count,0),
    'overdue',coalesce(m.overdue,false),'unreconciled',coalesce(m.unreconciled,false),'promotion',coalesce(m.promotion,false),
    'state',case when m.count is null then 'sin_facturacion' when m.due=0 and m.exempt then 'exonerado' when m.due=0 and m.paid>0 and m.advance then 'adelantado' when m.due=0 then 'pagado' when m.paid>0 or m.credit>0 then 'parcial' when m.overdue then 'vencido' else 'pendiente' end) cell
  from base b cross join generate_series(1,12)g(month) left join monthly m on m.contract_id=b.id and m.month=g.month
 ), grouped as materialized(
  select b.id,b.client_id,b.customer,b.contract_number,b.client_code,b.service_type,b.plan,b.monthly_fee,b.status,
   'sin_verificar'::text technical_state,jsonb_agg(c.cell order by c.month) months,sum(c.issued) billed,sum(c.paid) paid,sum(c.due) due,
   b.finance_billing_modality as billing_modality,b.finance_billing_day as billing_day,b.finance_grace_days as grace_days,b.legacy_billing_day,b.debt_hold_status,
   b.is_courtesy,b.courtesy_reason,b.finance_opening_anchor_date,
   greatest(lp.last_date,b.finance_opening_anchor_date) last_payment_date,
   public.finance_contract_collection_status(b.finance_billing_modality,b.finance_billing_day,b.finance_grace_days,greatest(lp.last_date,b.finance_opening_anchor_date),today,false,b.is_courtesy) collection
  from base b join cells c on c.id=b.id left join last_payment lp on lp.contract_id=b.id
  group by b.id,b.client_id,b.customer,b.contract_number,b.client_code,b.service_type,b.plan,b.monthly_fee,b.status,b.finance_billing_modality,b.finance_billing_day,b.finance_grace_days,b.legacy_billing_day,b.debt_hold_status,b.is_courtesy,b.courtesy_reason,b.finance_opening_anchor_date,lp.last_date
  having coalesce(p_state,'')='' or bool_or(case when p_state='vencido' then (c.cell->>'overdue')::boolean else c.cell->>'state'=p_state end)
 ), cash_events as materialized(
  select p.id,p.amount,p.received_at at time zone 'America/Lima' occurred from public.invoice_payments p join grouped g on g.id=p.contract_id where p.zone_id=p_zone
  union all select p.id,-p.amount,p.reversed_at at time zone 'America/Lima' from public.invoice_payments p join grouped g on g.id=p.contract_id where p.zone_id=p_zone and p.reversed_at is not null
 )
 select jsonb_build_object('year',p_year,'zoneId',p_zone,'page',p_page,'pageSize',25,'total',(select count(*) from grouped),
  'rows',coalesce((select jsonb_agg(to_jsonb(x)-'billed'-'paid'-'due') from(select * from grouped order by customer,id limit 25 offset(p_page-1)*25)x),'[]'::jsonb),
  'totals',jsonb_build_object('billed',coalesce((select sum(billed) from grouped),0),'paid',coalesce((select sum(paid) from grouped),0),'due',coalesce((select sum(due) from grouped),0),
   'received',coalesce((select sum(amount) from cash_events where occurred>=start_at and occurred<end_at),0)),
  'monthlyTotals',coalesce((select jsonb_agg(x order by month) from(select c.month,sum(c.amount) amount,sum(c.paid) paid,sum(c.due) due from cells c join grouped g on g.id=c.id group by c.month)x),'[]'::jsonb),
  'basis','Mensualidad por inicio de período; saldos actuales. Dinero por fecha de recepción/reverso; zona congelada en pago. collection=indicador informativo de modalidad/vencimiento (fase 7C), nunca ejecuta cortes. legacy_billing_day=dia de emision ya existente (fase 2/119), solo sugerido, nunca confirmado (fase 8). is_courtesy=servicio gratuito confirmado (fase 47/10). finance_opening_anchor_date=ancla de apertura real (fase 12), nunca dinero recibido.') into answer;
 return answer;
end $$;
revoke all on function public.finance_pon_matrix(uuid,integer,integer,text,text) from public,anon,service_role;
grant execute on function public.finance_pon_matrix(uuid,integer,integer,text,text) to authenticated;

create or replace function public.finance_collection_summary(p_zone uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(); today date; answer jsonb;
begin
 today:=(now() at time zone 'America/Lima')::date;
 with base as materialized(
  select c.id,c.monthly_fee,c.finance_billing_modality,c.finance_billing_day,c.finance_grace_days,c.is_courtesy,c.finance_opening_anchor_date
  from public.service_contracts c
  where c.status::text in ('active','suspended') and (p_zone is null or c.zone_id=p_zone)
 ), last_payment as materialized(
  select p.contract_id,max((p.received_at at time zone 'America/Lima')::date) last_date
  from public.invoice_payments p join base b on b.id=p.contract_id where p.reversed_at is null group by p.contract_id
 ), status as materialized(
  select b.id,b.monthly_fee,
   (public.finance_contract_collection_status(b.finance_billing_modality,b.finance_billing_day,b.finance_grace_days,greatest(lp.last_date,b.finance_opening_anchor_date),today,false,b.is_courtesy)->>'bucket') bucket
  from base b left join last_payment lp on lp.contract_id=b.id
 )
 select jsonb_build_object('zoneId',p_zone,'asOf',today,'totalContracts',(select count(*) from base),
  'buckets',coalesce((select jsonb_agg(x order by bucket) from(select bucket,count(*) contracts,coalesce(sum(monthly_fee),0) amount from status group by bucket)x),'[]'::jsonb),
  'dueToday',jsonb_build_object('contracts',coalesce((select count(*) from status where bucket='vence_hoy'),0),'amount',coalesce((select sum(monthly_fee) from status where bucket='vence_hoy'),0)),
  'inGrace',jsonb_build_object('contracts',coalesce((select count(*) from status where bucket='en_prorroga'),0),'amount',coalesce((select sum(monthly_fee) from status where bucket='en_prorroga'),0)),
  'overdueNoGrace',jsonb_build_object('contracts',coalesce((select count(*) from status where bucket='vencido_sin_prorroga'),0),'amount',coalesce((select sum(monthly_fee) from status where bucket='vencido_sin_prorroga'),0)),
  'courtesy',jsonb_build_object('contracts',coalesce((select count(*) from status where bucket='cortesia'),0),'amount',coalesce((select sum(monthly_fee) from status where bucket='cortesia'),0)),
  'notConfigured',coalesce((select count(*) from status where bucket='sin_configurar'),0),
  'basis','Proyección por modalidad/ciclo comercial confirmado (fase 7C) sobre la mensualidad vigente — no es saldo facturado real. "Sin configurar" nunca se cuenta como al día ni como vencido. "Cortesía" nunca cuenta como deuda. El ancla de apertura (fase 12) nunca es dinero recibido.') into answer;
 return answer;
end $$;
revoke all on function public.finance_collection_summary(uuid) from public,anon,service_role;
grant execute on function public.finance_collection_summary(uuid) to authenticated;

create or replace function public.finance_history(p_contract_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor();
begin
 return(with pay as materialized(select * from public.invoice_payments where contract_id=p_contract_id),invs as materialized(select id from public.invoices where contract_id=p_contract_id)
 select jsonb_build_object(
 'payments',coalesce((select jsonb_agg(x) from(select p.id,p.amount,p.method,p.reference,p.reason,p.created_by,p.received_at,coalesce((p.receipt_document->>'receivedDateOnly')::boolean,false) received_date_only,p.result,p.reversed_at,p.reversed_by,p.reversal_reason,coalesce(p.receipt_snapshot->>'collector',p.created_by::text) collector,
  case when p.reversed_at is null then p.amount-coalesce((select sum(a.amount) from public.invoice_payment_allocations a where a.payment_id=p.id),0) else 0 end credit_remaining
  from pay p order by received_at desc,id limit 100)x),'[]'::jsonb),
 'adjustments',coalesce((select jsonb_agg(x) from(select a.* from public.invoice_adjustments a join invs i on i.id=a.invoice_id order by a.created_at desc,a.id limit 100)x),'[]'::jsonb),
 'openingCredits',coalesce((select jsonb_agg(x) from(select m.id,i.contract_id,m.monto original,m.monto-coalesce((select sum(a.monto) from public.invoice_adjustments a where a.source_credit_movement_id=m.id and a.reversed_at is null),0) available,b.started_on from public.finance_import_items i join public.finance_import_batches b on b.id=i.batch_id join public.client_credit_movements m on m.id=(i.result->>'creditMovementId')::uuid where i.contract_id=p_contract_id and i.kind='opening_credit')x),'[]'::jsonb),
 'openingApplications',coalesce((select jsonb_agg(x) from(select l.entidad_id id,l.created_at,l.actor_id,l.motivo,l.nuevo->'result' result,exists(select 1 from public.admin_audit_log r where r.tabla='client_credit_movements' and r.accion='reverse_opening_credit' and r.nuevo->'payload'->>'application'=l.entidad_id) reversed from public.admin_audit_log l where l.tabla='client_credit_movements' and l.accion='apply_opening_credit' and l.nuevo->'result'->>'contractId'=p_contract_id::text order by l.created_at desc limit 100)x),'[]'::jsonb),
 'openingBalances',coalesce((select jsonb_agg(x) from(select i.kind,i.result,b.started_on,b.reason,b.actor_id,b.created_at from public.finance_import_items i join public.finance_import_batches b on b.id=i.batch_id where i.contract_id=p_contract_id and i.kind in ('opening_credit','opening_debt','opening_anchor') order by b.created_at desc limit 100)x),'[]'::jsonb),
 'audit',coalesce((select jsonb_agg(x) from(select l.* from public.admin_audit_log l where
  (l.tabla='invoices' and l.entidad_id in(select id::text from invs)) or
  (l.tabla='invoice_payments' and (l.entidad_id in(select id::text from pay) or l.nuevo->'payload'->>'payment' in(select id::text from pay))) or
  (l.tabla='service_contracts' and l.accion='monthly_fee' and l.nuevo->'payload'->>'contract'=p_contract_id::text) or
  (l.tabla='service_contracts' and l.accion='billing_terms' and l.nuevo->'payload'->>'contract'=p_contract_id::text) or
  (l.tabla='service_contracts' and l.accion='courtesy_status' and l.nuevo->'payload'->>'contract'=p_contract_id::text) or
  (l.tabla='service_contracts' and l.accion in('opening_anchor','opening_anchor_correction') and (l.entidad_id=p_contract_id::text or l.nuevo->'payload'->>'contract'=p_contract_id::text))
  order by l.created_at desc,l.id desc limit 100)x),'[]'::jsonb)));
end $$;
revoke all on function public.finance_history(uuid) from public,anon,service_role;
grant execute on function public.finance_history(uuid) to authenticated;
