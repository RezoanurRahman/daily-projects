# Inkline

Inkline is a durable print-studio production desk for a small shop. One studio manager tracks
clients, print jobs, presses, press bookings, paper/ink stock and material reservations in one
workspace, and every accepted mutation is appended to an activity ledger, so a job's history can be
reconstructed weeks later.

Two rules are the heart of the product:

- **Conflict-aware press scheduling** - no two overlapping active bookings for the same press, and
  none for the same job. Intervals are half-open `[startsAt, endsAt)`, so touching boundaries are
  legal.
- **Inventory-safe reservations** - a reservation is accepted only inside a transaction that proves
  `sum(active reservations) + requested <= onHand`, so availability can never go negative.

Everything runs locally: one Node process serves the Vue client and the Koa JSON API, and all state
lives in one SQLite file. There are no external services, no telemetry and no outbound network calls.

## Workflows

The client has four views plus a download, all fed by the live API - no fixture screens or
placeholder controls.

- **Overview** - dashboard and analytics: totals, jobs by status and process, delivery quality, press
  utilisation against an eight-hour day, jobs due within seven days, upcoming bookings, low-stock
  materials and recent activity.
- **Production** - the job queue joined with client names, with search, status filter and sorting.
  The New job dialog picks a client from `GET /api/clients`; the detail panel edits title, process,
  quantity, due date and notes, advances the job one legal status at a time and shows its bookings,
  reservations and audit trail.
- **Press schedule** - the press fleet and every booking. The New press booking dialog sends job,
  press and window (`datetime-local` converted to a UTC ISO instant); an overlap is rejected with
  `BOOKING_CONFLICT` and the dialog keeps the message and the typed window. Active bookings can be
  cancelled after a confirmation dialog.
- **Materials** - stock lines with computed on-hand/reserved/available and a low-stock signal, an Add
  material dialog, and a reserve form that files a transactional reservation against a job.
  Reservations are released from the job detail panel; both stock actions write ledger entries.
- **CSV export** - `GET /api/export/jobs.csv`, linked from the Overview and Production toolbars,
  downloads one row per job with its joined press names.

The status vocabulary is
`draft -> quoted -> scheduled -> in_progress -> quality_check -> ready -> delivered`, with documented
backward edges and a terminal `cancelled`. Transitions and every domain conflict are decided by the
server, never by the UI.

## Quickstart

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4173>. The order matters: `npm start` runs the compiled server
(`dist/server/server/server.js`), which serves the built client from `dist/client`. The API is under
`/api` on the same origin; a smoke check is `curl -s http://127.0.0.1:4173/api/health`.

The install command used by CI and a fresh checkout is:

```sh
npm ci && npx playwright install --with-deps chromium
```

The extra Playwright step only downloads the Chromium build used by the end-to-end tests.

## Development commands

| Command                    | What it does                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `npm run dev`              | Runs the Koa API (`tsx watch`, `:4173`) and the Vite client (`:5173`) together.           |
| `npm run dev:server`       | Koa API only, via `tsx watch`.                                                            |
| `npm run dev:client`       | Vite dev server only, proxying `/api` to `:4173`.                                         |
| `npm run build`            | Vite build to `dist/client`, then `tsc` server build to `dist/server`.                    |
| `npm run build:client`     | Vite production build only.                                                               |
| `npm run build:server`     | `tsc -p tsconfig.server.json` only.                                                       |
| `npm start`                | Runs the compiled server: `node dist/server/server/server.js`.                            |
| `npm run start:e2e`        | Boots the compiled server for Playwright against a throwaway database (build first).      |
| `npm run lint`             | ESLint over TypeScript, Vue SFCs, configs and scripts.                                    |
| `npm run format`           | Prettier write over sources, docs, configs and workflows.                                 |
| `npm run format:check`     | Prettier check (no writes).                                                               |
| `npm run typecheck`        | `vue-tsc` for the client/tests plus `tsc --noEmit` for the server build.                  |
| `npm run test:unit`        | Vitest `unit` project: `tests/unit/**` and co-located `src/**` tests.                     |
| `npm run test:integration` | Vitest `integration` project: `tests/integration/**` plus co-located server/shared tests. |
| `npm run test:e2e`         | Playwright Chromium against `npm run start:e2e` on `:4173`.                               |

The exact quality gates run by CI are:

