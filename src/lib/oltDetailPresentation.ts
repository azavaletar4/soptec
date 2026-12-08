import type { OltOnt, OltHealth } from '../stores/olt';
import type { OntZoneDiscrepancy } from './ontZoneDiscrepancy';
import type { OntNapResolution } from './napOccupancy';

// Describe the existing classifications; never reclassify or reconcile totals.
export function ponCatalogIssueBreakdown(rows: readonly Pick<OntZoneDiscrepancy, 'caseStatus' | 'ambiguousCandidates'>[]) {
  const groups = [
    { status: 'no_official' as const, label: 'sin zona de referencia en el catálogo' },
    { status: 'ambiguous_catalog' as const, label: 'con varias zonas de referencia en el catálogo' },
  ];
  return groups.map(group => {
    const matches = rows.filter(row => row.caseStatus === group.status);
    return { ...group, count: matches.length, zones: [...new Set(matches.flatMap(row => (row.ambiguousCandidates ?? []).map(z => z.name)))] };
  }).filter(group => group.count > 0);
}

// `nap`: '' = todas las NAP, 'none' = sin NAP asignada (cualquier zona), o
// el id (infra_elementos.id) de una caja NAP puntual. Igual que `zone`, el
// valor de un filtro de texto plano — la resolución por ONT ya viene hecha
// en `OntRowWithNap.nap` (una sola vez por carga, ver napOccupancy.ts).
export type OntListFilter = { search: string; status: string; pon: string; zone: string; nap: string };
export type OntRowWithNap = OltOnt & { nap: OntNapResolution };

export function filterOltOnts<T extends OntRowWithNap>(rows: readonly T[], filter: OntListFilter): T[] {
  const q = filter.search.trim().toLocaleLowerCase();
  return rows.filter(o => {
    if (filter.pon && `${o.slot}/${o.port}` !== filter.pon) return false;
    if (filter.zone === 'unassigned' ? !!o.zones : filter.zone && o.zones?.id !== filter.zone) return false;
    if (filter.nap === 'none' ? o.nap.status !== 'none' : filter.nap && (o.nap.status !== 'resolved' || o.nap.nap.infraElementoId !== filter.nap)) return false;
    if (filter.status === 'lowSignal' ? !(o.rx_power != null && o.rx_power < -27) : filter.status !== 'all' && o.status !== filter.status) return false;
    return !q || `${o.serial} ${o.clients?.first_name ?? ''} ${o.clients?.last_name ?? ''} ${o.description ?? ''} ${o.frame}/${o.slot}/${o.port}:${o.ont_id}`.toLocaleLowerCase().includes(q);
  });
}

export function healthMetrics(h: OltHealth | null) {
  const average = (values: number[]) => values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  return [
    { label: 'Temperatura', note: 'Máxima entre tarjetas', value: h?.temperature.length ? Math.max(...h.temperature.map(t => t.tempC)) : null, unit: '°C', warn: 50, danger: 65, max: 80 },
    { label: 'CPU', note: 'Media de tarjetas · prom. 5 min', value: average((h?.load ?? []).map(l => l.cpuPercent)), unit: '%', warn: 70, danger: 85, max: 100 },
    { label: 'RAM', note: 'Media de tarjetas', value: average((h?.load ?? []).map(l => l.memPercent)), unit: '%', warn: 70, danger: 85, max: 100 },
  ];
}
