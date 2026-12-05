/**
 * Comandos CLI para OLT ZTE serie C300 (ZXA10).
 *
 * ADVERTENCIA — nivel de confianza menor que si fuera Huawei/V-SOL:
 * el material del curso de referencia (curso/) solo documenta OLTs Huawei
 * MA5800 y V-SOL; NO cubre ZTE. Lo de aqui se basa en las convenciones
 * generales, publicamente conocidas, de la CLI ZXA10 C300 (estilo Cisco:
 * enable / configure terminal / interface gpon-olt_S/L/P), pero la sintaxis
 * exacta varia segun la version de firmware instalada.
 *
 * ANTES DE USAR EN PRODUCCION:
 *   1. Verifica cada comando de LECTURA (los "show ...") a mano por SSH
 *      contra tu equipo real y compara el formato de salida con los
 *      parsers en zteParsers.ts (ajusta los regex si difiere).
 *   2. Prueba los comandos de ESCRITURA (onu add / admin-state / delete)
 *      primero en un puerto de pruebas o con una ONU de repuesto — nunca
 *      directo contra un puerto con clientes activos.
 *   3. Corrige la sintaxis aqui mismo si tu firmware usa otra variante.
 */

export interface ZteInterfaceRef {
  /** "Shelf" del chasis. En un despliegue de un solo chasis, normalmente 1. */
  shelf: number;
  slot: number;
  port: number;
}

/**
 * runTelnetCommands (server/src/telnet/client.ts) manda cada string de estos
 * arrays tal cual, terminado en "\r\n", directo al CLI de la OLT real. Un
 * valor que venga de un campo del formulario (descripcion, serial, VLAN...)
 * con un salto de linea incrustado cortaria el comando antes de tiempo y
 * haria que el resto se ejecute como uno o mas comandos CLI aparte contra el
 * equipo real (10.15.15.2, ~675 clientes) — estas funciones son la unica
 * barrera antes de eso, asi que TODO valor no controlado por este archivo
 * (no venga de un literal fijo como 'enable'/'exit') debe pasar por aqui.
 */
function sanitizeIdentifier(value: string, fieldName: string, maxLen = 64): string {
  const v = String(value).trim();
  if (!v) throw new Error(`${fieldName} no puede estar vacio`);
  if (v.length > maxLen) throw new Error(`${fieldName} es demasiado largo (maximo ${maxLen} caracteres)`);
  // Identificadores tecnicos (serial, tipo de ONU, nombre de perfil): solo
  // letras/numeros/guion/guion-bajo/punto — nada que pueda alterar el CLI.
  if (!/^[A-Za-z0-9_.-]+$/.test(v)) {
    throw new Error(`${fieldName} tiene caracteres no permitidos (solo letras, numeros, "-", "_" y ".")`);
  }
  return v;
}

function sanitizeFreeText(value: string, fieldName: string, maxLen = 100): string {
  // Texto libre (ej. descripcion): se permite casi cualquier caracter, pero
  // se quitan saltos de linea / tabs / caracteres de control y comillas
  // dobles (que ya rompian el comando `description "..."`).
  const cleaned = String(value)
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/"/g, "'")
    .trim();
  if (cleaned.length > maxLen) throw new Error(`${fieldName} es demasiado largo (maximo ${maxLen} caracteres)`);
  return cleaned;
}

function sanitizeInt(value: number, fieldName: string, opts: { min?: number; max?: number } = {}): number {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`${fieldName} debe ser un numero entero`);
  if (opts.min != null && n < opts.min) throw new Error(`${fieldName} debe ser >= ${opts.min}`);
  if (opts.max != null && n > opts.max) throw new Error(`${fieldName} debe ser <= ${opts.max}`);
  return n;
}

