import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
test('Fase 31B.1: compromisos no modifican deuda ni dinero y exigen rol financiero activo',async t=>{
 const lab=await createFinanceLab({phase4:true});const q=lab.q;try{
 q('alter table service_contracts add column is_courtesy boolean default false;');q(read('../../scripts/lab/finance31-payment-promises.sql'));
 q(`insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Admin'),('${id(2)}','SOPORTE',true,'Soporte'),('${id(3)}','FACTURACION',false,'Inactivo');insert into clients(id) values('${id(10)}');insert into service_contracts(id,client_id,contract_number,finance_reconciled_at,finance_start_date) values('${id(20)}','${id(10)}','CTR-LAB',now(),current_date-30);insert into invoices(id,contract_id,client_id,period_start,period_end,due_date,amount,finance_reconciled) values('${id(40)}','${id(20)}','${id(10)}',current_date-30,current_date,current_date-5,100,true);`);
 const as=(sql,n=1)=>`set role authenticated;set request.jwt.claim.sub='${id(n)}';${sql}`;
 const save=(op=50,amount=40)=>`select finance_save_payment_promise('${id(op)}','${id(40)}',current_date+3,${amount},'Acuerdo sintético de laboratorio')`;
 await t.test('guarda, conserva saldos, registra auditoría e idempotencia',()=>{q(as(save()));q(as(save()));assert.equal(q('select count(*) from finance_payment_promises'),'1');assert.equal(q('select count(*) from invoice_payments'),'0');assert.equal(Number(q('select amount_due from invoices')),100);assert.equal(q("select count(*) from admin_audit_log where accion='payment_promise'"),'1');});
 await t.test('sustituye compromiso conservando el historial',()=>{q(as(save(51,60)));assert.equal(q('select count(*) from finance_payment_promises'),'2');assert.equal(q('select count(*) from finance_payment_promises where superseded_at is null'),'1');});
 await t.test('rechaza rol ajeno, usuario inactivo e importe mayor a deuda',()=>{assert.throws(()=>q(as(save(52),2)));assert.throws(()=>q(as(save(52),3)));assert.throws(()=>q(as(save(52,101))));});
 await t.test('bloquea escritura directa y contenido distinto con misma operación',()=>{assert.throws(()=>q(as(`update finance_payment_promises set amount=1`)));assert.throws(()=>q(as(save(50,50))));});
 await t.test('rechaza facturas no conciliadas, cortesías y fechas pasadas',()=>{q('update invoices set finance_reconciled=false');assert.throws(()=>q(as(save(53))));q('update invoices set finance_reconciled=true;update service_contracts set is_courtesy=true');assert.throws(()=>q(as(save(53))));q('update service_contracts set is_courtesy=false');assert.throws(()=>q(as(`select finance_save_payment_promise('${id(53)}','${id(40)}',current_date-1,20,'Fecha no permitida')`)));});
 }finally{lab.close();}
});
