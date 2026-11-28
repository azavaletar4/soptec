// Transporte sintético de revisión visual. Nunca se importa desde producción.
import {classifyBillingState,presentationBucket} from '../../src/lib/billingCycle';
export function installPhase3Lab(invoices:any[],payments:any[],audit:any[]){
 const year=new Date().getFullYear(),bases=[...invoices];
 for(const [n,base] of bases.entries())for(let m=1;m<=12;m++){
  if(m===Number(base.period_start.slice(5,7)))continue;
  const variant=(m+n)%7,amount=base.amount,paid=variant===0||variant===4?amount:variant===1?20:0;
  invoices.push({...base,id:`60000000-0000-0000-${String(n).padStart(4,'0')}-${String(m).padStart(12,'0')}`,invoice_number:`SYN-${n+1}-${m}`,period_start:`${year}-${String(m).padStart(2,'0')}-01`,period_end:`${year}-${String(m).padStart(2,'0')}-${new Date(year,m,0).getDate()}`,amount_paid:paid,amount_due:variant===5?0:amount-paid,status:variant===5?'exonerada':paid===amount?'paid':'pending',finance_reconciled:true,demoState:['pagado','parcial','vencido','pendiente','adelantado','exonerado','sin_facturacion'][variant]});
 }
 for(let m=1;m<=4;m++)invoices.push({...bases[0],id:`70000000-0000-0000-0000-${String(m).padStart(12,'0')}`,invoice_number:`SYN-NEXT-${m}`,period_start:`${year+1}-${String(m).padStart(2,'0')}-01`,period_end:`${year+1}-${String(m).padStart(2,'0')}-${new Date(year+1,m,0).getDate()}`,amount:70,amount_paid:0,amount_due:70,status:'pending',finance_reconciled:true});
 const previous=globalThis.fetch,answer=(data:unknown)=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}}),operations=new Map<string,unknown>();
 const history=(contract:string)=>({payments:payments.filter(p=>p.contract_id===contract),adjustments:audit.filter(a=>a.contract_id===contract&&a.tipo),audit:audit.filter(a=>a.contract_id===contract)});
 const cell=(rows:any[],m:number)=>{const items=rows.filter(i=>Number(i.period_start.slice(5,7))===m&&i.demoState!=='sin_facturacion'),amount=items.reduce((n,i)=>n+Number(i.amount),0),paid=items.reduce((n,i)=>n+Number(i.amount_paid),0),due=items.reduce((n,i)=>n+Number(i.amount_due),0);return {month:m,amount:amount.toFixed(2),paid:paid.toFixed(2),due:due.toFixed(2),invoiceCount:items.length,overdue:items.some(i=>i.amount_due>0&&i.due_date<todayISO),state:!items.length?'sin_facturacion':due===0?(items[0].status==='exonerada'?'exonerado':items[0].demoState==='adelantado'?'adelantado':'pagado'):paid>0?'parcial':items[0].demoState==='pendiente'?'pendiente':'vencido',unreconciled:items.some(i=>!i.finance_reconciled),promotion:items.some(i=>i.demoPromotion)}};
 // Fase 7C: condiciones comerciales/cobranza de demostración por fila (índice n),
 // usando el MISMO algoritmo real (classifyBillingState/presentationBucket) que
 // src/lib/billingCycle.ts - nunca una aproximación visual separada de la lógica real.
 const todayISO=new Date().toISOString().slice(0,10);
 const isoDaysAgo=(n:number)=>{const d=new Date();d.setDate(d.getDate()-n);return d.toISOString().slice(0,10);};
 const oneMonthAgo=(iso:string)=>{const [y,m,day]=iso.split('-').map(Number);const d=new Date(Date.UTC(y,m-2,day));return d.toISOString().slice(0,10);};
 const dayOf=(iso:string)=>Number(iso.slice(8,10));
 // legacyBillingDay: simula service_contracts.billing_day (fase 2/119, "día de
 // emisión") - hallazgo real de fase 8: 667/769 contratos activos YA tienen un
 // valor ahi, dato reutilizable como SUGERENCIA (nunca confirmado solo) para
 // precargar el formulario cuando todavia no hay modalidad/dia de cobranza.
 const billingDemo=(n:number):{modality:'adelantado'|'cumplido'|null;billingDay:number|null;graceDays:number|null;lastPayment:string|null;debtHold:string;legacyBillingDay:number|null;isCourtesy:boolean;courtesyReason:string|null}=>{
  switch(n){
   case 0:{const lp=isoDaysAgo(20);return {modality:'adelantado',billingDay:dayOf(lp),graceDays:7,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(lp),isCourtesy:false,courtesyReason:null};}
   case 1:{const lp=oneMonthAgo(todayISO);return {modality:'adelantado',billingDay:dayOf(todayISO),graceDays:7,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(todayISO),isCourtesy:false,courtesyReason:null};}
   case 2:{const due=isoDaysAgo(3),lp=oneMonthAgo(due);return {modality:'adelantado',billingDay:dayOf(due),graceDays:7,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(due),isCourtesy:false,courtesyReason:null};}
   case 3:{const due=isoDaysAgo(10),lp=oneMonthAgo(due);return {modality:'adelantado',billingDay:dayOf(due),graceDays:7,lastPayment:lp,debtHold:'suspended',legacyBillingDay:dayOf(due),isCourtesy:false,courtesyReason:null};}
   case 4:{const lp=isoDaysAgo(5);return {modality:'cumplido',billingDay:dayOf(lp),graceDays:0,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(lp),isCourtesy:false,courtesyReason:null};}
   case 5:{const lp=oneMonthAgo(todayISO);return {modality:'cumplido',billingDay:dayOf(todayISO),graceDays:0,lastPayment:lp,debtHold:'pending',legacyBillingDay:dayOf(todayISO),isCourtesy:false,courtesyReason:null};}
   // Sin configurar PERO con día de emisión legacy real (caso real de fase 8).
   case 6:return {modality:null,billingDay:null,graceDays:null,lastPayment:null,debtHold:'none',legacyBillingDay:15,isCourtesy:false,courtesyReason:null};
   // Sin configurar y sin ningún dato legacy (nunca se inventa un día aquí).
   case 7:return {modality:null,billingDay:null,graceDays:null,lastPayment:null,debtHold:'none',legacyBillingDay:null,isCourtesy:false,courtesyReason:null};
   // Cortesía confirmada, sin modalidad (nunca "sin configurar" - fase 10).
   case 8:return {modality:null,billingDay:null,graceDays:null,lastPayment:null,debtHold:'none',legacyBillingDay:null,isCourtesy:true,courtesyReason:'Módem de oficina'};
   // Cortesía confirmada CON modalidad ya definida - la cortesía igual gana.
   case 9:{const due=isoDaysAgo(10),lp=oneMonthAgo(due);return {modality:'adelantado',billingDay:dayOf(due),graceDays:7,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(due),isCourtesy:true,courtesyReason:'Familiar con beneficio'};}
   default:{const future=new Date();future.setDate(future.getDate()+3+(n%3)*7);const lp=oneMonthAgo(future.toISOString().slice(0,10));return {modality:'adelantado',billingDay:dayOf(lp),graceDays:7,lastPayment:lp,debtHold:'none',legacyBillingDay:dayOf(lp),isCourtesy:false,courtesyReason:null};}
  }
 };
 const collectionOf=(demo:ReturnType<typeof billingDemo>)=>{
  if(demo.isCourtesy)return {bucket:'cortesia',nextDueDate:null,graceEndDate:null,eligibleForSuspension:false,lastPaymentDate:demo.lastPayment};
  if(!demo.modality||!demo.billingDay||!demo.lastPayment)return {bucket:'sin_configurar',nextDueDate:null,graceEndDate:null,eligibleForSuspension:false,lastPaymentDate:null};
  const r=classifyBillingState({modality:demo.modality,billingDay:demo.billingDay,graceDays:demo.graceDays??undefined},demo.lastPayment,todayISO,false);
  return {bucket:presentationBucket(r),nextDueDate:r.nextDueDate,graceEndDate:r.graceEndDate,eligibleForSuspension:r.eligibleForSuspension,lastPaymentDate:demo.lastPayment};
 };
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href),body=init.body?JSON.parse(String(init.body)):{};
  const name=url.pathname.split('/').at(-1);
  if(name==='finance_pon_matrix'){
   let rows=bases.filter(b=>b.service_contracts.zone_id===body.p_zone).map((b,n)=>{const inv=invoices.filter(i=>i.contract_id===b.contract_id&&Number(i.period_start.slice(0,4))===body.p_year&&i.finance_reconciled);const demo=billingDemo(n);demo.isCourtesy=!!b.service_contracts.is_courtesy;return {id:b.contract_id,client_id:b.client_id,customer:b.clients.first_name+' '+b.clients.last_name,client_code:'DROP-'+String(n+1).padStart(3,'0'),contract_number:b.service_contracts.contract_number,service_type:n===1?'solo_iptv':b.service_contracts.service_type,plan:b.service_contracts.plans.name,monthly_fee:String(b.service_contracts.monthly_fee??b.amount),status:'active',technical_state:'sin_verificar',months:Array.from({length:12},(_,m)=>cell(inv,m+1)),billing_modality:demo.modality,billing_day:demo.billingDay,grace_days:demo.graceDays,legacy_billing_day:demo.legacyBillingDay,is_courtesy:demo.isCourtesy,courtesy_reason:demo.courtesyReason,debt_hold_status:demo.debtHold,last_payment_date:demo.lastPayment,collection:collectionOf(demo)};});
   const query=String(body.p_search??'').toLowerCase();rows=rows.filter(r=>(r.customer+' '+r.client_code+' '+r.contract_number).toLowerCase().includes(query)&&(!body.p_state||r.months.some(c=>c.state===body.p_state)));
   const sum=(field:string)=>rows.reduce((n,r)=>n+r.months.reduce((v,c)=>v+Number((c as any)[field]),0),0).toFixed(2);
   return answer({rows:rows.slice((body.p_page-1)*25,body.p_page*25),total:rows.length,totals:{billed:sum('amount'),paid:sum('paid'),due:sum('due'),received:String(payments.filter(p=>!p.reversed_at).reduce((n,p)=>n+Number(p.amount),0))},monthlyTotals:Array.from({length:12},(_,m)=>({month:m+1,amount:rows.reduce((n,r)=>n+Number(r.months[m].amount),0),paid:rows.reduce((n,r)=>n+Number(r.months[m].paid),0),due:rows.reduce((n,r)=>n+Number(r.months[m].due),0)}))});
  }
  if(name==='finance_month_detail'){const inv=invoices.filter(i=>i.contract_id===body.p_contract&&Number(i.period_start.slice(0,4))===body.p_year&&Number(i.period_start.slice(5,7))===body.p_month&&i.demoState!=='sin_facturacion');return answer({invoices:inv,payments:payments.filter(p=>p.contract_id===body.p_contract&&p.invoiceIds?.some((id:string)=>inv.some(i=>i.id===id))).map(p=>({...p,applied:p.amount})),adjustments:audit.filter(a=>inv.some(i=>i.id===a.invoice_id)&&a.tipo)});}
  if(name==='finance_history')return answer(history(body.p_contract_id));
  if(['finance_reverse_payment','finance_apply_advance','finance_promo_3_1','finance_set_monthly_fee'].includes(name??'')){
   if(operations.has(body.p_operation_id))return answer(operations.get(body.p_operation_id));
   if(name==='finance_reverse_payment'){const p=payments.find(p=>p.id===body.p_payment_id);if(p){p.reversed_at=new Date().toISOString();p.reversal_reason=body.p_reason;for(const allocation of p.allocations??[]){const i=invoices.find(i=>i.id===allocation.id);i.amount_paid-=allocation.amount;i.amount_due+=allocation.amount;i.status='pending';}p.credit_remaining=0;}}
   if(name==='finance_apply_advance'){const p=payments.find(p=>p.id===body.p_payment_id);let remaining=Number(body.p_amount);for(const i of invoices.filter(i=>body.p_invoice_ids.includes(i.id)).sort((a,b)=>a.period_start.localeCompare(b.period_start))){const applied=Math.min(remaining,i.amount_due);i.amount_paid+=applied;i.amount_due-=applied;i.status=i.amount_due?'pending':'paid';remaining-=applied;p.allocations??=[];p.allocations.push({id:i.id,amount:applied});}p.credit_remaining=Number(p.credit_remaining)-Number(body.p_amount);}
   if(name==='finance_promo_3_1'){const selected=invoices.filter(i=>body.p_invoice_ids.includes(i.id)).sort((a,b)=>a.period_start.localeCompare(b.period_start));const amount=selected.slice(0,3).reduce((n,i)=>n+i.amount_due,0);selected.forEach((i,n)=>{i.amount_paid=n<3?i.amount:0;i.amount_due=0;i.status=n<3?'paid':'exonerada';i.demoPromotion=n===3;});payments.push({id:body.p_operation_id,contract_id:body.p_contract_id,amount:String(amount),method:body.p_method,reference:body.p_reference,received_at:new Date().toISOString(),collector:'Administradora Demo',credit_remaining:0,invoiceIds:selected.slice(0,3).map(i=>i.id),allocations:selected.slice(0,3).map(i=>({id:i.id,amount:i.amount}))});audit.push({contract_id:body.p_contract_id,invoice_id:selected[3]?.id,tipo:'promo_4to_gratis',monto:selected[3]?.amount});}
   if(name==='finance_set_monthly_fee'){const b=bases.find(b=>b.contract_id===body.p_contract_id);b.service_contracts.monthly_fee=body.p_amount;}
   const result={operationId:body.p_operation_id};operations.set(body.p_operation_id,result);return answer(result);
  }
  const result=await previous(input,init);
  if(name==='service_contracts'){const data=await result.json();return answer([...new Map(data.map((r:any)=>[r.id,r])).values()].slice(0,2));}
  if(name==='finance_dashboard'){const data=await result.json();return answer({...data,received:String(payments.filter(p=>!p.reversed_at).reduce((n,p)=>n+Number(p.amount),0)),series:Array.from({length:12},(_,m)=>({month:`${year}-${String(m+1).padStart(2,'0')}-01`,billed:invoices.filter(i=>Number(i.period_start.slice(5,7))===m+1).reduce((n,i)=>n+i.amount,0).toFixed(2),received:payments.filter(p=>!p.reversed_at&&Number(p.received_at.slice(5,7))===m+1).reduce((n,p)=>n+Number(p.amount),0).toFixed(2)})),zones:[{name:'PON Norte',amount:String(payments.filter(p=>!p.reversed_at).reduce((n,p)=>n+Number(p.amount),0))}],services:[{service_type:'internet_combo',amount:String(invoices.filter(i=>i.contract_id!==bases[1].contract_id).reduce((n,i)=>n+i.amount,0))},{service_type:'solo_iptv',amount:String(invoices.filter(i=>i.contract_id===bases[1].contract_id).reduce((n,i)=>n+i.amount,0))}],daily:payments.map(p=>({day:p.received_at.slice(0,10),collector:'Administradora Demo',method:p.method,received:p.amount,reversed:p.reversed_at?p.amount:'0',net:p.reversed_at?'0':p.amount}))});}
  if(url.pathname.endsWith('/api/invoices/payments')||url.pathname.endsWith('/invoices/payments')){const data=await result.json(),p=payments.find(p=>p.id===body.requestId);if(p){p.contract_id=body.contractId;p.invoiceIds=body.invoiceIds;p.collector='Administradora Demo';p.credit_remaining=data.credit;p.allocations=body.invoiceIds.map((id:string)=>({id,amount:Number(data.applied)/Math.max(1,body.invoiceIds.length)}));}return answer(data);}
  return result;
 };
}