function sanitizeAcsUrl(value: string): string {
  const v = String(value).trim();
  if (/[\r\n\t\x00-\x1f\x7f\s]/.test(v)) throw new Error('acsUrl no puede contener espacios ni saltos de linea');
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    throw new Error('acsUrl no es una URL valida (ej. http://192.168.1.10:7547)');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('acsUrl debe usar http:// o https://');
  }
  return v;
}

// Un solo token de CLI (usuario/clave PPPoE, nombre de vlan-profile): nada de
// espacios/control/comillas que puedan cortar el comando o inyectar otro.
// Mas permisivo que sanitizeIdentifier (una clave real puede traer simbolos),
// pero sigue sin aceptar nada que separe argumentos.
function sanitizeCliToken(value: string, fieldName: string, maxLen = 64): string {
  const v = String(value);
  if (!v) throw new Error(`${fieldName} no puede estar vacio`);
  if (v.length > maxLen) throw new Error(`${fieldName} es demasiado largo (maximo ${maxLen} caracteres)`);
  if (/[\s"'\r\n\t\x00-\x1f\x7f]/.test(v)) {
    throw new Error(`${fieldName} no puede tener espacios, comillas ni saltos de linea`);
  }
  return v;
}

function safeRef({ shelf, slot, port }: ZteInterfaceRef): ZteInterfaceRef {
  return {
    shelf: sanitizeInt(shelf, 'shelf', { min: 0, max: 31 }),
    slot: sanitizeInt(slot, 'slot', { min: 0, max: 31 }),
    port: sanitizeInt(port, 'port', { min: 0, max: 127 }),
  };
}

function oltInterface(ref: ZteInterfaceRef): string {
  const { shelf, slot, port } = safeRef(ref);
  return `gpon-olt_${shelf}/${slot}/${port}`;
}

function onuInterface(ref: ZteInterfaceRef, onuId: number): string {
  const { shelf, slot, port } = safeRef(ref);
  return `gpon-onu_${shelf}/${slot}/${port}:${onuId}`;
}

export function testConnectionCommands(): string[] {
  // "show version" resulto ambiguo en esta CLI real (Error 20204); se usa
  // un comando de solo lectura ya validado contra el equipo real (10.15.15.2).
  return ['enable', 'show gpon onu uncfg'];
}

/** Lista las ONUs ya configuradas/registradas en un puerto PON especifico. */
export function listOntsCommands(ref: ZteInterfaceRef): string[] {
  return ['enable', `show gpon onu state ${oltInterface(ref)}`];
}

/**
 * Lista TODAS las ONUs configuradas de la OLT, de una sola vez (sin filtrar
 * por puerto) — VALIDADO contra el equipo real: 646/675 filas capturadas en
 * ~8s (paginacion "--More--" manejada por el cliente Telnet). Evita tener
 * que recorrer puerto por puerto para armar un resumen general.
 */
export function listAllOntsCommands(): string[] {
  return ['enable', 'show gpon onu state'];
}

/** Lista ONUs detectadas por la OLT pero AUN NO registradas (solo su serial). */
export function listUnconfiguredOntsCommands(): string[] {
  return ['enable', 'show gpon onu uncfg'];
}

/**
 * Perfiles de ancho de banda ya configurados en la OLT (heredados de
 * SmartOLT: convencion "SMARTOLT-{N}M-UP" para tcont / "SMARTOLT-{N}M-DOWN"
 * para traffic) — VALIDADO contra el equipo real. Necesarios para registrar
 * una ONT con servicio real (ver registerOntCommands()).
 */
/**
 * Asigna el servidor ACS (GenieACS) a una ONT via TR-069 — VALIDADO
 * parcialmente contra el equipo real (10.15.15.2): la sintaxis fue
 * confirmada por el CLI (autocompletado + "?"), pero el "acs <url>" solo
 * se probo hasta el punto de aceptar la sintaxis, sin verificar aun que la
 * ONU efectivamente reporte a GenieACS (requiere una ONT con VEIP, ej. el
 * tipo ZTE-F660). A diferencia de Huawei (perfiles TR-069 numerados en la
 * OLT), la ZTE C300 apunta la URL del ACS directo por ONU:
 *   pon-onu-mng gpon-onu_S/L/P:ID
 *     tr069-mgmt {veip} acs <url>
 *     tr069-mgmt {veip} state {lock|unlock}
 * "veip" casi siempre es 1 (una sola interfaz virtual de gestion por ONU).
 */
export function setTr069AcsCommands(ref: ZteInterfaceRef, onuId: number, veip: number, acsUrl: string): string[] {
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  const safeVeip = sanitizeInt(veip, 'veip', { min: 1, max: 8 });
  const safeAcsUrl = sanitizeAcsUrl(acsUrl);
  return [
    'enable',
    'configure terminal',
    `pon-onu-mng ${onuInterface(ref, safeOnuId)}`,
    `tr069-mgmt ${safeVeip} acs ${safeAcsUrl}`,
    `tr069-mgmt ${safeVeip} state unlock`,
    'exit',
  ];
}

/** Desactiva la gestion TR-069 de una ONT (sin borrar la URL configurada). */
export function disableTr069Commands(ref: ZteInterfaceRef, onuId: number, veip: number): string[] {
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  const safeVeip = sanitizeInt(veip, 'veip', { min: 1, max: 8 });
  return [
    'enable',
    'configure terminal',
    `pon-onu-mng ${onuInterface(ref, safeOnuId)}`,
    `tr069-mgmt ${safeVeip} state lock`,
    'exit',
  ];
}

/**
 * Configura exclusivamente la WAN PPPoE por OMCI. La asociación del
 * servicio de transporte (service/GEM/VLAN) se configura aparte y siempre,
 * incluso cuando la WAN/PPPoE queda en modo manual en la ONT.
 * `vlanProfile` debe existir previamente en esta OLT.
 */
export function configureWanPppoeCommands(params: {
  ref: ZteInterfaceRef;
  onuId: number;
  username: string;
  password: string;
  vlanProfile: string;
  wanId?: number;
  host?: number;
}): string[] {
  const { ref, onuId, username, password, vlanProfile } = params;
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  const safeUsername = sanitizeCliToken(username, 'username', 64);
  const safePassword = sanitizeCliToken(password, 'password', 64);
  const safeVlanProfile = sanitizeIdentifier(vlanProfile, 'vlanProfile', 64);
  const safeWanId = sanitizeInt(params.wanId ?? 1, 'wanId', { min: 1, max: 8 });
  const safeHost = sanitizeInt(params.host ?? 1, 'host', { min: 1, max: 8 });
  return [
    'enable',
    'configure terminal',
    `pon-onu-mng ${onuInterface(ref, safeOnuId)}`,
    `wan-ip ${safeWanId} mode pppoe username ${safeUsername} password ${safePassword} vlan-profile ${safeVlanProfile} host ${safeHost}`,
    'exit',
  ];
}

/**
 * Comandos de servicio GEM/VLAN sin WAN/PPPoE ni credenciales. El comando
 * `service 1 gemport 1 vlan 120` ya se validó en esta ZTE C300 real.
 */
export function configureOntInternetServiceCommands(params: {
  ref: ZteInterfaceRef;
  onuId: number;
  gemport?: number;
  vlan: number;
  serviceId?: number;
}): string[] {
  const safeOnuId = sanitizeInt(params.onuId, 'onuId', { min: 0, max: 127 });
  const safeGemport = sanitizeInt(params.gemport ?? 1, 'gemport', { min: 1, max: 8 });
  const safeVlan = sanitizeInt(params.vlan, 'vlan', { min: 1, max: 4094 });
  const safeServiceId = sanitizeInt(params.serviceId ?? 1, 'serviceId', { min: 1, max: 8 });
  return [
    'enable',
    'configure terminal',
    `pon-onu-mng ${onuInterface(params.ref, safeOnuId)}`,
    `service ${safeServiceId} gemport ${safeGemport} vlan ${safeVlan}`,
    'exit',
  ];
}

export function listTcontProfilesCommands(): string[] {
  return ['enable', 'show gpon profile tcont'];
}

export function listTrafficProfilesCommands(): string[] {
  return ['enable', 'show gpon profile traffic'];
}

export function registerOntCommands(params: {
  ref: ZteInterfaceRef;
  onuId: number;
  serial: string;
  onuType: string;
  vlan: number;
  description: string;
  tcontProfile: string;
  trafficProfile: string;
}): string[] {
  const { ref, onuId, serial, onuType, vlan, description, tcontProfile, trafficProfile } = params;
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  const safeSerial = sanitizeIdentifier(serial, 'serial', 32);
  const safeOnuType = sanitizeIdentifier(onuType, 'onuType', 32);
  const safeVlan = sanitizeInt(vlan, 'vlan', { min: 1, max: 4094 });
  const safeTcontProfile = sanitizeIdentifier(tcontProfile, 'tcontProfile', 64);
  const safeTrafficProfile = sanitizeIdentifier(trafficProfile, 'trafficProfile', 64);
  const safeDesc = sanitizeFreeText(description, 'description', 100);
  return [
    'enable',
    'configure terminal',
    `interface ${oltInterface(ref)}`,
    `onu ${safeOnuId} type ${safeOnuType} sn ${safeSerial}`,
    'exit',
    `interface ${onuInterface(ref, safeOnuId)}`,
    `description "${safeDesc}"`,
    // "tcont 1 name ..." (sin perfil) es rechazado por el firmware real
    // ("Incomplete command") y deja la ONU sin ancho de banda real, aunque
    // el resto de la config se vea aplicada — CONFIRMADO contra el equipo
    // real. Los perfiles (ej. "SMARTOLT-100M-UP"/"SMARTOLT-100M-DOWN") ya
    // existen en la OLT (heredados de SmartOLT); listarlos con
    // "show gpon profile tcont" / "show gpon profile traffic".
    `tcont 1 profile ${safeTcontProfile}`,
    'gemport 1 tcont 1',
    `gemport 1 traffic-limit downstream ${safeTrafficProfile}`,
    `service-port 1 vport 1 user-vlan ${safeVlan} vlan ${safeVlan}`,
    'exit',
    `pon-onu-mng ${onuInterface(ref, safeOnuId)}`,
    `service 1 gemport 1 vlan ${safeVlan}`,
    'exit',
  ];
}

/**
 * Cambia el plan (perfiles tcont/traffic) de una ONT YA REGISTRADA, sin
 * recrearla (no toca serial/tipo/VLAN/service-port). Redeclarar "tcont 1
 * profile" y el traffic-limit del gemport sobre una interfaz ya existente
 * sobreescribe el valor anterior (mismo mecanismo de registerOntCommands).
 * VALIDADO contra el equipo real (05/12/2026, ONT de prueba "oficina ofi",
 * 1/2/2:21): aplicado y confirmado leyendo running-config despues.
 */
export function changeOntProfileCommands(
  ref: ZteInterfaceRef,
  onuId: number,
  tcontProfile: string,
  trafficProfile: string,
): string[] {
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  const safeTcontProfile = sanitizeIdentifier(tcontProfile, 'tcontProfile', 64);
  const safeTrafficProfile = sanitizeIdentifier(trafficProfile, 'trafficProfile', 64);
  return [
    'enable',
    'configure terminal',
    `interface ${onuInterface(ref, safeOnuId)}`,
    `tcont 1 profile ${safeTcontProfile}`,
    `gemport 1 traffic-limit downstream ${safeTrafficProfile}`,
    'exit',
  ];
}

/**
 * Intenta encender/apagar la ONU por completo (equivalente a "Disable ONU"
 * de SmartOLT). SIGUE SIN VALIDARSE contra el equipo real — NO USAR sin
 * antes confirmar la sintaxis correcta.
 *
 * Historial real de intentos (05/12/2026, ONT de prueba "oficina ofi",
 * 1/2/2:21, ambos RECHAZADOS por la OLT real):
 *  1. "onu <id> admin-state X" dentro de interface gpon-olt_S/L/P (puerto
 *     PON) → rechazado: "Invalid command keyword" en el verbo "onu".
 *  2. "admin-state X" dentro de interface gpon-onu_S/L/P:ID (la propia ONU,
 *     mismo patron que SÍ funciona en changeOntProfileCommands) → TAMBIÉN
 *     rechazado: "Invalid command" en el verbo "admin-state".
 * Búsqueda pública (foros/manuales ZTE C300) no dio una tercera sintaxis
 * confiable (candidatos sin confirmar: "disable"/"enable" a secas,
 * "shutdown"/"no shutdown", "action active"/"action inactive").
 * El propietario decidió abandonar esta vía: el corte por deuda real se
 * implementó en su lugar vía PPPoE/MikroTik (ver debtHoldService.ts,
 * Fase 39) — esta función queda sin usar, conservada solo por si en el
 * futuro se confirma la sintaxis real (p.ej. pidiendo "?" al equipo desde
 * una sesión manual) y se decide retomar el corte a nivel OLT.
 */
export function setAdminStateCommands(ref: ZteInterfaceRef, onuId: number, enable: boolean): string[] {
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  return [
    'enable',
    'configure terminal',
    `interface ${onuInterface(ref, safeOnuId)}`,
    `admin-state ${enable ? 'enable' : 'disable'}`,
    'exit',
  ];
}

export function deleteOntCommands(ref: ZteInterfaceRef, onuId: number): string[] {
  const safeOnuId = sanitizeInt(onuId, 'onuId', { min: 0, max: 127 });
  return [
    'enable',
    'configure terminal',
    `interface ${oltInterface(ref)}`,
    `no onu ${safeOnuId}`,
    'exit',
  ];
}

/** Config aplicada en la OLT para una ONT puntual — solo lectura. */
export function runningConfigCommands(ref: ZteInterfaceRef, onuId: number): string[] {
  return ['enable', `show running-config interface ${onuInterface(ref, onuId)}`];
}

/**
 * Config COMPLETA del equipo (todas las OLT/ONU en un solo comando, ~10s
 * con 675 ONUs) — VALIDADO contra el equipo real. Fuente mas barata para
 * traer serial/tipo/nombre/descripcion/plan/VLAN de TODAS las ONUs a la
 * vez; ver parseFullRunningConfig() en zteParsers.ts.
 */
export function fullRunningConfigCommand(): string[] {
  return ['enable', 'show running-config'];
}

/**
 * NO CONFIRMADO contra el equipo real — NO USAR para decidir nada todavia.
 *
 * La intencion original era un running-config acotado a un solo puerto PON
 * (mas barato que fullRunningConfigCommand()), asumiendo que
 * "show running-config interface gpon-olt_S/L/P" devuelve, igual que el
 * dump completo, tanto el bloque gpon-olt_* (binding tipo/serial) COMO los
 * bloques gpon-onu_*:N de servicio (VLAN/tcont/traffic) de ese puerto. Esa
 * suposicion NUNCA se verifico contra la ZXA10 C300 real — es perfectamente
 * posible que el equipo real, al acotar por interfaz, devuelva SOLO el
 * bloque de esa interfaz puntual (sin los bloques gpon-onu_* asociados, que
 * son objetos de interfaz distintos), o que la sintaxis ni siquiera sea
 * valida. Por eso oltProvisioningService.ts (Fase 2, revision posterior)
 * NO usa esta funcion para verificar una escritura — usa
 * fullRunningConfigCommand() (el dump completo), que SI esta confirmado.
 *
 * Antes de usar esto para algo real: comparar a mano, por Telnet directo,
 * la salida de este comando contra "show running-config" completo para el
 * MISMO puerto (ver procedimiento de validacion manual en
 * docs/auditoria/fase-2-aprovisionamiento.html) — solo lectura, sin riesgo.
 */
export function portRunningConfigCommand(ref: ZteInterfaceRef): string[] {
  return ['enable', `show running-config interface ${oltInterface(ref)}`];
}

/**
 * Potencia optica de TODAS las ONUs de un puerto PON en un solo comando —
 * VALIDADO contra el equipo real. "onu-rx" = lo que la ONU recibe (downstream,
 * usado como rx_power); "onu-tx" = lo que la ONU transmite (upstream, usado
 * como tx_power). Ver parseBulkPower() en zteParsers.ts.
 *
 * OJO — INTENTO FALLIDO (2026-09-22): se probo combinar "onu-rx" y "onu-tx"
 * en una sola conexion/login Telnet (bulkOnuPowerCommands, ya eliminado)
 * para ahorrar logins en el import masivo. Contra el equipo real, el
 * comando "onu-tx" devuelve la tabla completa y correcta pero el equipo
 * jamas regresa el prompt cuando se ejecuta justo despues de "onu-rx" en la
 * misma sesion — causa timeouts reales (confirmado, puerto 1/2/3). Mantener
 * SIEMPRE 2 conexiones Telnet separadas (una por direccion) para este par
 * de comandos.
 */
export function bulkOnuRxCommands(ref: ZteInterfaceRef): string[] {
  return ['enable', `show pon power onu-rx ${oltInterface(ref)}`];
}

export function bulkOnuTxCommands(ref: ZteInterfaceRef): string[] {
  return ['enable', `show pon power onu-tx ${oltInterface(ref)}`];
}

/**
 * Salud del chasis (uptime, temperatura y carga por tarjeta) — VALIDADO
 * contra el equipo real (10.15.15.2):
 *   - "show system-group" trae "Started before: N days, N hours, N minutes".
 *   - "show card-temperature" trae una fila por slot con su temperatura.
 *   - "show processor" trae CPU% (5s/1m/5m) y memoria% por slot.
 */
export function oltHealthCommands(): string[] {
  return ['enable', 'show system-group', 'show card-temperature', 'show processor'];
}

function sanitizeIpAddress(value: string, fieldName: string): string {
  const v = String(value).trim();
  const parts = v.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) {
    throw new Error(`${fieldName} no es una dirección IPv4 válida`);
  }
  return v;
}

