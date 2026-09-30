# Rallyboard

Rallyboard is a local-first tournament desk for community competitions. It keeps the whole
event in one place: register the field, schedule matches, record scores, and watch the
dashboard update from the results you enter. Everything runs on your machine, there is no
account system, no external service, and no API key to configure.

The project is a portfolio-quality reference app built on a deliberately small stack: a
vanilla TypeScript single-page frontend served by Vite, a backend written against Node's
built-in `node:http` module, and deterministic in-memory storage. There are no runtime
dependencies; the toolchain exists purely for development.

## Feature set

- **Event desk** - create events, review everything you have run, and open an event to
  work on it.
- **Participant roster** - register players or teams and keep the field up to date.
- **Match scheduling** - add fixtures and keep the order of play visible.
- **Result entry** - patch a match's status, scores, and winner through the API rather than
  editing state by hand.
- **Live dashboard** - dashboard metrics, the match board, and the activity feed are
  computed from recorded results, so every number is traceable back to the matches that
  produced it.
- **Deterministic seed data** - each start loads the same seed fixture, which keeps demos
  reproducible and tests stable.
- **Local-first workflow** - the UI talks to a JSON API on the same origin in production and
  through the Vite dev proxy in development.

## Quick start

Rallyboard requires Node.js 20.19 or newer and npm. No other tools or services are needed.

```bash
npm ci
npm run dev
```

Then open <http://localhost:5173>. The command starts both halves of the app together:

- the API server on <http://127.0.0.1:4173>
- the Vite dev server on <http://localhost:5173>, which serves the UI and proxies `/api`
  requests to the API server

## Production flow

Build the frontend, then start the API server, which also serves the built assets:

```bash
npm run build
npm start
```

Open <http://127.0.0.1:4173>. A health probe is available at
<http://127.0.0.1:4173/api/health>, which is handy for smoke tests and container checks.

## Scripts

| Script              | Command                                                                | Purpose                                                    |
| ------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| `npm run dev`       | `concurrently -k -n api,web -c blue,green "npm:dev:api" "npm:dev:web"` | Run the API server and the Vite dev server together.       |
| `npm run dev:api`   | `tsx watch server/index.ts`                                            | Run only the API server in watch mode on port 4173.        |
| `npm run dev:web`   | `vite`                                                                 | Run only the Vite dev server on port 5173.                 |
| `npm run build`     | `vite build`                                                           | Type-strip and bundle the frontend into `dist/`.           |
| `npm start`         | `tsx server/index.ts`                                                  | Serve the API and the built frontend from port 4173.       |
| `npm run lint`      | `eslint . && prettier --check .`                                       | Check code quality and formatting.                         |
| `npm run typecheck` | `tsc --noEmit`                                                         | Type-check the frontend, backend, tests, and config files. |
| `npm test`          | `vitest run`                                                           | Run the test suite once in a Node environment.             |

Useful variants while working: `npm test -- --watch` for a rerunning test session and
`npx prettier --write .` to apply formatting.

## Architecture

Rallyboard is split into three thin layers that share one set of TypeScript types.

```
index.html            Vite entry document
src/main.ts           Browser entry point; mounts the app
src/app.ts            UI rendering and interaction logic
src/styles.css        Application styles
src/shared/types.ts   Types shared by the frontend and backend
server/index.ts       node:http server: routing, JSON handling, static files
server/store.ts       Deterministic in-memory storage and seed data
tests/                Vitest suites (Node environment)
```

- **Frontend** - no framework. `src/main.ts` boots `src/app.ts`, which renders the desk and
  calls the JSON API with `fetch`. Vite handles bundling, TypeScript stripping, and the dev
  proxy.
- **Backend** - a single `node:http` server. It parses JSON request bodies, routes `/api/*`,
  validates input, and serves the built `dist/` directory for every other path in
  production. There is no web framework and no database driver.
- **Shared types** - the request and response shapes live in `src/shared/types.ts`, so the
  client and server cannot drift apart without the type checker noticing.
- **Storage** - `server/store.ts` holds all state in memory. The store is created once at
  start-up and seeded deterministically, so identical inputs always produce identical state.

## API overview

All endpoints live under `/api`, accept and return JSON, and use standard HTTP status codes
(`400` for invalid input, `404` for unknown resources, and `405` for unsupported methods).
Successful creates return `201`; other successful requests return `200`.

The API supports creating events, adding participants to an event's roster, scheduling
matches, and patching a match's status, scores, and winner. Events cannot be updated or
deleted after creation, and there are no delete routes. Because storage is in-memory, any
events, participants, or results you add are reset when the server restarts.

| Method  | Path                           | Purpose                                                      |
| ------- | ------------------------------ | ------------------------------------------------------------ |
| `GET`   | `/api/health`                  | Liveness probe for scripts and smoke tests.                  |
| `GET`   | `/api/dashboard`               | Dashboard metrics, events, match board, and recent activity. |
| `GET`   | `/api/activity`                | Recent activity feed.                                        |
| `GET`   | `/api/events`                  | List events with participant and match counts.               |
| `POST`  | `/api/events`                  | Create an event.                                             |
| `GET`   | `/api/events/:id`              | Read one event with its participants, matches, and activity. |
| `POST`  | `/api/events/:id/participants` | Add a participant to the event roster.                       |
| `POST`  | `/api/events/:id/matches`      | Schedule a match.                                            |
| `PATCH` | `/api/matches/:id`             | Update a match's status, scores, and winner.                 |

## Deterministic in-memory persistence

Rallyboard stores everything in memory. The store is seeded from a deterministic fixture when
the server boots, so a fresh start always shows the same events, participants, and matches.
Two consequences are worth knowing:

- **Restarting the server resets the data.** Any events, participants, or results you added
  since the last start are replaced by the seed data. There is no file to delete and no
  database to migrate.
- **The same request sequence produces the same state.** Nothing depends on time, randomness,
  or network access at runtime, which is what makes the test suite reliable and the server
  easy to reason about.

## Testing and quality gates

```bash
npm run typecheck   # tsc --noEmit over src, server, tests, and config files
npm run lint        # ESLint (strict TypeScript rules) plus a Prettier formatting check
npm test            # Vitest in a Node environment, tests/**/*.test.ts
```

Vitest runs in a Node environment, which lets the suites exercise the store and the HTTP
handler directly without starting a long-lived process. The TypeScript configuration is strict
ESM, and the toolchain targets Node 20 and newer. Configuration for all of this lives in
`tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.mjs`, and
`.prettierrc.json`.

GitHub Actions runs the same gates on every push and pull request: `npm ci`, `npm run lint`,
`npm run typecheck`, `npm test`, and `npm run build` on Node 20. See
`.github/workflows/ci.yml`.

## License

Rallyboard is released under the MIT License. See `LICENSE`.
