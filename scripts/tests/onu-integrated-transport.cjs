// Se inyecta ANTES del main compilado. Solo sustituye transporte/auth remotos;
// App, router, Pinia, stores, OltDetailView y ambos modales son los reales.
module.exports = function installTransport(storageKey) {
  const now = Date.now(), id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const url = new URL(location.href), role = url.searchParams.get('testRole') || 'ADMIN';
  const user = { id: id(9), aud: 'authenticated', role: 'authenticated', email: 'onu-integration@example.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date(now).toISOString() };
  const b64 = value => btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const token = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp: Math.floor(now / 1000) + 3600 }) + '.synthetic';
  localStorage.setItem(storageKey, JSON.stringify({ access_token: token, refresh_token: 'synthetic-refresh', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(now / 1000) + 3600, user }));
  const at = new Date(now - 600000).toISOString(), saved = url.searchParams.get('reading') !== 'actual';
  const zones = [{ id: id(5), name: 'PON 1 - ZONA NORTE' }];
  const ont = { id: id(2), olt_device_id: id(1), client_id: id(3), contract_id: id(4), frame: 1, slot: 1, port: 1, ont_id: 1,
    serial: 'ZTEGDEMO0055', description: 'ONU de integración aislada', onu_type: 'ZTE F6600P', vlan: 120,
    tcont_profile: 'SMARTOLT-300M-UP', traffic_profile: 'SMARTOLT-300M-DOWN', tr069_enabled: false, tr069_acs_url: null,
    status: 'online', admin_state: 'enable', rx_power: saved ? null : -22.29, tx_power: saved ? null : 2.04,
    created_at: '2026-11-09T17:25:00Z', last_synced_at: at, zone_id: zones[0].id, zones: zones[0], splitter: 'NAP demo 08', splitter_port: '4',
    address_comment: 'Av. Prueba 123', contact: '900 000 000', latitude: -8.115, longitude: -79.029,
    clients: { id: id(3), first_name: 'Mariana', last_name: 'Torres de la Cruz', address: 'Av. Prueba 123', phone: '900 000 000' },
    service_contracts: { id: id(4), contract_number: 'CTR-DEMO-00001', client_code: 'DEMO-001', status: 'active', zones: zones[0] },
    telemetry: { outcome: 'valid', checkedAt: at, stateReadAt: at, signalReadAt: saved ? null : at, signalOutcome: saved ? 'not-read' : 'valid', validUntil: new Date(now + 3600000).toISOString(), historical: { status: 'online', rxPower: -17.45, txPower: 2.04, at: new Date(now - 172800000).toISOString() } },
  };
  const lab = window.__onuLab = { calls: [], blocked: [], unknown: [], ont, role, metadataMode: 'success', pendingSave: null };
  const json = (value, status = 200, head = false) => new Response(head ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/0' } });
  window.fetch = async (input, init = {}) => {
    const address = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.origin);
    const method = (init.method || input.method || 'GET').toUpperCase(), path = address.pathname;
    const rawBody = init.body || (input instanceof Request ? await input.clone().text() : null);
    const body = rawBody ? JSON.parse(rawBody) : null;
    lab.calls.push({ method, path, body });
    if (path.endsWith('/auth/v1/user')) return json(user);
    if (path.includes('/rest/v1/profiles')) return json({ id: user.id, role, must_change_password: false });
    if (path.includes('/rest/v1/zones')) return json(zones);
    if (path.startsWith('/rest/v1/')) return json([], 200, method === 'HEAD');
    const base = '/api/olt-devices/' + id(1);
    if (path === '/api/olt-devices') return json([{ id: id(1), name: 'RAYCO · OLT de integración aislada', host: 'olt.example.invalid', brand: 'zte', telnet_port: 23, username: 'demo', zone_id: zones[0].id, is_active: true, created_at: at, lat: null, lng: null }]);
    if (path === base + '/onts' && method === 'GET') return json([ont]);
    if (path === base + '/onts/' + ont.id + '/meta' && method === 'PUT') {
      if (lab.metadataMode === 'pending') await new Promise(resolve => { lab.pendingSave = resolve; });
      if (lab.metadataMode === 'error') return json({ error: 'Guardado simulado rechazado. Reintenta.' }, 400);
      Object.assign(ont, body); return json(ont);
    }
    if (path === base + '/summary') return json({ unconfigured: 0, online: 1, offline: 0, disabled: 0, lowSignal: 0, scanComplete: true, checkedAt: at });
    if (path === base + '/health') return json({ uptime: null, temperature: [], load: [], checkedAt: at });
    if (['/onts/unconfigured', '/onts/new-detected', '/onts/disabled', '/alert-log'].some(s => path === base + s)) return json({ items: [], total: 0, checkedAt: at, live: false });
    if (path === base + '/events') return new Response(new ReadableStream({ start(controller) { const signal = init.signal; signal?.addEventListener('abort', () => { try { controller.close(); } catch {} }); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    if (method !== 'GET' && method !== 'HEAD') { lab.blocked.push({ method, path }); return json({ error: 'Operación fuera del laboratorio' }, 403); }
    lab.unknown.push({ method, path }); return json([], 200, method === 'HEAD');
  };
  // La app puede abrir sus suscripciones habituales; nunca llegan a Supabase.
  window.WebSocket = class {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 1; bufferedAmount = 0; protocol = ''; extensions = '';
    constructor(url) { this.url = url; queueMicrotask(() => this.onopen?.({ type: 'open' })); }
    addEventListener(type, fn) { this['on' + type] = fn; } removeEventListener(type) { this['on' + type] = null; }
    send() {} close() { this.readyState = 3; } dispatchEvent() { return true; }
  };
  window.addEventListener('DOMContentLoaded', () => {
    const banner = document.createElement('div'); banner.textContent = 'Aplicación real · transporte simulado · sin equipos ni datos productivos';
    banner.style = 'position:fixed;inset:0 0 auto;z-index:99999;background:#0f172a;color:#e2e8f0;text-align:center;font:11px/16px system-ui;padding:4px;pointer-events:none';
    document.body.append(banner);
  });
};
