# Inkline - Product and Engineering Specification

Status: acceptance contract for the shipped implementation. Every statement is checkable against
`src/**` and `tests/**`; section 4.5 lists what is deliberately not implemented so nobody builds
against a route that does not exist.

Audience: the studio manager (the user) and any engineer changing the client, API or storage.

## 1. Product summary

Inkline is a durable print-studio production desk. A single studio manager keeps the shop's clients,
print jobs, presses, press bookings, materials and material reservations in one workspace, and can
reconstruct what happened to a job weeks later from the activity ledger.

Three advanced rules define the product:

1. **Conflict-aware press scheduling.** Active bookings for the same press may not overlap, and
   neither may active bookings for the same job. Intervals are half-open `[startsAt, endsAt)`, so
   touching boundaries are legal.
2. **Inventory-safe reservations.** A reservation is accepted only when
   `sum(active reservations) + requested <= onHand`, decided inside one `BEGIN IMMEDIATE`
   transaction; availability is derived, never cached.
3. **Auditable job status transitions.** Jobs move only along the declared graph, and every accepted
   mutation appends one activity row in the same transaction as the change.

No external services are used: one Node process serves the Vue client and the Koa JSON API, backed by
one SQLite file.

## 2. The user

**Persona.** Maren runs a small print studio with three presses and a handful of regular clients. She
quotes jobs, books press time, keeps paper and ink in stock, and needs to answer "what happened to
this job?" weeks later. She works from a laptop in the front office and occasionally from a tablet on
the press floor.

**Jobs to be done.**

- Keep clients, quotes and jobs connected, and see each job's client at a glance.
- Move a job from enquiry to delivery along a constrained, audited lifecycle.
- Book press time without double-booking a machine (or the same job), and see the schedule.
- Reserve paper and ink against real availability, and release it again when plans change.
- Review workload, press utilisation and low stock in one overview, and export the job list.

**Explicit non-users.** No accountant, no shop-floor logins, no third-party API consumers. Inkline
has no authentication and assumes one trusted operator on one trusted machine (section 13).

## 3. Connected workflow acceptance criteria

Each workflow starts from data the previous one produced and is exercised by `tests/e2e/**` against
the production build, with unit/integration coverage underneath as noted.

### WF-1 `feat(dashboard): show the studio pulse from live data`

- The Overview renders totals, `jobsByStatus` for all eight statuses, jobs by process,
  delivered/cancelled counts, on-time delivery rate, average turnaround, press utilisation and
  material usage from `GET /api/dashboard` and `GET /api/analytics`.
- "Due soon" lists non-terminal jobs due today through +7 days, soonest first; "Upcoming bookings"
  lists up to five active bookings ending in the future; "Stock pressure" lists every material with
  `available <= reorderPoint`; "Recent activity" shows the newest ledger rows.
- Boundary: with no jobs, no bookings or no low stock the panels render their documented empty copy,
  not zeros-as-errors and not a blank screen.
- Failure: when the API is unreachable the view shows a `role="alert"` banner with a working "Try
  again" action, and the rest of the workspace stays navigable.
- E2E asserts the overview renders metrics and seeded rows from the real API; integration asserts the
  aggregate shapes and values.

### WF-2 `feat(jobs): create, edit and advance an audited job`

- The manager picks a client from `GET /api/clients` and submits title, process, quantity, due date
  and optional notes; the server assigns the next code from the numeric suffix (`JOB-2001`,
  `JOB-2002`, ...), stores the job in `draft` and returns the full detail.
- The detail panel edits `title`, `process`, `quantity`, `dueDate` and `notes` through
  `PATCH /api/jobs/:id`; the status is deliberately not editable there.
- The next-step button advances one legal status at a time through
  `draft -> quoted -> scheduled -> in_progress -> quality_check -> ready -> delivered`. Backward
  edges (`quoted -> draft`, `scheduled -> quoted`, `quality_check -> in_progress`) and the terminal
  `cancelled` are enforced by the API; the UI exposes the forward step plus a status badge.
- Every accepted create, edit and transition appends an activity row; the detail panel shows the
  job's activity newest-first with the server's message.
- Failure: an illegal move returns `409 INVALID_TRANSITION` with `details {from, to, allowed}`; an
  unknown job returns `404 NOT_FOUND`; invalid fields return `400 INVALID_INPUT` with `details.field`
  and the form keeps the typed values.
- Boundary: quantity is a positive integer, title is at most 120 trimmed characters, `dueDate` must
  be a real calendar date, and a `PATCH` that carries no editable field is rejected.

