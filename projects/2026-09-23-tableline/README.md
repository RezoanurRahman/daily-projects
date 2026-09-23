# Tableline

Tableline is a local-first supper-club planner: one calm workspace for the dinners you host,
the people you invite, the food you serve, and the small jobs that keep a supper club running.

It is built for the host who is coordinating twelve guests, two dietary restrictions, a
borrowed folding table, and a follow-up text that still has not been sent. Everything lives on
one screen: what is coming up, who has replied, what still needs doing, and how the plan
changed. No account, no database, no cloud services, no network calls beyond your own machine.

## What it does

- **Dashboard stats** — headline numbers for all dinners, upcoming dinners, confirmed seats,
  open tasks, and dietary flags, plus the dinners worth preparing next.
- **Dinner filtering** — filter the schedule by status (planning, confirmed, completed) and
  search across titles, hosts, venues, menus, and guest names so a busy season stays readable.
- **Detail workspace** — a single view per dinner with the menu, schedule, capacity, guests,
  tasks, and history together.
- **Guest RSVP and dietary info** — invite guests, move their reply between invited, confirmed,
  and declined, and record a dietary preference plus notes so the kitchen never guesses.
- **Tasks** — rename, re-date, and tick off the follow-ups (book the table, confirm the wine,
  text the neighbours) that otherwise live in your head.
- **Activity trail** — every change writes a timestamped entry, so the story of a dinner
  survives the group chat.
- **Create dinner** — add a new dinner with date, time, venue, host, theme, capacity, notes,
  and a menu, then invite guests against it.

## Prerequisites

- Node.js 20.19 or newer (20 LTS, 22 LTS, and 24+ all work)
- npm 10 or newer, which ships with Node 20+

## Run it

Three commands, from a fresh clone:

```bash
npm ci
npm run build
npm start
```

Then open **http://localhost:4173**. The health endpoint is
**http://localhost:4173/api/health** and answers with a small JSON status document.

`npm run build` compiles the Polka server to `dist/server` and builds the Mithril client to
`dist/client`. `npm start` serves both from the same Node process, so the app and the API share
one origin and need no proxy or CORS configuration.

## Scripts

| Script               | What it does                                                     |
| -------------------- | ---------------------------------------------------------------- |
| `npm run dev`        | Vite dev server for the client on port 4173                      |
| `npm run dev:server` | Polka API under `tsx watch` (reads `PORT`, defaults to 4173)     |
| `npm run lint`       | ESLint over the workspace plus a Prettier format check           |
| `npm run typecheck`  | `tsc --noEmit -p tsconfig.json`                                  |
| `npm test`           | Vitest unit tests, single run                                    |
| `npm run build`      | Server compile (`tsconfig.server.json`) followed by `vite build` |
| `npm start`          | `node dist/server/index.js`                                      |

The production flow (`npm run build` then `npm start`) is the supported way to exercise the
whole app, because that is the only mode where one server answers both the static client and
the API. `npm run dev` is for client-only iteration; run `npm run dev:server` in a second
terminal (with a different `PORT`) when you need live API responses.

## API overview

All endpoints return JSON and live under `/api`. Unknown ids return `404` with a JSON error
body; invalid payloads return `400`.

| Method  | Route                              | Purpose                                                      |
| ------- | ---------------------------------- | ------------------------------------------------------------ |
| `GET`   | `/api/health`                      | Liveness probe; returns `{ "status": "ok", "service": ... }` |
| `GET`   | `/api/dashboard`                   | Aggregate counters for the dashboard                         |
| `GET`   | `/api/dinners`                     | Dinner list; `status` and `q` (keyword) filters              |
| `POST`  | `/api/dinners`                     | Create a dinner and record the activity entry                |
| `GET`   | `/api/dinners/:id`                 | Detail workspace: dinner with its guests and tasks           |
| `PATCH` | `/api/dinners/:id`                 | Partially update dinner fields such as status or capacity    |
| `POST`  | `/api/dinners/:id/guests`          | Invite a guest to a dinner                                   |
| `PATCH` | `/api/dinners/:id/guests/:guestId` | Update a guest's RSVP status and dietary information         |
| `PATCH` | `/api/dinners/:id/tasks/:taskId`   | Rename, re-date, or complete a task                          |
| `GET`   | `/api/activities`                  | Activity trail; optional `dinnerId` and `limit` filters      |

## Architecture

Tableline is a full-stack TypeScript workspace in one folder:

- **Client** — Mithril 2 (no framework plugin, no JSX). Components are composed with
  hyperscript and bundled by Vite; the entry document is `index.html`, which loads
  `src/client/main.ts` and mounts into `#app`.
- **Server** — Polka 1 on top of Node's HTTP module. It exposes the `/api` routes and uses
  `sirv` to serve the built client from `dist/client`.
- **Shared** — types and pure helpers in `src/shared` are imported by both sides, so the API
  contract has a single source of truth.
- **Configuration** — `tsconfig.json` covers the client, shared code, tests, and tooling with
  `moduleResolution: "Bundler"`. `tsconfig.server.json` emits the server to `dist/server`
  using Node's native ESM resolution, which is why relative imports inside `src/server` and
  `src/shared` carry the `.js` extension.

```
src/client/   Mithril UI (entry: src/client/main.ts)
src/server/   Polka API (entry: src/server/index.ts)
src/shared/   Shared types and helpers
tests/        Vitest suites
index.html    Vite entry document
```

## Data and storage

Tableline stores everything in memory. There is no database and no persistence layer.

- The store is seeded at boot with a fixed, deterministic set of dinners, guests, tasks, and
  activity entries, so demos and tests always start from the same state.
- Every change (RSVP, task completion, new dinner) is applied to the in-process store and
  appended to the activity trail.
- **Restarting the server resets all data to the seed.** That is intentional for a local-first
  planning tool and makes the app safe to explore.

## Quality checks

The same gates run locally and in GitHub Actions (`.github/workflows/ci.yml`):

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

CI uses Node 22 with the npm cache enabled and fails on lint, formatting, type, test, or build
errors. After the build it also boots the production server with `npm run start` and polls
**http://127.0.0.1:4173/api/health** with `curl`, retrying a bounded number of times until the
endpoint answers with a 2xx status. If the probe never succeeds, CI prints the server log and
fails the job; either way it terminates the background server. That smoke check is what proves
a green run serves the real API from the built app, not just that the code compiles.

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Tableline.
