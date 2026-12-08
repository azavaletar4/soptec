import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterOltOnts, healthMetrics, ponCatalogIssueBreakdown } from '../oltDetailPresentation';
import type { OntRowWithNap } from '../oltDetailPresentation';
import type { OntNapResolution } from '../napOccupancy';
const none: OntNapResolution = { status: 'none' };
const row = (changes: Partial<OntRowWithNap>) => ({ id:'a', serial:'ZTEG1234', description:'Nombre de OLT', frame:1, slot:2, port:3, ont_id:4, status:'online', rx_power:-21, clients:{first_name:'Mariana',last_name:'Torres'}, zones:{id:'north',name:'Norte'}, nap:none, ...changes }) as OntRowWithNap;
const all = {search:'',status:'all',pon:'',zone:'',nap:''};
const napA: OntNapResolution = { status: 'resolved', nap: { infraElementoId: 'nap-a', name: 'PON 1 - Norte', zoneId: 'north' } };
const napB: OntNapResolution = { status: 'resolved', nap: { infraElementoId: 'nap-b', name: 'PON 1 - Sur', zoneId: 'south' } };
const unavailable: OntNapResolution = { status: 'unavailable' };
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
test('NAP filter: a specific box matches only its own resolved id, same name in two zones never collides',()=>{
  const a=row({id:'a',nap:napA}), b=row({id:'b',nap:napB}), c=row({id:'c',nap:none});
  assert.deepEqual(filterOltOnts([a,b,c],{...all,nap:'nap-a'}),[a]);
  assert.deepEqual(filterOltOnts([a,b,c],{...all,nap:'nap-b'}),[b]);
});
test('NAP filter: "Sin NAP asignada" (none) never includes unavailable (failed query) rows',()=>{
  const sinNap=row({id:'sin',nap:none}), conNap=row({id:'con',nap:napA}), fallo=row({id:'fallo',nap:unavailable});
  assert.deepEqual(filterOltOnts([sinNap,conNap,fallo],{...all,nap:'none'}),[sinNap]);
});
test('NAP filter combines with zone, physical port and search without interference',()=>{
  const a=row({id:'a',nap:napA,zones:{id:'north',name:'Norte'},port:3});
  const b=row({id:'b',nap:napA,zones:{id:'south',name:'Sur'},port:3});
  const c=row({id:'c',nap:napA,zones:{id:'north',name:'Norte'},port:9});
  assert.deepEqual(filterOltOnts([a,b,c],{...all,nap:'nap-a',zone:'north'}),[a,c]);
  assert.deepEqual(filterOltOnts([a,b,c],{...all,nap:'nap-a',zone:'north',pon:'2/3'}),[a]);
});
test('NAP filter: empty filter (todas las NAP) does not exclude unavailable or none rows',()=>{
  const a=row({id:'a',nap:napA}), b=row({id:'b',nap:none}), c=row({id:'c',nap:unavailable});
  assert.deepEqual(filterOltOnts([a,b,c],{...all,nap:''}),[a,b,c]);
});
