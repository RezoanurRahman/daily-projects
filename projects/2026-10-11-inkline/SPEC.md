# Inkline - Product and Engineering Specification

Status: living contract for every builder working in this repository.
Audience: the studio manager (the user) and the engineers implementing the client, API and storage.

## 1. Product summary

Inkline is a durable print-studio production desk. A single studio manager uses it to keep the
shop's clients, print jobs, presses, press bookings, materials and material reservations in one
workspace, and to see an auditable trail of what happened to every job.

The three advanced rules that define the product are:

1. **Conflict-aware press scheduling** - overlapping bookings for the same press are impossible.
2. **Inventory-safe reservations** - reservations can never take availability below zero.
3. **Auditable job status transitions** - jobs only move along an allowed status graph, and every
   accepted transition is appended to the activity ledger.

No external services are used: no hosted database, queue, auth provider or analytics. The whole app
runs as one Node process serving a Vue client and a JSON API backed by one SQLite file.

## 2. The user

**Persona.** Maren runs a two-press print studio with a handful of regular clients. She quotes jobs,
schedules presses, keeps paper and ink in stock, and needs to answer "what happened to this job?"
weeks later. She works from a laptop in the front office and occasionally from a tablet at the press.

**Jobs to be done.**

- Keep client details in one place, connected to every job and quote for that client.
- Move a job from enquiry to delivery without losing the thread of what changed and when.
- Book press time without double-booking a machine, and see the day's schedule at a glance.
- Reserve paper and ink for a job without promising inventory that is not there.
- Review a job's history before a client calls about it.

**Explicit non-users.** No accountant, no shop-floor operator logins, no API consumers. Inkline has
no authentication and assumes one trusted operator on one trusted machine (see Limitations).

## 3. Connected workflow acceptance criteria

The five workflows below are the acceptance test of the product. They are deliberately connected:
each one starts from data the previous workflow produced, and they are exercised end-to-end by
`tests/e2e/**` against the production build.

### WF-1 `feat(clients): onboard a client and open a job`

- Given an empty desk, the manager creates client _Bright Harbor Coffee_ with name and optional
  email/company; the client appears in the client list and is persisted in SQLite.
- The manager opens a job for that client: the server assigns the next job code (`JOB-1001`,
  `JOB-1002`, ...), the job starts in `draft`, and the job appears in the jobs queue for its client.
- A job cannot be created without a valid client; a missing or unknown `clientId` returns
  `400 VALIDATION_ERROR` and the form shows the message next to the client field.
- Boundary: a name shorter than 1 or longer than 120 characters, a malformed email, or a quantity
  outside `1..1_000_000` is rejected; the previously typed values stay in the form.
- Jobs are reachable at `/jobs/:id`, and the jobs list can be filtered by status and client.

### WF-2 `feat(schedule): book press time without overlaps`

- Starting from an approved job (WF-1), the manager books press _Heidelberg SX 74_ for
  `2026-10-12T09:00:00Z`-`2026-10-12T12:00:00Z`; the booking is created with status `scheduled`.
- Posting a second booking for the same press that overlaps that window (fully contained, straddling,
  or exactly equal) returns `409 PRESS_BOOKING_CONFLICT` and lists the conflicting booking; the
  conflict is shown on the schedule screen without discarding the form input.
- Boundary: a booking that starts exactly when the previous one ends (`12:00Z`) is **accepted**;
  bookings on other presses, and cancelled bookings, never conflict.
- The manager reschedules a booking; the same overlap rule is re-checked, and the success state shows
  the new window.
- Booking a press whose status is `maintenance` or `offline` returns `409 PRESS_UNAVAILABLE`.
- Booking a job in `draft`, `quoted`, `cancelled` or `completed` returns `409 JOB_NOT_BOOKABLE`.
- Starting work sets the booking to `in_progress`; finishing sets `completed`; a booking can be
  cancelled from `scheduled` or `in_progress`, after which its slot is free again.

### WF-3 `feat(inventory): reserve materials against real availability`

- Given material _Matte poster paper 200gsm_ with stock 1200 sheets and no reservations, the manager
  reserves 250 sheets for a job; the reservation is `reserved` and material availability drops from
  1200 to 950 without changing physical stock.
- Reserving 1000 more sheets (only 950 available) returns `409 INSUFFICIENT_STOCK` with
  `details: { materialId, requested: 1000, available: 950 }`; the reservation is not created and the
  stock is unchanged - availability can never go negative.
- Reserved quantity is held across restarts: the availability shown after a server restart is still 950.
- Consuming the reservation decrements physical stock by 250 (stock 1200 → 950) and finalises the
  reservation as `consumed`.
