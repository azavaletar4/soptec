export function installTransport() {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const params = new URLSearchParams(location.search), scenario = params.get('scenario') || 'complete', role = params.get('role') || 'ADMIN';
  const now = Date.now(), at = new Date(now - (scenario === 'stale' ? 172800000 : 600000)).toISOString();
  const user = { id:id(9), aud:'authenticated', role:'authenticated', email:'operador@example.invalid', app_metadata:{}, user_metadata:{}, created_at:at };
  const b64 = v => btoa(JSON.stringify(v)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const token = b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:user.id,aud:'authenticated',role:'authenticated',exp:Math.floor(now/1000)+3600})+'.synthetic';
  localStorage.setItem('sb-127-auth-token',JSON.stringify({access_token:token,refresh_token:'synthetic',token_type:'bearer',expires_in:3600,expires_at:Math.floor(now/1000)+3600,user}));
  const zones = ['Norte','Centro','Sur','Los Jardines'].map((name,i)=>({id:id(30+i),name, is_active:true}));
  const rows = Array.from({length:scenario==='empty'?0:800},(_,i)=>{
    const slot = Math.floor(i/400)+1, port = Math.floor(i%400/40)+1, z = i%13===0?null:zones[i%4], linked = i%17!==0;
    const status = i%19===0?'unknown':i%7===0?'offline':'online', admin = i%23===0?'disable':'enable';
    return {id:id(1000+i),olt_device_id:id(1),client_id:linked?id(3000+i):null,contract_id:linked?id(5000+i):null,frame:1,slot,port,ont_id:i%40+1,
      serial:'ZTEGDEMO'+String(i+1).padStart(4,'0'),description:'Abonado sintético '+String(i+1).padStart(3,'0'),onu_type:i%2?'ZTE F6600P':'Huawei HG8145V5',vlan:120,
      tcont_profile:'DEMO-300M-UP',traffic_profile:'DEMO-300M-DOWN',tr069_enabled:i%4===0,tr069_acs_url:null,status,admin_state:admin,
      rx_power:i%9===0?null:i%11===0?-29.4:-21.5,tx_power:i%9===0?null:2.1,created_at:'2026-10-20T14:00:00Z',last_synced_at:at,
      zone_id:z?.id??null,zones:z,splitter:null,splitter_port:null,contact:null,address_comment:null,latitude:null,longitude:null,
      clients:linked?{id:id(3000+i),first_name:['Mariana','Luis','Andrea','Carlos'][i%4],last_name:'Demo '+String(i+1).padStart(3,'0')}:null,
      service_contracts:linked?{id:id(5000+i),contract_number:'CTR-DEMO-'+String(i+1).padStart(4,'0'),client_code:'DEMO-'+String(i+1).padStart(4,'0'),status:admin==='disable'?'suspended':'active',zones:z}:null,
      telemetry:{outcome:scenario==='stale'?'expired':'valid',checkedAt:at,stateReadAt:at,signalReadAt:at,signalOutcome:i%9===0?'not-read':'valid',validUntil:new Date(now+(scenario==='stale'?-3600000:3600000)).toISOString(),historical:{status,rxPower:-21.5,txPower:2.1,at}},
    };
  });
  if(scenario==='long') {
    zones[1].name='Centro comercial Los Jardines · sector de expansión con una denominación extensa';
    for(const n of [0,1,7]) { rows[n].serial='ZTEGDEMO'+String(n+1).padStart(4,'0')+'SERIALSINTETICOLARGO'; rows[n].description='Descripción de ONT con información operativa extensa para comprobar ajuste de línea'; if(rows[n].clients) rows[n].clients.last_name='Demo · Apellidos compuestos para comprobar lectura y acciones independientes'; }
  }
  if(scenario==='catalog') zones.push({id:id(40),name:'PON 01 - Norte',is_active:true},{id:id(41),name:'PON 01 - Sur',is_active:true},{id:id(42),name:'PON 02 - Centro',is_active:true});
  // Escenario NAP (filtro por caja NAP, 20261208): mismo criterio real que
  // fo_nap_puertos/infra_elementos — nunca una tabla nueva. "PON 1 - 01"
  // existe en dos zonas distintas con el MISMO nombre (id estable); los
  // contratos 5001/5004/5008 quedan "ocupados" en una NAP puntual, el resto
  // de los ~800 linked queda "Sin NAP asignada" (caso real: recién migrando).
  const napScenario = scenario==='nap'||scenario==='nap-error';
  const napElementos = napScenario ? [
    {id:id(50),name:'PON 1 - 01',tipo:'caja_nap',zone_id:zones[0].id,puertos_total:16},
    {id:id(51),name:'PON 2 - 01',tipo:'caja_nap',zone_id:zones[0].id,puertos_total:16},
    {id:id(52),name:'PON 10 - 01',tipo:'caja_nap',zone_id:zones[0].id,puertos_total:16},
    {id:id(53),name:'PON 1 - 01',tipo:'caja_nap',zone_id:zones[1].id,puertos_total:16},
  ] : [];
  const napPuertos = napScenario ? [
    {id:id(60),infra_elemento_id:id(53),puerto_numero:1,estado:'ocupado',client_id:rows[1].client_id,contract_id:rows[1].contract_id,clients:null,service_contracts:null},
    {id:id(61),infra_elemento_id:id(50),puerto_numero:1,estado:'ocupado',client_id:rows[4].client_id,contract_id:rows[4].contract_id,clients:null,service_contracts:null},
    {id:id(62),infra_elemento_id:id(52),puerto_numero:1,estado:'ocupado',client_id:rows[8].client_id,contract_id:rows[8].contract_id,clients:null,service_contracts:null},
  ] : [];
  const health = {uptime:scenario==='partial'?null:{raw:'148 days, 6 hours',totalHours:3558},temperature:scenario==='partial'?[]:[{slot:1,tempC:43},{slot:2,tempC:52},{slot:3,tempC:38}],load:scenario==='partial'?[{slot:2,cpuPercent:0,memPercent:62}]:[{slot:1,cpuPercent:14,memPercent:43},{slot:2,cpuPercent:26,memPercent:48},{slot:3,cpuPercent:9,memPercent:32}],checkedAt:at};
  const pending = [{serial:'ZTEGNEW00001',frame:1,slot:1,port:1,interfaceRef:'gpon-olt_1/1/1',existingClient:null,existingContract:null},{serial:'ZTEGRECON001',frame:1,slot:2,port:2,interfaceRef:'gpon-olt_1/2/2',existingClient:{id:id(9500),first_name:'Daniela',last_name:'Prueba',document_number:'00000000'},existingContract:{id:id(9501),client_id:id(9500),contract_number:'CTR-DEMO-RECON',pppoe_username:null,installation_address:'Dirección sintética',debt_hold_status:'none',status:'active'}}];
  const summary = {unconfigured:scenario==='empty'?0:7,online:rows.filter(o=>o.status==='online').length,offline:rows.filter(o=>o.status==='offline').length,disabled:rows.filter(o=>o.admin_state==='disable').length,lowSignal:rows.filter(o=>o.rx_power!=null&&o.rx_power < -27).length,scanComplete:scenario!=='partial',checkedAt:at};
  const log = rows.filter(o=>o.status==='offline'&&o.client_id).map((o,i)=>({id:id(7000+i),oltOntId:o.id,kind:'offline',at,detail:'Transición detectada en la sincronización sintética',durationMinutes:null,client:{id:o.client_id,name:o.clients.first_name+' '+o.clients.last_name},contract:{id:o.contract_id,contractNumber:o.service_contracts.contract_number,clientCode:o.service_contracts.client_code},zoneName:o.zones?.name??null,ont:{serial:o.serial,slot:o.slot,port:o.port,ontId:o.ont_id,status:o.status,currentStatusConfirmed:true,currentStatusAt:at}}));
  const lab = window.__oltLab = {id,scenario,role,rows,calls:[],blocked:[],unknown:[],streams:0,aborts:0,syncRunning:false,syncMode:scenario==='refresh-error'?'error':'success',delaySummary:false,releaseSummary:null,failSummary:false,failOnts:scenario==='error',event:null};
  const json = (v,status=200,head=false) => new Response(head?null:JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Content-Range':`0-${Math.max(0,(Array.isArray(v)?v.length:1)-1)}/${Array.isArray(v)?v.length:1}`}});
  window.fetch = async(input,init={})=>{
    const address = new URL(typeof input==='string'||input instanceof URL?input:input.url,location.origin),path=address.pathname,method=(init.method||input.method||'GET').toUpperCase();
    lab.calls.push({path,method,query:address.search,body:init.body??null});
    if(address.origin!==location.origin){lab.blocked.push(address.href);throw Error('Transporte remoto bloqueado en laboratorio');}
    if(path==='/auth/v1/user')return json(user);
    if(path.includes('/rest/v1/profiles'))return json({id:user.id,role,must_change_password:false,full_name:'Operador de prueba'});
    if(path.includes('/rest/v1/zones'))return json(zones);
    if(path.includes('/rest/v1/infra_elementos'))return json(napElementos);
    if(path.includes('/rest/v1/fo_nap_puertos'))return scenario==='nap-error'?json({error:'Error sintetico de NAP'},500):json(napPuertos);
    if(path.startsWith('/rest/v1/'))return json([],200,method==='HEAD');
    const base='/api/olt-devices/'+id(1);
    if(path==='/api/olt-devices')return json([{id:id(1),name:'OLT PRINCIPAL · LAB',host:'olt.example.invalid',brand:params.get('brand')||'zte',telnet_port:23,zone_id:zones[0].id,is_active:true,created_at:at,lat:null,lng:null}]);
    if(path===base+'/onts'&&method==='GET')return lab.failOnts?json({error:'No se pudo cargar el listado de ONTs (simulado)'},503):json(rows);
    if(path===base+'/summary'){if(lab.delaySummary)await new Promise(r=>lab.releaseSummary=r);return scenario==='error'||lab.failSummary?json({error:'Resumen no disponible (simulado)'},503):json(summary);}
    if(path===base+'/health')return scenario==='error'?json({error:'Telemetría no disponible (simulada)'},503):json(health);
    if(path===base+'/onts/unconfigured')return json({items:scenario==='empty'?[]:pending,checkedAt:at,live:address.searchParams.get('live')==='1'});
    if(path===base+'/onts/disabled')return json({items:rows.filter(o=>o.admin_state==='disable').map(o=>({...o,reason:'manual'})),checkedAt:at});
    if(path===base+'/onts/new-detected')return json({items:scenario==='empty'?[]:[{serial:'ZTEGEXTERNAL',frame:1,slot:2,port:10,ontId:77,name:'Equipo externo sintético',status:'unknown'}],checkedAt:at});
    if(path===base+'/onts/retired')return json(rows.length?[{...rows[0],serial:'ZTEGRETIRADA',retired_at:at}]:[]);
    if(path===base+'/alert-log'){const limit=Number(address.searchParams.get('limit')||25),offset=Number(address.searchParams.get('offset')||0);return json({items:log.slice(offset,offset+limit),total:log.length});}
    if(path===base+'/sync/full'&&method==='POST'){if(lab.syncMode==='error')return json({error:'No se pudo iniciar la actualización simulada. Reintenta.'},503);lab.syncRunning=true;return json({status:'queued'},202);}
    if(path===base+'/sync/status')return json({running:lab.syncRunning,lastFullSyncAt:at});
    if(path===base+'/events')return new Response(new ReadableStream({start(controller){lab.streams++;lab.event=(event,value)=>controller.enqueue(new TextEncoder().encode('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n'));init.signal?.addEventListener('abort',()=>{lab.aborts++;controller.close();});}}),{headers:{'Content-Type':'text/event-stream'}});
    if(path===base+'/acs-profile')return json({id:id(99),acs_url:'https://acs.example.invalid',acs_username:'',acs_password:'',periodic_inform_interval:300});
    if(path.startsWith('/api/olt-devices/onts/'))return json([]);
    if(path.endsWith('/tr069/status'))return json({status:'sin_configurar',checkedAt:at});
    if(method!=='GET'&&method!=='HEAD'){lab.blocked.push({path,method});return json({error:'Escritura deshabilitada en laboratorio'},403);}
    if(path.startsWith('/api/')){lab.unknown.push({path,method});return json([]);}
    throw Error('Recurso inesperado: '+path);
  };
  window.WebSocket = class {static CONNECTING=0;static OPEN=1;static CLOSING=2;static CLOSED=3;readyState=1;bufferedAmount=0;protocol='';extensions='';constructor(url){this.url=url;queueMicrotask(()=>this.onopen?.({type:'open'}));}addEventListener(t,f){this['on'+t]=f;}removeEventListener(t){this['on'+t]=null;}send(){}close(){this.readyState=3;}};
  const banner=document.createElement('aside');banner.className='olt-lab-banner';banner.innerHTML='<b>Vista previa aislada</b><span>800 ONTs sintéticas · transporte simulado</span><label>Escenario <select aria-label="Escenario">'+['complete','stale','partial','refresh-error','empty','error','long','catalog','nap','nap-error'].map(s=>`<option ${s===scenario?'selected':''}>${s}</option>`).join('')+'</select></label><label>Rol <select aria-label="Rol">'+['ADMIN','SUPERADMIN','TECNICO_RED','SOPORTE'].map(r=>`<option ${r===role?'selected':''}>${r}</option>`).join('')+'</select></label><a href="/revision/index.html">Capturas y evidencia</a>';
  banner.querySelectorAll('select').forEach((s,i)=>s.onchange=()=>{location.href='/olt/'+id(1)+'?scenario='+(i===0?s.value:scenario)+'&role='+(i===1?s.value:role);});
  document.body.prepend(banner);
  const style=document.createElement('style');style.textContent='.olt-lab-banner{display:flex;flex-wrap:wrap;gap:7px 15px;align-items:center;background:#152d47;color:#dce8f5;padding:6px 18px;font:10px/1.5 system-ui}.olt-lab-banner label{display:flex;gap:5px;align-items:center}.olt-lab-banner select{background:#263f5a;color:white;border:1px solid #5a7089;border-radius:4px;max-width:140px}.olt-lab-banner a{color:#afcee9;text-decoration:underline}';document.head.append(style);
}
