import { createApp, h, nextTick } from 'vue';
import { createRouter, createMemoryHistory } from 'vue-router';
import OntDetailModal from '../../src/views/olt/OntDetailModal.vue';
import '../../src/style.css';
import { state, auth, calls, device, scenario, settleSignal } from './onu-detail-mocks.mjs';

scenario();
const router = createRouter({ history: createMemoryHistory(), routes: [
  { path: '/', component: { render: () => null } },
  { path: '/clientes/:id', name: 'cliente-detalle', component: { render: () => null } },
  { path: '/clientes/:id/servicios/:contractId', name: 'cliente-servicio-detalle', component: { render: () => null } },
] });
const App = { render() { return h('main', { style: 'padding:24px;background:#eef2f7;min-height:100vh;' }, [
  h('h1', { style: 'font-size:20px;font-weight:700' }, 'Ficha ONU · vista previa local'),
  h('p', { style: 'margin:8px 0 16px;font-size:13px;' }, 'Datos sintéticos · sin conexión a equipos ni producción'),
  h('label', ['Escenario: ', h('select', { id: 'scenario', value: state.scenario, onChange: async e => { state.open = false; scenario(e.target.value); await nextTick(); state.open = true; }, style: 'padding:8px;margin:8px;' },
    ['guardada', 'actual', 'antigua', 'larga', 'vacia', 'desconectada', 'deshabilitada', 'baja', 'tr069'].map(value => h('option', { value }, value)))]),
  h('label', ['Rol: ', h('select', { value: auth.role, onChange: e => { auth.role = e.target.value; }, style: 'padding:8px;margin:8px;' }, ['ADMIN', 'SUPERADMIN', 'TECNICO_RED'].map(value => h('option', { value }, value)))]),
  h('p', 'Contexto del listado: zona Norte · filtro activo · página 3'),
  h('button', { id: 'opener', class: 'btn-primary', style: 'margin-top:16px;', onClick: () => { state.open = true; } }, 'Abrir ficha ONU'),
  state.open ? h(OntDetailModal, { ont: state.ont, device, zoneName: state.scenario === 'vacia' ? null : 'PON 5 · Zona Norte',
    onClose: () => { state.open = false; },
    onEditZone: ont => { calls.push({ method: 'editZone', id: ont.id }); },
    onOpenTr069: ont => { calls.push({ method: 'openTr069', id: ont.id }); },
    onLink: ont => { calls.push({ method: 'link', id: ont.id }); },
  }) : null,
]); } };
createApp(App).use(router).mount('#app');
window.harness = { state, auth, calls, scenario, settleSignal, nextTick, router, async show(name, role = 'ADMIN') { state.open = false; await nextTick(); auth.role = role; scenario(name); document.querySelector('#opener').focus(); state.open = true; await nextTick(); } };
router.isReady().then(async () => {
  await window.harness.show('guardada');
  window.ready = true;
});