- Releasing a reservation returns its quantity to availability without touching physical stock.
- Consuming or releasing a reservation twice returns `409 RESERVATION_FINALIZED`.
- Editing a material's `stockQty` below the currently reserved quantity returns
  `409 STOCK_BELOW_RESERVED`.

### WF-4 `feat(jobs): enforce and audit the status graph`

- From `approved`, the manager transitions a job to `scheduled`; the response includes the updated
  job and the transition is appended to the activity ledger with `fromStatus`/`toStatus`.
- Transitions outside the allowed graph - such as `draft` → `completed` or `completed` → `draft` -
  return `409 JOB_STATUS_TRANSITION_INVALID` with `details: { from, to, allowed }`, and neither the
  job nor the ledger changes.
- `scheduled` requires at least one active booking for the job; `in_production` requires a booking
  that is `in_progress`. Violations return `409 JOB_BOOKING_REQUIRED` with the reason.
- Completing a job consumes its `reserved` reservations in the same transaction; cancelling a job
  releases them. Both effects appear in the ledger.
- The job detail view renders the ledger as a timeline; after a rejected transition an error state is
  shown and the job remains in its old status on screen and on disk.

### WF-5 `feat(dashboard): see the desk, and prove it survived`

- The dashboard shows jobs by status, today's and upcoming bookings, low-stock materials and the ten
  most recent activity entries; every number is derived from the live API, never from hardcoded data.
- The activity feed shows the WF-1..WF-4 events in reverse-chronological order with actor-free but
  complete descriptions ("Job JOB-1001 moved from approved to scheduled").
- After `npm run build && npm start` is restarted, all workflow data (clients, jobs, bookings,
  reservations, activity) is still there; only `INKLINE_SEED=0` on a fresh database starts empty.
- Deleting a client with jobs returns `409 CLIENT_HAS_JOBS`; deleting a press with non-cancelled
  bookings returns `409 PRESS_HAS_BOOKINGS`; deleting a material with any reservation returns
  `409 MATERIAL_IN_USE`.
- Every list screen has loading, empty, error and success states (section 10), and the desk stays
  usable at 360px width.

## 4. API contract

### 4.1 Conventions

