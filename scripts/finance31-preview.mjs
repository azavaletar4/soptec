// Local frontend only. Never reads .env and never starts the production API.
import {createServer} from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import {resolve} from 'node:path';
const server=await createServer({configFile:false,root:process.cwd(),envDir:false,plugins:[vue(),tailwindcss()],resolve:{alias:{'@':resolve('src')}},define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://finance-lab.invalid'),'import.meta.env.VITE_SUPABASE_ANON_KEY':JSON.stringify('synthetic-only')},server:{host:'127.0.0.1',port:5191,strictPort:true,headers:{'Content-Security-Policy':"connect-src 'self' ws://127.0.0.1:5191; object-src 'none'; base-uri 'self'"}}});
await server.listen();console.log('FINANCE31_LOCAL http://127.0.0.1:5191/scripts/tests/finance31.html#/facturacion');
