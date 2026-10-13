import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

/**
 * Playwright global setup for the Benchflow browser suite.
 *
 * The configured `webServer` runs `npm start` with
 * `BENCHFLOW_DB_PATH=.tmp/e2e.sqlite`, and the API seeds the workshop whenever
 * that file is absent. Removing the file here (and again as teardown, so a
 * finished run leaves no database behind) therefore guarantees every run
 * starts from the same deterministic seed no matter whether Playwright boots
 * the server before or after this setup. Only `.tmp/` is touched: a
 * developer's default Benchflow database is never deleted.
 */
export const E2E_DATABASE_FILE = '.tmp/e2e.sqlite';

function resetE2eDatabase(): void {
  const databaseFile = path.resolve(process.cwd(), E2E_DATABASE_FILE);
  mkdirSync(path.dirname(databaseFile), { recursive: true });
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    rmSync(`${databaseFile}${suffix}`, { force: true });
  }
}

export default function globalSetup(): () => void {
  resetE2eDatabase();
  return resetE2eDatabase;
}