- Base path `/api`; JSON request and response bodies only; `content-type: application/json`.
- Success responses return the resource (object or array) directly - no wrapper object.
- Errors always return the same envelope and an appropriate status code:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "quantity must be an integer between 1 and 1000000",
    "details": { "field": "quantity" }
  }
}
```

- Validation is strict and server-authoritative: unknown body keys are rejected, path ids must be
  positive integers, timestamps must be ISO-8601 (any offset is normalised to UTC `Z`), and no
  endpoint accepts a field it does not document.
- Requests are limited to 64kb JSON bodies. Unknown `/api/*` routes return `404 NOT_FOUND`;
  unknown non-`/api` GET routes return the SPA shell (`200 text/html`).
- Requests are transactional where the rules require it (sections 6 and 7). A failed rule change
  leaves no partial writes and no ledger entries.

### 4.2 Error codes

| Code                                | HTTP | Meaning                                                         |
| ----------------------------------- | ---- | --------------------------------------------------------------- |
| `VALIDATION_ERROR`                  | 400  | Body/path/query failed validation (`details.field` when known). |
| `NOT_FOUND`                         | 404  | Resource or route does not exist.                               |
| `PRESS_BOOKING_CONFLICT`            | 409  | Overlapping booking for the same press.                         |
| `PRESS_UNAVAILABLE`                 | 409  | Press is `maintenance` or `offline`.                            |
| `JOB_NOT_BOOKABLE`                  | 409  | Job status does not allow a booking.                            |
| `JOB_BOOKING_REQUIRED`              | 409  | Transition needs an active / in-progress booking.               |
| `JOB_STATUS_TRANSITION_INVALID`     | 409  | Edge not in the status graph (section 8).                       |
| `JOB_DELETE_FORBIDDEN`              | 409  | Only `draft`, `quoted` or `cancelled` jobs can be deleted.      |
| `BOOKING_STATUS_TRANSITION_INVALID` | 409  | Edge not in the booking status graph.                           |
| `INSUFFICIENT_STOCK`                | 409  | Reservation or stock change would break availability.           |
| `STOCK_BELOW_RESERVED`              | 409  | `stockQty` edit below reserved quantity.                        |
| `RESERVATION_FINALIZED`             | 409  | Consume/release on a non-`reserved` reservation.                |
| `JOB_NOT_RESERVABLE`                | 409  | Job is `cancelled` or `completed`.                              |
| `CLIENT_HAS_JOBS`                   | 409  | Client deletion blocked by existing jobs.                       |
| `PRESS_HAS_BOOKINGS`                | 409  | Press deletion blocked by non-cancelled bookings.               |
| `MATERIAL_IN_USE`                   | 409  | Material deletion blocked by reservations.                      |
| `INTERNAL_ERROR`                    | 500  | Unexpected failure; logged server-side, never a stack trace.    |

### 4.3 Endpoints

`GET /api/health` → `200 { status: "ok", version, uptimeSeconds, dbFile, seeded, now }`.
Used by CI and `scripts/start-e2e.mjs` readiness probing.

`GET /api/dashboard` → `200 { totals: { clients, jobs, presses, materials }, jobsByStatus,
activeBookings, upcomingBookings[5], lowStockMaterials[], recentActivity[10] }`.

Clients

| Route                     | Notes                                                                |
| ------------------------- | -------------------------------------------------------------------- |
| `GET /api/clients`        | Optional `search` (name/company substring). Ordered by `name` asc.   |
| `POST /api/clients`       | Fields: `name` (required), `company?`, `email?`, `phone?`, `notes?`. |
| `GET /api/clients/:id`    | `404` when missing.                                                  |
| `PATCH /api/clients/:id`  | Same fields as create, all optional, at least one key.               |
| `DELETE /api/clients/:id` | `204`; `409 CLIENT_HAS_JOBS` when the client has jobs.               |

Jobs

| Route                            | Notes                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/jobs`                  | Filters `status`, `clientId`, `search` (code/title); newest first.                                                                                  |
| `POST /api/jobs`                 | Fields: `clientId` (required), `title` (required), `quantity`, `priority?`, `dueDate?`, `notes?`. Creates in `draft` with a server-assigned `code`. |
| `GET /api/jobs/:id`              | `404` when missing.                                                                                                                                 |
| `PATCH /api/jobs/:id`            | Editable: `clientId`, `title`, `quantity`, `priority`, `dueDate`, `notes`.                                                                          |
| `DELETE /api/jobs/:id`           | `204`; `409 JOB_DELETE_FORBIDDEN` outside `draft`/`quoted`/`cancelled`.                                                                             |
| `POST /api/jobs/:id/transitions` | Body `{ to, note? }`; returns the updated job; applies section 8.                                                                                   |
| `GET /api/jobs/:id/activity`     | Ledger entries for the job, newest first.                                                                                                           |

Presses and bookings

| Route                      | Notes                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /api/presses`         | Ordered by `name` asc.                                                                         |
| `POST /api/presses`        | Fields: `name` (required), `type`, `hourlyRateCents`, `status?`, `maxSheetWidthMm?`, `notes?`. |
| `GET /api/presses/:id`     | `404` when missing.                                                                            |
| `PATCH /api/presses/:id`   | Same fields, all optional.                                                                     |
| `DELETE /api/presses/:id`  | `204`; `409 PRESS_HAS_BOOKINGS` when non-cancelled bookings exist.                             |
| `GET /api/bookings`        | Filters `pressId`, `jobId`, `status`, `from`, `to`; ordered by `startsAt` asc.                 |
| `POST /api/bookings`       | Fields: `pressId`, `jobId`, `startsAt`, `endsAt`, `notes?`. Applies rules R-1..R-3.            |
| `GET /api/bookings/:id`    | `404` when missing.                                                                            |
| `PATCH /api/bookings/:id`  | Either `{ status }` or `{ startsAt, endsAt }` (both), optionally with `notes`.                 |
| `DELETE /api/bookings/:id` | Soft cancel: returns `200` with the booking in status `cancelled`.                             |

Materials and reservations

| Route                                | Notes                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `GET /api/materials`                 | Optional `lowStock=true`; each item adds `reservedQty`, `availableQty`, `lowStock`.  |
| `POST /api/materials`                | Fields: `name`, `sku`, `unit`, `stockQty`, `reorderLevel?`, `unitCostCents?`.        |
| `GET /api/materials/:id`             | `404` when missing.                                                                  |
| `PATCH /api/materials/:id`           | Any of `name`, `sku`, `unit`, `stockQty`, `reorderLevel`, `unitCostCents`; rule R-5. |
| `DELETE /api/materials/:id`          | `204`; `409 MATERIAL_IN_USE` when reservations exist.                                |
| `GET /api/reservations`              | Filters `jobId`, `materialId`, `status`; newest first.                               |
| `POST /api/reservations`             | Fields: `jobId`, `materialId`, `quantity`. Applies rules R-4 and R-6.                |
| `POST /api/reservations/:id/consume` | Finalises as `consumed` and decrements `stockQty`.                                   |
| `POST /api/reservations/:id/release` | Finalises as `released`; availability returns.                                       |

Activity

| Route               | Notes                                                                         |
| ------------------- | ----------------------------------------------------------------------------- |
| `GET /api/activity` | Filters `entityType`, `entityId`, `limit` (1..200, default 50); newest first. |

### 4.4 Field validation summary

| Field                    | Rule                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `name`, `title`          | Trimmed, 1..120 characters (client `name` and job `title`).                         |
| `email`                  | Optional; `\S+@\S+\.\S+`, max 200 characters.                                       |
| `phone`, `notes`         | Optional; max 40 / 2000 characters.                                                 |
| `quantity` (job)         | Integer `1..1_000_000`, default 1.                                                  |
| `priority`               | One of `low`, `normal`, `high`, `rush`; default `normal`.                           |
| `dueDate`                | Optional `YYYY-MM-DD`, must be a real calendar date.                                |
| `startsAt`/`endsAt`      | ISO-8601 with timezone; normalised to UTC; duration 15min..7d; `startsAt < endsAt`. |
| Press `type`             | One of `offset`, `digital`, `inkjet`, `uv`, `riso`.                                 |
| Press `status`           | One of `available`, `in_use`, `maintenance`, `offline`; default `available`.        |
| `hourlyRateCents`        | Integer `0..1_000_000`; default 0.                                                  |
| `stockQty`               | Integer `0..100_000_000`; `reorderLevel` integer `0..100_000_000`, default 0.       |
| `unitCostCents`          | Integer `0..100_000_000`; default 0.                                                |
| Material `unit`          | One of `sheet`, `ml`, `kg`, `m2`.                                                   |
| `sku`                    | Uppercase `A-Z0-9-` (2..24), unique across materials.                               |
| `quantity` (reservation) | Integer `1..stockQty`; must satisfy rule R-4.                                       |
| `limit`                  | Integer `1..200`.                                                                   |

## 5. Relational data model

SQLite, WAL mode, `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`. Money is always integer cents;
timestamps are ISO-8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`); job `dueDate` is a `YYYY-MM-DD`
string. Every table has `created_at` and `updated_at` (except the append-only ledger, which only has
`created_at`). Migrations are idempotent `CREATE TABLE IF NOT EXISTS` statements tracked in
`schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`.

| Table                   | Columns and constraints                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clients`               | `id INTEGER PK AUTOINCREMENT`, `name TEXT NOT NULL`, `company TEXT`, `email TEXT`, `phone TEXT`, `notes TEXT`, timestamps.                                                                                                                                                                                                                                                                                             |
| `jobs`                  | `id INTEGER PK`, `code TEXT NOT NULL UNIQUE`, `client_id INTEGER NOT NULL REFERENCES clients(id)`, `title TEXT NOT NULL`, `status TEXT NOT NULL CHECK (draft,quoted,approved,scheduled,in_production,quality_check,completed,cancelled)`, `priority TEXT NOT NULL CHECK (low,normal,high,rush)`, `quantity INTEGER NOT NULL CHECK (>0)`, `due_date TEXT`, `notes TEXT`, `status_changed_at TEXT NOT NULL`, timestamps. |
| `presses`               | `id INTEGER PK`, `name TEXT NOT NULL`, `type TEXT NOT NULL CHECK (offset,digital,inkjet,uv,riso)`, `status TEXT NOT NULL CHECK (available,in_use,maintenance,offline)`, `hourly_rate_cents INTEGER NOT NULL CHECK (>=0)`, `max_sheet_width_mm INTEGER`, `notes TEXT`, timestamps.                                                                                                                                      |
| `press_bookings`        | `id INTEGER PK`, `press_id INTEGER NOT NULL REFERENCES presses(id)`, `job_id INTEGER NOT NULL REFERENCES jobs(id)`, `starts_at TEXT NOT NULL`, `ends_at TEXT NOT NULL`, `status TEXT NOT NULL CHECK (scheduled,in_progress,completed,cancelled)`, `notes TEXT`, timestamps, `CHECK (starts_at < ends_at)`.                                                                                                             |
| `materials`             | `id INTEGER PK`, `name TEXT NOT NULL`, `sku TEXT NOT NULL UNIQUE`, `unit TEXT NOT NULL CHECK (sheet,ml,kg,m2)`, `stock_qty INTEGER NOT NULL CHECK (>=0)`, `reorder_level INTEGER NOT NULL CHECK (>=0)`, `unit_cost_cents INTEGER NOT NULL CHECK (>=0)`, timestamps.                                                                                                                                                    |
| `material_reservations` | `id INTEGER PK`, `job_id INTEGER NOT NULL REFERENCES jobs(id)`, `material_id INTEGER NOT NULL REFERENCES materials(id)`, `quantity INTEGER NOT NULL CHECK (>0)`, `status TEXT NOT NULL CHECK (reserved,consumed,released)`, timestamps.                                                                                                                                                                                |
| `activity_events`       | `id INTEGER PK`, `entity_type TEXT NOT NULL CHECK (client,job,press,booking,material,reservation)`, `entity_id INTEGER NOT NULL`, `action TEXT NOT NULL`, `from_status TEXT`, `to_status TEXT`, `message TEXT NOT NULL`, `created_at TEXT NOT NULL`. Append-only: no update or delete endpoint.                                                                                                                        |

Indices: `jobs(client_id)`, `jobs(status)`, `press_bookings(press_id, starts_at)`,
`press_bookings(job_id)`, `material_reservations(material_id, status)`,
`material_reservations(job_id)`, `activity_events(created_at DESC)`, `activity_events(entity_type, entity_id)`.

Domain invariants (asserted in storage code and covered by integration tests):

- `I-1` Availability is never negative: `stock_qty - SUM(quantity)` over `reserved` reservations of a
  material is always `>= 0`.
- `I-2` A press has no two non-cancelled bookings whose half-open intervals overlap (section 6).
- `I-3` Only graph edges in section 8 change `jobs.status`, and each accepted change appends exactly
  one `activity_events` row with `from_status` and `to_status`.
- `I-4` Finalised reservations never change again (`reserved` -> `consumed` | `released` once).
- `I-5` Deleting a client, press, job or material can never orphan rows; blocked deletes return the
  documented `409` code instead.

## 6. Scheduling overlap rule (R-1, R-2, R-3)

Bookings use **half-open intervals** `[startsAt, endsAt)` on a single press. Two bookings conflict
when `existing.startsAt < candidate.endsAt AND candidate.startsAt < existing.endsAt`. Consequences:

- A booking that starts exactly when another ends does **not** conflict (touching boundaries are
  legal, so back-to-back production days work).
- Containment, equality and partial overlaps all conflict.
- Only bookings whose status is `scheduled` or `in_progress` participate; `completed` and `cancelled`
  bookings never block a slot.
- Presses are independent: the same window on a different press is always fine.

Rules enforced inside a single `BEGIN IMMEDIATE` transaction for create, reschedule and status
changes: (R-1) reject conflicts with `409 PRESS_BOOKING_CONFLICT` and `details.conflicts` listing the
offending bookings; (R-2) reject bookings on a press whose status is `maintenance` or `offline` with
`409 PRESS_UNAVAILABLE`; (R-3) only `approved`, `scheduled`, `in_production` and `quality_check` jobs
can be booked, otherwise `409 JOB_NOT_BOOKABLE`. Because the check and the insert share one
transaction, concurrent requests cannot create a double booking.

Booking status graph: `scheduled` -> `in_progress` | `cancelled`; `in_progress` -> `completed` |
`cancelled`; `completed` and `cancelled` are terminal. Any other edge (including same -> same)
returns `409 BOOKING_STATUS_TRANSITION_INVALID`.

## 7. Reservation transaction rule (R-4, R-5, R-6, R-7)

All stock decisions happen inside `BEGIN IMMEDIATE` transactions on the single SQLite writer, so a
reservation cannot race a stock edit or another reservation.

**R-4 - reserve.** `availableQty = materials.stock_qty - SUM(quantity)` of that material's
`reserved` reservations. In one transaction: load the material (`404`/`VALIDATION_ERROR` when
unknown), verify `1 <= quantity <= availableQty`, insert the `reserved` reservation, append the
activity entry, commit. When `quantity > availableQty` the transaction rolls back and returns
`409 INSUFFICIENT_STOCK` with `details: { materialId, requested, available }`. Availability is
computed from the ledger of reservations, never cached in a column, so it can never drift.

**R-5 - stock edits.** `PATCH /api/materials/:id` with a new `stockQty` must keep invariant `I-1`;
otherwise `409 STOCK_BELOW_RESERVED` with `details: { materialId, stockQty, reservedQty }`.

**R-6 - finalise once.** `consume` requires status `reserved`; it sets `consumed`, decrements
`materials.stock_qty` by the reserved quantity, and appends an activity entry - all in one
transaction. `release` requires status `reserved`, sets `released` and appends activity. Any other
starting status returns `409 RESERVATION_FINALIZED`. Consuming is always safe because `I-1` guarantees
physical stock covers every reserved quantity.

**R-7 - job lifecycle side effects.** Job transitions that end a job's reservation needs run in the
same transaction as the status change: `cancelled` releases every `reserved` reservation of the job;
`completed` consumes every `reserved` reservation of the job. Each affected reservation gets its own
activity entry, and the job transition entry is appended once.

## 8. Allowed job status transition graph

```text
draft          -> quoted | cancelled
quoted         -> approved | draft | cancelled
approved       -> scheduled | quoted | cancelled
scheduled      -> in_production | approved | cancelled
in_production  -> quality_check | cancelled
quality_check  -> completed | in_production | cancelled
completed      -> (terminal)
cancelled      -> (terminal)
```

`POST /api/jobs/:id/transitions` with `{ "to": <status> }` enforces:

1. The edge must exist in the graph above, including the backward edges (`quoted` -> `draft`,
   `approved` -> `quoted`, `scheduled` -> `approved`, `quality_check` -> `in_production` for rework).
   Same-status "transitions" are invalid. Otherwise `409 JOB_STATUS_TRANSITION_INVALID` with
   `details: { from, to, allowed: [...] }`.
2. `-> scheduled` requires at least one booking for the job with status `scheduled` or `in_progress`.
3. `-> in_production` requires at least one booking for the job with status `in_progress`.
   Violations return `409 JOB_BOOKING_REQUIRED` with `details: { jobId, reason }` where `reason` is
   `no_active_booking` or `no_in_progress_booking`.
4. Accepted transitions update `status`, `status_changed_at`, `updated_at`, append one ledger entry
   (`action: "status_changed"`, `from_status`, `to_status`, human message), and apply R-7.

`GET /api/jobs/:id/activity` returns the ledger newest-first and is the source of truth for the job
timeline UI. Ledger rows are immutable: no endpoint updates or deletes them.

## 9. Seed and persistence behaviour

**File.** `INKLINE_DB_FILE` (default `.data/inkline.sqlite`), resolved relative to the process working
directory. The parent directory is created on boot. WAL mode creates `-wal`/`-shm` siblings.

**Boot sequence.** 1) open the database, 2) apply idempotent migrations, 3) when `INKLINE_SEED` is not
`0` **and** the `clients` table is empty, insert the deterministic starter dataset below, 4) start the
HTTP server and log the listening URL and database path. Re-running never duplicates seed rows.

**Starter dataset.** Made for a first-run desk that can be explored immediately:

| Entity       | Values                                                                                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clients      | `Bright Harbor Coffee`, `Northside Zine Collective`, `Aster & Vine Botanicals`                                                                                                                            |
| Presses      | `Heidelberg SX 74` (offset, 8500 c/h, available), `Epson SureColor P9000` (inkjet, 4200, available), `Roland VersaUV LEF2` (uv, 6100, maintenance)                                                        |
| Materials    | `Cover board 300gsm` (`BOARD-300`, sheet, stock 400, reorder 100), `Matte poster paper 200gsm` (`PAPER-200`, sheet, stock 1200, reorder 300), `UV ink black` (`INK-UV-BLK`, ml, stock 5000, reorder 1000) |
| Jobs         | `JOB-1001` (Bright Harbor, approved, qty 500), `JOB-1002` (Northside, scheduled, qty 250), `JOB-1003` (Aster & Vine, quoted, qty 100)                                                                     |
| Bookings     | `JOB-1002` on `Heidelberg SX 74`, next day 09:00-12:00 UTC, `scheduled`                                                                                                                                   |
| Reservations | `JOB-1002` reserves 250 sheets of `PAPER-200` (available 950)                                                                                                                                             |
| Activity     | one `created` entry per seeded row, plus the `status_changed` entry for `JOB-1002`                                                                                                                        |

IDs are insertion-ordered (`1, 2, 3`), so seeded references are stable. Timestamps are generated at
seed time; the seeded booking is always in the future relative to boot.

**Persistence.** Restarts reuse the same file; nothing is re-created or re-seeded. Resetting means
stopping the server and deleting the database file (and its `-wal`/`-shm` siblings).

**E2E isolation.** `scripts/start-e2e.mjs` deletes `.tmp/inkline-e2e.sqlite*`, starts
`dist/server/server/server.js` with `INKLINE_DB_FILE=.tmp/inkline-e2e.sqlite`, `PORT=4173`,
`INKLINE_SEED=1`, then forwards SIGINT/SIGTERM. Playwright uses `reuseExistingServer: false`, so no
stale server or stale data can influence a run. E2E specs may rely on the seeded baseline but must
create their own uniquely-suffixed entities for anything they mutate.

## 10. Accessibility and UI states

The desk is a keyboard-and-screen-reader usable application, not a demo board.

**Structure and navigation**

- One `main` landmark per route, a `nav` for the desk sections, and a "Skip to content" link as the
  first focusable element.
- Every route sets a descriptive `document.title` (`Inkline - Jobs`) and moves focus to the page `h1`
  after navigation.
- Client-side routes: `/` (dashboard), `/jobs`, `/jobs/:id`, `/clients`, `/presses`, `/materials`,
  `/activity`. Unknown paths render a not-found view with a link back to the dashboard.

**Forms and controls**

- Every input, select and textarea has a visible `<label>`; icon-only buttons have `aria-label`.
- Required fields set `aria-required="true"`; field errors render adjacent text linked with
  `aria-describedby`, and the field gets `aria-invalid="true"`.
- Submitting disables the submit button and shows a pending label ("Saving..."); server validation
  messages from `details.field` are surfaced on the matching field, and the first invalid field
  receives focus.
- Inputs are keyboard-complete: numeric and date fields accept typed entry, selects support arrow
  keys, and no action requires a pointer.

**Feedback states** - every data view implements all four states, driven by the real API:

- **Loading**: `aria-busy="true"` on the region plus a text status ("Loading jobs...") - never a
  blank screen.
- **Empty**: a short explanation and the primary action ("No jobs yet - create the first job").
- **Error**: an alert showing the API `error.message` and a "Try again" button that refetches.
- **Success**: inline confirmation next to the affected record and a polite live-region toast
  (`aria-live="polite"`); destructive actions confirm first and announce the result.

**Data display**

- Tables use `<caption>` or `aria-labelledby`, `<th scope="col">`, and buttons (not clickable rows)
  for row actions. Statuses are text badges - colour is never the only signal, and contrast is at
  least 4.5:1.
- The schedule view shows press bookings as an ordered list of time ranges with a visible text label,
  so overlapping-slot information is available without colour.
- Visible focus indicator (2px outline) on all interactive elements; focus order follows DOM order.

**Dialogs, motion, responsiveness**

- Dialogs use `role="dialog"`, `aria-modal="true"`, a labelled heading, focus trap, `Escape` to
  close, and focus return to the invoking control.
- Motion respects `prefers-reduced-motion`; animations are never required to understand state.
- Layout adapts: three-column desk at >=1024px, two columns from 768-1023px, single stacked column
  below 768px with full-width primary actions. At 360px width there is no horizontal scrolling.
- Time inputs display local time but transmit UTC ISO strings; the schedule labels the timezone.

## 11. Testing strategy

Gates (exact commands): `npm run test:unit`, `npm run test:integration`, `npm run test:e2e`, run in
that order after `npm run lint && npm run format:check` and `npm run typecheck`. CI runs the full
sequence plus a production start with a `/api/health` probe.

**Unit - `tests/unit/**/*.{test,spec}.ts` plus co-located `src/**/*.{test,spec}.ts` (Vitest `unit` project, jsdom).**
no I/O: the transition graph (every allowed edge and a table of invalid pairs), interval-overlap
helpers (equal, contained, straddling, touching, cancelled), availability arithmetic, validation
messages, currency/date formatting, and Vue components mounted with `@vue/test-utils` asserting
rendered states, accessible names and emitted events. Only the network boundary (`fetch`) is stubbed;
domain logic is never mocked. Include success, boundary and failure cases for each rule.

**Integration - `tests/integration/**/*.{test,spec}.ts` plus co-located `server/**` and `shared/**` tests (Vitest `integration` project, node).**
app created with `createApp({ dbFile, seed })` and driven through `supertest`, backed by a temporary
SQLite file per suite (`:memory:` is fine for read-only suites). Cover: the full happy path of each
endpoint group, validation failures (`400` with field details), missing resources (`404`), every
`409` rule code, transactional guarantees (over-reservation rejected with availability unchanged;
consume decrements stock; cancel releases; complete consumes), no double booking when two conflicting
bookings are posted back-to-back, migration/seed idempotency on re-open, and persistence across two
app instances sharing one database file. No mocks of storage or domain code.

**E2E - `tests/e2e/**/*.spec.ts` (Playwright, Chromium).** Runs against the production build served by
`npm run start:e2e` on `http://127.0.0.1:4173`. Cover the five workflows in section 3 through the real
UI, plus: deep-linking to `/jobs/:id`, a failed transition showing the error state without changing
the badge, keyboard-only form submission, focus return after a dialog closes, and a 390x844 viewport
pass during which no horizontal scrollbar appears. Tests use role/label locators, rely on Playwright
auto-waiting (no `waitForTimeout`), and create uniquely suffixed records instead of mutating seeded
rows. Serial execution (`workers: 1`) is intentional: all specs share one SQLite file.

