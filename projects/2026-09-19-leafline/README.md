# Leafline

Leafline is a calm plant-care dashboard for keeping houseplants thriving. It keeps your
collection, watering rhythm, and care history in one focused workspace, so you can see at a
glance what needs attention today.

## Features

- **Collection overview** — every plant with its room, light level, and current care state.
- **Needs-attention list** — plants that are due or approaching their next watering.
- **Care logging** — record watering, misting, fertilizing, and pruning for each plant.
- **Activity feed** — a timeline of recent care across the whole collection.
- **Responsive SolidJS dashboard** — one focused workspace that works on desktop and mobile.
- **Zero external services** — no database, no API keys, no network calls; the Koa API keeps
  everything in memory.

## Stack

| Layer   | Technology                                                  |
| ------- | ----------------------------------------------------------- |
| Client  | SolidJS 1.9, Vite 7, TypeScript                             |
| Server  | Koa 3, @koa/router, koa-bodyparser, @koa/cors               |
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

Then open <http://127.0.0.1:3000> for the dashboard. The smoke endpoint is:

```bash
curl http://127.0.0.1:3000/api/health
# {"status":"ok","service":"leafline"}
```

`npm start` runs `node dist/server/index.js`, which serves the built client from `dist/client` and
the JSON API on port 3000. Set `PORT` to change the port.

## Development

```bash
npm run dev          # Koa API (:3000) and Vite dev server (:5173) together
npm run dev:server   # API only, restarted on change with tsx watch
npm run dev:client   # Vite dev server only
```

The Vite dev server proxies `/api/*` to `http://127.0.0.1:3000`, so you can open the dashboard at
<http://127.0.0.1:5173> while the API runs separately. Point the client at another origin with the
`VITE_API_BASE` environment variable when needed.

## Scripts

| Command                | What it does                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `npm run dev`          | Run the API and client dev servers together                       |
| `npm run dev:server`   | Run the API with `tsx watch`                                      |
| `npm run dev:client`   | Run the Vite dev server only                                      |
| `npm run build`        | Build the client to `dist/client` and the server to `dist/server` |
| `npm run build:client` | Vite build only                                                   |
| `npm run build:server` | TypeScript CommonJS emit only                                     |
| `npm start`            | Run the built API and serve the built client                      |
| `npm run lint`         | ESLint over the repository                                        |
| `npm run typecheck`    | Strict TypeScript check for the client, server, and shared code   |
| `npm test`             | Vitest run                                                        |
| `npm run format:check` | Verify Prettier formatting                                        |
| `npm run format`       | Rewrite files with Prettier                                       |

## API

All endpoints are JSON and live under `/api`. Requests and responses use the shared contract in
`src/shared/types.ts`, which both the Solid client and the Koa server import, so the two sides
cannot drift.

| Method   | Path                   | Purpose                                                                         |
| -------- | ---------------------- | ------------------------------------------------------------------------------- |
| `GET`    | `/api/health`          | Liveness probe: `{ "status": "ok", "service": "leafline" }`                     |
| `GET`    | `/api/overview`        | Dashboard counts, highlighted plants, and recent activity                       |
| `GET`    | `/api/plants`          | List plants; optional `?status=thriving\|watch\|needs-care\|all` and `?search=` |
| `POST`   | `/api/plants`          | Add a plant (`201 Created`)                                                     |
| `PATCH`  | `/api/plants/:id`      | Update a plant's fields, including `lastWatered`                                |
| `DELETE` | `/api/plants/:id`      | Remove a plant (`204 No Content`)                                               |
| `POST`   | `/api/plants/:id/care` | Log care: `{ "type": "water" \| "mist" \| "fertilize" \| "prune", "note"? }`    |
| `GET`    | `/api/activity`        | Recent care activity; optional `?limit=N`                                       |

`POST /api/plants/:id/care` responds with `{ plant, activity }`, where `plant` reflects the updated
watering state. Unknown plant ids and invalid payloads return a JSON `{ "error": "..." }` body with
the matching 4xx status.

### In-memory storage

Leafline intentionally keeps all data in a process-local in-memory store. Plants and care events
survive for as long as the server process runs and reset to the seeded demo collection on every
restart. There is no database, no external service, and no persistence layer to configure, which
keeps the demo zero-setup.

## Architecture

```
leafline/
├─ index.html              Vite entry document (loads src/client/main.tsx)
├─ src/
│  ├─ client/              SolidJS app; entry: src/client/main.tsx
│  ├─ server/              Koa 3 API; entry: src/server/index.ts
│  │  ├─ api.ts            Router, middleware, static client serving
│  │  └─ store.ts          In-memory plant store and domain rules
│  └─ shared/types.ts      Contract shared by client and server
├─ vite.config.ts          Vite + Vitest configuration
├─ dist/client/            Built static client (vite build)
└─ dist/server/            Built CommonJS API (tsc -p tsconfig.server.json)
```

**Production request flow.** `npm start` runs `node dist/server/index.js` on port 3000. Koa serves
the static client from `dist/client` and falls back to `index.html` for client-side routes;
`/api/*` is handled by `@koa/router` against the in-memory store. The server build emits CommonJS
to `dist/server` plus the shared contract to `dist/shared`, which keeps the `.js` relative imports
resolvable under Node.

**Development request flow.** Vite serves the client on port 5173 with hot module replacement and
proxies `/api/*` to the Koa dev server on port 3000, which `tsx watch` transpiles on the fly.

**Interfaces the build depends on.** The client entry is `src/client/main.tsx` (loaded by
`index.html`), the server entry is `src/server/index.ts`, the built server entry is
`dist/server/index.js`, the shared contract lives in `src/shared/types.ts`, the production port is
3000, and the health route is `GET /api/health`.

## Quality

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

CI runs install, lint, Prettier check, typecheck, tests, and build on Node LTS, then starts the
built server and probes `http://127.0.0.1:3000/api/health`.

## Limits

- Single process, single port, no authentication: Leafline is a portfolio-scale dashboard, not a
  multi-user service.
- In-memory data is lost when the process restarts.
- Requires Node 20.19+ or 22.12+ to match Vite 7.

## License

MIT — see [LICENSE](./LICENSE).

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), for example
`feat: add plant care reminders` or `fix(api): reject care events for unknown plants`.
