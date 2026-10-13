# Benchflow

Benchflow is a local-first operations desk for a makerspace: certified members, conflict-aware
machine bookings, maintenance blackouts, material reservations, an append-only audit trail, and
utilization analytics. It is a Preact 10 + Vite 7 single-page client on a Hapi 21 server with a
SQLite database accessed through `better-sqlite3`, written end to end in TypeScript.

The complete product and API contract lives in [SPEC.md](./SPEC.md).

## Quick start

Three commands from a fresh clone:

```bash
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:4173>. The server seeds a deterministic demo dataset the first time it
starts, so the dashboard has members, machines, bookings, and a low-stock material immediately.

Requirements: Node.js **22.12 or newer** (24 LTS recommended, which is what CI uses) and npm 10+.
Playwright's browser is only needed for end-to-end tests: `npx playwright install --with-deps chromium`.

## Configuration

| Variable             | Default                 | Notes                                                                                                                                                                                                          |
| -------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BENCHFLOW_DB_PATH`  | `data/benchflow.sqlite` | SQLite file, resolved against the working directory. Parent directories are created automatically. Point it at a scratch file to experiment safely, for example `BENCHFLOW_DB_PATH=.tmp/dev.sqlite npm start`. |
| `BENCHFLOW_RESET_DB` | unset                   | Set to `1` to delete the database (plus `-wal`/`-shm` siblings) before migrating and seeding. Used by the e2e suite.                                                                                           |
| `PORT`               | `4173`                  | HTTP port for the API and the production client bundle.                                                                                                                                                        |
| `HOST`               | `127.0.0.1`             | Bind address; leave the default unless you intend to expose the app on a network.                                                                                                                              |

The database is a single file, so a backup is a file copy — stop the server first, or use
`sqlite3 data/benchflow.sqlite ".backup backup.sqlite"` while it runs.

## Commands

| Command                    | What it does                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev`              | Vite dev server on <http://127.0.0.1:5173>, proxying `/api` to `http://127.0.0.1:4173` |
| `npm run dev:server`       | Build the server and run it, so `/api` is available while developing                   |
| `npm run build`            | Compile the server to `dist/server` and bundle the client to `dist/client`             |
| `npm start`                | Run `node dist/server/index.js` (requires `npm run build` first)                       |
| `npm run lint`             | ESLint 10 flat config over `src`, `tests`, and config files                            |
| `npm run format:check`     | Prettier check for every tracked file                                                  |
| `npm run typecheck`        | `tsc --noEmit` for client, shared contracts, and tests                                 |
| `npm test`                 | Vitest: all unit and integration tests                                                 |
| `npm run test:unit`        | Vitest over `tests/unit`                                                               |
| `npm run test:integration` | Vitest over `tests/integration` (real server + real SQLite file)                       |
| `npm run test:e2e`         | Playwright chromium against the built app on port 4173                                 |

## Architecture

```
src/
  client/            Preact SPA (hash routes, mounts into #app, index.html entry /src/client/main.tsx)
  server/            Hapi 21 app: routes, domain services, SQLite schema, seed, static hosting
  shared/contracts.ts  Types, literal unions, Zod schemas, and input types shared by both sides
tests/
  unit/              Pure logic and contract tests (Vitest, node environment)
  integration/       API + SQLite tests against a temporary database
  e2e/               Playwright specs and global setup
dist/
  client/            Static bundle served by @hapi/inert
  server/            CommonJS build (node dist/server/index.js)
```

- **Request flow.** The client calls `/api/*`; in development Vite proxies those calls to the Hapi
  server on 4173, and in production Hapi serves both `/api/*` and the static bundle from
  `dist/client`.
- **Module system.** `package.json` intentionally does not set `"type": "module"`: the server
  compiles to CommonJS (`tsconfig.server.json`, `module: CommonJS`, output `dist/server`), while the
  client and tests are bundled by Vite/Vitest and written with ESM syntax.
- **Shared contracts.** Everything shared lives in `src/shared/contracts.ts`. Interfaces use the
  literal unions (`MemberRole`, `MemberStatus`, `MachineStatus`, `BookingStatus`, …), and the Zod
  schemas validate every request body. The exported `CreateMemberInput`, `CreateBookingInput`,
  `TransitionBookingInput`, `MaintenanceInput`, and `MaterialAdjustmentInput` types are `z.input`
  types, so fields with defaults (`role`, `certificationIds`, `materials`) may be omitted by
  callers; parsing fills them in.
- **Persistence.** SQLite in WAL mode with foreign keys enabled; every mutation runs inside a
  transaction and appends exactly one `activity_log` row. Material reservations are derived from
  non-terminal bookings (`available = onHand − reserved`), and money is stored as integer cents.
- **Seed.** When the database has no members the server inserts the deterministic dataset described
  in SPEC.md (fixed ids such as `mem-ada`, `m-3dprinter-a1`, `mat-acrylic`) with timestamps
  relative to startup.

## API notes

All endpoints live under `/api` and speak JSON. The health endpoint
`http://127.0.0.1:4173/api/health` is the smoke URL used by CI:

```bash
curl -s http://127.0.0.1:4173/api/health
# {"status":"ok","version":"0.1.0",...}
```

Failures always use one envelope — `{ "error": { "code", "message", "details" } }` — with codes such
as `VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`, `INVALID_TRANSITION`, `INSUFFICIENT_STOCK`,
`CERTIFICATION_REQUIRED`, and `INVALID_ADJUSTMENT`. `GET /api/export` returns a JSON audit bundle
and `GET /api/export/activity.csv` returns the activity ledger as CSV. See SPEC.md sections 7 and 8
for the full endpoint and error tables.

## Testing

- Unit and integration tests run in Node via Vitest (`tests/**/*.test.ts`, `globals: false`).
  Integration tests boot the real Hapi server against a temporary `.tmp/*.sqlite` file and verify
  persistence, transactionality, and error handling rather than rendering.
- End-to-end tests are Playwright specs (`tests/e2e/**/*.spec.ts` — note the `.spec.ts` suffix, so
  Vitest never collects them). `playwright.config.ts` starts `npm start` on port 4173 with
  `BENCHFLOW_DB_PATH=.tmp/e2e.sqlite` and `BENCHFLOW_RESET_DB=1`, and `reuseExistingServer: false`
  guarantees a clean server per run.
- `tests/e2e/global-setup.ts` runs **after** Playwright has started the web server (that is how
  Playwright orders `webServer` and `globalSetup`), so it waits for `/api/health` and sanity-checks
  the seed instead of deleting the database file.

## License

MIT — see [LICENSE](./LICENSE).