**Determinism.** No wall-clock-dependent assertions beyond "future/past" helpers, no ordering
assumptions outside documented ORDER BY clauses, and every suite cleans up the rows it creates.

## 12. Architecture decisions

- **ADR-1 Single process, single port.** The Koa server serves the API and the built client from
  `dist/client`, with SPA fallback for non-`/api` GETs. One URL, no CORS, no reverse proxy.
- **ADR-2 ESM end to end.** `"type": "module"`, NodeNext compilation for server code, explicit `.js`
  extensions on relative imports in `server/**` and `shared/**`. The dev API runs through `tsx watch`.
- **ADR-3 Two TypeScript programs, strict everywhere.** `tsconfig.json` (bundler resolution, no emit,
  client + tests + configs, `@`/`@shared` aliases) and `tsconfig.server.json` (NodeNext, emits
  `dist/server`) both enable `strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch`, `isolatedModules` and `verbatimModuleSyntax`. Type-only imports must
  use `import type`.
- **ADR-4 SQLite as the only store.** `better-sqlite3` (synchronous, single writer) with WAL, foreign
  keys and `BEGIN IMMEDIATE` transactions. Availability and conflicts are decided inside those
  transactions, never in the UI.
- **ADR-5 REST with a single error envelope.** Resources are returned directly; every failure uses
  `{ error: { code, message, details? } }` so the client has one error path for toast, field and
  retry states.
