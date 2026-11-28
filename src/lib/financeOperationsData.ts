import {supabase} from './supabase';
import {collectPages} from './financeExperience';
import type {Invoice} from '@/types/domain';
export type OperationalContract={id:string;client_id:string;customer:string;contract_number:string;client_code:string;service_type:string;monthly_fee:string;is_courtesy:boolean;zoneId?:string;zoneName?:string;last_payment_date:string|null;collection:{bucket:string;nextDueDate:string|null;graceEndDate:string|null}|null};
export type PaymentPromise={id:string;invoice_id:string;contract_id:string;promised_date:string;amount:string;superseded_at:string|null;cancelled_at:string|null};
export async function readFinancialRows<T>(fetch:(start:number,end:number)=>PromiseLike<{data:unknown;error:{message:string;code?:string}|null}>):Promise<T[]>{
 const rows:T[]=[];for(let start=0;;start+=500){const r=await fetch(start,start+499);if(r.error)throw Object.assign(Error(r.error.message),{code:r.error.code});const page=(r.data??[]) as T[];rows.push(...page);if(page.length<500)return rows;}
}
// Fase 32B: "vigente" exige superseded_at Y cancelled_at ambos null — un
// compromiso cancelado (finance_cancel_payment_promise) nunca debe seguir
// protegiendo un contrato ni mostrarse como pendiente de atender.
export async function readPromises(){try{return {available:true,rows:await readFinancialRows<PaymentPromise>((a,b)=>supabase.from('finance_payment_promises').select('*').is('superseded_at',null).is('cancelled_at',null).order('id').range(a,b))};}catch(e){if(['42P01','PGRST205','PGRST204'].includes((e as {code?:string}).code??''))return {available:false,rows:[] as PaymentPromise[]};throw e;}}
export async function readOperationalSnapshot(zones:{id:string;name:string}[],year:number){
 const contracts:OperationalContract[]=[];
 for(const z of zones){const rows=await collectPages<OperationalContract>(async page=>{const r=await supabase.rpc('finance_pon_matrix',{p_zone:z.id,p_year:year,p_page:page,p_search:'',p_state:''});if(r.error)throw r.error;return r.data;});contracts.push(...rows.map(r=>({...r,zoneId:z.id,zoneName:z.name})));}
 const invoices=await readFinancialRows<Invoice>((a,b)=>supabase.from('invoices').select('*,clients(id,first_name,last_name),service_contracts!contract_id(id,contract_number,zone_id,is_courtesy,zones(id,name))').eq('status','pending').order('id').range(a,b));
 const promises=await readPromises();
 const ids=new Set(contracts.map(c=>c.id));
 return {contracts,invoices:invoices.filter(i=>ids.has(i.contract_id)),promises};
}
