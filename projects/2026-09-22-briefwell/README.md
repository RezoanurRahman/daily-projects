# Briefwell

Briefwell is a local-first creative-brief triage workspace. Raw requests land in an intake queue, get
filtered and prioritised in one pass, and then move through an explicit status flow with notes and an
activity trail attached to every brief.

The whole product runs on your machine: an Angular 19 dashboard talks to a NestJS 11 API under `/api`,
and all state lives in a seeded in-memory store. There is no database to provision, nothing to sign up
for, and no API keys to configure.

## The workflow

1. **Intake** — Submit a brief with a title, one-line summary, requester, channel, priority, tags and an
   optional due date. New briefs start in the `intake` status.
2. **Triage and filter** — The queue filters by status, priority, and free-text search, and sorts by
   recency, priority, or due date, so the team can decide what actually matters this week.
3. **Detail and status changes** — Opening a brief shows its full context. Notes can be appended and the
   status moves along `intake → triage → in-progress → review → approved`. Every change is timestamped.
4. **Activity** — Each status change, priority change and new note is written to an activity feed, so the
   trail from request to approval is visible without digging through email.

## Stack

| Layer    | Choice                                                            |
| -------- | ----------------------------------------------------------------- |
| Frontend | Angular 19 (standalone components, Vite-backed application build) |
| Backend  | NestJS 11 on the Express adapter                                  |
| Language | TypeScript 5.8 (strict)                                           |
| Storage  | In-memory repository, seeded on boot                              |
| Tooling  | ESLint 9 (flat config), Prettier, Vitest, GitHub Actions          |

## Prerequisites

- Node.js `20.11.1` or newer (Node 22 LTS works too)
- npm 10 or newer

No database, container, account, or API key is required.

## Quick start

After cloning, three commands build and run everything:

```bash
npm ci
npm run build
npm start
```

The server then listens on <http://127.0.0.1:3000>, serves the API under `/api`, and serves the compiled
dashboard. Open <http://127.0.0.1:3000> for the app and
<http://127.0.0.1:3000/api/health> for the health check:

```json
{
  "status": "ok",
  "service": "briefwell-api",
  "uptime": 12.34,
  "timestamp": "2026-09-22T10:00:00.000Z"
}
```

Set `PORT` to run the server somewhere else, for example `PORT=4000 npm start`.

## Development

Run the API and the Angular dev server side by side while working on the UI. The dev server runs on
<http://127.0.0.1:4200>; point the client's API base URL at `http://127.0.0.1:3000/api` while developing
(the API allows that origin, so no proxy setup is needed) and at the same-origin `/api` for a production
build served by the API.

```bash
npm run build:server     # compile the NestJS API to dist/server
npm start                # run the compiled API
npm run dev:server       # or: build the API and restart it on change (node --watch)
npm run dev              # Angular dev server with HMR on http://127.0.0.1:4200
```

### Scripts

| Command                | What it does                                                        |
| ---------------------- | ------------------------------------------------------------------- |
| `npm run build`        | Client build, then server build (in that order)                     |
| `npm run build:client` | `ng build` — bundles the dashboard into `dist/briefwell`            |
| `npm run build:server` | `tsc -p tsconfig.server.json` — compiles the API into `dist/server` |
| `npm start`            | `node dist/server/main.js` — runs the built API                     |
| `npm run dev`          | Angular dev server on port 4200                                     |
| `npm run dev:server`   | Build the API, then run it with `node --watch`                      |
| `npm run lint`         | ESLint plus a Prettier format check                                 |
| `npm run lint:eslint`  | ESLint only, for `src/` and `server/`                               |
| `npm run lint:format`  | `prettier --check .`                                                |
| `npm run format`       | `prettier --write .`                                                |
| `npm run typecheck`    | `tsc --noEmit` for both the app and the server                      |
| `npm test`             | `vitest run` — one-shot run, green when no test files exist yet     |

## Project layout

```text
src/                 Angular application (components, services, styles)
server/              NestJS API (modules, controllers, in-memory store)
angular.json         Angular workspace and build targets
tsconfig.app.json    TypeScript config for the client
tsconfig.server.json TypeScript config for the API (CommonJS -> dist/server)
dist/briefwell       Built client
dist/server          Built API (entry point: dist/server/main.js)
```

`tsconfig.server.json` compiles `server/**/*.ts` with `rootDir: server`, so server sources - and anything
they import - live under `server/`. Client sources live under `src/` and are compiled by the Angular
application builder with `tsconfig.app.json`.

## API overview

Base URL: `http://127.0.0.1:3000/api`. All payloads are JSON.

| Method  | Path                    | Purpose                                                   |
| ------- | ----------------------- | --------------------------------------------------------- |
| `GET`   | `/api/health`           | Liveness payload used by the CI smoke test                |
| `GET`   | `/api/briefs`           | Brief queue, filterable and sortable                      |
| `POST`  | `/api/briefs`           | Intake a new brief; it starts in `intake`                 |
| `GET`   | `/api/briefs/:id`       | One brief with its notes and activity                     |
| `PATCH` | `/api/briefs/:id`       | Update status, priority, tags, due date, title or summary |
| `POST`  | `/api/briefs/:id/notes` | Append a note to a brief                                  |
| `GET`   | `/api/activity`         | Recent activity entries across briefs, newest first       |

`GET /api/briefs` accepts `status`, `priority`, `q` (free-text search) and `sort`
(`recent`, `priority`, or `dueDate`) query parameters and responds with `{ "items": [...], "total": n }`.
`GET /api/activity` accepts `limit` and `briefId`.

```ts
type BriefStatus = 'intake' | 'triage' | 'in-progress' | 'review' | 'approved';
type BriefPriority = 'low' | 'medium' | 'high' | 'urgent';

interface Brief {
  id: string;
  title: string;
  summary: string;
  requester: string;
  channel: string;
  status: BriefStatus;
  priority: BriefPriority;
  tags: string[];
  dueDate: string | null; // ISO-8601 date
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
}

interface Note {
  id: string;
  briefId: string;
  author: string;
  body: string;
  createdAt: string;
}

interface ActivityEntry {
  id: string;
  briefId: string;
  type: 'created' | 'status-changed' | 'priority-changed' | 'note-added';
  message: string;
  actor: string;
  at: string;
}
```

Requests for unknown ids return `404`; invalid payloads return `400` with a NestJS validation body.

## Seeded, in-memory behaviour

The API keeps everything in process memory and seeds a small set of example briefs, notes and activity
entries on boot so the dashboard is never empty on a first run. Writes are real for the lifetime of the
process: create, filter, re-prioritise, change status and add notes as much as you like. Restarting the
server resets the data to the seed set — there is no persistence layer by design.

## Quality gates

| Gate      | Command             | Notes                                                             |
| --------- | ------------------- | ----------------------------------------------------------------- |
| Install   | `npm ci`            | Uses the committed `package-lock.json`                            |
| Lint      | `npm run lint`      | ESLint 9 flat config over `src/` and `server/`, plus Prettier     |
| Typecheck | `npm run typecheck` | `tsc --noEmit` for `tsconfig.app.json` and `tsconfig.server.json` |
| Test      | `npm test`          | `vitest run`, exits 0 when no test files exist                    |
| Build     | `npm run build`     | Client and server bundles                                         |

`.github/workflows/ci.yml` runs exactly those commands on Node 20 for every push and pull request, then
boots `dist/server/main.js`, polls `/api/health` with a bounded retry loop, and stops the process again.

## License

[MIT](LICENSE)