### WF-3 `feat(schedule): book press windows without conflicts, then cancel`

- The manager books a non-terminal job on an `available` press; the window is sent as UTC ISO
  timestamps and stored with status `active`.
- Overlap on the same press or on the same job returns `409 BOOKING_CONFLICT`, naming the conflicting
  booking and window; the dialog shows the message and keeps the typed values.
- Boundary: a booking that starts exactly when the existing one ends is accepted; bookings on other
  presses are independent; cancelled and completed bookings never block a slot.
- Failure: a terminal job (`delivered`/`cancelled`) or a press in `maintenance`/`offline` is rejected
  with `400 INVALID_INPUT`; `endsAt <= startsAt` is rejected before the transaction.
- The manager cancels an active booking through the confirmation dialog. `DELETE /api/bookings/:id`
  answers `204` with an empty body, retains the row as `cancelled`, frees the slot and writes a
  `booking_cancelled` activity row. Cancelling twice returns `400 INVALID_INPUT`.

### WF-4 `feat(inventory): create materials and reserve against availability`

- The manager creates a material (name, SKU, unit, on-hand, reorder point); SKUs are unique
  (`409 DUPLICATE`) and stored upper-cased.
- Reserving `q` for a job: the server loads the non-terminal job, computes
  `reserved = SUM(quantity)` over active reservations and accepts only when
  `q <= onHand - reserved`. Accepted reservations become `active` and immediately raise `reserved`
  and lower `available`; `onHand` never changes.
- A rejected reservation returns `409 INSUFFICIENT_STOCK` with
  `details {materialId, materialName, requested, available, unit}` and writes nothing.
- Releasing an active reservation (`DELETE /api/reservations/:id`, `204` empty body) sets `released`
  and the quantity returns to availability; releasing twice returns `400 INVALID_INPUT`.
- Boundary: seeded material 3 is the low-stock case (available 40, reorder point 150); E2E reserves
  and releases against a seeded material and proves an over-availability request leaves stock
  untouched.

### WF-5 `feat(export): download the job ledger and survive a restart`

- `GET /api/export/jobs.csv` returns `200 text/csv; charset=utf-8` with
  `Content-Disposition: attachment`, the header row
  `code,client,title,process,status,quantity,dueDate,press,createdAt,updatedAt`, one row per job
  ordered by code and RFC 4180 quoting for commas, quotes and newlines. This response is raw CSV, not
  enveloped.
- After stopping and restarting `npm start` (or closing and reopening the database), every created
  client, job, booking, reservation and activity row is still present; seeding is a no-op on a
  non-empty database.
- E2E covers job creation and reservation/release through the UI; integration covers job edits,
  successful booking creation and cancellation, CSV escaping and a close/reopen cycle on the same
  file; unit tests cover parent-directory creation and no re-seeding on reopen.

## 4. API contract

### 4.1 Conventions

- Base path `/api`; JSON in and out, except the CSV download.
- Success is always `{ "ok": true, "data": ... }`. Failure is always
  `{ "ok": false, "error": { "code": string, "message": string, "details"?: unknown } }`. Resources
  are never returned unwrapped, including single-resource reads.
- `DELETE /api/bookings/:id` and `DELETE /api/reservations/:id` answer `204` with an empty body;
  there is no envelope to parse.
- JSON bodies are limited to 32kb (`413 PAYLOAD_TOO_LARGE` above that) and must be JSON objects.
- Boundary validation is server-authoritative: path ids must match `^[1-9]\d*$`; enums, number
  ranges, string lengths and date forms are checked before the database is touched. Unknown body keys
  are ignored, not echoed and not rejected; each route reads only the fields it documents.
- Timestamps are ISO 8601 with a `T` separator; a missing timezone is treated as UTC and every
  timestamp is normalised to canonical `...Z` with milliseconds before storage or comparison.
- Unknown `/api/*` routes return `404 NOT_FOUND` in the envelope. A known path with an unsupported
  verb returns `405 METHOD_NOT_ALLOWED` with the `Allow` header. Non-`/api` GETs fall back to the
  built SPA shell (`dist/client/index.html`) when that build exists.
- Every rule-changing write runs in one `BEGIN IMMEDIATE` SQLite transaction; a rejected request
  leaves no partial rows and no activity entries.

### 4.2 Error codes

