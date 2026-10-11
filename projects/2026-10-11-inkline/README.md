# Inkline

Inkline is a durable print-studio production desk for a small studio manager. It tracks clients,
print jobs, presses, press bookings, materials and material reservations, and it writes every
meaningful change to an activity ledger so a job's history can always be reconstructed.

Two behaviours are the heart of the product:

- **Conflict-aware press scheduling** - a press can never hold two overlapping bookings; adjacent
  bookings (one ends exactly when the next starts) are allowed.
- **Inventory-safe reservations** - a reservation is only accepted when the requested quantity fits
  the material's availability, so availability can never go negative.

Everything runs locally: the Vue client and the Koa API are served by one Node process on one port,
and all state lives in a single SQLite file. There are no external services, no telemetry and no
network calls to third parties.

## Quickstart

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4173>. That URL serves the production build of the desk (the Vue client served
by the Koa server) and the JSON API under `/api`.

The install command used by CI and by a fresh checkout is:

```sh
npm ci && npx playwright install --with-deps chromium
```

The extra Playwright step only downloads the Chromium browser used by the end-to-end tests; the app
itself needs nothing else.

## Commands

| Command                    | What it does                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `npm run dev`              | Runs the Koa dev API (`:4173`) and the Vite dev server (`:5173`) together.                                     |
| `npm run dev:server`       | Koa API only, via `tsx watch`, proxied by Vite as `/api`.                                                      |
| `npm run dev:client`       | Vite dev server only (expects the API on `:4173`).                                                             |
| `npm run build`            | Builds the client to `dist/client` and compiles the server to `dist/server`.                                   |
| `npm run build:client`     | Vite production build only.                                                                                    |
| `npm run build:server`     | `tsc -p tsconfig.server.json` only.                                                                            |
| `npm start`                | Runs the compiled server: `node dist/server/server/server.js`.                                                 |
| `npm run lint`             | ESLint over TypeScript, Vue SFCs, configs and scripts.                                                         |
| `npm run format`           | Prettier write over project sources, docs, configs and workflows.                                              |
| `npm run format:check`     | Prettier check (no writes).                                                                                    |
| `npm run typecheck`        | `vue-tsc` for the app/lint project plus `tsc --noEmit` for the server build.                                   |
| `npm run test:unit`        | Vitest `unit` project (jsdom): `tests/unit/**` plus co-located `src/**` tests.                                 |
| `npm run test:integration` | Vitest `integration` project (node): `tests/integration/**` plus co-located `server/**` and `shared/**` tests. |
| `npm run test:e2e`         | Playwright (Chromium) against a fresh production build on `:4173`.                                             |
| `npm run start:e2e`        | Boots the compiled server for Playwright with a throwaway SQLite database.                                     |

The exact quality gates run by CI are:

```sh
npm run lint && npm run format:check
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run test:e2e
npm start   # then poll http://127.0.0.1:4173/api/health
```

In development, open <http://127.0.0.1:5173>; Vite proxies `/api` to the Koa dev server on
`http://127.0.0.1:4173`, which is the same port the production server uses.

## Data and resetting

- The database lives in `.data/inkline.sqlite` (SQLite, WAL mode).
- `INKLINE_DB_FILE` overrides the path; it is resolved relative to the working directory.
- On boot the server creates the schema if needed, then seeds a small starter dataset when the
  database is empty (three clients, three presses, three materials and three jobs with one booking
  and one reservation). Set `INKLINE_SEED=0` to start empty instead.
- Data survives restarts: stop the server, start it again, and the same file is reused.
- To reset, stop the server and delete the database file (plus any `-wal`/`-shm` siblings):
  `rm -f .data/inkline.sqlite*` on macOS/Linux, `del .data\inkline.sqlite*` on Windows. The next
  start recreates and reseeds it.
- `npm run test:e2e` never touches your desk data: `scripts/start-e2e.mjs` deletes
  `.tmp/inkline-e2e.sqlite` and points the server at that file for every run.

## API overview

All API routes are JSON under `/api`; errors always use the same envelope:

```json
{ "error": { "code": "PRESS_BOOKING_CONFLICT", "message": "Press is already booked 09:00-12:00" } }
```