```sh
npm ci && npx playwright install --with-deps chromium
npm run lint && npm run format:check
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run test:e2e
npm start   # then poll http://127.0.0.1:4173/api/health
```

In development open <http://127.0.0.1:5173>; Vite proxies `/api` to the Koa dev server on `:4173`.

## Data, seed and reset

- The database defaults to `.data/inkline.sqlite`; `INKLINE_DB_FILE` overrides the path, resolved
  relative to the process working directory, and `PORT` overrides `4173`.
- On boot the server creates parent directories, applies idempotent migrations and seeds the demo
  desk only when every core table is empty, tracking applied migrations in the `user_version` SQLite
  pragma. Re-running never duplicates rows and reopening the file keeps all data. The server reads
  only `PORT` and `INKLINE_DB_FILE`: no environment switch skips or forces seeding.
- The deterministic seed uses fixed dates around 2026-10-11: **4 clients, 6 jobs** (one each in
  `draft`, `quoted`, `scheduled`, `in_progress`, `quality_check`, `ready`), **3 presses, 6
  materials**, 4 active + 1 cancelled + 1 completed booking, 5 reservations (4 active) and 26
  activity rows. Press 1 `Verde SP-20` holds an active booking
  `2026-10-12T09:00:00.000Z`-`2026-10-12T11:00:00.000Z` (the conflict window), and material 3 has
  300 on hand with 260 actively reserved: 40 available against a reorder point of 150.
- To reset, stop the server, delete the file and its `-wal`/`-shm` siblings
  (`rm -f .data/inkline.sqlite*`) and start again; the next boot recreates and reseeds it.
- `npm run test:e2e` never touches `.data`: `npm run start:e2e` deletes `.tmp/inkline-e2e.sqlite*`,
  boots the compiled server with `INKLINE_DB_FILE` pointed at it and does not reuse a running server.

## API overview

Every JSON response uses the shared envelope: success `{ "ok": true, "data": ... }`, failure
`{ "ok": false, "error": { "code", "message", "details?" } }`. Resources are never returned bare, and
the two `DELETE` routes answer `204` with an empty body.

| Route                                                                                                     | Purpose                                                       |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET /api/health`                                                                                         | Liveness: `{ status: "ok", storage: "sqlite" }`.              |
| `GET /api/dashboard` · `GET /api/analytics`                                                               | Overview aggregates and press/stock analytics.                |
| `GET /api/activity?limit=`                                                                                | Recent audit events (default 50, capped at 200).              |
| `GET /api/clients?q=` · `POST /api/clients` · `PATCH /api/clients/:id`                                    | Client records used by job creation.                          |
| `GET /api/jobs?status=&process=&clientId=&q=&dueAfter=&dueBefore=` · `POST /api/jobs`                     | Filtered job queue and job creation (server-assigned code).   |
| `GET /api/jobs/:id` · `PATCH /api/jobs/:id` · `POST /api/jobs/:id/status`                                 | Job detail with ledger, editable fields, audited transitions. |
| `GET /api/presses`                                                                                        | Press fleet (read-only).                                      |
| `GET /api/bookings?pressId=&jobId=&status=&from=&to=` · `POST /api/bookings` · `DELETE /api/bookings/:id` | Conflict-aware booking and soft cancel.                       |
| `GET /api/materials` · `POST /api/materials`                                                              | Stock lines with computed availability and material creation. |
| `POST /api/jobs/:id/reservations` · `DELETE /api/reservations/:id`                                        | Reserve stock for a job and release it again.                 |
| `GET /api/export/jobs.csv`                                                                                | Raw `text/csv` download (the one non-enveloped response).     |

Failures use stable codes: `INVALID_INPUT` (400), `NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405),
`PAYLOAD_TOO_LARGE` (413), `DUPLICATE`, `INVALID_TRANSITION`, `BOOKING_CONFLICT` and
`INSUFFICIENT_STOCK` (409), and `DATABASE_ERROR` (500). Unknown `/api/*` routes answer with the same
envelope and JSON bodies are limited to 32kb. `SPEC.md` documents fields, validation limits, table
constraints, transitions and scheduling/stock rules.

## Architecture