| Code                 | HTTP | Returned when                                                                              |
| -------------------- | ---- | ------------------------------------------------------------------------------------------ |
| `INVALID_INPUT`      | 400  | Boundary validation, malformed JSON, non-bookable press/job, cancelling/releasing twice.   |
| `NOT_FOUND`          | 404  | Unknown id or unknown `/api` route.                                                        |
| `METHOD_NOT_ALLOWED` | 405  | Known path, unsupported verb (`Allow` header set).                                         |
| `DUPLICATE`          | 409  | Unique constraint; currently a duplicate material SKU.                                     |
| `INVALID_TRANSITION` | 409  | Edge missing from the job status graph (`details {from, to, allowed}`).                    |
| `BOOKING_CONFLICT`   | 409  | Overlapping active booking on the same press or job (`details` names the booking).         |
| `INSUFFICIENT_STOCK` | 409  | Reservation would make availability negative (`details` has requested/available).          |
| `PAYLOAD_TOO_LARGE`  | 413  | JSON body above the 32kb limit.                                                            |
| `DATABASE_ERROR`     | 500  | Unexpected storage/server failure; the message is generic, details are logged server-side. |

Internal domain errors carry `VALIDATION_ERROR`, `NOT_FOUND`, `DUPLICATE`, `INVALID_TRANSITION`,
`BOOKING_CONFLICT` or `INSUFFICIENT_STOCK` and are mapped to the HTTP vocabulary above;
`VALIDATION_ERROR` and `INTERNAL_ERROR` never appear on the wire.

### 4.3 Endpoints

| Method and path                   | Request                                                                                                                     | Success                                                                                                           | Failures                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `GET /api/health`                 | -                                                                                                                           | `200 { status: "ok", storage: "sqlite" }`                                                                         | -                                                            |
| `GET /api/clients`                | `q`/`search` (≤120) substring over name, company, email                                                                     | `200 Client[]` ordered by name (NOCASE), id                                                                       | `400`                                                        |
| `POST /api/clients`               | `name` required ≤120; `company` ≤120, `email` ≤160 email-shaped, `phone` ≤40, `notes` ≤2000; blank -> `null`                | `201 Client`                                                                                                      | `400`                                                        |
| `PATCH /api/clients/:id`          | any subset of the create fields, at least one key                                                                           | `200 Client`                                                                                                      | `400`, `404`                                                 |
| `GET /api/jobs`                   | `status`, `process`, `clientId`, `q`/`search` (≤120 over code/title/client name), `dueAfter`, `dueBefore`                   | `200 JobListItem[]` ordered by dueDate, id                                                                        | `400`                                                        |
| `POST /api/jobs`                  | `clientId`, `title` ≤120, `process`, `quantity` positive integer, `dueDate`, `notes?` ≤2000                                 | `201 JobDetail`, status `draft`, server-assigned `code`                                                           | `400`, `404` unknown client                                  |
| `GET /api/jobs/:id`               | -                                                                                                                           | `200 JobDetail` (list fields plus `notes`, `deliveredAt`, `bookings[]`, `reservations[]`, `activity[]`, limit 50) | `400`, `404`                                                 |
| `PATCH /api/jobs/:id`             | `clientId`, `title`, `process`, `quantity`, `dueDate`, `notes`; a `status` key is rejected; at least one key                | `200 JobDetail`                                                                                                   | `400`, `404`                                                 |
| `POST /api/jobs/:id/status`       | `status`, `note?` ≤280                                                                                                      | `200 JobDetail`; stamps `deliveredAt` on `delivered`                                                              | `400`, `404`, `409 INVALID_TRANSITION`                       |
| `GET /api/presses`                | -                                                                                                                           | `200 Press[]` ordered by id                                                                                       | -                                                            |
| `GET /api/bookings`               | `pressId`, `jobId`, `status`, `from`, `to` (`from` = `endsAt > from`, `to` = `startsAt < to`)                               | `200 Booking[]` ordered by startsAt, id                                                                           | `400`                                                        |
| `POST /api/bookings`              | `jobId`, `pressId`, `startsAt`/`endsAt` (aliases `start`/`end`), `notes?` ≤2000; `endsAt > startsAt`                        | `201 Booking`, status `active`                                                                                    | `400`, `404`, `409 BOOKING_CONFLICT`                         |
| `DELETE /api/bookings/:id`        | -                                                                                                                           | `204` empty body; status becomes `cancelled`                                                                      | `400` not active, `404`                                      |
| `GET /api/materials`              | -                                                                                                                           | `200 Material[]` with computed `reserved`, `available`, `lowStock`, ordered by name (NOCASE), id                  | -                                                            |
| `POST /api/materials`             | `name` ≤120, `sku` ≤40 (upper-cased), `unit`, `onHand` ≥0 (`stockQuantity` alias), `reorderPoint` ≥0 (`reorderLevel` alias) | `201 Material`                                                                                                    | `400`, `409 DUPLICATE`                                       |
| `POST /api/jobs/:id/reservations` | `materialId`, `quantity` >0 (fractions allowed); optional `jobId` must equal the URL id                                     | `201 Reservation`                                                                                                 | `400` terminal job/mismatch, `404`, `409 INSUFFICIENT_STOCK` |
| `DELETE /api/reservations/:id`    | -                                                                                                                           | `204` empty body; status becomes `released`, `releasedAt` stamped                                                 | `400` already released, `404`                                |
| `GET /api/dashboard`              | -                                                                                                                           | `200 DashboardSummary`                                                                                            | -                                                            |
| `GET /api/analytics`              | -                                                                                                                           | `200 AnalyticsSummary`                                                                                            | -                                                            |
| `GET /api/activity`               | `limit` positive integer, default 50, capped 200                                                                            | `200 Activity[]` newest first                                                                                     | `400`                                                        |
| `GET /api/export/jobs.csv`        | no query filters                                                                                                            | `200 text/csv; charset=utf-8`, attachment                                                                         | -                                                            |

