# Parcel Pilot

Parcel Pilot is a local-first delivery dashboard for tracking household shipments, spotting
exceptions, and keeping recipients informed. It pairs a focused Preact workspace with a Restify
TypeScript API and seeded in-memory data, so you can run the whole product on one machine with no
database, no queue, and no external services.

## Stack

- **Frontend:** Preact 10 + Vite 7, TypeScript, ES modules
- **Backend:** Restify 11 JSON API, run directly from TypeScript with `tsx`
- **Storage:** in-memory store, seeded at boot (nothing is written to disk)
- **Runtime:** Node.js 20 or newer
- **Tooling:** ESLint (flat config), Prettier, Node's built-in test runner via `tsx`

## Quick start

Three commands from the repository root:

```bash
npm ci
npm run build
npm start
```

Then open <http://localhost:3000>. `npm start` serves the API and the built client from `dist/` on
the same port, so the dashboard and the API share an origin.

## Local in-memory behavior

Parcel Pilot keeps all state in the server process:

- The store is seeded with sample shipments and activity events when the server boots.
- Created, updated, and deleted shipments live only for the lifetime of that process.
- Restarting the server (or `npm start`) resets the data to the seed set.
- There is no authentication and no persistence layer; it is built for local exploration and demos.

## Development workflow (optional)

Run the API and the Vite dev server side by side for instant client reloads:

```bash
# terminal 1 - API + static server on http://localhost:3000
npm start

# terminal 2 - Vite dev server on http://localhost:5173 with hot reload
npm run dev
```

Browse <http://localhost:5173>. Vite proxies every `/api` request to `http://localhost:3000`, so the
client code always talks to the same relative `/api/*` paths in development and production. The dev
server streams the client from source, so it does not need `npm run build`; `npm start` does.

## Gate commands

| Command             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `npm run lint`      | ESLint over the repo, then `prettier --check .`            |
| `npm run typecheck` | `tsc --noEmit` against `src` and `vite.config.ts`          |
| `npm test`          | Node test runner through `tsx` over `src/server/*.test.ts` |
| `npm run build`     | Production client build into `dist/`                       |
| `npm start`         | Boots the API and serves `dist/` on port 3000              |

Run them in that order before handing off work; CI runs the same sequence, then boots `npm start`
and curls `/api/health` to prove the built app actually serves traffic.

## API

Base URL: `http://localhost:3000`. All requests and responses are JSON.

### `GET /api/health`

```json
{ "status": "ok", "service": "parcel-pilot" }
```

### `GET /api/dashboard`

Returns everything the dashboard needs in one round trip: the current shipments, the most recent
activity events (up to 20), and the timestamp the payload was generated.

```json
{
  "shipments": [
    {
      "id": "shp-1001",
      "trackingNumber": "NF-2290-1188",
      "carrier": "Northline Freight",
      "recipient": "Marco Bellini",
      "origin": "Milan, IT",
      "destination": "Zurich, CH",
      "status": "out_for_delivery",
      "priority": "standard",
      "eta": "2026-09-21T15:00:00.000Z",
      "note": "Leave with the building concierge.",
      "createdAt": "2026-09-19T08:30:00.000Z",
      "updatedAt": "2026-09-21T07:45:00.000Z"
    }
  ],
  "activity": [
    {
      "id": "act-5f4c",
      "shipmentId": "shp-1001",
      "action": "out_for_delivery",
      "detail": "Shipment is out for delivery in Zurich, CH.",
      "timestamp": "2026-09-21T07:45:00.000Z"
    }
  ],
  "generatedAt": "2026-09-21T09:20:00.000Z"
}
```

### `POST /api/shipments`

Accepts a `CreateShipmentInput` and returns the created `Shipment` with HTTP `201` and a `Location`
header pointing at the new resource. Every field except `id`, `createdAt`, and `updatedAt` belongs in
the request body:

```bash
curl -X POST http://localhost:3000/api/shipments \
  -H 'Content-Type: application/json' \
  -d '{
    "trackingNumber": "1Z999AA10123456784",
    "carrier": "UPS",
    "recipient": "Ada Lovelace",
    "origin": "Seattle, WA",
    "destination": "Portland, OR",
    "status": "in_transit",
    "priority": "standard",
    "eta": "2026-09-24T18:00:00.000Z",
    "note": "Leave at the front desk."
  }'
```

`status` is one of `in_transit`, `out_for_delivery`, `delivered`, `delayed`, or `exception`;
`priority` is `standard` or `priority`; `eta` is an ISO date string or `null`; `note` may be an empty
string. Registering a tracking number that already exists returns `400`.

### `PATCH /api/shipments/:id`

Accepts an `UpdateShipmentInput` - any non-empty subset of the fields above - and returns the updated
`Shipment` with HTTP `200`.

```bash
curl -X PATCH http://localhost:3000/api/shipments/shp-1001 \
  -H 'Content-Type: application/json' \
  -d '{ "status": "delivered" }'
```

### `DELETE /api/shipments/:id`

Removes the shipment and returns `{ "deleted": true }` with HTTP `200`.

```bash
curl -X DELETE http://localhost:3000/api/shipments/shp-1001
```

### Errors

Failures answer with the HTTP status and a small JSON body, for example:

```json
{ "error": "No shipment found with id \"shp-9999\"." }
```

Validation problems (`400`), unknown ids (`404`), malformed JSON bodies, and unknown `/api/*` routes
all use that shape. The exact field sets for `Shipment`, `CreateShipmentInput`, `UpdateShipmentInput`,
and `ActivityEvent` are defined once in `src/shared/types.ts`, which is the source of truth for both
the server and the client.

## Port and environment behavior

- The API listens on **port 3000** by default. Set `PORT` to run it elsewhere
  (for example `PORT=4000 npm start`).
- The Vite dev server listens on **port 5173** and proxies `/api` to `http://localhost:3000` by
  default. Override the target with `API_PROXY_TARGET=http://localhost:4000 npm run dev` when the
  API runs on a different port.
- `npm start` serves the client from `dist/`, so `npm run build` must run before the first start (or
  after any client change) for the built UI to be up to date. `dist/` is resolved relative to the
  working directory, so start the server from the repository root.
- The HTTP server binds `0.0.0.0`, which keeps it reachable from containers and port forwards.
- Requests that are not under `/api` fall through to the static handler: real files in `dist/` are
  served as-is and extensionless paths such as `/` fall back to `dist/index.html`.

## Architecture

```text
src/
  shared/types.ts      Domain types shared by the server and the client
  server/
    store.ts           In-memory shipment + activity store and seed data
    app.ts             Restify app: routes, JSON handling, static dist serving
    server.ts          Entry point that starts the HTTP server
  client/
    main.tsx           Preact bootstrap
    App.tsx            Dashboard UI
    api.ts             Typed fetch helpers for the /api endpoints
    styles.css         Dashboard styling
```

A request flows in one direction: the browser loads the Preact dashboard (from Vite in development,
from `dist/` in production), the dashboard calls `/api/dashboard` through the typed helpers in
`src/client/api.ts`, and the Restify routes in `src/server/app.ts` read and mutate the in-memory
store in `src/server/store.ts`. Mutations (create, update, delete) write an activity event next to
the shipment change, so the feed and the shipment list stay consistent within a single process.

## License

MIT - see [LICENSE](LICENSE). Copyright (c) 2026 Parcel Pilot contributors.
