-- Fase 13.1 LOCAL. Requiere fases 2-12. No aplicada en producción, no desplegada.
-- Resuelve de forma GENERAL (no un caso particular de un cliente) la
-- limitación real encontrada en Fase 13 con el contrato 001433: la apertura
-- financiera (Fase 12) exigía que el ancla de ciclo nunca fuera futura — una
-- protección correcta contra inventar una cobertura no verificada, pero
-- incompatible con un adelanto real ya pagado (1, 2, 3, 6, 12 meses, o la
-- promoción 3+1) cuya cobertura legítimamente se extiende más allá de hoy.
--
-- Diseño: separa explícitamente los 5 conceptos pedidos por el propietario:
--  - "Fecha real de recepción del dinero" (receivedDate): SIEMPRE verificable,
--    nunca futura — lo único que el administrador declara como un hecho ya
--    ocurrido.
--  - "Período de servicio pagado" y "cobertura pagada hasta"
--    (coverageThroughDate): se deriva matemáticamente de receivedDate +
--    N ciclos de facturación reales del contrato (reutiliza
--    finance_next_cycle_date, fase 7C) — nunca una fecha libre tecleada por
--    el administrador. N se valida contra el ciclo real del contrato
--    (1-12 meses) y, si se marca promo3plus1, debe ser EXACTAMENTE 4.
--  - "Próximo vencimiento" / "fin de prórroga": sin cambios, ya los calcula
--    finance_contract_collection_status a partir del ancla (ahora pudiendo
--    ser futura cuando proviene de un adelanto verificado).
--  - "Saldo a favor todavía no aplicado": sigue siendo exactamente el
--    p_rows[].creditAmount ya existente (fase 12) — nunca se confunde con
--    una cobertura de mensualidad ya pagada.
--
-- Cero tablas nuevas, cero columnas nuevas: toda la trazabilidad adicional
-- (receivedDate/coverageThroughDate/ciclos/promo) queda en el mismo jsonb de
-- auditoría (admin_audit_log/finance_import_items) ya usado desde fase 5/12.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Avanza N ciclos completos desde una fecha real (nunca se expone sin pasar
-- por aquí: es la ÚNICA forma de producir una cobertura futura verificada).
create function public.finance_advance_cycles(p_from date, p_billing_day integer, p_cycles integer) returns date
language plpgsql immutable as $$
declare d date:=p_from;
begin
 if p_billing_day not between 1 and 31 then raise exception 'Día de facturación inválido'; end if;
 if p_cycles is null or p_cycles not between 1 and 12 then raise exception 'Ciclos de adelanto inválidos (1-12)'; end if;
 for i in 1..p_cycles loop d:=public.finance_next_cycle_date(d,p_billing_day); end loop;
 return d;
end $$;

-- Inversa: ¿a cuántos ciclos exactos de p_from corresponde p_through? NULL si
-- no coincide con ningún ciclo real dentro del límite de 12 - nunca se acepta
-- una cobertura que no case exacto (evita redondear o inventar una fecha).
create function public.finance_cycles_between(p_from date, p_billing_day integer, p_through date) returns integer
language plpgsql immutable as $$
declare d date:=p_from; n integer:=0;
begin
 if p_billing_day not between 1 and 31 or p_through<=p_from then return null; end if;
 while n<12 loop
  d:=public.finance_next_cycle_date(d,p_billing_day); n:=n+1;
  if d=p_through then return n; end if;
  if d>p_through then return null; end if;
 end loop;
 return null;
end $$;

-- Reemplaza finance_opening_balance_commit TAL COMO QUEDÓ en fase 12 - único
-- cambio real: cada fila admite ahora, en vez de (o además de) "anchorDate"
-- directo, el par "receivedDate"+"coverageThroughDate" (más "promo3plus1"
-- opcional) para adelantos verificados de 1 a 12 ciclos. El resto del cuerpo
-- (idempotencia, dedup natural, saldo inicial, saldo a favor, auditoría) se
-- preserva exactamente.
create or replace function public.finance_opening_balance_commit(
 p_batch_id uuid, p_label text, p_opening_date date, p_reason text, p_rows jsonb
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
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
   -- Modo adelanto verificado: la cobertura se deriva, nunca se teclea libre.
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
  -- Dedup natural: un contrato solo se abre una vez por tipo, para siempre.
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
end $$;
revoke all on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) from public,anon,service_role;
grant execute on function public.finance_opening_balance_commit(uuid,text,date,text,jsonb) to authenticated;

commit;