Core shapes from `src/shared/contracts.ts`: `JobListItem` carries `id`, `code`, `title`, `clientId`,
`clientName`, `clientEmail`, `process`, `status`, `quantity`, `dueDate` and timestamps; `JobDetail`
adds `notes`, `deliveredAt`, `bookings`, `reservations` and `activity`; `Material` adds computed
`reserved`, `available` and `lowStock`; `Reservation` carries `jobCode`, `materialName`, `unit`,
`releasedAt`; `Activity` carries `type`, `entityType`, `entityId`, `message`, `actor`, `createdAt`.
`DashboardSummary` has `totalClients`, `totalJobs`, `activeJobs` (not delivered or cancelled),
`jobsByStatus`, `activeBookings`, up to five `upcomingBookings`, `lowStockMaterials`, `dueSoon` and
eight `recentActivity` rows. `AnalyticsSummary` has `totalJobs`, `jobsByStatus`, `jobsByProcess`,
`completedJobs`, `cancelledJobs`, `onTimeDeliveries`, `onTimeDeliveryRate` (3 decimals or `null`),
`averageTurnaroundDays` (1 decimal or `null`), `pressUtilization` over a rolling 30-day window
against an 8-hour day, `materialUsage` sorted by reserved quantity and `activeBookings`.

### 4.4 Request validation limits

- Strings are trimmed; required strings must be non-empty. Limits: job/client `name` and job `title`
  ≤120 characters, `sku` ≤40, `phone` ≤40, `email` ≤160 and matching `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`,
  `notes` ≤2000, transition `note` ≤280, list `q`/`search` ≤120, booking `from`/`to` ≤40 characters.
- Numbers: job `quantity` is a positive integer; material `onHand` and `reorderPoint` are finite
  numbers ≥0; reservation `quantity` is finite and >0 (fractions allowed for grams/milliliters); ids
  are positive integers.
- Enums: `process` in `screen_print | digital | risograph`; `unit` in
  `sheets | grams | milliliters | units`; job `status` in the eight-value vocabulary; booking
  `status` in `active | cancelled | completed`; reservation `status` in `active | released`.
- Dates: `dueDate`/`dueAfter`/`dueBefore` are real calendar dates in `YYYY-MM-DD` (`2026-02-30` is
  rejected). Booking timestamps accept `YYYY-MM-DDTHH:MM`, optional seconds/fraction and an optional
  offset; a missing offset means UTC, and all timestamps are canonicalised with `toISOString()`.
- `code`, `deliveredAt`, `createdAt`, `updatedAt` and all computed material fields are server-owned
  and cannot be supplied by clients.

### 4.5 Not implemented (do not assume)

- No create, edit, delete or availability endpoint for presses; `GET /api/presses` is the only press
  route.
- No single-resource reads other than `GET /api/jobs/:id`: no `GET /api/clients/:id`,
  `GET /api/materials/:id`, `GET /api/bookings/:id`, `GET /api/reservations/:id`, and no
  `GET /api/jobs/:id/activity` (activity is embedded in `JobDetail`).
- No `DELETE` for clients, jobs, presses or materials, and no `PATCH /api/materials/:id`, so
  `onHand` and `reorderPoint` are set at creation only.
