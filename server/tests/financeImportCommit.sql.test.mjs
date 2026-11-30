import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
test('Fase 32B: conciliación desde Excel (finance_import_commit) no duplica, no reinventa deuda y separa histórico de ingreso actual',async t=>{
 const lab=await createFinanceLab({phase4:true,phase5:true,database:'finance_reconciliation_lab'});const q=lab.q;try{
 q(`insert into zones(id,name) values('${id(30)}','B3');`+
  `insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Admin Conciliacion');`+
  `insert into clients(id,first_name,last_name) values('${id(10)}','Valeria','Osorio'),('${id(11)}','Mateo','Caceres');`+
  `insert into service_contracts(id,client_id,zone_id,contract_number,client_code,status) values('${id(20)}','${id(10)}','${id(30)}','CTR-2026-9001','900','active'),('${id(21)}','${id(11)}','${id(30)}','CTR-2026-9002','901','active');`+
  `insert into service_contracts(id,client_id,zone_id,contract_number,client_code,status) values('${id(22)}','${id(10)}','${id(30)}','CTR-2026-9003','902','active');`+
  // Fechas de la factura: fijas en días relativos a 'today' (abajo), nunca
  // a current_date crudo (dependiente de la zona horaria de la sesión).
  `insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values('${id(40)}','${id(20)}','${id(10)}',(now() at time zone 'America/Lima')::date-60,(now() at time zone 'America/Lima')::date-30,100,(now() at time zone 'America/Lima')::date-53,'pending',false),('${id(42)}','${id(22)}','${id(10)}',(now() at time zone 'America/Lima')::date-60,(now() at time zone 'America/Lima')::date-30,10,(now() at time zone 'America/Lima')::date-53,'pending',false);`);
 // Fase 33, bloque 2: 'today' SIEMPRE calculado igual que lo hace
 // finance_import_commit internamente (now() at time zone 'America/Lima'),
 // nunca con current_date crudo — ese dependía de la zona horaria de la
 // sesión/contenedor (normalmente UTC) y fallaba de verdad cada día entre
 // 00:00 y 05:00 UTC (cuando en Lima todavía es "ayer"), sin que cambiara
 // ninguna lógica de negocio: el bug era de la prueba, no de la función.
 const today=q(`select (now() at time zone 'America/Lima')::date::text`);

 await t.test('zona horaria: UTC y America/Lima en días DISTINTOS no rompe la validación de fecha de inicio (determinista, no depende de la hora real)',()=>{
  // Se fija la sesión a una zona horaria muy adelantada (UTC+14) — con eso
  // basta para que, en CUALQUIER momento real del día, el current_date
  // "crudo" de la sesión quede en un día de calendario distinto al de
  // America/Lima (brecha de 19 horas, siempre mayor a 24h-5h=19h mínimo
  // necesario). No depende de a qué hora real se ejecute esta prueba.
  q(`set time zone 'Pacific/Kiritimati'`);
  const sessionToday=q('select current_date::text');
  const limaToday=q(`select (now() at time zone 'America/Lima')::date::text`);
  assert.notEqual(sessionToday,limaToday,'la zona horaria de la sesión debe quedar adelantada respecto a Lima para que la prueba sea representativa');
  const row=JSON.stringify([{key:'tz-check',zoneId:id(30),contractId:id(22),contractCode:'CTR-2026-9003',subscriber:'902',customer:'Valeria Osorio',kind:'payment',amount:'10',expectedDue:'10',invoiceId:id(42),receivedOn:limaToday,method:'cash',collectorId:id(1),reference:'',reason:'Verificación determinista de zona horaria',reviewed:true}]);
  // Usar la fecha real de Lima (limaToday) como p_started_on: debe aceptarse
  // sin importar que el current_date "crudo" de la sesión sea otro día.
  q(`set smartrayco.finance_import_mode='local-synthetic';set role authenticated;set request.jwt.claim.sub='${id(1)}';select finance_import_commit('${id(800)}','Lote de prueba TZ','${limaToday}'::date,'${row}'::jsonb,'Verificación de zona horaria Lima vs sesión','${JSON.stringify({cash:'10',debt:'0',credit:'0',discount:'0',linked:'0'})}'::jsonb)`);
  assert.equal(q(`select finance_reconciled from invoices where id='${id(42)}'`),'t');
  // El reverso del bug: usar el current_date "crudo" de la sesión (un día
  // adelantado respecto a Lima) como fecha de inicio SÍ debe rechazarse,
  // porque sería una fecha de inicio futura real para America/Lima —
  // confirma que la función valida contra Lima, nunca contra la sesión.
  assert.throws(()=>q(`set smartrayco.finance_import_mode='local-synthetic';set role authenticated;set request.jwt.claim.sub='${id(1)}';select finance_import_commit('${id(801)}','Lote de prueba TZ 2','${sessionToday}'::date,'${row}'::jsonb,'Debe rechazarse por fecha futura real en Lima','${JSON.stringify({cash:'10',debt:'0',credit:'0',discount:'0',linked:'0'})}'::jsonb)`));
  q(`reset time zone`);
 });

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
  const opening=JSON.stringify([{key:'op1',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'opening_debt',amount:'50',periodStart:q(`select ('${today}'::date-60)::text`),periodEnd:q(`select ('${today}'::date-30)::text`),dueOn:q(`select ('${today}'::date-20)::text`),asOf:today,reason:'Deuda histórica verificada contra el Excel',reviewed:true}]);
  q(commit(id(902),opening,{cash:'0',debt:'50',credit:'0',discount:'0',linked:'0'}));
  assert.equal(q(`select count(*) from invoices where contract_id='${id(21)}' and finance_origin='opening_balance' and finance_reconciled=true`),'1');
  const dup=JSON.stringify([{key:'op2',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'opening_debt',amount:'30',periodStart:q(`select ('${today}'::date-60)::text`),periodEnd:q(`select ('${today}'::date-30)::text`),dueOn:q(`select ('${today}'::date-20)::text`),asOf:today,reason:'Intento de duplicar la apertura ya creada',reviewed:true}]);
  assert.throws(()=>q(commit(id(903),dup,{cash:'0',debt:'30',credit:'0',discount:'0',linked:'0'})));
 });

 await t.test('con apertura ya conciliada, una factura histórica pendiente de ESE contrato no puede volver a incorporarse como deuda actual (nunca se convierte historial en ingreso)',()=>{
  q(`insert into invoices(id,contract_id,client_id,period_start,period_end,amount,due_date,status,finance_reconciled) values('${id(41)}','${id(21)}','${id(11)}','${today}'::date-25,'${today}'::date+5,60,'${today}'::date-18,'pending',false);`);
  const rows=JSON.stringify([{key:'hist1',zoneId:id(30),contractId:id(21),contractCode:'CTR-2026-9002',subscriber:'901',customer:'Mateo Caceres',kind:'payment',amount:'60',expectedDue:'60',invoiceId:id(41),receivedOn:today,method:'cash',collectorId:id(1),reference:'',reason:'Intento de cobrar historico como si fuera actual',reviewed:true}]);
  assert.throws(()=>q(commit(id(904),rows,{cash:'60',debt:'0',credit:'0',discount:'0',linked:'0'})));
  assert.equal(q(`select finance_reconciled from invoices where id='${id(41)}'`),'f');
 });
 }finally{lab.close();}
});
