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
        const review = req.url.match(/^\/revision\/(controles\/|final\/)?([a-z0-9-]+\.png|index\.html|resultado\.json)$/);
        if (review) {
          const file = resolve('docs/evidencias/detalle-cliente-20261206', review[1] === 'final/' ? 'retoques-finales' : review[1] ? 'ajustes-controles' : '', review[2]);
          if (!existsSync(file)) { res.statusCode = 404; return res.end(); }
          res.setHeader('Content-Type', file.endsWith('.png') ? 'image/png' : file.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8');
          return res.end(readFileSync(file));
        }
        if (!req.url.startsWith('/storage/v1/object/public/synthetic/')) return next();
        const local = req.url.includes('000000000005');
        res.setHeader('Content-Type','image/svg+xml');
        if (req.url.includes('kind=equipment')) return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#e7edf4"/><rect x="110" y="65" width="420" height="230" rx="20" fill="#c4d2df"/><rect x="165" y="120" width="310" height="120" rx="6" fill="white"/><text x="190" y="160" font-family="monospace" font-size="22" fill="#334155">SERIE · DEMO-0001</text><path d="M190 180v35m8-35v35m5-35v35m8-35v35m12-35v35m6-35v35m8-35v35m10-35v35m7-35v35m5-35v35m12-35v35m9-35v35m5-35v35m8-35v35m12-35v35m7-35v35m5-35v35m10-35v35m8-35v35m6-35v35m10-35v35m7-35v35m9-35v35m6-35v35m11-35v35" stroke="#475569" stroke-width="3"/><text x="320" y="335" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#64748b">Imagen de serie sintética</text></svg>');
        res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#dce8f0"/><path d="M140 170 320 55 500 170v150H140Z" fill="${local?'#91b9af':'#94abc1'}"/><path d="M140 170 320 55 500 170" fill="none" stroke="#526d85" stroke-width="18"/><rect x="280" y="220" width="80" height="100" fill="#e8f2fb"/><text x="320" y="345" text-anchor="middle" fill="#334155" font-size="18">Fachada sintética · ${local?'Local comercial':'Piso 2'}</text></svg>`);
      });
    },
  }],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:5297'), 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('synthetic-local-only') },
  build: { outDir: 'dist/client-detail-preview', chunkSizeWarningLimit: 2000 },
  preview: { host: '127.0.0.1', port: 5297, strictPort: true },
};
if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/client-detail-preview.mjs')) {
  await build(config);
  await preview(config);
  console.log('Vista previa: http://127.0.0.1:5297/clientes/00000000-0000-4000-8000-000000000003?scenario=multiple');
}
