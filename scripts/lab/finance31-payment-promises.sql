-- Fase 31B.1: propuesta de esquema, aplicada SOLO por tests a PostgreSQL local.
-- Justificación: no existe almacenamiento de compromisos de pago en el esquema vigente.
-- No incluir en una publicación sin revisar y autorizar la migración por separado.
begin;
create table public.finance_payment_promises(
 id uuid primary key,
 invoice_id uuid not null references public.invoices(id),
 contract_id uuid not null references public.service_contracts(id),
 promised_date date not null,
 amount numeric(14,2) not null check(amount>0),
 reason text not null check(length(btrim(reason)) between 5 and 500),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 superseded_at timestamptz
);
create unique index finance_payment_promises_active on public.finance_payment_promises(invoice_id) where superseded_at is null;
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
 update public.finance_payment_promises set superseded_at=now() where invoice_id=inv.id and superseded_at is null;
 insert into public.finance_payment_promises(id,invoice_id,contract_id,promised_date,amount,reason,created_by) values(p_operation_id,inv.id,inv.contract_id,p_date,p_amount,btrim(p_reason),actor) returning to_jsonb(finance_payment_promises.*) into result;
 perform public.log_admin_audit('finance_payment_promises','payment_promise',p_operation_id::text,null,jsonb_build_object('payload',jsonb_build_object('contract',inv.contract_id,'invoice',inv.id,'amount',p_amount,'date',p_date),'result',result),p_reason);
 return result;
end $$;
revoke all on function public.finance_save_payment_promise(uuid,uuid,date,numeric,text) from public,anon,service_role;
grant execute on function public.finance_save_payment_promise(uuid,uuid,date,numeric,text) to authenticated;
commit;