/**
 * Interfaz de gestión TR-069 INDEPENDIENTE por OMCI (IP propia, separada del
 * WAN/PPPoE del cliente) — patrón tomado letra por letra de 6 Huawei
 * GPT-2741GNAC reales YA configuradas en esta misma OLT (ver
 * docs/TR069-GESTION-INDEPENDIENTE-HUAWEI.md), apuntando hoy al ACS de
 * SmartOLT (10.69.69.1) — nunca antes implementado en este código, nunca
 * confirmado con un Inform real a GenieACS todavía.
 *
 * tcont/gemport/service-port NUEVOS (`tcontId`/`gemportId`/`vportId`, los 3
 * iguales entre sí por convención ZTE) son ADICIONALES al tcont/gemport/
 * service-port del cliente (vlan 120) — nunca los reemplazan ni los tocan.
 * iphost/veip también son índices NUEVOS e independientes del Internet del
 * cliente. Todos los índices son LOCALES a esta ONU (no hay que coordinar
 * un pool global) — confirmado: las 6 referencias usan exactamente los
 * mismos números (tcont/gemport/vport 2, iphost 2, veip 1) cada una en su
 * propia ONU, sin colisión entre ellas.
 */
export interface Tr069ManagementWanParams {
  ref: ZteInterfaceRef;
  onuId: number;
  managementVlan: number;
  managementIp: string;
  managementMask: string;
  gateway: string;
  primaryDns: string;
  secondaryDns: string;
  acsUrl: string;
  tcontProfile: string;
  trafficProfile: string;
  tcontId: number;
  gemportId: number;
  vportId: number;
  iphostId: number;
  veipId: number;
  veipPort: number;
  priority: number;
}

