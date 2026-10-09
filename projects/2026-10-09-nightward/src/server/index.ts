/**
 * Nightward server entry point.
 *
 * Opens the durable SQLite database (resetting it first when
 * `NIGHTWARD_RESET_DB=1`), builds the Express app, serves the compiled SolidJS
 * client from `dist/client` (resolved next to the compiled server file) with a
 * non-API `index.html` fallback, and listens on `PORT` (default 4173). SIGINT
 * and SIGTERM close the HTTP server, then the database, before exiting.
 */

import path from 'node:path';
import { createApp } from './app.js';
import { createDatabase } from './db.js';

const DEFAULT_PORT = 4173;
const SHUTDOWN_GRACE_MS = 5_000;

/** `PORT` defaults to 4173 and ignores values that are not usable ports. */
function resolvePort(): number {
  const raw = process.env.PORT;
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_PORT;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

/** `dist/client` relative to the compiled `dist/server/index.js`. */
function resolveClientDir(): string {
  return path.resolve(__dirname, '..', 'client');
}

function main(): void {
  const database = createDatabase();
  const app = createApp(database, { clientDir: resolveClientDir() });
  const port = resolvePort();

  const server = app.listen(port, () => {
    console.log(
      `Nightward is listening on http://127.0.0.1:${port} (storage: ${database.filename}).`,
    );
  });

  server.on('error', (error) => {
    console.error('Nightward could not start:', error);
    database.close();
    process.exit(1);
  });

  let shuttingDown = false;

  function shutdown(signal: NodeJS.Signals): void {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Nightward received ${signal}; closing the server and the database.`);

    const forceExit = setTimeout(() => {
      database.close();
      process.exit(0);
    }, SHUTDOWN_GRACE_MS);
    forceExit.unref();

    server.close(() => {
      clearTimeout(forceExit);
      database.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