- No reservation consume and no stock adjustment; only reserve and release exist.
- No booking reschedule or edit (`PATCH /api/bookings/:id` does not exist and booking notes cannot be
  changed). Booking status only ever moves `active -> cancelled`; `completed` exists in the schema
  and seed but no route writes it.
- No pagination and no server-side sort parameter; the UI filters and sorts the fetched job list
  client-side. Only `/api/activity` has a (capped) `limit`.
- No authentication, roles, per-user identity or multi-tenancy; no file uploads, email, invoicing or
  payments.

## 5. Data model

All tables are `STRICT`, created by an idempotent migration tracked in `PRAGMA user_version`, with
`foreign_keys = ON`, WAL journaling for file databases and a 5-second busy timeout. The API speaks
camelCase and numeric ids; SQL uses snake_case.

| Table          | Columns and constraints                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clients`      | `id` INTEGER PK AUTOINCREMENT; `name` NOT NULL CHECK trimmed length >0; `company`/`email`/`phone`/`notes` NULL; `created_at`/`updated_at` NOT NULL CHECK `LIKE '____-__-__T__:__:__%'`.                                                                                                                                              |
| `presses`      | `id` PK; `name` NOT NULL UNIQUE; `model`/`notes` NULL; `process` CHECK in (`screen_print`, `digital`, `risograph`); `max_sheet_width_mm`/`max_sheet_height_mm` INTEGER CHECK >0; `hourly_rate` REAL CHECK ≥0; `status` CHECK in (`available`, `maintenance`, `offline`); timestamps.                                                 |
| `jobs`         | `id` PK; `code` NOT NULL UNIQUE; `client_id` NOT NULL REFERENCES `clients(id)` ON DELETE RESTRICT; `title` NOT NULL CHECK trimmed length >0; `process` CHECK (3 values); `status` CHECK in the 8 statuses DEFAULT `draft`; `quantity` INTEGER CHECK >0; `due_date` CHECK GLOB `YYYY-MM-DD`; `notes`/`delivered_at` NULL; timestamps. |
| `bookings`     | `id` PK; `job_id` NOT NULL REFERENCES `jobs(id)` ON DELETE CASCADE; `press_id` NOT NULL REFERENCES `presses(id)` ON DELETE RESTRICT; `starts_at`/`ends_at` NOT NULL shape-checked; `status` CHECK in (`active`, `cancelled`, `completed`) DEFAULT `active`; `notes` NULL; CHECK `ends_at > starts_at`; timestamps.                   |
| `materials`    | `id` PK; `name` NOT NULL; `sku` NOT NULL UNIQUE; `unit` CHECK in (`sheets`, `grams`, `milliliters`, `units`); `on_hand` REAL CHECK ≥0; `reorder_point` REAL CHECK ≥0; `notes` NULL; timestamps.                                                                                                                                      |
| `reservations` | `id` PK; `job_id` NOT NULL REFERENCES `jobs(id)` ON DELETE CASCADE; `material_id` NOT NULL REFERENCES `materials(id)` ON DELETE RESTRICT; `quantity` REAL CHECK >0; `status` CHECK in (`active`, `released`) DEFAULT `active`; `released_at` NULL; timestamps.                                                                       |
| `activity`     | `id` PK; `type` CHECK in the 10 activity types; `entity_type` CHECK in (`client`, `job`, `press`, `booking`, `material`, `reservation`); `entity_id` INTEGER NOT NULL; `message` NOT NULL trimmed non-empty; `actor` NOT NULL DEFAULT `Inkline Desk`; `created_at` NOT NULL. Append-only: no update or delete route.                 |

Indices: `jobs(status)`, `jobs(due_date)`, `jobs(client_id)`,
`bookings(press_id, status, starts_at, ends_at)`, `bookings(job_id, status, starts_at, ends_at)`,
`reservations(material_id, status)`, `reservations(job_id)`, `activity(created_at, id)`,
`activity(entity_type, entity_id)`.

`notes` is writable for clients (create/PATCH), jobs (create/PATCH) and bookings (create only);
`presses.notes` and `materials.notes` are never written by the API.

## 6. Scheduling rule

- Intervals are half-open: `[startsAt, endsAt)`. Two bookings conflict when
  `existing.startsAt < candidate.endsAt AND candidate.startsAt < existing.endsAt`.
- The rule is applied twice: once against `press_id` and once against `job_id`. A press cannot be
  double-booked, and a job cannot hold two active bookings even on different presses.
- Only rows with `status = 'active'` participate; `cancelled` and `completed` bookings never block.
- Touching boundaries are legal: a booking starting exactly when another ends is accepted.
  Containment, equality and partial overlap all conflict.
- `POST /api/bookings` validates the payload (`endsAt > startsAt`, ids), then inside one
  `BEGIN IMMEDIATE` transaction: the job must exist and not be `delivered`/`cancelled`, the press must
  exist and be `available`, and both conflict probes must return nothing. A conflict throws
  `409 BOOKING_CONFLICT` with `details` naming the conflicting booking id, job/press and window; a
  non-bookable press or job throws `400 INVALID_INPUT`.
- `DELETE /api/bookings/:id` cancels an `active` booking in a transaction (`204`, empty body): the
  row is retained as `cancelled` with a refreshed `updated_at`, so the slot frees up and the history
  survives. Cancelling a `cancelled` or `completed` booking is a `400`.

## 7. Reservation and stock rule

- Availability is derived, never stored: `reserved = SUM(quantity)` over a material's `active`
  reservations, `available = max(0, onHand - reserved)`, `lowStock = available <= reorderPoint`.
- Reserve (`POST /api/jobs/:id/reservations`): inside one `BEGIN IMMEDIATE` transaction, the job must
  exist and not be terminal, the material must exist (`404`), then the request is accepted only when
  `quantity - (onHand - reserved) <= EPSILON`. Otherwise it rolls back with
  `409 INSUFFICIENT_STOCK` and `details {materialId, materialName, requested, available, unit}`.
- Release (`DELETE /api/reservations/:id`): sets `status = 'released'` and stamps `releasedAt` in one
  transaction (`204`, empty body). Released rows stay for the audit trail and stop counting towards
  `reserved` immediately.
- There is no consume or stock-edit operation, so `on_hand` only changes when a material row is
  created; the invariant `available >= 0` holds by construction.

## 8. Job status graph

```text
draft          -> quoted | cancelled
quoted         -> scheduled | draft | cancelled
scheduled      -> in_progress | quoted | cancelled
in_progress    -> quality_check | cancelled
quality_check  -> ready | in_progress
ready          -> delivered
delivered      -> (terminal)
cancelled      -> (terminal)
```

`POST /api/jobs/:id/status` with `{ "status": <JobStatus>, "note"?: string }`:

1. Validates the status enum and normalises the note; an unknown job returns `404 NOT_FOUND`.
2. Rejects an edge missing from the graph (including same-to-same) with `409 INVALID_TRANSITION` and
   `details {from, to, allowed}`; the storage layer checks the same rule again inside the transaction.
3. Updates `status`, `updated_at` and, when moving to `delivered`, `delivered_at`, then appends one
   `job_status_changed` row: `Job JOB-2001 moved from quoted to scheduled — <note>`.
4. Backward edges are first-class: `quoted -> draft`, `scheduled -> quoted` and
   `quality_check -> in_progress` are accepted, while `delivered` and `cancelled` accept nothing.
   `cancelled` is reachable from `draft`, `quoted`, `scheduled` and `in_progress`.

`PATCH /api/jobs/:id` intentionally rejects a `status` key with `INVALID_INPUT`, pointing callers at
the status endpoint.

## 9. Activity, seed and persistence

**Auditability.** Every accepted mutation writes exactly one activity row inside the same transaction
as the change it describes, stamped with `nowIso()` and the database actor (default `Nadia Osei`):
`client_created`, `client_updated`, `job_created`, `job_updated`, `job_status_changed`,
`booking_created`, `booking_cancelled`, `material_created`, `reservation_created`,
`reservation_released`. Rejected requests write nothing. `GET /api/jobs/:id` embeds the job's
newest-first activity (limit 50); `GET /api/activity?limit=` returns the newest rows across all
entities (default 50, capped 200).

**Seed.** `SEED` in `src/server/database.ts` is a fixed bundle with explicit ids and timestamps around
2026-10-11, inserted only when the combined row count of all core tables is zero. On reopen it is a
no-op, so records are never duplicated.

| Entity           | Seeded values                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Clients (4)      | 1 Nordwind Print Collective, 2 Atlas Coffee Roasters, 3 Meridian Arts Festival, 4 Cedar & Salt Publishing.                                                                                                                                                                                                                                                                           |
| Jobs (6)         | `JOB-2001` draft (Cedar & Salt, risograph, 250, due 2026-10-21); `JOB-2002` quoted (Nordwind, screen print, 500, 2026-10-16); `JOB-2003` scheduled (Meridian, screen print, 1200, 2026-10-14); `JOB-2004` in progress (Atlas, digital, 800, 2026-10-12); `JOB-2005` quality check (Cedar & Salt, digital, 300, 2026-10-13); `JOB-2006` ready (Atlas, screen print, 150, 2026-10-15). |
| Presses (3)      | 1 `Verde SP-20` (screen print, 500x700mm, 85/h); 2 `Cirrus Digital 4800` (digital, 330x488mm, 60/h); 3 `Riso SF 9450` (risograph, 310x420mm, 35/h); all `available`.                                                                                                                                                                                                                 |
| Materials (6)    | Ids 1-6; material 3 `French Paper Speckletone 80# Text` (`PAP-80-SP`, sheets, on hand 300, reorder 150) has 260 actively reserved, so it is the low-stock line (available 40).                                                                                                                                                                                                       |
| Bookings (6)     | 1 active press 1 / job 3 `2026-10-12T09:00:00.000Z`-`2026-10-12T11:00:00.000Z` (the E2E conflict window); 2 active press 2 / job 4; 3 active press 2 / job 5; 4 active press 1 / job 2; 5 cancelled press 3 / job 1; 6 completed press 1 / job 6.                                                                                                                                    |
| Reservations (5) | 1 active job 3 / material 1 (1200); 2 active job 4 / material 2 (400); 3 active job 5 / material 3 (260); 4 active job 5 / material 5 (600); 5 released job 2 / material 6 (300).                                                                                                                                                                                                    |
| Activity (26)    | One row per seeded mutation, including `Job JOB-2003 moved from quoted to scheduled`.                                                                                                                                                                                                                                                                                                |

