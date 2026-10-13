# Benchflow Specification

Benchflow is a local-first makerspace coordinator desk. It keeps the certified members, machine
bookings, maintenance blackouts, material reservations, and audit trail of one shared workshop in
a durable SQLite file, behind a typed HTTP API and a responsive Preact workspace.

This document is the contract between the client, the server, the storage layer, and the test
suites. Where it says "must", the behaviour is verified by unit, integration, or end-to-end tests.
It describes the implementation that exists in this repository, not an aspirational draft.

## 1. Product definition

### 1.1 Problem

Makerspaces run on shared machines, shared stock, and volunteer trust. Benchflow answers the
questions that matter for a coordinator desk:

- Is this member allowed to use this machine for this window?
- Will this booking collide with another booking or a maintenance blackout?
- Do we have enough material on hand for the bookings already accepted?
- What changed, and when?

### 1.2 Users

| Persona                  | Goal                                                                          | Primary views                          |
| ------------------------ | ----------------------------------------------------------------------------- | -------------------------------------- |
| Member (`member` role)   | Book a machine they are certified for, reserve materials, see the schedule    | Dashboard, Schedule, Inventory         |
| Manager (`manager` role) | Keep the roster current, protect inventory, plan maintenance, audit activity  | Members, Machines, Inventory, Activity |
| Reviewer / auditor       | Inspect the append-only activity trail and download the booking ledger as CSV | Activity, Schedule export              |

