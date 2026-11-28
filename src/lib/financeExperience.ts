import { penCents, penDecimal } from './financeMoney';

/** Read every RPC page before presenting a zone-wide sort or total. */
export async function collectPages<T>(fetchPage: (page: number) => Promise<{ rows: T[]; total: number }>, size = 25): Promise<T[]> {
  const first = await fetchPage(1), rows = [...first.rows];
  for (let page = 2; rows.length < first.total; page++) {
    const next = await fetchPage(page);
    if (!next.rows.length || next.total !== first.total) throw Error('Los registros cambiaron durante la consulta. Actualiza para obtener el conjunto completo.');
    rows.push(...next.rows);
    if (page > Math.ceil(first.total / size) + 1) throw Error('Paginación financiera inconsistente.');
  }
  return rows;
}
export const sumMoney = <T>(rows: T[], value: (row: T) => string | number | null | undefined) => penDecimal(rows.reduce((sum, row) => sum + penCents(value(row)), 0));
export function daysLate(due: string, today: string): number {
  return Math.max(0, Math.floor((Date.parse(today + 'T12:00:00Z') - Date.parse(due.slice(0, 10) + 'T12:00:00Z')) / 86400000));
}
export function collectionLabel(row: { is_courtesy: boolean; months: { due: string; overdue: boolean; unreconciled: boolean }[]; collection: { bucket: string } | null }): string {
  if (row.is_courtesy) return 'Cortesía';
  if (row.months.some(m => m.overdue && !m.unreconciled && penCents(m.due) > 0)) return 'Saldo vencido';
  return ({ pagado: 'Al día', pendiente_futuro: 'Próximo ciclo', vence_hoy: 'Vence hoy', en_prorroga: 'En gracia', vencido_sin_prorroga: 'Ciclo vencido', cortesia: 'Cortesía', sin_configurar: 'Sin configurar' } as Record<string, string>)[row.collection?.bucket ?? 'sin_configurar'] ?? 'Sin evaluar';
}
export function downloadFinanceCsv(name: string, columns: string[], rows: unknown[][]) {
  const safe = (value: unknown) => '"' + String(value ?? '').replace(/^[=+@\-\t\r]/, "'").replaceAll('"', '""') + '"';
  const url = URL.createObjectURL(new Blob(['\uFEFF' + [columns, ...rows].map(r => r.map(safe).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