Job creation continues the sequence: the code is `JOB-` + the highest numeric suffix + 1, starting at
`JOB-2001`, so the first job added to a freshly seeded desk is `JOB-2007`.

**Persistence and reset.** `INKLINE_DB_FILE` (default `.data/inkline.sqlite`, resolved from the
working directory) is the only storage location; the server creates parent directories, migrates and
seeds when empty. `PORT` overrides 4173. The server reads no other seeding switch, so seeding cannot
be skipped by environment. Resetting means stopping the server and deleting the file plus its
`-wal`/`-shm` siblings; the next boot recreates and reseeds it. `npm run start:e2e` owns a throwaway
database: it deletes `.tmp/inkline-e2e.sqlite*`, boots the compiled server with `INKLINE_DB_FILE`
pointed at it and never reuses a running server, so every E2E run starts from a fresh seed.

## 10. UI and accessibility states

The shipped UI (`src/client/App.vue`, `src/client/styles.css`, `src/client/api.ts`) is one document
with four views - Overview, Production, Press schedule, Materials - plus five dialogs (new job, new
booking, add material, cancel booking, release reservation).

**Structure and keyboard.** Skip link to `#main-content`; one `<main tabindex="-1">`; a labelled
`<nav aria-label="Workspace sections">` whose active link sets `aria-current="page"`; a polite
sr-only live region announces view changes. Dialogs use `role="dialog"`, `aria-modal="true"`, a
labelled heading, initial focus, a Tab focus trap, Escape to close and focus return to the invoking
control. Every interactive element has a visible `:focus-visible` outline, and no action requires a
pointer.

