-- Fase 32C — recuperación de RPC financieras ausentes de este repositorio
-- pero ya usadas por el frontend en producción (hallazgo de Fase 32B,
-- docs/ENTREGA-FASE32B-20261128.md sección 2).
--
-- ACTUALIZADO en Fase 33: de las 8+3+1+4 funciones originalmente
-- recuperadas aquí, la mayoría ya tenían un archivo de migración REAL en
-- este mismo repositorio (en la rama `feat/finanzas-fase2-20261124`, nunca
-- fusionada a esta rama) — recuperadas y agregadas tal cual en:
--   20261126140000_finance_opening_balance_phase12.sql
--   20261127090000_finance_opening_advance_periods_phase13_1.sql
--   20261127100000_finance_due_invoice_generation_phase14.sql
--   20261129090000_finance_fase21_mass_incorporation_guards.sql
-- Verificado texto por texto contra lo capturado de producción (idéntico).
-- Esta migración queda SOLO con lo que, tras esa reconciliación, sigue sin
-- ningún archivo de origen verificable en ninguna rama de este repositorio:
-- la función de ayuda `finance_contract_collection_status` (7º parámetro
-- `is_courtesy`) y todo el bloque de "pago mixto" (Caja Chica ↔
-- Facturación). Este segundo bloque SÍ tiene un archivo real real
-- (`20261130090000_finance_caja_bridge_phase26.sql`, misma rama externa),
-- pero esa migración abre e integra Caja Chica (`caja_daily_closures`,
-- `caja_assert_open`, disparador `finance_cash_payment_bridge` sobre
-- `invoice_payments`, etc.) — deliberadamente NO se adopta ese archivo
-- completo aquí por estar fuera de alcance explícito ("Caja Chica queda
-- postergada"/"sin abrir fases nuevas"). Se mantiene el texto exacto ya
-- capturado de producción (pg_get_functiondef, 2026-11-29) solo para las
-- piezas estrictamente necesarias para que el pago mixto funcione de forma
-- aislada, documentando su origen real sin replicar el puente completo.
--
-- Las 4 tablas de esta migración YA EXISTEN en producción con esta misma
-- definición — `create table if not exists` es no-op ahí; aquí las crea
-- por primera vez. Las funciones usan `create or replace function` con el
-- texto EXACTO vigente en producción.

-- 1. Tablas (origen real: Fase 26 — Caja Chica bridge, no adoptada en
-- su totalidad; aquí solo la forma mínima que usan las 4 funciones de
-- pago mixto de abajo, sin las tablas/funciones de Caja Chica en sí).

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

-- 2. Funciones de pago mixto (texto exacto capturado en producción;
-- origen real Fase 26 — ver cabecera)

create or replace function public.finance_cash_status()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog', 'public'
as $function$
begin perform public.finance_require_actor(false);return (select jsonb_build_object('enabled',enabled) from public.finance_cash_settings where singleton);end $function$;
revoke all on function public.finance_cash_status() from public,anon,service_role;
grant execute on function public.finance_cash_status() to authenticated;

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

-- 3. Única función sin archivo de origen verificable en ninguna rama de
-- este repositorio pese a la búsqueda exhaustiva de Fase 33 (phase7c
-- define la versión de 6 argumentos; phase12 YA la llama con 7 pero no
-- la redefine; phase13.1/14/fase21/17/26 tampoco la tocan) — capturada de
-- producción (pg_get_functiondef, 2026-11-29). Queda documentado como
-- pendiente real: probablemente aplicada en algún momento vía SQL directo
-- (no un `apply_migration` rastreado), igual que otros hallazgos de esta
-- fase.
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
