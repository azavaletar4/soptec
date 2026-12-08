// App, router, stores and OLT/ONU components are real. No env files or remote transports.
import { build, preview } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
export const config = {
  configFile: false, envFile: false, envDir: resolve('scripts/tests/no-env'),
  plugins: [vue(), tailwindcss(), {
    name: 'olt-synthetic-entry',
    transformIndexHtml: { order: 'pre', handler: html => html.replace('/src/main.ts', '/scripts/tests/olt-detail-entry.mjs').replace(/<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>/gs, '') },
    configurePreviewServer(server) {
      server.middlewares.use((req,res,next) => {
        const match = req.url.match(/^\/revision\/(index\.html|resultado\.json|[a-z0-9-]+\.png)$/);
        if (!match) return next();
        const file = resolve('docs/evidencias/detalle-olt-20261208', match[1]);
        if (!existsSync(file)) { res.statusCode=404; return res.end(); }
        res.setHeader('Content-Type', file.endsWith('.png') ? 'image/png' : file.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8');
        res.end(readFileSync(file));
      });
    },
  }],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:5298'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('synthetic-local-only') },
  build: { outDir: 'dist/olt-detail-preview', chunkSizeWarningLimit: 2000 },
  preview: { host: '127.0.0.1', port: 5298, strictPort: true },
};
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/olt-detail-preview.mjs')) {
  await build(config);
  await preview(config);
  console.log('Vista previa aislada: http://127.0.0.1:5298/olt/00000000-0000-4000-8000-000000000001');
}
