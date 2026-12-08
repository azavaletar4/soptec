import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
// Verificacion funcional real de Zonas > "Con zona, sin NAP" antes de
// preparar el candidato de release (laboratorio minimo, scripts/zonas-pendientes-preview.mjs
// ya corriendo en 127.0.0.1:5299).
const base='http://127.0.0.1:5299', output='docs/evidencias/zonas-pendientes-20261208';
await mkdir(output,{recursive:true});
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-background-networking','--disable-extensions','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--remote-debugging-port=0','--user-data-dir='+await mkdtemp(join(tmpdir(),'rayco-zonas-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
let ws, sequence=0, lastStep='inicio'; const pending=new Map(),errors=[],external=[],checks=[],shots=[];
const check=(value,label)=>{assert(value,label);checks.push(label);};
try {
  const endpoint=await new Promise((resolve,reject)=>{let log='';const timer=setTimeout(()=>reject(Error('Chrome timeout')),20000);chrome.stderr.on('data',b=>{log+=b;const m=log.match(/DevTools listening on (ws:\/\/\S+)/);if(m){clearTimeout(timer);resolve(m[1]);}});chrome.on('error',reject);});
  ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Network.requestWillBeSent'){const u=m.params.request.url;if(!u.startsWith(base)&&!u.startsWith('data:'))external.push(u);}};
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>reject(Error('CDP timeout '+method)),20000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});ws.send(JSON.stringify({id,method,params,sessionId}));});
  const {targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const c=(method,params={})=>send(method,params,sessionId);
  await c('Page.enable');await c('Runtime.enable');await c('Network.enable');await c('Network.setBlockedURLs',{urls:['https://*','wss://*','*192.168.*','*10.15.*']});
  const evaluate=async expression=>{lastStep=expression;const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const until=async expression=>{for(let i=0;i<130;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,75));}console.error(await evaluate('document.body.innerText.slice(0,2000)'));throw Error('UI_TIMEOUT '+expression);};
  const viewport=async(width,height)=>{await c('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<641});await new Promise(r=>setTimeout(r,400));};
  const shot=async name=>{const r=await c('Page.captureScreenshot',{format:'png'});await writeFile(join(output,name+'.png'),Buffer.from(r.data,'base64'));shots.push(name);};
  const noOverflow=async()=>check(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Sin desborde horizontal de página');
  const load=async(query='')=>{await c('Page.navigate',{url:base+'/zonas'+query});await until('!!window.__zonasLab?.router&&document.body.innerText.includes("Con zona, sin NAP")');await until('!document.body.innerText.includes("Cargando...")');};
  const pendingSection=()=>`[...document.querySelectorAll('.table-shell')].find(e=>e.textContent.includes('Con zona, sin NAP'))`;
  const pendingRows=`${pendingSection()}.querySelectorAll('tbody tr')`;

  await viewport(1366,900);await load();

  // 1) Servicio con zona y sin NAP aparece aunque no tenga ONT (este
  //    listado nunca toca olt_onts; CTR-DEMO-0001 no tiene NAP en el
  //    escenario sintetico y debe listarse).
  check(await evaluate(`${pendingSection()}.textContent.includes('CTR-DEMO-0001')`),'Servicio con zona y sin NAP aparece sin necesitar ONT');

  // 2) Servicio con NAP valida (CTR-DEMO-0002, puerto ocupado en el
  //    escenario) NO aparece entre los pendientes.
  check(await evaluate(`!${pendingSection()}.textContent.includes('CTR-DEMO-0002')`),'Servicio con NAP ya asignada no aparece entre los pendientes');

  // 3) Un titular con dos servicios (CTR-DEMO-0003/0004) conserva cada
  //    asignacion por separado — ambos filas, no fusionados en una sola.
  check(await evaluate(`${pendingSection()}.textContent.includes('CTR-DEMO-0003')&&${pendingSection()}.textContent.includes('CTR-DEMO-0004')`),'Mismo titular con 2 servicios: ambos contratos listados por separado');
  check(await evaluate(`${pendingRows}.length`)===5,'Los 5 servicios pendientes del escenario se ven completos, ninguno oculto por paginación: '+await evaluate(`${pendingRows}.length`));

  // 4) Vigentes y retirados distinguidos: 0001/0003/0004/0006 vigentes
  //    (active/suspended), 0005 cancelado/retirado con su propia etiqueta.
  await fillFilter('vigente');
  check(await evaluate(`${pendingSection()}.textContent.includes('CTR-DEMO-0001')&&!${pendingSection()}.textContent.includes('CTR-DEMO-0005')`),'Filtro "Vigentes" excluye el cancelado');
  await fillFilter('retirado');
  check(await evaluate(`${pendingSection()}.textContent.includes('CTR-DEMO-0005')&&!${pendingSection()}.textContent.includes('CTR-DEMO-0001')`),'Filtro "Retirados/cancelados" muestra solo el cancelado');
  await fillFilter('all');
  check(await evaluate(`${pendingSection()}.textContent.includes('Cancelado')`),'Estado "Cancelado" visible con su propia etiqueta, no confundido con vigente');

  // Relacion inconsistente (CTR-DEMO-0007, sin cliente embebido): nunca
  // mostrado como fila con titular inventado, pero tampoco oculto en
  // silencio — se cuenta aparte explícitamente.
  check(await evaluate(`!${pendingSection()}.textContent.includes('CTR-DEMO-0007')`),'Relación inconsistente nunca aparece como fila con titular inventado');
  check(await evaluate(`${pendingSection()}.textContent.includes('1 servicio(s) con zona y sin NAP')`),'Relación inconsistente contada aparte explícitamente, no mezclada ni silenciada');
  await shot('01-zonas-pendientes-completo');

  // 5) Acceso "Ubicación del servicio" abre el contrato correcto, flujo
  //    existente (misma ruta que ClientServiceDetailView.vue ya usa).
  const href = await evaluate(`[...${pendingSection()}.querySelectorAll('tbody tr')].find(r=>r.textContent.includes('CTR-DEMO-0001')).querySelector('a[href*="/servicios/"]').getAttribute('href')`);
  check(href === `/clientes/${await evaluate('window.__zonasLab.id(3001)')}/servicios/${await evaluate('window.__zonasLab.id(5001)')}?tab=ubicacion`,'Enlace "Ubicación del servicio" apunta al cliente/contrato correcto y abre directo la pestaña Ubicación: '+href);
  const titularHref = await evaluate(`[...${pendingSection()}.querySelectorAll('tbody tr')].find(r=>r.textContent.includes('CTR-DEMO-0001')).querySelector('a[href^="/clientes/"]').getAttribute('href')`);
  check(titularHref === `/clientes/${await evaluate('window.__zonasLab.id(3001)')}`,'Enlace del titular apunta a la ficha de cliente correcta: '+titularHref);

  // 6) Error de carga (fuente de NAP caída): nunca "Sin NAP"/lista vacía
  //    válida — mensaje explícito con reintento, igual que en OLT.
  await load('?scenario=nap-error');
  check(await evaluate('document.body.innerText.includes("No se pudo cargar la información de NAP para este listado")'),'Error de fuente NAP se muestra explícito, nunca como "0 pendientes"');
  check(await evaluate(`!${pendingSection()}.querySelector('table')`),'Con error de fuente, no se renderiza ninguna tabla (ni vacía ni parcial)');

  // 7) Escenario vacío real (sin contratos): se distingue de un error —
  //    "no hay servicios pendientes" explícito, no el mensaje de error.
  await load('?scenario=empty');
  check(await evaluate('document.body.innerText.includes("No hay servicios con zona confirmada y sin NAP")'),'Ausencia real de pendientes se distingue del error de carga');

  // 8) Usable en móvil: sin desborde horizontal, tabla con scroll propio.
  await load();await viewport(390,844);await noOverflow();
  await evaluate(`${pendingSection()}.scrollIntoView()`);
  await shot('02-zonas-pendientes-movil');

  check(errors.length===0,'Sin excepciones de navegador');check(external.length===0,'Cero solicitudes de red externas');
  await writeFile(join(output,'resultado.json'),JSON.stringify({at:new Date().toISOString(),checks,shots,errors,external},null,2)+'\n');
  console.log('ZONAS_PENDIENTES_PASS: '+checks.length+' comprobaciones; '+shots.length+' capturas; cero solicitudes externas');

  async function fillFilter(value){
    await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(value==='vigente'?'Vigentes':value==='retirado'?'Retirados/cancelados':'Todos')}).click()`);
    await new Promise(r=>setTimeout(r,100));
  }
}catch(e){console.error('Último paso:',lastStep);console.error(JSON.stringify(errors));throw e;}
finally{ws?.close();chrome.kill();}
