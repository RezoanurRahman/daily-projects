/**
 * Inkline production server entry point.
 *
 * Environment:
 * - `PORT`             HTTP port (default 4173, matching the Vite dev proxy).
 * - `INKLINE_DB_FILE`  SQLite file (default `.data/inkline.sqlite`).
 *
 * Compiled to `dist/server/server/server.js` and started with `npm start`;
 * SIGINT/SIGTERM close the HTTP server and the database cleanly.
 */
import http from 'node:http';

import { createApp } from './app.js';
import { createDatabase } from './database.js';

export const DEFAULT_PORT = 4173;
export const DEFAULT_DB_FILE = '.data/inkline.sqlite';

/** Parses `PORT`, falling back to {@link DEFAULT_PORT} when unset/blank. */
export function resolvePort(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return DEFAULT_PORT;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535 (received "${value}")`);
  }
  return port;
}

/** Parses `INKLINE_DB_FILE`, falling back to {@link DEFAULT_DB_FILE} when unset/blank. */
export function resolveDatabaseFile(value: string | undefined): string {
  const file = value?.trim();
  return file === undefined || file.length === 0 ? DEFAULT_DB_FILE : file;
}

function main(): void {
  const port = resolvePort(process.env.PORT);
  const databaseFile = resolveDatabaseFile(process.env.INKLINE_DB_FILE);
  const database = createDatabase(databaseFile);
  const app = createApp(database);
  const requestListener = app.callback();
  const server = http.createServer((request, response) => {
    void requestListener(request, response);
  });

  let shuttingDown = false;

  const closeDatabase = (): void => {
    try {
      database.close();
    } catch (error: unknown) {
      console.error('[inkline] failed to close the database:', error);
    }
  };

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[inkline] received ${signal}; shutting down`);

    server.close((error?: Error) => {
      if (error) {
        console.error('[inkline] error while closing the HTTP server:', error);
      }
      closeDatabase();
      process.exit(error ? 1 : 0);
    });
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    const forceExit = setTimeout(() => {
      console.error('[inkline] shutdown timed out; forcing exit');
      closeDatabase();
      process.exit(1);
    }, 5000);
    forceExit.unref();
  };

  server.on('error', (error: Error) => {
    console.error('[inkline] HTTP server error:', error);
    closeDatabase();
    process.exitCode = 1;
  });

  server.listen(port, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address !== null ? address.port : port;
    console.log(
      `[inkline] Inkline is listening on http://127.0.0.1:${actualPort} (storage: ${databaseFile})`,
    );
  });

  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
  for (const signal of signals) {
    process.once(signal, () => shutdown(signal));
  }
}

try {
  main();
} catch (error: unknown) {
  console.error('[inkline] failed to start:', error);
  process.exit(1);
}
