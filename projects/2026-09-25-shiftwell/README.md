# Shiftwell

Shiftwell is a local-first volunteer rota workspace for community teams. Coordinators use it to
plan shifts, spot thin coverage before it becomes a problem, assign the right volunteers, and
keep every handoff visible — with no accounts, no database, and nothing to sign up for.

It pairs a calm React dashboard with a Fastify TypeScript API backed by deterministic in-memory
data, so a fresh start always shows the same useful roster.

## Features

- **Dashboard summary** — upcoming shifts, open spots, volunteer count, overall coverage, and the
  next shift at a glance.
- **Shift board** — every shift with date, time window, location, status badge, and assignment
  avatars; filter by `all`, `open`, `covered`, `in-progress`, or `complete`, and narrow the list with
  free-text search.
- **Shift planning** — create a shift with title, date (`YYYY-MM-DD`), start/end time, location,
  needed volunteers, and optional notes.
- **Assignments** — assign a volunteer to a shift, remove an assignment, and see coverage update
  immediately.
- **Validated status flow** — move shifts through `open`, `covered`, `in-progress`, and `complete`;
  coverage is derived from assignments, so a shift becomes covered as soon as enough people are on
  it.
- **Activity feed** — every mutation is appended as a readable entry, so the workspace keeps its
  own history for the session.
- **Volunteer roster** — six seeded volunteers with roles, availability, colours, shift counts, and
  hours.
- **Responsive, accessible UI** — labelled controls, keyboard-friendly modals with Escape support,
  visible focus states, loading/empty/error handling, and inline feedback after mutations.
- **Deterministic demo data** — at least seven shifts around 2026-09-25 (including today and future
  dates), six volunteers, and a populated activity feed.

## Quick start

Three commands from a fresh clone:

```bash
npm ci
npm run build
npm start
```

Then open <http://localhost:3000>.

- The API listens on `PORT` when that environment variable is set, otherwise on `3000`.
- The server serves the built frontend from `dist/`, so `npm run build` must run before
  `npm start` for the full app. If `dist/` is missing, the API still starts and `/` returns a short
  note instead of an error.
- Health check: <http://localhost:3000/api/health> returns
  `{"status":"ok","service":"shiftwell"}`.

Node.js 22.12 or newer is required (Node 22 LTS recommended).

## Development

Run the API and the Vite dev server in two terminals:

```bash
npm run server:dev   # Fastify API on http://127.0.0.1:3000 (restarts on change)
npm run dev          # Vite dev server on http://localhost:5173
```

Open <http://localhost:5173> for hot reload. Vite proxies every `/api` request to
`http://127.0.0.1:3000`, so the frontend talks to the same contract in development and production.

## Commands

| Command                | What it does                                   |
| ---------------------- | ---------------------------------------------- |
| `npm run dev`          | Vite dev server with HMR and the `/api` proxy  |
| `npm run server:dev`   | Fastify API with `tsx watch`                   |
| `npm run build`        | Production build of the frontend into `dist/`  |
| `npm start`            | API plus the built frontend, on `PORT` or 3000 |
| `npm run lint`         | ESLint over TypeScript, TSX, and config files  |
| `npm run typecheck`    | `tsc --noEmit` in strict mode                  |
| `npm run test`         | Vitest, single run                             |
| `npm run test:watch`   | Vitest in watch mode                           |
| `npm run format`       | Prettier, writes changes                       |
| `npm run format:check` | Prettier, verify only                          |

## Architecture

```
index.html          Vite HTML entry (loads src/client/main.tsx)
src/
  client/           React 19 dashboard: main.tsx, App.tsx, styles.css, types.ts
  server/           Fastify 5 API: index.ts, store.ts, types.ts, server.test.ts
vite.config.ts      React plugin, /api dev proxy, Vitest configuration
```

- **Frontend** — React 19 + TypeScript, built by Vite. The dashboard is a single self-contained
  `App.tsx` with small local components and a CSS design system in `styles.css`.
- **Backend** — Fastify 5 with JSON routes, a deterministic in-memory store, and `@fastify/static`
  serving `dist/` in production. API routes are registered before a SPA fallback, so unknown
  `/api` paths still return JSON 404s instead of HTML.
- **Data flow** — the client fetches same-origin `/api` endpoints; in development Vite proxies that
  traffic to the API. In production one process serves both the API and the static build.
- **CI** — `.github/workflows/ci.yml` installs with `npm ci`, then runs lint, typecheck, tests, and
  the production build, and finally starts the built app and curls `/api/health`.

## API

All responses are JSON. Mutations return the affected `shift` so the client can refresh its view.

| Method   | Route                                      | Request                                                         | Response                                                                 |
| -------- | ------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET`    | `/api/health`                              | —                                                               | `{ "status": "ok", "service": "shiftwell" }`                             |
| `GET`    | `/api/summary`                             | —                                                               | `{ upcomingShifts, openShifts, volunteers, coveragePercent, nextShift }` |
| `GET`    | `/api/shifts`                              | `?status=all\|open\|covered\|in-progress\|complete`, `?search=` | `{ shifts: Shift[] }`                                                    |
| `POST`   | `/api/shifts`                              | `{ title, date, startTime, endTime, location, needed, notes? }` | `201 { shift: Shift }`                                                   |
| `PATCH`  | `/api/shifts/:id`                          | `{ status }`                                                    | `{ shift: Shift }`                                                       |
| `POST`   | `/api/shifts/:id/assignments`              | `{ volunteerId }`                                               | `201 { shift: Shift }`                                                   |
| `DELETE` | `/api/shifts/:id/assignments/:volunteerId` | —                                                               | `{ shift: Shift }`                                                       |
| `GET`    | `/api/volunteers`                          | —                                                               | `{ volunteers: Volunteer[] }`                                            |
| `GET`    | `/api/activity`                            | —                                                               | `{ activity: Activity[] }`                                               |

Statuses are `open`, `covered`, `in-progress`, and `complete`. A shift is `open` while it has
fewer volunteers than it needs and flips to `covered` once the need is met; `in-progress` and
`complete` are set explicitly through `PATCH`. Validation failures return `400`, unknown ids
return `404`, and duplicate or over-full assignments return `409`, always as `{ "error": "..." }`.

## Storage

Shiftwell ships without a database. On startup the API builds its state from deterministic seed
data — at least seven shifts around 2026-09-25, six volunteers, assignments, and activity entries
— and keeps it in memory. Mutations last for the lifetime of the process only: restarting the
server resets the workspace to the seed. There is no SQLite, no Postgres, and no external service
to install, which keeps the demo self-contained and reproducible.

## License

MIT © 2026 Shiftwell. See [LICENSE](./LICENSE).