```text
index.html               Vite entry document -> src/client/main.ts
src/client/              Vue 3 + <script setup lang="ts"> workspace
  main.ts                mounts #app
  App.vue                four views, dialogs, keyboard/focus handling, state
  api.ts                 typed fetch layer plus date/number formatting
  styles.css             responsive layout, theming, reduced motion
src/server/              Koa 3 JSON API
  server.ts              process entry: PORT / INKLINE_DB_FILE, listen, shutdown
  app.ts                 createApp(): error envelope, body limit, router, static client
  routes.ts              /api routes, boundary validation, CSV rendering
  domain.ts              pure rules: transitions, intervals, validation, stock
  database.ts            SQLite schema, seed, typed queries, transactions
src/shared/contracts.ts  request/response types shared by client and server
tests/unit/              pure rules and database behaviour (Vitest)
tests/integration/       HTTP contract over a real server and temp SQLite (Vitest)
tests/e2e/               Playwright Chromium specs against the production build
scripts/start-e2e.mjs    E2E launcher (throwaway DB, signal forwarding)
```

- **One process in production.** `npm start` runs `dist/server/server/server.js`; the Koa app serves
  `dist/client` and falls back to its `index.html` for non-`/api` GET requests, which never shadows
  the API.
- **Relative fetch and the Vite proxy.** `src/client/api.ts` always calls `fetch('/api/...')`. In
  development Vite proxies `/api` to `http://127.0.0.1:4173`; in production client and API share an
  origin, so no API URL is baked into the bundle.
- **Two TypeScript programs.** `tsconfig.json` typechecks the client, tests and configs with bundler
  resolution; `tsconfig.server.json` compiles `src/server` + `src/shared` with NodeNext, which is why
  relative server/shared imports carry explicit `.js` extensions and why the entry lands at
  `dist/server/server/server.js`.
- **SQLite is the only store.** `better-sqlite3` runs synchronously with WAL, foreign keys on and
  `BEGIN IMMEDIATE` transactions around every write decision, so conflict and stock checks cannot
  race a concurrent write. Availability is derived from active reservations, never cached.

## Testing

- `npm run test:unit` (Vitest `unit` project, jsdom) covers the transition graph edge by edge,
  half-open interval overlap, validation helpers, deterministic seeding, filters, booking conflicts,
  stock arithmetic, lifecycle mutations, dashboard/analytics aggregation and close/reopen persistence.
- `npm run test:integration` boots the real Koa app on an ephemeral port over a temporary SQLite file
  and asserts the wire contract: envelopes, `404`/`405`/`413` handling, every resource's happy path,
  boundary validation, illegal transitions, `BOOKING_CONFLICT`, `INSUFFICIENT_STOCK`, CSV escaping and
  records surviving a reopen of the same file.
- `npm run test:e2e` drives the production build in Chromium: job creation and status transitions,
  reserve/release rounds that return stock to baseline, an over-availability reservation that leaves
  stock untouched, the seeded `Verde SP-20` conflict surfaced in the booking dialog, and a 390x844
  viewport pass with no horizontal overflow.

## Limitations

- Single trusted operator: no authentication, roles or per-user identity; activity rows carry an
  actor name but nothing verifies it.
- No URL router: the four views switch in place, so a deep link always opens the Overview. Reads are
  unpaginated and the UI filters/sorts the fetched job list client-side.
- Presses are read-only through the API and UI. Clients can be created/updated through the API but
  not from the UI. Jobs, clients, presses and materials cannot be deleted, reservations cannot be
  consumed, and booking completion is not implemented - the schema supports more than the write API.
- Bookings cannot be rescheduled or edited; cancel and rebook. Job cancellation and backward
  transitions are enforced by the API but not exposed as UI controls.
- Conflict detection is exact-interval only - no setup/cleanup padding, operator availability or
  press-speed modelling.
- SQLite is a single writer and the synchronous driver blocks the event loop during transactions,
  which is fine at desk scale.
- No file uploads, artwork previews, email, invoicing or payments; the UI is English-only and stores
  UTC.

## Conventions

Commit messages and release notes follow [Conventional Commits](https://www.conventionalcommits.org/):
`type(optional-scope): short description`, for example
`feat(schedule): reject overlapping bookings for the same press` or
`docs: align product specification with implemented API`.

Inkline uses no external services: no hosted database, queue, object store, auth provider, CDN or
analytics. The only outbound download is the Chromium build fetched by `npx playwright install`.

## License

MIT - see `LICENSE`.
