// Laboratorio minimo para Zonas > "Con zona, sin NAP" — mismo patron que
// scripts/tests/olt-detail-transport.mjs (auth sintetica, fetch interceptado,
// cero red real), recortado a lo que ZonasView.vue realmente consulta.
export function installTransport() {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const params = new URLSearchParams(location.search), scenario = params.get('scenario') || 'complete', role = params.get('role') || 'ADMIN';
  const now = Date.now(), at = new Date(now - 600000).toISOString();
  const user = { id:id(9), aud:'authenticated', role:'authenticated', email:'operador@example.invalid', app_metadata:{}, user_metadata:{}, created_at:at };
  const b64 = v => btoa(JSON.stringify(v)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const token = b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:user.id,aud:'authenticated',role:'authenticated',exp:Math.floor(now/1000)+3600})+'.synthetic';
  localStorage.setItem('sb-127-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',token_type:'bearer',expires_in:3600,expires_at:Math.floor(now/1000)+3600,user}));
  const zones = ['Norte','Centro','Sur'].map((name,i)=>({id:id(30+i),name,is_active:true}));
  // Cajas NAP: "PON 1 - 01" existe en Norte y en Centro con el MISMO nombre
  // (id estable), igual que en el laboratorio de OLT.
  const elementos = [
    {id:id(50),name:'PON 1 - 01',tipo:'caja_nap',zone_id:zones[0].id,puertos_total:16},
    {id:id(51),name:'PON 1 - 01',tipo:'caja_nap',zone_id:zones[1].id,puertos_total:16},
  ];
  const contract = (n,o) => ({
    id:id(5000+n), client_id:id(3000+n), contract_number:'CTR-DEMO-'+String(n).padStart(4,'0'), client_code:'DEMO-'+String(n).padStart(4,'0'),
    installation_address:'Jr. Sintetico '+n, status:'active', zone_id:zones[0].id, zones:zones[0],
    clients:{id:id(3000+n),first_name:'Cliente',last_name:'Demo '+n,document_number:'0000'+n,phone:'99999'+n},
    ...o,
  });
  const contracts = scenario==='empty' ? [] : [
    // 1) Con zona, sin NAP, sin ONT — debe aparecer.
    contract(1),
    // 2) Con zona, CON NAP ocupada — no debe aparecer entre pendientes.
    contract(2),
    // 3) Mismo titular (client_id 3000+3) con 2 servicios en NAPs/zonas
    //    distintas, ninguno con NAP ocupada — ambos deben aparecer por separado.
    contract(3,{client_id:id(3100),clients:{id:id(3100),first_name:'Mismo',last_name:'Titular',document_number:'11111111',phone:'911111111'}}),
    contract(4,{client_id:id(3100),clients:{id:id(3100),first_name:'Mismo',last_name:'Titular',document_number:'11111111',phone:'911111111'},zone_id:zones[1].id,zones:zones[1]}),
    // 5) Retirado/cancelado, sin NAP — debe aparecer pero marcado como retirado.
    contract(5,{status:'cancelled'}),
    // 6) Suspendido (vigente), sin NAP.
    contract(6,{status:'suspended'}),
    // 7) Relacion inconsistente: client_id presente pero sin fila `clients`
    //    embebida (dato huerfano/RLS) — nunca mostrado como titular inventado.
    contract(7,{clients:null}),
    // 8) Sin zona confirmada — fuera de alcance de este listado.
    contract(8,{zone_id:null,zones:null}),
  ];
  // Puerto NAP ocupado solo para el contrato 2 (consistente con "ya tiene NAP").
  const napPuertos = scenario==='empty' ? [] : [
    {id:id(60),infra_elemento_id:id(50),puerto_numero:1,estado:'ocupado',client_id:id(3002),contract_id:id(5002),clients:null,service_contracts:null},
  ];
  const lab = window.__zonasLab = {id,scenario,role,calls:[],blocked:[]};
  const json = (v,status=200,head=false) => new Response(head?null:JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Content-Range':`0-${Math.max(0,(Array.isArray(v)?v.length:1)-1)}/${Array.isArray(v)?v.length:1}`}});
  window.fetch = async(input,init={})=>{
    const address = new URL(typeof input==='string'||input instanceof URL?input:input.url,location.origin),path=address.pathname,method=(init.method||input.method||'GET').toUpperCase();
    lab.calls.push({path,method,query:address.search});
    if(address.origin!==location.origin){lab.blocked.push(address.href);throw Error('Transporte remoto bloqueado en laboratorio');}
    if(path==='/auth/v1/user')return json(user);
    if(path.includes('/rest/v1/profiles'))return json({id:user.id,role,must_change_password:false,full_name:'Operador de prueba'});
    if(path.includes('/rest/v1/zones'))return json(zones);
    if(path.includes('/rest/v1/infra_elementos'))return scenario==='infra-error'?json({error:'Error sintetico de infraestructura'},500):json(elementos);
    if(path.includes('/rest/v1/fo_nap_puertos'))return scenario==='nap-error'?json({error:'Error sintetico de NAP'},500):json(napPuertos);
    if(path.includes('/rest/v1/service_contracts'))return scenario==='contracts-error'?json({error:'Error sintetico de contratos'},500):json(contracts);
    if(path.startsWith('/rest/v1/'))return json([],200,method==='HEAD');
    throw Error('Recurso inesperado: '+path);
  };
  const banner=document.createElement('aside');banner.className='olt-lab-banner';banner.innerHTML='<b>Vista previa aislada · Zonas</b><span>datos sinteticos · transporte simulado</span><label>Escenario <select aria-label="Escenario">'+['complete','empty','nap-error','infra-error','contracts-error'].map(s=>`<option ${s===scenario?'selected':''}>${s}</option>`).join('')+'</select></label>';
  banner.querySelectorAll('select').forEach(s=>s.onchange=()=>{location.href='/zonas?scenario='+s.value;});
  document.body.prepend(banner);
  const style=document.createElement('style');style.textContent='.olt-lab-banner{display:flex;flex-wrap:wrap;gap:7px 15px;align-items:center;background:#152d47;color:#dce8f5;padding:6px 18px;font:10px/1.5 system-ui}.olt-lab-banner label{display:flex;gap:5px;align-items:center}.olt-lab-banner select{background:#263f5a;color:white;border:1px solid #5a7089;border-radius:4px;max-width:160px}';document.head.append(style);
}
