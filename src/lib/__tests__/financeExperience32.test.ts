import {test} from 'node:test';import assert from 'node:assert/strict';
import {invoicePresentation,cellPresentation,observedSeries,comparisonPeriod} from '../financeExperience';
const today='2026-11-28';
test('estados de documento diferencian parcial vencida, anulada y exonerada sin cambiar importes',()=>{
 const i={status:'pending',amount_paid:'20.00',amount_due:'50.00',due_date:'2026-11-10'};
 assert.deepEqual(invoicePresentation(i,today),{label:'Parcial · vencida',tone:'partial'});assert.equal(i.amount_due,'50.00');
 assert.equal(invoicePresentation({...i,amount_paid:'0.00'},today).tone,'overdue');assert.equal(invoicePresentation({...i,status:'cancelled'},today).tone,'cancelled');assert.equal(invoicePresentation({...i,status:'exonerada'},today).tone,'exempt');
});
test('celda sin facturación futura no se interpreta como deuda; un importe por conciliar conserva identidad',()=>{
 const c={state:'sin_facturacion',promotion:false,unreconciled:false,due:'0.00',overdue:false,month:12};
 assert.deepEqual(cellPresentation({is_courtesy:false},c,2026,today),{label:'Futuro',tone:'empty'});
 assert.equal(cellPresentation({is_courtesy:false},{...c,unreconciled:true},2026,today).tone,'unreconciled');
 assert.equal(cellPresentation({is_courtesy:true},{...c,state:'vencido',due:'70.00'},2026,today).tone,'courtesy');
 assert.equal(cellPresentation({is_courtesy:false},{...c,state:'exonerado',promotion:true},2026,today).tone,'promotion');
});
test('recaudación futura se omite de la serie; un cero de un mes observado se conserva',()=>{
 const source=[{month:'2026-10-01',received:'0.00'},{month:'2026-11-01',received:'100.00'},{month:'2026-12-01',received:'0.00'}];
 assert.deepEqual(observedSeries(source,today),source.slice(0,2));assert.equal(source.length,3);
});
test('comparación mensual y anual mantiene el mismo corte observado',()=>{
 assert.deepEqual(comparisonPeriod('2026-11-01','2026-11-30',today),{from:'2026-10-01',to:'2026-10-28'});
 assert.deepEqual(comparisonPeriod('2026-01-01','2026-12-31',today),{from:'2025-01-01',to:'2025-11-28'});
 assert.equal(comparisonPeriod('2026-12-01','2026-12-31',today),null);
});
test('comparación conserva fecha válida al pasar a febrero y usa igual duración para rango libre',()=>{
 assert.deepEqual(comparisonPeriod('2026-03-01','2026-03-31','2026-04-10'),{from:'2026-02-01',to:'2026-02-28'});
 assert.deepEqual(comparisonPeriod('2026-10-20','2026-11-02',today),{from:'2026-10-06',to:'2026-10-19'});
});