**Loading, empty, error, success.** Each view sets `aria-busy` while loading and renders skeletons
(Overview) or labelled spinner rows (Production/Schedule/Materials). Empty states have explicit copy
for the pipeline, throughput, due-soon, bookings, stock, activity, job queue and stock room. API
failures render a per-view `role="alert"` banner with a working "Try again" button; form failures
render next to the form with the server's message. Success produces a toast in an
`aria-live="polite"` region (`role="status"`, or `role="alert"` for errors) with a labelled dismiss
button, and confirmed destructive actions announce the result.

**Forms and data.** Visible `<label>` per control; invalid fields get `aria-invalid="true"` plus
adjacent error text; submits disable while in flight with pending labels ("Saving…", "Booking…").
The materials table uses `<th scope="col">`, row headers (`<th scope="row">`), an sr-only Actions
header and a `tabindex="0" role="region"` scroll container with an accessible name. Statuses are text
badges plus colour, never colour alone. `datetime-local` inputs display local time and transmit UTC
ISO strings; the schedule shows a UTC stamp as well.

**Responsive and motion.** Layout media queries at 1180px, 899px, 760px and 520px switch from a
sidebar desk to a mobile nav and stacked panels; E2E asserts no horizontal overflow at 390x844.
`prefers-reduced-motion: reduce` removes transitions/animations, and print styles are provided.

