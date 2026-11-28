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
export function invoicePresentation(i:{status:string;amount_paid?:string|number|null;amount_due?:string|number|null;due_date:string},today:string){
  if(i.status==='cancelled')return {label:'Anulada',tone:'cancelled'};
  if(i.status==='exonerada')return {label:'Exonerada',tone:'exempt'};
  if(i.status==='paid')return {label:'Pagada',tone:'paid'};
  if(penCents(i.amount_paid)>0)return {label:i.due_date<today?'Parcial · vencida':'Parcial',tone:'partial'};
  return i.due_date<today?{label:'Vencida',tone:'overdue'}:{label:'Pendiente',tone:'pending'};
}
export function cellPresentation(row:{is_courtesy:boolean},m:{state:string;promotion:boolean;unreconciled:boolean;due:string;overdue:boolean;month:number},year:number,today:string){
  if(row.is_courtesy)return {label:'Cortesía',tone:'courtesy'};
  if(m.promotion)return {label:'Promoción 3+1',tone:'promotion'};
  if(m.state==='sin_facturacion')return m.unreconciled?{label:'Por conciliar',tone:'unreconciled'}:{label:`${year}-${String(m.month).padStart(2,'0')}`>today.slice(0,7)?'Futuro':'Sin emitir',tone:'empty'};
  if(penCents(m.due)>0&&m.overdue)return {label:m.state==='parcial'?'Parcial':'Vencido',tone:m.state==='parcial'?'partial':'overdue'};
  if(penCents(m.due)>0&&`${year}-${String(m.month).padStart(2,'0')}`>today.slice(0,7))return {label:'Futuro',tone:'future'};
  return ({pagado:{label:'Pagado',tone:'paid'},adelantado:{label:'Pagado antes',tone:'paid'},parcial:{label:'Parcial',tone:'partial'},exonerado:{label:'Exonerado',tone:'exempt'}} as Record<string,{label:string;tone:string}>)[m.state]??{label:'Pendiente',tone:'pending'};
}
export function observedSeries<T extends {month:string}>(rows:T[],today:string){return rows.filter(r=>r.month.slice(0,7)<=today.slice(0,7));}
export function comparisonPeriod(from:string,to:string,today:string){
 const end=to<today?to:today;if(from>end)return null;
 const shift=(value:string,months:number)=>{const [y,m,d]=value.split('-').map(Number),date=new Date(Date.UTC(y,m-1+months,1)),last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();date.setUTCDate(Math.min(d,last));return date.toISOString().slice(0,10);};
 if(from.slice(0,7)===to.slice(0,7))return {from:shift(from,-1),to:shift(end,-1)};
 if(from.endsWith('-01-01')&&to.endsWith('-12-31'))return {from:shift(from,-12),to:shift(end,-12)};
 const days=Math.round((Date.parse(end+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
 const previousEnd=new Date(Date.parse(from+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 return {from:new Date(Date.parse(previousEnd+'T12:00:00Z')-(days-1)*86400000).toISOString().slice(0,10),to:previousEnd};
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
