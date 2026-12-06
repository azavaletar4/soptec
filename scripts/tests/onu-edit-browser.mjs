// Editor Vue real y contrato de metadatos real; stores aislados, sin API ni equipos.
import { build, preview } from 'vite';
import { fixtureConfig } from '../onu-detail-preview.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const output = 'docs/evidencias/ficha-onu-20261205/editar-informacion';
await mkdir(output, { recursive: true });
const config = fixtureConfig();
const buildConfig = { outDir: 'dist/onu-edit-preview', rollupOptions: { input: resolve(config.root, 'scripts/tests/onu-detail-preview.html') } };
await build({ ...config, logLevel: 'error', build: buildConfig });
const server = await preview({ ...config, logLevel: 'error', build: buildConfig, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
const base = server.resolvedUrls.local[0];
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--disable-extensions',
  '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost',
  '--remote-debugging-port=0', '--user-data-dir=' + await mkdtemp(join(tmpdir(), 'rayco-onu-edit-')), 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let ws, sequence = 0, lastStep = 'inicio';
const pending = new Map(), errors = [], external = [], checks = [];
function check(value, label) { assert(value, label); checks.push(label); }
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Chrome timeout')), 20000); let log = '';
    chrome.stderr.on('data', b => { log += b; const m = log.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    chrome.on('error', reject);
  });
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (p) m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
    if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith(base) && !m.params.request.url.startsWith('data:')) external.push(m.params.request.url);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence; const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 20000);
    pending.set(id, { resolve: value => { clearTimeout(timeout); resolve(value); }, reject: e => { clearTimeout(timeout); reject(e); } });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const c = (method, params = {}) => send(method, params, sessionId);
  await c('Page.enable'); await c('Runtime.enable'); await c('Network.enable');
  await c('Network.setBlockedURLs', { urls: ['https://*', '*supabase*', '*/api/*', '*192.168.*', '*10.15.*'] });
  const evaluate = async expression => {
    lastStep = expression;
    const r = await c('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value;
  };
  const until = async expression => { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 50)); } throw Error('UI timeout: ' + expression); };
  const viewport = (width, height) => c('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 641 });
  const click = async label => {
    check(await evaluate(`(()=>{const b=[...document.querySelectorAll('.onu-edit-panel button,.onu-panel button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)return false;b.click();return true})()`), 'Acción disponible: ' + label);
    await evaluate('harness.nextTick()');
  };
  const fill = async (id, value) => { await evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`); await evaluate('harness.nextTick()'); };
  const show = async (name = 'guardada', populated = true) => {
    await evaluate(`harness.show(${JSON.stringify(name)})`);
    if (populated) await evaluate('Object.assign(harness.state.ont,{description:"Equipo de demostración · Sector Norte",address_comment:"Av. Los Jardines 245",contact:"900 000 000",latitude:-8.115,longitude:-79.029})');
    await click('Editar información');
  };
  const noOverflow = async label => {
    const failures = await evaluate(`Array.from(document.querySelectorAll('.onu-edit-panel,.onu-edit-panel *')).filter(e=>e.getClientRects().length&&e.clientWidth>0&&e.scrollWidth>e.clientWidth+2&&!['INPUT','SELECT'].includes(e.tagName)).map(e=>e.className)`);
    check(failures.length === 0, label + ': sin desbordes');
  };
  const shot = async name => { await new Promise(r => setTimeout(r, 100)); const result = await c('Page.captureScreenshot', { format: 'png' }); await writeFile(join(output, name + '.png'), Buffer.from(result.data, 'base64')); };
  await viewport(1366, 768);
  await c('Page.navigate', { url: base + 'scripts/tests/onu-detail-preview.html' });
  await until('window.ready===true');
  await show();
  check(await evaluate('!!document.querySelector(".onu-edit-panel")&&!document.querySelector(".onu-panel")'), 'Editor real sustituye la ficha sin superponer modales');
  check(await evaluate('harness.calls.every(c=>c.method==="editZone")'), 'Abrir editor con catálogo cargado no consulta ni guarda');
  check(await evaluate('document.getElementById("onu-edit-name").value==="Equipo de demostración · Sector Norte"'), 'Campos precargados desde metadatos de la ONU');
  check(await evaluate('document.querySelector(".onu-edit-content").textContent.includes("NAP real del contrato")'), 'Aviso de splitter de texto libre conservado');
  check(await evaluate('document.querySelector(".onu-edit-footer").getBoundingClientRect().bottom<=innerHeight'), 'Guardar y cancelar visibles a 1366×768');
  check(await evaluate('document.getElementById("onu-edit-longitude").getBoundingClientRect().bottom<=document.querySelector(".onu-edit-footer").getBoundingClientRect().top'), 'Campos de ubicación visibles sin desplazarse en escritorio');
  check(await evaluate('[...document.querySelectorAll(".onu-edit-panel input,.onu-edit-panel select")].every(e=>!!document.querySelector(`label[for="${e.id}"]`))'), 'Todos los campos tienen etiqueta accesible');
  await noOverflow('Escritorio'); await shot('01-escritorio');

  check(await evaluate('document.activeElement===document.querySelector(".onu-edit-panel")'), 'Foco inicial en editor');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  check(await evaluate('document.activeElement.type==="submit"'), 'Shift Tab inicial queda en el editor');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  check(await evaluate('document.activeElement.getAttribute("aria-label")==="Cerrar edición de ONU"'), 'Tab vuelve al cierre accesible');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await evaluate('!harness.state.editing&&document.activeElement.id==="opener"'), 'Escape cierra y devuelve foco al listado');
  check(await evaluate('harness.calls.every(c=>c.method!=="updateOntMeta")'), 'Cancelar por teclado no guarda');

  await show('vacia', false);
  check(await evaluate('[...document.querySelectorAll(".onu-edit-panel input")].every(e=>e.value===""&&!e.required)'), 'Campos opcionales vacíos conservados');
  check(await evaluate('document.getElementById("onu-edit-zone").value===""&&!document.querySelector(".onu-edit-map")'), 'Sin zona y sin enlace de mapa inventado');
  await evaluate('harness.calls.length=0'); await click('Guardar cambios');
  const blank = await evaluate('harness.calls.find(c=>c.method==="updateOntMeta")');
  assert.deepEqual(blank.payload, { zone_id: null, splitter: null, splitter_port: null, description: null, address_comment: null, contact: null, latitude: null, longitude: null });
  check(await evaluate('!harness.state.editing&&harness.calls.some(c=>c.method==="saved")'), 'Guardar campos vacíos conserva payload null y evento saved');

  await show();
  await fill('onu-edit-zone', 'zone-synthetic-south'); await fill('onu-edit-name', 'Descripción actualizada de demostración');
  await fill('onu-edit-latitude', '0'); await fill('onu-edit-longitude', '-79.05');
  check(await evaluate('document.querySelector(".onu-edit-map").getAttribute("href")==="https://www.google.com/maps?q=0,-79.05"'), 'Mapa reutiliza coordenadas sin abrirlo');
  await evaluate('harness.state.metadataMode="pending";harness.calls.length=0'); await click('Guardar cambios');
  check(await evaluate('document.querySelector(".onu-edit-save").disabled&&document.querySelector(".onu-edit-save").textContent.includes("Guardando")'), 'Carga visible y botón deshabilitado');
  await evaluate('document.querySelector(".onu-edit-panel").requestSubmit()');
  check(await evaluate('harness.calls.filter(c=>c.method==="updateOntMeta").length===1'), 'Envío repetido por teclado no duplica guardado');
  const sent = await evaluate('harness.calls.find(c=>c.method==="updateOntMeta")');
  assert.deepEqual(sent, { method: 'updateOntMeta', deviceId: 'olt-synthetic', ontId: 'onu-synthetic', payload: { zone_id: 'zone-synthetic-south', splitter: 'NAP de demostración 08', splitter_port: '4', description: 'Descripción actualizada de demostración', address_comment: 'Av. Los Jardines 245', contact: '900 000 000', latitude: 0, longitude: -79.05 } });
  checks.push('Mismos ocho campos, conversión numérica y destino de guardado; sin credenciales ni datos del cliente');
  await shot('02-guardando');
  await evaluate('harness.settleMetadata(true)'); await until('!!document.querySelector(".onu-edit-error")');
  check(await evaluate('document.querySelector(".onu-edit-error").getBoundingClientRect().bottom<=innerHeight'), 'Error visible junto a las acciones sin buscarlo al desplazar');
  check(await evaluate('!document.querySelector(".onu-edit-save").disabled&&document.getElementById("onu-edit-name").value==="Descripción actualizada de demostración"'), 'Error libera botón y conserva lo editado');
  await evaluate('document.querySelector(".onu-edit-content").scrollTop=9999'); await shot('03-error');
  await evaluate('harness.state.metadataMode="success"'); await click('Guardar cambios');
  check(await evaluate('!harness.state.editing&&harness.calls.filter(c=>c.method==="saved").length===1'), 'Reintento correcto cierra con un solo evento saved');

  await show(); await evaluate('document.querySelector(".onu-edit-new-zone").open=true'); await evaluate('harness.nextTick()');
  await fill('onu-edit-new-zone', '  Zona nueva de demostración  '); await click('Crear zona');
  check(await evaluate('document.getElementById("onu-edit-zone").value==="zone-synthetic-new"&&document.getElementById("onu-edit-new-zone").value===""'), 'Crear zona conserva selección automática y limpieza del nombre');
  check(await evaluate('harness.calls.some(c=>c.method==="createZone"&&c.name==="Zona nueva de demostración")'), 'Creación de zona conserva trim existente');
  await noOverflow('Creación de zona'); await shot('04-crear-zona');
  await fill('onu-edit-new-zone', 'Otra zona'); await evaluate('harness.state.zoneMode="error"'); await click('Crear zona');
  check(await evaluate('document.querySelector(".onu-edit-error").textContent.includes("No se pudo crear")'), 'Error de creación sigue visible');

  for (const width of [320, 390, 768]) {
    await viewport(width, 844); await show('larga'); await noOverflow('Editor con serial largo ' + width);
  }
  await viewport(390, 844); await show(); await shot('05-movil');
  await evaluate('document.querySelector(".onu-edit-content").scrollTop=9999'); await shot('06-movil-ubicacion');
  check(await evaluate('document.querySelector(".onu-edit-footer").getBoundingClientRect().bottom<=innerHeight'), 'Guardar y cancelar accesibles en móvil');
  await click('Cancelar');
  check(await evaluate('!harness.state.editing'), 'Cancelar móvil conserva cierre');
  check(errors.length === 0, 'Sin excepciones del navegador');
  check(external.length === 0, 'Cero solicitudes externas o a API');
  await writeFile(join(output, 'resultado.json'), JSON.stringify({ result: 'PASS', synthetic: true, baseCommit: 'd41ee51', checks, browserErrors: errors, externalRequests: external, realEquipmentCalls: 0, realDatabaseWrites: 0 }, null, 2) + '\n');
  console.log(`ONU_EDIT_PASS: ${checks.length} comprobaciones; 6 capturas con mocks; cero escrituras reales`);
} catch (error) { console.error('Último paso:', lastStep); console.error(JSON.stringify(errors)); throw error; }
finally { ws?.close(); chrome.kill(); await new Promise(resolve => server.httpServer.close(resolve)); }
