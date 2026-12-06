import { installTransport } from './client-detail-transport.mjs';
installTransport();
async function start() {
  await import('../../src/main.ts');
  const { default: router } = await import('../../src/router/index.ts');
  window.__clientLab.router = router;
}
start();
