import type { Server } from 'node:http';

import { createApp } from './api.js';

const DEFAULT_PORT = 3000;
const HOST = '0.0.0.0';

export function startServer(port: number = resolvePort()): Server {
  const app = createApp();
  const server = app.listen(port, HOST, () => {
    console.log(`[leafline] listening on http://${HOST}:${port}`);
  });
  return server;
}

function resolvePort(): number {
  const raw = process.env.PORT;
  if (!raw) {
    return DEFAULT_PORT;
  }
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return DEFAULT_PORT;
  }
  return port;
}

function isDirectRun(): boolean {
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    return true;
  }
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return /(?:^|[\\/])server[\\/]index\.(?:c|m)?(?:ts|js)$/.test(entry);
}

if (isDirectRun()) {
  startServer();
}
