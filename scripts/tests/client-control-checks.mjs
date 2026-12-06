// Ampliación focalizada del laboratorio anterior; componentes y stores reales.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
export async function runClientControlChecks({ c, evaluate, until, check, click, tab, fill, open, viewport }) {
  const output = 'docs/evidencias/detalle-cliente-20261206/ajustes-controles';
  await mkdir(output, { recursive: true });
  const startChecks = await evaluate('__clientLab.calls.length');
  const controlChecks = [];
  const verify = (value, label) => { check(value, label); controlChecks.push(label); };
  const press = async (key, code, windowsVirtualKeyCode) => {
    await c('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
    if (key === 'Enter') await c('Input.dispatchKeyEvent', { type: 'char', text: '\r', unmodifiedText: '\r' });
    await c('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const focus = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  const courtesy = '[role="switch"][aria-labelledby="courtesy-title"]';
  const debt = '[role="switch"][aria-labelledby="debt-auto-title"]';
  const patchCount = () => evaluate('__clientLab.calls.filter(c=>c.method==="PATCH").length');
  const capture = async (name, selector) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'})`);
    await evaluate('window.scrollBy(0,-110)');
    await new Promise(r => setTimeout(r, 80));
    const bounds = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`);
    const shot = await c('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: bounds });
    await writeFile(join(output, name + '.png'), Buffer.from(shot.data, 'base64'));
  };
  const layout = async width => {
    verify(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'), 'Ancho de página correcto: '+width);
    verify(await evaluate(`(()=>{const e=document.querySelector('.client-discount-fields button'),r=e.getBoundingClientRect();return r.height>=40&&r.height<=44&&r.width<130})()`), 'Aplicar con ancho natural y altura 40–44: '+width);
    verify(await evaluate(`(()=>{const a=[...document.querySelectorAll('.client-invoice-action')];return a.every(e=>{const r=e.getBoundingClientRect();return r.height>=40&&r.height<=44})})()`), 'Acciones de facturas con altura uniforme: '+width);
    verify(await evaluate(`(()=>{const a=document.querySelector('.client-discount-fields input'),b=document.querySelector('#contract-discount-reason'),s=document.querySelector('.client-discount-fields button');const r=[a,b,s].map(e=>e.getBoundingClientRect());return r.every((x,i)=>r.every((y,j)=>i===j||x.right<=y.left+1||y.right<=x.left+1||x.bottom<=y.top+1||y.bottom<=x.top+1))})()`), 'Campos y botón sin solaparse: '+width);
    verify(await evaluate(`(()=>{const p=document.querySelector('.client-discounts-layout').getBoundingClientRect();return [...document.querySelectorAll('.client-discount-fields input,.client-discount-fields button')].every(e=>{const r=e.getBoundingClientRect();return r.left>=p.left-1&&r.right<=p.right+1})})()`),'Campos y botón contenidos en su sección: '+width);
  };
  await viewport(1366,768); await open('single'); await tab('datos');
  await until('document.getElementById("service-monthly_fee").value==="79"');
  verify(await evaluate(`!!document.querySelector(${JSON.stringify(courtesy)}) && !document.querySelector(${JSON.stringify(debt)}).checked`), 'Dos interruptores nativos accesibles, preferencia inicial desactivada');
  const patches = await patchCount();
  await focus(debt); await press(' ', 'Space', 32);
  verify(await evaluate(`document.querySelector(${JSON.stringify(debt)}).checked && document.querySelector(${JSON.stringify(debt)}).getAttribute('aria-checked')==='true'`), 'Espacio cambia preferencia y aria-checked');
  verify(await evaluate('document.querySelector(".client-preference-saved").textContent.includes("Desactivada")&&document.querySelector(".client-preference-saved").textContent.includes("sin guardar")'), 'Diferencia entre valor editado y preferencia guardada');
  verify(await patchCount() === patches, 'Cambiar interruptor no guarda ni ejecuta procesos');
  await capture('1366-corte-sin-guardar','.client-preference[aria-labelledby="debt-auto-title"]');
  verify(await evaluate('document.getElementById("debt-auto-availability").textContent.includes("no verificada")&&!document.body.innerText.includes("todavía nadie lo dispara solo")'), 'Aviso no infiere disponibilidad del valor del interruptor');
  verify(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(debt)}).nextElementSibling).outlineStyle==='solid'`), 'Foco visible sobre el interruptor');
  await click('Guardar cambios'); await until('__clientLab.contracts[0].debt_hold_auto_enabled===true');
  verify(await evaluate('document.querySelector(".client-preference-saved").textContent.includes("Activada")&&!document.querySelector(".client-preference-saved").textContent.includes("sin guardar")'), 'Solo Guardar cambios actualiza el valor guardado');
  await capture('1366-corte-preferencia-guardada','.client-preference[aria-labelledby="debt-auto-title"]');
  const dates = await evaluate('[...document.querySelectorAll(".client-date-group dd")].map(e=>e.textContent)');
  await focus('.client-billing-dates summary'); await press('Enter','Enter',13);
  verify(await evaluate('document.querySelector(".client-billing-dates details").open'), 'Cómo se calculan abre con Enter');
  verify(JSON.stringify(dates) === JSON.stringify(await evaluate('[...document.querySelectorAll(".client-date-group dd")].map(e=>e.textContent)')), 'Desplegable conserva exactamente las fechas calculadas');
  await press('Enter','Enter',13);
  await focus(courtesy); await press(' ', 'Space',32);
  verify(await evaluate('!!document.getElementById("service-courtesy_reason")&&!document.getElementById("service-courtesy_reason").required&&!document.querySelector("[aria-labelledby=debt-auto-title][role=switch]")'), 'Cortesía conserva aparición de Motivo, validación opcional y condición del corte');
  await fill('service-courtesy_reason','Beneficio de personal · laboratorio');
  const beforeCourtesySave = await patchCount();
  await focus('.client-preference .client-inline-help summary'); await press('Enter','Enter',13);
  verify(await evaluate('document.querySelector(".client-preference details").open'), 'Más información de cortesía accesible por teclado');
  verify(await patchCount() === beforeCourtesySave, 'Editar Motivo o abrir ayuda no guarda automáticamente');
  await press('Enter','Enter',13); await click('Guardar cambios'); await until('__clientLab.contracts[0].is_courtesy===true');
  verify(await evaluate('__clientLab.calls.filter(c=>c.method==="PATCH"&&c.path.endsWith("service_contracts")).at(-1).body.courtesy_reason==="Beneficio de personal · laboratorio"'), 'Motivo de cortesía se guarda en el payload existente');
  await capture('1366-cortesia-motivo','.client-preference');

  await open('single'); await tab('facturacion');
  await until('document.querySelector(".client-discount-fields")');
  verify(await evaluate('document.querySelector(".client-discount-fields button").disabled'), 'Aplicar deshabilitado con importe inicial cero');
  await fill('contract-discount-amount','12.50');
  verify(await evaluate('document.querySelector(".client-discount-fields button").disabled'), 'Aplicar deshabilitado sin motivo');
  await fill('contract-discount-reason','Compensación sintética de revisión visual');
  await evaluate('__clientLab.discountMode="pending"'); await click('Aplicar'); await until('__clientLab.pending.length>0');
  verify(await evaluate('document.querySelector(".client-discount-fields button").disabled&&document.querySelector(".client-discount-fields button").textContent.includes("Guardando")'), 'Descuento: estado enviando conserva disabled');
  await capture('1366-descuento-enviando','.client-discounts-layout');
  await evaluate('__clientLab.discountMode="error"; __clientLab.pending.splice(0).forEach(resolve=>resolve())');
  await until('document.body.innerText.includes("Descuento rechazado en laboratorio")');
  verify(await evaluate('document.getElementById("contract-discount-amount").value==="12.5"&&document.getElementById("contract-discount-reason").value.includes("sintética")'), 'Error de descuento visible y campos conservados');
  await capture('1366-descuento-error','.client-discounts-layout');
  await evaluate('__clientLab.discountMode="success"'); await click('Aplicar'); await until('document.querySelector(".client-discounts-list").textContent.includes("Compensación sintética")');
  verify(await evaluate('__clientLab.calls.filter(c=>c.path.endsWith("finance_schedule_compensation")).at(-1).body.p_contract_id===__clientLab.id(4)'), 'Descuento mantiene RPC y contrato exactos');
  verify(await evaluate('document.querySelector(".client-discount-fields button").disabled'), 'Tras éxito se restablece el formulario');
  await click('Pago adelantado (3+1)'); await until('!!document.querySelector(".modal-panel")');
  verify(await evaluate('document.querySelector(".modal-panel").textContent.includes("Pago adelantado")'), 'Botón secundario abre el mismo flujo 3+1');
  await click('Cancelar');
  verify(await evaluate('document.querySelector(".client-invoice-action-primary").getAttribute("href")==="/facturacion"'), 'Nueva factura mantiene su ruta original');

  // Las capturas enfocan únicamente las tres áreas solicitadas, sin rehacer la ficha.
  for (const width of [1366,1600,390]) {
    await viewport(width,width===390?844:768); await open('single'); await tab('datos');
    await until('document.getElementById("service-monthly_fee").value==="79"');
    const clipSelector='.client-form-group';
    await capture(width+'-condiciones',clipSelector);
    await tab('facturacion'); await until('document.querySelector(".client-discount-fields")');
    await layout(width);
    await capture(width+'-descuentos','.client-section:has(> .client-discounts-layout)');
    await capture(width+'-facturas','.client-invoices-section');
    await tab('fotos'); await until('document.querySelectorAll(".client-equipment-photos-section img").length===2&&[...document.querySelectorAll(".client-equipment-photos-section img")].every(e=>e.complete)');
    verify(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Fotos sin desbordamiento: '+width);
    const geometry=await evaluate('(()=>{const a=document.getElementById("equipment-photo-type").getBoundingClientRect(),b=document.querySelector(".client-equipment-photo-upload").getBoundingClientRect();return {width:a.width,aTop:a.top,aBottom:a.bottom,aHeight:a.height,bTop:b.top,bHeight:b.height}})()');
    verify(geometry.aHeight===geometry.bHeight && (width===390 ? geometry.bTop>=geometry.aBottom : geometry.width<=240&&Math.abs(geometry.aTop-geometry.bTop)<=1),'Selector y botón alineados/adaptados: '+width);
    await capture(width+'-fotos-equipo','.client-equipment-photos-section');
    await focus('.client-equipment-photo-upload input');
    verify(await evaluate('document.activeElement.matches(".client-equipment-photo-upload input")'),'Agregar foto conserva input nativo enfocable: '+width);
    if (width===390) {
      await tab('datos'); await focus(courtesy); await press(' ', 'Space',32); await fill('service-courtesy_reason','Motivo en móvil');
      await capture('390-cortesia-motivo','.client-preference');
      await focus('.client-preference summary'); await press('Enter','Enter',13);
      verify(await evaluate('document.querySelector(".client-preference details").open'),'Ayuda de cortesía accesible en móvil');
      await capture('390-cortesia-mas-informacion','.client-preference');
      // Deja el borrador limpio (igual al valor guardado) antes de recargar: la
      // siguiente llamada a open() navega de verdad y, con el borrador pendiente
      // (protección de salida sin guardar), quedaría bloqueada por beforeunload.
      // El motivo se limpia ANTES de desactivar cortesía: el campo se desmonta
      // (v-if) en cuanto el interruptor vuelve a su valor guardado (false).
      await fill('service-courtesy_reason',''); await focus(courtesy); await press(' ', 'Space',32);
    }
  }
  // El archivo y toda la subida permanecen en el transporte sintético.
  await viewport(1366,768); await open('single'); await tab('fotos');
  const uploadDir=await mkdtemp(join(tmpdir(),'rayco-photo-synthetic-'));
  const photoPath=resolve(uploadDir,'serie-sintetica.svg');
  await writeFile(photoPath,'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#dbe3ed"/><text x="20" y="90">SERIE DEMO</text></svg>');
  await evaluate('document.getElementById("equipment-photo-type").value="mesh";document.getElementById("equipment-photo-type").dispatchEvent(new Event("change",{bubbles:true}));__clientLab.equipmentMode="pending"');
  const document=await c('DOM.getDocument');
  const {nodeId}=await c('DOM.querySelector',{nodeId:document.root.nodeId,selector:'.client-equipment-photo-upload input'});
  await c('DOM.setFileInputFiles',{nodeId,files:[photoPath]}); await until('__clientLab.pending.length>0');
  verify(await evaluate('document.querySelector(".client-equipment-photo-upload input").disabled&&document.querySelector(".client-equipment-photo-upload").textContent.includes("Subiendo")'),'Agregar foto inicia subida directa y refleja estado enviando');
  await capture('1366-foto-enviando','.client-equipment-photos-section');
  await evaluate('__clientLab.equipmentMode="error";__clientLab.pending.splice(0).forEach(resolve=>resolve())');await until('document.body.innerText.includes("Subida rechazada en laboratorio")');
  verify(await evaluate('!document.querySelector(".client-equipment-photo-upload input").disabled'),'Error de subida permite reintentar');
  await capture('1366-foto-error','.client-equipment-photos-section');
  await evaluate('__clientLab.equipmentMode="success"');await c('DOM.setFileInputFiles',{nodeId,files:[photoPath]});
  await until('document.querySelectorAll(".client-equipment-photos-section img").length===3');
  verify(await evaluate('(()=>{const b=__clientLab.calls.findLast(c=>c.method==="POST"&&c.path.endsWith("client_equipment_photos")).body;return b.contract_id===__clientLab.id(4)&&b.equipment_type==="mesh"&&b.status==="approved"})()'),'Subida real de componente mantiene categoría, contrato y aprobación existentes');
  await capture('1366-foto-agregada','.client-equipment-photos-section');
  await open('single','SOPORTE'); await tab('datos');
  verify(await evaluate(`document.querySelector(${JSON.stringify(debt)}).disabled`),'Permiso de corte permanece restringido a ADMIN/SUPERADMIN');
  await tab('facturacion');
  verify(await evaluate('!document.querySelector(".client-discount-entry")&&!document.querySelector(".client-invoice-action-secondary")&&!!document.querySelector(".client-invoice-action-primary")'),'Descuentos y 3+1 conservan permisos, Nueva factura conserva acceso existente');
  await writeFile(join(output,'resultado.json'),JSON.stringify({result:'PASS',checks:controlChecks,viewports:[1366,1600,390],realComponents:true,realStores:true,transportOnly:true,productionWrites:0,initialCalls:startChecks},null,2)+'\n');
}
