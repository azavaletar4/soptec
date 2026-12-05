import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const auth=(sql,n=1)=>`set role authenticated;set request.jwt.claim.sub='${id(n)}';${sql}`;

// Fase 37: reportado real por el propietario — contratos recien creados,
// todavia sin instalar (ninguna Alta completada, cero pagos), aparecian en
// "Cobranza por PON" y en el contador "Sin configurar" de Inicio como si ya
// fueran clientes de Facturacion. finance_reconciled_at (fase 2) ya es el
// marcador real de "incorporado a Facturacion" (lo pone la Alta completada,
// el primer pago o la apertura financiera real) y ya lo respetan otras
// funciones (finance_due_invoice_preview, finance_record_payment...) pero
// finance_pon_matrix/finance_collection_summary nunca lo exigian. Misma
// cadena real que financePonMatrixAllZones.sql.test.mjs + fase 36 + 37.
test('Fase 37: contratos sin finance_reconciled_at (no instalados/sin pago) nunca aparecen en Cobranza por PON ni en el resumen',{timeout:120000},async t=>{
 const lab=await createFinanceLab({phase5:true}),q=lab.q;let cases=0,failed=false;
 const sub=(name,fn)=>t.test(name,async()=>{try{await fn();cases++}catch(e){failed=true;throw e}});
 try{
 q(read('../../supabase/migrations/20261124210000_finance_opening_credit_phase6.sql'));
 q(read('../../supabase/migrations/20261124220000_finance_contract_search_dni_phase7b.sql'));
 q(`do $$ begin create type public.debt_hold_status as enum ('none','pending','suspended'); exception when duplicate_object then null; end $$; alter table service_contracts add column if not exists debt_hold_status public.debt_hold_status not null default 'none';`);
 q(read('../../supabase/migrations/20261125090000_finance_billing_cycle_phase7c.sql'));
 q(`alter table service_contracts add column if not exists billing_day integer not null default 1 check (billing_day between 1 and 31);`);
 q(read('../../supabase/migrations/20261126090000_finance_reuse_legacy_billing_day_phase8.sql'));
 q(read('../../supabase/migrations/20261126110000_finance_collection_summary_phase9.sql'));
 q(`alter table service_contracts add column if not exists is_courtesy boolean not null default false,add column if not exists courtesy_reason text;`);
 q(read('../../supabase/migrations/20261126130000_finance_courtesy_phase10.sql'));
 q(read('../../supabase/migrations/20261126140000_finance_opening_balance_phase12.sql'));
 q(read('../../supabase/migrations/20261205120000_finance_pon_matrix_all_zones.sql'));
 q(read('../../supabase/migrations/20261205170000_finance_exclude_unreconciled_contracts_phase37.sql'));
 q(`insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Administradora');
  insert into zones values('${id(30)}','PON real');
  insert into plans values('${id(99)}','Plan');
  insert into clients(id,first_name,last_name) values('${id(10)}','Edson','Avalos Torres'),('${id(11)}','Ivan','Aguilar Saldaña');
  insert into service_contracts(id,client_id,zone_id,contract_number,client_code,plan_id,service_type,finance_reconciled_at,finance_start_date) values
   ('${id(20)}','${id(10)}','${id(30)}','CTR-2026-00830','001017','${id(99)}','internet_combo',now(),current_date);
  insert into service_contracts(id,client_id,zone_id,contract_number,client_code,plan_id,service_type) values
   ('${id(21)}','${id(11)}','${id(30)}','CTR-2026-00844',null,'${id(99)}','internet_combo');`);
 await sub('contrato ya incorporado (Alta completada/pago/apertura real): sigue apareciendo normal, bucket sin_configurar por falta de modalidad',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  assert.equal(m.total,1);
  assert.equal(m.rows[0].id,id(20));
  assert.equal(m.rows[0].collection.bucket,'sin_configurar');
 });
 await sub('contrato recién creado, nunca instalado ni pagado (finance_reconciled_at null): invisible en Cobranza por PON, ni con "todas las zonas"',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  assert.ok(!m.rows.some(r=>r.id===id(21)));
 });
 await sub('finance_collection_summary: totalContracts y sin_configurar NO cuentan el contrato sin instalar',()=>{
  const s=JSON.parse(q(auth(`select finance_collection_summary()`)));
  assert.equal(s.totalContracts,1);
  assert.equal(s.notConfigured,1);
 });
 await sub('al completar la Alta (finance_reconciled_at se pone al liquidar la orden): el contrato pasa a aparecer normal en Facturación',()=>{
  q(`update service_contracts set finance_reconciled_at=now(),finance_start_date=current_date where id='${id(21)}'`);
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  assert.equal(m.total,2);
  const s=JSON.parse(q(auth(`select finance_collection_summary()`)));
  assert.equal(s.totalContracts,2);
 });
 assert.equal(failed,false,'No publicar PASS si falló un subcaso');
 console.log(JSON.stringify({status:failed?'FAIL':'PASS',cases}));
 }finally{lab.close()}
});
