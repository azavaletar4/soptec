import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {execFileSync} from 'node:child_process';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const asAdmin=sql=>`set role authenticated;set request.jwt.claim.sub='${id(1)}';${sql}`;

// Lab minimo y aislado, con las piezas REALES (copiadas de produccion,
// mzupdnjegfwmpajywckd, via pg_get_functiondef) que participan en el
// recorrido completo "instalacion completada -> primera factura":
// service_contracts + su guarda real finance_guard_fields (para probar
// que esta funcion nueva SI puede escribir finance_reconciled_at sin que
// el guard la rechace, igual que finance_opening_balance_commit),
// installations + su enum real, invoices, finance_require_actor,
// finance_set_billing_terms (confirmacion manual de modalidad, el camino
// que SIGUE existiendo sin cambios), finance_billing_state/
// finance_next_cycle_date/finance_last_covered_period (motor de ciclos,
// sin tocar), finance_due_invoice_preview/finance_generate_due_invoices/
// finance_generate_due_invoices_system (generacion real, sin tocar).
async function createLab(){
 const name=`finance-autoset-${process.pid}-${Date.now()}`;
 const docker=(args,input)=>execFileSync('docker',args,{input,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe'],timeout:45000});
 const q=sql=>docker(['exec','-i',name,'psql','-XqAt','-U','postgres','-v','ON_ERROR_STOP=1'],sql).trim();
 const close=()=>{try{docker(['rm','-f',name]);}catch{console.error('LAB_CLEANUP_FAILED '+name)}};
 try{
  docker(['run','--rm','--pull=never','-d','--name',name,'--network','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
  let ready=false;for(let n=0;n<100;n++){try{docker(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres']);ready=true;break}catch{await new Promise(r=>setTimeout(r,200))}}
  if(!ready)throw Error('LAB_NOT_READY');
  q(`
   create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create type public.user_role as enum ('SUPERADMIN','ADMIN','TECNICO_RED','SOPORTE','FACTURACION','CLIENTE');
   create type public.contract_status as enum ('active','suspended','cancelled');
   create type public.installation_status as enum ('pending','scheduled','completed','cancelled','in_progress');
   create type public.invoice_status as enum ('pending','paid','cancelled','exonerada');
   create table public.profiles(id uuid primary key,role public.user_role not null,active boolean not null default true,full_name text);
   create table public.clients(id uuid primary key,first_name text,last_name text);
   create table public.service_contracts(
    id uuid primary key,client_id uuid references public.clients(id),
    contract_number text,monthly_fee numeric(10,2) default 0,status public.contract_status not null default 'active',
    is_courtesy boolean not null default false,courtesy_reason text,
    billing_day integer not null default 1, -- legacy (Fase 2/119), ya existente hoy en la ficha del servicio
    finance_billing_modality text,finance_billing_day integer,finance_grace_days integer,finance_opening_anchor_date date,
    finance_reconciled_at timestamptz,finance_start_date date,
    constraint service_contracts_finance_billing_day_check check(finance_billing_day>=1 and finance_billing_day<=31),
    constraint service_contracts_finance_billing_modality_check check(finance_billing_modality=any(array['adelantado','cumplido'])),
    constraint service_contracts_finance_grace_days_check check(finance_grace_days>=0)
   );
   create table public.admin_audit_log(id bigserial primary key,actor_id uuid,actor_role public.user_role,tabla text,accion text,entidad_id text,anterior jsonb,nuevo jsonb,motivo text,created_at timestamptz not null default now());
   create table public.installations(id uuid primary key,client_id uuid references public.clients(id),contract_id uuid references public.service_contracts(id),status public.installation_status not null default 'pending',points integer default 0);
   create table public.invoices(id uuid primary key default gen_random_uuid(),invoice_number text,contract_id uuid not null,client_id uuid not null,
    period_start date not null,period_end date not null,amount numeric not null,due_date date not null,status public.invoice_status not null default 'pending',
    paid_at timestamptz,payment_method text,notes text,created_by uuid default auth.uid(),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
    amount_paid numeric,amount_due numeric not null,finance_reconciled boolean not null default false,finance_origin text not null default 'operational');

   create function public.current_user_role() returns public.user_role language sql stable security definer set search_path to 'public' as $$select role from public.profiles where id=auth.uid() and active$$;
   create function public.log_admin_audit(p_tabla text,p_accion text,p_entidad_id text,p_anterior jsonb,p_nuevo jsonb,p_motivo text default null) returns void language plpgsql security definer set search_path to 'public' as $$
    begin insert into public.admin_audit_log(actor_id,actor_role,tabla,accion,entidad_id,anterior,nuevo,motivo) values(auth.uid(),public.current_user_role(),p_tabla,p_accion,p_entidad_id,p_anterior,p_nuevo,p_motivo); end; $$;

   -- Guarda real (produccion): solo el dueno de finance_record_payment (aqui
   -- simulado via current_setting, ver mas abajo) puede tocar
   -- finance_reconciled_at/finance_start_date directamente. Se declara un
   -- stub de finance_record_payment con el mismo dueno que esta migracion
   -- para reproducir el chequeo real "current_user=trusted" tal cual.
   create function public.finance_record_payment(uuid,uuid,uuid[],numeric,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
   create function public.finance_guard_fields() returns trigger language plpgsql set search_path to 'pg_catalog','public' as $$
    declare trusted name;
    begin
     select pg_get_userbyid(proowner) into trusted from pg_proc where oid='public.finance_record_payment(uuid,uuid,uuid[],numeric,text,text,text)'::regprocedure;
     if current_user=trusted then return new; end if;
     if tg_op='INSERT' and (new.finance_reconciled_at is not null or new.finance_start_date is not null) then raise exception 'La conciliación requiere un lote aprobado' using errcode='42501'; end if;
     if tg_op='UPDATE' and (new.finance_reconciled_at,new.finance_start_date) is distinct from (old.finance_reconciled_at,old.finance_start_date) then raise exception 'La conciliación requiere un lote aprobado' using errcode='42501'; end if;
     return new;
    end $$;
   create trigger finance_guard_reconciliation before insert or update of finance_reconciled_at,finance_start_date on public.service_contracts for each row execute function finance_guard_fields();

   create function public.finance_require_actor(p_admin boolean default false) returns uuid language plpgsql stable security definer set search_path to 'pg_catalog','public' as $$
    declare actor uuid:=auth.uid();
    begin
     if not exists(select 1 from public.profiles where id=actor and active and (role::text in('ADMIN','SUPERADMIN') or (not p_admin and role::text='FACTURACION'))) then
      raise exception 'Operador financiero activo requerido' using errcode='42501';
     end if;
     return actor;
    end $$;

   create function public.finance_next_cycle_date(p_from date,p_billing_day integer) returns date language sql immutable as $$
    select least((date_trunc('month',p_from)+interval '1 month'*1)::date+(p_billing_day-1),(date_trunc('month',p_from)+interval '2 month')::date-interval '1 day')::date $$;

   create function public.finance_billing_state(p_modality text,p_billing_day integer,p_grace_days integer,p_last_payment date,p_today date,p_already_paid boolean) returns jsonb language plpgsql immutable as $$
    declare next_due date; grace_end date; grace integer; state text; eligible boolean;
    begin
     if p_modality not in ('adelantado','cumplido') or p_billing_day not between 1 and 31 then raise exception 'Modalidad o día de facturación inválidos'; end if;
     grace:=case when p_modality='adelantado' then coalesce(p_grace_days,7) else 0 end;
     next_due:=public.finance_next_cycle_date(p_last_payment,p_billing_day);
     grace_end:=case when p_modality='adelantado' then next_due+grace else null end;
     if p_already_paid then state:='pagado';eligible:=false;
     elsif p_modality='cumplido' then if p_today<next_due then state:='pendiente_no_vencido';eligible:=false; else state:='vencido_sin_prorroga';eligible:=true; end if;
     else if p_today<=next_due then state:='pendiente_no_vencido';eligible:=false;
      elsif p_today<=grace_end then state:='en_prorroga';eligible:=false;
      else state:='vencido_sin_prorroga';eligible:=true; end if;
     end if;
     return jsonb_build_object('nextDueDate',next_due,'graceEndDate',grace_end,'state',state,'daysPastDue',p_today-next_due,'eligibleForSuspension',eligible);
    end $$;

   create function public.finance_contract_collection_status(p_billing_modality text,p_billing_day integer,p_grace_days integer,p_last_payment date,p_today date,p_already_paid boolean,p_is_courtesy boolean default false) returns jsonb language plpgsql immutable as $$
    declare base jsonb; bucket text;
    begin
     if p_is_courtesy then return jsonb_build_object('bucket','cortesia','nextDueDate',null,'graceEndDate',null,'eligibleForSuspension',false,'lastPaymentDate',p_last_payment); end if;
     if p_billing_modality is null or p_billing_day is null or p_last_payment is null then
      return jsonb_build_object('bucket','sin_configurar','nextDueDate',null,'graceEndDate',null,'eligibleForSuspension',false,'lastPaymentDate',p_last_payment);
     end if;
     base:=public.finance_billing_state(p_billing_modality,p_billing_day,p_grace_days,p_last_payment,p_today,p_already_paid);
     bucket:=case when base->>'state'<>'pendiente_no_vencido' then base->>'state' when (base->>'daysPastDue')::integer=0 then 'vence_hoy' else 'pendiente_futuro' end;
     return base||jsonb_build_object('bucket',bucket,'lastPaymentDate',p_last_payment);
    end $$;

   create function public.finance_last_covered_period(p_contract_id uuid) returns date language sql stable as $$
    select greatest(
     (select finance_opening_anchor_date from public.service_contracts where id=p_contract_id),
     (select max(period_start) from public.invoices where contract_id=p_contract_id and finance_origin in('operational','opening_balance') and status::text<>'cancelled')
    ) $$;

   create function public.finance_set_billing_terms(p_operation_id uuid,p_contract_id uuid,p_modality text,p_billing_day integer,p_grace_days integer,p_reason text) returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    declare actor uuid:=public.finance_require_actor(true); c public.service_contracts%rowtype; payload jsonb; previous record;
    begin
     if p_modality not in('adelantado','cumplido') or p_billing_day not between 1 and 31 or (p_modality='adelantado' and (p_grace_days is null or p_grace_days<0))
      or length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Datos de condiciones comerciales inválidos'; end if;
     payload:=jsonb_build_object('contract',p_contract_id,'modality',p_modality,'billingDay',p_billing_day,'graceDays',p_grace_days,'reason',p_reason);
     select actor_id,nuevo into previous from public.admin_audit_log where tabla='service_contracts' and accion='billing_terms' and entidad_id=p_operation_id::text;
     if found then return previous.nuevo->'result'; end if;
     select * into strict c from public.service_contracts where id=p_contract_id for update;
     update public.service_contracts set finance_billing_modality=p_modality,finance_billing_day=p_billing_day,finance_grace_days=case when p_modality='adelantado' then p_grace_days else 0 end where id=c.id;
     perform public.log_admin_audit('service_contracts','billing_terms',p_operation_id::text,
      jsonb_build_object('billingModality',c.finance_billing_modality,'billingDay',c.finance_billing_day,'graceDays',c.finance_grace_days),
      jsonb_build_object('payload',payload,'result',jsonb_build_object('billingModality',p_modality,'billingDay',p_billing_day,'graceDays',p_grace_days)),p_reason);
     return jsonb_build_object('billingModality',p_modality,'billingDay',p_billing_day,'graceDays',p_grace_days);
    end $$;

   create function public.finance_due_invoice_preview(p_contract_ids uuid[] default null::uuid[],p_max_periods integer default 12,p_zone uuid default null::uuid) returns jsonb language plpgsql stable security definer set search_path to 'pg_catalog','public' as $$
    declare actor uuid:=public.finance_require_actor(true); today date; answer jsonb; c record; covered date; cursor_date date; n integer; rows jsonb:='[]'; warnings jsonb;
    begin
     if p_zone is null and (p_contract_ids is null or cardinality(p_contract_ids)=0) then raise exception 'Selecciona una PON o al menos un contrato'; end if;
     today:=(now() at time zone 'America/Lima')::date;
     for c in select cc.id,cc.contract_number,cl.first_name||' '||cl.last_name customer,cc.monthly_fee,
       cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
      from public.service_contracts cc join public.clients cl on cl.id=cc.client_id
      where cc.status::text in('active','suspended') and ((p_zone is not null and false) or (p_contract_ids is not null and cc.id=any(p_contract_ids)))
      order by cc.contract_number
     loop
      warnings:='[]'::jsonb;
      if c.is_courtesy then warnings:=warnings||jsonb_build_array('Cortesía: nunca se le factura'); end if;
      if c.status::text='suspended' then warnings:=warnings||jsonb_build_array('Suspendido: no acumula mensualidades nuevas mientras dure la suspensión'); end if;
      if c.finance_reconciled_at is null then warnings:=warnings||jsonb_build_array('Contrato no conciliado: debe abrirse primero (apertura financiera)'); end if;
      if c.billing_modality is null then warnings:=warnings||jsonb_build_array('Sin condiciones comerciales confirmadas'); end if;
      if jsonb_array_length(warnings)>0 then
       rows:=rows||jsonb_build_array(jsonb_build_object('contractId',c.id,'contractNumber',c.contract_number,'customer',c.customer,'eligible',false,'warnings',warnings,'periods','[]'::jsonb));
       continue;
      end if;
      covered:=public.finance_last_covered_period(c.id);cursor_date:=covered;n:=0;
      declare state jsonb:='[]'::jsonb;
      begin
       while n<p_max_periods loop
        cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
        exit when cursor_date>today;
        if not exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then
         state:=state||jsonb_build_array(jsonb_build_object('periodStart',cursor_date,'periodEnd',public.finance_next_cycle_date(cursor_date,c.billing_day),
          'issueDate',cursor_date,'dueDate',cursor_date,'graceEndDate',case when c.billing_modality='adelantado' then cursor_date+coalesce(c.grace_days,7) else null end,
          'amount',c.monthly_fee,'eligibleForSuspension',cursor_date<today and c.billing_modality='cumplido'));
        end if;
        n:=n+1;
       end loop;
       rows:=rows||jsonb_build_array(jsonb_build_object('contractId',c.id,'contractNumber',c.contract_number,'customer',c.customer,'eligible',true,'warnings','[]'::jsonb,'periods',state));
      end;
     end loop;
     answer:=jsonb_build_object('asOf',today,'rows',rows);
     return answer;
    end $$;

   create function public.finance_generate_due_invoices(p_operation_id uuid,p_contract_ids uuid[],p_reason text,p_max_periods integer default 12) returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    declare actor uuid:=public.finance_require_actor(true); c record; covered date; cursor_date date; today date; n integer; invoice_id uuid; created jsonb:='[]'; skipped jsonb:='[]';
    begin
     if p_operation_id is null or p_contract_ids is null or cardinality(p_contract_ids)=0 or length(btrim(coalesce(p_reason,''))) not between 10 and 500 then raise exception 'Lote, contratos o motivo inválidos'; end if;
     today:=(now() at time zone 'America/Lima')::date;
     for c in select cc.id,cc.contract_number,cc.client_id,cc.monthly_fee,cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
      from public.service_contracts cc where cc.id=any(p_contract_ids) for update
     loop
      if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text<>'active' then
       skipped:=skipped||jsonb_build_array(jsonb_build_object('contractId',c.id,'reason','no_elegible'));continue;
      end if;
      covered:=public.finance_last_covered_period(c.id);cursor_date:=covered;n:=0;
      while n<p_max_periods loop
       cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
       exit when cursor_date>today;
       if exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then n:=n+1;continue; end if;
       insert into public.invoices(contract_id,client_id,amount,amount_due,period_start,period_end,due_date,finance_reconciled,finance_origin,notes,created_by)
        values(c.id,c.client_id,c.monthly_fee,c.monthly_fee,cursor_date,public.finance_next_cycle_date(cursor_date,c.billing_day),cursor_date,true,'operational',p_reason,actor) returning id into invoice_id;
       perform public.log_admin_audit('invoices','auto_generated',invoice_id::text,null,jsonb_build_object('contractId',c.id,'periodStart',cursor_date,'dueDate',cursor_date,'amount',c.monthly_fee),p_reason);
       created:=created||jsonb_build_array(jsonb_build_object('contractId',c.id,'invoiceId',invoice_id,'periodStart',cursor_date,'amount',c.monthly_fee));
       n:=n+1;
      end loop;
     end loop;
     return jsonb_build_object('operationId',p_operation_id,'created',created,'skipped',skipped);
    end $$;

   create function public.finance_generate_due_invoices_system(p_system_actor_id uuid,p_operation_id uuid,p_contract_ids uuid[],p_reason text,p_max_periods integer default 12) returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
    declare actor uuid; c record; covered date; cursor_date date; today date; n integer; invoice_id uuid; created jsonb:='[]'; skipped jsonb:='[]';
    begin
     select id into actor from public.profiles where id=p_system_actor_id and active and role::text in('ADMIN','SUPERADMIN');
     if actor is null then raise exception 'Perfil de actor del sistema inválido, inactivo o sin permisos'; end if;
     if p_operation_id is null or p_contract_ids is null or cardinality(p_contract_ids)=0 or length(btrim(coalesce(p_reason,''))) not between 10 and 500 then raise exception 'Lote, contratos o motivo inválidos'; end if;
     today:=(now() at time zone 'America/Lima')::date;
     for c in select cc.id,cc.contract_number,cc.client_id,cc.monthly_fee,cc.finance_billing_modality billing_modality,cc.finance_billing_day billing_day,cc.finance_grace_days grace_days,cc.is_courtesy,cc.finance_reconciled_at,cc.status
      from public.service_contracts cc where cc.id=any(p_contract_ids) for update
     loop
      if c.is_courtesy or c.finance_reconciled_at is null or c.billing_modality is null or c.status::text<>'active' then
       skipped:=skipped||jsonb_build_array(jsonb_build_object('contractId',c.id,'reason','no_elegible'));continue;
      end if;
      covered:=public.finance_last_covered_period(c.id);cursor_date:=covered;n:=0;
      while n<p_max_periods loop
       cursor_date:=public.finance_next_cycle_date(cursor_date,c.billing_day);
       exit when cursor_date>today;
       if exists(select 1 from public.invoices i where i.contract_id=c.id and i.period_start=cursor_date and i.status::text<>'cancelled') then n:=n+1;continue; end if;
       insert into public.invoices(contract_id,client_id,amount,amount_due,period_start,period_end,due_date,finance_reconciled,finance_origin,notes,created_by)
        values(c.id,c.client_id,c.monthly_fee,c.monthly_fee,cursor_date,public.finance_next_cycle_date(cursor_date,c.billing_day),cursor_date,true,'operational',p_reason,actor) returning id into invoice_id;
       perform public.log_admin_audit('invoices','auto_generated',invoice_id::text,null,jsonb_build_object('contractId',c.id,'periodStart',cursor_date,'dueDate',cursor_date,'amount',c.monthly_fee,'systemGenerated',true),p_reason);
       created:=created||jsonb_build_array(jsonb_build_object('contractId',c.id,'invoiceId',invoice_id,'periodStart',cursor_date,'amount',c.monthly_fee));
       n:=n+1;
      end loop;
     end loop;
     return jsonb_build_object('operationId',p_operation_id,'created',created,'skipped',skipped);
    end $$;

   grant usage on schema public,auth to authenticated,anon,service_role;
   grant all on all tables in schema public to authenticated,service_role;
   grant usage on all sequences in schema public to authenticated;
  `);
  q(read('../../supabase/migrations/20261203150000_finance_autoset_billing_on_install_completion.sql'));
  return {q,close};
 }catch(e){close();throw e}
}

test('Fase 35 (candidato): recorrido completo Alta -> primera factura, sin tocar el scheduler',{timeout:180000},async t=>{
 const lab=await createLab(),q=lab.q;let cases=0,failed=false;
 const sub=(name,fn)=>t.test(name,async()=>{try{await fn();cases++}catch(e){failed=true;throw e}});
 try{
  q(`insert into profiles(id,role,active,full_name) values('${id(1)}','SUPERADMIN',true,'Owner');
   insert into clients(id,first_name,last_name) values
    ('${id(10)}','Alta','Nueva'),('${id(11)}','Parcial','DiaYaPuesto'),('${id(12)}','Cliente','Cortesia'),('${id(13)}','Cumplido','YaConfigurado');
   -- contrato 20: Alta nueva real, tal como la crea convert_prospect_with_installation
   -- (sin ningun campo finance_*), con su dia de emision legacy ya puesto
   -- en 17 (lo que el administrador ya llena hoy en la ficha del servicio).
   insert into service_contracts(id,client_id,contract_number,monthly_fee,billing_day) values
    ('${id(20)}','${id(10)}','CTR-ALTA-1',70,17);
   -- contrato 21: parcialmente configurado por un administrador ANTES de
   -- completar la instalacion (dia ya puesto a mano en 9, distinto del
   -- legacy) -- debe conservarse tal cual.
   insert into service_contracts(id,client_id,contract_number,monthly_fee,finance_billing_day) values
    ('${id(21)}','${id(11)}','CTR-ALTA-2',80,9);
   -- contrato 22: cortesia desde el principio.
   insert into service_contracts(id,client_id,contract_number,monthly_fee,is_courtesy,courtesy_reason) values
    ('${id(22)}','${id(12)}','CTR-ALTA-3',0,true,'Familiar');
   -- contrato 23: ya tenia condiciones COMPLETAS confirmadas en cumplido
   -- antes de completar la instalacion (caso real: alta reactivada o
   -- reconfigurada a mano antes del cierre tecnico).
   insert into service_contracts(id,client_id,contract_number,monthly_fee,finance_billing_modality,finance_billing_day,finance_grace_days,finance_opening_anchor_date,finance_reconciled_at,finance_start_date) values
    ('${id(23)}','${id(13)}','CTR-ALTA-4',55,'cumplido',5,0,'2026-01-01','2026-01-01T00:00:00Z','2026-01-01');
   insert into installations(id,client_id,contract_id) values
    ('${id(30)}','${id(10)}','${id(20)}'),('${id(31)}','${id(11)}','${id(21)}'),
    ('${id(32)}','${id(12)}','${id(22)}'),('${id(33)}','${id(13)}','${id(23)}');`);

  await sub('1) liquidar el alta = installations.status -> completed (evento real, no supuesto): al completarla se auto-rellenan SOLO los hechos objetivos',()=>{
   q(`update installations set status='completed' where id='${id(30)}'`);
   const row=JSON.parse(q(`select to_jsonb(c) from service_contracts c where id='${id(20)}'`));
   assert.equal(row.finance_billing_day,17,'reusa el dia de emision ya existente del contrato (legacy billing_day), no inventa uno');
   assert.equal(row.billing_day,17);
   const today=q(`select current_date::text`); // America/Lima no difiere de la fecha del contenedor en esta prueba (sin horario que cruce medianoche)
   assert.equal(row.finance_opening_anchor_date,today);
   assert.notEqual(row.finance_reconciled_at,null,'la guarda real finance_guard_fields permitio escribir reconciled_at (mismo dueno que finance_record_payment)');
   assert.equal(row.finance_start_date,today);
   assert.equal(row.finance_billing_modality,null,'la modalidad NUNCA se asume: sigue pendiente a proposito');
   assert.equal(row.finance_grace_days,null);
  });

  await sub('2) queda auditado como bootstrap automatico, distinto de una confirmacion humana, y el motivo explica que falta la modalidad',()=>{
   const rows=JSON.parse(q(`select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from admin_audit_log a where entidad_id='${id(20)}' and accion='installation_billing_bootstrap'`));
   assert.equal(rows.length,1);
   assert.match(rows[0].motivo,/modalidad comercial.*pendiente/i);
  });

  await sub('3) con la modalidad todavia sin confirmar: NO es elegible y NO genera factura sola (distingue configuracion automatica de generacion efectiva)',()=>{
   const preview=JSON.parse(q(asAdmin(`select finance_due_invoice_preview(array['${id(20)}']::uuid[])`)));
   const r=preview.rows.find(x=>x.contractId===id(20));
   assert.equal(r.eligible,false);
   assert.ok(r.warnings.includes('Sin condiciones comerciales confirmadas'));
   assert.ok(!r.warnings.includes('Contrato no conciliado: debe abrirse primero (apertura financiera)'),'NO debe pedir conciliacion aparte: ya quedo conciliado al completar la instalacion');
   const gen=JSON.parse(q(asAdmin(`select finance_generate_due_invoices(gen_random_uuid(),array['${id(20)}']::uuid[],'Intento antes de confirmar modalidad')`)));
   assert.equal(gen.created.length,0);
   assert.equal(gen.skipped[0].reason,'no_elegible');
   const count=q(`select count(*)::int from invoices where contract_id='${id(20)}'`);
   assert.equal(count,'0');
  });

  await sub('4) el administrador confirma la modalidad a mano (camino existente, sin cambios) -- recien ahi el contrato queda elegible, todavia sin facturar (ancla=hoy, nada vencido aun)',()=>{
   q(asAdmin(`select finance_set_billing_terms(gen_random_uuid(),'${id(20)}'::uuid,'adelantado',17,7,'Confirmado por el propietario: adelantado, 7 dias de gracia')`));
   const preview=JSON.parse(q(asAdmin(`select finance_due_invoice_preview(array['${id(20)}']::uuid[])`)));
   const r=preview.rows.find(x=>x.contractId===id(20));
   assert.equal(r.eligible,true);
   assert.equal(r.periods.length,0,'el ancla es hoy: ningun periodo vencido todavia, no debe aparecer nada por facturar');
  });

  await sub('5) un mes despues (simulado): aparece exactamente 1 periodo vencido, con importe/vencimiento correctos segun la modalidad',()=>{
   // Dia de cobro = dia de hoy y ancla = hace exactamente 1 mes, para que el
   // proximo ciclo caiga EXACTO en "hoy" sin importar que dia del mes sea
   // cuando corra esta prueba (nunca asumir que hoy es >= dia 17).
   q(`update service_contracts set finance_billing_day=extract(day from current_date)::int,finance_opening_anchor_date=(current_date-interval '1 month')::date where id='${id(20)}'`);
   const today=q(`select current_date::text`);
   const preview=JSON.parse(q(asAdmin(`select finance_due_invoice_preview(array['${id(20)}']::uuid[])`)));
   const r=preview.rows.find(x=>x.contractId===id(20));
   assert.equal(r.eligible,true);
   assert.equal(r.periods.length,1);
   assert.equal(r.periods[0].periodStart,today);
   assert.equal(Number(r.periods[0].amount),70);
   assert.equal(r.periods[0].dueDate,r.periods[0].periodStart);
   assert.ok(r.periods[0].graceEndDate,'adelantado debe traer fin de prorroga');
  });

  let firstInvoiceId;
  await sub('6) el administrador genera la primera factura real desde "Proximas mensualidades" (mecanismo YA existente, sin modulo nuevo)',()=>{
   const gen=JSON.parse(q(asAdmin(`select finance_generate_due_invoices(gen_random_uuid(),array['${id(20)}']::uuid[],'Primera factura de la Alta, generacion manual admin')`)));
   assert.equal(gen.created.length,1);
   firstInvoiceId=gen.created[0].invoiceId;
   const inv=JSON.parse(q(`select to_jsonb(i) from invoices i where id='${firstInvoiceId}'`));
   assert.equal(Number(inv.amount),70);
   assert.equal(inv.period_start,inv.due_date);
   assert.equal(inv.finance_origin,'operational');
  });

  await sub('7) idempotencia: reintentar la generacion (otro operation_id, como un reintento real tras un corte) NO duplica la factura',()=>{
   const gen=JSON.parse(q(asAdmin(`select finance_generate_due_invoices(gen_random_uuid(),array['${id(20)}']::uuid[],'Reintento tras corte de red')`)));
   assert.equal(gen.created.length,0,'la clave natural (contrato,periodo) ya existe: no crea una segunda');
   const count=q(`select count(*)::int from invoices where contract_id='${id(20)}'`);
   assert.equal(count,'1');
  });

  await sub('8) coincidir con el equivalente del scheduler (finance_generate_due_invoices_system) tampoco duplica -- sin tocar la lista/alcance real del scheduler, solo se prueba que comparte la misma clave natural',()=>{
   const gen=JSON.parse(q(`select finance_generate_due_invoices_system('${id(1)}'::uuid,gen_random_uuid(),array['${id(20)}']::uuid[],'Simulacion del scheduler coincidiendo con el mismo periodo')`));
   assert.equal(gen.created.length,0);
   const count=q(`select count(*)::int from invoices where contract_id='${id(20)}'`);
   assert.equal(count,'1');
  });

  await sub('9) reintentar el cierre de la instalacion (reintento de red/offline-queue) no vuelve a disparar el bootstrap ni toca lo ya confirmado',()=>{
   q(`update installations set points=1 where id='${id(30)}'`); // sigue 'completed', ninguna transicion real
   const row=JSON.parse(q(`select to_jsonb(c) from service_contracts c where id='${id(20)}'`));
   assert.equal(row.finance_billing_modality,'adelantado');
   const rows=q(`select count(*)::int from admin_audit_log where entidad_id='${id(20)}' and accion='installation_billing_bootstrap'`);
   assert.equal(rows,'1','sigue habiendo exactamente 1 bootstrap automatico, no se repite');
  });

  await sub('10) contrato parcialmente configurado (dia ya puesto a mano): se conserva, nunca se pisa con el legacy',()=>{
   q(`update installations set status='completed' where id='${id(31)}'`);
   const row=JSON.parse(q(`select to_jsonb(c) from service_contracts c where id='${id(21)}'`));
   assert.equal(row.finance_billing_day,9,'el dia ya puesto a mano se conserva, no se reemplaza por el legacy (que es 1 por defecto)');
   assert.notEqual(row.finance_opening_anchor_date,null,'el ancla si estaba vacia, se completa igual');
   assert.notEqual(row.finance_reconciled_at,null);
   assert.equal(row.finance_billing_modality,null);
  });

  await sub('11) cortesia: completar su instalacion nunca le aplica nada financiero',()=>{
   q(`update installations set status='completed' where id='${id(32)}'`);
   const row=JSON.parse(q(`select to_jsonb(c) from service_contracts c where id='${id(22)}'`));
   assert.equal(row.is_courtesy,true);
   assert.equal(row.finance_billing_day,null);
   assert.equal(row.finance_opening_anchor_date,null);
   assert.equal(row.finance_reconciled_at,null);
   const rows=q(`select count(*)::int from admin_audit_log where entidad_id='${id(22)}' and accion='installation_billing_bootstrap'`);
   assert.equal(rows,'0');
  });

  await sub('12) contrato YA con condiciones completas en modalidad cumplido: completar la instalacion no toca absolutamente nada',()=>{
   q(`update installations set status='completed' where id='${id(33)}'`);
   const row=JSON.parse(q(`select to_jsonb(c) from service_contracts c where id='${id(23)}'`));
   assert.equal(row.finance_billing_modality,'cumplido');
   assert.equal(row.finance_billing_day,5);
   assert.equal(row.finance_grace_days,0);
   assert.equal(row.finance_opening_anchor_date,'2026-01-01');
   assert.equal(row.finance_start_date,'2026-01-01');
   const rows=q(`select count(*)::int from admin_audit_log where entidad_id='${id(23)}' and accion='installation_billing_bootstrap'`);
   assert.equal(rows,'0','nada que auditar: ningun campo estaba vacio');
  });

  await sub('13) fecha de fin de mes en America/Lima: el motor de ciclos (sin tocar) clampa correctamente un ancla del 31 de enero',()=>{
   const next=q(`select finance_next_cycle_date('2026-01-31'::date,31)::text`);
   assert.equal(next,'2026-02-28','2026 no es bisiesto: el 31 de enero + 1 ciclo cae en el ultimo dia real de febrero, nunca un 31 de febrero inexistente');
  });

  assert.equal(failed,false,'No publicar PASS si fallo un subcaso');
  console.log(JSON.stringify({status:failed?'FAIL':'PASS',cases}));
 }finally{lab.close()}
});
