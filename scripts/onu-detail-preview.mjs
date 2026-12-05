// Servidor exclusivo de la ficha real con stores sintéticos; no carga .env ni API.
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
export function fixtureConfig() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const mocks = resolve(root, 'scripts/tests/onu-detail-mocks.mjs');
  return { configFile: false, envFile: false, root, plugins: [vue(), tailwindcss()],
    resolve: { alias: [ { find: '@/stores/olt', replacement: mocks }, { find: '@/stores/auth', replacement: mocks }, { find: '@', replacement: resolve(root, 'src') } ] },
    server: { host: '127.0.0.1', port: 5188, strictPort: true, proxy: {} },
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createServer(fixtureConfig());
  await server.listen();
  console.log('Vista previa aislada: http://127.0.0.1:5188/scripts/tests/onu-detail-preview.html');
}
