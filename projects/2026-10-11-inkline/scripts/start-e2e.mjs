#!/usr/bin/env node
/**
 * Boots the compiled Inkline server for end-to-end tests.
 *
 * - Deletes `.tmp/inkline-e2e.sqlite` (plus WAL/journal siblings) so every run starts
 *   from a freshly seeded database.
 * - Spawns `dist/server/server/server.js` with `INKLINE_DB_FILE` and `PORT` set.
 * - Runs cross-platform (no shell built-ins) and forwards SIGINT/SIGTERM to the child.
 *
 * Usage: npm run start:e2e   (requires `npm run build` first)
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const serverEntry = path.join(repoRoot, 'dist', 'server', 'server', 'server.js');
const dbFile = path.posix.join('.tmp', 'inkline-e2e.sqlite');
const dbFileAbsolute = path.join(repoRoot, dbFile);
const port = process.env.PORT ?? '4173';

if (!existsSync(serverEntry)) {
  console.error(
    `[start:e2e] Missing ${path.relative(repoRoot, serverEntry)}. Run "npm run build" before "npm run test:e2e".`,
  );
  process.exit(1);
}

await mkdir(path.dirname(dbFileAbsolute), { recursive: true });
for (const suffix of ['', '-journal', '-wal', '-shm']) {
  await rm(`${dbFileAbsolute}${suffix}`, { force: true });
}

const child = spawn(process.execPath, [serverEntry], {
  cwd: repoRoot,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: port,
    INKLINE_DB_FILE: dbFile,
    INKLINE_SEED: '1',
  },
  stdio: 'inherit',
});

let shuttingDown = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    shuttingDown = true;
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on('error', (error) => {
  console.error('[start:e2e] Failed to spawn the Inkline server:', error);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal && !shuttingDown) {
    console.error(`[start:e2e] Inkline server exited with signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 0);
});