- **ADR-6 Ledger-first auditability.** `activity_events` is append-only and written in the same
  transaction as the mutation it describes.
- **ADR-7 Quality gates are executable contracts.** Lint (`typescript-eslint` type-aware for TS,
  `eslint-plugin-vue` for SFCs), Prettier, `vue-tsc` + `tsc`, Vitest projects, Playwright with a fresh
  seeded database per run. CI runs exactly these commands plus a production health probe.
- **ADR-8 No external services.** No auth provider, queue, cache, CDN or analytics. The only outbound
  dependency is the Chromium download for tests.

### 12.1 Interfaces other builders must implement

| Path                                    | Contract                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/client/main.ts`                    | Vite entry referenced by `index.html`; creates the Vue app, installs the router, mounts `#app`.                                                                                                                                                                                                                          |
| `src/client/App.vue`                    | Root shell: skip link, nav, router view, live region.                                                                                                                                                                                                                                                                    |
| `shared/types.ts`                       | Domain types and API envelopes used by client and server (`JobStatus`, `ApiError`, per-resource interfaces).                                                                                                                                                                                                             |
| `shared/validation.ts`                  | Pure validators returning `{ field, message }` issues; imported by server and unit tests.                                                                                                                                                                                                                                |
| `server/app.ts`                         | `export function createApp(options: { dbFile: string; seed?: boolean }): Koa` - builds the app, mounts `/api`, serves `dist/client`, SPA fallback.                                                                                                                                                                       |
| `server/server.ts`                      | Reads `PORT`/`HOST`/`INKLINE_DB_FILE`/`INKLINE_SEED`, calls `createApp`, listens. This file is compiled to `dist/server/server/server.js` and is what `npm start` runs.                                                                                                                                                  |
| `server/db.ts`                          | Opens the database, migrations, seed, `withImmediateTransaction(fn)`.                                                                                                                                                                                                                                                    |
| `server/routes/*.ts`                    | One router per resource, mounted under `/api`; validation + error codes per section 4.                                                                                                                                                                                                                                   |
| `tests/unit/**`, `tests/integration/**` | Vitest projects from `vite.config.ts`: `unit` runs `tests/unit/**` and co-located `src/**` tests in jsdom; `integration` runs `tests/integration/**` plus co-located `server/**` and `shared/**` tests in node. Name co-located tests `*.test.ts`/`*.spec.ts` so `tsconfig.server.json` keeps them out of `dist/server`. |
| `tests/e2e/**/*.spec.ts`                | Playwright specs; base URL and webServer come from `playwright.config.ts`.                                                                                                                                                                                                                                               |

Extra rules for implementers: no placeholder controls (every button performs its real action), no
static fixtures standing in for API data, no `any`/`@ts-expect-error`/lint suppressions, and no
direct DOM access outside Vue bindings. Errors from `fetch` must be unpacked through the shared error
envelope before they are displayed.

## 13. Limitations

- Single operator: no authentication, no roles, no per-user audit identity. The ledger says what
  changed, not who changed it.
- One studio, one currency (US dollars formatted from integer cents), English-only UI, UTC storage.
- SQLite single-writer: heavy concurrent write load is out of scope; the synchronous driver blocks the
  event loop during transactions (acceptable at desk scale).
- No file uploads, artwork previews, email, invoicing or payment tracking; jobs reference client data
  only.
- No pagination: lists load fully, guarded by documented `limit` caps only on activity and dashboard.
- Deleting records is limited by design (blocked deletes for referenced rows) and there is no undo;
  cancelling a booking or job is the reversible path.
- Conflict detection is exact-interval only: no setup/cleanup padding, operator availability or
  press speed modelling.
- The seeded booking is generated relative to boot time, so exact seeded timestamps differ per run;
  only relative expectations are valid in tests.
