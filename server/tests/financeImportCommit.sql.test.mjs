import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
test('Fase 32B: conciliación desde Excel (finance_import_commit) no duplica, no reinventa deuda y separa histórico de ingreso actual',async t=>{
 const lab=await createFinanceLab({phase4:true,phase5:true,database:'finance_reconciliation_lab'});const q=lab.q;try{
 q(`insert into zones(id,name) values('${id(30)}','B3');`+
  `insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Admin Conciliacion');`+
  `insert into clients(id,first_name,last_name) values('${id(10)}','Valeria','Osorio'),('${id(11)}','Mateo','Caceres');`+
  `insert into service_contracts(id,client_id,zone_id,contract_number,client_code,status) values('${id(20)}','${id(10)}','${id(30)}','CTR-2026-9001','900','active'),('${id(21)}','${id(11)}','${id(30)}','CTR-2026-9002','901','active');`+
  `insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values('${id(40)}','${id(20)}','${id(10)}',current_date-60,current_date-30,100,current_date-53,'pending',false);`);
 const today=q('select current_date::text');
 const row=(overrides={})=>JSON.stringify({key:'k1',zoneId:id(30),contractId:id(20),contractCode:'CTR-2026-9001',subscriber:'900',customer:'Valeria Osorio',kind:'payment',amount:'100',expectedDue:'100',invoiceId:id(40),receivedOn:today,method:'cash',collectorId:id(1),reference:'',reason:'Pago histórico confirmado contra el Excel real',reviewed:true,...overrides});
 const asActor=sql=>`set smartrayco.finance_import_mode='local-synthetic';set role authenticated;set request.jwt.claim.sub='${id(1)}';${sql}`;
 const commit=(batch,rows,totals)=>asActor(`select finance_import_commit('${batch}','Lote de prueba','${today}'::date,'${rows}'::jsonb,'Conciliacion real contra Excel Fibra Rayco','${JSON.stringify(totals)}'::jsonb)`);

 await t.test('importa un pago histórico: reconcilia la factura, registra el pago con fecha real y concilia el contrato',()=>{
  const rows=JSON.stringify([JSON.parse(row())]);
  q(commit(id(900),rows,{cash:'100',debt:'0',credit:'0',discount:'0',linked:'0'}));
  assert.equal(Number(q(`select amount_due from invoices where id='${id(40)}'`)),0);
  assert.equal(q(`select finance_reconciled from invoices where id='${id(40)}'`),'t');
  assert.equal(q(`select count(*) from invoice_payments where contract_id='${id(20)}'`),'1');
  assert.equal(q(`select finance_reconciled_at is not null from service_contracts where id='${id(20)}'`),'t');
 });

 await t.test('reintentar el mismo batch_id es idempotente: no duplica el pago ni vuelve a aplicar',()=>{
  const rows=JSON.stringify([JSON.parse(row())]);
  q(commit(id(900),rows,{cash:'100',debt:'0',credit:'0',discount:'0',linked:'0'}));
  assert.equal(q(`select count(*) from invoice_payments where contract_id='${id(20)}'`),'1');
 });

 await t.test('el mismo evento (contrato/importe/fecha/método) en OTRO lote se rechaza como ya importado, no se duplica el ingreso',()=>{
  const rows=JSON.stringify([JSON.parse(row({key:'k1-otra-vez'}))]);
  const result=JSON.parse(q(commit(id(901),rows,{cash:'100',debt:'0',credit:'0',discount:'0',linked:'0'})));
  assert.equal(result.rows[0].state,'already_imported');
  assert.equal(q(`select count(*) from invoice_payments where contract_id='${id(20)}'`),'1');
 });

 await t.test('saldo inicial (deuda histórica): crea una factura de apertura conciliada, nunca duplica la apertura del mismo contrato',()=>{
  const opening=JSON.stringify([{key:'op1',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'opening_debt',amount:'50',periodStart:q('select (current_date-60)::text'),periodEnd:q('select (current_date-30)::text'),dueOn:q('select (current_date-20)::text'),asOf:q('select current_date::text'),reason:'Deuda histórica verificada contra el Excel',reviewed:true}]);
  q(commit(id(902),opening,{cash:'0',debt:'50',credit:'0',discount:'0',linked:'0'}));
  assert.equal(q(`select count(*) from invoices where contract_id='${id(21)}' and finance_origin='opening_balance' and finance_reconciled=true`),'1');
  const dup=JSON.stringify([{key:'op2',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'opening_debt',amount:'30',periodStart:q('select (current_date-60)::text'),periodEnd:q('select (current_date-30)::text'),dueOn:q('select (current_date-20)::text'),asOf:q('select current_date::text'),reason:'Intento de duplicar la apertura ya creada',reviewed:true}]);
  assert.throws(()=>q(commit(id(903),dup,{cash:'0',debt:'30',credit:'0',discount:'0',linked:'0'})));
 });

 await t.test('con apertura ya conciliada, una factura histórica pendiente de ESE contrato no puede volver a incorporarse como deuda actual (nunca se convierte historial en ingreso)',()=>{
  q(`insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values('${id(41)}','${id(21)}','${id(11)}',current_date-25,current_date+5,60,current_date-18,'pending',false);`);
  const rows=JSON.stringify([{key:'hist1',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'payment',amount:'60',expectedDue:'60',invoiceId:id(41),receivedOn:q('select current_date::text'),method:'cash',collectorId:id(1),reference:'',reason:'Intento de cobrar historico como si fuera actual',reviewed:true}]);
  assert.throws(()=>q(commit(id(904),rows,{cash:'60',debt:'0',credit:'0',discount:'0',linked:'0'})));
  assert.equal(q(`select finance_reconciled from invoices where id='${id(41)}'`),'f');
 });
 }finally{lab.close();}
});
