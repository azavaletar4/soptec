<script setup lang="ts">
import { computed } from 'vue';
import VueApexCharts from 'vue3-apexcharts';
import type { ApexOptions } from 'apexcharts';
import { formatPen } from '@/lib/financeMoney';
const props = withDefaults(defineProps<{ title: string; subtitle?: string; kind?: 'bar'|'line'|'donut'; labels: string[]; series: {name: string; data: number[]}[]; money?: boolean }>(), { kind: 'bar', money: true });
const colors = ['#1377bd','#18a58c','#ecab3e','#e36568','#8b75c9','#64748b'];
const options = computed<ApexOptions>(() => ({
 chart: { toolbar: {show:false}, fontFamily:'inherit', animations:{enabled:false}, foreColor:'#52647a' },
 colors, stroke: {width: props.kind === 'line' ? 3 : 0, curve:'smooth'},
 plotOptions: {bar:{borderRadius:4,columnWidth:'48%'}},
 dataLabels:{enabled:false}, labels:props.labels, xaxis:{categories:props.labels,axisBorder:{show:false},axisTicks:{show:false}},
 yaxis:{labels:{formatter:(v:number)=>props.money?'S/ '+new Intl.NumberFormat('es-PE',{notation:'compact'}).format(v):Math.round(v).toString()}},
 grid:{borderColor:'#eaf0f5',strokeDashArray:4}, legend:{position:'bottom',fontSize:'11px'},
 tooltip:{y:{formatter:(v:number)=>props.money?formatPen(v.toFixed(2)):String(v)+' contratos'}},
 noData:{text:'Sin movimientos en este alcance'},
 responsive:[{breakpoint:600,options:{legend:{position:'bottom'}}}],
}));
const values = computed(()=>props.kind==='donut'?(props.series[0]?.data??[]):props.series);
const hasData = computed(()=>props.series.some(s=>s.data.some(v=>v!==0)));
</script>
<template><article class="finance-panel finance-plot"><header><h2>{{title}}</h2><small v-if="subtitle">{{subtitle}}</small></header><VueApexCharts v-if="hasData" :type="kind" height="225" :options="options" :series="values"/><div v-else class="finance-chart-empty">Sin movimientos en este alcance</div></article></template>
<style scoped>.finance-plot{min-width:0;margin:0;padding:17px 18px 6px}.finance-plot header h2{margin:0 0 4px;font-size:14px}.finance-plot header small{font-size:11px;color:#64748b}.finance-chart-empty{height:225px;display:grid;place-items:center;color:#64748b;font-size:12px}</style>