Roles are descriptive in this release: there is no authentication, and the API does not enforce
role separation (see [section 10](#10-limitations)).

### 1.3 Scope

In scope: dashboard and analytics; a member roster with certifications selected at member creation
and suspend/reactivate; conflict-aware machine booking; inventory reservations with signed
adjustments and atomic completion/cancellation; machine status and maintenance blackout
scheduling; an append-only activity trail; a bookings CSV export; a responsive accessible client;
and deterministic seeded demo data.

Not implemented in this release:

- **No authentication.** There are no sessions, tokens, or per-request identity. `role` and
  `memberId` are descriptive fields chosen by the client.
- **No certification edits after creation.** Certifications are selected when a member is created;
  the API has no endpoint to assign, update, or remove a certification later, and the UI exposes
  no such control.
- **No JSON export and no activity CSV.** The only export is `GET /api/export/bookings.csv`.
- **No maintenance status transition endpoint.** Maintenance blocks are created as `scheduled`
  and are never mutated afterwards.
- No booking edits after creation (cancel and rebook to change a window or its materials), no
  payments, no notifications, and no multi-site support.

## 2. Data model

### 2.1 Tables

Nine tables are created idempotently (`CREATE TABLE IF NOT EXISTS`) and versioned through
SQLite's `user_version` (schema version `1`):

| Table                   | Purpose                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `certifications`        | Catalogue of machine certifications (`id`, `name`, `description`, timestamps)                        |
| `members`               | Roster (`id`, `name`, unique case-insensitive `email`, `role`, `status`, `joined_at`, `updated_at`)  |
| `member_certifications` | Which member holds which certification, with `issued_on`/`expires_on` dates (`YYYY-MM-DD` or `NULL`) |
| `machines`              | Machine fleet (`status`, optional `requires_certification_id`, `hourly_rate`, location, description) |
| `materials`             | Inventory (`on_hand`, stored `reserved`, `reorder_point`, unit, location)                            |
| `maintenance_blocks`    | Scheduled blackouts (`machine_id`, start/end, reason, `status`)                                      |
| `bookings`              | Machine bookings (`member_id`, `machine_id`, window, `status`, purpose, `estimated_cost`)            |
| `booking_materials`     | Material lines that belong to a booking (cascade with the booking)                                   |
| `activity`              | Append-only audit rows (`entity_type`, `entity_id`, `action`, `detail`, `created_at`)                |

SQL uses snake_case; the public DTOs in `src/shared/contracts.ts` use camelCase. Timestamps are
ISO 8601 UTC strings. Status vocabularies are enforced with `CHECK` constraints
(`members.status IN ('active','suspended')`,
`machines.status IN ('available','maintenance','retired')`,
`bookings.status IN ('requested','confirmed','checked_in','completed','cancelled','no_show')`,
`maintenance_blocks.status IN ('scheduled','completed','cancelled')`). Time ranges are checked in
both directions (`ends_at > starts_at`), stock may never be negative
(`on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand`), and foreign keys are enabled on every
connection with a 5-second busy timeout.

### 2.2 Derived and transactional state

- `materials.reserved` is a stored value maintained inside the same transaction as every bookings
  mutation: creating a booking adds each material quantity, cancelling or marking `no_show`
  subtracts it, and completing subtracts it from both `reserved` and `on_hand`. The seed recomputes
  `reserved` from non-terminal booking lines so the ledger can never disagree with the schedule.
- `available` is always derived as `onHand - reserved` (never exposed as a negative number).
- `estimatedCost` is `round(hours × machine.hourlyRate, 2)` over the half-open window; quantities
  and money are normalized to 3 and 2 decimals respectively to absorb floating-point noise.
- Every mutation writes exactly one `activity` row in the same database transaction as the change
  it describes. There is no update or delete path for activity rows.

### 2.3 Domain rules

- **Certification rule.** A booking may only be created when the member holds the machine's
  required certification and that certification's expiry date is on or after the booking end date
  (compared by calendar day). A missing or `NULL` expiry is treated as invalid. When a member is
  created, every selected certification is recorded with an issue date of that day and an expiry
  one year later; there is no API path that writes any other expiry.
- **Member rule.** Only `active` members may create bookings; a suspended member receives
  `MEMBER_SUSPENDED`. Suspending an active member is refused with `ACTIVE_BOOKING` while they have
  a `requested`/`confirmed`/`checked_in` booking that has not ended yet.
- **Machine rule.** Only machines with status `available` can be booked; `maintenance` and
  `retired` machines return `MACHINE_UNAVAILABLE`. Moving a machine off `available` is refused
  with `ACTIVE_BOOKING` while it has an active booking that has not ended yet. A `retired` machine
  cannot be scheduled for maintenance.
- **Conflict rule.** Two windows conflict when `a.startsAt < b.endsAt && b.startsAt < a.endsAt`
  (half-open). A machine may not have two active bookings or an active booking plus a `scheduled`
  maintenance block in overlapping windows, and a member may not hold two overlapping active
  bookings on any machine. Active statuses are `requested`, `confirmed`, and `checked_in`.
  Conflicts return `CONFLICT` with the conflicting id, window, and reason in `fields`/`details`.
- **Reservation rule.** Creating a booking reserves its material immediately. If the requested
  quantity exceeds `available`, creation fails with `INSUFFICIENT_STOCK` and nothing is written.
- **Consumption rule.** Completing a booking consumes stock (`on_hand` and `reserved` both
  decrease) in one transaction. Cancelling or marking a booking `no_show` releases the reservation
  without consuming stock. A settlement that would drive either value below zero returns
  `CONFLICT` and leaves the booking and stock unchanged.
- **Adjustment rule.** A signed adjustment changes `on_hand` only and must keep
  `on_hand >= 0` and `on_hand >= reserved`, otherwise `CONFLICT` is returned and nothing changes.
  `delta` must be a finite non-zero number with magnitude at most 100000, and `reason` is
  required (2–160 characters).
- **Audit rule.** Every successful mutation appends one human-readable activity row; rejected
  requests write nothing.

### 2.4 Booking status transitions

| From                                | Allowed next statuses                | Stock side effects                             |
| ----------------------------------- | ------------------------------------ | ---------------------------------------------- |
| `requested`                         | `confirmed`, `cancelled`             | Cancelling releases reservations               |
| `confirmed`                         | `checked_in`, `cancelled`, `no_show` | Cancelling / no-show release reservations      |
| `checked_in`                        | `completed`, `cancelled`             | Completing consumes stock; cancelling releases |
| `completed`, `cancelled`, `no_show` | none (terminal)                      | —                                              |

Any other move returns `INVALID_TRANSITION`. Transitions are validated against the stored status;
they do not re-run overlap checks, because only active bookings hold a slot and those slots were
verified when the booking was created. Repeating the current status is also rejected.

## 3. Seed data

`openDatabase` applies the schema and seeds each table only while it is empty, so reopening an
existing file is a no-op. Seed rows use fixed ids and the reference timestamp
`2026-10-13T08:00:00.000Z` (`SEED_REFERENCE_DATE = 2026-10-13`).

**Certifications (5):** `cert-wood` Woodshop Safety, `cert-cnc` CNC Router Operator, `cert-laser`
Laser Cutter Operator, `cert-metal` Metal Shop Basics, `cert-print` 3D Printing Basics.

**Members (5):**

| id            | name         | email                    | role    | status    | certifications                                          |
| ------------- | ------------ | ------------------------ | ------- | --------- | ------------------------------------------------------- |
| `member-ava`  | Ava Chen     | ava.chen@example.com     | manager | active    | wood (2027-03-31), cnc (2026-12-31)                     |
| `member-ben`  | Ben Ortiz    | ben.ortiz@example.com    | member  | active    | laser (2026-10-18), wood (2026-11-30), cnc (2026-12-31) |
| `member-cora` | Cora Malik   | cora.malik@example.com   | member  | suspended | wood (2026-08-01), laser (2026-12-15)                   |
| `member-dee`  | Dee Nakamura | dee.nakamura@example.com | member  | active    | cnc (2026-11-30), laser (2027-01-15)                    |
| `member-eli`  | Eli Thompson | eli.thompson@example.com | member  | suspended | metal (2027-06-30)                                      |

**Machines (5):**

| id                   | name                | category            | status      | requires     | rate/h |
| -------------------- | ------------------- | ------------------- | ----------- | ------------ | ------ |
| `machine-cnc-01`     | ShopBot CNC Router  | wood                | available   | `cert-cnc`   | 45     |
| `machine-laser-01`   | Epilog Laser Cutter | digital fabrication | available   | `cert-laser` | 30     |
| `machine-lathe-01`   | Jet Metal Lathe     | metal               | maintenance | `cert-metal` | 40     |
| `machine-printer-01` | Prusa 3D Printer    | digital fabrication | retired     | `cert-print` | 25     |
| `machine-saw-01`     | Panel Saw           | wood                | available   | `cert-wood`  | 20     |

**Materials (5):**

| id                   | name                     | unit   | on hand | reorder point |
| -------------------- | ------------------------ | ------ | ------- | ------------- |
| `material-plywood`   | Birch Plywood 18mm       | sheets | 24      | 10            |
| `material-mdf`       | MDF Sheet 12mm           | sheets | 15      | 8             |
| `material-filament`  | PLA Filament (Black)     | grams  | 1500    | 2000          |
| `material-aluminium` | Aluminium Sheet 2mm      | sheets | 10      | 4             |
| `material-acrylic`   | Cast Acrylic 3mm (Clear) | sheets | 40      | 12            |

**Bookings (4), all in UTC:**

| id                       | member       | machine            | window (UTC)             | status    | materials  |
| ------------------------ | ------------ | ------------------ | ------------------------ | --------- | ---------- |
| `booking-ben-cnc`        | `member-ben` | `machine-cnc-01`   | 2026-10-09 09:00 → 11:30 | completed | plywood ×4 |
| `booking-dee-laser`      | `member-dee` | `machine-laser-01` | 2026-10-10 13:00 → 15:00 | completed | acrylic ×2 |
| `booking-ava-cnc`        | `member-ava` | `machine-cnc-01`   | 2026-10-15 09:00 → 10:30 | confirmed | plywood ×6 |
| `booking-dee-laser-next` | `member-dee` | `machine-laser-01` | 2026-10-20 13:00 → 15:30 | requested | acrylic ×3 |

**Maintenance (1):** `block-lathe-service` on `machine-lathe-01`, 2026-10-18 08:00–12:00 UTC,
reason "Spindle bearing replacement", status `scheduled`.

**Activity:** 13 seeded rows (`activity-0001` … `activity-0013`) describing the history above.

Resulting derived state: plywood `reserved: 6` (`available: 18`), acrylic `reserved: 3`
(`available: 37`), all other materials `reserved: 0`; PLA filament is the single low-stock
material (`1500 <= 2000`), and the dashboard reports 3 active members (Ava, Ben, Dee), 3 available
machines (CNC, laser, saw), and 2 upcoming active bookings (1 confirmed + 1 requested).

## 4. HTTP API

Base path `/api`. Requests and responses are JSON (`application/json`) except
`GET /api/export/bookings.csv` (`text/csv; charset=utf-8`). The client dev server proxies `/api`
to port 4173.

### 4.1 Envelopes

- **Success:** `{ "data": ... }` for every JSON route except `GET /api/health`, which returns a raw
  status object (`{ status, service, storage, version, uptimeSeconds }`) with no-store caching.
- **Failure:** `{ "error": { "code", "message", "fields"?, "details"? } }`. `fields` and `details`
  are aliases carrying the same structured context (conflicting ids, windows, limits) whenever a
  failure has context. Validation failures carry a `field -> message` map. `INTERNAL_ERROR`
  responses keep the message generic and log the cause server-side.
- **Unknown `/api/*` routes** always answer with a JSON 404 instead of a framework error page.

### 4.2 Routes

| Method | Route                            | Query / body                                                                                                                  | Success                                                                |
| ------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/api/health`                    | —                                                                                                                             | `200` raw `{ status: "ok", service, storage, version, uptimeSeconds }` |
| GET    | `/api/dashboard`                 | —                                                                                                                             | `200 { data: DashboardData }`                                          |
| GET    | `/api/analytics`                 | —                                                                                                                             | `200 { data: Analytics }`                                              |
| GET    | `/api/certifications`            | —                                                                                                                             | `200 { data: Certification[] }`                                        |
| GET    | `/api/members`                   | `q` (substring of name or email, ≤120 chars), `status` (`active` \| `suspended`)                                              | `200 { data: Member[] }`                                               |
| POST   | `/api/members`                   | `{ name (2–80), email, role? (default member), certificationIds? (≤5 known, unique) }`                                        | `201 { data: Member }`                                                 |
| PATCH  | `/api/members/{id}/status`       | `{ status: "active" \| "suspended" }`                                                                                         | `200 { data: Member }`                                                 |
| GET    | `/api/machines`                  | —                                                                                                                             | `200 { data: Machine[] }`                                              |
| PATCH  | `/api/machines/{id}/status`      | `{ status: "available" \| "maintenance" \| "retired" }`                                                                       | `200 { data: Machine }`                                                |
| POST   | `/api/machines/{id}/maintenance` | `{ startsAt, endsAt (ISO 8601, startsAt < endsAt), reason (2–160) }`                                                          | `201 { data: MaintenanceBlock }`                                       |
| GET    | `/api/maintenance`               | —                                                                                                                             | `200 { data: MaintenanceBlock[] }`                                     |
| GET    | `/api/materials`                 | —                                                                                                                             | `200 { data: Material[] }`                                             |
| PATCH  | `/api/materials/{id}/stock`      | `{ delta (non-zero, \|delta\| ≤ 100000), reason (2–160) }`                                                                    | `200 { data: Material }`                                               |
| GET    | `/api/bookings`                  | `status`, `from`, `to` (ISO date or date-time; `from` keeps bookings ending after it, `to` keeps bookings starting before it) | `200 { data: Booking[] }` ordered by `startsAt`                        |
| POST   | `/api/bookings`                  | `{ memberId, machineId, startsAt, endsAt, purpose (3–160), materials? (≤10 unique lines, quantity ≤10000) }`                  | `201 { data: Booking }` (status `requested`)                           |
| PATCH  | `/api/bookings/{id}/status`      | `{ status }`                                                                                                                  | `200 { data: Booking }`                                                |
| GET    | `/api/activity`                  | `limit` (1–100, default 50)                                                                                                   | `200 { data: Activity[] }` newest first                                |
| GET    | `/api/export/bookings.csv`       | —                                                                                                                             | `200 text/csv`, attachment `benchflow-bookings.csv`                    |

DTO shapes are defined in `src/shared/contracts.ts`: `Certification`, `Member` (with
`certifications[]` and `bookingCount`), `Machine` (with `requiresCertificationName` and
`nextBookingAt`), `Material` (with derived `available`), `Booking` (with resolved member/machine
names and `materials[]`), `MaintenanceBlock`, `Activity`, `Analytics`, and `DashboardData`.

### 4.3 Failure codes per route

| Route                                 | Failure codes                                                                                                                                                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/members`                   | `VALIDATION_ERROR` (400); `CONFLICT` (409, duplicate email)                                                                                                                                                                                        |
| `PATCH /api/members/{id}/status`      | `VALIDATION_ERROR` (400); `NOT_FOUND` (404); `ACTIVE_BOOKING` (409)                                                                                                                                                                                |
| `PATCH /api/machines/{id}/status`     | `VALIDATION_ERROR` (400); `NOT_FOUND` (404); `ACTIVE_BOOKING` (409)                                                                                                                                                                                |
| `POST /api/machines/{id}/maintenance` | `VALIDATION_ERROR` (400); `NOT_FOUND` (404); `CONFLICT` (409, booking or blackout overlap); `MACHINE_UNAVAILABLE` (409, retired)                                                                                                                   |
| `PATCH /api/materials/{id}/stock`     | `VALIDATION_ERROR` (400); `NOT_FOUND` (404); `CONFLICT` (409, below zero or below reserved)                                                                                                                                                        |
| `GET /api/bookings`                   | `VALIDATION_ERROR` (400, invalid `status`/`from`/`to`)                                                                                                                                                                                             |
| `POST /api/bookings`                  | `VALIDATION_ERROR`; `NOT_FOUND` (unknown member, machine, or material); `MEMBER_SUSPENDED`; `MACHINE_UNAVAILABLE`; `CERTIFICATION_REQUIRED`; `CONFLICT` (member, machine, or maintenance overlap); `INSUFFICIENT_STOCK` (all 409 where applicable) |
| `PATCH /api/bookings/{id}/status`     | `VALIDATION_ERROR` (400); `NOT_FOUND` (404); `INVALID_TRANSITION` (409); `CONFLICT` (409, stock settlement)                                                                                                                                        |
| `GET /api/activity`                   | `VALIDATION_ERROR` (400, `limit` outside 1–100)                                                                                                                                                                                                    |
| any unknown `/api/*` route            | `NOT_FOUND` (404)                                                                                                                                                                                                                                  |

Framework errors are normalized too: 405 → `METHOD_NOT_ALLOWED`, 413 → `PAYLOAD_TOO_LARGE`,
415 → `UNSUPPORTED_MEDIA_TYPE`, and any unexpected failure → `INTERNAL_ERROR` (500).

Example — creating a booking that collides with the seeded CNC booking:

```bash
curl -s -X POST http://127.0.0.1:4173/api/bookings \
  -H 'content-type: application/json' \
  -d '{"memberId":"member-ava","machineId":"machine-cnc-01","startsAt":"2026-10-15T09:30:00.000Z","endsAt":"2026-10-15T10:30:00.000Z","purpose":"Collision check"}'
# {"error":{"code":"CONFLICT","message":"ShopBot CNC Router is already booked by booking-ava-cnc overlapping ...","fields":{...},"details":{...}}}
```

### 4.4 CSV export

`GET /api/export/bookings.csv` returns every booking with the header
`id,member,machine,startsAt,endsAt,status,purpose,estimatedCost,materials`. The `materials` cell
lists the reservation lines as `Name xQuantity unit` joined with `; `. Fields containing a comma,
a double quote, or a line break are quoted per RFC 4180, and the header row is always present even
for an empty ledger.

## 5. Client

The Preact client mounts into `#app` and is served by the same Hapi process as the API. Views:

| View      | Contents                                                                                                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard | Four metric tiles (Active members, Available machines, Upcoming bookings, Low stock materials), a separate Utilization panel with progress bar and completed hours, booking pipeline, next bookings, and alerts |
| Schedule  | Status filter, booking table with per-row transitions, and the labelled booking dialog                                                                                                                          |
| Members   | Search/role/status filters, roster cards with certification badges, create-member dialog, suspend/reactivate actions                                                                                            |
| Machines  | Machine cards with status control and the maintenance blackout list with the scheduling dialog                                                                                                                  |
| Inventory | Material cards (on hand, reserved, available, reorder point), low-stock highlighting, adjust-stock dialog, CSV export                                                                                           |
| Activity  | Newest-first activity timeline                                                                                                                                                                                  |

Cross-cutting client requirements:

1. Every request goes to the real `/api`; there are no mocked or hard-coded production data flows.
   A failed request surfaces a visible, retryable error.
2. Each data view renders explicit loading (`role="status"`), empty, error (`role="alert"`), and
   success states; mutations show success or failure toasts and keep the user's input on failure.
3. Dialogs are keyboard accessible: labelled fields, focus moved into the dialog on open, focus
   trapped while open, `Escape` closes the dialog, and focus returns to the opener afterwards.
4. The layout is responsive down to a 390 px viewport: navigation stays a labelled landmark
   (`Primary` / `Primary compact`), and no view scrolls horizontally.
5. Data shown after a page reload or a server restart comes back from SQLite.

## 6. Acceptance criteria

### 6.1 Workflow 1 — Dashboard and analytics

1. `GET /api/dashboard` and `GET /api/analytics` compute their values from stored rows on every
   request: metrics, booking pipeline, next five active bookings, alerts, utilization, and top
   machines.
2. `metrics.activeMembers`, `availableMachines`, `upcomingBookings`, `lowStockMaterials`, and
   `utilizationPercent` reflect the seeded workshop immediately after first start; utilization lies
   between 0 and 100.
3. `statusBreakdown` always contains all six `BookingStatus` keys, and `topMachines` lists at most
   five machines with positive booked hours, descending.
4. Alerts are generated from data: warning for every material whose `available <= reorderPoint`,
   warning for every expired member certification, warning for every suspended member, and an info
   alert for a scheduled maintenance block within the next seven days.
5. The Dashboard view renders the four metric tiles (Active members, Available machines, Upcoming
   bookings, Low stock materials) plus the separate Utilization panel with its progress bar showing
   utilization and completed hours, along with the pipeline, the next bookings, and the alerts, with
   loading, empty, error, and success states; creating or cancelling a booking changes the metrics
   after a refresh.

### 6.2 Workflow 2 — Member roster with certifications

1. `GET /api/members` returns each member with certifications, per-certification `valid`
   computed against today, and a booking count; `q` matches name or email and `status` filters
   active/suspended.
2. `POST /api/members` validates the shared contract (name 2–80 characters, valid unique email,
   optional role, up to five unique known certifications), rejects a duplicate email with
   `CONFLICT`, and returns the created member with `201`.
3. A member created with certifications is stored as active with each certification issued today
   and expiring one year later; certifications cannot be added, edited, or removed afterwards.
4. `PATCH /api/members/{id}/status` accepts only `active`/`suspended`; suspending is refused with
   `ACTIVE_BOOKING` while the member has a booking that has not ended; a suspended member cannot
   create bookings (`MEMBER_SUSPENDED`).
5. The Members view supports search and filters, creates members with certification checkboxes,
   shows valid/expired badges, and suspends/reactivates with visible success and error feedback.

### 6.3 Workflow 3 — Conflict-aware machine booking

1. `POST /api/bookings` validates the shared contract: ISO timestamps with `startsAt < endsAt`,
   purpose 3–160 characters, at most ten unique material lines with `0 < quantity <= 10000`.
2. Creation is rejected with `CONFLICT` when the machine is already booked, the member already has
   an overlapping booking, or a scheduled maintenance blackout overlaps; the conflicting id and
   window are returned in `fields`/`details`.
3. Creation is rejected with `MACHINE_UNAVAILABLE` for `maintenance`/`retired` machines,
   `MEMBER_SUSPENDED` for suspended members, `CERTIFICATION_REQUIRED` when the required
   certification is missing or expires before the booking ends, and `INSUFFICIENT_STOCK` when a
   material line exceeds `available`.
4. A successful creation returns `201` with status `requested`, resolved member/machine names and
   material lines, and the computed `estimatedCost`; the materials are reserved immediately, so
   `available` drops before the booking is confirmed.
5. `GET /api/bookings` filters by `status`, `from`, and `to` (overlap window, ordered by start
   time), and `PATCH /api/bookings/{id}/status` follows the transition table exactly, rejecting
   everything else with `INVALID_TRANSITION`.
6. The Schedule view creates bookings through the labelled dialog, shows the API conflict message
   in the form without losing input, lists bookings with status and cost, and offers only the
   transitions allowed from the stored status.

### 6.4 Workflow 4 — Inventory reservations, adjustments, completion

1. `GET /api/materials` returns `onHand`, stored `reserved`, derived `available`, `reorderPoint`,
   `unit`, and `location`.
2. `PATCH /api/materials/{id}/stock` applies a signed adjustment atomically; a delta that would
   drive `on_hand` below zero or below the reserved amount returns `CONFLICT` and changes nothing.
3. Completing a booking consumes its reserved stock (`on_hand` and `reserved` decrease) in one
   transaction; an unsatisfiable settlement returns `CONFLICT` and leaves both stock and status
   unchanged.
4. Cancelling a booking or marking it `no_show` releases its reservations so `available`
   increases; terminal bookings cannot change again.
5. Every adjustment and stock settlement appends exactly one activity row; the Inventory view
   shows levels with low-stock highlighting, records adjustments through a labelled dialog, and
   reports success or the server's error.

### 6.5 Workflow 5 — Machines, maintenance, and audit export

1. `PATCH /api/machines/{id}/status` changes a machine between `available`, `maintenance`, and
   `retired`, refusing to leave `available` while active bookings exist (`ACTIVE_BOOKING`).
2. `POST /api/machines/{id}/maintenance` creates a `scheduled` blackout for a non-retired machine,
   rejecting windows that overlap an active booking or another scheduled block with `CONFLICT`.
3. Blacked-out machines cannot be booked for the overlapping window (`CONFLICT`), and there is no
   endpoint that completes or cancels a maintenance block.
4. `GET /api/activity` returns the append-only trail newest first with `limit` between 1 and 100
   (default 50), including one row per mutation from every workflow.
5. `GET /api/export/bookings.csv` downloads every booking as RFC 4180 CSV with the documented
   header and quoting rules; the Inventory view triggers that download from the UI.
6. The Machines view schedules blackouts with conflict feedback and lists them; the Activity view
   shows the timeline with loading, empty, error, and success states.

### 6.6 Cross-cutting criteria

1. All JSON success responses use `{ data: ... }` (except raw `/api/health`) and all failures use
   `{ error: { code, message, fields?, details? } }`.
2. Mutations are transactional: a rejected request never leaves partial state behind, and every
   accepted mutation appends its activity row in the same transaction.
3. The client state is always fetched from `/api`; there are no hard-coded or mocked production
   data flows, and failures are visible and retryable.
4. The interface provides accessible loading, empty, error, and success states; dialogs trap focus,
   close on `Escape`, and restore focus to their opener; the layout is usable at 390 px without
   horizontal scrolling.
5. Persistence: rows written through the API survive a server restart (same `BENCHFLOW_DB_PATH`),
   reopening an existing file never duplicates the seed, and the browser reloads data from SQLite
   rather than client memory.

## 7. Configuration and persistence

| Variable               | Default              | Purpose                                                                                                                                                                     |
| ---------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BENCHFLOW_DB_PATH`    | `./benchflow.sqlite` | SQLite file, resolved against the process working directory; parent directories are created automatically                                                                   |
| `BENCHFLOW_RESET_DB`   | unset                | `1` deletes only the resolved target file (plus `-journal`/`-wal`/`-shm` siblings, forced so missing files are fine) before opening a file database; ignored for `:memory:` |
| `PORT`                 | `4173`               | HTTP port for the API and the production client                                                                                                                             |
| `HOST`                 | `0.0.0.0`            | Bind address                                                                                                                                                                |
| `BENCHFLOW_CLIENT_DIR` | `dist/client`        | Optional override for the built client directory served by the server                                                                                                       |

`openDatabase` resolves the path with this precedence — explicit argument, `BENCHFLOW_DB_PATH`,
then `./benchflow.sqlite` — performs the optional reset, creates the parent directory, opens the
connection with `foreign_keys = ON`, `busy_timeout = 5000`, WAL journal mode for file databases,
and `synchronous = NORMAL`, applies the idempotent schema, sets `user_version`, and seeds empty
tables. Restarting the server against the same file preserves all data.

## 8. Scripts and gates

| Gate              | Command                                                                |
| ----------------- | ---------------------------------------------------------------------- |
| install           | `npm ci`                                                               |
| lint              | `npm run lint`                                                         |
| format check      | `npm run format:check`                                                 |
| typecheck         | `npm run typecheck` (plus the server build implied by `npm run build`) |
| unit tests        | `npm run test:unit`                                                    |
| integration tests | `npm run test:integration`                                             |
| all tests         | `npm test`                                                             |
| build             | `npm run build` (server → `dist/server`, client → `dist/client`)       |
| end-to-end        | `npm run test:e2e` (Playwright Chromium, port 4173)                    |
| run               | `npm start` (smoke URL `http://127.0.0.1:4173/api/health`)             |
| dev               | `npm run dev` (Vite on 5173, `/api` proxied to 4173)                   |

`.github/workflows/ci.yml` runs those gates on Node 24: install, Playwright browser setup, lint,
format, typecheck, the unit and integration suites, build, the Playwright suite, and finally a
packaged-server smoke test that waits for `/api/health` and, on timeout, prints the captured
`npm start` log and fails with an explicit error.

## 9. Test strategy

- **Unit** (`tests/unit`, Vitest, Node): contract schemas and boundary values, booking transition
  table, conflict predicates, cost and quantity math, store rules against an in-memory database,
  API client envelopes, and persistence across a close/reopen cycle.
- **Integration** (`tests/integration`, Vitest, Node): boot the real Hapi server against a
  temporary `.tmp/*.sqlite` file and drive it over HTTP, asserting seed integrity, filters,
  transactional rejections, stock settlement, activity rows, status guards, and CSV output.
- **End-to-end** (`tests/e2e`, Playwright, Chromium): run the production build on port 4173 with
  `BENCHFLOW_DB_PATH=.tmp/e2e.sqlite` and `BENCHFLOW_RESET_DB=1`, exercising booking creation and
  reload persistence, inventory adjustment, conflict failure messaging, status transitions, the
  activity timeline, keyboard dismissal, and the 390 px layout.

## 10. Limitations

- No authentication or session handling; the desk is intended for one trusted local operator, and
  `role`/`memberId` are descriptive.
- Certifications are fixed at member creation; no endpoint or UI edits them afterwards.
- Only bookings are exported (CSV). JSON exports and the activity CSV described by earlier drafts
  do not exist.
- Maintenance blocks are created as `scheduled` and never transition; there is no completion or
  cancellation endpoint.
- Booking edits are limited to status transitions; windows and materials cannot change after
  creation.
- Single SQLite file and single server process: no horizontal scaling; concurrent writers rely on
  the busy timeout.
- List endpoints cap their result sets instead of paginating beyond the documented limits.
- Money is a single implied currency displayed as a plain number; there is no tax, invoicing, or
  payment handling.
