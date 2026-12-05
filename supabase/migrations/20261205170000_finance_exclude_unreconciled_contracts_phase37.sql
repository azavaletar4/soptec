-- Fase 37: Cobranza por PON y el resumen de Inicio solo deben mostrar
-- contratos ya incorporados a Facturacion - nunca un contrato recien
-- creado que todavia no se instala (Alta sin completar, cero pagos).
-- Pedido real del propietario: "recien se pasa a ese modulo [Facturacion]
-- cuando se liquida una orden o cuando se registra el primer pago" - ese
-- criterio YA EXISTE en el esquema (finance_reconciled_at, fase 2: lo pone
-- en not null el cierre de una Alta via finance_autoset_billing_on_install_completion,
-- el primer pago via finance_record_payment, o la incorporacion manual via
-- "Apertura financiera real"/Conciliar Excel) y ya lo respetan
-- finance_generate_due_invoices/finance_due_invoice_preview/finance_record_payment,
-- pero finance_pon_matrix y finance_collection_summary nunca lo exigian -
-- contaban CUALQUIER contrato con status active/suspended, aunque nunca se
-- hubiera instalado ni cobrado nada. Caso real: Ivan Aguilar Saldaña,
-- Miguel Diaz Paredes, Pedro Luis Gonzales, Rubens Aguilera Rodríguez
-- (CTR-2026-00844/00843/00842/00841) aparecian en "Cobranza por PON" sin
-- haberse instalado todavia. La pantalla "Conciliar Excel" (apertura
-- financiera real) SIGUE mostrando contratos sin reconciliar a proposito
-- -ese es su trabajo, encontrarlos para incorporarlos- esta fase no la toca.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create or replace function public.finance_pon_matrix(p_zone uuid,p_year integer,p_page integer default 1,p_search text default '',p_state text default '') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(); start_at date; end_at date; today date; answer jsonb;
begin
 if p_year is null or p_year not between 2020 and 2100 or p_page is null or p_page not between 1 and 100000 or length(coalesce(p_search,''))>100 or coalesce(p_state,'') not in ('','pagado','parcial','vencido','pendiente','adelantado','exonerado','sin_facturacion') then raise exception 'Seleccione un año y filtros válidos'; end if;
 start_at:=make_date(p_year,1,1);end_at:=make_date(p_year+1,1,1);
 today:=(now() at time zone 'America/Lima')::date;
 with base as materialized(
  select c.id,c.client_id,c.contract_number,c.client_code,c.service_type,c.monthly_fee,c.status,pl.name plan,
   c.finance_billing_modality,c.finance_billing_day,c.finance_grace_days,c.billing_day legacy_billing_day,c.debt_hold_status::text debt_hold_status,
   c.is_courtesy,c.courtesy_reason,c.finance_opening_anchor_date,c.zone_id,z.name zone_name,
   cl.first_name||' '||cl.last_name customer
  from public.service_contracts c join public.clients cl on cl.id=c.client_id left join public.plans pl on pl.id=c.plan_id left join public.zones z on z.id=c.zone_id
  where c.finance_reconciled_at is not null and (p_zone is null or c.zone_id=p_zone) and (coalesce(p_search,'')='' or position(lower(p_search) in lower(coalesce(c.contract_number,'')||' '||coalesce(c.client_code,'')||' '||cl.first_name||' '||cl.last_name||' '||coalesce(cl.document_number,'')))>0)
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
  select b.id,b.client_id,b.customer,b.contract_number,b.client_code,b.service_type,b.plan,b.monthly_fee,b.status,b.zone_id,b.zone_name,
   'sin_verificar'::text technical_state,jsonb_agg(c.cell order by c.month) months,sum(c.issued) billed,sum(c.paid) paid,sum(c.due) due,
   b.finance_billing_modality as billing_modality,b.finance_billing_day as billing_day,b.finance_grace_days as grace_days,b.legacy_billing_day,b.debt_hold_status,
   b.is_courtesy,b.courtesy_reason,b.finance_opening_anchor_date,
   greatest(lp.last_date,b.finance_opening_anchor_date) last_payment_date,
   public.finance_contract_collection_status(b.finance_billing_modality,b.finance_billing_day,b.finance_grace_days,greatest(lp.last_date,b.finance_opening_anchor_date),today,false,b.is_courtesy) collection
  from base b join cells c on c.id=b.id left join last_payment lp on lp.contract_id=b.id
  group by b.id,b.client_id,b.customer,b.contract_number,b.client_code,b.service_type,b.plan,b.monthly_fee,b.status,b.zone_id,b.zone_name,b.finance_billing_modality,b.finance_billing_day,b.finance_grace_days,b.legacy_billing_day,b.debt_hold_status,b.is_courtesy,b.courtesy_reason,b.finance_opening_anchor_date,lp.last_date
  having coalesce(p_state,'')='' or bool_or(case when p_state='vencido' then (c.cell->>'overdue')::boolean else c.cell->>'state'=p_state end)
 ), cash_events as materialized(
  select p.id,p.amount,p.received_at at time zone 'America/Lima' occurred from public.invoice_payments p join grouped g on g.id=p.contract_id where (p_zone is null or p.zone_id=p_zone)
  union all select p.id,-p.amount,p.reversed_at at time zone 'America/Lima' from public.invoice_payments p join grouped g on g.id=p.contract_id where (p_zone is null or p.zone_id=p_zone) and p.reversed_at is not null
 )
 select jsonb_build_object('year',p_year,'zoneId',p_zone,'page',p_page,'pageSize',25,'total',(select count(*) from grouped),
  'rows',coalesce((select jsonb_agg(to_jsonb(x)-'billed'-'paid'-'due') from(select * from grouped order by customer,id limit 25 offset(p_page-1)*25)x),'[]'::jsonb),
  'totals',jsonb_build_object('billed',coalesce((select sum(billed) from grouped),0),'paid',coalesce((select sum(paid) from grouped),0),'due',coalesce((select sum(due) from grouped),0),
   'received',coalesce((select sum(amount) from cash_events where occurred>=start_at and occurred<end_at),0)),
  'monthlyTotals',coalesce((select jsonb_agg(x order by month) from(select c.month,sum(c.amount) amount,sum(c.paid) paid,sum(c.due) due from cells c join grouped g on g.id=c.id group by c.month)x),'[]'::jsonb),
  'basis','Mensualidad por inicio de período; saldos actuales. Dinero por fecha de recepción/reverso; zona congelada en pago. collection=indicador informativo de modalidad/vencimiento (fase 7C), nunca ejecuta cortes. legacy_billing_day=dia de emision ya existente (fase 2/119), solo sugerido, nunca confirmado (fase 8). is_courtesy=servicio gratuito confirmado (fase 47/10). finance_opening_anchor_date=ancla de apertura real (fase 12), nunca dinero recibido. p_zone null = todas las zonas, incluidos contratos sin PON/zona asignada (fase 36). Solo contratos ya incorporados (finance_reconciled_at no nulo: Alta completada, primer pago o apertura financiera real) - un contrato recien creado sin instalar nunca aparece aqui (fase 37); usa "Conciliar Excel" para encontrar e incorporar los que faltan.') into answer;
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
  where c.finance_reconciled_at is not null and c.status::text in ('active','suspended') and (p_zone is null or c.zone_id=p_zone)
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
  'basis','Proyección por modalidad/ciclo comercial confirmado (fase 7C) sobre la mensualidad vigente — no es saldo facturado real. "Sin configurar" nunca se cuenta como al día ni como vencido. "Cortesía" nunca cuenta como deuda. El ancla de apertura (fase 12) nunca es dinero recibido. Solo contratos ya incorporados a Facturación (finance_reconciled_at no nulo) - uno recién creado sin instalar ni cobrar nunca se cuenta aquí (fase 37).') into answer;
 return answer;
end $$;
revoke all on function public.finance_collection_summary(uuid) from public,anon,service_role;
grant execute on function public.finance_collection_summary(uuid) to authenticated;

commit;
