# Mendery

Mendery is a local-first home repair queue. It turns the scattered list of
things around the house that need fixing into a calm, trackable queue: every job
gets a priority, a room, a parts checklist, a cost estimate, and an activity
trail you can trust.

- **Frontend:** Alpine.js 3 + Vite 7
- **Backend:** h3 1 on Node's HTTP server
- **Storage:** deterministic, in-memory (no database, no external services)

## Run it

Three commands, start to finish:

```bash
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:4173> in a browser.

Health check: <http://127.0.0.1:4173/api/health>

Requirements: Node.js 20.19 or newer (Vite 7 needs it), plus npm; CI runs Node 22.
`npm ci` installs everything else.

### Change the port

The production server listens on `PORT`, defaulting to `4173`:

```bash
PORT=8080 npm start
```

The app is then served from <http://127.0.0.1:8080> and the health endpoint from
<http://127.0.0.1:8080/api/health>.

## Local-first behavior

Mendery is meant to run on your own machine, so there are no external services,
no accounts, and no API keys to configure. Nothing leaves your computer and the
app never calls out to the network.

Data lives in memory inside the server process, seeded with a small deterministic
demo queue so the dashboard is never empty on a first run. That keeps the app
fast and reproducible: the same request sequence always produces the same
result, with stable IDs such as `repair-001`. The trade-off is that restarting
the server resets the queue to its seeded state - export or copy anything you
want to keep before you stop the process.

## Development

Run the Vite dev server for the dashboard:

```bash
npm run dev
```

Vite serves the frontend on <http://127.0.0.1:5173> and proxies `/api` requests
to the backend on port `4173` (or `PORT`, if you set it). Start the backend in a
second terminal with `npm start` when you want live API data.

Production builds write to `dist/`, and `src/server/index.ts` serves that
directory plus the `/api` routes with an `index.html` fallback. `npm start`
after `npm run build` therefore runs exactly what you would deploy.

## Repair workflows

- **Capture** - add a repair with a title, room, category, priority, optional due
  date, estimated cost, and notes.
- **Triage** - filter by status or priority and sort the queue so urgent,
  unfinished work rises to the top while completed jobs sink out of the way.
- **Plan parts** - keep a parts checklist per repair and tick items off as you
  pick them up; costs roll up into a queue-wide estimate.
- **Work the job** - move a repair through `backlog`, `scheduled`,
  `in-progress`, and `completed`, one click at a time.
- **Keep the trail** - every creation, edit, status change, and part update is
  appended to an activity trail you can scan from the dashboard.

Status values are `backlog`, `scheduled`, `in-progress`, and `completed`;
priorities are `low`, `medium`, and `high`; activity kinds are `created`,
`updated`, `status`, and `part`.

## API overview

All routes are JSON and live under `/api`. Requests and responses are plain
objects, so `curl` works fine:

```bash
curl http://127.0.0.1:4173/api/health
curl http://127.0.0.1:4173/api/repairs
```

| Method  | Route                            | Purpose                                                     |
| ------- | -------------------------------- | ----------------------------------------------------------- |
| `GET`   | `/api/health`                    | Liveness probe: `{ "status": "ok", "service": "mendery" }`. |
| `GET`   | `/api/repairs`                   | List every repair: `{ "repairs": [...] }`.                  |
| `POST`  | `/api/repairs`                   | Create a repair; responds `201` with `{ "repair": ... }`.   |
| `GET`   | `/api/repairs/:id`               | Fetch a single repair, including its parts.                 |
| `PATCH` | `/api/repairs/:id`               | Update editable fields, including `status`.                 |
| `POST`  | `/api/repairs/:id/parts`         | Add a checklist item from `{ "name": "..." }`.              |
| `PATCH` | `/api/repairs/:id/parts/:partId` | Tick a part off with `{ "complete": true }`.                |
| `GET`   | `/api/activity`                  | Recent workspace activity: `{ "activity": [...] }`.         |

Repair mutations return `{ "repair": ... }` with the updated record. Failures
come back as `{ "statusCode": 400, "statusMessage": "...", "message": "..." }`,
and unknown routes return `404`.

## Quality commands

| Command             | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `npm run lint`      | ESLint over TypeScript and config JS, then a Prettier format check. |
| `npm run typecheck` | Strict `tsc --noEmit` across `src`, `tests`, and the config files.  |
| `npm test`          | Vitest over `tests/**/*.test.ts` in a Node environment.             |
| `npm run build`     | Production Vite build into `dist/`.                                 |

CI runs the same gates on Node 22 - `npm ci`, lint, typecheck, test, build - and
then boots the production server and curls `/api/health` before tearing it down.

## Project layout

- `src/server/index.ts` - Node HTTP server: serves `dist/` and mounts the h3 API.
- `src/server/` - h3 routes, the in-memory store, and the domain logic.
- `src/client/` - Alpine.js dashboard components and styles.
- `src/shared/` - types and value lists shared by both sides.
- `tests/` - Vitest suites.
- `dist/` - Vite build output (generated, git-ignored).

## License

MIT - see [LICENSE](LICENSE).
