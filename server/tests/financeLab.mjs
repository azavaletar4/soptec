import {readFileSync} from 'node:fs';
import {execFileSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
export const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
export async function createFinanceLab({phase4=false,database='postgres',phase5=process.env.FINANCE_PHASE5_REGRESSION==='1'}={}){
 const name=`finance-pon-${process.pid}-${Date.now()}`;
 const docker=(args,input)=>execFileSync('docker',args,{input,encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe'],timeout:45000});
 const args=['exec','-i',name,'psql','-XqAt','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1'];
 const q=sql=>docker(args,sql).trim();
 const parallel=sql=>{const p=promisify(execFile)('docker',args,{encoding:'utf8',windowsHide:true,timeout:45000});p.child.stdin.end(sql);return p;};
 const close=()=>{try{docker(['rm','-f',name]);}catch{console.error('LAB_CLEANUP_FAILED '+name)}};
 try{
 docker(['run','--rm','--pull=never','-d','--name',name,'--network','none','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
 let ready=false;for(let n=0;n<100;n++){try{docker(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres']);ready=true;break}catch{await new Promise(r=>setTimeout(r,200))}}if(!ready)throw Error('LAB_NOT_READY');
 if(database!=='postgres'){if(!/^[a-z_]+$/.test(database))throw Error('INVALID_LAB_DATABASE');docker(['exec',name,'createdb','-U','postgres',database]);}
 const cat=JSON.parse(read('../../docs/finanzas-20261124/catalogo.json')),sup=JSON.parse(read('../../docs/finanzas-20261124/catalogo-suplemento.json'));
 let setup=read('./financialIntegrity.fixture.sql');
 const columns=cat.find(s=>s.section==='columns').rows;
 for(const table of ['invoices','invoice_adjustments','client_credit_movements','descuentos_compensacion_lotes','descuentos_compensacion','debt_hold_events']){
  const defs=columns.filter(c=>c.table_name===table).map(c=>`${c.column_name} ${c.data_type==='USER-DEFINED'?(table==='invoices'?'invoice_status':'text'):c.data_type==='numeric'?`numeric(${c.numeric_precision},${c.numeric_scale})`:c.data_type}${c.column_default?` default ${c.column_default}`:''}`);
  setup+=`\ncreate table public.${table}(${defs.join(',')});`;
 }
 setup+=`alter table invoices add primary key(id);alter table invoice_adjustments add primary key(id);alter table client_credit_movements add primary key(id);alter table invoice_adjustments add constraint invoice_adjustments_tipo_check check(tipo in ('averia','referido','saldo_a_favor','promo_4to_gratis'));`;
 const funcs=[...cat,...sup].filter(s=>s.section==='functions').flatMap(s=>s.rows);
 for(const n of ['current_user_role','generate_invoice_number','set_invoice_number','set_invoice_amount_due','apply_invoice_credits','increment_client_saldo','crear_descuento_compensacion_masivo','log_admin_audit','apply_pago_adelantado'])setup+='\n'+funcs.find(f=>f.proname===n).definition+';';
 setup+=`create trigger trg_invoices_amount_due before insert on invoices for each row execute function set_invoice_amount_due();create trigger trg_invoices_auto_credit after insert on invoices for each row execute function apply_invoice_credits();create trigger trg_invoices_number before insert on invoices for each row execute function set_invoice_number();create trigger advance_guard after insert on pagos_adelantados for each row execute function apply_pago_adelantado();grant usage on schema public,auth to authenticated,anon,service_role;grant all on all tables in schema public to authenticated,service_role;grant usage on all sequences in schema public to authenticated;`;
 for(const table of ['clients','service_contracts','invoices','invoice_adjustments','client_credit_movements','descuentos_compensacion','descuentos_compensacion_lotes','debt_hold_events','admin_audit_log','pagos_adelantados'])setup+=`alter table ${table} enable row level security;`;
 for(const p of cat.find(s=>s.section==='policies').rows.filter(p=>!['fo_cables','service_contracts'].includes(p.tablename)))setup+=`create policy ${p.policyname} on ${p.tablename} for ${p.cmd} to ${p.roles.join(',')} ${p.qual?`using(${p.qual})`:''} ${p.with_check?`with check(${p.with_check})`:''};`;
 setup+=`create policy contract_test on service_contracts for all to authenticated using(true) with check(true);create policy client_test on clients for all to authenticated using(true) with check(true);create policy audit_test on admin_audit_log for select to authenticated using(current_user_role()::text in ('ADMIN','SUPERADMIN'));`;
 // Índices efectivamente existentes, tomados de catálogo y migración fase 38.
 for(const i of cat.find(s=>s.section==='indexes').rows.filter(i=>!i.indexdef.includes('UNIQUE')))setup+=i.indexdef+';';
 setup+=`create index idx_service_contracts_zone on service_contracts(zone_id) where zone_id is not null;create index admin_audit_log_tabla_created_at_idx on admin_audit_log(tabla,created_at desc);alter table profiles add column full_name text;alter table service_contracts add column client_code text;`;
 q(setup);
 q(read('../../supabase/migrations/20261124160000_financial_integrity_phase2.sql'));
 const phase2Definitions=JSON.parse(q(`select json_agg(json_build_object('name',proname,'md5',md5(replace(pg_get_functiondef(oid),chr(13),'')))) from pg_proc where pronamespace='public'::regnamespace and proname in ('finance_record_payment','finance_guard_fields','apply_invoice_credits','finance_dashboard','finance_history')`));
 q(read('../../supabase/migrations/20261124180000_finance_pon_phase3.sql'));
 if(phase4||phase5)q(read('../../supabase/migrations/20261124190000_finance_receipts_phase4.sql'));
 if(phase5)q(read('../../supabase/migrations/20261124200000_finance_reconciliation_phase5.sql'));
 return {q,parallel,close,name,phase2Definitions};
 }catch(e){close();throw e}
}
