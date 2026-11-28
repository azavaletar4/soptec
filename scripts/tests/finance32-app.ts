// Local-only bootstrap. Real application entry/router/layout; isolated data.
(window as any).__finance32RealApp=true;
await import('./finance31-workspace');
const {supabase}=await import('../../src/lib/supabase');
const session={access_token:'synthetic-only-not-a-valid-token',refresh_token:'synthetic-only',token_type:'bearer',expires_in:86400,user:{id:'00000000-0000-0000-0000-000000000001',email:'admin.lab@rayco.invalid',app_metadata:{},user_metadata:{},aud:'authenticated',created_at:new Date().toISOString()}};
(supabase.auth as any).getSession=async()=>({data:{session},error:null});
(supabase.auth as any).onAuthStateChange=(callback:any)=>{queueMicrotask(()=>callback('SIGNED_IN',session));return{data:{subscription:{unsubscribe(){}}}};};
history.replaceState(history.state,'',location.pathname+location.search);
await import('../../src/main');
const {default:router}=await import('../../src/router');await router.isReady();
const app=(document.querySelector('#app') as any).__vue_app__;
const {useAuthStore}=await import('../../src/stores/auth');
(window as any).financeLab.auth=useAuthStore(app.config.globalProperties.$pinia);
(window as any).financeLab.router=router;
Object.assign((window as any).finance31,{realMain:true,realRouter:true,localOnly:true});
