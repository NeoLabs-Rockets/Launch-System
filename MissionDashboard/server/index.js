import os from 'node:os';
import { config } from './config.js';
import { createApp } from './app.js';

// One bad upstream answer must not take down a tool people launch rockets with.
process.on('uncaughtException', error => console.error('[uncaughtException]', error));
process.on('unhandledRejection', error => console.error('[unhandledRejection]', error));

const { app, close } = createApp(config);
const server = app.listen(config.port, '0.0.0.0', () => {
  const lan = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal);
  console.log(`\n  NeoLabs Launch\n  Local:   http://localhost:${config.port}`);
  if (lan) console.log(`  Network: http://${lan.address}:${config.port}  ← open this on your phone`);
  console.log();
});

server.on('error', error => {
  if (error.code !== 'EADDRINUSE') return console.error('[server error]', error);
  console.error(`[fatal] Port ${config.port} is already in use. Is NeoLabs Launch already running?`);
  process.exit(1);
});

let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[shutdown] ${signal} received`);
  // Ends the open event streams too. They would keep server.close() waiting.
  close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
