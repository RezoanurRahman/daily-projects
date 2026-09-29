# Waypoint

Waypoint is a local-first road-trip planner for shaping itineraries, tracking stop details, and
checking trip readiness. It pairs a Svelte 5 dashboard with a typed Koa API, and it runs entirely on
your machine: no accounts, no external services, no API keys, and no database to configure.

## Features

- **Trip overview** — every trip with its origin-to-destination route, travel dates, stop count and
  current status, plus a dashboard rollup of readiness and upcoming stops.
- **Route stops** — stops along the route with a calendar date, kind (stay, food, scenic, fuel or
  activity), optional note and completion flag, so the plan and the drive stay in sync.
- **Packing checklists** — per-trip packing lists grouped by category. The dashboard and each trip
  detail view report an overall `readiness` metric that combines completed route stops with packed
  checklist items.
- **Status workflow** — trips move through `planning`, `ready`, `on-the-road` and `complete` states,
  and the workflow is reflected in the dashboard and the activity feed.
- **Activity feed** — an append-only log of the trip, stop and packing edits, newest first.

## Stack

| Layer    | Choice                                                  |
| -------- | ------------------------------------------------------- |
| Frontend | Svelte 5 + Vite 7 + TypeScript                          |
| Backend  | Koa 3 + `@koa/router` + `koa-bodyparser` + `koa-static` |
| Storage  | In-memory (deterministic seed data, no database)        |
| Tooling  | ESLint 9, Prettier, `svelte-check`, Vitest, `tsx`       |

## Quick start

Requires Node.js 20.19+ or 22.12+. Three commands, from a clean checkout:

```bash
npm ci
npm run build
npm start
```

Then open <http://localhost:4173>. The Koa server serves the built `dist/` bundle and the API from a
single process; set `PORT` to listen elsewhere (`PORT=8080 npm start`).

## Development and quality commands

These are optional and only needed while changing the code:

```bash
npm run dev        # Vite dev server on http://localhost:5173, proxying /api to the backend
npm run lint       # ESLint plus a Prettier formatting check
npm run typecheck  # svelte-check and tsc --noEmit
npm test           # Vitest run
npm run format     # Prettier write
```

Running `npm run dev` and `npm start` in parallel gives you hot reload in the browser against the real
API: Vite proxies `/api` to the port the server uses (`PORT`, default `4173`).

## API

All responses are JSON. The backend listens on `PORT` (default `4173`).

| Method  | Path                             | Purpose                                      |
| ------- | -------------------------------- | -------------------------------------------- |
| `GET`   | `/api/health`                    | Liveness probe with service status           |
| `GET`   | `/api/trips`                     | List every trip with stops and packing       |
| `GET`   | `/api/dashboard`                 | Rollup counts and trip readiness             |
| `GET`   | `/api/activity`                  | Activity feed, newest first                  |
| `POST`  | `/api/trips`                     | Create a trip                                |
| `PATCH` | `/api/trips/:id`                 | Update a trip's status                       |
| `POST`  | `/api/trips/:id/stops`           | Add a stop to a trip                         |
| `PATCH` | `/api/trips/:id/stops/:stopId`   | Set a stop's completion state                |
| `POST`  | `/api/trips/:id/packing`         | Add a packing item                           |
| `PATCH` | `/api/trips/:id/packing/:itemId` | Update a packing item (for example `packed`) |

Unknown routes and invalid payloads return a JSON error body with an appropriate 4xx status.

## Deterministic in-memory behaviour

- All data lives in memory in the server process; nothing is written to disk.
- The store is seeded with the same fixture trips, stops, packing items and activity entries, with
  fixed timestamps, on every boot, so ids, ordering and dashboard totals are reproducible from run to
  run and tests never depend on wall-clock time or network access.

## Resetting

Stop and restart the server (`Ctrl+C`, then `npm start`). The process rebuilds the seed data from
scratch, so every create or update made during the previous session is discarded and the original
fixture trips return. Rebuilding with `npm run build` regenerates the frontend assets in `dist/`; it
does not touch the in-memory store, and neither step requires any external service.

## Project layout

```
src/       Svelte 5 components, client entry and API helpers
server/    Koa app, routes and the in-memory store
dist/      Production bundle emitted by npm run build (generated, not committed)
```

Two entry points tie the project together:

- `src/main.ts` — the Vite client entry referenced by `index.html`; it mounts the root Svelte
  component into the `#app` element.
- `server/index.ts` — the production entry used by `npm start`; it serves `dist/` and the API.

## License

MIT — see [LICENSE](LICENSE).
