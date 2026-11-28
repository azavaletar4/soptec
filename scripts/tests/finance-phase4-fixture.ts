// Solo laboratorio offline. Los algoritmos contables reales se prueban en SQL.
import {penCents,penDecimal,limaDate} from '../../src/lib/financeMoney';
import type {FinanceReceipt,ReceiptDocument} from '../../src/lib/financeReceipts';
import {makeReceiptPdf} from '../../src/lib/receiptPdf';
import logo from '../../src/assets/logo-icon.png';
export async function installPhase4Lab(invoices:any[],payments:any[],audit:any[]){
 const previous=globalThis.fetch,documents=new Map<string,ReceiptDocument>(),calls:string[]=[];
 const actor='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';let counter=0;
 const answer=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href),body=init.body?JSON.parse(String(init.body)):{},name=url.pathname.split('/').at(-1);calls.push(name??'');
  if(name==='finance_receipt'){const p=payments.find(p=>p.id===body.p_payment_id),document=documents.get(body.p_payment_id);if(!p||!document)return answer({message:'Pago anterior sin constancia numerada.'},400);return answer({document:structuredClone(document),reversal:p.reversed_at?{at:p.reversed_at,by:p.reversed_by??other,reason:p.reversal_reason}:null});}
  if(name==='finance_daily_collections'){
   const all=payments.flatMap(p=>{const d=documents.get(p.id);if(!d)return[];const original={id:p.id,receipt_number:d.number,collector_id:p.created_by,method:p.method,reference:p.reference,zone_id:p.zone_id,collector:d.metadata.collector,customer:d.metadata.client.name,contract:d.metadata.contract,zone:d.metadata.zone,reversed_at:p.reversed_at??null};return [{...original,occurred:p.received_at,amount:String(p.amount),kind:'received',actor_id:p.created_by,advance:d.creditGenerated},...(p.reversed_at?[{...original,occurred:p.reversed_at,amount:penDecimal(-penCents(p.amount)),kind:'reversed',actor_id:p.reversed_by??other,advance:'0.00'}]:[])];}).filter(r=>limaDate(new Date(r.occurred))>=body.p_from&&limaDate(new Date(r.occurred))<=body.p_to&&(!body.p_zone||r.zone_id===body.p_zone)&&(!body.p_collector||r.collector_id===body.p_collector)).sort((a,b)=>b.occurred.localeCompare(a.occurred)||a.id.localeCompare(b.id)||a.kind.localeCompare(b.kind));
   const sum=(rows:any[],kind?:string)=>penDecimal(rows.filter(r=>!kind||r.kind===kind).reduce((n,r)=>n+penCents(r.amount),0));const totals=(rows:any[])=>({received:sum(rows,'received'),reversed:penDecimal(-penCents(sum(rows,'reversed'))),net:sum(rows)});
   const administrators=[...new Set(all.map(r=>r.collector_id))].map(id=>({collector_id:id,collector:all.find(r=>r.collector_id===id)?.collector,...totals(all.filter(r=>r.collector_id===id))}));
   return answer({total:all.length,rows:all.slice((body.p_page-1)*50,body.p_page*50),totals:{...totals(all),payments:all.filter(r=>r.kind==='received').length,reversals:all.filter(r=>r.kind==='reversed').length,advancesReceived:penDecimal(all.filter(r=>r.kind==='received').reduce((n,r)=>n+penCents(r.advance),0))},methods:['cash','yape','plin','transfer','other'].map(method=>({method,...totals(all.filter(r=>r.method===method))})),administrators,collectors:[{id:actor,name:'Administradora Demo'},{id:other,name:'Luis Demo'}]});
  }
  const isPayment=url.pathname.endsWith('/invoices/payments');
  const before=isPayment?structuredClone(invoices.filter(i=>i.contract_id===body.contractId)):[];
  const result=await previous(input,init);
  if(isPayment&&result.ok){const data=await result.json();if(!documents.has(data.paymentId)){
   const p=payments.find(p=>p.id===data.paymentId),base=before[0];if(p&&base){const periods=before.filter(i=>body.invoiceIds.includes(i.id)).map(i=>{const current=invoices.find(v=>v.id===i.id);return{invoiceId:i.id,invoice:i.invoice_number,start:i.period_start,end:i.period_end,amount:String(i.amount),applied:penDecimal(penCents(i.amount_due)-penCents(current.amount_due)),balanceAfter:String(current.amount_due)};}).filter(i=>penCents(i.applied)>0),early=periods.some(i=>i.start>limaDate());counter++;
    p.created_by=actor;p.zone_id=base.service_contracts.zone_id;
    documents.set(p.id,{version:1,number:`RCI-${limaDate().slice(0,4)}-${String(counter).padStart(8,'0')}`,business:'Comunicaciones Rayco',paymentId:p.id,receivedAt:p.received_at,amount:penDecimal(penCents(p.amount)),method:p.method,reference:p.reference||null,collectorId:actor,kind:periods.some(i=>penCents(i.balanceAfter)>0)?'parcial':early||penCents(data.credit)>0?'adelantado':'completo',inAdvance:early,applied:penDecimal(penCents(data.applied)),creditGenerated:penDecimal(penCents(data.credit)),contractBalanceAfter:penDecimal(invoices.filter(i=>i.contract_id===body.contractId&&i.status!=='cancelled').reduce((n,i)=>n+penCents(i.amount_due),0)),metadata:{client:{name:base.clients.first_name+' '+base.clients.last_name,document:base.clients.document_number},contract:base.service_contracts.contract_number,cintillo:'DROP-DEMO',service:base.service_contracts.service_type,plan:base.service_contracts.plans.name,monthlyFee:String(base.amount),zone:base.service_contracts.zones.name,collector:'Administradora Demo',currency:'PEN',timezone:'America/Lima'},periods,notice:'EJEMPLO CON DATOS SINTETICOS. Constancia interna de pago. No es un comprobante tributario ni electrónico SUNAT.'});
   }
  }return answer(data);}
  return result;
 };
 const seed=(n:number,amount:string,selected:any[],method='cash')=>globalThis.fetch('/api/invoices/payments',{method:'POST',body:JSON.stringify({requestId:`81000000-0000-0000-0000-${String(n).padStart(12,'0')}`,contractId:selected[0]?.contract_id??invoices[0].contract_id,invoiceIds:selected.map(i=>i.id),amount,method,reference:method==='cash'?'':`DEMO-OP-${n}`,reason:'Cobro sintético para revisión de recibos'})});
 await seed(1,'20.00',[invoices[2]]);await seed(2,'100.00',[],'yape');await seed(3,'140.00',invoices.filter(i=>i.invoice_number==='SYN-NEXT-1'||i.invoice_number==='SYN-NEXT-2'),'plin');await seed(4,'10.00',[invoices[3]],'transfer');
 const second=payments.find(p=>p.id==='81000000-0000-0000-0000-000000000003');second.created_by=other;const secondDoc=documents.get(second.id)!;secondDoc.collectorId=other;secondDoc.metadata.collector='Luis Demo';
 await globalThis.fetch('https://finance-lab.invalid/rest/v1/rpc/finance_reverse_payment',{method:'POST',body:JSON.stringify({p_operation_id:'82000000-0000-0000-0000-000000000001',p_payment_id:'81000000-0000-0000-0000-000000000004',p_reason:'Corrección sintética; conservar la constancia original'})});
 Object.assign(window,{financePhase4Lab:{documents,calls,actor,other,async longPdf(){const sample=structuredClone(documents.values().next().value!);sample.periods=Array.from({length:50},(_,n)=>({...sample.periods[0]!,invoice:`DEMO-LARGO-${n+1}`}));return makeReceiptPdf({document:sample,reversal:null},logo);},get counter(){return counter}}});
}
