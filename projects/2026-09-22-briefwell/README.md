# Briefwell

Briefwell is a local-first creative-brief triage workspace. Requests land in one intake queue, get
prioritised and filtered in a single pass, and then move through an explicit review flow with notes and
an activity trail attached to every brief.

The dashboard is Angular 19, the API is NestJS 11 on the Express adapter, and all state lives in an
in-process store that is seeded on boot. There is no database, account, or API key to configure: clone,
build, run.

## Workflow

New briefs start in `inbox` and move through `review` and `approved`, with `archived` as the parking
state.

1. **Intake** - Capture a brief with a title, requester, team, due date, priority, summary and tags.
   Every new brief starts in the `inbox` status.
2. **Review** - Filter the queue by status, priority and free-text search, open a brief for context, and
   move it to `review` when it needs a decision.
3. **Approved** - Approve the brief, send it back to `inbox`, or archive it. Every status or priority
   change is timestamped and written to the activity feed.
4. **Archive or delete** - Setting the status to `archived` keeps the brief in the store under the
   Archived filter. `DELETE` is stronger: it removes the brief and its notes from the queue, returns
   `{ "deleted": true, "id": "..." }`, and leaves an `archived` activity entry behind so the trail
   survives.

Notes can be appended at any point; notes added through the API are authored by `You`.

## Stack

| Layer    | Choice                                                              |
| -------- | ------------------------------------------------------------------- |
| Frontend | Angular 19 standalone component with signals, Vite dev server       |
| Backend  | NestJS 11 on the Express adapter, global `/api` prefix              |
| Language | TypeScript 5.8, strict in both tsconfigs                            |
| Storage  | In-memory repository seeded with example briefs, notes and activity |
| Tooling  | ESLint 9 (flat config), Prettier 3, Vitest 3, GitHub Actions        |

## Prerequisites

- Node.js `^20.11.1` or `>=22.0.0`, matching the `engines` field in `package.json`
- npm 10 or newer

No database, container, account, or API key is required.

## Quick start

Three commands install, build and run everything:

