import {installPhase4Lab} from './finance-phase4-fixture';
import {installPhase3Lab} from './finance-phase3-fixture';
// Entrada EXCLUSIVA de laboratorio. No se importa desde src/main ni router real.
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { createRouter, createWebHashHistory, RouterView } from 'vue-router';
import { useAuthStore } from '../../src/stores/auth';
import { useScheduleAlertsStore } from '../../src/stores/scheduleAlerts';
import FacturacionView from '../../src/views/facturacion/FacturacionView.vue';
import CortesView from '../../src/views/facturacion/CortesView.vue';
import '../../src/style.css';
const client='20000000-0000-0000-0000-000000000001',contract='10000000-0000-0000-0000-000000000001';
const stamp=new Date(),month=stamp.toISOString().slice(0,7);
const invoices=Array.from({length:(window as any).__finance32RealApp?360:96},(_,n)=>({id:`30000000-0000-0000-0000-${String(n+1).padStart(12,'0')}`,invoice_number:`DEMO-2026-${String(n+1).padStart(4,'0')}`,client_id:client,contract_id:contract,amount:70+(n%3)*10,amount_paid:n<2?70+(n%3)*10:n===2?20:null,amount_due:n<2?0:n===2?70:70+(n%3)*10,status:n<2?'paid':'pending',due_date:month+'-08',period_start:month+'-01',period_end:month+'-30',created_at:month+'-01T15:00:00Z',updated_at:month+'-01T15:00:00Z',finance_reconciled:n!==7,paid_at:n<2?stamp.toISOString():null,payment_method:n<2?'cash':null,notes:'Datos sintéticos para revisión local',created_by:null,clients:{id:client,first_name:['Valeria','Mateo','Lucía','Andrés','Camila','Diego','Sofía','Bruno'][n%8],last_name:'Ejemplo',document_number:'DEMO'},service_contracts:{id:contract,contract_number:'CTR-DEMO-001',zone_id:`40000000-0000-0000-0000-${String(n%3+1).padStart(12,'0')}`,service_type:'internet_combo',zones:{id:'40000000-0000-0000-0000-000000000001',name:['PON Norte','PON Centro','PON Sur'][n%3]},plans:{id:'x',name:n%2?'Internet 100 Mbps':'Dúo 200 Mbps'}}}));
// Identidades coherentes: un titular puede tener dos contratos independientes.
invoices.forEach((i,n)=>{const owner=n===1?0:n;i.client_id=`20000000-0000-0000-0000-${String(owner+1).padStart(12,'0')}`;i.contract_id=`10000000-0000-0000-0000-${String(n+1).padStart(12,'0')}`;i.clients.id=i.client_id;if(n===1)i.clients.first_name='Valeria';i.service_contracts.id=i.contract_id;i.service_contracts.contract_number=`CTR-DEMO-${String(n+1).padStart(3,'0')}`;});
const payments:Record<string,unknown>[]=[],audit:Record<string,unknown>[]=[];
let requests=0;const operations=new Map<string,unknown>();
const answer=(data:unknown,count?:number)=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json',...(count!==undefined?{'Content-Range':`0-${Math.max(0,count-1)}/${count}`}:{})}});
globalThis.fetch=async(input,init={})=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);requests++;
 // file:///D:/ resuelve /api como /D:/api; normalizar solo en este mock offline.
 url.pathname=url.pathname.replace(/^\/[A-Za-z]:\/api\//,'/api/');
 if(url.origin!==location.origin&&url.hostname!=='finance-lab.invalid')throw Error('RED_EXTERNA_BLOQUEADA');
 const body=init.body?JSON.parse(String(init.body)):{};
 if(url.pathname==='/api/invoices/payments'){
  if(operations.has(body.requestId))return answer(operations.get(body.requestId));
  let remaining=Math.round(Number(body.amount)*100);let applied=0;
  for(const i of invoices.filter(i=>body.invoiceIds.includes(i.id))){if(!i.finance_reconciled)return new Response(JSON.stringify({error:'Factura no conciliada'}),{status:409});const value=Math.min(remaining,Math.round(i.amount_due*100));i.amount_paid=(i.amount_paid??0)+value/100;i.amount_due-=value/100;i.status=i.amount_due?'pending':'paid';remaining-=value;applied+=value;}
  const result={paymentId:body.requestId,received:body.amount,applied:(applied/100).toFixed(2),credit:(remaining/100).toFixed(2),reactivation:{attempted:false}};operations.set(body.requestId,result);payments.push({id:body.requestId,amount:body.amount,method:body.method,reference:body.reference,reason:body.reason,created_by:'ADMIN DEMO',received_at:new Date().toISOString()});audit.push({id:audit.length+1,created_at:new Date().toISOString(),accion:'payment',actor_id:'ADMIN DEMO',motivo:body.reason});return answer(result);
 }
 if(url.pathname.includes('/adjustments')&&!url.pathname.includes('/rest/'))return answer({adjustmentId:'DEMO'});
 if(url.pathname.endsWith('/rpc/finance_dashboard'))return answer({billed:String(invoices.reduce((s,i)=>s+i.amount,0)),received:String(payments.reduce((s,p)=>s+Number(p.amount),0)),pending:String(invoices.reduce((s,i)=>s+i.amount_due,0)),overdue:String(invoices.reduce((s,i)=>s+i.amount_due,0)),discounts:'0.00',legacyReported:'150.00',historicalRecovery:'0.00',unreconciled:1,aging:['380.00','90.00','0.00','0.00'],methods:payments.length?[{method:'cash',amount:String(payments.reduce((s,p)=>s+Number(p.amount),0))}]:[],administrators:[]});
 if(url.pathname.endsWith('/rpc/finance_history'))return answer({payments,adjustments:[],audit});
 if(url.pathname.endsWith('/rpc/finance_list')){const q=String(body.p_search??'').toLowerCase();const rows=invoices.filter(i=>(!body.p_status||i.status===body.p_status)&&(!q||`${i.invoice_number} ${i.clients.first_name} ${i.service_contracts.contract_number}`.toLowerCase().includes(q)));return answer({rows,total:rows.length});}
 if(url.pathname.endsWith('/zones'))return answer([{id:'40000000-0000-0000-0000-000000000001',name:'PON Norte'}]);
 if(url.pathname.endsWith('/invoices')){let rows=invoices;if(url.searchParams.get('status'))rows=rows.filter(i=>i.status===url.searchParams.get('status')?.slice(3));if(url.searchParams.get('contract_id'))rows=rows.filter(i=>i.contract_id===url.searchParams.get('contract_id')?.slice(3));return answer(rows,rows.length);}
 if(url.pathname.endsWith('/service_contracts')){const q=(url.searchParams.get('contract_number')??'').replace(/^ilike\./,'').replaceAll('%','').toLowerCase();return answer(invoices.filter(i=>i.service_contracts.contract_number.toLowerCase().includes(q)).map(i=>({id:i.contract_id,contract_number:i.service_contracts.contract_number,client_id:i.client_id})));}
 if(url.pathname==='/api/debt-hold/pending')return answer(invoices.slice(2).map((i,n)=>({id:i.contract_id,client_id:i.client_id,contract_number:i.service_contracts.contract_number,status:'active',service_type:'internet_combo',debt_hold_status:n===1?'suspended':'pending',finance_reconciled_at:null,clients:{...i.clients},plans:{name:i.service_contracts.plans.name},invoices:{id:i.id,invoice_number:i.invoice_number,due_date:i.due_date,amount:i.amount}})));
 if(url.pathname.endsWith('/preview'))return answer({contractId:contract,ontId:null,reasons:['Contrato sin conciliación inicial aprobada.','Relación técnica ambigua. No se ejecutan operaciones.'],technicalState:'unknown',executionEnabled:false});
 if(url.pathname.endsWith('/events'))return answer([{created_at:stamp.toISOString(),event_type:'flagged',detail:'Marca histórica sintética',created_by:null}]);
 if(url.pathname.includes('schedule')||url.pathname.includes('tickets')||url.pathname.includes('installations')||url.pathname.includes('routines')||url.pathname.includes('asistencia'))return answer([]);
 throw Error('SOLICITUD_NO_PREVISTA_'+url.pathname);
};
installPhase3Lab(invoices,payments,audit);
await installPhase4Lab(invoices,payments,audit);
const pinia=createPinia(),app=createApp({render:()=>h(RouterView)});app.use(pinia);
const auth=useAuthStore();auth.role='ADMIN';auth.loading=false;auth.user={id:'00000000-0000-0000-0000-000000000001',email:'admin.demo@rayco.invalid'} as typeof auth.user;
// El layout es el real; se anula solo la suscripción ajena de agenda en QA.
useScheduleAlertsStore().subscribe=()=>{};
useScheduleAlertsStore().unsubscribe=()=>{};
const router=createRouter({history:createWebHashHistory(),routes:[{path:'/',redirect:'/facturacion'},{path:'/facturacion',component:FacturacionView},{path:'/cortes',component:CortesView},{path:'/:pathMatch(.*)*',component:{template:'<p>Vista ajena al laboratorio. Usa Facturación o Cortes.</p>'}}]});
app.use(router);await router.isReady();Object.assign(window,{mountFinance31:()=>app.mount('#app')});
const watermark=document.createElement('div');watermark.textContent='LABORATORIO LOCAL · DATOS SINTÉTICOS · SIN PRODUCCIÓN';watermark.setAttribute('role','status');watermark.style.cssText='position:fixed;bottom:7px;left:50%;transform:translateX(-50%);max-width:94vw;padding:6px 12px;background:#29495f;color:white;border-radius:5px;font:10px system-ui;z-index:100;white-space:nowrap';document.body.appendChild(watermark);
Object.assign(window,{financeLab:{invoices,payments,audit,get requests(){return requests},router,auth,ready:true}});