/** Que partes ya existen para esta ONU (se omiten para no duplicar — requisito 5). */
export interface Tr069ManagementWanPresence {
  interfaceBlock?: boolean;
  serviceMgmt?: boolean;
  switchportBind?: boolean;
  ipHostAddress?: boolean;
  ipHostDns?: boolean;
  veipPortBinding?: boolean;
  tr069State?: boolean;
  tr069Acs?: boolean;
  tr069Tag?: boolean;
}

function safeTr069ManagementWanParams(p: Tr069ManagementWanParams): Tr069ManagementWanParams {
  return {
    ref: safeRef(p.ref),
    onuId: sanitizeInt(p.onuId, 'onuId', { min: 0, max: 127 }),
    managementVlan: sanitizeInt(p.managementVlan, 'managementVlan', { min: 1, max: 4094 }),
    managementIp: sanitizeIpAddress(p.managementIp, 'managementIp'),
    managementMask: sanitizeIpAddress(p.managementMask, 'managementMask'),
    gateway: sanitizeIpAddress(p.gateway, 'gateway'),
    primaryDns: sanitizeIpAddress(p.primaryDns, 'primaryDns'),
    secondaryDns: sanitizeIpAddress(p.secondaryDns, 'secondaryDns'),
    acsUrl: sanitizeAcsUrl(p.acsUrl),
    tcontProfile: sanitizeIdentifier(p.tcontProfile, 'tcontProfile', 64),
    trafficProfile: sanitizeIdentifier(p.trafficProfile, 'trafficProfile', 64),
    tcontId: sanitizeInt(p.tcontId, 'tcontId', { min: 1, max: 8 }),
    gemportId: sanitizeInt(p.gemportId, 'gemportId', { min: 1, max: 32 }),
    vportId: sanitizeInt(p.vportId, 'vportId', { min: 1, max: 32 }),
    iphostId: sanitizeInt(p.iphostId, 'iphostId', { min: 1, max: 5 }),
    veipId: sanitizeInt(p.veipId, 'veipId', { min: 1, max: 8 }),
    veipPort: sanitizeInt(p.veipPort, 'veipPort', { min: 1, max: 65535 }),
    priority: sanitizeInt(p.priority, 'priority', { min: 0, max: 7 }),
  };
}

