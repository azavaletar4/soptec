// App, router, stores y componentes reales. Sin archivos de entorno ni transporte remoto.
// Mismo patron que scripts/olt-detail-preview.mjs, puerto distinto (5299) para correr junto al laboratorio de OLT.
import { build, preview } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
export const config = {
  configFile: false, envFile: false, envDir: resolve('scripts/tests/no-env'),
  plugins: [vue(), tailwindcss(), {
    name: 'zonas-synthetic-entry',
    transformIndexHtml: { order: 'pre', handler: html => html.replace('/src/main.ts', '/scripts/tests/zonas-pendientes-entry.mjs').replace(/<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>/gs, '') },
  }],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:5299'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('synthetic-local-only') },
  build: { outDir: 'dist/zonas-pendientes-preview', chunkSizeWarningLimit: 2000 },
  preview: { host: '127.0.0.1', port: 5299, strictPort: true },
};
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/zonas-pendientes-preview.mjs')) {
  await build(config);
  await preview(config);
  console.log('Vista previa aislada: http://127.0.0.1:5299/zonas');
}
