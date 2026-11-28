// Componentes reales sobre el laboratorio existente. Sin credenciales ni red.
import './finance-phase4-workspace';
import CajaChicaView from '../../src/views/caja-chica/CajaChicaView.vue';
import {limaDate} from '../../src/lib/financeMoney';
const lab=(window as any).financeLab,receipts=(window as any).financePhase4Lab,previous=globalThis.fetch;
const ledger:any[]=[],groups=new Map<string,any>(),operations=new Map<string,any>(),closures:any[]=[],calls:string[]=[];
const day=limaDate(),actor=receipts.actor;
const categories=[{id:'cat-op',nombre:'Operación',permite_vehiculo:false},{id:'cat-cash',nombre:'Cobros de clientes',permite_vehiculo:false},{id:'cat-owner',nombre:'Retiros del propietario',permite_vehiculo:false}];
const answer=(data:any)=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
const balance=()=>ledger.reduce((n,m)=>n+(m.tipo==='ingreso'?1:-1)*Number(m.monto),0);
function move(amount:number,kind:string,tipo='ingreso',source?:string){const m={id:crypto.randomUUID(),fecha:day,tipo,categoria_id:kind==='owner_withdrawal'?'cat-owner':'cat-cash',monto:amount,descripcion:kind,responsable:'Administradora Demo',created_by:actor,collector_id:actor,created_at:new Date().toISOString(),finance_kind:kind,source_payment_id:source??null,comprobante_path:null,reversed_at:null};ledger.push(m);return m;}
function daily(){const active=[...groups.values()].flatMap(g=>g.payments).map(p=>lab.payments.find((v:any)=>v.id===p.paymentId));return {day,enabled:true,expectedCashCollections:ledger.filter(m=>m.finance_kind==='collection').reduce((n,m)=>n+Number(m.monto),0),linkedCashCollections:ledger.filter(m=>m.finance_kind==='collection').reduce((n,m)=>n+Number(m.monto),0),unmatchedCash:0,openingCash:0,closingCash:balance(),operatingExpenses:0,ownerWithdrawals:ledger.filter(m=>m.finance_kind==='owner_withdrawal'&&!m.reversed_at).reduce((n,m)=>n+Number(m.monto),0),methods:['cash','yape','plin','transfer','other'].map(method=>{const rows=active.filter(p=>p.method===method),received=rows.reduce((n,p)=>n+Number(p.amount),0),reversed=rows.filter(p=>p.reversed_at).reduce((n,p)=>n+Number(p.amount),0);return {method,received,reversed,net:received-reversed};}),collectors:active.map(p=>({id:actor,name:'Administradora Demo',method:p.method,received:p.amount})),closures};}
globalThis.fetch=async(input,init={})=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href),name=url.pathname.split('/').at(-1),body=init.body?JSON.parse(String(init.body)):{};calls.push(name??'');
 if(name==='finance_cash_status')return answer({enabled:true});
 if(name==='finance_search_contracts'){const i=lab.invoices.find((i:any)=>i.finance_reconciled&&i.status==='pending'&&i.amount_due>=35);return answer([{id:i.contract_id,client_id:i.client_id,contract_number:i.service_contracts.contract_number,client_code:'SYNTHETIC-26',customer:'Titular de prueba',service_type:i.service_contracts.service_type,zone:'PON sintética',reconciled:true}]);}
 if(url.pathname.endsWith('/invoices/payments')&&body.method==='mixed'){
  if(operations.has(body.requestId))return answer(operations.get(body.requestId));let applied=0,credit=0;const parts=[];
  for(const part of body.parts){const requestId=crypto.randomUUID();const r=await previous(input,{...init,body:JSON.stringify({...body,...part,requestId,invoiceIds:body.invoiceIds.filter((id:string)=>lab.invoices.some((i:any)=>i.id===id&&i.status==='pending'))})});const data=await r.json();applied+=Number(data.applied);credit+=Number(data.credit);parts.push({paymentId:data.paymentId,method:part.method,amount:part.amount});if(part.method==='cash')move(Number(part.amount),'collection','ingreso',data.paymentId);}
  const result={groupId:body.requestId,paymentId:parts[0].paymentId,payments:parts,received:body.amount,applied,credit,reactivation:{attempted:false}};groups.set(body.requestId,result);operations.set(body.requestId,result);return answer(result);
 }
 if(name==='finance_mixed_receipts'){const g=groups.get(body.p_group_id);return answer({...g,createdAt:new Date().toISOString(),collector:'Administradora Demo',receipts:g.payments.map((p:any)=>({...p,number:receipts.documents.get(p.paymentId).number,reversed:!!lab.payments.find((v:any)=>v.id===p.paymentId).reversed_at}))});}
 if(name==='finance_reverse_mixed'){if(operations.has(body.p_operation_id))return answer(operations.get(body.p_operation_id));const g=groups.get(body.p_group_id);for(const part of g.payments){await previous('https://finance-lab.invalid/rest/v1/rpc/finance_reverse_payment',{method:'POST',body:JSON.stringify({p_operation_id:crypto.randomUUID(),p_payment_id:part.paymentId,p_reason:body.p_reason})});const m=ledger.find(m=>m.source_payment_id===part.paymentId);if(m&&!m.reversed_at){m.reversed_at=new Date().toISOString();move(m.monto,'payment_reversal','egreso',part.paymentId);}}operations.set(body.p_operation_id,{reversed:true});return answer({reversed:true});}
 if(name==='caja_chica_movimientos')return answer(ledger.map(m=>({...m,caja_chica_categorias:categories.find(c=>c.id===m.categoria_id)})));
 if(name==='caja_chica_categorias')return answer(categories);
 if(name==='profiles')return answer([{id:actor,full_name:'Administradora Demo',email:'demo@rayco.invalid',role:'ADMIN'}]);
 if(name==='vehiculos')return answer([]);
 if(name==='caja_finance_daily')return answer(daily());
 if(name==='caja_owner_withdraw'){if(!operations.has(body.p_operation_id))operations.set(body.p_operation_id,{movementId:move(Number(body.p_amount),'owner_withdrawal','egreso').id});return answer(operations.get(body.p_operation_id));}
 if(name==='caja_close_day'){if(!closures.some(c=>c.id===body.p_operation_id))closures.push({id:body.p_operation_id,day,expected_cash:balance(),counted_cash:body.p_counted_cash,difference:Number(body.p_counted_cash)-balance(),reason:body.p_reason,created_at:new Date().toISOString(),reopened_at:null});return answer(closures.at(-1));}
 if(name==='caja_reopen_day'){closures.find(c=>c.id===body.p_closure_id).reopened_at=new Date().toISOString();return answer({reopened:true});}
 return previous(input,init);
};
lab.router.addRoute({path:'/caja-chica',component:CajaChicaView});
Object.assign(window,{phase26Lab:{ledger,groups,closures,calls,daily,ready:true}});
await lab.router.replace('/facturacion');