export function configureTr069ManagementWanCommands(
  rawParams: Tr069ManagementWanParams,
  already: Tr069ManagementWanPresence = {},
): string[] {
  const p = safeTr069ManagementWanParams(rawParams);
  const cmds: string[] = ['enable', 'configure terminal'];

  if (!already.interfaceBlock) {
    cmds.push(
      onuInterface2(p),
      `tcont ${p.tcontId} profile ${p.tcontProfile}`,
      `gemport ${p.gemportId} tcont ${p.tcontId}`,
      `gemport ${p.gemportId} traffic-limit downstream ${p.trafficProfile}`,
      `service-port ${p.vportId} vport ${p.vportId} user-vlan ${p.managementVlan} vlan ${p.managementVlan}`,
      'exit',
    );
  }

  const mngLines: string[] = [];
  if (!already.serviceMgmt) mngLines.push(`service mgmt gemport ${p.gemportId} iphost ${p.iphostId} vlan ${p.managementVlan}`);
  if (!already.switchportBind) mngLines.push(`switchport-bind switch_0/1 veip ${p.veipId}`);
  if (!already.ipHostAddress) mngLines.push(`ip-host ${p.iphostId} ip ${p.managementIp} mask ${p.managementMask} gateway ${p.gateway}`);
  if (!already.ipHostDns) mngLines.push(`ip-host ${p.iphostId} primary-dns ${p.primaryDns} second-dns ${p.secondaryDns}`);
  if (!already.veipPortBinding) mngLines.push(`veip ${p.veipId} port udp ${p.veipPort} host ${p.iphostId}`);
  if (!already.tr069State) mngLines.push(`tr069-mgmt ${p.veipId} state unlock`);
  if (!already.tr069Acs) mngLines.push(`tr069-mgmt ${p.veipId} acs ${p.acsUrl}`);
  if (!already.tr069Tag) mngLines.push(`tr069-mgmt ${p.veipId} tag pri ${p.priority} vlan ${p.managementVlan}`);

  if (mngLines.length) cmds.push(`pon-onu-mng ${onuInterface(p.ref, p.onuId)}`, ...mngLines, 'exit');
  return cmds;
}

