import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function runClientFinalChecks({ c, evaluate, until, check, click, tab, fill, open, viewport, dialogs }) {
  const output = 'docs/evidencias/detalle-cliente-20261206/retoques-finales';
  await mkdir(output, { recursive: true });
  const checks=[];
  const verify=(value,label)=>{check(value,label);checks.push(label);};
  const pause=()=>new Promise(r=>setTimeout(r,100));
  const press=async(key,code,windowsVirtualKeyCode)=>{await c('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode});if(key==='Enter')await c('Input.dispatchKeyEvent',{type:'char',text:'\r'});await c('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode});await pause();};
  const focus=async selector=>{await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);await pause();};
  const capture=async(name,selector)=>{
    if(!selector){const r=await c('Page.captureScreenshot',{format:'png'});await writeFile(join(output,name+'.png'),Buffer.from(r.data,'base64'));return;}
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'});window.scrollBy(0,-110)`);await pause();
    const clip=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`);
    const r=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});await writeFile(join(output,name+'.png'),Buffer.from(r.data,'base64'));
  };
  for(const width of [1366,1600,390]){
    await viewport(width,width===390?844:768);await open('single');await tab('datos');await until('document.getElementById("service-monthly_fee").value==="79"');
    verify(await evaluate('document.querySelectorAll(".client-save").length===1&&[...document.querySelectorAll("button")].filter(b=>b.textContent.trim()==="Guardar cambios").length===1'),'Barra y botón únicos: '+width);
    const scope=await evaluate('document.querySelector(".client-save-copy > p").textContent');
    verify(scope==='Guarda los campos de Datos del servicio y Ubicación.','Alcance único y preciso: '+width);
    for(const [field,label] of [['service-priority','inicio'],['service-payment_method','medio'],['service-monthly_fee','regreso']]){
      await evaluate(`document.getElementById(${JSON.stringify(field)}).scrollIntoView({block:'start'})`);await focus('#'+field);
      verify(await evaluate(`(()=>{const b=document.querySelector('.client-save').getBoundingClientRect(),e=document.getElementById(${JSON.stringify(field)}),r=e.getBoundingClientRect();return b.top>=0&&b.bottom<innerHeight&&r.top>=b.bottom+8&&r.bottom<=innerHeight&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e})()`),'Campo enfocado visible bajo barra '+label+': '+width);
    }
    await evaluate('window.scrollTo(0,document.documentElement.scrollHeight)');await pause();
    verify(await evaluate('(()=>{const r=document.querySelector(".client-save").getBoundingClientRect();return r.top>=0&&r.bottom<innerHeight})()'),'Guardar accesible al final del desplazamiento: '+width);
    await capture(width+'-guardado-desplazamiento');
    await focus('#service-tab-datos');await press('Tab','Tab',9);
    verify(await evaluate('document.activeElement.matches(".client-save button")'),'Barra única alcanzable con Tab desde navegación: '+width);
    await press('Tab','Tab',9);await press('Tab','Tab',9);
    verify(await evaluate('document.activeElement.id==="service-priority"&&document.activeElement.getBoundingClientRect().top>document.querySelector(".client-save").getBoundingClientRect().bottom'),'Tab entra al formulario con campo visible: '+width);
    await fill('service-billing_day','32');await click('Guardar cambios');await until('!!document.querySelector(".client-save-error")');
    verify(await evaluate('(()=>{const p=document.querySelector(".client-save-error").getBoundingClientRect(),b=document.querySelector(".client-save").getBoundingClientRect();return p.top>=b.top&&p.bottom<=b.bottom&&document.querySelector(".client-save-copy > p").textContent.includes("Ubicación")})()'),'Error visible sin sustituir el texto de alcance: '+width);
    await focus('#service-billing_day');
    verify(await evaluate('document.getElementById("service-billing_day").getBoundingClientRect().top>document.querySelector(".client-save").getBoundingClientRect().bottom'),'Campo para corregir error no queda tapado: '+width);
    await capture(width+'-guardado-error');await fill('service-billing_day','10');
    if(width===1366){
      await evaluate('__clientLab.saveMode="pending"');await click('Guardar cambios');await until('__clientLab.pending.length>0');
      verify(await evaluate('document.querySelector(".client-save button").disabled&&document.querySelector(".client-save button").textContent.includes("Guardando")'),'Guardado conserva estado enviando y disabled');
      await evaluate('__clientLab.saveMode="success";__clientLab.pending.splice(0).forEach(resolve=>resolve())');await until('!document.querySelector(".client-save button").disabled');
      verify(await evaluate('!__clientLab.calls.some(c=>c.path.includes("/api/")&&c.method!=="GET")'),'Guardar no introduce operaciones sobre equipos en el escenario sintético');
    }
    await tab('ubicacion');await focus('#service-installation_address');
    verify(await evaluate('document.querySelectorAll(".client-save").length===1&&document.getElementById("service-installation_address").getBoundingClientRect().top>document.querySelector(".client-save").getBoundingClientRect().bottom'),'Ubicación comparte barra única con dirección visible: '+width);
    if(width===390)await capture('390-ubicacion-guardado');
    await tab('facturacion');await until('document.querySelectorAll(".client-finance-cycle-grid > div").length===8');
    const grid=await evaluate('(()=>{const e=document.querySelector(".client-finance-cycle-grid"),r=[...e.children].map(e=>e.getBoundingClientRect());return {columns:getComputedStyle(e).gridTemplateColumns.split(" ").length,rows:new Set(r.map(r=>Math.round(r.y))).size,overflow:r.some((b,i)=>e.children[i].scrollWidth>e.children[i].clientWidth+1)}})()');
    verify(grid.columns===(width===390?1:4)&&grid.rows===(width===390?8:2)&&!grid.overflow,'Ocho tarjetas legibles con columnas esperadas: '+width);
    verify(await evaluate('document.body.innerText.includes("Generación automática registrada")&&document.body.innerText.includes("origen automático sin confirmar")&&!document.body.innerText.includes("Ya se generaron facturas automáticas")'),'Generación expresa antecedente sin afirmar disponibilidad: '+width);
    verify(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Sin desbordamiento horizontal: '+width);
    await capture(width+'-resumen-financiero','.client-section:has(.client-finance-cycle-grid)');
    await tab('soporte');verify(await evaluate('document.querySelector("a[href*=contract_id]").textContent.trim()==="Nuevo ticket"&&!!document.querySelector("a[href*=contract_id] svg")'),'Nuevo ticket visible con icono y ruta del contrato: '+width);
    await capture(width+'-soporte','[role=tabpanel]');
    await evaluate('window.scrollTo(0,0)');await focus('.client-more-actions');await press('ArrowDown','ArrowDown',40);
    verify(await evaluate('document.activeElement.matches("[role=menuitem]")&&document.activeElement.textContent.includes("Eliminar servicio")'),'Más acciones abre y enfoca por teclado: '+width);
    verify(await evaluate('(()=>{const r=document.querySelector("[role=menu]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()'),'Menú dentro del viewport: '+width);
    await capture(width+'-mas-acciones');await press('Escape','Escape',27);
    verify(await evaluate('!document.querySelector("[role=menu]")&&document.activeElement.matches(".client-more-actions")'),'Escape cierra y devuelve foco: '+width);
  }
  await viewport(1024,768);await open('single');await tab('facturacion');await until('!!document.querySelector(".client-finance-cycle-grid")');
  verify(await evaluate('getComputedStyle(document.querySelector(".client-finance-cycle-grid")).gridTemplateColumns.split(" ").length===2'),'Resumen financiero adapta a dos columnas en ancho intermedio');
  await capture('1024-resumen-financiero','.client-section:has(.client-finance-cycle-grid)');
  await viewport(1366,768);await open('single','SUPERADMIN');await click('Más acciones');
  verify(await evaluate('document.querySelectorAll("[role=menuitem]").length===2'),'SUPERADMIN conserva ambas acciones secundarias');
  await press('End','End',35);verify(await evaluate('document.activeElement.textContent.trim()==="Eliminar servicio"'),'End enfoca última acción');
  await press('Home','Home',36);verify(await evaluate('document.activeElement.textContent.includes("Cancelar contratación")'),'Home enfoca primera acción');
  await press('ArrowUp','ArrowUp',38);verify(await evaluate('document.activeElement.textContent.trim()==="Eliminar servicio"'),'Flecha arriba recorre menú');
  const dialogCount=dialogs.length;await press('Enter','Enter',13);
  verify(dialogs.length===dialogCount+1&&dialogs.at(-1).message.includes('CTR-DEMO-001'),'Eliminar conserva confirmación nativa del contrato exacto (cancelada)');
  verify(await evaluate('!__clientLab.calls.some(c=>c.method==="DELETE")'),'Cancelar confirmación no elimina ni escribe');
  await click('Más acciones');await press('Tab','Tab',9);verify(await evaluate('!document.querySelector("[role=menu]")'),'Tab sale del menú sin atrapar foco');
  await click('Más acciones');await evaluate('document.querySelector(".client-person h1").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');verify(await evaluate('!document.querySelector("[role=menu]")'),'Pulsación externa cierra menú');
  await open('single','SOPORTE');verify(await evaluate('!document.querySelector(".client-more-actions")'),'SOPORTE no gana acciones secundarias');
  await tab('resumen');verify(await evaluate('document.body.innerText.includes("1 factura registrada")&&!document.body.innerText.includes("1 facturas registradas")'),'Singular correcto en Resumen');
  await evaluate('__clientLab.invoices.push({...__clientLab.invoices[0],id:__clientLab.id(61),invoice_number:"FAC-DEMO-002"});__clientLab.router.push({path:location.pathname,query:{...__clientLab.router.currentRoute.value.query,reload:"plural"}})');
  await until('document.body.innerText.includes("2 facturas registradas")');verify(true,'Plural correcto en Resumen');
  await open('single');
  await evaluate('__clientLab.history={payments:[{id:"pay-demo",amount:"79.00",received_at:"2026-12-01T00:30:00Z",reversed_at:null}],adjustments:[],audit:[{id:"audit-demo",accion:"prueba_sintetica",created_at:"2026-12-31T23:45:00-11:00",motivo:"Fecha original"}]}');
  await tab('facturacion');await until('document.body.innerText.includes("01/12/2026")');
  const dates=[];
  for(const timezoneId of ['Pacific/Honolulu','Asia/Tokyo','America/Lima']){
    await c('Emulation.setTimezoneOverride',{timezoneId});await tab('resumen');await tab('facturacion');await until('!!document.querySelector(".client-finance-cycle-grid")');
    const rendered=await evaluate('({payment:document.querySelector(".client-finance-cycle-grid").children[3].textContent,period:document.querySelector("tbody tr").textContent,audit:[...document.querySelectorAll("details p")].find(p=>p.textContent.includes("prueba_sintetica"))?.textContent})');
    verify(rendered.payment.includes('01/12/2026')&&rendered.period.includes('10/11/2026')&&rendered.period.includes('09/12/2026')&&rendered.audit.includes('31/12/2026'),'Fechas conservan día almacenado en zona '+timezoneId);dates.push(rendered);
  }
  verify(JSON.stringify(dates[0])===JSON.stringify(dates[1])&&JSON.stringify(dates[1])===JSON.stringify(dates[2]),'Presentación de fechas almacenadas independiente de zona horaria');
  await evaluate('document.querySelector("details summary").click()');await capture('1366-fechas-y-auditoria','.client-section:has(.client-finance-cycle-grid)');
  for(const origin of ['opening_balance','operational','missing']){
    await evaluate(`(()=>{const i=__clientLab.invoices[0];${origin==='missing'?'delete i.finance_origin':`i.finance_origin=${JSON.stringify(origin)}`};__clientLab.router.push({path:location.pathname,query:{...__clientLab.router.currentRoute.value.query,tab:'facturacion',origin:${JSON.stringify(origin)}}})})()`);
    await until('!!document.querySelector(".client-finance-cycle-grid")');await pause();
    verify(await evaluate('!document.body.innerText.includes("Ya se generaron facturas automáticas")&&document.querySelector(".client-finance-cycle-grid").lastElementChild.textContent.includes("No indica si la automatización está habilitada")'),'Origen '+origin+' no se presenta como scheduler habilitado');
  }
  await open('courtesy-reconciled');await tab('facturacion');await until('!!document.querySelector(".client-finance-cycle-grid")');verify(await evaluate('document.querySelector(".client-finance-cycle-grid").lastElementChild.textContent.includes("No aplica (cortesía)")'),'Se conserva condición de cortesía en generación registrada');
  await writeFile(join(output,'resultado.json'),JSON.stringify({result:'PASS',checks,viewports:[1366,1600,1024,390],timezones:['Pacific/Honolulu','Asia/Tokyo','America/Lima'],realComponents:true,realStores:true,syntheticTransport:true,productionWrites:0},null,2)+'\n');
}
