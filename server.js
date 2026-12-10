// Hostinger Node.js entry point. Register tsx so TypeScript server modules and
// their .ts imports are handled consistently on the production Node runtime.
import { register } from 'tsx/esm/api';
register();

import('./server.ts').catch((error) => {
  console.error('[AVY Infra] Server startup failed:', error);
  process.exit(1);
});
