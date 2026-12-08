import type { ContractStatus, ServiceContract, Zone } from '../types/domain';
import type { ContractNapInfo } from './napOccupancy';
import { occupiesCommercialCapacity } from './napOccupancy';

/**
 * "Con zona, sin NAP" (Zonas) — servicios reales (service_contracts) que ya
 * tienen zona comercial confirmada pero ningún puerto NAP ocupado para su
 * contract_id. A propósito trabaja sobre service_contracts, NUNCA sobre
 * olt_onts: un servicio puede no tener ONT todavía (alta sin instalar) y
 * seguir pendiente de NAP — la tabla de la OLT por sí sola no lo cubre.
 * Reutiliza el mismo índice contrato→NAP que el filtro de OLT
 * (buildContractNapIndex, napOccupancy.ts) — ninguna tabla ni columna nueva.
 */

export interface PendingNapService {
  contractId: string;
  clientId: string;
  clientName: string;
  contractNumber: string | null;
  clientCode: string | null;
  installationAddress: string | null;
  zone: Pick<Zone, 'id' | 'name'>;
  status: ContractStatus;
  vigente: boolean;
}

type ContractForPending = Pick<ServiceContract, 'id' | 'client_id' | 'contract_number' | 'client_code' | 'installation_address' | 'status' | 'zone_id' | 'zones' | 'clients'>;

export interface PendingNapResult {
  /** Fuente de NAP disponible y usada; false si no se pudo cargar — en ese caso `services`/`inconsistentCount` siempre son 0. */
  dataAvailable: boolean;
  services: PendingNapService[];
  /**
   * Servicios con zona confirmada y sin NAP, pero cuya relación con su
   * titular no resolvió (client_id presente sin la fila `clients`
   * embebida — RLS/dato huérfano). Se cuentan aparte, NUNCA mezclados con
   * `services`: no hay nombre/documento verificable para mostrar ni para
   * decidir "a quién" le falta la NAP.
   */
  inconsistentCount: number;
}

/**
 * `napByContract === null` significa que fo_nap_puertos/infra_elementos no
 * cargaron — una consulta fallida NUNCA debe clasificarse como "sin NAP"
 * (pedido explícito): se devuelve `dataAvailable:false` y listas vacías,
 * nunca un resultado "0 pendientes" indistinguible de uno real.
 */
export function findServicesWithZoneWithoutNap(
  contracts: readonly ContractForPending[],
  napByContract: ReadonlyMap<string, ContractNapInfo> | null,
): PendingNapResult {
  if (napByContract === null) return { dataAvailable: false, services: [], inconsistentCount: 0 };
  const services: PendingNapService[] = [];
  let inconsistentCount = 0;
  for (const c of contracts) {
    if (!c.zone_id || !c.zones) continue; // sin zona confirmada: fuera de alcance de este listado
    if (napByContract.has(c.id)) continue; // ya tiene una NAP ocupada para este contrato
    if (!c.client_id || !c.clients) { inconsistentCount++; continue; } // relación cliente inconsistente: no se inventa un titular
    services.push({
      contractId: c.id,
      clientId: c.client_id,
      clientName: `${c.clients.first_name} ${c.clients.last_name}`.trim(),
      contractNumber: c.contract_number,
      clientCode: c.client_code,
      installationAddress: c.installation_address,
      zone: c.zones,
      status: c.status,
      vigente: occupiesCommercialCapacity(c.status),
    });
  }
  return { dataAvailable: true, services, inconsistentCount };
}
