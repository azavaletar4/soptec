import { reactive } from 'vue';

export const calls = [];
export const auth = reactive({ role: 'ADMIN' });
export const state = reactive({ ont: null, open: false, editing: false, scenario: 'guardada', signalMode: 'success', configMode: 'success', metadataMode: 'success', zoneMode: 'success', clock: Date.parse('2026-12-05T20:00:00Z') });
Date.now = () => state.clock;
let resolveSignal;
let rejectSignal;
let resolveMetadata;
let rejectMetadata;
export const device = { id: 'olt-synthetic', name: 'RAYCO · OLT de demostración', brand: 'zte' };
export function scenario(name = 'guardada') {
  state.scenario = name;
  const at = new Date(state.clock - 600000).toISOString();
  state.ont = {
    id: 'onu-synthetic', olt_device_id: device.id, client_id: 'client-synthetic', contract_id: 'contract-synthetic',
    frame: 1, slot: 3, port: 5, ont_id: 20, serial: 'ZTEGDEMO0055', description: 'Descripción importada de demostración',
    onu_type: 'ZTE F6600P', vlan: 120, tcont_profile: 'SMARTOLT-300M-UP', traffic_profile: 'SMARTOLT-300M-DOWN',
    tr069_enabled: false, tr069_acs_url: null, status: 'online', admin_state: 'enable', rx_power: null, tx_power: null,
    created_at: '2026-11-09T17:25:00Z', last_synced_at: '2026-12-02T20:54:04.841+00:00',
    splitter: 'NAP de demostración 08', splitter_port: '4', zone_id: 'zone-synthetic',
    address_comment: null, contact: null,
    clients: { id: 'client-synthetic', first_name: 'Mariana', last_name: 'Torres de la Cruz', address: 'Av. Los Jardines 245 · Sector Norte', phone: '900 000 000' },
    service_contracts: { id: 'contract-synthetic', contract_number: 'CTR-DEMO-00001', client_code: 'DEMO-001', status: 'active' },
    telemetry: { outcome: 'valid', signalOutcome: 'not-read', stateReadAt: at, checkedAt: at, validUntil: new Date(state.clock + 60000).toISOString(),
      historical: { status: 'online', rxPower: -17.45, txPower: 2.04, at: '2026-12-02T20:54:04.841+00:00' } },
  };
  if (['actual', 'baja'].includes(name)) {
    state.ont.rx_power = name === 'baja' ? -28.2 : -22.29;
    state.ont.tx_power = 2.04;
    state.ont.telemetry.signalOutcome = 'valid';
    state.ont.telemetry.signalReadAt = at;
  }
  if (name === 'antigua') {
    state.ont.status = 'online';
    state.ont.telemetry.stateReadAt = '2026-12-02T20:54:04Z';
    state.ont.telemetry.validUntil = '2026-12-02T21:54:04Z';
    state.ont.rx_power = -17.45;
    state.ont.tx_power = 2.04;
  }
  if (name === 'desconectada') state.ont.status = 'offline';
  if (name === 'deshabilitada') state.ont.admin_state = 'disable';
  if (name === 'vacia') {
    for (const key of ['client_id', 'contract_id', 'clients', 'service_contracts', 'zone_id', 'onu_type', 'vlan', 'splitter', 'splitter_port', 'tcont_profile', 'traffic_profile', 'description', 'telemetry']) state.ont[key] = null;
    state.ont.status = 'unknown';
  }
  if (name === 'larga') {
    state.ont.clients.first_name = 'Mariana Alejandra del Carmen';
    state.ont.clients.last_name = 'Torres de la Cruz Villarreyes Fernández';
    state.ont.clients.address = 'Asociación de vivienda Los Jardines del Valle, manzana Z, lote 123, referencia: frente al parque de la urbanización';
    state.ont.tcont_profile = 'PERFIL_CORPORATIVO_NOMBRE_MUY_LARGO_SIN_ESPACIOS_300M_UP';
    state.ont.traffic_profile = 'PERFIL_CORPORATIVO_NOMBRE_MUY_LARGO_SIN_ESPACIOS_300M_DOWN';
    state.ont.serial = 'ZTEGDEMO0055-SERIAL-LARGO-DE-PRUEBA';
  }
  if (name === 'tr069') {
    state.ont.tr069_enabled = true;
    state.ont.tr069_enabled_at = '2026-11-01T17:00:00Z';
    state.ont.tr069_acs_url = 'https://acs.example.invalid/demostracion';
  }
}
export function settleSignal(error = false) {
  if (error) rejectSignal?.(Error('No se pudo consultar la señal. Intenta nuevamente.'));
  else resolveSignal?.();
}
export function settleMetadata(error = false) {
  if (error) rejectMetadata?.(Error('No se pudo guardar la información. Intenta nuevamente.'));
  else resolveMetadata?.();
}
export const catalogs = reactive({ zones: [
  { id: 'zone-synthetic', name: 'PON 5 · Zona Norte' },
  { id: 'zone-synthetic-south', name: 'PON 6 · Zona Sur' },
],
  async fetchZones() { calls.push({ method: 'fetchZones' }); },
  async createZone(name) {
    calls.push({ method: 'createZone', name });
    if (state.zoneMode === 'error') throw Error('No se pudo crear la zona de demostración');
    const zone = { id: 'zone-synthetic-new', name };
    catalogs.zones.push(zone);
    return zone;
  },
});
export const olt = {
  async updateOntMeta(deviceId, ontId, payload) {
    calls.push({ method: 'updateOntMeta', deviceId, ontId, payload: { ...payload } });
    if (state.metadataMode === 'pending') await new Promise((resolve, reject) => { resolveMetadata = resolve; rejectMetadata = reject; });
    if (state.metadataMode === 'error') throw Error('No se pudo guardar la información. Intenta nuevamente.');
    Object.assign(state.ont, payload);
    return state.ont;
  },
  async getSignal(...args) {
    calls.push({ method: 'getSignal', args });
    if (state.signalMode === 'pending') await new Promise((resolve, reject) => { resolveSignal = resolve; rejectSignal = reject; });
    if (state.signalMode === 'error') throw Error('No se pudo consultar la señal. Intenta nuevamente.');
    state.ont.rx_power = -22.29; state.ont.tx_power = 2.04;
    state.ont.telemetry = { ...state.ont.telemetry, outcome: 'valid', signalOutcome: 'valid', signalReadAt: new Date(state.clock).toISOString(), validUntil: new Date(state.clock + 60000).toISOString() };
    return { rxPower: -22.29, txPower: 2.04 };
  },
  patchOntSignal(...args) { calls.push({ method: 'patchOntSignal', args }); },
  async fetchOnts(...args) { calls.push({ method: 'fetchOnts', args }); },
  async fetchRunningConfig(...args) { calls.push({ method: 'fetchRunningConfig', args }); if (state.configMode === 'error') throw Error('Configuración no disponible'); return { raw: 'interface gpon-onu_1/3/5:20\n description DEMOSTRACION AISLADA\n'.repeat(10) }; },
  async fetchTr069EnableStatus(...args) { calls.push({ method: 'fetchTr069EnableStatus', args }); return { tr069_enabled: true, requestInFlight: false, matchedDevice: { cpe_serial: state.ont.serial, last_seen_at: new Date(state.clock).toISOString() } }; },
  async enableTr069Guided(...args) { calls.push({ method: 'enableTr069Guided', args }); state.ont.tr069_enabled = true; },
  async configureWanPppoe() { throw Error('Prohibido enviar credenciales en esta prueba'); },
};
export const useOltStore = () => olt;
export const useAuthStore = () => auth;
export const useCatalogsStore = () => catalogs;