| Method + path                                                | Purpose                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| `GET /api/health`                                            | Liveness + database probe used by CI.                   |
| `GET /api/dashboard`                                         | Desk summary: job counts, upcoming bookings, low stock. |
| `GET/POST /api/clients`, `GET/PATCH/DELETE /api/clients/:id` | Client records.                                         |
| `GET/POST /api/jobs`, `GET/PATCH/DELETE /api/jobs/:id`       | Print jobs and their quotes.                            |
| `POST /api/jobs/:id/transitions`                             | Audited job status change (`{ "to": "approved" }`).     |
| `GET /api/jobs/:id/activity`                                 | Per-job activity ledger.                                |
| `GET/POST /api/presses`, `GET/PATCH /api/presses/:id`        | Press fleet.                                            |
| `GET/POST /api/bookings`, `PATCH/DELETE /api/bookings/:id`   | Conflict-aware press bookings.                          |
| `GET/POST /api/materials`, `PATCH /api/materials/:id`        | Materials with availability.                            |
| `GET/POST /api/reservations`                                 | Inventory-safe reservations.                            |
| `POST /api/reservations/:id/consume`                         | Consume a reservation into stock.                       |
| `POST /api/reservations/:id/release`                         | Release a reservation back to availability.             |
| `GET /api/activity`                                          | Append-only studio activity feed.                       |

Status codes: `200`/`201` success, `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409` for domain
conflicts (`PRESS_BOOKING_CONFLICT`, `INSUFFICIENT_STOCK`, `JOB_STATUS_TRANSITION_INVALID`, ...),
`500 INTERNAL_ERROR`. `SPEC.md` documents every field, rule and error code.

Quick smoke check once the server is running:

```sh
curl -s http://127.0.0.1:4173/api/health
curl -s http://127.0.0.1:4173/api/dashboard
```

## Architecture

```text
index.html            Vite entry document -> /src/client/main.ts
src/client/           Vue 3 + <script setup lang="ts"> application
  main.ts             creates the app and router, mounts #app
  App.vue             shell (nav, router view, global status region)
  views/ components/  desk screens and reusable widgets
shared/               types + pure domain helpers shared by client and server
server/               Koa 3 API, routers, validation and SQLite storage
  server.ts           process entry: reads env, creates the app, listens, seeds
  app.ts              createApp(options) factory used by tests and server.ts
  db.ts               storage, migrations, transactions, seed data
tests/unit/           Vitest jsdom project
tests/integration/    Vitest node project (createApp + supertest + temp SQLite)
tests/e2e/            Playwright Chromium specs against the production build
scripts/start-e2e.mjs e2e server launcher (fresh DB, signal forwarding)
```

Key decisions that every file must follow:

- **One port in production.** `npm start` runs `dist/server/server/server.js`; the Koa app serves
  `dist/client` statically and falls back to `dist/client/index.html` for non-`/api` GET routes so
  client-side routes such as `/jobs/12` deep-link correctly.
- **ESM everywhere.** `package.json` sets `"type": "module"`. Server and shared TypeScript compile
  with `module: NodeNext`, so **relative imports inside `server/**` and `shared/**` must use explicit
  `.js` extensions** (for example `import { listJobs } from './jobs.js'`). `tsc` enforces this.
- **Two TypeScript programs.** `tsconfig.json` typechecks the client, tests and configs with
  `moduleResolution: bundler` and the `@` (→ `src/client`) and `@shared` (→ `shared`) aliases, which
  mirror `vite.config.ts`. `tsconfig.server.json` builds `server/**` + `shared/**` into
  `dist/server/`, so the entry lands at `dist/server/server/server.js`.
- **Client talks to the API over relative `fetch('/api/...')`.** The Vite dev server proxies `/api`
  to `:4173`; in production the client is served by the same origin as the API, so no URL is baked in.
- **SQLite is the only store.** `better-sqlite3` with WAL journaling, foreign keys on, and
  `BEGIN IMMEDIATE` transactions around every scheduling and stock decision.

Environment variables: `PORT` (default `4173`), `HOST` (default `127.0.0.1`), `INKLINE_DB_FILE`
(default `.data/inkline.sqlite`), `INKLINE_SEED` (`1`/`0`, default `1`).

## No external services

Inkline runs fully offline. There are no hosted databases, queues, object stores, auth providers or
analytics. The only network calls the app makes are browser requests to its own origin, and the only
external download is the Chromium build that `npx playwright install` fetches for tests.

## Release notes (Conventional Commits)

Commit messages and release notes follow [Conventional Commits](https://www.conventionalcommits.org/):
`type(optional-scope): short description`. The feature highlights of the desk read as:

```text
feat(schedule): reject overlapping bookings for the same press
feat(inventory): reserve materials against availability in one transaction
feat(jobs): enforce an auditable status transition graph
feat(activity): append an immutable ledger entry for every mutation
chore(ci): run lint, format, typecheck, unit, integration, build and e2e gates
```

## License

MIT - see `LICENSE`.
