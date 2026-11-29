import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const as=(sql,n=1)=>`set role authenticated;set request.jwt.claim.sub='${id(n)}';${sql}`;

// Fase 32C: valida en Postgres real (laboratorio aislado, datos sintéticos)
// las 8 RPC financieras recuperadas de producción (hallazgo de Fase 32B)
// más las 3 dependencias directas con el mismo patrón
// (finance_record_payment_mixed, finance_generate_due_invoices_system,
// finance_cycles_between) y finance_last_covered_period (dependencia
// faltante descubierta en esta fase). Nunca se inventa comportamiento: el
// texto de cada función es el capturado de Supabase de producción el
// 2026-11-29 (ver supabase/migrations/20261203090000_finance_recovered_rpcs_phase32c.sql).
test('Fase 32C: RPC financieras recuperadas de producción funcionan en laboratorio real',{timeout:120000},async t=>{
 const lab=await createFinanceLab({phase4:true,phase5:true,database:'finance_recovered_rpcs_lab'});const q=lab.q;
 const sub=(name,fn)=>t.test(name,fn);
 try{
  // Columnas preexistentes en producción desde fases anteriores a este
  // historial de migraciones (billing_day: Fase 2; is_courtesy: Fase 47) -
  // el fixture sintético del laboratorio no las trae, igual que ya hacían
  // financeReceiptBalance/finance31Promises para sus propias columnas.
  q(`alter table service_contracts add column billing_day integer default 1;
   alter table service_contracts add column is_courtesy boolean not null default false;
   alter table service_contracts add column finance_billing_modality text check (finance_billing_modality in ('adelantado','cumplido'));
   alter table service_contracts add column finance_billing_day integer check (finance_billing_day between 1 and 31);
   alter table service_contracts add column finance_grace_days integer check (finance_grace_days >= 0);`);
  // finance_next_cycle_date: definición exacta de Fase 7C (20261125090000),
  // cherry-picked sin cargar ese archivo completo (arrastraría finance_pon_matrix/
  // finance_history y columnas de fases 6/8/9/10 no necesarias para esta prueba).
  q(`create or replace function public.finance_next_cycle_date(p_from date, p_billing_day integer) returns date
   language sql immutable as $$
    select least(
      (date_trunc('month', p_from) + interval '1 month' * 1)::date + (p_billing_day - 1),
      (date_trunc('month', p_from) + interval '2 month')::date - interval '1 day'
    )::date
   $$;`);
  q(read('../../supabase/migrations/20261203090000_finance_recovered_rpcs_phase32c.sql'));

  q(`insert into profiles(id,role,active,full_name) values
    ('${id(1)}','SUPERADMIN',true,'Super Admin'),
    ('${id(2)}','ADMIN',true,'Admin Cobranzas'),
    ('${id(3)}','FACTURACION',true,'Facturacion'),
    ('${id(4)}','TECNICO_RED',true,'Tecnico');
   insert into zones values('${id(30)}','PON-32C');
   insert into clients(id,first_name,last_name) values
    ('${id(10)}','Elegible','Prueba'),('${id(11)}','Cortesia','Prueba'),
    ('${id(12)}','Suspendido','Prueba'),('${id(13)}','SinTerminos','Prueba'),
    ('${id(14)}','Apertura','Prueba');
   insert into service_contracts(id,client_id,zone_id,contract_number,client_code,monthly_fee,status,finance_billing_modality,finance_billing_day,finance_grace_days,finance_reconciled_at,finance_start_date,finance_opening_anchor_date,is_courtesy) values
    ('${id(20)}','${id(10)}','${id(30)}','CTR-32C-1','C1',80,'active','cumplido',5,0,current_date-interval '90 days',current_date-interval '90 days',current_date-interval '90 days',false),
    ('${id(21)}','${id(11)}','${id(30)}','CTR-32C-2','C2',0,'active',null,null,null,null,null,null,true),
    ('${id(22)}','${id(12)}','${id(30)}','CTR-32C-3','C3',80,'suspended','cumplido',5,0,current_date-interval '90 days',current_date-interval '90 days',current_date-interval '90 days',false),
    ('${id(23)}','${id(13)}','${id(30)}','CTR-32C-4','C4',80,'active',null,null,null,null,null,null,false),
    ('${id(24)}','${id(14)}','${id(30)}','CTR-32C-5','C5',80,'active','cumplido',5,0,null,null,null,false);`);

  await sub('finance_due_invoice_preview: exige PON o contratos, separa elegibles de no elegibles con motivo explícito',()=>{
   assert.throws(()=>q(as(`select finance_due_invoice_preview()`)));
   const r=JSON.parse(q(as(`select finance_due_invoice_preview(null,12,'${id(30)}')`)));
   const byId=Object.fromEntries(r.rows.map(x=>[x.contractId,x]));
   assert.equal(byId[id(20)].eligible,true);
   assert.ok(byId[id(20)].periods.length>0);
   assert.equal(byId[id(21)].eligible,false);
   assert.ok(byId[id(21)].warnings.some(w=>w.includes('Cortesía')));
   assert.equal(byId[id(22)].eligible,false);
   assert.ok(byId[id(22)].warnings.some(w=>w.includes('Suspendido')));
   assert.equal(byId[id(23)].eligible,false);
   assert.ok(byId[id(23)].warnings.some(w=>w.includes('condiciones comerciales')));
  });

  await sub('finance_generate_due_invoices: genera solo lo elegible, nunca duplica y es idempotente por operación',()=>{
   const gen=(op,ids)=>as(`select finance_generate_due_invoices('${id(op)}','{${ids.join(',')}}'::uuid[],'Generación de prueba Fase 32C',12)`,2);
   const before=Number(q(`select count(*) from invoices where contract_id='${id(20)}'`));
   const r1=JSON.parse(q(gen(500,[id(20),id(21),id(22),id(23)])));
   assert.ok(r1.created.length>0,'debe crear al menos un período vencido para el contrato elegible');
   assert.ok(r1.skipped.some(s=>s.contractId===id(21)),'cortesía debe quedar en skipped');
   assert.ok(r1.skipped.some(s=>s.contractId===id(22)),'suspendido debe quedar en skipped');
   assert.ok(r1.skipped.some(s=>s.contractId===id(23)),'sin condiciones comerciales debe quedar en skipped');
   const afterFirst=Number(q(`select count(*) from invoices where contract_id='${id(20)}'`));
   assert.ok(afterFirst>before);
   // Reintento con el MISMO operation_id y el mismo payload: devuelve el resultado
   // cacheado, no vuelve a insertar nada (prevención de duplicidad real, no solo declarada).
   q(gen(500,[id(20),id(21),id(22),id(23)]));
   assert.equal(Number(q(`select count(*) from invoices where contract_id='${id(20)}'`)),afterFirst);
   // Mismo operation_id con OTRO payload: rechazado, nunca se ejecuta con datos distintos.
   assert.throws(()=>q(gen(500,[id(20)])));
   // Nueva operación sobre el mismo contrato: el período ya facturado se omite (no se duplica la factura).
   const r2=JSON.parse(q(gen(501,[id(20)])));
   assert.equal(r2.created.length,0,'el período ya generado no debe repetirse en una operación nueva');
   assert.equal(Number(q(`select count(*) from invoices where contract_id='${id(20)}'`)),afterFirst);
  });

  await sub('finance_generate_due_invoices: solo operador financiero activo (ADMIN/SUPERADMIN, nunca TECNICO_RED)',()=>{
   assert.throws(()=>q(as(`select finance_generate_due_invoices('${id(502)}','{${id(20)}}'::uuid[],'Rol ajeno',12)`,4)));
  });

  await sub('finance_generate_due_invoices_system: exige un actor de sistema ADMIN/SUPERADMIN activo real, nunca se asume',()=>{
   assert.throws(()=>q(`select finance_generate_due_invoices_system('${id(999)}','${id(503)}','{${id(20)}}'::uuid[],'Actor inexistente',12)`),/inválido|inactivo/);
   assert.throws(()=>q(`select finance_generate_due_invoices_system('${id(4)}','${id(503)}','{${id(20)}}'::uuid[],'Rol no financiero',12)`));
   const r=JSON.parse(q(`select finance_generate_due_invoices_system('${id(1)}','${id(504)}','{${id(20)}}'::uuid[],'Generación automática del scheduler (prueba)',12)`));
   assert.ok(Array.isArray(r.created));
  });

  await sub('finance_opening_balance_preview/commit: ancla de apertura real, 3+1 exige exactamente 4 ciclos, nunca duplica apertura',()=>{
   assert.throws(()=>q(as('select finance_opening_balance_preview()')));
   const prev=JSON.parse(q(as(`select finance_opening_balance_preview(null,'{${id(24)}}'::uuid[])`)));
   assert.equal(prev.rows[0].alreadyAnchored,false);

   const dates=JSON.parse(q(`select jsonb_build_object(
    'received',(current_date-interval '150 days')::date,
    'cycle3',(date_trunc('month',(current_date-interval '150 days')::date)+interval '3 months'+interval '4 days')::date,
    'cycle4',(date_trunc('month',(current_date-interval '150 days')::date)+interval '4 months'+interval '4 days')::date
   )::text`));
   const {received,cycle3,cycle4}=dates;
   // 3 ciclos reales (cumplido, día 5): no corresponde a una promo 3+1 (exige 4).
   const commitBad=(batch,coverage)=>as(`select finance_opening_balance_commit('${id(batch)}','Lote 32C','${received}'::date,'Apertura con cobertura pagada real del cliente','${JSON.stringify([{contractId:id(24),receivedDate:received,coverageThroughDate:coverage,promo3plus1:true}])}'::jsonb)`,2);
   assert.throws(()=>q(commitBad(600,cycle3)),/exactamente 4 ciclos|no corresponde/);

   // Cobertura real de exactamente 4 ciclos (promo 3+1 real: paga 3, se le regala el 4º).
   const commitOk=(batch)=>as(`select finance_opening_balance_commit('${id(batch)}','Lote 32C','${received}'::date,'Apertura con promoción 3+1 real','${JSON.stringify([{contractId:id(24),receivedDate:received,coverageThroughDate:cycle4,promo3plus1:true}])}'::jsonb)`,2);
   const r=JSON.parse(q(commitOk(601)));
   assert.equal(r.rows[0].state,'opened');
   assert.equal(r.rows[0].advanceCycles,4);
   assert.equal(q(`select finance_opening_anchor_date::text from service_contracts where id='${id(24)}'`),cycle4);

   // Reintentar el mismo batch_id con el mismo contenido: idempotente, no vuelve a escribir.
   q(commitOk(601));
   assert.equal(q(`select count(*) from finance_import_batches where id='${id(601)}'`),'1');

   // Un contrato que YA tiene ancla no puede abrirse de nuevo (debe usarse la corrección auditada).
   assert.throws(()=>q(as(`select finance_opening_balance_commit('${id(602)}','Lote 32C','${received}'::date,'Intento de reabrir un contrato ya anclado','${JSON.stringify([{contractId:id(24),anchorDate:received}])}'::jsonb)`,2)),/ya tiene un ancla/);
  });

  await sub('finance_correct_opening_anchor: solo SUPERADMIN, exige ancla previa, idempotente por operación',()=>{
   assert.throws(()=>q(as(`select finance_correct_opening_anchor('${id(610)}','${id(20)}',current_date-1,'Corrección intentada por ADMIN')`,2)),/SUPERADMIN/);
   assert.throws(()=>q(as(`select finance_correct_opening_anchor('${id(611)}','${id(23)}',current_date-1,'Contrato sin ancla previa')`,1)),/no tiene un ancla/);
   const newDate=q(`select (current_date-10)::date::text`);
   const r=JSON.parse(q(as(`select finance_correct_opening_anchor('${id(612)}','${id(20)}','${newDate}'::date,'Corrección real autorizada por SUPERADMIN')`,1)));
   assert.equal(r.newAnchorDate,newDate);
   assert.equal(q(`select finance_opening_anchor_date::text from service_contracts where id='${id(20)}'`),newDate);
   q(as(`select finance_correct_opening_anchor('${id(612)}','${id(20)}','${newDate}'::date,'Corrección real autorizada por SUPERADMIN')`,1));
   assert.equal(q(`select count(*) from admin_audit_log where accion='opening_anchor_correction' and entidad_id='${id(612)}'`),'1');
  });

  await sub('finance_cash_status: refleja el estado real de finance_cash_settings, nunca asumido',()=>{
   assert.equal(JSON.parse(q(as('select finance_cash_status()',3))).enabled,false);
   q(`update finance_cash_settings set enabled=true,activated_at=now() where singleton`);
   assert.equal(JSON.parse(q(as('select finance_cash_status()',3))).enabled,true);
  });

  await sub('finance_record_payment_mixed/finance_mixed_receipts/finance_reverse_mixed: pago mixto real, anulación completa, sin duplicidad',()=>{
   q(`insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values
    ('${id(700)}','${id(20)}','${id(10)}',current_date-interval '20 days',current_date+interval '10 days',80,current_date-interval '5 days','pending',true);`);
   const parts=JSON.stringify([{method:'cash',amount:'50'},{method:'yape',amount:'30',reference:'YP-32C-001'}]);
   const record=(req)=>as(`select finance_record_payment_mixed('${id(req)}','${id(20)}','{${id(700)}}'::uuid[],'${parts}'::jsonb,'Pago mixto real de prueba Fase 32C')`,3);
   const outcome=JSON.parse(q(record(800)));
   assert.equal(outcome.received,80);
   assert.equal(outcome.payments.length,2);
   assert.equal(Number(q(`select amount_due from invoices where id='${id(700)}'`)),0);
   assert.equal(q(`select count(*) from invoice_payments where id in(select payment_id from finance_mixed_payment_items where batch_id='${id(800)}')`),'2');

   // Idempotencia: mismo request_id, mismo payload -> no reescribe ni duplica pagos.
   q(record(800));
   assert.equal(q(`select count(*) from invoice_payments`),'2');

   // Medio repetido en un lote nuevo: rechazado antes de escribir nada.
   const dupParts=JSON.stringify([{method:'cash',amount:'10'},{method:'cash',amount:'10'}]);
   assert.throws(()=>q(as(`select finance_record_payment_mixed('${id(801)}','${id(20)}','{${id(700)}}'::uuid[],'${dupParts}'::jsonb,'Medios repetidos, debe rechazarse')`,3)));

   const receipts=JSON.parse(q(as(`select finance_mixed_receipts('${id(800)}')`,3)));
   assert.equal(receipts.received,80);
   assert.equal(receipts.receipts.length,2);
   assert.ok(receipts.receipts.every(r=>r.reversed===false));

   const rev=JSON.parse(q(as(`select finance_reverse_mixed('${id(900)}','${id(800)}','Anulación real de prueba Fase 32C')`,1)));
   assert.equal(rev.reversed,true);
   assert.equal(rev.payments.length,2);
   assert.equal(q(`select count(*) from invoice_payments where reversed_at is not null`),'2');
   assert.equal(Number(q(`select amount_due from invoices where id='${id(700)}'`)),80,'al anular el pago mixto completo, la deuda vuelve a su importe original');

   // Reintentar la misma anulación: idempotente, no reversa dos veces ni rompe.
   q(as(`select finance_reverse_mixed('${id(900)}','${id(800)}','Anulación real de prueba Fase 32C')`,1));
   assert.equal(q(`select count(*) from invoice_payments where reversed_at is not null`),'2');

   const receiptsAfter=JSON.parse(q(as(`select finance_mixed_receipts('${id(800)}')`,3)));
   assert.ok(receiptsAfter.receipts.every(r=>r.reversed===true));
  });

  await sub('finance_record_payment_mixed: bloqueado mientras los pagos mixtos no estén habilitados (gate real, no cosmético)',()=>{
   q(`update finance_cash_settings set enabled=false,activated_at=null where singleton`);
   const parts=JSON.stringify([{method:'cash',amount:'10'},{method:'yape',amount:'10',reference:'YP-32C-002'}]);
   assert.throws(()=>q(as(`select finance_record_payment_mixed('${id(999001)}','${id(20)}','{${id(700)}}'::uuid[],'${parts}'::jsonb,'Debe quedar bloqueado')`,3)),/pendientes de habilitación/);
   q(`update finance_cash_settings set enabled=true,activated_at=now() where singleton`);
  });
 }finally{lab.close();}
});
