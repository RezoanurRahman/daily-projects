# Benchflow Specification

Benchflow is a local-first makerspace operations desk. It coordinates certified members, machine
bookings, maintenance blackouts, and material reservations in one workspace, with conflict-aware
scheduling, inventory-safe reservation handling, an audit trail, and utilization analytics.

This document is the contract between the client, the server, and the test suites. Where it says
"must", the behaviour is verified by unit, integration, or end-to-end tests.

## 1. Product definition

### 1.1 Problem

Makerspaces run on shared machines, shared stock, and volunteer trust. Spreadsheets cannot answer
the questions that matter:

- Is this member allowed to use this machine today?
- Will this booking collide with another booking or a maintenance window?
- Do we have enough material on hand for the bookings already accepted?
- What did we change, who changed it, and when?

### 1.2 Users

| Persona                  | Goal                                                                             | Primary views                            |
| ------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------- |
| Member (`member` role)   | Book a machine they are certified for, reserve materials, see personal history   | Dashboard, Bookings, Materials           |
| Manager (`manager` role) | Keep certifications current, protect inventory, plan maintenance, audit activity | Members, Bookings, Maintenance, Activity |
| Reviewer / auditor       | Export the booking ledger and activity trail                                     | Activity, dashboard export               |

Roles are descriptive in this release: there is no authentication, and the API does not enforce
role separation (see [Limitations](#9-limitations)).

### 1.3 Scope

In scope: members and certifications, machines, materials and reservations, bookings with
conflict detection and status transitions, maintenance blackouts, activity log, analytics, CSV and
JSON export, responsive accessible UI, deterministic seed data.

Out of scope: authentication, payments, notifications, multi-site inventory, booking edits.

## 2. Domain rules

- **Certification rule.** A booking may only be created when the member holds the machine's
  required certification (if any) and that certification is valid at the booking's start time. A
  certification is valid when `expiresOn` is `null` or `expiresOn >= today`.
- **Machine rule.** Only machines with status `available` can be booked. `maintenance` and
  `retired` machines return `409 CONFLICT` (`machine_unavailable`).
- **Conflict rule.** Two windows conflict when `a.startsAt < b.endsAt && b.startsAt < a.endsAt`.
  A machine may not have two non-terminal bookings or a non-terminal booking plus a scheduled
  maintenance block in overlapping windows. A member may not hold two overlapping non-terminal
  bookings on any machine. Non-terminal statuses for conflict purposes are `requested`,
  `confirmed`, and `checked_in`.
- **Reservation rule.** Materials are reserved when a booking is created (`reserved` is derived
  from non-terminal bookings; there is no stored counter). Creation fails with
  `409 INSUFFICIENT_STOCK` when `quantity > available`.
- **Consumption rule.** Completing a booking consumes stock in the same transaction
  (`on_hand -= quantity`). Cancelling or marking `no_show` releases the reservation without
  consuming stock.
- **Adjustment rule.** An adjustment may not drive `onHand` below the amount reserved by
  non-terminal bookings, and may never drive `onHand` below zero (`400 INVALID_ADJUSTMENT`).
- **Audit rule.** Every mutation writes exactly one `activity_log` row in the same transaction as
  the mutation itself.
- **Money rule.** Rates and costs are stored as integer cents and exposed as decimal numbers
  (for example `hourlyRate: 6` is `600` cents). `estimatedCost` is
  `round(hourlyRateCents * durationHours) / 100`.
- **Time rule.** All timestamps are ISO-8601 UTC strings (`2026-10-13T09:30:00.000Z`), stored as
  TEXT and compared lexicographically. `expiresOn` is a date-only string (`2026-10-13`) or `null`.

### 2.1 Booking status transitions

| From                                | Allowed next statuses                | Side effects                                                     |
| ----------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| `requested`                         | `confirmed`, `cancelled`             | Confirming re-checks conflicts; cancelling releases reservations |
| `confirmed`                         | `checked_in`, `cancelled`, `no_show` | Cancelling / no-show release reservations                        |
| `checked_in`                        | `completed`, `cancelled`             | Completing consumes stock; cancelling releases reservations      |
| `completed`, `cancelled`, `no_show` | none (terminal)                      | —                                                                |

Any other transition returns `409 INVALID_TRANSITION`.

## 3. Acceptance criteria

### 3.1 Workflow 1 — Dashboard and analytics

1. `GET /api/dashboard` returns `DashboardData` assembled from live database state: five metrics,
   the next five upcoming bookings, alerts, and the full `Analytics` object.
2. The client opens on the dashboard view (`#/dashboard`) and renders five metric tiles:
   active members, available machines, upcoming bookings, low stock materials, utilization.
3. With a freshly seeded database the metrics are exactly `activeMembers: 4`,
   `availableMachines: 8`, `lowStockMaterials: 1`; utilization is a number between 0 and 100.
4. `analytics.topMachines` lists up to five machines ordered by booked hours (descending, zero
   hours excluded); `analytics.statusBreakdown` always contains all six `BookingStatus` keys.
5. A low-stock material produces a `warning` alert, an expired certification produces a
   `warning` alert, and a maintenance block starting within seven days produces an `info` alert.
6. Creating or cancelling a booking and re-fetching the dashboard changes the metrics
   (no cached or mocked numbers); the view shows loading, empty, and error states.

### 3.2 Workflow 2 — Member certification management

1. `GET /api/members` returns each member with their certifications, and each certification
   reports `valid: true | false` computed against `expiresOn`.
2. `POST /api/members` validates with `createMemberSchema`, rejects a duplicate email with
   `409 CONFLICT` (`duplicate_email`), and returns the created `Member` with `201`.
3. `PATCH /api/members/:id/status` accepts only `memberStatusSchema`; a suspended member cannot
   create bookings (`409 CONFLICT`, `member_suspended`).
4. `POST /api/members/:id/certifications` assigns an existing certification with an optional
   `expiresOn` date (`YYYY-MM-DD` or `null`), rejects unknown ids with `404 NOT_FOUND`, duplicates
   with `409 CONFLICT` (`duplicate_certification`), and returns the updated member.
5. `DELETE /api/members/:id/certifications/:certificationId` removes an assignment and returns the
   updated member.
6. Booking a machine that requires a certification the member does not have, or has expired,
   returns `409 CERTIFICATION_REQUIRED`; after assigning a valid certification the same booking
   succeeds.
7. The Members view lists members with certification badges (`valid` / `expired` / none), supports
   creating a member and assigning a certification from the UI, and reports failures inline.

### 3.3 Workflow 3 — Conflict-aware booking

1. `POST /api/bookings` validates with `createBookingSchema` (ISO date-times, `startsAt < endsAt`,
   purpose 3–160 characters, at most ten material lines with `0 < quantity <= 10000`).
2. Overlapping windows return `409 CONFLICT` with a machine-readable reason and the conflicting
   entity id in `details`: `booking_overlap` (machine or member), `maintenance_overlap`.
3. Non-`available` machines return `409 CONFLICT` (`machine_unavailable`); missing or expired
   certification returns `409 CERTIFICATION_REQUIRED`; insufficient stock returns
   `409 INSUFFICIENT_STOCK`.
4. A successful booking returns `201` with status `requested`, the computed `estimatedCost`, the
   resolved `memberName` and `machineName`, material names/units, and `createdAt`/`updatedAt`.
5. Creating a booking reserves material immediately: `GET /api/materials` reports the lower
   `available` value before the booking is confirmed.
6. `GET /api/bookings` filters by `status`, `memberId`, `machineId`, and `from`/`to` (inclusive
   window overlap) and returns bookings ordered by `startsAt` ascending; `GET /api/bookings/:id`
   returns one booking or `404 NOT_FOUND`.
7. `PATCH /api/bookings/:id/status` applies the transition table; confirming re-checks conflicts
   and returns `409 CONFLICT` if a conflicting record appeared after creation.
8. The Bookings view creates bookings through a labelled form, shows the server's conflict reason
   next to the form without losing user input, and lists bookings with status and cost.

### 3.4 Workflow 4 — Inventory-safe completion and adjustment

1. `GET /api/materials` returns `onHand`, derived `reserved`, derived `available`
   (`onHand - reserved`), `reorderPoint`, `unit`, and `location`; `?lowStock=true` returns only
   materials at or below their reorder point.
2. `POST /api/materials/:id/adjust` validates with `materialAdjustmentSchema` (finite non-zero
   delta, magnitude at most 100000, reason 2–160 characters).
3. An adjustment that would take `onHand` below `reserved` (or below zero) returns
   `400 INVALID_ADJUSTMENT` and changes nothing.
4. Completing a booking consumes reserved stock atomically; a completion that cannot be satisfied
   returns `409 INSUFFICIENT_STOCK` and leaves both the booking status and stock unchanged.
5. Cancelling a booking or marking it `no_show` releases reservations so `available` increases.
6. Every adjustment writes an activity entry with the delta and reason.
7. The Materials view shows stock levels with low-stock highlighting, an adjust form, and
   success/error feedback; the dashboard low-stock count updates after a restock.

### 3.5 Workflow 5 — Maintenance and audit/export

1. `POST /api/machines/:id/maintenance` validates with `maintenanceSchema` and creates a
   `scheduled` block; overlapping a non-terminal booking returns `409 CONFLICT`
   (`maintenance_overlap`), as does an overlapping scheduled block.
2. `PATCH /api/maintenance/:id/status` completes or cancels a `scheduled` block; a cancelled block
   no longer blocks new bookings for that window (`INVALID_TRANSITION` otherwise).
3. `PATCH /api/machines/:id/status` accepts `machineStatusSchema` so a machine can be taken out of
   service and returned to `available`.
4. `GET /api/activity` returns newest first with `?entityType=`, `?entityId=`, and
   `?limit=` (default 50, maximum 200) over the audit log written by every mutation.
5. `GET /api/export` returns `200` with
   `{ "exportedAt", "members", "machines", "materials", "bookings", "maintenance", "activity" }`
   and `Content-Disposition: attachment; filename="benchflow-export-<date>.json"`.
6. `GET /api/export/activity.csv` returns `200` `text/csv` with the header row
   `id,entityType,entityId,action,detail,createdAt` and RFC 4180 quoting.
7. The Maintenance view schedules blackouts with conflict feedback and lists blocks; the Activity
   view filters by entity type, shows empty/error states, and exposes both export buttons.

### 3.6 Cross-cutting criteria

1. Every API response is JSON (`application/json`) except `GET /api/export/activity.csv`.
2. Client state is always loaded from `/api`; there are no hard-coded or mocked production data
   flows. Failed requests surface a visible, retryable error.
3. Mutations are transactional: a rejected request never leaves partial state behind.
4. The server seeds deterministic reference data only when the database is empty
   (see [section 6](#6-seed-data)).

## 4. Advanced capabilities

- **Conflict preview** in the booking form: the client may query `GET /api/bookings?machineId=…`
  and warn before submission, while the server remains the single source of truth.
- **Certification expiry surfacing**: expired certifications are flagged on members, in the
  dashboard alerts, and as reasons a booking was rejected.
- **Utilization analytics**: booked hours over the analytics window, top machines, and
  status breakdown feed the dashboard without a separate analytics store.
- **Deterministic e2e state**: `BENCHFLOW_RESET_DB=1` recreates the database at startup so every
  Playwright run starts from the same seeded dataset.
- **Audit export**: JSON bundle plus CSV activity ledger for offline review.
- **Accessible scheduling**: keyboard-only booking creation, focus management on errors, and
  responsive layout down to 360 px.

## 5. Relational SQLite schema

Storage is a single SQLite file accessed through `better-sqlite3` in WAL mode with
`PRAGMA foreign_keys = ON` and a 5 s busy timeout. All writes go through `db.transaction(...)`.

| Table                   | Columns (SQLite types)                                                                                                                                                                | Keys and constraints                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `members`               | `id TEXT`, `name TEXT`, `email TEXT`, `role TEXT`, `status TEXT`, `joined_at TEXT`                                                                                                    | PK `id`; `email` UNIQUE NOCASE; CHECK `role IN ('member','manager')`, `status IN ('active','suspended')`                                           |
| `certifications`        | `id TEXT`, `name TEXT`, `description TEXT`                                                                                                                                            | PK `id`; `name` UNIQUE                                                                                                                             |
| `member_certifications` | `member_id TEXT`, `certification_id TEXT`, `expires_on TEXT NULL`, `assigned_at TEXT`                                                                                                 | PK (`member_id`,`certification_id`); FKs CASCADE on delete; `expires_on` is a date-only string                                                     |
| `machines`              | `id TEXT`, `name TEXT`, `category TEXT`, `location TEXT`, `status TEXT`, `requires_certification_id TEXT NULL`, `description TEXT`, `hourly_rate_cents INTEGER`                       | PK `id`; FK → `certifications(id)` ON DELETE RESTRICT; CHECK `status IN ('available','maintenance','retired')`, `hourly_rate_cents >= 0`           |
| `materials`             | `id TEXT`, `name TEXT`, `unit TEXT`, `on_hand REAL`, `reorder_point REAL`, `location TEXT`                                                                                            | PK `id`; `name` UNIQUE; CHECK `on_hand >= 0`, `reorder_point >= 0`                                                                                 |
| `bookings`              | `id TEXT`, `member_id TEXT`, `machine_id TEXT`, `starts_at TEXT`, `ends_at TEXT`, `status TEXT`, `purpose TEXT`, `estimated_cost_cents INTEGER`, `created_at TEXT`, `updated_at TEXT` | PK `id`; FKs RESTRICT; CHECK `starts_at < ends_at`, status CHECK; index (`machine_id`,`starts_at`), (`member_id`,`starts_at`), (`status`)          |
| `booking_materials`     | `booking_id TEXT`, `material_id TEXT`, `quantity REAL`                                                                                                                                | PK (`booking_id`,`material_id`); FKs CASCADE (booking) and RESTRICT (material); CHECK `quantity > 0`; index (`material_id`)                        |
| `maintenance_blocks`    | `id TEXT`, `machine_id TEXT`, `starts_at TEXT`, `ends_at TEXT`, `reason TEXT`, `status TEXT`, `created_at TEXT`                                                                       | PK `id`; FK RESTRICT; CHECK `starts_at < ends_at`, `status IN ('scheduled','completed','cancelled')`; index (`machine_id`,`starts_at`), (`status`) |
| `activity_log`          | `id TEXT`, `entity_type TEXT`, `entity_id TEXT`, `action TEXT`, `detail TEXT`, `created_at TEXT`                                                                                      | PK `id`; CHECK `entity_type IN ('booking','member','machine','material','maintenance')`; index (`created_at`), (`entity_type`,`entity_id`)         |

Decisions:

- **Derived reservations.** `reserved` is `SUM(booking_materials.quantity)` over bookings in
  `requested`, `confirmed`, or `checked_in`; `available = on_hand - reserved`. Nothing is stored
  twice, so reservations can never drift from bookings.
- **Integer cents.** Money is stored in cents to avoid floating-point drift and converted at the
  API boundary.
- **Text timestamps.** ISO-8601 UTC TEXT keeps range queries and ordering simple and readable.
- **Cascading booking lines.** Deleting a booking removes its material lines, but materials and
  machines referenced by bookings cannot be deleted (RESTRICT).
- **Audit is append-only.** `activity_log` rows are never updated or deleted.
- **Deterministic ids.** Seeded rows use fixed ids (section 6); rows created through the API use
  `crypto.randomUUID()`.

## 6. Seed data

The server seeds the dataset below exactly once, when the database has no members. Timestamps are
relative to server start (`now`) so e2e assertions stay stable.

Certifications:

| id              | name               | description                                 |
| --------------- | ------------------ | ------------------------------------------- |
| `cert-3dprint`  | 3D Printing        | FDM printer operation and filament handling |
| `cert-laser`    | Laser Cutter       | CO2 laser cutting and engraving             |
| `cert-woodshop` | Woodshop           | Table saw, router, and CNC woodworking      |
| `cert-metal`    | Metal Lathe & Mill | Manual lathe and vertical mill operation    |

Machines (all `available`):

| id                 | name              | category    | location | certification   | hourly rate |
| ------------------ | ----------------- | ----------- | -------- | --------------- | ----------- |
| `m-3dprinter-a1`   | Prusa MK4         | 3D Printing | Bay A    | `cert-3dprint`  | 6           |
| `m-3dprinter-b1`   | Bambu X1 Carbon   | 3D Printing | Bay A    | `cert-3dprint`  | 8           |
| `m-laser-co2`      | CO2 Laser 60W     | Laser       | Bay B    | `cert-laser`    | 18          |
| `m-wood-table-saw` | Table Saw         | Woodshop    | Bay C    | `cert-woodshop` | 5           |
| `m-wood-cnc`       | CNC Router        | Woodshop    | Bay C    | `cert-woodshop` | 15          |
| `m-metal-lathe`    | Metal Lathe       | Metal       | Bay D    | `cert-metal`    | 12          |
| `m-metal-mill`     | Vertical Mill     | Metal       | Bay D    | `cert-metal`    | 14          |
| `m-solder-station` | Soldering Station | Electronics | Bench 2  | none            | 3           |

Materials:

| id              | name                 | unit  | on hand | reorder point | location          |
| --------------- | -------------------- | ----- | ------- | ------------- | ----------------- |
| `mat-pla`       | PLA Filament         | kg    | 24      | 6             | Filament cabinet  |
| `mat-petg`      | PETG Filament        | kg    | 8       | 5             | Filament cabinet  |
| `mat-ply`       | Plywood 6 mm         | sheet | 30      | 10            | Sheet rack        |
| `mat-aluminium` | Aluminium Plate 3 mm | sheet | 12      | 4             | Sheet rack        |
| `mat-acrylic`   | Acrylic Sheet 5 mm   | sheet | 3       | 6             | Sheet rack        |
| `mat-solder`    | Solder Wire          | m     | 40      | 10            | Electronics bench |

Members:

| id              | name              | email                    | role    | status    | certifications                                                 |
| --------------- | ----------------- | ------------------------ | ------- | --------- | -------------------------------------------------------------- |
| `mem-ada`       | Ada Lovelace      | ada@benchflow.test       | manager | active    | `cert-3dprint` (no expiry), `cert-laser` (2099-12-31)          |
| `mem-grace`     | Grace Hopper      | grace@benchflow.test     | member  | active    | `cert-woodshop` (no expiry), `cert-metal` (expired 2025-01-01) |
| `mem-alan`      | Alan Turing       | alan@benchflow.test      | member  | active    | none                                                           |
| `mem-katherine` | Katherine Johnson | katherine@benchflow.test | member  | active    | `cert-3dprint` (no expiry)                                     |
| `mem-linus`     | Linus Torvalds    | linus@benchflow.test     | member  | suspended | `cert-woodshop` (no expiry)                                    |

Bookings (`now` is server start):

| id        | member          | machine            | window                  | status    | purpose                | materials       |
| --------- | --------------- | ------------------ | ----------------------- | --------- | ---------------------- | --------------- |
| `bk-0999` | `mem-grace`     | `m-wood-table-saw` | now − 96 h → now − 94 h | cancelled | Shelf build            | —               |
| `bk-1000` | `mem-alan`      | `m-wood-cnc`       | now − 72 h → now − 70 h | completed | Cabinet doors          | `mat-ply` 2     |
| `bk-1001` | `mem-ada`       | `m-3dprinter-a1`   | now + 24 h → now + 26 h | confirmed | Prototype enclosure v2 | `mat-pla` 1.5   |
| `bk-1002` | `mem-katherine` | `m-laser-co2`      | now + 48 h → now + 50 h | requested | Acrylic sign panel     | `mat-acrylic` 1 |

Resulting derived state: `mem-ada`, `mem-grace`, `mem-alan`, `mem-katherine` have one booking each,
`mat-pla` reserved 1.5 (available 22.5), `mat-acrylic` reserved 1 (available 2, low stock), and
`mat-ply` is already net of the completed consumption. No maintenance blocks are seeded.

## 7. HTTP API

Base path `/api`, JSON bodies, server listens on `HOST` (default `127.0.0.1`) and `PORT` (default
`4173`). The client dev server proxies `/api` to `http://127.0.0.1:4173`.

| Method | Path                                               | Request                                                                            | Success                                        | Failure modes                                                 |
| ------ | -------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| GET    | `/api/health`                                      | —                                                                                  | `200 { status: "ok", version, uptimeSeconds }` | —                                                             |
| GET    | `/api/dashboard`                                   | —                                                                                  | `200 DashboardData`                            | —                                                             |
| GET    | `/api/analytics`                                   | —                                                                                  | `200 Analytics`                                | —                                                             |
| GET    | `/api/members`                                     | `?query=&role=&status=`                                                            | `200 Member[]`                                 | —                                                             |
| POST   | `/api/members`                                     | `CreateMemberInput`                                                                | `201 Member`                                   | 400, 409 `duplicate_email`                                    |
| GET    | `/api/members/:id`                                 | —                                                                                  | `200 Member`                                   | 404                                                           |
| PATCH  | `/api/members/:id/status`                          | `memberStatusSchema`                                                               | `200 Member`                                   | 400, 404                                                      |
| GET    | `/api/certifications`                              | —                                                                                  | `200 Certification[]`                          | —                                                             |
| POST   | `/api/members/:id/certifications`                  | `{ certificationId, expiresOn: string \| null }`                                   | `200 Member`                                   | 400, 404, 409 `duplicate_certification`                       |
| DELETE | `/api/members/:id/certifications/:certificationId` | —                                                                                  | `200 Member`                                   | 404                                                           |
| GET    | `/api/machines`                                    | `?status=&category=`                                                               | `200 Machine[]`                                | —                                                             |
| POST   | `/api/machines`                                    | `{ name, category, location, description?, hourlyRate, requiresCertificationId? }` | `201 Machine`                                  | 400, 404                                                      |
| PATCH  | `/api/machines/:id/status`                         | `machineStatusSchema`                                                              | `200 Machine`                                  | 400, 404                                                      |
| GET    | `/api/bookings`                                    | `?status=&memberId=&machineId=&from=&to=`                                          | `200 Booking[]`                                | 400 on invalid dates                                          |
| POST   | `/api/bookings`                                    | `CreateBookingInput`                                                               | `201 Booking`                                  | 400, 404, 409, `CERTIFICATION_REQUIRED`, `INSUFFICIENT_STOCK` |
| GET    | `/api/bookings/:id`                                | —                                                                                  | `200 Booking`                                  | 404                                                           |
| PATCH  | `/api/bookings/:id/status`                         | `TransitionBookingInput`                                                           | `200 Booking`                                  | 400, 404, 409, `INVALID_TRANSITION`, `INSUFFICIENT_STOCK`     |
| GET    | `/api/materials`                                   | `?lowStock=true`                                                                   | `200 Material[]`                               | —                                                             |
| POST   | `/api/materials/:id/adjust`                        | `MaterialAdjustmentInput`                                                          | `200 Material`                                 | 400 `INVALID_ADJUSTMENT`, 404                                 |
| GET    | `/api/maintenance`                                 | `?machineId=&status=`                                                              | `200 MaintenanceBlock[]`                       | —                                                             |
| POST   | `/api/machines/:id/maintenance`                    | `MaintenanceInput`                                                                 | `201 MaintenanceBlock`                         | 400, 404, 409 `maintenance_overlap`                           |
| PATCH  | `/api/maintenance/:id/status`                      | `{ status: "completed" \| "cancelled" }`                                           | `200 MaintenanceBlock`                         | 400, 404, `INVALID_TRANSITION`                                |
| GET    | `/api/activity`                                    | `?entityType=&entityId=&limit=`                                                    | `200 Activity[]` newest first                  | 400                                                           |
| GET    | `/api/export`                                      | —                                                                                  | `200` JSON bundle with attachment header       | —                                                             |
| GET    | `/api/export/activity.csv`                         | —                                                                                  | `200 text/csv`                                 | —                                                             |

Static hosting: `GET /` and any non-`/api` GET return the built client
(`dist/client/index.html`) through `@hapi/inert`; unknown assets return 404. If the bundle is
missing, the server responds `503` with a JSON error telling the operator to run `npm run build`.

Analytics window: `[now − 30 days, now + 30 days]`. `bookingCount` counts bookings starting in the
window (any status); `completedHours` sums completed durations in the window; `utilizationPercent`
is `round(bookedHours / (max(1, machineCount) * 1440) * 100, 1)` where `bookedHours` covers
`requested`, `confirmed`, `checked_in`, and `completed` bookings in the window;
`statusBreakdown` counts all bookings and always includes the six status keys.

## 8. Error contract

Every failure returns the same envelope, with `Content-Type: application/json`:

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "Machine is already booked for that window",
    "details": {
      "reason": "booking_overlap",
      "conflictingBookingId": "bk-1001",
      "startsAt": "2026-10-14T09:00:00.000Z",
      "endsAt": "2026-10-14T11:00:00.000Z"
    }
  }
}
```

| HTTP | `error.code`             | Meaning                                                           | Typical `details`                                                                                                                                                                           |
| ---- | ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`       | Payload/query failed schema validation                            | `{ issues: [{ path, message }] }`                                                                                                                                                           |
| 400  | `INVALID_ADJUSTMENT`     | Adjustment would break reserved/zero floor                        | `{ materialId, onHand, reserved, delta }`                                                                                                                                                   |
| 404  | `NOT_FOUND`              | Unknown route or entity id                                        | `{ entityType, entityId }`                                                                                                                                                                  |
| 409  | `CONFLICT`               | Overlap, duplicate, unavailable machine, suspended member         | `{ reason, …context }` with `reason` in `booking_overlap`, `member_overlap`, `maintenance_overlap`, `machine_unavailable`, `member_suspended`, `duplicate_email`, `duplicate_certification` |
| 409  | `INVALID_TRANSITION`     | Status change not allowed from the current status                 | `{ from, to, allowed: BookingStatus[] }`                                                                                                                                                    |
| 409  | `INSUFFICIENT_STOCK`     | Not enough material available/on hand                             | `{ materialId, requested, available }`                                                                                                                                                      |
| 409  | `CERTIFICATION_REQUIRED` | Missing or expired required certification                         | `{ memberId, machineId, certificationId }`                                                                                                                                                  |
| 500  | `INTERNAL_ERROR`         | Unexpected failure (message is never a stack trace in production) | —                                                                                                                                                                                           |

Rules: no endpoint returns `200` with an error payload; validation errors never mutate state;
`/api/*` unknown routes return `404 NOT_FOUND` as JSON rather than the SPA shell.

Zod validation failures are translated into the `400 VALIDATION_ERROR` envelope with
`details.issues = error.issues` (path and message per offending field); a schema failure must never
surface as `500 INTERNAL_ERROR`.

## 9. UI requirements

Views (hash routes, keyboard reachable from the primary navigation):

| Route                   | View        | Core content                                                                               |
| ----------------------- | ----------- | ------------------------------------------------------------------------------------------ |
| `#/dashboard` (default) | Dashboard   | five metric tiles, upcoming bookings, alerts, analytics summary, export buttons            |
| `#/bookings`            | Bookings    | booking list with filters, create-booking form with conflict feedback, status actions      |
| `#/members`             | Members     | member list with certifications, create member, status toggle, assign/remove certification |
| `#/materials`           | Materials   | stock table with low-stock highlighting, adjust form with reason                           |
| `#/maintenance`         | Maintenance | block list, schedule form, complete/cancel actions                                         |
| `#/activity`            | Activity    | audit feed with entity filter, JSON and CSV export buttons                                 |

Accessibility, required:

- Semantic landmarks (`header`, `nav`, `main`, `footer`), a "Skip to content" link targeting
  `#main`, and one `h1` per view.
- Every input has a visible `<label for>`; validation messages are linked with `aria-describedby`
  and mark the field `aria-invalid="true"`; focus moves to the first invalid field after submit.
- The whole app is operable with the keyboard: `Tab`/`Shift+Tab` navigation, `Enter` submits forms,
  `Escape` closes any dialog or panel, and focus is never trapped or hidden.
- Visible focus indicators are never removed; text contrast is at least 4.5:1; status is conveyed
  with text/badges, not colour alone.
- Live feedback uses `role="status"` for success/loading and `role="alert"` for errors; buttons
  expose `aria-busy` while their request is in flight.
- Tables use real `<table>` markup with `<th scope="col">` headers and a caption or `aria-label`.
- Responsive from 360 px to 1440 px without horizontal page scrolling; navigation collapses
  gracefully; no content is clipped at 320–360 px.
- `prefers-reduced-motion` is respected for non-essential animation.

States, required for every data view: loading (skeleton or `role="status"` text), empty
(explanation plus the primary action for that view), error (message plus a "Retry" button), and
success confirmations for mutations. Rejected bookings, invalid adjustments, and failed
certification changes must show the server's `error.message`/`details` inline and keep the user's
input.

### 9.1 Test hooks

End-to-end tests must be able to find the same elements a keyboard user finds, so views, tiles,
forms, and rows carry stable `data-testid` hooks in addition to accessible names:

| Hook            | Element                | Values                                                                                                                     |
| --------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `data-testid`   | view container         | `view-dashboard`, `view-bookings`, `view-members`, `view-materials`, `view-maintenance`, `view-activity`                   |
| `data-testid`   | dashboard metric tile  | `metric-active-members`, `metric-available-machines`, `metric-upcoming-bookings`, `metric-low-stock`, `metric-utilization` |
| `data-testid`   | mutation form          | `booking-form`, `member-form`, `certification-form`, `adjustment-form`, `maintenance-form`                                 |
| `data-testid`   | table row (repeatable) | `booking-row`, `member-row`, `material-row`, `maintenance-row`, `activity-row`                                             |
| `role="status"` | loading indicator      | text begins with `Loading` while a request is in flight                                                                    |
| `role="alert"`  | error message          | contains the server `error.message` for rejected requests                                                                  |

## 10. Persistence and test strategy

Environment:

| Variable             | Default                 | Purpose                                                                                                                      |
| -------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `BENCHFLOW_DB_PATH`  | `data/benchflow.sqlite` | SQLite file path, resolved against the process working directory; parent directories are created automatically               |
| `BENCHFLOW_RESET_DB` | unset                   | `1` deletes the existing database (and `-wal`/`-shm` siblings) before migrate/seed, giving every run the same starting state |
| `PORT`               | `4173`                  | HTTP port                                                                                                                    |
| `HOST`               | `127.0.0.1`             | Bind address                                                                                                                 |

Layers:

- **Unit** (`tests/unit/**/*.test.ts`, Vitest, node environment): contract schemas and boundary
  values, transition tables, cost math, conflict predicates, row→DTO mapping. No network, no
  filesystem.
- **Integration** (`tests/integration/**/*.test.ts`): boot the real Hapi server with a temporary
  database under `.tmp/`, drive it with `server.inject` or a real listener, and assert SQLite state
  through the public API. Must cover: seed integrity, persistence across a close/reopen cycle,
  conflict rejection, transactional completion (no partial stock write), audit rows, and export
  formats.
- **End-to-end** (`tests/e2e/**/*.spec.ts`, Playwright, chromium): run against the built app on
  `http://127.0.0.1:4173` started by `webServer: npm start` with a fresh database.
  `tests/e2e/global-setup.ts` runs **after** Playwright has started the web server (Playwright
  starts `webServer` during plugin setup), so it must not delete the database file; freshness comes
  from `BENCHFLOW_RESET_DB=1`, and the global setup is the place to wait for `/api/health` and
  assert the seeded dataset.

## 11. Scripts and gates

| Gate              | Command                                                          |
| ----------------- | ---------------------------------------------------------------- |
| lint              | `npm run lint`                                                   |
| format check      | `npm run format:check`                                           |
| typecheck         | `npm run typecheck`                                              |
| test              | `npm test` (unit + integration)                                  |
| unit tests        | `npm run test:unit`                                              |
| integration tests | `npm run test:integration`                                       |
| build             | `npm run build` (server → `dist/server`, client → `dist/client`) |
| e2e               | `npm run test:e2e`                                               |
| run               | `npm start` (smoke URL `http://127.0.0.1:4173/api/health`)       |
| dev               | `npm run dev` (Vite on 5173, `/api` proxied to 4173)             |

CI runs every gate on Node 24 LTS for pull requests and pushes to `main`.

## 12. Limitations

- No authentication or session handling; `role` and `memberId` are descriptive only, so the API is
  intended for a trusted local network.
- Single SQLite file, single server process: no horizontal scaling, and long-running writes rely on
  SQLite's busy timeout.
- Booking edits are limited to status transitions; start/end times or materials cannot be changed
  after creation (cancel and rebook instead).
- Notifications (email/SMS) and calendar integrations are not implemented.
- Timestamps are stored and transported in UTC; the UI renders them in the browser's local time,
  and bookings are not timezone-aware beyond that.
- List endpoints cap their result sets (`limit` where supported) instead of paginating.
- Currency is a single implied unit displayed with a plain number; no tax, invoicing, or payments.
