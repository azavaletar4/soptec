// Únicamente datos y transporte; componentes, router, stores y permisos reales.
export function installTransport() {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const params = new URLSearchParams(location.search);
  const scenario = params.get('scenario') || 'multiple', role = params.get('role') || 'ADMIN';
  const user = { id: id(9), aud: 'authenticated', role: 'authenticated', email: 'administrador@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const b64 = v => btoa(JSON.stringify(v)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: b64({ alg: 'HS256' }) + '.' + b64({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp }) + '.synthetic', refresh_token: 'synthetic', token_type: 'bearer', expires_at: exp, expires_in: 3600, user }));
  const zones = [{ id: id(21), name: 'PON Norte · Sector Jardines' }, { id: id(22), name: 'PON Centro · Sector Mercado' }];
  const plans = [{ id: id(31), name: 'Fibra Hogar 300 Mbps', price: 79, download_speed: 300, upload_speed: 300 }, { id: id(32), name: 'Fibra Negocio 600 Mbps', price: 129, download_speed: 600, upload_speed: 600 }];
  const client = { id: id(3), first_name: 'Mariana', last_name: 'Torres de la Cruz', document_type: 'cedula', document_number: '00000003', phone: '900 000 003', phone_2: '', email: 'mariana@example.invalid', address: 'Dirección de contacto del titular · no es instalación', latitude: -8.11, longitude: -79.03, zone_id: id(21), status: 'active', saldo_a_favor: 35, created_at: '2026-10-10T12:00:00Z' };
  const contracts = [1,2].map((n, i) => ({ id: id(n+3), client_id: client.id, contract_number: 'CTR-DEMO-00' + n, client_code: 'CL-DEMO-00' + n, plan_id: plans[i].id, plans: plans[i], monthly_fee: plans[i].price, billing_day: 10, payment_method: 'transfer', priority: 'medium', status: i ? 'suspended' : 'active', installation_address: i ? 'Jr. Los Pinos 825 · Local comercial' : 'Av. Los Jardines 142 · Piso 2', installation_reference: i ? 'Frente al mercado central' : 'Portón azul, timbre del segundo piso', latitude: -8.115 + i*.01, longitude: -79.029, zone_id: zones[i].id, zones: zones[i], is_courtesy: false, courtesy_reason: null, debt_hold_auto_enabled: false, mikrotik_device_id: null, pppoe_username: null, mikrotik_profile: null, xui_line_id: null, finance_reconciled_at: '2026-11-01T12:00:00Z', finance_billing_modality: 'adelantado', finance_billing_day: 10, finance_grace_days: 7, created_at: '2026-11-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z' }));
  if (scenario !== 'multiple' && scenario !== 'late') contracts.splice(1);
  if (['courtesy', 'courtesy-reconciled'].includes(scenario)) Object.assign(contracts[0], { is_courtesy: true, courtesy_reason: 'Beneficio de personal' });
  if (['unreconciled', 'courtesy', 'incomplete'].includes(scenario)) contracts[0].finance_reconciled_at = null;
  if (scenario === 'incomplete') Object.assign(contracts[0], { installation_address: null, installation_reference: null, latitude: null, longitude: null, zone_id: null, zones: null, plan_id: null, plans: null });
  const invoice = (c, i) => ({ id: id(60+i), client_id: client.id, contract_id: c.id, invoice_number: 'FAC-DEMO-00' + (i+1), amount: c.monthly_fee, amount_due: c.monthly_fee, amount_paid: 0, status: 'pending', period_start: '2026-11-10', period_end: '2026-12-09', due_date: '2026-11-10', finance_origin: 'operational' });
  const invoices = ['single', 'multiple', 'late', 'debt', 'courtesy-debt', 'unreconciled-debt'].includes(scenario) ? contracts.map(invoice) : [];
  if (scenario === 'courtesy-debt') Object.assign(contracts[0], { is_courtesy: true, finance_reconciled_at: null });
  if (scenario === 'unreconciled-debt') contracts[0].finance_reconciled_at = null;
  const units = scenario === 'incomplete' ? [] : contracts.map((c,i) => ({ id: id(70+i), contract_id: c.id, client_id: client.id, serial_number: 'DEMO-ROUTER-' + (i+1), status: 'assigned', product: { name: i ? 'Router WiFi 6 Negocio' : 'Router WiFi 6 Hogar', inventory_categories: { slug: 'router' } } }));
  const onts = scenario === 'incomplete' ? [] : contracts.map((c,i) => ({ id: id(80+i), client_id: client.id, contract_id: c.id, zone_id: c.zone_id, serial: 'ZTEGDEMO000' + (i+1), status: 'unknown', tcont_profile: 'DEMO-UP-' + (i ? 600 : 300), traffic_profile: 'DEMO-DOWN-' + (i ? 600 : 300) }));
  const tickets = scenario === 'incomplete' ? [] : contracts.map((c,i) => ({ id: id(90+i), contract_id: c.id, ticket_number: 'TK-DEMO-00'+(i+1), title: i ? 'Revisión de servicio en el local' : 'Revisión de señal en segundo piso', status: 'open', created_at: '2026-12-05T16:30:00Z' }));
  const equipmentPhotos = scenario === 'incomplete' ? [] : contracts.flatMap((c,i) => ['modem','tv_box'].map((type,j) => ({ id: id(120+i*2+j), client_id: client.id, contract_id: c.id, equipment_type: type, storage_path: 'demo/'+c.id+'/equipment-'+type+'.svg', status: 'approved' })));
  const discounts = scenario === 'multiple' ? [{ id: id(140), client_id: client.id, contract_id: contracts[0].id, estado: 'pendiente', monto: 15, motivo: 'Compensación por avería previa', created_at: '2026-12-01T12:00:00Z' }] : [];
  const lab = window.__clientLab = { id, scenario, role, calls: [], blocked: [], unknown: [], contracts, client, invoices, history: { payments: [], adjustments: [], audit: [] }, saveMode: 'success', pending: [], delay: null, failInvoices: false, failCycle: false, discountMode: 'success', equipmentMode: 'success', failEquipmentLoad: false, failDiscounts: false };
  const json = (v, status = 200, head = false) => new Response(head ? null : JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-' + Math.max(0,(Array.isArray(v) ? v.length : 1)-1) + '/' + (Array.isArray(v) ? v.length : 1) } });
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.origin), path = url.pathname;
    if (url.origin === location.origin && !['/rest/','/auth/','/api/','/storage/'].some(p => path.startsWith(p))) return nativeFetch(input, init);
    const method = (init.method || input.method || 'GET').toUpperCase();
    const raw = init.body || (input instanceof Request ? await input.clone().text() : null);
    const body = typeof raw === 'string' && raw ? JSON.parse(raw) : null;
    lab.calls.push({ path, method, body, query: url.search });
    const table = path.split('/').at(-1), filter = key => url.searchParams.get(key)?.replace(/^eq\./, '');
    const contractId = filter('contract_id') || body?.p_contract_id;
    const match = list => list.filter(r => !contractId || r.contract_id === contractId);
    const viewedContract = contractId || location.pathname.split('/servicios/')[1]?.split('?')[0];
    if (lab.delay && path.endsWith(lab.delay.table) && viewedContract === lab.delay.contractId) await new Promise(resolve => lab.pending.push(resolve));
    if (path === '/auth/v1/user') return json(user);
    if (table === 'profiles') return json({ id: user.id, role, must_change_password: false });
    if (path.includes('/rest/v1/rpc/')) {
      const c = contracts.find(c => c.id === body?.p_contract_id) || contracts[0];
      if (table === 'finance_contract_cycle_status') return lab.failCycle ? json({ message: 'Erreur de consulta simulada' }, 500) : json({ contractId: c.id, reconciled: !!c.finance_reconciled_at, isCourtesy: c.is_courtesy, courtesyReason: c.courtesy_reason, monthlyFee: c.monthly_fee, status: c.status, debtHoldStatus: 'none', billingModality: 'adelantado', billingDay: 10, graceDays: 7, coveredUntil: '2026-11-09', nextCycleDate: '2026-12-10', graceEndDate: '2026-12-17', promo3plus1: false, asOf: '2026-12-06' });
      if (table === 'finance_history') return json(lab.history);
      if (table === 'finance_cash_status') return json({ enabled: false });
      if (table === 'finance_schedule_compensation') {
        if (lab.discountMode === 'pending') await new Promise(resolve => lab.pending.push(resolve));
        if (lab.discountMode === 'error') return json({ message: 'Descuento rechazado en laboratorio' }, 400);
        const added = { id: id(140+discounts.length), client_id: body.p_client_id, contract_id: body.p_contract_id, monto: body.p_amount, motivo: body.p_reason, estado: 'pendiente' };
        discounts.push(added); return json(added);
      }
      return json([]);
    }
    if (path.startsWith('/rest/v1/')) {
      if (method === 'PATCH' && table === 'fo_nap_puertos') return json([]);
      if (method === 'POST' && table === 'client_equipment_photos') {
        const added = { ...body, id: id(150+equipmentPhotos.length) }; equipmentPhotos.push(added); return json(added);
      }
      if (method === 'POST' && table === 'service_contracts') {
        const created = { ...contracts[0], ...body, id: id(6), contract_number: 'CTR-DEMO-NUEVO', client_code: null };
        contracts.push(created); return json(created);
      }
      if (method === 'PATCH' && table === 'service_contracts') {
        if (lab.saveMode === 'pending') await new Promise(resolve => lab.pending.push(resolve));
        if (lab.saveMode === 'error') return json({ message: 'Guardado simulado rechazado' }, 400);
        const c = contracts.find(c => c.id === filter('id')); Object.assign(c, body); return json(c);
      }
      if (method !== 'GET' && method !== 'HEAD') { lab.blocked.push({ path, method }); return json({ message: 'Escritura bloqueada por laboratorio' }, 403); }
      if (table === 'clients') return json([client]);
      if (table === 'service_contracts') return json(contracts);
      if (table === 'plans') return json(plans);
      if (table === 'zones') return json(zones);
      if (table === 'inventory_units') return json(units);
      if (table === 'tickets') return json(match(tickets));
      if (table === 'invoices') return lab.failInvoices ? json({ message: 'Facturas no disponibles' }, 500) : json(match(invoices));
      if (table === 'client_photos') return json(scenario === 'incomplete' ? [] : [{ id: id(110), contract_id: contractId, client_id: client.id, category: 'facade', storage_path: 'demo/'+contractId+'/facade.svg' }]);
      if (table === 'client_equipment_photos') return lab.failEquipmentLoad ? json({ message: 'Fotos de equipos no disponibles' }, 500) : json(match(equipmentPhotos));
      if (table === 'descuentos_compensacion') return lab.failDiscounts ? json({ message: 'Descuentos no disponibles en laboratorio' }, 500) : json(discounts);
      return json([],200,method === 'HEAD');
    }
    if (path.includes('/storage/v1/object/sign/')) return json({ signedURL: '/object/public/synthetic/facade.svg?contract='+path.split('/').at(-2)+(path.includes('/equipment-')?'&kind=equipment':'') });
    if (path.startsWith('/storage/v1/object/client-photos/') && method === 'POST') {
      if (lab.equipmentMode === 'pending') await new Promise(resolve => lab.pending.push(resolve));
      return lab.equipmentMode === 'error' ? json({ message: 'Subida rechazada en laboratorio' },400) : json({ Key: path.split('/object/')[1] });
    }
    if (path.startsWith('/storage/v1/object/public/synthetic/')) return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#dce8f0"/><path d="M140 170 320 55 500 170v150H140Z" fill="#94abc1"/><path d="M140 170 320 55 500 170" fill="none" stroke="#526d85" stroke-width="18"/><rect x="280" y="220" width="80" height="100" fill="#e8f2fb"/><text x="320" y="345" text-anchor="middle" fill="#334155" font-size="18">Fachada sintética · ${url.searchParams.get('contract') === id(5) ? 'Local comercial' : 'Piso 2'}</text></svg>`, { headers: { 'Content-Type': 'image/svg+xml' } });
    if (path === '/api/olt-devices/onts/by-client/'+client.id) return json(onts);
    if (path === '/api/olt-devices' || path === '/api/mikrotik-devices') return json([]);
    if (method !== 'GET' && method !== 'HEAD') { lab.blocked.push({ path, method }); return json({ error: 'Operación no autorizada en laboratorio' },403); }
    lab.unknown.push({ path, method }); return json([]);
  };
  window.WebSocket = class { static OPEN=1; static CLOSED=3; readyState=1; send() {} close() { this.readyState=3; } addEventListener() {} removeEventListener() {} };
  const banner = document.createElement('div'); banner.className='client-lab-banner';
  banner.innerHTML='<strong>Vista previa local · datos sintéticos</strong><label>Escenario <select aria-label="Escenario de prueba">'+['multiple','single','incomplete','courtesy','courtesy-reconciled','unreconciled','debt','courtesy-debt','unreconciled-debt','late'].map(v=>`<option ${v===scenario?'selected':''}>${v}</option>`).join('')+'</select></label><label>Rol <select aria-label="Rol de prueba">'+['ADMIN','SUPERADMIN','FACTURACION','SOPORTE'].map(v=>`<option ${v===role?'selected':''}>${v}</option>`).join('')+'</select></label>';
  banner.querySelectorAll('select').forEach((select,i) => select.onchange = () => { location.href='/clientes/'+client.id+'?scenario='+(i===0?select.value:scenario)+'&role='+(i===1?select.value:role); });
  document.body.prepend(banner);
  const style=document.createElement('style'); style.textContent='.client-lab-banner{display:flex;flex-wrap:wrap;align-items:center;gap:6px 20px;background:#0f172a;color:#e2e8f0;padding:7px 18px;font:12px/1.5 system-ui}.client-lab-banner label{display:flex;align-items:center;gap:6px}.client-lab-banner select{background:#334155;border:1px solid #64748b;padding:2px 5px;border-radius:4px;color:white;max-width:145px}'; document.head.append(style);
}
