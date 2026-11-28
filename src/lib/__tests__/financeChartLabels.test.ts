import {test} from 'node:test';import assert from 'node:assert/strict';
import {barLabelsFit} from '../financeChartLabels';
test('las barras muestran moneda solo con espacio suficiente por categoría y serie',()=>{
 assert.equal(barLabelsFit(510,3,1),true);
 assert.equal(barLabelsFit(760,3,2),true);
 assert.equal(barLabelsFit(760,12,2),false);
});
test('móvil, gráficos sin categorías y series vacías no muestran etiquetas monetarias',()=>{
 assert.equal(barLabelsFit(390,1,1),false);
 assert.equal(barLabelsFit(1000,0,1),false);
 assert.equal(barLabelsFit(1000,1,0),false);
});
