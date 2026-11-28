import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const auth=(sql,n=1)=>`set role authenticated;set request.jwt.claim.sub='${id(n)}';${sql}`;
test('Fase 31B: recibo coherente con el saldo persistido tras un pago',{timeout:120000},async t=>{
 const lab=await createFinanceLab({phase4:true}),q=lab.q;let cases=0,failed=false;
 const sub=(name,fn)=>t.test(name,async()=>{try{await fn();cases++}catch(e){failed=true;throw e}});
 try{
 q(`insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Administradora');
  insert into zones values('${id(30)}','PON sintética');insert into plans values('${id(99)}','Plan');
  insert into clients(id,first_name,last_name) values('${id(10)}','Completo','Prueba'),('${id(11)}','Parcial','Prueba');
  insert into service_contracts(id,client_id,zone_id,contract_number,client_code,plan_id,service_type,monthly_fee) values
   ('${id(20)}','${id(10)}','${id(30)}','CTR-1','CIN-1','${id(99)}','internet_combo',50),
   ('${id(21)}','${id(11)}','${id(30)}','CTR-2','CIN-2','${id(99)}','internet_combo',50);
  update service_contracts set finance_reconciled_at=now(),finance_start_date=current_date-interval '1 month' where id in('${id(20)}','${id(21)}');
  insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values
   ('${id(40)}','${id(20)}','${id(10)}',current_date-interval '20 days',current_date+interval '10 days',50,current_date-interval '5 days','pending',true),
   ('${id(41)}','${id(21)}','${id(11)}',current_date-interval '20 days',current_date+interval '10 days',50,current_date-interval '5 days','pending',true);`);
 await sub('cobro completo S/50 sobre deuda S/50: factura queda en 0, recibo muestra saldo 0.00',()=>{
  q(auth(`select finance_record_payment('${id(400)}','${id(20)}','{${id(40)}}'::uuid[],50,'cash',null,'Cobro completo de prueba')`));
  const inv=JSON.parse(q(`select to_jsonb(i) from invoices i where id='${id(40)}'`));
  assert.equal(Number(inv.amount_due),0,'amount_due debe quedar en 0');
  assert.equal(inv.status,'paid');
  const r=JSON.parse(q(auth(`select finance_receipt('${id(400)}')`)));
  assert.equal(r.document.periods.length,1);
  assert.equal(Number(r.document.periods[0].balanceAfter),0,'el recibo debe mostrar saldo resultante 0.00, no el saldo previo');
  assert.equal(r.document.kind,'completo');
 });
 await sub('cobro parcial S/30 sobre deuda S/50: factura queda en 20, recibo muestra saldo 20.00',()=>{
  q(auth(`select finance_record_payment('${id(401)}','${id(21)}','{${id(41)}}'::uuid[],30,'cash',null,'Cobro parcial de prueba')`));
  const inv=JSON.parse(q(`select to_jsonb(i) from invoices i where id='${id(41)}'`));
  assert.equal(Number(inv.amount_due),20);
  assert.equal(inv.status,'pending');
  const r=JSON.parse(q(auth(`select finance_receipt('${id(401)}')`)));
  assert.equal(Number(r.document.periods[0].balanceAfter),20);
  assert.equal(r.document.kind,'parcial');
 });
 await sub('proteccion contra doble registro: misma clave de operacion no duplica la asignacion',()=>{
  const before=Number(q(`select amount_due from invoices where id='${id(40)}'`));
  const result=JSON.parse(q(auth(`select finance_record_payment('${id(400)}','${id(20)}','{${id(40)}}'::uuid[],50,'cash',null,'Cobro completo de prueba')`)));
  const after=Number(q(`select amount_due from invoices where id='${id(40)}'`));
  assert.equal(before,after,'reintentar la misma clave de operacion no debe modificar el saldo otra vez');
  assert.equal(result.paymentId,id(400));
  const count=Number(q(`select count(*) from invoice_payment_allocations where payment_id='${id(400)}'`));
  assert.equal(count,1,'debe existir exactamente una asignacion, no duplicada');
 });
 assert.equal(failed,false,'No publicar PASS si fallo un subcaso');
 console.log(JSON.stringify({status:failed?'FAIL':'PASS',cases}));
 }finally{lab.close()}
});
