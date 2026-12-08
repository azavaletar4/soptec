import type { ContractStatus, FoNapPuerto } from '../types/domain';

// ---- Índice contrato → caja NAP (filtro de OLT por NAP, pendientes de
// asignación en Zonas) ----
//
// Reutiliza EXACTAMENTE la misma fuente/criterio que ya usa
// ClientServiceDetailView.vue (findContractNapId): un contrato está
// "en esa NAP" si existe una fila de fo_nap_puertos con ese contract_id y
// estado='ocupado' — nunca una tabla/columna nueva, nunca otro criterio.
// Identificador estable: infra_elementos.id (uuid), nunca el nombre — dos
// zonas distintas pueden tener una caja NAP con el mismo nombre.

export interface ContractNapInfo {
  infraElementoId: string;
  name: string;
  zoneId: string | null;
}

type NapPuertoForIndex = Pick<FoNapPuerto, 'contract_id' | 'estado' | 'infra_elemento_id'>;
type InfraElementoForIndex = { id: string; name: string; zone_id: string | null; tipo?: string };

/**
 * Se construye UNA sola vez por carga de datos (no por fila/ONT) — O(total
 * de puertos), consultado después en O(1) por contract_id.
 */
export function buildContractNapIndex(
  napPuertosPorElemento: Readonly<Record<string, readonly NapPuertoForIndex[]>>,
  elementos: readonly InfraElementoForIndex[],
): Map<string, ContractNapInfo> {
  const elementById = new Map(elementos.map((e) => [e.id, e]));
  const index = new Map<string, ContractNapInfo>();
  for (const puertos of Object.values(napPuertosPorElemento)) {
    for (const p of puertos) {
      if (p.estado !== 'ocupado' || !p.contract_id) continue;
      const el = elementById.get(p.infra_elemento_id);
      if (!el) continue;
      index.set(p.contract_id, { infraElementoId: el.id, name: el.name, zoneId: el.zone_id });
    }
  }
  return index;
}

/**
 * Resolución por ONT/contrato, distinguiendo SIEMPRE "sin NAP confirmada"
 * de "la fuente (infra_elementos/fo_nap_puertos) no cargó" — una consulta
 * fallida nunca debe verse igual que "sin NAP" (pedido explícito).
 * `napByContract === null` significa "fuente no disponible todavía/falló".
 */
export type OntNapResolution = { status: 'resolved'; nap: ContractNapInfo } | { status: 'none' } | { status: 'unavailable' };

export function resolveContractNap(
  contractId: string | null | undefined,
  napByContract: ReadonlyMap<string, ContractNapInfo> | null,
): OntNapResolution {
  if (napByContract === null) return { status: 'unavailable' };
  if (!contractId) return { status: 'none' };
  const nap = napByContract.get(contractId);
  return nap ? { status: 'resolved', nap } : { status: 'none' };
}

/** Orden natural ("PON 1, PON 2… PON 10") — nunca alfabético puro (pondría PON 10 antes que PON 2). */
export function compareNapName(a: string, b: string): number {
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

export const COMMERCIAL_STATUS_LABEL = { active: 'Activo', suspended: 'Suspendido', cancelled: 'Cancelado' };
export const COMMERCIAL_STATUS_CLASS = {
  active: 'bg-green-500/15 text-green-600',
  suspended: 'bg-amber-500/15 text-amber-700',
  cancelled: 'bg-slate-500/15 text-slate-600',
};
export function occupiesCommercialCapacity(status: string): boolean {
  return status === 'active' || status === 'suspended';
}

/**
 * Fase 155: un puerto con estado='ocupado' pero sin client_id es un residuo
 * — el cliente o contrato al que pertenecia fue eliminado y la FK
 * (ON DELETE SET NULL) vacio client_id/contract_id, pero nada resetea el
 * estado de vuelta a 'libre'. No representa ocupación comercial vigente.
 */
export function countOcupadosReales(puertos: readonly PuertoConServicio[]): number {
  return serviciosOcupados(puertos).length;
}

type PuertoConServicio = Pick<FoNapPuerto, 'estado' | 'client_id'> & {
  contract_id?: string | null;
  puerto_numero?: number;
  service_contracts?: { status?: ContractStatus } | null;
};

/**
 * Fase 157: la caja NAP ya no se controla puerto por puerto — solo importa
 * qué SERVICIOS (contratos) están asociados y cuántos caben. Dedupe por
 * contract_id (o client_id si el puerto no tiene contrato ligado, caso
 * ambiguo de cliente multi-servicio) para no contar ni listar dos veces el
 * mismo abonado si, fuera del flujo normal (assign_provisioning_nap, que
 * nunca deja 2 puertos ocupados para el mismo contrato), una edición
 * manual de puertos (Mapa de Red > Puertos de cliente) llegara a dejarlo
 * así. Devuelve un puerto representativo por servicio (el de menor
 * puerto_numero), nunca el número de puerto en sí — no es parte de lo que
 * se muestra.
 */
export function serviciosOcupados<T extends PuertoConServicio>(puertos: readonly T[]): T[] {
  return classifyNapServices(puertos).occupied;
}

// Una regla para contadores/listas. Un vínculo sin estado verificable no
// libera capacidad: se conserva como ocupación pendiente de revisión.
export function classifyNapServices<T extends PuertoConServicio>(puertos: readonly T[]) {
  const occupied: T[] = [], history: T[] = [];
  const vistos = new Set<string>();
  for (const p of [...puertos].sort((a, b) => (a.puerto_numero ?? 0) - (b.puerto_numero ?? 0))) {
    if (!p.client_id) continue;
    const status = p.service_contracts?.status;
    if (status !== 'cancelled' && p.estado !== 'ocupado') continue;
    const key = p.contract_id ? `contract:${p.contract_id}` : `client:${p.client_id}`;
    if (vistos.has(key)) continue;
    vistos.add(key);
    if (status === 'cancelled') history.push(p);
    else if (!status || occupiesCommercialCapacity(status)) occupied.push(p);
  }
  return { occupied, history };
}
