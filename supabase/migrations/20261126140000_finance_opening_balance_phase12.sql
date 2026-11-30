-- Fase 12 LOCAL. Requiere fases 2-10. No aplicada en producción, no desplegada.
-- Pedido real del propietario (fase 11B): un mecanismo de apertura financiera
-- real, reutilizable para cualquier PON (no exclusivo de AR), integrado al
-- asistente existente de "Conciliar Excel" (FinanceReconciliation.vue).
--
-- DELIBERADAMENTE NO TOCA finance_import_lab_enabled() NI finance_import_commit():
-- ese mecanismo (fase 5) sigue siendo exclusivo del laboratorio sintético, tal
-- como se diseñó. Esta fase construye una vía SEPARADA y propia para
-- producción, reutilizando las mismas tablas (finance_import_batches/items,
-- client_credit_movements, invoices con finance_origin='opening_balance') y el
-- mismo patrón de auditoría/idempotencia/transacción ya probado, sin ninguna
-- tabla nueva.
--
-- Problema real resuelto: tras fase 11B (condiciones comerciales confirmadas
-- para los 11 de AR), el bucket de cobranza de TODOS ellos sigue en
-- 'sin_configurar' porque finance_contract_collection_status necesita un
-- "ultimo pago" para anclar el ciclo, y la tabla invoice_payments esta vacia
-- en produccion (el historial vive en Excel, nunca se registro en
-- SmartRayco). Se agrega una columna "ancla" de solo este proposito - NUNCA
-- un pago de caja, nunca aparece en invoice_payments ni en ningun agregado de
-- recaudacion (finance_dashboard.received/receivedToday/receivedMonth no la
-- tocan en absoluto, por construccion).
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

alter table public.service_contracts add column finance_opening_anchor_date date;
comment on column public.service_contracts.finance_opening_anchor_date is
 'Fase 12: ultimo periodo realmente cubierto segun el Excel historico, usado UNICAMENTE para anclar el ciclo comercial (proximo vencimiento/prorroga) cuando nunca hubo un pago real registrado en SmartRayco. NUNCA es dinero recibido: no genera fila en invoice_payments, no se suma en finance_dashboard.received/receivedToday/receivedMonth. Se confirma una sola vez vía finance_opening_balance_commit; corregirla requiere finance_correct_opening_anchor (auditado).';

-- Extiende finance_pon_matrix TAL COMO QUEDO tras fase 10 - unico cambio:
-- el "ultimo pago" usado para el ciclo comercial toma el MAS RECIENTE entre
-- el pago real (invoice_payments) y el ancla de apertura (greatest ignora
-- NULL salvo que ambos lo sean) - un pago real siempre gana sobre el ancla
-- historica si es mas nuevo. El resto del cuerpo se preserva exactamente.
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

-- Extiende finance_collection_summary TAL COMO QUEDO tras fase 10 - mismo
-- cambio: last_payment combina pago real + ancla de apertura.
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

-- Vista previa de apertura financiera real: SOLO LECTURA, sin escribir nada.
-- Para cada contrato propuesto, devuelve su estado actual (condiciones
-- comerciales, si ya tiene apertura, si es cortesia) y lo que resultaria con
-- el ancla/saldo propuestos - para que el administrador revise antes de
-- confirmar. Reutilizable para cualquier PON: recibe contratos explicitos o
-- toda una zona.
create function public.finance_opening_balance_preview(p_zone uuid default null, p_contract_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); today date; answer jsonb;
begin
 if p_zone is null and (p_contract_ids is null or cardinality(p_contract_ids)=0) then raise exception 'Selecciona una PON o al menos un contrato'; end if;
 if p_contract_ids is not null and cardinality(p_contract_ids)>200 then raise exception 'Máximo 200 contratos por vista previa'; end if;
 today:=(now() at time zone 'America/Lima')::date;
 with base as materialized(
  select c.id,c.client_id,c.contract_number,c.client_code,c.service_type,c.monthly_fee,c.status,
   c.finance_billing_modality,c.finance_billing_day,c.finance_grace_days,c.is_courtesy,c.finance_opening_anchor_date,
   cl.first_name||' '||cl.last_name customer
  from public.service_contracts c join public.clients cl on cl.id=c.client_id
  where c.status::text in ('active','suspended') and (
   (p_zone is not null and c.zone_id=p_zone) or (p_contract_ids is not null and c.id=any(p_contract_ids))
  )
 ), last_payment as materialized(
  select p.contract_id,max((p.received_at at time zone 'America/Lima')::date) last_date
  from public.invoice_payments p join base b on b.id=p.contract_id where p.reversed_at is null group by p.contract_id
 )
 select jsonb_build_object('asOf',today,'contractsCount',(select count(*) from base),
  'rows',coalesce((select jsonb_agg(jsonb_build_object(
   'contractId',b.id,'contractNumber',b.contract_number,'clientCode',b.client_code,'customer',b.customer,
   'monthlyFee',b.monthly_fee,'billingModality',b.finance_billing_modality,'billingDay',b.finance_billing_day,'graceDays',b.finance_grace_days,
   'isCourtesy',b.is_courtesy,
   'billingTermsConfirmed',b.finance_billing_modality is not null,
   'alreadyAnchored',b.finance_opening_anchor_date is not null,
   'existingAnchorDate',b.finance_opening_anchor_date,
   'hasRealPayment',lp.last_date is not null,
   'alreadyOpened',exists(select 1 from public.invoices i where i.contract_id=b.id and i.finance_origin='opening_balance'),
   'warnings',(select coalesce(jsonb_agg(w),'[]'::jsonb) from unnest(array_remove(array[
     case when b.finance_billing_modality is null then 'Sin condiciones comerciales confirmadas - confirmar primero en Cobranzas' end,
     case when b.is_courtesy then 'Servicio de cortesía: no necesita apertura financiera' end,
     case when b.finance_opening_anchor_date is not null then 'Ya tiene un ancla de apertura confirmada - usar corrección auditada para cambiarla' end,
     case when exists(select 1 from public.invoices i where i.contract_id=b.id and i.finance_origin='opening_balance') then 'Ya tiene un saldo inicial registrado' end
    ],null)) w)
  ) order by b.customer,b.id) from base b left join last_payment lp on lp.contract_id=b.id),'[]'::jsonb)
 ) into answer;
 return answer;
