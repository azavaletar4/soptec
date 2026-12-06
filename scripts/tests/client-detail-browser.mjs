import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { runClientControlChecks } from './client-control-checks.mjs';
import { runClientFinalChecks } from './client-final-checks.mjs';
const base='http://127.0.0.1:5297', output=process.env.CLIENT_DETAIL_OUTPUT || 'docs/evidencias/detalle-cliente-20261206';
await mkdir(output,{recursive:true});
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-background-networking','--disable-extensions','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--remote-debugging-port=0','--user-data-dir='+await mkdtemp(join(tmpdir(),'rayco-client-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
let ws, sequence=0, lastStep='inicio', acceptNextDialog=false; const pending=new Map(),errors=[],external=[],checks=[],dialogs=[];
const check=(value,label)=>{assert(value,label);checks.push(label);};
try {
  const endpoint=await new Promise((resolve,reject)=>{let log='';const timer=setTimeout(()=>reject(Error('Chrome timeout')),20000);chrome.stderr.on('data',b=>{log+=b;const m=log.match(/DevTools listening on (ws:\/\/\S+)/);if(m){clearTimeout(timer);resolve(m[1]);}});chrome.on('error',reject);});
  ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Network.requestWillBeSent'){const u=m.params.request.url;if(!u.startsWith(base)&&!u.startsWith('data:'))external.push(u);}if(m.method==='Page.javascriptDialogOpening'){dialogs.push(m.params);const accept=acceptNextDialog;acceptNextDialog=false;ws.send(JSON.stringify({id:++sequence,method:'Page.handleJavaScriptDialog',params:{accept},sessionId:m.sessionId}));}};
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>reject(Error('CDP timeout '+method)),20000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});ws.send(JSON.stringify({id,method,params,sessionId}));});
  const {targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const c=(method,params={})=>send(method,params,sessionId);
  await c('Page.enable');await c('Runtime.enable');await c('Network.enable');await c('Network.setBlockedURLs',{urls:['https://*','wss://*','*192.168.*','*10.15.*']});
  const evaluate=async expression=>{lastStep=expression;const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const until=async expression=>{for(let i=0;i<130;i++){if(await evaluate(expression))return;await new Promise(r=>setTimeout(r,75));}console.error(await evaluate('JSON.stringify({body:document.body.innerText.slice(0,3500),calls:window.__clientLab?.calls,unknown:window.__clientLab?.unknown})'));throw Error('UI_TIMEOUT '+expression);};
  const nextLoadEvent=()=>new Promise(resolve=>{const handler=e=>{const m=JSON.parse(e.data);if(m.method==='Page.loadEventFired'){ws.removeEventListener('message',handler);resolve();}};ws.addEventListener('message',handler);});
  const click=async label=>{check(await evaluate(`(()=>{const b=[...document.querySelectorAll('button,a')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true})()`),'Acción: '+label);await new Promise(r=>setTimeout(r,80));};
  const tab=async value=>{await evaluate(`document.getElementById('service-tab-${value}').click()`);await until(`!!document.getElementById('service-panel-${value}')`);};
  const fill=async(id,value)=>evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const viewport=(width,height)=>c('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<641});
  const shot=async(name,full=false)=>{await evaluate('window.scrollTo(0,0)');const params={format:'png'};if(full){const m=await c('Page.getLayoutMetrics');params.captureBeyondViewport=true;params.clip={x:0,y:0,width:m.cssContentSize.width,height:m.cssContentSize.height,scale:1};}const r=await c('Page.captureScreenshot',params);await writeFile(join(output,name+'.png'),Buffer.from(r.data,'base64'));};
  const noOverflow=async label=>check(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Sin desbordamiento horizontal: '+label);
  const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const open=async(scenario='multiple',role='ADMIN',path='')=>{await c('Page.navigate',{url:base+'/clientes/'+id(3)+path+'?scenario='+scenario+'&role='+role});await until('!!window.__clientLab?.router && !!document.querySelector(".client-identity")');await until('!!document.querySelector(".client-service-choice,.client-tabs")');};
  const service=async n=>{await evaluate(`document.querySelectorAll('.client-service-choice')[${n}].click()`);await until('!!document.querySelector(".client-tabs")');await until('!!document.getElementById("service-tab-datos")');await new Promise(r=>setTimeout(r,180));};
  await viewport(1366,768);await open();
  check(await evaluate('document.querySelectorAll(".client-service-choice").length===2&&!document.querySelector(".client-tabs")'),'Varios servicios: sin selección automática');
  check(await evaluate('document.querySelectorAll(".client-service-choice")[1].textContent.includes("129.00")'),'Tarjetas con planes, importes y direcciones distintos');
  await noOverflow('escritorio general');await shot('01-servicios-escritorio');
  await evaluate('document.querySelector(".client-service-choice").focus()');
  check(await evaluate('document.activeElement.matches(".client-service-choice")'),'Tarjeta accesible con teclado');
  await c('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await c('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until('!!document.querySelector(".client-tabs")');await new Promise(r=>setTimeout(r,180));
  check(await evaluate('location.pathname.endsWith("/"+__clientLab.id(4))'),'Enter abre la ruta real del contrato');
  for(const name of ['resumen','datos','ubicacion','facturacion','fotos','soporte']){
    await tab(name);
    if(name==='facturacion'){
      await until('document.body.innerText.includes("Pendiente en facturas del contrato")&&!document.body.innerText.includes("Consultando estado financiero")');
      // Hallazgo corregido: la carga inicial de descuentos (onMounted) ya no depende de crear uno nuevo primero.
      check(await evaluate('document.querySelector(".client-discounts-list").textContent.includes("Compensación por avería previa")'),'Descuento existente se muestra ya en la carga inicial, sin crear uno nuevo primero');
    }
    if(name==='fotos')await until('!!document.querySelector(".client-gallery img")&&document.querySelector(".client-gallery img").complete');
    await noOverflow('escritorio '+name);await shot('02-'+name+'-escritorio');await shot('03-'+name+'-completa',true);
  }
  await tab('fotos');await evaluate('document.querySelector(".client-gallery button").click()');await until('[...document.querySelectorAll("button")].some(b=>b.title==="Cerrar (Esc)")');
  await c('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});await until('![...document.querySelectorAll("button")].some(b=>b.title==="Cerrar (Esc)")');check(true,'Galería real abre foto y cierra con Escape');
  check(await evaluate('[...document.querySelectorAll(".client-gallery input[type=file]")].every(e=>getComputedStyle(e).display!=="none")'),'Carga de fotos accesible por teclado');
  await tab('datos');await until('document.getElementById("service-monthly_fee").value==="79"');
  check(await evaluate('document.body.innerText.includes("DEMO-ROUTER-1")&&document.body.innerText.includes("ZTEGDEMO0001")'),'Inventario y ONT del primer contrato');
  await fill('service-monthly_fee','85');await tab('ubicacion');await fill('service-installation_reference','Referencia editada del servicio 1');await tab('datos');
  check(await evaluate('document.getElementById("service-monthly_fee").value==="85"'),'Borrador conservado al cambiar pestañas');
  await fill('service-billing_day','32');await click('Guardar cambios');
  check(await evaluate('document.body.innerText.includes("El día de emisión debe estar entre 1 y 31")'),'Validación existente de día de emisión');
  await fill('service-billing_day','10');await evaluate('__clientLab.saveMode="error"');await click('Guardar cambios');
  await until('document.body.innerText.includes("Guardado simulado rechazado")');
  check(await evaluate('document.getElementById("service-monthly_fee").value==="85"'),'Error de guardado conserva formulario');
  await evaluate('__clientLab.saveMode="success"');await click('Guardar cambios');await until('__clientLab.contracts[0].monthly_fee===85');
  const saved=await evaluate('__clientLab.calls.filter(c=>c.method==="PATCH"&&c.path.endsWith("service_contracts")).at(-1)');
  check(saved.query.includes(id(4))&&saved.body.installation_reference==='Referencia editada del servicio 1'&&saved.body.monthly_fee===85,'Un guardado afecta Datos y Ubicación del contrato exacto');
  check(saved.body.pppoe_username===null&&saved.body.mikrotik_profile===null,'PPPoE informativo sigue siendo opcional');
  check(await evaluate('!__clientLab.calls.some(c=>c.path.includes("/api/")&&c.method!=="GET")'),'Guardar sin operaciones de red');
  await click('← Servicios del cliente');await until('document.querySelectorAll(".client-service-choice").length===2');await service(1);
  await tab('datos');await until('document.getElementById("service-monthly_fee").value==="129"');
  check(await evaluate('document.body.innerText.includes("DEMO-ROUTER-2")&&document.body.innerText.includes("ZTEGDEMO0002")'),'Segundo contrato: formulario, ONT e inventario propios');
  await tab('ubicacion');check(await evaluate('document.getElementById("service-installation_reference").value==="Frente al mercado central"'),'Segundo contrato no hereda borradores ni ubicación');
  await tab('facturacion');await until('document.body.innerText.includes("S/ 129.00")');check(await evaluate('document.body.innerText.includes("FAC-DEMO-002")&&!document.body.innerText.includes("FAC-DEMO-001")'),'Facturas aisladas por contrato');
  await until('!document.querySelector(".client-discounts-list p")?.textContent.includes("Cargando")');
  check(await evaluate('document.querySelector(".client-discounts-list").textContent.includes("Sin descuentos pendientes")&&!document.querySelector(".client-discounts-list").textContent.includes("Compensación por avería previa")'),'Cambiar de contrato no cruza los descuentos del contrato anterior (lista vacía real, no prestada)');
  await tab('fotos');await until('!!document.querySelector(".client-gallery img")');check(await evaluate('document.querySelector(".client-gallery img").src.includes(__clientLab.id(5))'),'Foto del segundo contrato');
  await tab('soporte');check(await evaluate('document.body.innerText.includes("Revisión de servicio en el local")&&!document.body.innerText.includes("Revisión de señal en segundo piso")'),'Tickets del segundo contrato');
  check(await evaluate('document.querySelector("a[href*=contract_id]").href.includes(__clientLab.id(5))'),'Nuevo ticket conserva alcance del contrato');
  // Hallazgo corregido: error real de descuentos nunca se confunde con "sin pendientes"; Reintentar recupera la lista.
  await evaluate('__clientLab.failDiscounts=true');
  await evaluate('__clientLab.router.push("/clientes/"+__clientLab.id(3)+"/servicios/"+__clientLab.id(4))');
  await until('location.pathname.endsWith("/"+__clientLab.id(4))&&!!document.querySelector(".client-tabs")');
  await tab('facturacion');await until('document.querySelector(".client-discounts-list")?.textContent.includes("Reintentar")');
  check(await evaluate('!document.querySelector(".client-discounts-list").textContent.includes("Sin descuentos pendientes")'),'Error de descuentos nunca se presenta como "sin pendientes"');
  await evaluate('__clientLab.failDiscounts=false');await click('Reintentar');
  await until('document.body.innerText.includes("Compensación por avería previa")');
  check(true,'Reintentar tras el error recupera la lista real de descuentos');
  await open('single');await until('!!document.querySelector(".client-tabs")');check(await evaluate('!location.pathname.includes("servicios")&&!document.querySelector(".client-service-choice")'),'Un servicio: acceso directo sin pantalla intermedia');
  await tab('datos');await evaluate('document.getElementById("service-tab-datos").focus()');await c('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});await until('document.activeElement.id==="service-tab-ubicacion"');check(true,'Teclado: flechas cambian pestaña y foco');
  await tab('datos');await fill('service-monthly_fee','99');
  // Hallazgo corregido: salir con cambios sin guardar pide confirmación (onBeforeRouteLeave).
  const dialogsBeforeExit=dialogs.length;
  await evaluate('__clientLab.router.push("/clientes/"+__clientLab.id(3)+"/servicios/"+__clientLab.id(4))');
  await new Promise(r=>setTimeout(r,200));
  check(dialogs.length===dialogsBeforeExit+1&&dialogs.at(-1).message.includes('cambios sin guardar'),'Salir con borrador pide confirmación con mensaje claro');
  check(await evaluate('document.getElementById("service-monthly_fee").value==="99"&&!location.pathname.includes("servicios")'),'Cancelar la salida (dialogo rechazado) conserva el borrador y la ruta actual');
  acceptNextDialog=true;
  await evaluate('__clientLab.router.push("/clientes/"+__clientLab.id(3)+"/servicios/"+__clientLab.id(4))');
  await until('location.pathname.includes("servicios")&&!!document.querySelector(".client-tabs")');
  await tab('datos');await until('document.getElementById("service-monthly_fee").value==="79"');
  check(true,'Confirmar la salida descarta el borrador tras advertir (ya no es silencioso)');
  await fill('service-monthly_fee','91');const dialogsBeforeTab=dialogs.length;await tab('ubicacion');await tab('datos');
  check(dialogs.length===dialogsBeforeTab&&await evaluate('document.getElementById("service-monthly_fee").value==="91"'),'Cambiar de pestaña con el mismo borrador nunca pide confirmación');
  // Hallazgo corregido: recargar o cerrar la pestaña con el borrador pendiente también
  // advierte, vía beforeunload (no pasa por el router de Vue, así que onBeforeRouteLeave
  // no basta). Se dispara con Page.reload real (misma mecánica que cerrar/recargar la
  // pestaña real); el diálogo lo intercepta el mismo manejador genérico de la prueba.
  const dialogsBeforeReload=dialogs.length;
  await c('Page.reload',{});
  await new Promise(r=>setTimeout(r,250));
  check(dialogs.length===dialogsBeforeReload+1&&dialogs.at(-1).type==='beforeunload','Recargar con el borrador pendiente dispara el aviso nativo de salida (beforeunload)');
  check(await evaluate('document.getElementById("service-monthly_fee").value==="91"&&!!document.querySelector(".client-tabs")'),'Cancelar la recarga (diálogo rechazado) conserva el borrador y la página sigue montada, sin recargar');
  acceptNextDialog=true;
  const reloadAccepted=nextLoadEvent();
  await c('Page.reload',{});
  await reloadAccepted;
  await until('!!window.__clientLab?.router&&!!document.querySelector(".client-tabs")');
  await tab('datos');await until('document.getElementById("service-monthly_fee").value==="79"');
  check(true,'Confirmar la recarga (diálogo aceptado) descarta el borrador y recarga la página, sin bloquear la salida real');
  // Formulario limpio (recién recargado, sin editar) no debe advertir al recargar de nuevo.
  const dialogsBeforeCleanReload=dialogs.length;
  const cleanReloaded=nextLoadEvent();
  await c('Page.reload',{});
  await cleanReloaded;
  await until('!!window.__clientLab?.router&&!!document.querySelector(".client-tabs")');
  check(dialogs.length===dialogsBeforeCleanReload,'Sin cambios sin guardar, recargar nunca pide confirmación');
  await tab('datos');await until('document.getElementById("service-monthly_fee").value==="79"');
  for(const scenario of ['incomplete','courtesy','courtesy-reconciled','unreconciled','debt','courtesy-debt','unreconciled-debt']){
    await open(scenario);await tab('facturacion');await until('document.body.innerText.includes("Pendiente en facturas del contrato")&&!document.body.innerText.includes("Consultando estado financiero")');
    check(await evaluate('!document.body.innerText.includes("no se muestra deuda")&&!document.body.innerText.includes("Deuda pendiente S/ 0")'),'Presentación financiera coherente: '+scenario);
    if(scenario.includes('debt')||scenario==='debt')check(await evaluate('document.body.innerText.includes("S/ 79.00")'),'No oculta facturas existentes: '+scenario);
    if(['courtesy','unreconciled'].includes(scenario))check(await evaluate('document.body.innerText.includes("deuda total no están confirmadas")'),'Advertencia de conciliación conservada: '+scenario);
    if(scenario==='incomplete'){
      await shot('04-datos-incompletos-finanzas');await tab('ubicacion');check(await evaluate('document.getElementById("service-installation_address").value===""&&document.getElementById("service-latitude").value===""'),'No sustituye instalación ausente por contacto del titular');
      await tab('resumen');await shot('04-datos-incompletos-resumen');
    }
    if(['courtesy','unreconciled','debt'].includes(scenario))await shot('04-'+scenario+'-finanzas',true);
  }
  for(const role of ['ADMIN','SUPERADMIN','FACTURACION','SOPORTE']){
    await open('single',role);await tab('datos');
    const admin=['ADMIN','SUPERADMIN'].includes(role);
    if(admin) await click('Más acciones');
    check(await evaluate('!![...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Eliminar servicio")')===admin,'Permiso eliminar: '+role);
    check(await evaluate('!![...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Cancelar contratación no instalada")')===(role==='SUPERADMIN'),'Permiso cancelar no instalada: '+role);
    if(admin) await click('Más acciones');
    check(await evaluate('!!document.querySelector("input[type=checkbox][disabled]")')===!admin,'Permiso interruptor de deuda: '+role);
    check(await evaluate('document.body.innerText.includes("Agregar equipo")')===admin,'Inventario restringido: '+role);
    await tab('soporte');check(await evaluate('!!document.querySelector("a[href*=contract_id]")')===admin,'Nuevo ticket por rol: '+role);
    await tab('facturacion');await until('document.body.innerText.includes("Pendiente en facturas del contrato")');check(await evaluate('!![...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Registrar pago")')===admin,'Registrar pago por rol: '+role);
  }
  await open('single');await evaluate('__clientLab.failInvoices=true');
  // Reconsulta desde el evento del componente real, mediante desmontaje de ruta.
  await evaluate('__clientLab.router.push("/clientes/"+__clientLab.id(3)+"/servicios/"+__clientLab.id(4))');await until('location.pathname.includes("servicios")&&!!document.querySelector(".client-tabs")');await tab('facturacion');await until('document.body.innerText.includes("No disponible")');
  check(await evaluate('document.body.innerText.includes("No se presume un importe cero")&&!document.body.innerText.includes("Al día")'),'Error de facturas: dato desconocido no se convierte en cero ni Al día');await shot('04-error-facturas');
  await evaluate('__clientLab.failInvoices=false');await click('Reintentar');await until('!document.body.innerText.includes("No disponible")');
  await evaluate('__clientLab.failCycle=true');await tab('resumen');await tab('facturacion');await until('document.body.innerText.includes("No se pudo consultar el estado financiero")');
  check(await evaluate('document.body.innerText.includes("S/ 79.00")'),'Fallo de ciclo no oculta las facturas ya consultadas');await shot('04-error-ciclo');
  for(const table of ['service_contracts','inventory_units','invoices','client_equipment_photos','finance_contract_cycle_status']){
    await open('late');await evaluate(`__clientLab.delay={table:${JSON.stringify(table)},contractId:__clientLab.id(4)}`);await evaluate('document.querySelector(".client-service-choice").click()');
    if(table==='finance_contract_cycle_status'){await until('!!document.querySelector(".client-tabs")');await tab('facturacion');}
    await until('__clientLab.pending.length>0');await click('← Servicios del cliente');await until('document.querySelectorAll(".client-service-choice").length===2');await service(1);await evaluate('__clientLab.pending.splice(0).forEach(resolve=>resolve())');await new Promise(r=>setTimeout(r,160));
    await tab('datos');await until('document.getElementById("service-monthly_fee").value==="129"');
    check(await evaluate('document.body.innerText.includes("DEMO-ROUTER-2")'),'Respuesta tardía aislada (formulario/equipos): '+table);
    await tab('facturacion');await until('document.body.innerText.includes("FAC-DEMO-002")');check(await evaluate('!document.body.innerText.includes("FAC-DEMO-001")'),'Respuesta tardía aislada (facturación): '+table);
  }
  // Respuestas tardías de los stores reales: se resuelve A después de montar B.
  await open('late');await evaluate('__clientLab.delay={table:"client_photos",contractId:__clientLab.id(4)}');await service(0);
  await until('__clientLab.pending.length>0');await click('← Servicios del cliente');await until('document.querySelectorAll(".client-service-choice").length===2');await service(1);await tab('fotos');await until('!!document.querySelector(".client-gallery img")');await evaluate('__clientLab.pending.splice(0).forEach(resolve=>resolve())');await new Promise(r=>setTimeout(r,200));
  check(await evaluate('document.querySelector(".client-gallery img").src.includes(__clientLab.id(5))'),'Respuesta tardía del contrato anterior no contamina fotos actuales');
  await open('single');await click('+ Nuevo servicio');await until('!!document.querySelector(".modal-panel")');await click('Crear servicio');await until('location.pathname.endsWith("/"+__clientLab.id(6))&&!!document.querySelector(".client-tabs")');
  const created=await evaluate('__clientLab.calls.find(c=>c.method==="POST"&&c.path.endsWith("service_contracts"))');
  check(created.body.client_id===id(3)&&created.body.installation_address===null&&created.body.zone_id===null&&created.body.latitude===null,'Nuevo servicio: titular exacto y sin ubicación supuesta');
  await viewport(390,844);await open('multiple');await noOverflow('móvil servicios');await shot('05-movil-servicios');await service(0);
  for(const name of ['resumen','datos','ubicacion','facturacion','fotos','soporte']){await tab(name);await noOverflow('móvil '+name);await shot('06-movil-'+name,true);}
  await viewport(360,800);await noOverflow('móvil 360');
  if (process.argv.includes('--controls')) await runClientControlChecks({ c, evaluate, until, check, click, tab, fill, open, viewport });
  if (process.argv.includes('--final')) await runClientFinalChecks({ c, evaluate, until, check, click, tab, fill, open, viewport, dialogs });
  check(external.length===0,'Cero solicitudes externas');
  check(await evaluate('__clientLab.blocked.length===0'),'Sin intentos de escritura fuera del laboratorio');
  check(errors.length===0,'Sin excepciones JavaScript');
  await writeFile(join(output,'resultado.json'),JSON.stringify({result:'PASS',checks,external,errors,viewportDesktop:[1366,768],viewportMobile:[390,844],realComponents:true,realStores:true,realRouter:true,syntheticTransport:true,productionWrites:0},null,2)+'\n');
  console.log(JSON.stringify({result:'PASS',checks:checks.length,output}));
}catch(error){await writeFile(join(output,'fallo.json'),JSON.stringify({message:error.message,lastStep,checks,errors,external},null,2));throw error;}finally{ws?.close();chrome.kill();}
