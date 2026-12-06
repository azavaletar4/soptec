// Servidor exclusivo de la ficha real con stores sintéticos; no carga .env ni API.
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
export function fixtureConfig() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const mocks = resolve(root, 'scripts/tests/onu-detail-mocks.mjs').replaceAll('\\', '/');
  // ID único: evita duplicar el estado del laboratorio por casing/rutas Windows.
  const mockId = '\0onu-detail-mocks';
  return { configFile: false, envFile: false, root, plugins: [vue(), tailwindcss(), {
    name: 'onu-detail-isolated-mocks',
    resolveId(id) { if (id === mockId) return mockId; },
    load(id) { if (id === mockId) return readFileSync(mocks, 'utf8'); },
  }],
    resolve: { alias: [ { find: '@/stores/olt', replacement: mockId }, { find: '@/stores/auth', replacement: mockId }, { find: '@/stores/catalogs', replacement: mockId }, { find: '@', replacement: resolve(root, 'src') } ] },
    server: { host: '127.0.0.1', port: 5188, strictPort: true, proxy: {} },
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createServer(fixtureConfig());
  await server.listen();
  console.log('Vista previa aislada: http://127.0.0.1:5188/scripts/tests/onu-detail-preview.html');
}