/**
 * Reversion — quita SOLO lo que configureTr069ManagementWanCommands() haya
 * agregado de nuevo (nunca lo que ya existia antes de esta operación,
 * reflejado en `applied`). Cada línea de "no" repite la línea ORIGINAL
 * completa (todos sus parámetros) — la convención Cisco-like más segura y
 * ampliamente compatible para deshacer una línea de config puntual, misma
 * que ya describe el encabezado de este archivo. Orden: modificadores
 * antes que su objeto base (ej. "no gemport traffic-limit" antes de
 * "no gemport tcont"), y pon-onu-mng completo antes de la interfaz — el
 * espejo exacto, en reversa, de configureTr069ManagementWanCommands().
 *
 * A diferencia de las líneas de escritura (ya confirmadas contra el
 * equipo real por esta misma prueba), esta ruta de REMOCIÓN todavía NO se
 * ejecutó contra el equipo real — confirmar bloque por bloque la primera
 * vez que se use de verdad.
 */
export function removeTr069ManagementWanCommands(
  rawParams: Tr069ManagementWanParams,
  applied: Tr069ManagementWanPresence,
): string[] {
  const p = safeTr069ManagementWanParams(rawParams);
  const cmds: string[] = ['enable', 'configure terminal', `pon-onu-mng ${onuInterface(p.ref, p.onuId)}`];

  if (applied.tr069Tag) cmds.push(`no tr069-mgmt ${p.veipId} tag pri ${p.priority} vlan ${p.managementVlan}`);
  if (applied.tr069Acs) cmds.push(`no tr069-mgmt ${p.veipId} acs ${p.acsUrl}`);
  if (applied.tr069State) cmds.push(`tr069-mgmt ${p.veipId} state lock`);
  if (applied.veipPortBinding) cmds.push(`no veip ${p.veipId} port udp ${p.veipPort} host ${p.iphostId}`);
  if (applied.ipHostDns) cmds.push(`no ip-host ${p.iphostId} primary-dns ${p.primaryDns} second-dns ${p.secondaryDns}`);
  if (applied.ipHostAddress) cmds.push(`no ip-host ${p.iphostId} ip ${p.managementIp} mask ${p.managementMask} gateway ${p.gateway}`);
  if (applied.switchportBind) cmds.push(`no switchport-bind switch_0/1 veip ${p.veipId}`);
  if (applied.serviceMgmt) cmds.push(`no service mgmt gemport ${p.gemportId} iphost ${p.iphostId} vlan ${p.managementVlan}`);
  cmds.push('exit');

  if (applied.interfaceBlock) {
    cmds.push(
      onuInterface2(p),
      `no service-port ${p.vportId} vport ${p.vportId} user-vlan ${p.managementVlan} vlan ${p.managementVlan}`,
      `no gemport ${p.gemportId} traffic-limit downstream ${p.trafficProfile}`,
      `no gemport ${p.gemportId} tcont ${p.tcontId}`,
      `no tcont ${p.tcontId} profile ${p.tcontProfile}`,
      'exit',
    );
  }
  return cmds;
}

function onuInterface2(p: Tr069ManagementWanParams): string {
  return `interface ${onuInterface(p.ref, p.onuId)}`;
}