end $$;
revoke all on function public.finance_opening_balance_preview(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.finance_opening_balance_preview(uuid,uuid[]) to authenticated;

-- Confirmar apertura financiera real: transaccional (una sola funcion),
-- idempotente (p_batch_id), auditada. Reutiliza finance_import_batches/items
-- (fase 5) solo como bitacora/deduplicacion - NUNCA llama ni depende de
-- finance_import_commit/finance_import_lab_enabled. Cada contrato solo puede
-- abrirse UNA vez (event_key natural = contrato+tipo); una apertura ya hecha
-- se rechaza explicitamente, nunca se sobrescribe aqui (ver
-- finance_correct_opening_anchor para corregir con auditoria).
create function public.finance_opening_balance_commit(
 p_batch_id uuid, p_label text, p_opening_date date, p_reason text, p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(true); prior public.finance_import_batches%rowtype; v_payload jsonb; r jsonb;
 c public.service_contracts%rowtype; v_anchor date; v_debt numeric(14,2); v_credit numeric(14,2); v_due date;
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
  v_anchor:=nullif(r->>'anchorDate','')::date; v_debt:=coalesce(nullif(r->>'debtAmount','')::numeric,0); v_credit:=coalesce(nullif(r->>'creditAmount','')::numeric,0);
  v_due:=nullif(r->>'debtDueDate','')::date; row_reason:=coalesce(nullif(btrim(r->>'rowReason'),''),p_reason);
  if length(row_reason) not between 10 and 500 then raise exception 'Motivo de fila inválido (contrato %)',r->>'contractId'; end if;
  if v_anchor is null then raise exception 'Fecha ancla requerida (contrato %)',r->>'contractId'; end if;
  if v_anchor>(now() at time zone 'America/Lima')::date then raise exception 'La fecha ancla no puede ser futura (contrato %)',r->>'contractId'; end if;
  if v_debt<0 or v_credit<0 then raise exception 'Importes negativos no admitidos (contrato %)',r->>'contractId'; end if;
  if v_debt>0 and v_due is null then raise exception 'Vencimiento requerido cuando hay deuda inicial (contrato %)',r->>'contractId'; end if;
  select * into c from public.service_contracts where id=(r->>'contractId')::uuid and status::text in ('active','suspended') for update;
  if not found then raise exception 'Contrato % no elegible (inactivo o inexistente)',r->>'contractId'; end if;
  if c.is_courtesy then raise exception 'Contrato % es cortesía: no necesita apertura financiera',c.contract_number; end if;
  if c.finance_billing_modality is null then raise exception 'Contrato %: confirma condiciones comerciales antes de abrir saldo',c.contract_number; end if;
  if c.finance_opening_anchor_date is not null then raise exception 'Contrato % ya tiene un ancla de apertura - usar la corrección auditada para cambiarla',c.contract_number; end if;
  -- Dedup natural: un contrato solo se abre una vez por tipo, para siempre.
  key:=md5('opening_v2:'||c.id::text||':anchor');
  select * into item from public.finance_import_items where event_key=key;
  if found then result:=result||jsonb_build_array(jsonb_build_object('contractId',c.id,'state','already_opened'));continue;end if;
  update public.service_contracts set finance_opening_anchor_date=v_anchor where id=c.id;
  insert into public.finance_import_items(batch_id,event_key,source_key,contract_id,kind,result) values(p_batch_id,key,c.contract_number,c.id,'opening_anchor',jsonb_build_object('anchorDate',v_anchor));
  perform public.log_admin_audit('service_contracts','opening_anchor',c.id::text,jsonb_build_object('anchorDate',null),jsonb_build_object('anchorDate',v_anchor,'batch',p_batch_id),row_reason);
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
  result:=result||jsonb_build_array(jsonb_build_object('contractId',c.id,'state','opened','anchorDate',v_anchor,'invoiceId',invoice_id,'creditMovementId',movement_id));
 end loop;
 v_payload:=jsonb_build_object('batchId',p_batch_id,'rows',result);
 update public.finance_import_batches set result=v_payload where id=p_batch_id;
 perform public.log_admin_audit('finance_import_batches','opening_balance_committed',p_batch_id::text,null,jsonb_build_object('count',jsonb_array_length(p_rows)),p_reason);
 return v_payload;
end $$;
revoke all on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) from public,anon,service_role;
grant execute on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) to authenticated;

-- Corrección auditada de un ancla ya confirmada - unica via para cambiarla
-- una vez fijada (nunca se sobrescribe silenciosamente desde el commit de
-- arriba). Solo SUPERADMIN, con motivo obligatorio y valor anterior/nuevo
-- registrado.
create function public.finance_correct_opening_anchor(
 p_operation_id uuid, p_contract_id uuid, p_new_anchor_date date, p_reason text
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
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
end $$;
revoke all on function public.finance_correct_opening_anchor(uuid,uuid,date,text) from public,anon,service_role;
grant execute on function public.finance_correct_opening_anchor(uuid,uuid,date,text) to authenticated;

-- Extiende finance_history TAL COMO QUEDO tras fase 10 - agrega
-- opening_anchor/opening_anchor_correction al mismo filtro de auditoria.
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

commit;
