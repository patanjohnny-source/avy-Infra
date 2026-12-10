
// Hostinger-compatible Express startup bridge
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

import('./server.ts').catch((error) => {
  console.error('[AVY Infra] Server startup failed:', error);
  process.exit(1);
});
