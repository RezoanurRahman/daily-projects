# Nightward

Nightward is a durable observing planner for **small astronomy clubs**. It connects dark-sky session
planning, conflict-aware target assignments, observation logging with an auditable activity trail,
and computed dashboard/analytics insights in one calm local workspace backed by SQLite.

The acceptance contract lives in [SPEC.md](SPEC.md).

## Quick start (three commands)

Requires **Node.js 22.12 or newer** (CI runs Node 22) and a POSIX-style shell.

```sh
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:4173>. The API health check is
<http://127.0.0.1:4173/api/health> and answers `{"status":"ok","storage":"sqlite"}`.

## What you can do

- **Dashboard and insights** — upcoming sessions with completion percentages, library and observation
  counts, recent activity, target-kind breakdown, member load, and date-range analytics.
- **Session planning** — plan observing nights with a site, start/end (UTC), notes, and a status
  lifecycle (`planned → in_progress → completed`, `cancelled` before completion).
- **Conflict-aware target assignment** — schedule targets for members with planned windows and
  priorities; the API refuses overlapping assignments for the same member in a session, duplicate
  targets per session, and windows outside the session.
- **Observation logging with auditable transitions** — move assignments `queued → observed/skipped`
  with notes, an optional seeing rating, and automatic timestamps; every mutation appends to the
  club activity feed.
- **Target and member library, plus CSV export** — manage reusable club data, retire or restore
  members while their history stays intact, and download one combined CSV of sessions, targets,
  members, and assignments.

## Configuration

| Variable             | Default                 | Purpose                                                     |
| -------------------- | ----------------------- | ----------------------------------------------------------- |
| `PORT`               | `4173`                  | HTTP port for the API and the built client                  |
| `NIGHTWARD_DB_PATH`  | `.tmp/nightward.sqlite` | SQLite file path; the parent directory is created on demand |
| `NIGHTWARD_RESET_DB` | unset                   | `1` deletes the database file before startup (fresh schema) |
| `NIGHTWARD_SEED`     | unset (seeding on)      | `0` disables the deterministic demo dataset                 |

```sh
PORT=8080 NIGHTWARD_DB_PATH=/srv/nightward/club.sqlite npm start
```

## Data: SQLite, reset, and seed

All data lives in a single SQLite file (`better-sqlite3`, WAL mode, foreign keys on) and survives
restarts; there is no in-memory storage in the production path. SQLite files and the `.tmp/`
scratch directory are ignored by git.

- **Automatic seed:** an empty database is filled with a deterministic astronomy-club dataset
  (members, targets, sessions, assignments, activity) so the app is useful on first launch. The seed
  only runs when no club data exists and never overwrites rows. Disable it with `NIGHTWARD_SEED=0`.
- **Reset:** `NIGHTWARD_RESET_DB=1 npm start` deletes the database file (and its WAL sidecars) before
  creating the schema. `npm run start:e2e` always resets `.tmp/nightward-e2e.sqlite` so browser tests
  start from a known state.
- **Back up:** stop the server and copy the `.sqlite` file.

## Development

```sh
npm run dev    # API on 4173 (tsx watch) + Vite dev server on 5173 with /api proxied
```

Open <http://127.0.0.1:5173>; the dev database is `.tmp/nightward-dev.sqlite` and is seeded on first
run. Other scripts:

```sh
npm run lint          # ESLint flat config for .ts/.tsx
npm run format        # Prettier write
npm run format:check  # Prettier check (CI gate)
npm run typecheck     # client/tooling tsconfig + server tsconfig
npm run build         # vite build -> dist/client, tsc -p tsconfig.server.json -> dist/server
```

## API overview

Full contract with validation rules and status codes: [SPEC.md §9](SPEC.md#9-api-endpoint-summary).

| Method         | Path                            | Purpose                                                                                   |
| -------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| GET            | `/api/health`                   | Liveness probe (`{"status":"ok","storage":"sqlite"}`)                                     |
| GET            | `/api/dashboard`                | Dashboard snapshot: metrics, next session, recent activity, breakdowns                    |
| GET            | `/api/analytics`                | Range analytics (`?from=&to=`)                                                            |
| GET/POST       | `/api/sessions`                 | List (`?status=`, `?q=`) / create sessions                                                |
| GET/PATCH      | `/api/sessions/:id`             | Session detail (assignments + activity) / edit fields                                     |
| POST           | `/api/sessions/:id/status`      | Session status transition                                                                 |
| POST           | `/api/sessions/:id/assignments` | Schedule a target for a member (conflict-aware)                                           |
| PATCH/DELETE   | `/api/assignments/:id`          | Edit/log a queued assignment / remove it                                                  |
| GET/POST       | `/api/targets`                  | List (`?q=`) / create targets                                                             |
| GET/POST/PATCH | `/api/members`                  | List (`?q=`, `?active=`) / create members / `PATCH /api/members/:id` to retire or restore |
| GET            | `/api/activity`                 | Activity feed (`?limit=`)                                                                 |
| GET            | `/api/export.csv`               | Combined CSV export: one row per session, target, member, and assignment                  |

## Tests

```sh
npm test                 # unit: shared domain rules + storage (Vitest)
npm run test:client      # unit: client formatting/routing/summary helpers (Vitest)
npm run test:integration # HTTP integration against a temporary SQLite file (Vitest)
npx playwright install --with-deps chromium   # once per machine
npm run test:e2e         # Playwright Chromium against the built app
```

`npm run test:e2e` starts the production build itself through `npm run start:e2e` (fresh
`.tmp/nightward-e2e.sqlite`, port 4173, `reuseExistingServer: false`), running both the desktop and
mobile Chromium projects. Run `npm run build` first when testing locally.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests with Node 22: `npm ci`, Playwright
Chromium install, `lint`, `format:check`, `typecheck`, unit tests, client unit tests, integration
tests, `build`, e2e tests, and a production smoke test that starts `node dist/server/index.js` with a
fresh `.tmp/nightward-smoke.sqlite` and curls `http://127.0.0.1:4173/api/health` before cleaning up.

