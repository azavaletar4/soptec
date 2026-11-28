import {test} from 'node:test';import assert from 'node:assert/strict';
import {selectCycleInvoices} from '../financeCycleAmount';
const inv=(due_date:string)=>({due_date});
test('vencen hoy: solo facturas reales con due_date exactamente igual a hoy',()=>{
 const r=selectCycleInvoices([inv('2026-11-27'),inv('2026-11-28'),inv('2026-11-29')],'today','2026-11-28','2026-12-05');
 assert.deepEqual(r.map(i=>i.due_date),['2026-11-28']);
});
test('próximos 7 días: due_date entre mañana y el límite, nunca hoy ni vencido',()=>{
 const r=selectCycleInvoices([inv('2026-11-28'),inv('2026-11-29'),inv('2026-12-05'),inv('2026-12-06')],'soon','2026-11-28','2026-12-05');
 assert.deepEqual(r.map(i=>i.due_date),['2026-11-29','2026-12-05']);
});
test('gracia: usa la factura real vencida (due_date<hoy), nunca la proyección de ciclo',()=>{
 const r=selectCycleInvoices([inv('2026-11-20'),inv('2026-11-28'),inv('2026-12-01')],'grace','2026-11-28','2026-12-05');
 assert.deepEqual(r.map(i=>i.due_date),['2026-11-20']);
});
test('sin facturas que coincidan: lista vacía, nunca un importe inventado',()=>{
 assert.deepEqual(selectCycleInvoices([inv('2026-10-01')],'today','2026-11-28','2026-12-05'),[]);
});