```bash
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:3000> for the dashboard. The Angular UI calls the API at the same origin
under `/api`, and `npm start` serves the compiled dashboard from `dist/briefwell/browser`, so there is
no base URL or proxy to configure.

The health check at <http://127.0.0.1:3000/api/health> returns this payload:

```json
{
  "status": "ok",
  "service": "briefwell"
}
```

Set `PORT` to listen elsewhere, for example `PORT=4000 npm start`.

## Development

`npm run dev` starts the Angular dev server with live reload on <http://127.0.0.1:4200>; it serves the
client only. `npm run dev:server` compiles the API and keeps it running with `node --watch`. Because the
client only ever requests same-origin `/api`, pair the dev server with a `/api` dev-server proxy if you
want live data on port 4200; the shipped API-served dashboard (`npm run build:client && npm start`)
needs no proxy at all.

### Scripts

| Command                | What it does                                                             |
| ---------------------- | ------------------------------------------------------------------------ |
| `npm run build`        | Client build, then server build, in that order                           |
| `npm run build:client` | `ng build` - bundles the dashboard into `dist/briefwell`                 |
| `npm run build:server` | `tsc -p tsconfig.server.json` - compiles the API into `dist/server`      |
| `npm start`            | `node dist/server/main.js` - runs the built API and serves the dashboard |
| `npm run dev`          | Angular dev server on <http://127.0.0.1:4200>                            |
| `npm run dev:server`   | Build the API, then run it with `node --watch`                           |
| `npm run lint`         | ESLint plus a Prettier format check                                      |
| `npm run lint:eslint`  | `eslint .` across the repository                                         |
| `npm run lint:format`  | `prettier --check .`                                                     |
| `npm run format`       | `prettier --write .`                                                     |
| `npm run typecheck`    | `tsc --noEmit` for the client and the server                             |
| `npm test`             | `vitest run --passWithNoTests`, currently the store specs                |

## Project layout

```text
src/                     Angular dashboard (standalone component, signals, typed API service)
server/                  NestJS API (briefs module and in-memory service, health controller, seed data)
server/briefs/*.spec.ts  Vitest specs for the store
.github/workflows/ci.yml CI quality gates and health smoke test
angular.json             Angular workspace; client build outputs to dist/briefwell
tsconfig.app.json        TypeScript config for the client
tsconfig.server.json     TypeScript config for the API (CommonJS -> dist/server)
dist/briefwell/browser   Compiled dashboard, served as static assets by the API
dist/server/main.js      Compiled API entry point used by npm start
```

## API

Base URL: `http://127.0.0.1:3000/api`. Requests and responses are JSON.

| Method   | Path                    | Notes                                                                                         |
| -------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| `GET`    | `/api/health`           | `{ "status": "ok", "service": "briefwell" }`                                                  |
| `GET`    | `/api/briefs`           | `Brief[]`, newest `updatedAt` first; supports `status`, `priority` and `search` query filters |
| `POST`   | `/api/briefs`           | Creates a brief; its status starts as `inbox`                                                 |
| `GET`    | `/api/briefs/:id`       | One brief, including its notes                                                                |
| `PATCH`  | `/api/briefs/:id`       | Partial update of title, requester, team, dueDate, priority, status, summary or tags          |
| `POST`   | `/api/briefs/:id/notes` | Body `{ "body": "..." }`; returns the brief with a new note authored by `You`                 |
| `DELETE` | `/api/briefs/:id`       | `{ "deleted": true, "id": "..." }`; removes the brief and records an archived activity entry  |
| `GET`    | `/api/activity`         | `ActivityItem[]`, newest first                                                                |

`GET /api/briefs` filters:

- `status` - `all` (default), `inbox`, `review`, `approved` or `archived`
- `priority` - `all` (default), `urgent`, `high` or `normal`
- `search` - free text matched against title, requester, team, summary and tags; when the query has
  several space-separated terms they must all match

`POST /api/briefs` requires `title`, `requester`, `team`, `dueDate` and `summary`; `priority` defaults to
`normal` and `tags` defaults to an empty array. Unknown ids return `404` and invalid payloads return
`400`.

```ts
type BriefStatus = 'inbox' | 'review' | 'approved' | 'archived';
type BriefPriority = 'urgent' | 'high' | 'normal';
type ActivityType = 'created' | 'status' | 'priority' | 'note' | 'archived';

interface Brief {
  id: string;
  title: string;
  requester: string;
  team: string;
  dueDate: string; // ISO-8601 date
  priority: BriefPriority;
  status: BriefStatus;
  summary: string;
  tags: string[];
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
  notes: BriefNote[];
}

interface BriefNote {
  id: string;
  body: string;
  author: string;
  createdAt: string; // ISO-8601 timestamp
}

interface ActivityItem {
  id: string;
  briefId: string;
  briefTitle: string;
  type: ActivityType;
  message: string;
  createdAt: string; // ISO-8601 timestamp
}
```

## In-memory behaviour

Everything the API holds lives in process memory, seeded on boot with a deterministic set of example
briefs, notes and activity entries so the dashboard is never empty on a first run. Writes are real for
the lifetime of the process: create, filter, re-prioritise, move through the workflow, add notes,
archive and delete freely. Restarting the server resets the store to the seed data; there is no
persistence layer by design.

## Quality gates

| Gate      | Command             | Notes                                                             |
| --------- | ------------------- | ----------------------------------------------------------------- |
| Install   | `npm ci`            | Installs exactly the committed `package-lock.json`                |
| Lint      | `npm run lint`      | ESLint 9 flat config plus `prettier --check .`                    |
| Typecheck | `npm run typecheck` | `tsc --noEmit` for `tsconfig.app.json` and `tsconfig.server.json` |
| Test      | `npm test`          | `vitest run` over the store specs in `server/briefs`              |
| Build     | `npm run build`     | Angular dashboard into `dist/briefwell`, API into `dist/server`   |

`.github/workflows/ci.yml` runs these commands on Node 20 for every push and pull request, then starts
the built app with `npm start` and polls `http://127.0.0.1:3000/api/health` with a bounded retry before
stopping the server again.

## License

[MIT](LICENSE)