**Not supplied.** There is no client-side router, so views are not addressable by URL; there is no
drag-and-drop calendar; and the UI exposes only the forward status step, not cancellation or
backward moves.

## 11. Testing and quality gates

Exact commands, in CI order:

```sh
npm ci && npx playwright install --with-deps chromium
npm run lint && npm run format:check
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run test:e2e
npm start   # CI then polls http://127.0.0.1:4173/api/health
```

- **Unit** (`tests/unit/domain.test.ts`; Vitest `unit` project, jsdom environment; the glob also
  covers co-located `src/**` tests): pure rules - every valid edge and a table of invalid pairs,
  interval overlap including touching boundaries, ISO validation, stock metrics - plus database
  behaviour in `:memory:`/temp files: deterministic seeding, filters, booking conflicts, reservation
  arithmetic, lifecycle mutations, dashboard/analytics aggregation and close/reopen persistence.
- **Integration** (`tests/integration/api.test.ts`; Vitest `integration` project, node): builds the
  real `createApp()` on an ephemeral port over a temp SQLite file and asserts the wire contract with
  `fetch` - envelopes, `404`/`405`/`413`, every resource's happy path, boundary validation,
  `BOOKING_CONFLICT` for press and job overlaps, touching boundaries, `INSUFFICIENT_STOCK`, illegal
  transitions, CSV quoting and records surviving a reopen.
- **E2E** (`tests/e2e/inkline.spec.ts`; Playwright Chromium, serial, `npm run start:e2e`): drives the
  production build through role/label/test-id locators - job creation and status transitions,
  reserve/release rounds with stock returning to baseline, an oversize reservation that leaves stock
  untouched, the seeded conflict surfaced in the booking dialog (message visible, typed window kept,
  no row written) and a 390x844 no-overflow pass. Tests create uniquely titled records and do not
  mutate seeded rows.

Types are enforced by `vue-tsc` + `tsc` with `strict`; ESLint is type-aware; Prettier owns formatting;
no `any`, `@ts-expect-error` or lint suppressions are used in shipped code.

## 12. Architecture decisions

- **ADR-1 Single process, single port.** The Koa app serves the API and the built client from
  `dist/client` (SPA fallback for non-`/api` GETs), so there is one origin, no CORS and no reverse
  proxy. `npm start` runs `dist/server/server/server.js`.
- **ADR-2 ESM end to end.** `"type": "module"`, NodeNext compilation for server/shared code,
  explicit `.js` extensions on relative imports there, and `tsx watch` for the dev API.
- **ADR-3 Two TypeScript programs.** `tsconfig.json` (bundler resolution, no emit, client/tests/
  configs) and `tsconfig.server.json` (NodeNext, emits `dist/server`); both strict, with type-only
  imports using `import type`.
- **ADR-4 SQLite as the only store.** One `better-sqlite3` connection per process, WAL, foreign keys,
  `BEGIN IMMEDIATE` around every rule-changing write. Availability and conflicts are decided in the
  database layer, never in the UI.
- **ADR-5 One response envelope.** `{ ok, data }` / `{ ok, error: { code, message, details? } }`
  gives the client a single error path; `204` deletes are intentionally bodyless, and raw CSV is the
  one documented exception.
- **ADR-6 Ledger first.** `activity` is append-only and written inside the mutation transaction, so a
  job timeline is reconstructable and rejected writes leave no trace.
- **ADR-7 Quality gates are executable contracts.** Lint, format check, typecheck, both Vitest
  projects, build, Playwright and a production health probe run in that order in CI.
- **ADR-8 No external services.** No hosted database, queue, cache, CDN, auth provider or analytics;
  the only external download is the Playwright Chromium build.

## 13. Limitations

- Single trusted operator: no authentication, roles or per-user identity. Activity carries an actor
  name but nothing verifies it.
- One studio, English-only UI, UTC storage; no currency or multi-tenant modelling.
- No URL router: a deep link always opens the Overview, and view state is not shareable.
- Reads are unpaginated and unsorted server-side except for the documented `ORDER BY` clauses.
- The write surface is intentionally smaller than the schema: no deletes for clients/jobs/presses/
  materials, no press edits, no material edits, no reservation consume, no booking reschedule or
  completion, and no client/press UI create flows beyond what sections 3 and 4 list.
- SQLite is a single writer and the synchronous driver blocks the event loop during transactions;
  heavy concurrent write load is out of scope.
- Conflict detection is exact-interval only: no setup/cleanup padding, operator availability or
  press-speed modelling.
- No file uploads, artwork previews, email, invoicing or payment tracking; the desk tracks production
  state only.
