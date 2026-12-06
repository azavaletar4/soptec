// Componente real + stores sintéticos. Red externa bloqueada y sin backend.
import { build, preview } from 'vite';
import { fixtureConfig } from '../onu-detail-preview.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const output = 'docs/evidencias/ficha-onu-20261205/revision-visual';
await mkdir(output, { recursive: true });
const config = fixtureConfig();
// Artefacto estático: HMR u optimización de otro Vite local no interrumpen la prueba.
const buildConfig = { outDir: 'dist/onu-detail-preview', rollupOptions: { input: resolve(config.root, 'scripts/tests/onu-detail-preview.html') } };
await build({ ...config, logLevel: 'error', build: buildConfig });
const server = await preview({ ...config, logLevel: 'error', build: buildConfig, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
const base = server.resolvedUrls.local[0];
const profile = await mkdtemp(join(tmpdir(), 'rayco-onu-detail-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--disable-extensions',
  '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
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
  await c('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
  const evaluate = async expression => {
    lastStep = expression;
    const r = await c('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value;
  };
  const until = async expression => { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 50)); } throw Error('UI timeout: ' + expression); };
  const click = async label => {
    const ok = await evaluate(`(()=>{const b=[...document.querySelectorAll('.onu-panel button, .onu-confirm button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}); if(!b || b.disabled)return false; b.click(); return true;})()`);
    assert(ok, 'Botón no disponible: ' + label); await evaluate('harness.nextTick()');
  };
  const show = async (name, role = 'ADMIN') => { await evaluate(`harness.show(${JSON.stringify(name)},${JSON.stringify(role)})`); };
  const text = () => evaluate('document.querySelector(".onu-panel").innerText');
  const viewport = async (width, height) => { await c('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 641 }); };
  const shot = async name => { await new Promise(r => setTimeout(r, 150)); const result = await c('Page.captureScreenshot', { format: 'png' }); await writeFile(join(output, name + '.png'), Buffer.from(result.data, 'base64')); };
  const noOverflow = async label => {
    const failures = await evaluate(`Array.from(document.querySelectorAll('.onu-panel, .onu-panel *')).filter(e=>e.getClientRects().length && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2 && !['PRE'].includes(e.tagName)).map(e=>e.className).slice(0,8)`);
    check(failures.length === 0, label + ': sin desbordes ' + failures.join(','));
  };
  const actionsVisible = async label => {
    check(await evaluate(`Array.from(document.querySelectorAll('.onu-actions button')).every(b=>{const r=b.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth})`), label);
  };
  await viewport(1366, 768);
  await c('Page.navigate', { url: base + 'scripts/tests/onu-detail-preview.html' });
  await until('window.ready===true');
  check(await evaluate('harness.calls.length===0'), 'Abrir ficha no consulta equipos');
  check((await text()).includes('-17.45 dBm') && (await text()).includes('2.04 dBm'), 'Sin lectura actual muestra valores guardados sin inventar');
  check((await text()).includes('Última lectura guardada') && (await text()).includes('No es una medición actual'), 'Advertencia histórica compacta y explícita');
  check((await text()).includes('3:54 p.'), 'Fecha histórica en Lima aun con navegador en Tokio');
  check(!/T20:54|\+00:00/.test(await text()), 'Sin ISO crudo en pantalla');
  check(!(await text()).includes('Rx OLT'), 'No confunde Tx ONU con Rx OLT');
  check(!(await text()).includes('300/300 Mbps'), 'Perfil no se interpreta como velocidad');
  check(await evaluate('document.querySelector(".onu-service-overview").textContent.includes("Mariana Torres de la Cruz") && document.querySelector(".onu-service-overview").textContent.includes("SMARTOLT-300M-UP")'), 'Resumen operativo incluye cliente vinculado y perfil literal');
  check(await evaluate('[...document.querySelectorAll(".onu-client-links a")].map(a=>a.getAttribute("href")).join("|")==="/clientes/client-synthetic|/clientes/client-synthetic/servicios/contract-synthetic"'), 'Enlaces usan cliente y contrato existentes exactos');
  check(await evaluate('document.querySelector(".onu-operational").getBoundingClientRect().height<210'), 'Resumen guardado compacto en escritorio');
  check(await evaluate('document.querySelectorAll(".onu-heading h2").length===1 && document.querySelectorAll(".onu-equipment-icon").length===1'), 'Identidad protagonista con icono y serial único');
  check(await evaluate('document.querySelectorAll(".onu-info-grid, .onu-footer").length===0'), 'Sin tres tarjetas de datos ni pie fijo');
  await noOverflow('Escritorio 1366×768'); await actionsVisible('Acciones visibles sin desplazarse a 1366×768'); await shot('01-escritorio-guardada');

  check(await evaluate('document.activeElement===document.querySelector(".onu-panel")'), 'Foco inicial en diálogo');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  check(await evaluate('document.activeElement.textContent.trim()==="Cerrar ficha"'), 'Shift Tab inicial no escapa del diálogo');
  await evaluate('document.querySelector(".onu-panel").focus()');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  check(await evaluate('document.activeElement.getAttribute("aria-label")==="Cerrar ficha ONU"'), 'Tab alcanza cierre accesible');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
  check(await evaluate('document.activeElement.textContent.trim()==="Cerrar ficha"'), 'Shift Tab queda dentro de la ficha');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await evaluate('!harness.state.open && document.activeElement.id==="opener"'), 'Escape cierra y restaura foco del listado');
  check(await evaluate('document.body.innerText.includes("página 3")'), 'Cierre conserva contexto del listado');

  await show('actual');
  check((await text()).includes('-22.29 dBm') && (await text()).includes('2.04 dBm'), 'Rx y Tx de ONU se muestran por separado');
  check(!(await text()).includes('Última lectura guardada') && !(await text()).includes('-17.45'), 'Lectura actual sustituye guardada sin duplicar ni mezclar');
  await actionsVisible('Acciones visibles con lectura actual a 1366×768'); await shot('02-escritorio-actual');
  check(await evaluate('document.querySelector(".onu-power strong").classList.contains("tone-healthy")'), 'Rx saludable usa color verde');
  await show('baja');
  check(await evaluate('document.querySelector(".onu-power strong").classList.contains("tone-warning")'), 'Señal bajo umbral existente usa ámbar');
  await show('desconectada');
  check((await text()).includes('Desconectada'), 'Equipo desconectado');
  await shot('05-desconectada');
  await show('deshabilitada');
  check((await text()).includes('Deshabilitada administrativamente') && !(await text()).includes('En línea'), 'Estado administrativo tiene prioridad');
  await show('antigua');
  check((await text()).includes('No confirmado') && (await text()).includes('Última lectura guardada'), 'Evidencia vencida no aparenta estado ni señal actual');
  check((await text()).includes('hace 2 d'), 'Antigüedad conservada al abrir');
  await shot('06-lectura-antigua');
  await show('actual');
  await evaluate('harness.state.clock += 61000');
  await until('document.querySelector(".onu-state").textContent.includes("No confirmado")');
  check((await text()).includes('Última lectura guardada') && !(await text()).includes('-22.29'), 'Lectura caduca con ficha abierta sin red');

  await show('guardada');
  await evaluate('harness.state.signalMode="pending";harness.calls.length=0');
  await click('Consultar señal');
  check(await evaluate('[...document.querySelectorAll("button")].some(b=>b.disabled&&b.textContent.includes("Consultando"))'), 'Consulta muestra carga y bloquea doble clic');
  await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.includes("Consultando")).click()');
  check(await evaluate('harness.calls.filter(c=>c.method==="getSignal").length===1'), 'Solo una consulta durante carga');
  await shot('07-consulta-en-curso');
  await evaluate('harness.settleSignal(true)');
  await until('document.querySelector(".onu-error")!==null');
  check((await text()).includes('No se pudo consultar la señal'), 'Error visible y legible');
  check(await evaluate('[...document.querySelectorAll("button")].some(b=>!b.disabled&&b.textContent.trim()==="Consultar señal")'), 'Error libera botón para reintento');
  await shot('08-consulta-error');
  await evaluate('harness.state.signalMode="success"'); await click('Consultar señal');
  await until('document.querySelector(".onu-power strong").textContent.includes("-22.29")');
  check(await evaluate('harness.calls.filter(c=>c.method==="getSignal").length===2'), 'Reintento manual exitoso');
  check(!(await text()).includes('No se pudo consultar la señal'), 'Reintento limpia error anterior');

  await show('vacia', 'TECNICO_RED');
  check(!(await text()).includes('Habilitar TR-069') && !(await text()).includes('Vincular a cliente'), 'TECNICO_RED conserva restricciones administrativas');
  check((await text()).includes('Pendiente de vincular') && (await text()).includes('Sin dirección registrada'), 'Campos vacíos sin datos inventados');
  check(await evaluate('[...document.querySelectorAll(".onu-power strong")].every(n=>n.textContent==="Sin datos")'), 'Sin lecturas actuales ni históricas muestra Sin datos');
  check(await evaluate('document.querySelector("form")===null'), 'WAN no exige campos en flujo habitual');
  await click('Configurar WAN/PPPoE desde la OLT');
  check(await evaluate('document.querySelectorAll("form input").length===3 && [...document.querySelectorAll("form input")].every(i=>i.value==="")'), 'Formulario avanzado existente separado y sin credenciales');
  await show('vacia', 'ADMIN');
  check((await text()).includes('Vincular a cliente') && (await text()).includes('Habilitar TR-069'), 'ADMIN mantiene acciones administrativas existentes');
  await click('Vincular a cliente');
  check(await evaluate('harness.calls.some(c=>c.method==="link"&&c.id==="onu-synthetic")'), 'Vincular conserva evento y equipo');
  await click('Habilitar TR-069');
  check(await evaluate('document.activeElement===document.querySelector(".onu-confirm")'), 'Confirmación TR-069 recibe foco');
  check(await evaluate('document.querySelector(".onu-panel").inert'), 'Diálogo principal inerte durante confirmación');
  await click('Cancelar');
  check(await evaluate('!document.querySelector(".onu-confirm") && document.activeElement.hasAttribute("data-enable-tr069")'), 'Cancelar vuelve al botón sin habilitar');
  check(await evaluate('harness.calls.every(c=>c.method!=="enableTr069Guided")'), 'Cancelar no ejecuta habilitación');
  await click('Habilitar TR-069');
  await c('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await evaluate('harness.state.open && !document.querySelector(".onu-confirm")'), 'Escape solo cierra confirmación superior');
  await show('vacia', 'SUPERADMIN');
  check((await text()).includes('Vincular a cliente') && (await text()).includes('Habilitar TR-069'), 'SUPERADMIN conserva aprobación administrativa');

  await show('tr069'); await evaluate('harness.calls.length=0');
  await new Promise(r => setTimeout(r, 300));
  check(await evaluate('harness.calls.length===0'), 'TR-069 habilitado tampoco consulta al abrir');
  check((await text()).includes('Habilitado · sin comprobar') && !(await text()).includes('Esperando conexión'), 'Sin consulta no se inventa estado de comunicación TR-069');
  await click('Comprobar TR-069');
  check((await text()).includes('Administrar TR-069'), 'Comprobación manual conserva acceso TR-069');
  await click('Administrar TR-069');
  check(await evaluate('harness.calls.some(c=>c.method==="openTr069"&&c.id==="onu-synthetic")'), 'Administración emite equipo correcto');

  await show('guardada'); await evaluate('harness.calls.length=0');
  await click('Editar información');
  check(await evaluate('harness.calls.some(c=>c.method==="editZone"&&c.id==="onu-synthetic")'), 'Editar conserva evento y equipo');
  check(await evaluate('document.querySelector(".onu-edit-panel")!==null && !document.querySelector(".onu-panel")'), 'Editar abre el componente real sin superponer fichas');
  await show('guardada');
  await click('Ver configuración'); await until('document.querySelector(".onu-config")!==null');
  check(await evaluate('harness.calls.filter(c=>c.method==="fetchRunningConfig").length===1'), 'Configuración solo consulta al pulsar');
  await click('Ocultar configuración'); await click('Ver configuración');
  check(await evaluate('harness.calls.filter(c=>c.method==="fetchRunningConfig").length===1'), 'Reapertura conserva configuración cargada');
  await show('guardada'); await evaluate('harness.state.configMode="error"');
  await click('Ver configuración'); await until('document.querySelector("#onu-config .onu-error")!==null');
  check((await text()).includes('Configuración no disponible'), 'Error de configuración conservado');

  for (const width of [320, 390, 768, 1366]) {
    await viewport(width, width < 641 ? 844 : 1000); await show('larga'); await noOverflow('Nombre y perfil largos ' + width);
  }
  await viewport(390, 844); await show('guardada'); await actionsVisible('Acciones visibles al abrir en móvil'); await shot('03-movil-guardada');
  await show('actual'); await actionsVisible('Acciones visibles con lectura actual en móvil'); await shot('04-movil-actual');
  await show('guardada'); await evaluate('document.querySelector(".onu-content").scrollTop=9999'); await shot('09-movil-detalles');
  await show('larga'); await noOverflow('Móvil largo'); await shot('10-movil-nombres-largos');
  await show('vacia'); await noOverflow('Móvil vacío'); await shot('11-movil-campos-vacios');
  await viewport(768, 1000); await show('guardada'); await noOverflow('Tableta');
  check(errors.length === 0, 'Sin excepciones del navegador');
  check(external.length === 0, 'Cero solicitudes a redes externas o API');
  await writeFile(join(output, 'resultado.json'), JSON.stringify({ result: 'PASS', designApproval: 'PENDIENTE DE REVISIÓN VISUAL DEL PROPIETARIO', synthetic: true, baseCommit: '4ce6a97', timezoneBrowser: 'Asia/Tokyo',
    sourceFiles: ['src/views/olt/OntDetailModal.vue', 'src/views/olt/OntDetailIcon.vue', 'src/lib/ontDetailPresentation.ts', 'src/lib/__tests__/ontDetailPresentation.test.ts', 'scripts/onu-detail-preview.mjs', 'scripts/tests/onu-detail-preview.html', 'scripts/tests/onu-detail-fixture.mjs', 'scripts/tests/onu-detail-mocks.mjs', 'scripts/tests/onu-detail-browser.mjs', 'ESTADO_DESARROLLO.md'],
    evidenceDirectory: output, checks, browserErrors: errors, externalRequests: external, realEquipmentCalls: 0 }, null, 2) + '\n');
  console.log(`ONU_DETAIL_PASS: ${checks.length} comprobaciones; 11 capturas con mocks; cero llamadas reales; diseño pendiente de revisión visual`);
} catch (error) {
  console.error('Último paso:', lastStep); console.error(JSON.stringify(errors)); throw error;
} finally {
  ws?.close(); chrome.kill(); await new Promise(resolve => server.httpServer.close(resolve));
}
