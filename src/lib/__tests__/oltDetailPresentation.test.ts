import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterOltOnts, healthMetrics, ponCatalogIssueBreakdown } from '../oltDetailPresentation';
import type { OltOnt } from '../../stores/olt';
const row = (changes: Partial<OltOnt>) => ({ id:'a', serial:'ZTEG1234', description:'Nombre de OLT', frame:1, slot:2, port:3, ont_id:4, status:'online', rx_power:-21, clients:{first_name:'Mariana',last_name:'Torres'}, zones:{id:'north',name:'Norte'}, ...changes }) as OltOnt;
const all = {search:'',status:'all',pon:'',zone:''};
test('physical port and commercial zone are independent combined filters',()=>{
  const a=row({}), b=row({id:'b',port:4}), c=row({id:'c',zones:{id:'south',name:'Sur'}});
  assert.deepEqual(filterOltOnts([a,b,c],{...all,pon:'2/3',zone:'north'}),[a]);
});
test('catalog wording distinguishes existing missing and duplicate references without reclassifying',()=>{
  const missing = {caseStatus:'no_official' as const, ambiguousCandidates:null};
  const duplicate = {caseStatus:'ambiguous_catalog' as const, ambiguousCandidates:[{id:'a',name:'PON 1 - Norte'},{id:'b',name:'PON 1 - Sur'}]};
  const groups=ponCatalogIssueBreakdown([missing,missing,duplicate,duplicate,{caseStatus:'unlinked',ambiguousCandidates:null}]);
  assert.deepEqual(groups.map(g=>[g.status,g.count]),[['no_official',2],['ambiguous_catalog',2]]);
  assert.deepEqual(groups[1]!.zones,['PON 1 - Norte','PON 1 - Sur']);
  assert.deepEqual(ponCatalogIssueBreakdown([{caseStatus:'match',ambiguousCandidates:null}]),[]);
});
test('search matches only the supported serial, names, description and position',()=>{
  const a=row({});
  for(const search of ['zteg1234','Mariana Torres','nombre de olt','1/2/3:4']) assert.deepEqual(filterOltOnts([a],{...all,search}),[a]);
  assert.deepEqual(filterOltOnts([a],{...all,search:'Norte'}),[]);
});
test('low signal keeps strict existing Rx ONU threshold and excludes missing signal',()=>{
  const below=row({id:'low',rx_power:-27.01}), boundary=row({rx_power:-27}), missing=row({rx_power:null});
  assert.deepEqual(filterOltOnts([below,boundary,missing],{...all,status:'lowSignal'}),[below]);
});
test('unassigned zone filter does not use a physical port or description as zone',()=>{
  const a=row({zones:null,description:'Norte'}), b=row({});
  assert.deepEqual(filterOltOnts([a,b],{...all,zone:'unassigned'}),[a]);
});
test('unknown state never enters offline filter',()=>{
  assert.deepEqual(filterOltOnts([row({status:'unknown'})],{...all,status:'offline'}),[]);
});
test('missing health remains null, while a real zero is preserved',()=>{
  assert.deepEqual(healthMetrics(null).map(m=>m.value),[null,null,null]);
  assert.deepEqual(healthMetrics({uptime:null,temperature:[],load:[{slot:2,cpuPercent:0,memPercent:0}],checkedAt:''}).map(m=>m.value),[null,0,0]);
});
test('temperature maximum and CPU/RAM averages preserve prior aggregation and thresholds',()=>{
  const m=healthMetrics({uptime:null,temperature:[{slot:1,tempC:40},{slot:2,tempC:52}],load:[{slot:1,cpuPercent:10,memPercent:20},{slot:2,cpuPercent:20,memPercent:40}],checkedAt:''});
  assert.deepEqual(m.map(m=>m.value),[52,15,30]);
  assert.deepEqual(m.map(m=>[m.warn,m.danger]),[[50,65],[70,85],[70,85]]);
});
