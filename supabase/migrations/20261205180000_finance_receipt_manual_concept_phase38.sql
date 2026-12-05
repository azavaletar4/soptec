-- Fase 38: el "Concepto" del recibo interno debe ser el motivo que el
-- administrador escribe a mano al registrar el pago ("Motivo", ya existente
-- desde fase 2 — se guarda en invoice_payments.reason), nunca una etiqueta
-- genérica calculada sola ("Anticipo para próximas mensualidades", etc).
-- Pedido real del propietario: "quiero que el concepto mi administrador o
-- yo lo llenemos manualmente". finance_build_receipt() (fase 4) construye
-- receipt_document SIN incluir reason - se agrega aqui, sin tocar el resto
-- del documento. Los recibos YA EMITIDOS antes de esta fase (receipt_number
-- ya asignado, el trigger ni siquiera corre de nuevo para ellos) no tienen
-- este campo - commercialReceipt.ts conserva su etiqueta automática anterior
-- como respaldo solo para esos historicos, nunca para pagos nuevos.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

create or replace function public.finance_build_receipt() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare periods jsonb; balance numeric(14,2); partial boolean; early boolean;
begin
 if old.receipt_number is not null then return new; end if;
 if old.result is null and new.result is not null then
  if new.result->>'paymentId' is distinct from new.id::text or
   (new.result->>'received')::numeric is distinct from new.amount or new.receipt_snapshot is null then
   raise exception 'No se puede emitir una constancia sin pago confirmado';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('invoiceId',s.v->>'id','invoice',s.v->>'invoice',
   'start',s.v->>'start','end',s.v->>'end','amount',s.v->>'amount',
   'applied',(a.amount-a.credit_applied)::text,'balanceAfter',greatest((s.v->>'dueBefore')::numeric-a.amount+a.credit_applied,0)::text)
   order by s.v->>'start',s.v->>'id'),'[]'::jsonb),
   coalesce(bool_or((s.v->>'dueBefore')::numeric>a.amount-a.credit_applied),false),
   coalesce(bool_or((new.received_at at time zone 'America/Lima')::date<(s.v->>'start')::date),false)
  into periods,partial,early
  from jsonb_array_elements(new.receipt_snapshot->'periods')s(v)
  join public.invoice_payment_allocations a on a.payment_id=new.id and a.invoice_id=(s.v->>'id')::uuid
  where a.amount>a.credit_applied;
  select coalesce(sum(amount_due),0) into balance from public.invoices where contract_id=new.contract_id and status<>'cancelled';
  new.receipt_document:=jsonb_build_object('version',1,'business','Comunicaciones Rayco','paymentId',new.id,
   'receivedAt',new.received_at,'amount',new.amount::text,'method',new.method,
   'reference',new.reference,'collectorId',new.created_by,'periods',periods,'reason',new.reason,
   'applied',new.result->>'applied','creditGenerated',new.result->>'credit','contractBalanceAfter',balance::text,
   'kind',case when partial then 'parcial' when early or (new.result->>'credit')::numeric>0 then 'adelantado' else 'completo' end,
   'inAdvance',early,'notice','Constancia interna de pago. No es un comprobante tributario ni electrónico SUNAT.');
 elsif old.receipt_document is not null and old.result->>'promotion' is null and new.result->>'promotion'='3+1' then
  -- La promoción completa la misma operación antes del COMMIT. El cuarto mes
  -- es descuento, no una aplicación monetaria adicional.
  new.receipt_document:=old.receipt_document||jsonb_build_object('promotion',new.receipt_snapshot->'freePeriod',
   'contractBalanceAfter',greatest((old.receipt_document->>'contractBalanceAfter')::numeric-(new.receipt_snapshot->'freePeriod'->>'discount')::numeric,0)::text);
 end if;
 return new;
end $$;

commit;
