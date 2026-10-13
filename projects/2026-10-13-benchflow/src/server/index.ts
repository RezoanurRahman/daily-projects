/**
 * Benchflow process entrypoint.
 *
 * Starts the Hapi server created by `createServer` on `PORT` (default 4173)
 * bound to 0.0.0.0, and closes the SQLite handle on SIGINT/SIGTERM so the
 * database file is left in a clean state.
 */
import { createServer, DEFAULT_HOST, DEFAULT_PORT, getAppState } from './app';

function readPort(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_PORT;
  }
  const parsed = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    console.warn(`[benchflow] invalid PORT "${raw}", falling back to ${DEFAULT_PORT}`);
    return DEFAULT_PORT;
  }
  return parsed;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const port = readPort(process.env.PORT);
  const host = process.env.HOST?.trim() || DEFAULT_HOST;
  const server = await createServer({ port, host });
  const { db } = getAppState(server);

  try {
    await server.start();
  } catch (error) {
    console.error(`[benchflow] failed to start on ${host}:${port}: ${describe(error)}`);
    db.close();
    process.exitCode = 1;
    return;
  }

  console.log(`[benchflow] listening on http://${host}:${port} (storage: sqlite)`);

  let closing = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (closing) return;
    closing = true;
    console.log(`[benchflow] ${signal} received, shutting down`);
    try {
      await server.stop({ timeout: 5000 });
    } catch (error) {
      console.error(`[benchflow] error while stopping the server: ${describe(error)}`);
    }
    try {
      db.close();
    } catch (error) {
      console.error(`[benchflow] error while closing the database: ${describe(error)}`);
    }
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void main().catch((error: unknown) => {
  console.error(`[benchflow] fatal error: ${describe(error)}`);
  process.exitCode = 1;
});
