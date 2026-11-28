-- Fase 31B.1/32 LOCAL. Requiere fases 2-10. No aplicada en producción ni
-- habilitada en la interfaz pública todavía (bloque 2, Fase 32: "No habilitar
-- todavía esta funcionalidad en producción").
--
-- Promueve a migración real el esquema propuesto en
-- scripts/lab/finance31-payment-promises.sql (hasta ahora solo aplicado por
-- pruebas aisladas) y lo completa con lo que Fase 32 exige: estado e
-- historial completos (vigente/cumplido/incumplido se derivan en lectura de
-- datos reales — nunca se almacenan ni se transicionan por un job, no hay
-- scheduler para esto) y cancelación explícita auditada, además de
-- "modificación" (ya cubierta: guardar un nuevo compromiso para la misma
-- factura reemplaza al anterior conservando su historial via superseded_at).
--
-- Un compromiso vigente NUNCA elimina deuda ni modifica el día de
-- facturación — solo se consulta para proteger contra cortes indebidos
-- (ver server/src/services/debtHoldEligibility.ts, bloque 6). Los cortes
-- reales siguen deshabilitados por completo (debtHoldService.ts,
-- FINANCE_TECHNICAL_BLOCK) — esta fase no cambia eso.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create table public.finance_payment_promises(
 id uuid primary key,
 invoice_id uuid not null references public.invoices(id),
 contract_id uuid not null references public.service_contracts(id),
 promised_date date not null,
 amount numeric(14,2) not null check(amount>0),
 reason text not null check(length(btrim(reason)) between 5 and 500),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 superseded_at timestamptz,
 cancelled_at timestamptz,
 cancelled_by uuid references public.profiles(id),
 cancel_reason text check(cancel_reason is null or length(btrim(cancel_reason)) between 5 and 500),
 check((cancelled_at is null)=(cancelled_by is null) and (cancelled_at is null)=(cancel_reason is null))
);
comment on table public.finance_payment_promises is 'Fase 32: compromisos de pago. "Vigente" = superseded_at y cancelled_at ambos null. Cumplimiento/incumplimiento se calculan en lectura (finance_payment_promises_for_contract), nunca se almacenan - evita cualquier automatización/scheduler para esto.';
create unique index finance_payment_promises_active on public.finance_payment_promises(invoice_id) where superseded_at is null and cancelled_at is null;
create index finance_payment_promises_contract on public.finance_payment_promises(contract_id);
alter table public.finance_payment_promises enable row level security;
create policy finance_payment_promises_read on public.finance_payment_promises for select to authenticated using(public.current_user_role()::text in ('SUPERADMIN','ADMIN','FACTURACION'));
revoke all on public.finance_payment_promises from public,anon,authenticated,service_role;
grant select on public.finance_payment_promises to authenticated;

create function public.finance_save_payment_promise(p_operation_id uuid,p_invoice_id uuid,p_date date,p_amount numeric,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor();inv public.invoices%rowtype;previous public.finance_payment_promises%rowtype;result jsonb;
begin
 if p_operation_id is null or p_invoice_id is null or p_date is null or p_date<(now() at time zone 'America/Lima')::date or p_date>(now() at time zone 'America/Lima')::date+365 or p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_amount::text in ('NaN','Infinity','-Infinity') or length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Compromiso inválido: revisa fecha, importe y motivo';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
 select * into previous from public.finance_payment_promises where id=p_operation_id;
 if found then
  if (previous.invoice_id,previous.promised_date,previous.amount,previous.reason,previous.created_by) is distinct from (p_invoice_id,p_date,p_amount,btrim(p_reason),actor) then raise exception 'La operación ya tiene otro contenido' using errcode='23505';end if;
  return to_jsonb(previous);
 end if;
 select * into inv from public.invoices where id=p_invoice_id for update;
 if not found or not inv.finance_reconciled or inv.status::text<>'pending' or inv.amount_due<=0 or p_amount>inv.amount_due then raise exception 'Selecciona una mensualidad pendiente conciliada y un importe hasta su saldo';end if;
 if not exists(select 1 from public.service_contracts where id=inv.contract_id and finance_reconciled_at is not null and not coalesce(is_courtesy,false)) then raise exception 'Contrato no habilitado para compromiso';end if;
 update public.finance_payment_promises set superseded_at=now() where invoice_id=inv.id and superseded_at is null and cancelled_at is null;
 insert into public.finance_payment_promises(id,invoice_id,contract_id,promised_date,amount,reason,created_by) values(p_operation_id,inv.id,inv.contract_id,p_date,p_amount,btrim(p_reason),actor) returning to_jsonb(finance_payment_promises.*) into result;
 perform public.log_admin_audit('finance_payment_promises','payment_promise',p_operation_id::text,null,jsonb_build_object('payload',jsonb_build_object('contract',inv.contract_id,'invoice',inv.id,'amount',p_amount,'date',p_date),'result',result),p_reason);
 return result;
end $$;
revoke all on function public.finance_save_payment_promise(uuid,uuid,date,numeric,text) from public,anon,service_role;
grant execute on function public.finance_save_payment_promise(uuid,uuid,date,numeric,text) to authenticated;

-- Cancelación explícita (distinta de "modificar": reemplazar con otro
-- compromiso via finance_save_payment_promise ya conserva el historial).
-- Solo puede cancelarse un compromiso vigente; idempotente por operation_id
-- igual que el resto de RPCs financieras de esta fase.
create function public.finance_cancel_payment_promise(p_operation_id uuid,p_promise_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor();row public.finance_payment_promises%rowtype;previous record;result jsonb;
begin
 if p_operation_id is null or p_promise_id is null or length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'Operación, compromiso o motivo inválidos';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,1));
 select l.actor_id,l.nuevo into previous from public.admin_audit_log l where l.tabla='finance_payment_promises' and l.accion='cancel_payment_promise' and l.entidad_id=p_operation_id::text;
 if found then
  if previous.actor_id<>actor or previous.nuevo->'payload'->>'promise'<>p_promise_id::text then raise exception 'Clave usada por otra cancelación'; end if;
  return previous.nuevo->'result';
 end if;
 select * into row from public.finance_payment_promises where id=p_promise_id for update;
 if not found or row.superseded_at is not null or row.cancelled_at is not null then raise exception 'El compromiso ya no está vigente';end if;
 update public.finance_payment_promises set cancelled_at=now(),cancelled_by=actor,cancel_reason=btrim(p_reason) where id=p_promise_id returning to_jsonb(finance_payment_promises.*) into result;
 perform public.log_admin_audit('finance_payment_promises','cancel_payment_promise',p_operation_id::text,to_jsonb(row),jsonb_build_object('payload',jsonb_build_object('promise',p_promise_id),'result',result),p_reason);
 return result;
end $$;
revoke all on function public.finance_cancel_payment_promise(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.finance_cancel_payment_promise(uuid,uuid,text) to authenticated;

-- Historial con estado derivado (lectura pura, nunca almacenada):
-- vigente_pendiente (aún no vence ni se pagó), vigente_cumplido (saldo de la
-- factura ya en cero), vigente_incumplido (venció la fecha comprometida y la
-- factura sigue con saldo), reemplazado (superseded_at) y cancelado
-- (cancelled_at). "Cumplido" se basa en el saldo REAL de la factura
-- (amount_due), nunca en una fecha de pago supuesta.
create function public.finance_payment_promises_for_contract(p_contract_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.finance_require_actor(false); today date; answer jsonb;
begin
 today:=(now() at time zone 'America/Lima')::date;
 select coalesce(jsonb_agg(x order by x.created_at desc) ,'[]'::jsonb) into answer from(
  select p.*,i.amount_due invoice_amount_due,i.due_date invoice_due_date,
   case when p.cancelled_at is not null then 'cancelado'
    when p.superseded_at is not null then 'reemplazado'
    when i.amount_due<=0 then 'vigente_cumplido'
    when today>p.promised_date then 'vigente_incumplido'
    else 'vigente_pendiente' end state
  from public.finance_payment_promises p join public.invoices i on i.id=p.invoice_id
  where p.contract_id=p_contract_id
 )x;
 return answer;
end $$;
revoke all on function public.finance_payment_promises_for_contract(uuid) from public,anon,service_role;
grant execute on function public.finance_payment_promises_for_contract(uuid) to authenticated;

commit;
