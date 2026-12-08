import { installTransport } from './zonas-pendientes-transport.mjs';
installTransport();
async function start() {
  await import('../../src/main.ts');
  const { default: router } = await import('../../src/router/index.ts');
  window.__zonasLab.router = router;
}
start();
