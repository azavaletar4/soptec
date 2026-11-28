// Serves the REAL index.html -> src/main.ts -> router -> FacturacionView.
// Test transport is installed before main only in this explicitly local server.
import {createServer} from 'vite';
import vue from '@vitejs/plugin-vue';import tailwindcss from '@tailwindcss/vite';
import {resolve} from 'node:path';
const server=await createServer({configFile:false,root:process.cwd(),envDir:false,plugins:[vue(),tailwindcss(),{name:'finance32-local-transport',transformIndexHtml(html){return html.replace(/src="\/src\/main\.ts[^"]*"/,'src="/scripts/tests/finance32-app.ts"').replace(/<link[^>]+https:\/\/fonts[^>]+>/g,'');}}],resolve:{alias:{'@':resolve('src')}},define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://finance-lab.invalid'),'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify('synthetic-only')},server:{host:'127.0.0.1',port:5192,strictPort:true,headers:{'Content-Security-Policy':"connect-src 'self' ws://127.0.0.1:5192; object-src 'none'; base-uri 'self'"}}});
await server.listen();console.log('REAL_APP_LOCAL http://127.0.0.1:5192/facturacion');
