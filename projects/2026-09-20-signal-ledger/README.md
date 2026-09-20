# Signal Ledger

Signal Ledger is a local-first team decision register. It keeps the _why_ behind important
choices in one inspectable place: each decision captures its signal, its rationale, its status,
and the follow-ups that keep it honest. A Lit dashboard renders the register, and a Hapi API
serves it from an in-memory store seeded with realistic example data.

Everything runs on your machine with no external services, no database, and no accounts: start the
server, open the dashboard, and the seeded register is ready to browse.

## Features

- **Decision register** — every entry tracks a title, the signal that triggered it, the decision
  and its rationale, an owner, a status, and review dates.
- **Follow-up visibility** — actions stay attached to the decision they serve, so nothing drifts
  after the meeting ends.
- **Review pressure** — stale decisions and overdue reviews surface instead of quietly rotting.
- **Seed data on boot** — the in-memory store starts from a realistic seed set, so the dashboard is
  never empty.
- **Single-page Lit dashboard** — small, dependency-light web components with an API-backed
  client.
- **JSON API** — the same data is available over HTTP for scripts, tests, and curl.

## Stack

| Layer    | Choice                                                |
| -------- | ----------------------------------------------------- |
| Frontend | Lit 3 + Vite                                          |
| Backend  | Hapi 21 + `@hapi/inert` on the Node adapter           |
| Language | TypeScript (strict), ESM throughout                   |
| Storage  | In-memory (seeded at startup, reset on restart)       |
| Tests    | Vitest (jsdom environment, configured through Vite)   |
| Tooling  | ESLint flat config + Prettier, `tsx` for dev watching |

## Requirements

- Node.js **20 or newer** (CI runs Node 20)
- npm 10 or newer

## Quick start

Three commands from a clean checkout:

```bash
npm install
npm run build
npm run start
```

`npm run start` serves the built dashboard and the API at <http://127.0.0.1:4173>. Open that URL,
or hit the health endpoint first:

```bash
curl http://127.0.0.1:4173/api/health
```

### Development

```bash
npm run dev
```

This starts both sides with live reload: the Hapi API on port `4173` (watched by `tsx`) and the
Vite dev server on <http://127.0.0.1:5173>. Vite proxies `/api` to `127.0.0.1:4173`, so the
dashboard uses the same relative URLs in development and in the built output. Run either side
alone with `npm run dev:api` or `npm run dev:web`.

To use a different API origin, set `SIGNAL_LEDGER_API_ORIGIN` before starting Vite, or `PORT` to
change the port the Hapi server binds to.

## Quality gates

| Command             | What it does                                                                   |
| ------------------- | ------------------------------------------------------------------------------ |
| `npm run lint`      | `eslint . --max-warnings=0` followed by `prettier --check .`                   |
| `npm run typecheck` | `tsc --noEmit` over `src`, `server`, `shared`, `tests`, and the Vite config    |
| `npm run test`      | `vitest run` (jsdom, single run, no watch)                                     |
| `npm run build`     | `vite build` for the dashboard, then `tsc -p tsconfig.server.json` for the API |

All four run in CI on Node 20, followed by a smoke test that boots `npm run start` in the
background and polls `http://127.0.0.1:4173/api/health` until it answers.

## API

All endpoints are JSON and live under `/api`. A typical session:

```bash
curl http://127.0.0.1:4173/api/health
```

```json
{
  "status": "ok",
  "service": "signal-ledger",
  "uptimeSeconds": 1.42
}
```

The register itself is exposed as JSON resources under the same prefix; responses use the shared
types in `shared/`, so the dashboard and the API cannot drift apart. Use the health endpoint for
liveness checks and watch the Vite dev server or the built dashboard for the full picture.

## Project layout

```
.
├── index.html            # Vite entry HTML; mounts the dashboard at #app
├── src/                  # Lit components and browser client (entry: src/main.ts)
├── server/               # Hapi API (entry: server/index.ts)
├── shared/               # Types and helpers used by both the API and the dashboard
├── tests/                # Vitest suites (jsdom)
├── dist/                 # Vite build output (generated)
└── dist-server/          # Compiled API output (generated, entry: dist-server/server/index.js)
```

`vite.config.ts` holds both the Vite and the Vitest configuration, and `tsconfig.server.json`
compiles the API separately from the browser build.

## Conventions

- The project is ESM (`"type": "module"`). Relative imports inside `server/` and `shared/` must
  include the `.js` extension, because the API is compiled with `module`/`moduleResolution`
  `NodeNext` and loaded directly by Node. Relative imports in `src/` may omit extensions; Vite and
  the base TypeScript config resolve them with Bundler resolution.
- Decorators are enabled for the browser build (`experimentalDecorators` with
  `useDefineForClassFields: false`), so Lit decorators work in Vite, Vitest, and `tsc`.
- Generated directories (`dist/`, `dist-server/`, `coverage/`, `node_modules/`) are ignored by
  ESLint, Prettier, and TypeScript builds.

## Data and reset

Storage is in-memory and seeded at startup. Stopping the server discards every change: a restart
always returns the seed register, which keeps demos, tests, and screenshots reproducible. There is
no persistence layer or migration story in this build.

## License

MIT © 2026 Signal Ledger. See [LICENSE](./LICENSE).
