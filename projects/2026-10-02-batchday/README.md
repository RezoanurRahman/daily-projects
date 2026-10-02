# Batchday

Batchday is a local-first weekly meal-prep planner. It turns a busy week into a calm prep
list: plan meals on a weekly board, move them through `planned → prepping → ready → served`,
track prep progress and servings, shop from a pantry-aware list, and follow every change in
the activity trail. All data lives in deterministic in-memory storage, so a restart always
returns the same demo week.

## Quick start

```bash
npm install
npm run dev
```

Then open <http://127.0.0.1:5173>. Vite serves the UI on port `5173` and proxies every
`/api` request to the API server on `127.0.0.1:3001`, which `npm run dev` starts alongside
it with `tsx`. Stop both processes with `Ctrl+C`.

### Requirements

- Node.js 22.12 or newer (Node 24 LTS is a good choice)
- npm 10 or newer

## Feature set

- **Weekly board** — meals grouped across all seven days, with emoji, slot, status,
  servings, prep time, and tags on every card.
- **Batch planning** — create meals in a modal form and advance them through the prep
  lifecycle with a single primary action.
- **Prep progress** — headline summary, progress bar, and metric cards for meals,
  servings, prep minutes, and remaining shopping.
- **Pantry-aware shopping** — categorized list with quantities, units, checkboxes, an add
  form, and a remaining-items counter.
- **Activity trail** — a transparent, most-recent-first feed of every mutation.
- **Resilient UI** — loading, empty, error, and retry states; keyboard-friendly dialog;
  responsive from mobile to desktop; no external images or APIs.

## Production build and start

```bash
npm install
npm run build
npm start
```

`npm run build` compiles the server with TypeScript and the client with Vite:

| Output            | Contents                                                   |
| ----------------- | ---------------------------------------------------------- |
| `dist/client`     | Static Vite build of `index.html` + `src/client`           |
| `dist/server`     | Compiled API server (`index.js`) and its `server/` modules |
| `dist/src/shared` | Compiled shared modules imported by the server             |

`npm start` runs the emitted server with plain Node:

```bash
node dist/server/index.js
```

It listens on `PORT` when set and defaults to `4173` (<http://127.0.0.1:4173>), serves the
API first, and falls back to the static `dist/client` build with `sirv`. The API keeps
working even if the client build is missing.

## API

All responses are JSON. Errors use sensible `400`/`404`/`405`/`500` status codes, and
malformed JSON or invalid bodies are rejected without crashing the process.

| Method   | Endpoint                | Body                       | Result                                      |
| -------- | ----------------------- | -------------------------- | ------------------------------------------- |
| `GET`    | `/api/health`           | –                          | `200 { status: 'ok', service: 'batchday' }` |
| `GET`    | `/api/overview`         | –                          | `200` meals, shopping, activities, stats    |
| `POST`   | `/api/meals`            | `CreateMealInput`          | `201` created meal                          |
| `PATCH`  | `/api/meals/:id/status` | `{ "status": "prepping" }` | `200` updated meal                          |
| `DELETE` | `/api/meals/:id`        | –                          | `204`                                       |
| `POST`   | `/api/shopping`         | `CreateShoppingItemInput`  | `201` created shopping item                 |
| `PATCH`  | `/api/shopping/:id`     | `{ "checked": true }`      | `200` updated shopping item                 |
| `DELETE` | `/api/shopping/:id`     | –                          | `204`                                       |

```bash
curl http://127.0.0.1:4173/api/health
curl http://127.0.0.1:4173/api/overview
curl -X POST http://127.0.0.1:4173/api/meals \
  -H 'content-type: application/json' \
  -d '{"title":"Lentil stew","emoji":"🍲","day":"mon","slot":"dinner","servings":4,"prepMinutes":35}'
```

The shared request/response contract lives in `src/shared/types.ts`.

## Deterministic in-memory storage

- The store seeds itself with stable IDs and fixed dates, so every run and every test sees
  the same starting week. There is no randomness and no dependency on the current clock.
- Meals, shopping items, and activities live in a single in-process `MealStore`; mutations
  are visible to every subsequent request until the process stops.
- Restarting the server resets the data to the seed. There is no database, no file
  persistence, and no external service.

This keeps local development, screenshots, and automated tests reproducible.

## Scripts

| Script              | Purpose                                                         |
| ------------------- | --------------------------------------------------------------- |
| `npm run dev`       | Run the Vite dev server and `tsx server/index.ts` together      |
| `npm run build`     | Compile the server (`build:server`) and client (`build:client`) |
| `npm start`         | Run the production server from `dist/server/index.js`           |
| `npm run lint`      | `eslint .` plus `prettier --check .`                            |
| `npm run typecheck` | Typecheck the client and the server without emitting            |
| `npm run test`      | Run the Vitest suite once                                       |
| `npm run format`    | Rewrite files with Prettier                                     |

Run `npm run format` before committing — CI enforces `prettier --check .`, which `npm run lint`
runs alongside ESLint.

## Project layout

```text
batchday/
├── .github/workflows/ci.yml   # lint → typecheck → test → build → smoke
├── index.html                 # Vite entry document
├── server/                    # Polka API, deterministic store, production entry
├── src/client/                # React 19 app (Vite root sources)
├── src/shared/types.ts        # Shared domain contract
├── tsconfig.json              # Client + tooling typecheck (no emit)
├── tsconfig.server.json       # Server build: emits dist/server (plus dist/src/shared)
└── vite.config.ts             # Vite + Vitest config, /api proxy, dist/client output
```

Two conventions keep the build simple:

- Vite uses the repository root as its root and `index.html` as the entry; the client
  bundle is written to `dist/client`.
- The server compiles to ESM in `dist/server` (shared modules land in `dist/src/shared`) and
  runs under plain Node. Relative imports should use explicit `.js` extensions, for example
  `import { MealStore } from './store.js'` or `import type { Meal } from '../src/shared/types.js'`;
  the build resolves extensionless imports too, so both styles stay runnable in `dist/`.

## Tech stack

React 19, Vite, TypeScript (`tsc` + `tsc-alias`), Polka 1, sirv, Node HTTP, Vitest, ESLint 9
(flat config), and Prettier.

## License

[MIT](LICENSE) © 2026 Batchday contributors
