# Cuecraft

Cuecraft is a local-first run-of-show planner for live shows. It keeps every performance, act,
and cue in one place so production teams can see how long a show runs, which shows are ready,
and what still needs attention — with no accounts, no cloud services, and no external database.

- **Frontend:** Astro 5 + Vite (static output)
- **Backend:** Express 5 + TypeScript
- **Storage:** deterministic in-memory store, reset on every restart

## Requirements

- Node.js 20.19+ or 22.13+ (Node 22 LTS recommended)
- npm 9+

## Run it locally

```bash
npm ci
npm run build
npm start
```

Those three commands install the locked dependencies, build the static frontend and the compiled
Express server, and boot the app. Open <http://localhost:3000> — the same server serves the
frontend and the JSON API, so everything works from a single origin.

The port can be changed with `PORT`:

```bash
PORT=4000 npm start
```

## Development

```bash
npm run dev
```

Astro's dev server runs at <http://localhost:4321> with hot reload. Requests to `/api/*` are
proxied to `http://localhost:3000`, so run `npm run build && npm start` in another terminal if
you want live API data while working on the UI.

## API overview

Every endpoint returns JSON. The base URL is <http://localhost:3000>.

| Method   | Endpoint                         | Request body                                          | Response                                   |
| -------- | -------------------------------- | ----------------------------------------------------- | ------------------------------------------ |
| `GET`    | `/api/health`                    | —                                                     | `{ status, service }`                      |
| `GET`    | `/api/dashboard`                 | —                                                     | `{ stats, upcomingShows, recentActivity }` |
| `GET`    | `/api/shows?status=all`          | —                                                     | `{ shows: ShowSummary[] }`                 |
| `GET`    | `/api/shows/:id`                 | —                                                     | `{ show: Show }`                           |
| `POST`   | `/api/shows`                     | `{ title, venue, showDate, doorsAt, status?, note? }` | `201 { show: ShowSummary }`                |
| `PATCH`  | `/api/shows/:id`                 | any show field                                        | `{ show: ShowSummary }`                    |
| `DELETE` | `/api/shows/:id`                 | —                                                     | `{ ok: true }`                             |
| `POST`   | `/api/shows/:showId/cues`        | `{ title, kind, durationMinutes, owner, notes? }`     | `201 { cue: Cue }`                         |
| `PATCH`  | `/api/shows/:showId/cues/:cueId` | any cue field                                         | `{ cue: Cue }`                             |
| `DELETE` | `/api/shows/:showId/cues/:cueId` | —                                                     | `{ ok: true }`                             |

Details:

- `GET /api/health` returns `{ "status": "ok", "service": "cuecraft" }`.
- `GET /api/dashboard` returns `stats` (`totalShows`, `upcomingShows`, `readyShows`,
  `totalRuntimeMinutes`), `upcomingShows` (`ShowSummary[]`), and `recentActivity` (`Activity[]`).
- `GET /api/shows?status=` accepts `all`, `draft`, `ready`, `live`, or `archived` and defaults to
  `all`.
- `showDate` is `YYYY-MM-DD` and `doorsAt` is `HH:mm` (24-hour).
- `status` is one of `draft`, `ready`, `live`, `archived`.
- `kind` is one of `music`, `lighting`, `spoken`, `video`, `transition`.
- A cue's `status` is one of `queued`, `in-progress`, `complete`, and `position` orders cues
  within a show.

### Data shapes

- **Show** — `id`, `title`, `venue`, `showDate`, `doorsAt`, `status`, `note`, `cues`.
- **Cue** — `id`, `title`, `kind`, `durationMinutes`, `owner`, `notes`, `status`, `position`.
- **ShowSummary** — the show fields plus `cueCount`, `completedCueCount`, `runtimeMinutes`, and
  `completionPercent`.
- **Activity** — `id`, `action`, `detail`, `createdAt`.

## In-memory storage

Cuecraft stores everything in memory. There is no database and nothing is written to disk, so the
data resets to the deterministic seed data every time the server restarts. Create a show, restart
`npm start`, and you are back to the same starting state — handy for demos and for tests that
expect repeatable data.

## Scripts

| Command             | What it does                                                                         |
| ------------------- | ------------------------------------------------------------------------------------ |
| `npm run dev`       | Starts the Astro dev server on port 4321 with hot reload.                            |
| `npm run build`     | Builds the static frontend into `dist/` and compiles the server into `dist-server/`. |
| `npm start`         | Runs the compiled Express server (`node dist-server/server/index.js`).               |
| `npm test`          | Runs the Node test runner through `tsx` over the test suite.                         |
| `npm run typecheck` | Checks the frontend with `astro check` and the server with `tsc --noEmit`.           |
| `npm run lint`      | Runs ESLint over the project and checks formatting with Prettier.                    |

Run the quality gates the same way CI does:

```bash
npm run lint
npm run typecheck
npm test
```

## Architecture

Cuecraft is a small, dependency-light monorepo-style app that ships as one Node process:

- `src/` — the Astro frontend. Astro renders static HTML at build time, and page scripts call the
  JSON API.
- `src/server/` — the Express 5 API, including routing and the deterministic in-memory store. It is
  compiled by `tsconfig.server.json` into `dist-server/` and started by `npm start`.
- `src/shared/` — TypeScript types shared by the API and the frontend, so request and response
  shapes stay in sync.

At runtime the Express server serves both the built frontend from `dist/` and the `/api/*` routes
on the same port, which is why a production run needs only three commands. Server and shared code
is ESM: relative imports inside `src/server/` and `src/shared/` need the `.js` extension so the
compiled output runs under Node.

Configuration lives at the project root: `astro.config.mjs` for Astro (static output plus the dev
API proxy), `tsconfig.json` for the frontend, `tsconfig.server.json` for the server build,
`eslint.config.js` for linting, and `.prettierrc.json` for formatting.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request with Node 22: install, lint,
typecheck, test, build, and then a smoke test that starts the server and checks
`GET /api/health` before shutting it down.

## License

[MIT](./LICENSE) © 2026 Cuecraft contributors