## Architecture

- **Client (`src/client`)** — SolidJS 1.9 single-page app built by Vite into `dist/client`, using
  hash routes (`#/overview`, `#/sessions`, `#/targets`, `#/members`, `#/activity`) and plain `fetch`
  calls to `/api`. `index.html` mounts it into `#root` from `src/client/main.tsx`.
- **Server (`src/server`)** — Express 5 JSON API with zod validation
  (`src/server/validation.ts`), a synchronous better-sqlite3 repository
  (`src/server/repository.ts`, `src/server/db.ts`), static serving of `dist/client` and an SPA
  fallback for non-API GETs. Entry point: `src/server/index.ts` → `dist/server/index.js`.
- **Shared (`src/shared`)** — API contracts plus pure domain rules (status machines, time helpers,
  overlap detection, completion math) imported by the server, the client, and the tests.
- **Build** — `vite build` → `dist/client`; `tsc -p tsconfig.server.json` → `dist/server` +
  `dist/shared`. The root package is CommonJS so the emitted server runs with plain
  `node dist/server/index.js`; client code is ESM and bundled.
- **Tests** — Vitest for unit and HTTP integration (node environment, real SQLite files) and
  Playwright for browser journeys against the built server.

## File layout

```text
index.html                       Vite HTML entry (mounts #root from src/client/main.tsx)
public/favicon.svg               Brand favicon
src/
  client/                        SolidJS app: main.tsx, App.tsx, views/, components/, api.ts, state.ts
  server/                        Express API: index.ts, app.ts, db.ts, repository.ts, validation.ts
  shared/                        contracts.ts, domain.ts (pure rules shared by client and server)
tests/e2e/                       Playwright Chromium journeys (desktop + mobile)
tsconfig.json                    Client/tooling TypeScript config (Solid JSX, Bundler resolution)
tsconfig.server.json             Server TypeScript config (CommonJS -> dist)
vite.config.ts                   Vite + Vitest configuration
playwright.config.ts             Playwright configuration (port 4173, start:e2e web server)
eslint.config.js                 ESLint flat config
prettier.config.cjs              Prettier configuration
.github/workflows/ci.yml         CI pipeline
SPEC.md                          Acceptance specification
```

## Limitations

- No authentication or accounts; Nightward is meant for one trusted club network.
- One club per deployment, local SQLite only — no cloud sync or multi-server collaboration.
- Conflict detection covers one session's schedule; the same member in two different overlapping
  sessions is not flagged.
- Weather is a human note; there is no weather API or ephemeris/visibility computation.
- CSV export only (no import), no notifications, no image attachments, no offline/PWA mode.
- Analytics read the full dataset per request; fine for club-scale data, not large archives.
- Automated browser coverage is Chromium-only (desktop plus mobile emulation).

## License

MIT — see [LICENSE](LICENSE).
