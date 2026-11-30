// Real app and router, synthetic transport from scripts/finance32-preview.mjs.
import {spawn} from 'node:child_process';
import {mkdir,writeFile,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const out=resolve('docs/finanzas-aclaraciones-post34-20261130');
await mkdir(out,{recursive:true});
const profile=await mkdtemp(join(tmpdir(),'rayco-post34-'));
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
let ws,n=0;
const pending=new Map(),errors=[],externalRequests=[],checks=[];
try{
 const endpoint=await new Promise((res,rej)=>{const timer=setTimeout(()=>rej(Error('CHROME_TIMEOUT')),20000);let s='';chrome.stderr.on('data',b=>{s+=b;const m=s.match(/DevTools listening on (ws:\/\/\S+)/);if(m){clearTimeout(timer);res(m[1]);}});chrome.on('error',e=>{clearTimeout(timer);rej(e);});});
 ws=new WebSocket(endpoint);await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
 const send=(method,params={},sessionId)=>new Promise((res,rej)=>{const id=++n,timer=setTimeout(()=>{pending.delete(id);rej(Error('CDP_TIMEOUT_'+method));},25000);pending.set(id,{res:r=>{clearTimeout(timer);res(r);},rej});ws.send(JSON.stringify({id,method,params,sessionId}));});
 ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id){const p=pending.get(r.id);if(p){pending.delete(r.id);r.error?p.rej(Error(JSON.stringify(r.error))):p.res(r.result);}}else if(r.method==='Runtime.exceptionThrown')errors.push(r.params.exceptionDetails.exception?.description??r.params.exceptionDetails.text);else if(r.method==='Runtime.consoleAPICalled'&&r.params.type==='error')errors.push(r.params.args.map(a=>a.value??a.description).join(' '));else if(r.method==='Network.requestWillBeSent'&&/^https?:/.test(r.params.request.url)&&new URL(r.params.request.url).origin!=='http://127.0.0.1:5192')externalRequests.push(r.params.request.url);};
 const {targetInfos}=await send('Target.getTargets'),target=targetInfos.find(t=>t.type==='page'),{sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
 const c=(method,params={})=>send(method,params,sessionId);
 await c('Runtime.enable');await c('Page.enable');await c('Network.enable');
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
 const until=async expression=>{for(let i=0;i<180;i++){if(await ev(expression))return;await new Promise(r=>setTimeout(r,100));}throw Error('WAIT_FAILED '+expression+' '+await ev('document.body.innerText.slice(-1800)'));};
 const check=async(label,expression,expected=true)=>{assert.deepEqual(await ev(expression),expected,label);checks.push(label);};
 const click=async text=>ev(`{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('BUTTON_MISSING');b.click();}`);
 const input=async(selector,value)=>ev(`{const i=document.querySelector(${JSON.stringify(selector)});i.value=${JSON.stringify(value)};i.dispatchEvent(new Event(i.tagName==='SELECT'?'change':'input',{bubbles:true}));}`);
 const shot=async name=>{await new Promise(r=>setTimeout(r,450));const s=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,name+'.png'),Buffer.from(s.data,'base64'));console.log('CAPTURE '+name);};
 const size=async width=>c('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:1000,deviceScaleFactor:1,mobile:width===390});
 await size(1366);await c('Page.navigate',{url:'http://127.0.0.1:5192/facturacion'});
 await until('window.finance31?.realMain&&document.querySelectorAll(".finance-control-cards button").length===5&&!document.querySelector(".finance-control-cards button:disabled")');
 await check('Real app, router and synthetic transport','window.finance31.realRouter&&window.finance31.synthetic');
 await check('New charges exclude opening balances','document.querySelectorAll(".finance-dashboard-metrics article")[2].innerText.includes("sin saldo inicial")');
 await check('Pending and overdue include opening balances','[...document.querySelectorAll(".finance-dashboard-metrics article")].slice(3).every(e=>e.innerText.includes("Incluye saldo inicial heredado"))');
 await check('Issued invoices distinguished from projections','document.querySelector(".finance-control-cards button.blue").innerText.includes("Solo facturas ya emitidas")&&document.querySelector(".finance-visual-grid").innerText.includes("modalidad de facturación")');
 await shot('01-inicio-1366');
 await click('Morosidad');await until('document.querySelector(".finance-debt-strip")');
 const general=await ev('document.querySelector(".finance-debt-strip").innerText');
 await check('General scope visible','document.querySelector(".finance-debt-strip").innerText.includes("Total general:")&&document.querySelector(".finance-debt-strip").innerText.includes("todas las situaciones")');
 await check('Filtered units visible','document.querySelector(".finance-debt-table+.finance-pagination").innerText.includes("Resultados filtrados:")&&document.querySelector(".finance-table-tools").innerText.includes("contratos")');
 await shot('02-morosidad-confirmada');
 await input('[aria-label="Situación de cobranza"]','uncertain');
 await check('General scope unchanged by situation filter','document.querySelector(".finance-debt-strip").innerText',general);
 await check('Unreconciled filter still blocks collection','[...document.querySelectorAll(".finance-row-actions button")].filter(b=>b.textContent==="Cobrar").every(b=>b.disabled)');
 await shot('03-morosidad-por-conciliar');
 await click('Por mensualidad');
 await check('Invoice units in export','document.querySelector(".finance-table-tools").innerText.includes("mensualidades")');
 await click('Facturas');await until('document.querySelector(".finance-context-menu")');
 await input('.finance-filters select','range');
 await check('Date range help is visible','document.querySelector(".finance-help[role=note]").innerText.includes("fecha en que la factura quedó registrada")&&[...document.querySelectorAll(".finance-filters label")].some(e=>e.textContent.includes("Desde"))');
 await check('Issue and due column tooltip','[...document.querySelectorAll("th")].some(e=>e.textContent==="Emisión / vencimiento"&&e.title.includes("recuperación")&&e.title.includes("facturas automáticas"))');
 await shot('04-facturas-fechas');
 // Explicit attribution and batch edge cases, entirely synthetic.
 await ev(`{
 const f=window.finance31.financialEvents,inv=window.financeLab.invoices[0],date=new Date().toISOString();
 const add=(id,accion,actor_id,nuevo,entidad_id='synthetic-missing-document')=>f.push({id,accion,actor_id,nuevo,entidad_id,tabla:'invoices',created_at:date,anterior:null,motivo:id});
 add('synthetic-batch-500','auto_generation_batch',null,{systemGenerated:true,payload:{contractIds:Array.from({length:500},(_,n)=>'synthetic-contract-'+n)}});
 add('synthetic-batch-24','auto_generation_batch',null,{systemGenerated:true,payload:{contractIds:Array.from({length:24},(_,n)=>'synthetic-contract-'+(n+500))}});
 add('synthetic-linked-auto','auto_generated',null,{systemGenerated:true},inv.id);
 add('synthetic-unknown-actor','auto_generated',null,{systemGenerated:false});
 add('synthetic-string-flag','auto_generated',null,{systemGenerated:'true'});
 add('synthetic-human','auto_generated','00000000-0000-0000-0000-000000000001',{systemGenerated:true},inv.id);
 add('synthetic-unknown-id','auto_generated','synthetic-actor-unresolved',{systemGenerated:true},inv.id);
 add('synthetic-batch-no-count','auto_generation_batch',null,{systemGenerated:true});
 }`);
 await click('Auditoría');await until('document.querySelector(".finance-timeline")?.innerText.includes("synthetic-batch-500")');
 const row=id=>`[...document.querySelectorAll('.finance-timeline li')].find(e=>[...e.querySelectorAll('p')].some(p=>p.textContent===${JSON.stringify(id)}))`;
 await check('Friendly batch label and count 500',`${row('synthetic-batch-500')}.innerText.includes('Lote de 500 contratos')&&${row('synthetic-batch-500')}.innerText.includes('Lote de generación automática')`);
 await check('Friendly batch count 24',`${row('synthetic-batch-24')}.innerText.includes('Lote de 24 contratos')`);
 await check('Batch has no missing-client warning',`!${row('synthetic-batch-500')}.innerText.includes('Cliente sin vínculo')`);
 await check('System only with explicit boolean and null actor',`${row('synthetic-linked-auto')}.querySelector('p').innerText.startsWith('Sistema')&&${row('synthetic-unknown-actor')}.querySelector('p').innerText.startsWith('Responsable no identificado')&&${row('synthetic-string-flag')}.querySelector('p').innerText.startsWith('Responsable no identificado')`);
 await check('Human actor preserved despite system flag',`${row('synthetic-human')}.querySelector('p').innerText.startsWith('Administradora Demo')&&${row('synthetic-unknown-id')}.querySelector('p').innerText.startsWith('synthetic-actor-unresolved')`);
 await check('Single document with missing link distinguished',`${row('synthetic-unknown-actor')}.innerText.includes('Cliente sin vínculo disponible')&&!${row('synthetic-linked-auto')}.innerText.includes('Cliente sin vínculo disponible')`);
 await check('No invented batch size',`${row('synthetic-batch-no-count')}.innerText.includes('cantidad de contratos no disponible')`);
 await shot('05-auditoria-lotes');
 await ev(`${row('synthetic-batch-500')}.querySelector('details').open=true`);
 await check('Technical event type retained',`${row('synthetic-batch-500')}.querySelector('.finance-event-reference').innerText.includes('auto_generation_batch')`);
 await shot('06-auditoria-detalle');
 for(const width of [1366,1920,390])for(const label of ['Inicio','Facturas','Morosidad','Auditoría']){
  await size(width);await click(label);await new Promise(r=>setTimeout(r,700));
  await check('No horizontal page overflow '+label+' '+width,'document.documentElement.scrollWidth<=document.documentElement.clientWidth+2');
  if(width===390){
   const name=label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
   await ev('window.scrollTo(0,0)');await shot('movil-'+name);
   const selector=label==='Inicio'?'.finance-control':label==='Facturas'?'.finance-help[role=note]':label==='Morosidad'?'.finance-debt-strip':'.finance-timeline';
   await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'});window.scrollBy(0,-90)`);await shot('movil-'+name+'-aclaracion');
   if(label==='Inicio'){await ev('document.querySelector(".finance-visual-grid").scrollIntoView({block:"start"});window.scrollBy(0,-90)');await shot('movil-ciclos-previstos');}
  }
 }
 assert.deepEqual(errors,[]);assert.deepEqual(externalRequests,[]);
 const result={status:'PASS',checks:checks.length,assertions:checks,errors,externalRequests,productionRequests:0,transport:'Sintético aislado, URL .invalid y CSP sin conexiones externas',url:'http://127.0.0.1:5192/facturacion',viewports:[1366,1920,390],at:new Date().toISOString()};
 await writeFile(join(out,'NAVEGADOR.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:'PASS',checks:checks.length,externalRequests:0}));
}catch(e){await writeFile(join(out,'NAVEGADOR-ERROR.json'),JSON.stringify({error:String(e),errors,externalRequests},null,2));throw e;}finally{ws?.close();chrome.kill();}
