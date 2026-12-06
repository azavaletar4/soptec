// Build de la aplicación real, con transporte sintético instalado antes de main.
// No lee .env ni conecta a API, Supabase, OLT o MikroTik.
import { build, preview } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
export const config = {
  configFile: false, envFile: false, envDir: resolve('scripts/tests/no-env'),
  plugins: [vue(), tailwindcss(), {
    name: 'client-detail-synthetic-entry',
    transformIndexHtml: { order: 'pre', handler: html => html.replace('/src/main.ts', '/scripts/tests/client-detail-entry.mjs').replace(/<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>/gs, '') },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const review = req.url.match(/^\/revision\/([a-z0-9-]+\.png|index\.html|resultado\.json)$/);
        if (review) {
          const file = resolve('docs/evidencias/detalle-cliente-20261206', review[1]);
          if (!existsSync(file)) { res.statusCode = 404; return res.end(); }
          res.setHeader('Content-Type', file.endsWith('.png') ? 'image/png' : file.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8');
          return res.end(readFileSync(file));
        }
        if (!req.url.startsWith('/storage/v1/object/public/synthetic/')) return next();
        const local = req.url.includes('000000000005');
        res.setHeader('Content-Type','image/svg+xml');
        res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#dce8f0"/><path d="M140 170 320 55 500 170v150H140Z" fill="${local?'#91b9af':'#94abc1'}"/><path d="M140 170 320 55 500 170" fill="none" stroke="#526d85" stroke-width="18"/><rect x="280" y="220" width="80" height="100" fill="#e8f2fb"/><text x="320" y="345" text-anchor="middle" fill="#334155" font-size="18">Fachada sintética · ${local?'Local comercial':'Piso 2'}</text></svg>`);
      });
    },
  }],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:5196'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('synthetic-local-only') },
  build: { outDir: 'dist/client-detail-preview', chunkSizeWarningLimit: 2000 },
  preview: { host: '127.0.0.1', port: 5196, strictPort: true },
};
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/client-detail-preview.mjs')) {
  await build(config);
  await preview(config);
  console.log('Vista previa: http://127.0.0.1:5196/clientes/00000000-0000-4000-8000-000000000003?scenario=multiple');
}
