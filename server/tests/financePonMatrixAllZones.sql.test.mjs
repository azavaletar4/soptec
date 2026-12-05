import {test} from 'node:test';import assert from 'node:assert/strict';import {createFinanceLab,read} from './financeLab.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const auth=(sql,n=1)=>`set role authenticated;set request.jwt.claim.sub='${id(n)}';${sql}`;

// Fase 36: reportado real por el propietario — "Cobranza por PON" obligaba
// a revisar zona por zona para encontrar los contratos sin modalidad/día
// confirmados; un contrato sin PON/zona asignada (zone_id null) nunca
// aparecía en ninguna zona, aunque el contador global de Inicio sí lo
// contaba. Misma cadena real que financeFase10Courtesy.sql.test.mjs
// (fase2-5 vía financeLab, 6/7b/7c/8/9/10/12 manuales en orden histórico
// real) + la migración nueva de fase 36 sobre esa base.
test('Fase 36: finance_pon_matrix con p_zone null incluye todas las zonas y los contratos sin zona asignada',{timeout:120000},async t=>{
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
 q(`insert into profiles(id,role,active,full_name) values('${id(1)}','ADMIN',true,'Administradora');
  insert into zones values('${id(30)}','PON 7 - SS'),('${id(31)}','PON 12 - B4');
  insert into plans values('${id(99)}','Plan');
  insert into clients(id,first_name,last_name) values('${id(10)}','Cliente','ZonaA'),('${id(11)}','Cliente','ZonaB'),('${id(12)}','Cliente','SinZona');
  insert into service_contracts(id,client_id,zone_id,contract_number,client_code,plan_id,service_type) values
   ('${id(20)}','${id(10)}','${id(30)}','CTR-1','CIN-1','${id(99)}','internet_combo'),
   ('${id(21)}','${id(11)}','${id(31)}','CTR-2','CIN-2','${id(99)}','internet_combo'),
   ('${id(22)}','${id(12)}',null,'CTR-3','CIN-3','${id(99)}','internet_combo');`);
 await sub('p_zone de una zona real: comportamiento exactamente igual que antes, solo esa zona',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix('${id(30)}',2026)`)));
  assert.equal(m.total,1);
  assert.equal(m.rows[0].id,id(20));
  assert.equal(m.rows[0].zone_id,id(30));
  assert.equal(m.rows[0].zone_name,'PON 7 - SS');
 });
 await sub('p_zone null: incluye las dos zonas reales Y el contrato sin zona asignada',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  assert.equal(m.total,3);
  const ids=m.rows.map(r=>r.id).sort();
  assert.deepEqual(ids,[id(20),id(21),id(22)].sort());
  assert.equal(m.zoneId,null);
 });
 await sub('contrato sin zona: zone_id/zone_name null, sigue evaluando su bucket de cobranza con normalidad',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  const row=m.rows.find(r=>r.id===id(22));
  assert.equal(row.zone_id,null);
  assert.equal(row.zone_name,null);
  assert.equal(row.collection.bucket,'sin_configurar');
 });
 await sub('búsqueda por nombre/contrato sigue funcionando con p_zone null',()=>{
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026,1,'CTR-2')`)));
  assert.equal(m.total,1);
  assert.equal(m.rows[0].id,id(21));
 });
 await sub('confirmar solo modalidad/día (sin pago ni ancla todavía) con p_zone null: sigue sin_configurar - falta el ancla del ciclo, no es un error del filtro',()=>{
  q(auth(`select finance_set_billing_terms('${id(200)}','${id(22)}','adelantado',5,7,'Confirmación real sin zona asignada')`));
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  const row=m.rows.find(r=>r.id===id(22));
  assert.equal(row.billing_modality,'adelantado');
  assert.equal(row.collection.bucket,'sin_configurar');
 });
 await sub('con ancla de apertura ya registrada, con p_zone null: el contrato sin zona ya sale de sin_configurar',()=>{
  q(`update service_contracts set finance_opening_anchor_date=current_date-interval '10 days' where id='${id(22)}'`);
  const m=JSON.parse(q(auth(`select finance_pon_matrix(null,2026)`)));
  const row=m.rows.find(r=>r.id===id(22));
  assert.notEqual(row.collection.bucket,'sin_configurar');
 });
 assert.equal(failed,false,'No publicar PASS si falló un subcaso');
 console.log(JSON.stringify({status:failed?'FAIL':'PASS',cases}));
 }finally{lab.close()}
});
