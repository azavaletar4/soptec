import type { OltOnt, OltHealth } from '../stores/olt';

export type OntListFilter = { search: string; status: string; pon: string; zone: string };
export function filterOltOnts(rows: readonly OltOnt[], filter: OntListFilter): OltOnt[] {
  const q = filter.search.trim().toLocaleLowerCase();
  return rows.filter(o => {
    if (filter.pon && `${o.slot}/${o.port}` !== filter.pon) return false;
    if (filter.zone === 'unassigned' ? !!o.zones : filter.zone && o.zones?.id !== filter.zone) return false;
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
