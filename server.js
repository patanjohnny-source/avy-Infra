// Entry bridge for deployment platforms configured with Entry file: server.js
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}
await import('./server.ts');
