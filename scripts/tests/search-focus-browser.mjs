// UI real con datos sinteticos. Todo acceso externo se intercepta; ninguna
// escritura se permite. Reproduce y verifica la correccion del buscador que
// perdia el foco en Clientes e Inventario (08/12/2026): escritura REAL
// caracter por caracter via CDP Input.insertText (nunca fill()/.value=),
// comprobando document.activeElement entre cada tecla -- un remonte del
// <input> (la causa real) deja ese elemento desmontado y la comparacion
// deja de ser verdadera, aunque .value se vea correcto.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

process.env.VITE_SUPABASE_URL = 'https://search-focus.invalid';
process.env.VITE_SUPABASE_ANON_KEY = 'synthetic';

const server = await createServer({ server: { host: '127.0.0.1', port: 4189, strictPort: true } });
await server.listen();
console.log('Local synthetic server ready');
const profile = await mkdtemp(join(tmpdir(), 'search-focus-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let ws;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let log = ''; const timeout = setTimeout(() => reject(Error('Chrome timeout')), 20000);
    chrome.on('error', reject);
    chrome.stderr.on('data', b => { log += b; const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timeout); resolve(match[1]); } });
  });
  ws = new WebSocket(endpoint); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; setTimeout(() => j(Error('WebSocket timeout')), 15000).unref(); });
  let seq = 0; const pending = new Map(); const exceptions = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (p) m.error ? p.reject(Error(JSON.stringify(m.error))) : p.resolve(m.result); } if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params); };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => reject(Error('CDP timeout: ' + method)), 45000); pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: err => { clearTimeout(timer); reject(err); } }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const c = (method, params = {}) => send(method, params, sessionId);
  await c('Page.enable'); await c('Runtime.enable'); await c('Network.enable');
  await c('Network.setBlockedURLs', { urls: ['*search-focus.invalid/*'] });
  const evaluate = async expression => { const r = await c('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  async function until(expression, label) { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw Error('Timeout: ' + (label ?? expression)); }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---- Fixture: datos sinteticos minimos para Clientes e Inventario ----
  function fixture() {
    const id = '00000000-0000-4000-8000-000000000001';
    const now = Math.floor(Date.now() / 1000), enc = o => btoa(JSON.stringify(o)).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_');
    const user = { id, aud: 'authenticated', role: 'authenticated', email: 'search@example.invalid', app_metadata: {}, user_metadata: {} };
    localStorage.setItem('sb-search-focus-auth-token', JSON.stringify({ access_token: enc({ alg: 'HS256' }) + '.' + enc({ sub: id, exp: now + 3600, role: 'authenticated' }) + '.synthetic', refresh_token: 'synthetic', expires_at: now + 3600, user }));
    localStorage.setItem('sb-mzupdnjegfwmpajywckd-auth-token', localStorage.getItem('sb-search-focus-auth-token'));
    const clients = [
      { id: 'c1', first_name: 'Mariana', last_name: 'Quispe Rojas', document_number: 'DOC-1', document_type: 'cedula', status: 'active', created_at: '2026-10-01', phone: '5551', email: 'c1@example.invalid', service_contracts: [{ id: 'c1-0', client_id: 'c1', status: 'active', client_code: 'CODE-1', priority: 'medium' }], installations: [] },
      { id: 'c2', first_name: 'Mariano', last_name: 'Diaz', document_number: 'DOC-2', document_type: 'cedula', status: 'active', created_at: '2026-10-01', phone: '5552', email: 'c2@example.invalid', service_contracts: [{ id: 'c2-0', client_id: 'c2', status: 'active', client_code: 'CODE-2', priority: 'medium' }], installations: [] },
      { id: 'c3', first_name: 'Carlos', last_name: 'Fernandez', document_number: 'DOC-3', document_type: 'cedula', status: 'active', created_at: '2026-10-01', phone: '5553', email: 'c3@example.invalid', service_contracts: [{ id: 'c3-0', client_id: 'c3', status: 'active', client_code: 'CODE-3', priority: 'medium' }], installations: [] },
    ];
    const albums = [
      { album_slug: 'onu', album_name: 'ONU/ONT', icon: 'router', color: 'sky', sort_order: 1, item_count: 2, low_stock: 0, total_value: 500 },
      { album_slug: 'por_recoger', album_name: 'Por recoger', icon: 'box', color: 'amber', sort_order: 2, item_count: 0, low_stock: 0, total_value: 0 },
      { album_slug: 'averiados', album_name: 'Averiados', icon: 'alert', color: 'red', sort_order: 3, item_count: 0, low_stock: 0, total_value: 0 },
    ];
    const categories = [{ id: 'cat-1', slug: 'onu', name: 'ONU/ONT', icon: 'router', color: 'sky' }];
    const products = [
      { id: 'p1', name: 'Router Mariana Pro', category: 'onu', category_id: 'cat-1', unit: 'unidad', price: 120, min_stock: 1, current_stock: 5, is_active: true, is_serialized: true, purchase_date: null, created_at: '2026-10-01', updated_at: '2026-10-01', inventory_categories: categories[0] },
      { id: 'p2', name: 'Router Mariano Lite', category: 'onu', category_id: 'cat-1', unit: 'unidad', price: 90, min_stock: 1, current_stock: 3, is_active: true, is_serialized: true, purchase_date: null, created_at: '2026-10-01', updated_at: '2026-10-01', inventory_categories: categories[0] },
      { id: 'p3', name: 'Cable UTP', category: 'otros', category_id: null, unit: 'metro', price: 1, min_stock: 10, current_stock: 200, is_active: true, is_serialized: false, purchase_date: null, created_at: '2026-10-01', updated_at: '2026-10-01', inventory_categories: null },
    ];
    window.__searchDelayMs = 0; window.__searchFail = false; window.__searchCalls = [];
    const realFetch = window.fetch.bind(window); window.__calls = [];
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.origin === location.origin && !url.pathname.startsWith('/api/')) return realFetch(input, init);
      const method = init.method ?? 'GET'; window.__calls.push({ path: url.pathname, search: url.search, method });
      const table = url.pathname.split('/').at(-1);
      // Las RPC de solo lectura de PostgREST (ej. inventory_get_albums) viajan
      // por POST aunque no escriban nada -- no es una escritura real a bloquear.
      const READ_ONLY_RPCS = new Set(['inventory_get_albums']);
      if (!['GET', 'HEAD'].includes(method) && !READ_ONLY_RPCS.has(table)) throw Error('Blocked write: ' + method);
      const respond = (data, status = 200) => {
        if (Array.isArray(data)) {
          const offset = Number(url.searchParams.get('offset') || 0);
          const limit = Number(url.searchParams.get('limit') || data.length);
          const page = data.slice(offset, offset + limit);
          return new Response(JSON.stringify(page), { status, headers: { 'Content-Type': 'application/json', 'Content-Range': `${offset}-${offset + page.length - 1}/${data.length}` } });
        }
        return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      };
      if (table === 'user') return respond(user);
      if (table === 'profiles') return respond({ id, role: 'ADMIN', must_change_password: false });
      if (table === 'clients') return respond(clients);
      if (table === 'service_contracts') return respond(clients.flatMap(cl => cl.service_contracts));
      if (table === 'installations') return respond([]);
      if (table === 'inventory_get_albums') return respond(albums);
      if (table === 'inventory_categories') return respond(categories);
      if (table === 'inventory_products' || table === 'inventory_units') {
        window.__searchCalls.push({ table, search: url.search, at: Date.now() });
        // Extrae el termino real de ilike."%termino%" (name.ilike./category.ilike.)
        // en vez de adivinar por palabra -- replica la semantica real del %like%.
        const termMatch = decodeURIComponent(url.search).match(/ilike\.%?"?%([^%"]+)%/);
        const term = (termMatch?.[1] ?? '').toLowerCase();
        if (window.__searchFail) { if (window.__searchDelayMs) await new Promise(r => setTimeout(r, window.__searchDelayMs)); return respond({ message: 'Synthetic search failure' }, 500); }
        if (window.__searchDelayMs) await new Promise(r => setTimeout(r, window.__searchDelayMs));
        if (table === 'inventory_units') return respond([]);
        const matches = term ? products.filter(p => p.name.toLowerCase().includes(term)) : [];
        return respond(matches);
      }
      return respond([]);
    };
  }
  await c('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fixture.toString() + ')();' });

  const navigate = async (path) => { await c('Page.navigate', { url: 'http://127.0.0.1:4189' + path }); };
  // Escritura REAL caracter por caracter via CDP (nunca fill()/.value=): cada
  // llamada pasa por el pipeline nativo de insercion de texto del navegador.
  const typeChar = ch => c('Input.insertText', { text: ch });
  const pressKey = async (key, windowsVirtualKeyCode) => { await c('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode }); await c('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode }); };
  const backspace = () => pressKey('Backspace', 8);
  const arrowLeft = () => pressKey('ArrowLeft', 37);
  const tab = () => pressKey('Tab', 9);
  const check = (ok, label) => { if (!ok) throw Error('FALLO: ' + label); console.log('OK: ' + label); };

  // ================= CLIENTES =================
  await navigate('/clientes');
  await until('document.querySelector(\'input[placeholder^="Buscar por nombre"]\')', 'input de Clientes presente');
  await evaluate(`window.__probe = document.querySelector('input[placeholder^="Buscar por nombre"]')`);
  await evaluate(`window.__probe.focus()`);
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco inicial tras un solo clic');

  for (const ch of 'Mariana') {
    await typeChar(ch);
    await sleep(120); // pausa real entre teclas, suficiente para que se actualicen los resultados
    check(await evaluate('document.activeElement === window.__probe'), `Clientes: foco se conserva tras escribir "${ch}"`);
  }
  check(await evaluate('window.__probe.value === "Mariana"'), 'Clientes: valor final "Mariana" sin perder pulsaciones');
  await until('document.querySelectorAll("tbody tr").length===1 && document.querySelector("tbody").textContent.includes("Mariana Quispe")', 'Clientes: filtro muestra solo a Mariana');

  // Borrar, pegar y editar en medio del texto conservando el cursor.
  for (let i = 0; i < 3; i++) { await backspace(); await sleep(80); } // "Mariana" -> "Mari"
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco se conserva al borrar');
  check(await evaluate('window.__probe.value === "Mari"'), 'Clientes: borrado parcial correcto ("Mari")');
  await typeChar('ano'); // simula pegar un fragmento de una vez (no caracter por caracter) -> "Mariano"
  await sleep(150);
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco se conserva tras pegar');
  check(await evaluate('window.__probe.value === "Mariano"'), 'Clientes: valor tras pegar fragmento ("Mariano")');
  await until('document.querySelector("tbody").textContent.includes("Mariano Diaz") && document.querySelectorAll("tbody tr").length===1', 'Clientes: filtro recalculado tras pegar');
  for (let i = 0; i < 4; i++) await arrowLeft(); // "Mariano" (7) -> cursor entre "Mar" e "iano"
  await typeChar('X');
  await sleep(150);
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco se conserva al editar en medio del texto');
  check(await evaluate('window.__probe.value === "MarXiano"'), 'Clientes: insercion en medio del texto respeta la posicion del cursor');

  // Cero resultados y recuperacion.
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (const ch of 'zzzzz') { await typeChar(ch); await sleep(60); }
  await until('document.body.textContent.includes("Sin resultados para ese filtro")', 'Clientes: cero resultados visible');
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco se conserva con cero resultados');
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (const ch of 'Carlos') { await typeChar(ch); await sleep(60); }
  await until('document.querySelector("tbody").textContent.includes("Carlos Fernandez")', 'Clientes: recuperacion tras cero resultados');
  check(await evaluate('document.activeElement === window.__probe'), 'Clientes: foco se conserva tras recuperar resultados');

  // Pasar voluntariamente a otro control sin que el buscador robe el foco.
  await tab();
  await sleep(400); // tiempo de sobra para que el debounce/replace de la URL dispare
  check(await evaluate('document.activeElement !== window.__probe'), 'Clientes: Tab saca el foco del buscador y no vuelve solo');

  // Filtros (el filtro de Estado es un <select>) sin remontar la vista.
  await evaluate(`{ const s = document.querySelector('#clients-status-filter'); s.value = 'suspended'; s.dispatchEvent(new Event('change', { bubbles: true })); }`);
  await until('new URLSearchParams(location.search).get("status")==="suspended"', 'Clientes: filtro escribe la URL');
  check(await evaluate('document.querySelector(\'input[placeholder^="Buscar por nombre"]\').value === "Carlos"'), 'Clientes: la busqueda sigue aplicada tras cambiar de filtro (sin remonte)');
  // syncFiltersToUrl usa router.replace (nunca crea una entrada de historial
  // propia a proposito -- cada tecla no debe apilar el historial). Para
  // probar Atras/Adelante de verdad hace falta una entrada real, igual que
  // la crearia cualquier navegacion externa (ej. un enlace a una vista ya
  // filtrada) -- se simula con un router.push explicito desde la prueba.
  await evaluate(`(async () => { const { default: router } = await import('/src/router/index.ts'); await router.push({ path: '/clientes', query: { ...router.currentRoute.value.query, status: 'all' } }); })()`);
  await until('new URLSearchParams(location.search).get("status")==="all" || !new URLSearchParams(location.search).has("status")', 'Clientes: push crea una entrada real de historial');
  check(await evaluate('document.querySelector(\'input[placeholder^="Buscar por nombre"]\').value === "Carlos"'), 'Clientes: la busqueda sigue aplicada tras el push (sin remonte)');
  await evaluate('history.back()');
  await until('new URLSearchParams(location.search).get("status")==="suspended"', 'Clientes: Atras revierte al filtro anterior (push)');
  check(await evaluate('document.querySelector(\'input[placeholder^="Buscar por nombre"]\').value === "Carlos"'), 'Clientes: Atras conserva la busqueda (restaurada sin remonte)');
  check(await evaluate('document.querySelector("#clients-status-filter").value === "suspended"'), 'Clientes: Atras restaura tambien el filtro de Estado');
  await evaluate('history.forward()');
  await until('new URLSearchParams(location.search).get("status")==="all" || !new URLSearchParams(location.search).has("status")', 'Clientes: Adelante reaplica el push');
  check(exceptions.length === 0, 'Clientes: cero excepciones en consola, exceptions=' + JSON.stringify(exceptions));
  console.log('PASS Clientes: foco conservado escribiendo/borrando/pegando/editando, cero resultados y recuperacion, Tab no roba el foco, filtros y Atras/Adelante conservan la busqueda, sin remonte.');

  // ================= INVENTARIO =================
  exceptions.length = 0;
  await navigate('/inventario');
  await until('document.querySelector(\'input[placeholder^="Buscar producto"]\')', 'input de Inventario presente');
  await evaluate(`window.__probe = document.querySelector('input[placeholder^="Buscar producto"]')`);
  await evaluate(`window.__probe.focus()`);
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco inicial tras un solo clic');

  for (const ch of 'Mariana') {
    await typeChar(ch);
    await sleep(120);
    check(await evaluate('document.activeElement === window.__probe'), `Inventario: foco se conserva tras escribir "${ch}"`);
  }
  check(await evaluate('window.__probe.value === "Mariana"'), 'Inventario: valor final "Mariana" sin perder pulsaciones');
  await until('document.body.textContent.includes("Router Mariana Pro")', 'Inventario: resultado remoto muestra el producto esperado');

  for (let i = 0; i < 3; i++) { await backspace(); await sleep(80); } // "Mariana" -> "Mari"
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva al borrar');
  await typeChar('ano'); // "Mari" + "ano" -> "Mariano"
  await sleep(500);
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva tras pegar');
  await until('document.body.textContent.includes("Router Mariano Lite")', 'Inventario: resultado remoto correcto tras pegar ("Mariano")');
  for (let i = 0; i < 4; i++) await arrowLeft(); // "Mariano" (7) -> cursor entre "Mar" e "iano"
  await typeChar('X');
  await sleep(150);
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva al editar en medio del texto');
  check(await evaluate('window.__probe.value === "MarXiano"'), 'Inventario: insercion en medio del texto respeta la posicion del cursor');

  // Cero resultados y recuperacion.
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (const ch of 'zzzzz') { await typeChar(ch); await sleep(60); }
  await until('document.body.textContent.includes("Sin coincidencias")', 'Inventario: cero resultados visible');
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva con cero resultados');
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (const ch of 'Cable') { await typeChar(ch); await sleep(60); }
  await until('document.body.textContent.includes("Cable UTP")', 'Inventario: recuperacion tras cero resultados');
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva tras recuperar resultados');

  // Respuesta lenta (A, "Mariana") en vuelo; se cambia la busqueda antes de
  // que resuelva (B, "Marianao", rapida y sin match). B debe ganar; cuando A
  // finalmente responde tarde, no debe pisar la busqueda vigente.
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true})); window.__searchDelayMs=1500; window.__searchCalls.length=0`);
  for (const ch of 'Mariana') { await typeChar(ch); await sleep(30); }
  await sleep(450); // el debounce interno de 300ms del componente ya disparo la solicitud lenta A
  check(await evaluate('window.__searchCalls.length') >= 1, 'Inventario: la solicitud lenta (A, "Mariana") ya se envio');
  await evaluate(`window.__searchDelayMs=0`);
  await typeChar('o'); // ahora "Marianao": dispara B (rapida, sin match) mientras A sigue pendiente
  await sleep(120);
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva mientras hay una respuesta lenta pendiente');
  await sleep(500); // tiempo de sobra para que B (debounce 300ms + sin delay) resuelva
  check(await evaluate('document.body.textContent.includes("Sin coincidencias")'), 'Inventario: la busqueda vigente (B, "Marianao") ya se renderizo');
  await sleep(1700); // tiempo de sobra para que A (lenta, 1500ms) finalmente resuelva tarde
  check(await evaluate('document.body.textContent.includes("Sin coincidencias") && !document.body.textContent.includes("Router Mariana Pro")'), 'Inventario: la respuesta vieja y lenta (A) no pisa la busqueda vigente (B)');
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco intacto despues de que llega la respuesta tardia');

  // Error de consulta.
  await evaluate(`window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true})); window.__searchFail=true`);
  for (const ch of 'Mariana') { await typeChar(ch); await sleep(60); }
  await until('document.body.textContent.includes("No se pudo completar la búsqueda")', 'Inventario: error de consulta visible');
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: foco se conserva tras un error de consulta');
  await evaluate(`window.__searchFail=false`);
  await typeChar('X'); // seguir escribiendo despues del error, sin recargar ni perder el campo
  await sleep(400);
  check(await evaluate('document.activeElement === window.__probe'), 'Inventario: se puede seguir escribiendo despues de un error, sin remonte');

  // Pasar voluntariamente a otro control.
  await tab();
  await sleep(400);
  check(await evaluate('document.activeElement !== window.__probe'), 'Inventario: Tab saca el foco del buscador y no vuelve solo');

  // Navegacion atras/adelante conservando la busqueda (via la URL ?q=).
  await evaluate(`document.querySelector('input[placeholder^="Buscar producto"]').focus()`);
  await evaluate(`window.__probe = document.activeElement; window.__probe.value=''; window.__probe.dispatchEvent(new Event('input',{bubbles:true}))`);
  for (const ch of 'Cable') { await typeChar(ch); await sleep(60); }
  await until('new URLSearchParams(location.search).get("q")==="Cable"', 'Inventario: la busqueda se escribe en la URL (debounced)');
  // La propia vista solo usa router.replace (nunca crea una entrada de
  // historial por cada tecla) -- se simula una entrada real con un push
  // explicito, igual que crearia cualquier navegacion externa a esta misma
  // ruta con otra query.
  await evaluate(`(async () => { const { default: router } = await import('/src/router/index.ts'); await router.push({ path: '/inventario', query: { q: 'OtraBusqueda' } }); })()`);
  await until('new URLSearchParams(location.search).get("q")==="OtraBusqueda"', 'Inventario: push crea una entrada real de historial');
  await until('document.querySelector(\'input[placeholder^="Buscar producto"]\').value === "OtraBusqueda"', 'Inventario: el campo refleja el push (sin remonte)');
  await evaluate('history.back()');
  await until('new URLSearchParams(location.search).get("q")==="Cable"', 'Inventario: Atras revierte a la busqueda anterior (Cable)');
  await until('document.querySelector(\'input[placeholder^="Buscar producto"]\').value === "Cable"', 'Inventario: Atras restaura el campo de busqueda (sin remonte)');
  await evaluate('history.forward()');
  await until('new URLSearchParams(location.search).get("q")==="OtraBusqueda"', 'Inventario: Adelante reaplica el push');
  await until('document.querySelector(\'input[placeholder^="Buscar producto"]\').value === "OtraBusqueda"', 'Inventario: Adelante restaura el campo de busqueda');
  check(exceptions.length === 0, 'Inventario: cero excepciones en consola, exceptions=' + JSON.stringify(exceptions));
  check(await evaluate('window.__calls.filter(c=>!["GET","HEAD"].includes(c.method) && !c.path.endsWith("/rpc/inventory_get_albums")).length') === 0, 'Cero escrituras HTTP en toda la prueba (la RPC de solo lectura de albumes viaja por POST sin ser una escritura)');
  console.log('PASS Inventario: foco conservado escribiendo/borrando/pegando/editando, cero resultados y recuperacion, respuesta lenta no pisa la vigente, error de consulta visible sin bloquear el campo, Tab no roba el foco, Atras/Adelante conservan la busqueda, sin remonte.');
} finally {
  ws?.close(); chrome.kill(); await server.close();
}
