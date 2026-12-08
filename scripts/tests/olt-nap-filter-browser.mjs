import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
// Reutiliza el mismo laboratorio de Detalle OLT (scripts/olt-detail-preview.mjs
// ya corriendo en 127.0.0.1:5298, scripts/tests/olt-detail-{entry,transport}.mjs)
// — este script solo agrega el escenario `nap`/`nap-error` ya declarado ahi.
const base='http://127.0.0.1:5298', output='docs/evidencias/olt-nap-filtro-20261208';
await mkdir(output,{recursive:true});
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-background-networking','--disable-extensions','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--remote-debugging-port=0','--user-data-dir='+await mkdtemp(join(tmpdir(),'rayco-nap-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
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
  const until=async expression=>{for(let i=0;i<130;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,75));}console.error(await evaluate('JSON.stringify({body:document.body.innerText.slice(0,2500)})'));throw Error('UI_TIMEOUT '+expression);};
  const fill=async(selector,value)=>{await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`);await new Promise(r=>setTimeout(r,120));};
  const viewport=async(width,height)=>{await c('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<641});await new Promise(r=>setTimeout(r,400));};
  const shot=async name=>{const r=await c('Page.captureScreenshot',{format:'png'});await writeFile(join(output,name+'.png'),Buffer.from(r.data,'base64'));shots.push(name);};
  const noOverflow=async()=>check(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Sin desborde horizontal de página');
  const load=async(query='')=>{await c('Page.navigate',{url:base+'/olt/00000000-0000-4000-8000-000000000001?scenario=nap'+query});await until('!!window.__oltLab?.router&&!!document.querySelector(".olt-table")&&__oltLab.streams===1');};
  const napSelect=() => 'section[aria-label="Listado de ONTs"] .olt-filters label:nth-child(5) select';
  const zoneSelect=() => 'section[aria-label="Listado de ONTs"] .olt-filters label:nth-child(4) select';

  await viewport(1366,768);await load();

  // Opciones base y orden natural: en zona Norte hay PON 1/2/10 - 01 (las
  // tres creadas en esa zona) — nunca alfabetico puro (PON 10 antes de PON 2).
  await fill(zoneSelect(),'00000000-0000-4000-8000-000000000030');
  const napOptionLabels = await evaluate(`[...document.querySelector(${JSON.stringify(napSelect())}).options].map(o=>o.textContent.trim())`);
  check(JSON.stringify(napOptionLabels)===JSON.stringify(['Todas las NAP','Sin NAP asignada','PON 1 - 01','PON 2 - 01','PON 10 - 01']),'Orden natural de cajas NAP en la zona Norte: '+JSON.stringify(napOptionLabels));
  await shot('01-cascada-zona-norte');

  // Caja NAP con el mismo nombre en 2 zonas: el id es estable, elegir la de
  // Centro no debe traer resultados de la de Norte (contrato distinto).
  await fill(zoneSelect(),'00000000-0000-4000-8000-000000000031'); // Centro
  const napOptionsCentro = await evaluate(`[...document.querySelector(${JSON.stringify(napSelect())}).options].map(o=>({v:o.value,l:o.textContent.trim()}))`);
  check(napOptionsCentro.some(o=>o.l==='PON 1 - 01'&&o.v==='00000000-0000-4000-8000-000000000053'),'La NAP "PON 1 - 01" de Centro tiene su propio id, distinto de la de Norte');
  await fill(napSelect(),'00000000-0000-4000-8000-000000000053');
  check(await evaluate('document.querySelectorAll("[data-ont-id]").length===1'),'Filtrar por la NAP de Centro trae solo su contrato (no el de Norte con el mismo nombre)');
  check(await evaluate(`document.querySelector("[data-ont-id] .olt-nap")?.textContent.trim()==='PON 1 - 01'`),'La NAP resuelta se muestra en la fila');
  await shot('02-nap-mismo-nombre-otra-zona');

  // Cambiar de zona a una incompatible limpia la NAP seleccionada.
  await fill(zoneSelect(),'00000000-0000-4000-8000-000000000030'); // Norte
  check(await evaluate(`document.querySelector(${JSON.stringify(napSelect())}).value===''`),'Cambiar a una zona incompatible limpia la NAP seleccionada (no se reasigna sola)');

  // "Sin NAP asignada" busca en TODAS las zonas, no solo en la seleccionada.
  await fill(zoneSelect(),'');await fill(napSelect(),'none');
  const sinNapTotal=await evaluate('document.body.innerText.match(/(\\d+) resultados de/)[1]');
  check(Number(sinNapTotal)>700,'"Sin NAP asignada" sin filtro de zona encuentra pendientes en todas las zonas: '+sinNapTotal);
  check(await evaluate('[...document.querySelectorAll("[data-ont-id] .olt-nap")].every(e=>e.textContent.includes("Sin NAP asignada"))'),'Todas las filas mostradas con el filtro "none" confirman "Sin NAP asignada" en su propia fila');
  await shot('03-sin-nap-todas-las-zonas');

  // Combinación con búsqueda y estado: una NAP puntual + estado online.
  await fill(napSelect(),'00000000-0000-4000-8000-000000000050'); // PON 1 - 01 (Norte) -> contrato de rows[4]
  check(await evaluate('document.querySelectorAll("[data-ont-id]").length===1&&document.body.innerText.includes("ZTEGDEMO0005")'),'Filtro de NAP puntual combinado con la fila esperada (rows[4])');
  await fill('section[aria-label="Listado de ONTs"] .olt-filters select:nth-of-type(1)','online');
  check(await evaluate('document.querySelectorAll("[data-ont-id]").length<=1'),'NAP + estado combinados sin interferencia');
  await fill('section[aria-label="Listado de ONTs"] .olt-filters select:nth-of-type(1)','all');

  // Conserva el filtro NAP al abrir una ONU y volver (igual que zona/estado).
  const beforeOpenCount=await evaluate('document.querySelectorAll("[data-ont-id]").length');
  await evaluate('document.querySelector("[data-ont-id] .olt-link").click()');await until('!!document.querySelector(".onu-panel")');
  await evaluate('history.back()');await until('!document.querySelector(".onu-panel")');
  check(await evaluate(`document.querySelector(${JSON.stringify(napSelect())}).value==='00000000-0000-4000-8000-000000000050'`)&&await evaluate('document.querySelectorAll("[data-ont-id]").length')===beforeOpenCount,'Filtro de NAP conservado al abrir una ONU y volver');

  // Resultado vacío: una caja NAP real sin ningún contrato ocupado todavía
  // (creada pero sin asignaciones en este escenario) — distinto de "sin
  // datos"/error, queda como "sin resultados para los filtros".
  await fill(napSelect(),'00000000-0000-4000-8000-000000000051'); // PON 2 - 01, sin contrato asignado en este escenario
  check(await evaluate('document.body.innerText.includes("Sin resultados para los filtros")'),'Caja NAP real sin contratos asignados da "sin resultados", nunca un error');
  await shot('03b-nap-sin-resultados');
  await fill(napSelect(),'');

  // Foco del buscador no se pierde al cambiar el filtro de NAP (mismo
  // mecanismo restoringRoute ya probado para zona/estado).
  const searchSel='section[aria-label="Listado de ONTs"] input[type=search]';
  await evaluate(`document.querySelector(${JSON.stringify(searchSel)}).focus()`);
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(searchSel)});e.value='Demo';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await new Promise(r=>setTimeout(r,150));
  check(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(searchSel)})`),'El buscador conserva el foco mientras se escribe, con el filtro de NAP activo');
  await fill(searchSel,'');

  // Error de fuente NAP: nunca se confunde con "Sin NAP asignada" ni con cero.
  await c('Page.navigate',{url:base+'/olt/00000000-0000-4000-8000-000000000001?scenario=nap-error'});
  await until('!!window.__oltLab?.router&&!!document.querySelector(".olt-table")');
  check(await evaluate(`document.querySelector(${JSON.stringify(napSelect())})?.disabled===true`),'Selector de NAP deshabilitado mientras la fuente no está disponible');
  check(await evaluate('document.body.innerText.includes("No se pudo cargar la información de cajas NAP")'),'Error de fuente NAP visible en lenguaje sencillo, con reintento');
  await shot('04-nap-fuente-no-disponible');

  // Enlace directo (carga en frío, no interacción SPA) con zona Y NAP ya en
  // la URL: hallazgo real en producción — el watcher de "limpiar NAP
  // incompatible" se disparaba ANTES de que napOptionsAll terminara de
  // cargar y, al no encontrar la NAP todavía, la trataba como incompatible
  // y la borraba de la URL. Corregido ignorando esa limpieza mientras la
  // fuente de NAP sigue cargando.
  await load('&zone=00000000-0000-4000-8000-000000000030&nap=00000000-0000-4000-8000-000000000050');
  check(await evaluate(`document.querySelector(${JSON.stringify(napSelect())}).value==='00000000-0000-4000-8000-000000000050'`),'Enlace directo con zona+NAP conserva ambos filtros tras la carga en frío (no se pierde el NAP por la carrera de carga)');
  check((new URL(await evaluate('location.href'))).searchParams.get('nap')==='00000000-0000-4000-8000-000000000050','La URL conserva el parámetro nap tras la carga en frío');

  // Escritorio/móvil (requisito explícito de la tarea).
  await load();await fill(zoneSelect(),'00000000-0000-4000-8000-000000000030');await noOverflow();await shot('05-nap-escritorio');
  await viewport(390,844);await noOverflow();await shot('06-nap-movil');

  check(errors.length===0,'Sin excepciones de navegador');check(external.length===0,'Cero solicitudes de red externas');
  await writeFile(join(output,'resultado.json'),JSON.stringify({at:new Date().toISOString(),checks,shots,errors,external},null,2)+'\n');
  console.log('OLT_NAP_FILTER_PASS: '+checks.length+' comprobaciones; '+shots.length+' capturas; cero solicitudes externas');
}catch(e){console.error('Último paso:',lastStep);console.error(JSON.stringify(errors));throw e;}
finally{ws?.close();chrome.kill();}
