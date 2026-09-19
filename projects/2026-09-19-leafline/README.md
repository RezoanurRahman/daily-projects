# Leafline

Leafline is a calm plant-care dashboard for keeping houseplants thriving. It keeps your
collection, watering rhythm, and care history in one focused workspace, so you can see at a
glance what needs attention today.

## Features

- **Collection overview** — every plant in the house with its room, light level, and current care status.
- **Needs-attention list** — plants that are due or overdue for watering, and what to do next.
- **Care logging** — record watering, feeding, misting, repotting, pruning, and other care actions.
- **Care history** — a per-plant timeline of every logged action.
- **Responsive SolidJS dashboard** — one focused workspace that works on desktop and mobile.
- **Zero external services** — no database, no API keys, no network calls; the Koa API keeps data in memory.

## Stack

| Layer   | Technology                                                  |
| ------- | ----------------------------------------------------------- |
| Client  | SolidJS 1.9, Vite 7, TypeScript                             |
| Server  | Koa 3, @koa/router, koa-bodyparser, @koa/cors, koa-static   |
| Storage | In-memory store (process local)                             |
| Quality | ESLint 10 flat config, Prettier 3, Vitest 5                 |
| CI      | GitHub Actions on Node LTS (see `.github/workflows/ci.yml`) |

The official Solid Vite integration is published on npm as `vite-plugin-solid`, so the scaffold
wires the requested `@vitejs/plugin-solid` name to it with an npm alias.

## Quick start

```bash
npm install
npm run build
npm start
```

Open <http://127.0.0.1:3000> for the dashboard. The smoke endpoint is:

```bash
curl http://127.0.0.1:3000/api/health
# {"status":"ok","service":"leafline"}
```

`npm start` runs the built API, which also serves the built client from `dist/client`. Both live
on port 3000 by default; set `PORT` to change it.

## Development

```bash
npm run dev          # Koa API (:3000) and Vite dev server (:5173) together
npm run dev:server   # API only, restarted on change with tsx watch
npm run dev:client   # Vite dev server only
```

The Vite dev server proxies `/api/*` to `http://127.0.0.1:3000`, so you can open the dashboard at
<http://127.0.0.1:5173> while the API runs separately.

## Scripts

| Command                | What it does                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `npm run dev`          | Run the API and client dev servers together                       |
| `npm run build`        | Build the client to `dist/client` and the server to `dist/server` |
| `npm run build:client` | Vite build only                                                   |
| `npm run build:server` | TypeScript CommonJS emit only                                     |
| `npm start`            | Run the built API (and serve the built client)                    |
| `npm run lint`         | ESLint over the repository                                        |
| `npm run typecheck`    | Strict TypeScript check for the client, server, and shared code   |
| `npm test`             | Vitest run                                                        |
| `npm run format:check` | Verify Prettier formatting                                        |
| `npm run format`       | Rewrite files with Prettier                                       |

## API

All endpoints are JSON and live under `/api`. Requests and responses use the shared types in
`shared/`, which both the Solid client and the Koa server import, so the contract cannot drift.

| Method   | Path                   | Purpose                                                         |
| -------- | ---------------------- | --------------------------------------------------------------- |
| `GET`    | `/api/health`          | Liveness probe: `{ "status": "ok", "service": "leafline" }`     |
| `GET`    | `/api/plants`          | List every plant with its next care due date                    |
| `POST`   | `/api/plants`          | Add a plant                                                     |
| `GET`    | `/api/plants/:id`      | Read one plant                                                  |
| `PATCH`  | `/api/plants/:id`      | Update a plant                                                  |
| `DELETE` | `/api/plants/:id`      | Remove a plant                                                  |
| `POST`   | `/api/plants/:id/care` | Log a care action (water, fertilize, mist, repot, prune, other) |
| `GET`    | `/api/plants/:id/care` | Care history for one plant                                      |
| `GET`    | `/api/summary`         | Dashboard counts and the needs-attention list                   |

### In-memory storage

Leafline intentionally keeps all data in a process-local in-memory store. Plants and care events
survive for as long as the server process runs and reset on every restart. There is no database,
no external service, and no persistence layer to configure, which keeps the demo zero-setup.

## Architecture

```
leafline/
├─ index.html          Vite entry document
├─ src/                SolidJS client (components, state, styles); entry: src/index.tsx
│  └─ vite-env.d.ts    Vite client types
├─ server/             Koa 3 API; entry: server/index.ts
├─ shared/             Types shared by client and server
├─ dist/client/        Built static client (vite build)
└─ dist/server/        Built CommonJS API (tsc -p tsconfig.server.json)
```

**Production request flow.** `npm start` runs `node dist/server/index.js` on port 3000. Koa
serves the static client from `dist/client` with `koa-static` and falls back to `index.html` for
client-side routes; `/api/*` is handled by `@koa/router` against the in-memory store.

**Development request flow.** Vite serves the client on port 5173 with hot module replacement
and proxies `/api/*` to the Koa dev server on port 3000, which `tsx watch` transpiles on the fly.

**Interfaces the build depends on.** The client entry is `src/index.tsx`, the server entry is
`server/index.ts` (so TypeScript emits `dist/server/index.js` for `npm start`), the production
port is 3000, and the health route is `GET /api/health`.

## Quality

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run format:check
```

CI runs lint, typecheck, test, and build on Node LTS, then starts the built server and probes
`http://127.0.0.1:3000/api/health`.

## Limits

- Single process, single port, no authentication: Leafline is a portfolio-scale dashboard, not a
  multi-user service.
- In-memory data is lost when the process restarts.
- Requires Node 20.19+ or 22.12+ to match Vite 7.

## License

MIT — see [LICENSE](./LICENSE).

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), for example
`feat: add plant care reminders` or `fix(api): reject care events for unknown plants`.
