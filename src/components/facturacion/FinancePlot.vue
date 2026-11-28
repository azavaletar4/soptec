<script setup lang="ts">
import { computed,ref,onMounted,onBeforeUnmount } from 'vue';
import VueApexCharts from 'vue3-apexcharts';
import type { ApexOptions } from 'apexcharts';
import { formatPen } from '@/lib/financeMoney';
import {barLabelsFit} from '@/lib/financeChartLabels';
const props = withDefaults(defineProps<{ title: string; subtitle?: string; kind?: 'bar'|'line'|'donut'; labels: string[]; series: {name: string; data: number[]}[]; money?: boolean }>(), { kind: 'bar', money: true });
const colors = ['#1377bd','#18a58c','#ecab3e','#e36568','#8b75c9','#64748b'];
const plotEl=ref<HTMLElement|null>(null),plotWidth=ref(0);
let observer:ResizeObserver|undefined;
onMounted(()=>{if(!plotEl.value)return;plotWidth.value=plotEl.value.clientWidth;observer=new ResizeObserver(entries=>{plotWidth.value=entries[0]?.contentRect.width??0;});observer.observe(plotEl.value);});
onBeforeUnmount(()=>observer?.disconnect());
const barLabels=computed(()=>props.kind==='bar'&&props.money&&barLabelsFit(plotWidth.value,props.labels.length,props.series.length));
const exact=(v:number)=>props.money?formatPen(v.toFixed(2)):new Intl.NumberFormat('es-PE').format(v);
const totals=computed(()=>props.series.map(s=>s.data.reduce((n,v)=>n+v,0)));
const percentage=(value:number,total:number)=>total>0?(value/total*100).toLocaleString('es-PE',{maximumFractionDigits:1})+'%':'—';
const options = computed<ApexOptions>(() => ({
 chart: { toolbar: {show:false}, fontFamily:'inherit', animations:{enabled:false}, foreColor:'#52647a' },
 colors, stroke: {width: props.kind === 'line' ? 3 : 0, curve:'smooth'},
 plotOptions: {bar:{borderRadius:4,columnWidth:'48%',dataLabels:{position:'top'}},pie:{donut:{size:'72%',labels:{show:true,name:{show:true},value:{show:true,formatter:(v:string)=>exact(Number(v))},total:{show:true,showAlways:true,label:'Total',formatter:()=>exact(totals.value[0]??0)}}}}},
 dataLabels:{enabled:props.kind==='donut'||barLabels.value,formatter:(v:number)=>props.kind==='donut'?(v>=4?v.toFixed(0)+'%':''):exact(v),offsetY:barLabels.value?-5:0,background:{enabled:barLabels.value,foreColor:'#29465e',opacity:0.95,borderRadius:3,borderWidth:0,padding:3},style:{fontSize:'10px',colors:props.kind==='donut'?['#fff']:['#29465e']},dropShadow:{enabled:false}}, labels:props.labels, xaxis:{categories:props.labels,axisBorder:{show:false},axisTicks:{show:false}},
 yaxis:{labels:{formatter:(v:number)=>props.money?'S/ '+new Intl.NumberFormat('es-PE',{notation:'compact'}).format(v):Math.round(v).toString()}},
 grid:{borderColor:'#eaf0f5',strokeDashArray:4,padding:{top:barLabels.value?18:0}}, legend:{show:props.kind!=='donut',position:'bottom',fontSize:'11px'},
 markers:{size:props.kind==='line'?3:0},
 tooltip:{y:{formatter:(v:number,opts?:{seriesIndex:number})=>exact(v)+' · '+percentage(v,totals.value[props.kind==='donut'?0:opts?.seriesIndex??0]??0)}},
 noData:{text:'Sin movimientos en este alcance'},
 responsive:[{breakpoint:600,options:{legend:{position:'bottom'},dataLabels:{enabled:props.kind==='donut'}}}],
}));
const values = computed(()=>props.kind==='donut'?(props.series[0]?.data??[]):props.series);
const hasData = computed(()=>props.series.some(s=>s.data.some(v=>v!==0)));
</script>
<template><article ref="plotEl" class="finance-panel finance-plot" :data-bar-labels="barLabels"><header><h2>{{title}}</h2><small v-if="subtitle">{{subtitle}}</small></header><VueApexCharts v-if="hasData" :type="kind" :height="kind==='donut'?180:215" :options="options" :series="values"/><div v-else class="finance-chart-empty">Sin movimientos en este alcance</div><div v-if="kind==='donut'&&hasData" class="finance-chart-legend"><div v-for="(label,n) in labels" :key="label" :title="label+': '+exact(series[0]?.data[n]??0)"><span><i :style="{background:colors[n%colors.length]}"></i>{{label}}</span><b>{{exact(series[0]?.data[n]??0)}}</b><small>{{percentage(series[0]?.data[n]??0,totals[0]??0)}}</small></div></div><details v-else-if="hasData" class="finance-chart-data"><summary>Ver valores exactos y totales</summary><table><thead><tr><th>Período / grupo</th><th v-for="s in series" :key="s.name">{{s.name}}</th></tr></thead><tbody><tr v-for="(label,n) in labels" :key="label"><td>{{label}}</td><td v-for="s in series" :key="s.name">{{exact(s.data[n]??0)}}</td></tr></tbody><tfoot><tr><th>Total</th><td v-for="(s,n) in series" :key="s.name">{{exact(totals[n])}}</td></tr></tfoot></table></details></article></template>
<style scoped>.finance-plot{min-width:0;margin:0;padding:17px 18px 6px}.finance-plot header h2{margin:0 0 4px;font-size:14px}.finance-plot header small{font-size:11px;color:#64748b}.finance-chart-empty{height:225px;display:grid;place-items:center;color:#64748b;font-size:12px}</style>
