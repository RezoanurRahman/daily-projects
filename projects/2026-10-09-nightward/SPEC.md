# Nightward — Acceptance Specification

Nightward is a durable observing planner for **small astronomy clubs** (roughly 5–60 members) that
meet in person, plan dark-sky sessions together, and record what they actually saw. It runs as one
local Node.js service and stores everything in one SQLite database file, so a club owns its observing
history without a cloud account.

This document is the acceptance contract for the v0.1 build. It defines the user, the five connected
workflows, the domain rules, the data model, the HTTP API, the quality expectations, and what is
explicitly out of scope. Implementation, tests, and reviews are evaluated against it.

## 1. User and operating context

- **Primary user:** an observing coordinator ("lead") in a small astronomy club who plans sessions,
  schedules targets for members and equipment, and keeps the club's observing log.
- **Secondary users:** club members who record observations and browse the dashboard, target library
  and activity feed.
- **Deployment:** one club, one machine, one process. The server binds port `4173`
  (`PORT`) and is reachable at <http://127.0.0.1:4173> by default.
- **Authentication:** none in v0.1. Access control is network-level (trusted LAN). The member
  library identifies people for planning and logging; it is not a security boundary.
- **Time:** the API exchanges ISO-8601 UTC strings. The UI converts to the browser's local time in
  date/time inputs; the stored form is always UTC. IDs are auto-incrementing integers.

## 2. Domain model

| Entity       | Fields                                                                                                                                                                                                                     | Notes                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Session`    | `id`, `title`, `site`, `startsAt`, `endsAt`, `status`, `notes`, `createdAt`, `updatedAt`, `targetCount`, `observedCount`, `completionPercent`                                                                              | `status` ∈ `planned` \| `in_progress` \| `completed` \| `cancelled`; counts are derived from assignments                                               |
| `Target`     | `id`, `name`, `kind`, `magnitude`, `bestSeason`, `notes`, `createdAt`                                                                                                                                                      | `kind` ∈ `planet` \| `nebula` \| `galaxy` \| `cluster` \| `double_star` \| `other`; `name` unique (case-insensitive); `magnitude` ∈ [−5, 30] or `null` |
| `Member`     | `id`, `name`, `callsign`, `role`, `active`, `createdAt`                                                                                                                                                                    | `role` ∈ `observer` \| `lead` \| `guest`; `name` unique (case-insensitive)                                                                             |
| `Assignment` | `id`, `sessionId`, `targetId`, `memberId`, `plannedStart`, `plannedEnd`, `priority`, `status`, `observationNotes`, `seeingRating`, `observedAt`, `createdAt`, `updatedAt`, joined `targetName`, `targetKind`, `memberName` | `priority` ∈ 1 \| 2 \| 3; `status` ∈ `queued` \| `observed` \| `skipped`; `seeingRating` ∈ 1–5 or `null`; one row per target per session               |
| `Activity`   | `id`, `entityType`, `entityId`, `action`, `message`, `createdAt`                                                                                                                                                           | Append-only club log: `entityType` ∈ `session` \| `target` \| `member` \| `assignment`                                                                 |

Sessions carry a derived completion: `completionPercent = round(observed / total * 100)`, clamped to
0–100 and 0 when the session has no assignments.

## 3. The five connected workflows

### WF1 — Dashboard and insights

The Overview view is the landing page. It reads `GET /api/dashboard` for the club snapshot
(upcoming sessions, next session, library size, observations logged, completion, recent activity,
target-kind breakdown, member load) and `GET /api/analytics?from=&to=` for a chosen date range
(sessions planned/completed, targets planned, observations logged, completion percentage, observed
minutes, breakdown by target kind and by member). Everything is computed on read from the persisted
rows; nothing on the dashboard is stored or cached.

**Acceptance criteria**

- AC-1.1 `completionPercent` in dashboard metrics equals `round(observed assignments / all
assignments × 100)` for the same data, and `0` when there are no assignments.
- AC-1.2 `upcomingSessions` lists non-cancelled sessions whose `endsAt` is not in the past, ordered
  by `startsAt`, and `nextSession` is the first of them (or `null`).
- AC-1.3 `recentActivity` is the ten newest activity entries, newest first.
- AC-1.4 `/api/analytics` only counts sessions whose `startsAt` falls inside `[from, to]`; an
  inverted range (`from` after `to`) returns `400 VALIDATION_ERROR` and nothing is rendered.
- AC-1.5 `observedMinutes` sums the planned duration (`plannedEnd − plannedStart`, rounded whole
  minutes) of `observed` assignments in range, and `byMember` reports planned/observed minutes per
  member.
- AC-1.6 The dashboard reloads its numbers after a session, target, member, assignment, or
  observation change without restarting the server.
- AC-1.7 Loading, empty, and error states follow §6.

### WF2 — Session planning

Members plan observing nights: title, site, start/end (UTC), notes, and a status lifecycle
(`planned → in_progress → completed`, `cancelled` reachable from either non-terminal state).
Sessions own their schedule of assignments.

**Acceptance criteria**

- AC-2.1 `POST /api/sessions` with valid input returns `201` and the created session; it appears in
  `GET /api/sessions` (ordered by `startsAt` ascending).
- AC-2.2 Inputs are validated per §5.1: `endsAt` must be after `startsAt`, timestamps must be valid
  ISO-8601, `title`/`site` are required, notes are optional, and unknown keys are rejected. Invalid
  input returns `400 VALIDATION_ERROR` with per-field `details`, and the form keeps the user's input
  and shows the message next to the offending field.
- AC-2.3 Status changes go through `POST /api/sessions/:id/status`. Only the transitions in §5.2 are
  allowed; anything else returns `409 CONFLICT` and persists nothing.
- AC-2.4 `GET /api/sessions/:id` returns the session together with its assignments and the recent
  session activity.
- AC-2.5 Sessions and their assignments survive a server restart on the same `NIGHTWARD_DB_PATH`.
- AC-2.6 Assignments cannot be created, edited, or deleted once the session is `completed` or
  `cancelled` (`409 CONFLICT`).

### WF3 — Conflict-aware target assignment

For each session the coordinator assigns targets to members with a planned window and a priority.
The substantive capability here is **schedule conflict detection**: the API refuses physically
impossible schedules instead of storing them.

**Acceptance criteria**

- AC-3.1 `POST /api/sessions/:id/assignments` with `{ targetId, memberId, plannedStart, plannedEnd,
priority? }` returns `201` with the assignment when the window fits inside the session and no
  conflict exists.
- AC-3.2 The same target assigned twice to one session returns `409 CONFLICT` with a `targetId`
  detail.
- AC-3.3 A member cannot hold two overlapping assignment windows in the same session: overlapping
  half-open intervals `[plannedStart, plannedEnd)` return `409 CONFLICT` with a `memberId` detail.
  Intervals that merely touch (`end === start`) are allowed.
- AC-3.4 An assignment whose window is outside `[session.startsAt, session.endsAt]`, or whose end is
  not after its start, is rejected (`400 VALIDATION_ERROR`).
- AC-3.5 `PATCH /api/assignments/:id` applies the same window and overlap checks (ignoring the
  assignment itself), and `DELETE /api/assignments/:id` removes a queued assignment.
- AC-3.6 Only `queued` assignments can be edited or deleted; `observed`/`skipped` are terminal and
  return `409 CONFLICT`.
- AC-3.7 Unknown sessions, targets, or members return `404 NOT_FOUND`.

### WF4 — Observation logging with auditable transitions

Members log what was observed by moving assignments through an explicit status machine and recording
notes, a seeing rating and a timestamp. The substantive capability here is the **auditable
transition log**: every mutation writes an append-only activity entry that the club can review.

**Acceptance criteria**

- AC-4.1 Marking an assignment `observed` (via `PATCH /api/assignments/:id` with `{ status:
"observed", observationNotes?, seeingRating?, observedAt? }`) records `observedAt` (supplied value
  or the transition time), an optional `seeingRating` 1–5, and notes (≤ 2000 chars).
- AC-4.2 Marking an assignment `skipped` reasons the skip through `observationNotes`; `observed` and
  `skipped` are terminal (`409 CONFLICT` on any further change).
- AC-4.3 Every mutation appends exactly one activity entry: create/update/delete for sessions,
  targets, and members, status changes for sessions, and created/updated/observed/skipped for
  assignments. Entries carry `entityType`, `entityId`, `action`, `message`, `createdAt`.
- AC-4.4 `GET /api/activity?limit=` returns the club log newest first (default 20, capped at 200);
  activity rows are never updated or deleted by the API.
- AC-4.5 An invalid transition (for example `queued → queued`, or editing an `observed` assignment)
  returns `409 CONFLICT` and leaves the row untouched.
- AC-4.6 The session detail view shows the status control per assignment and refreshes the session
  completion and the activity feed after each transition.
- AC-4.7 Form errors from the API are shown in the assignment form; the failed submission keeps its
  values.

### WF5 — Target and member library, and CSV export

The library keeps the club's reusable data: targets (what the club observes) and members (who
observes). It also provides the export that makes the data portable.

**Acceptance criteria**

- AC-5.1 `POST /api/targets` and `POST /api/members` validate per §5.1 and return `201`; duplicate
  target or member names return `409 CONFLICT` (case-insensitive).
- AC-5.2 `GET /api/targets?q=` and `GET /api/members?q=&active=` list records ordered by name
  (case-insensitive); search matches names.
- AC-5.3 Members can be retired with `PATCH /api/members/:id` `{ active: false }` without losing
  their history.
- AC-5.4 `GET /api/export.csv` returns `200`, `Content-Type: text/csv`, and
  `Content-Disposition: attachment; filename="nightward-export.csv"`. The CSV starts with the header
  `record,id,session_id,title,name,member,site,kind,status,priority,starts_at,ends_at,planned_start,
planned_end,observed_at,notes` followed by one row per session, target, member, and assignment, and
  each row's `record` column names the entity type.
- AC-5.5 Library changes are reflected in session/assignment pickers on the next load without a
  server restart.
- AC-5.6 Empty library and empty session states explain the next action (see §6).

## 4. Substantive capabilities

### 4.1 Schedule conflict detection

Assignment scheduling enforces the following, all inside one SQLite transaction so no partial
schedule is ever stored:

1. **Window containment** — `plannedStart < plannedEnd` and both lie inside the session window
   (`isWithinSessionWindow` in `src/shared/domain.ts`), touching the boundaries is allowed.
2. **Unique target per session** — the same `targetId` may appear only once in a session.
3. **Member double-booking** — for the same member, two assignment intervals in the same session
   may not overlap. Overlap is the half-open test
   `aStart < bEnd && bStart < aEnd` on ISO-8601 UTC instants, so consecutive assignments that share
   a boundary are legal.

Violations 2 and 3 return `409 CONFLICT` with a field-level `details` entry (`targetId` / `memberId`)
and a human-readable message naming the conflicting schedule; the repository performs the checks with
the same pure `rangesOverlap` helper that unit tests cover.

### 4.2 Computed analytics

Both dashboard and analytics are **computed on read** from persisted rows (no aggregate tables, no
caching), via pure helpers in `src/shared/domain.ts` (`completionPercent`, `minutesBetween`,
`rangesOverlap`) and repository aggregations:

- Dashboard metrics: `upcomingSessions` (non-cancelled sessions not yet ended), `activeTargets`
  (targets in the library), `observationsLogged` (assignments with status `observed`), and
  `completionPercent` across all assignments.
- Type breakdown: planned vs observed assignments per target kind.
- Member load: planned and observed minutes per member.
- Range analytics: sessions planned (non-cancelled) and completed whose `startsAt` is in
  `[from, to]`, targets planned, observations logged, completion percentage, observed minutes, and
  the same kind/member breakdowns.
- Given identical rows and range, the functions return identical output; there is no randomness and
  no hidden state.

## 5. Domain rules

### 5.1 Validation rules (single source of truth in `src/shared/domain.ts`)

| Field                                    | Rule                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| `Session.title`                          | required, trimmed, 1–100 chars                                            |
| `Session.site`                           | required, trimmed, 1–120 chars                                            |
| `Session.notes`                          | optional, ≤ 2000 chars                                                    |
| `Session.startsAt` / `endsAt`            | valid ISO-8601 UTC instants, `endsAt` strictly after `startsAt`           |
| `Session.status`                         | `planned` \| `in_progress` \| `completed` \| `cancelled`                  |
| `Target.name`                            | required, trimmed, 1–100 chars, unique case-insensitively                 |
| `Target.kind`                            | `planet` \| `nebula` \| `galaxy` \| `cluster` \| `double_star` \| `other` |
| `Target.magnitude`                       | optional number in [−5, 30] or `null`                                     |
| `Target.bestSeason`                      | optional, ≤ 40 chars                                                      |
| `Target.notes`                           | optional, ≤ 2000 chars                                                    |
| `Member.name`                            | required, trimmed, 1–100 chars, unique case-insensitively                 |
| `Member.callsign`                        | optional, ≤ 40 chars                                                      |
| `Member.role`                            | `observer` \| `lead` \| `guest`                                           |
| `Member.active`                          | boolean                                                                   |
| `Assignment.plannedStart` / `plannedEnd` | valid ISO-8601 instants inside the session window, start before end       |
| `Assignment.priority`                    | 1, 2, or 3                                                                |
| `Assignment.status`                      | `queued` \| `observed` \| `skipped`                                       |
| `Assignment.seeingRating`                | optional integer 1–5 or `null`                                            |
| `Assignment.observationNotes`            | optional, ≤ 2000 chars                                                    |
| Request bodies                           | JSON objects; unknown keys are rejected with `400 VALIDATION_ERROR`       |

### 5.2 Session status machine

```
planned      → in_progress | cancelled
in_progress  → completed | cancelled
completed    → (terminal)
cancelled    → (terminal)
```

### 5.3 Assignment status machine

```
queued → observed
queued → skipped      (observationNotes records why)
observed / skipped    → (terminal: no further edits or deletes)
```

## 6. Validation, error, empty, loading, and accessibility expectations

**HTTP conventions**

- All API responses are JSON except `GET /api/export.csv`. Unknown `/api/*` paths return JSON `404`
  and are never swallowed by the SPA fallback.
- Error envelope: `{ "error": { "code": "...", "message": "...", "details"?: { "<field>": "..." } } }`
  with stable codes `VALIDATION_ERROR` (`400`), `NOT_FOUND` (`404`), and `CONFLICT` (`409`).
  `details` maps field names to human-readable messages so forms can attach errors to inputs.
- Malformed JSON bodies return `400`, never `500`; unexpected failures return `500` without stack
  traces. API responses send `Cache-Control: no-store`.

**User interface**

- **Loading:** every view that fetches renders a visible loading state (`aria-busy`) before data is
  ready.
- **Empty:** every list (sessions, targets, members, activity) and the dashboard has an explicit
  empty state with a one-sentence explanation and the primary next action.
- **Error:** request failures render an inline error in the affected region plus a retry control; a
  global banner surfaces the failure when a view cannot render at all.
- **Success:** creates, updates, and status changes show a toast and refresh the affected lists,
  counts, and activity feed without a full page reload.
- **Validation:** field errors are linked to their inputs (`aria-describedby`, `aria-invalid`); the
  form keeps the submitted values after a failure; the first invalid field is focused on submit.
- **Accessibility:** a "Skip to content" link targeting `#main`; one `h1` per view with landmark
  structure (`banner`, `navigation`, `main`); every input has a programmatic label; navigation and all
  actions are real links/buttons reachable by keyboard with visible focus; the mobile navigation
  menu is keyboard operable; modals use `role="dialog"` and close on `Escape`; toasts are announced
  in a polite live region; status is never conveyed by color alone.
- **Responsive:** usable from 360 px to desktop widths; the primary navigation collapses on small
  screens; tables and panels reflow without horizontal page scrolling.
- **Stable test hooks:** the browser suite drives the app through `data-testid` hooks including
  `app-shell`, `nav-overview`, `nav-sessions`, `nav-targets`, `nav-members`, `nav-activity`,
  `session-card`, `session-form`, `session-title`, `session-site`, `session-start`, `session-end`,
  `session-save`, `assignment-form`, `assignment-target`, `assignment-member`, `assignment-start`,
  `assignment-end`, `assignment-save`, `assignment-status`, `toast`, `form-error`, `metric-*`,
  `next-session`, and `export-csv`. Renaming them is a contract change for `tests/e2e`.

## 7. Data integrity and persistence

- Storage is **SQLite via `better-sqlite3`** in a single file at `NIGHTWARD_DB_PATH` (default
  `.tmp/nightward.sqlite`; the parent directory is created on demand). Integration and e2e runs use
  temporary files too — the production path never uses in-memory storage.
- On startup: `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON`, then the idempotent schema
  (`CREATE TABLE IF NOT EXISTS`) is applied before the server listens.
- **Constraints:** `sessions.ends_at > starts_at`; target/member names are `COLLATE NOCASE UNIQUE`
  with trimmed non-empty checks; magnitude is constrained to [−5, 30]; assignment windows are
  ordered; `UNIQUE (session_id, target_id)`; foreign keys are
  `assignments.session_id → sessions(id) ON DELETE CASCADE`,
  `assignments.target_id → targets(id) ON DELETE RESTRICT`, and
  `assignments.member_id → members(id) ON DELETE RESTRICT`. There are no orphan rows.
- **Transactions:** every multi-row write (assignment creation/deletion, status transitions with
  their activity entries, session/target/member mutations) runs in a `db.transaction(...)`.
- **Audit trail:** activity rows are append-only — no API path updates or deletes them.
- **Timestamps:** stored as ISO-8601 UTC text; `updatedAt` changes on every accepted write.
- **Persistence:** data written before a restart is served after restarting with the same
  `NIGHTWARD_DB_PATH`; `NIGHTWARD_RESET_DB=1` deletes the file (and WAL sidecars) before startup, so
  e2e and the CI smoke test always start from a known database.
- **Seeding:** an empty database is filled with a deterministic astronomy-club dataset
  (`NIGHTWARD_SEED=0` disables seeding); the seed only runs when no club data exists and never
  overwrites user rows.
- SQLite files are never committed (`*.sqlite*` and `.tmp/` are ignored).

## 8. Architecture decisions

- **One npm package, three source areas.** `src/client` (SolidJS 1.9 + Vite SPA), `src/server`
  (Express 5 + better-sqlite3), `src/shared` (contracts, zod-shaped domain rules, pure helpers used
  by both sides and by the tests).
- **Client.** `index.html` mounts the app into `#root` from `src/client/main.tsx`; views are hash
  routes (`#/overview`, `#/sessions`, `#/sessions/:id`, `#/targets`, `#/members`, `#/activity`) with
  no router dependency. Vite builds `dist/client`; the dev server proxies `/api` to port 4173.
- **Server.** `tsc -p tsconfig.server.json` compiles `src` (CommonJS, `rootDir: src`) to
  `dist/server/index.js` + `dist/shared/*.js`; the root package stays CommonJS so
  `node dist/server/index.js` runs unchanged. `src/server/index.ts` opens the database, builds the
  Express app, serves `dist/client` statically, falls back to `index.html` for non-API GETs, and
  shuts down cleanly on SIGINT/SIGTERM.
- **Validation.** zod schemas in `src/server/validation.ts` mirror the shared unions, so HTTP
  validation cannot drift from the domain types; storage re-checks the rules through
  `src/shared/domain.ts`.
- **Database access.** A synchronous repository (`src/server/repository.ts`) over
  `better-sqlite3` with prepared statements; no ORM. Single-club scale makes synchronous SQLite the
  simplest correct choice.
- **Configuration.** `PORT` (default `4173`), `NIGHTWARD_DB_PATH` (default `.tmp/nightward.sqlite`),
  `NIGHTWARD_RESET_DB=1` (fresh database), `NIGHTWARD_SEED=0` (disable seeding).
- **Testing.** Vitest (node environment) for shared domain rules, storage rules, and HTTP
  integration against the real app with temporary SQLite files; Playwright (Chromium, desktop and
  mobile viewports) for browser journeys against `npm run start:e2e`.

## 9. API endpoint summary

| Method | Path                            | Purpose                                              | Success                              | Notable errors                                                    |
| ------ | ------------------------------- | ---------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| GET    | `/api/health`                   | Liveness probe                                       | `200 {status:"ok",storage:"sqlite"}` | —                                                                 |
| GET    | `/api/dashboard`                | Dashboard snapshot (metrics, next session, activity) | `200`                                | `500`                                                             |
| GET    | `/api/analytics`                | Range analytics (`?from=&to=`)                       | `200`                                | `400` inverted range                                              |
| GET    | `/api/sessions`                 | List sessions (`?status=`, `?q=`)                    | `200 Session[]`                      | `400`                                                             |
| POST   | `/api/sessions`                 | Create session                                       | `201 Session`                        | `400`                                                             |
| GET    | `/api/sessions/:id`             | Session + assignments + recent activity              | `200`                                | `404`                                                             |
| PATCH  | `/api/sessions/:id`             | Edit session fields                                  | `200 Session`                        | `400`, `404`, `409` (closed session)                              |
| POST   | `/api/sessions/:id/status`      | Status transition                                    | `200 Session`                        | `409 CONFLICT`                                                    |
| POST   | `/api/sessions/:id/assignments` | Schedule a target for a member                       | `201 Assignment`                     | `400`, `404`, `409` (duplicate target / overlap / closed session) |
| PATCH  | `/api/assignments/:id`          | Edit a queued assignment or log an observation       | `200 Assignment`                     | `400`, `404`, `409`                                               |
| DELETE | `/api/assignments/:id`          | Remove a queued assignment                           | `200 {deleted:true,id}`              | `404`, `409`                                                      |
| GET    | `/api/targets`                  | List targets (`?q=`)                                 | `200 Target[]`                       | `400`                                                             |
| POST   | `/api/targets`                  | Create target                                        | `201 Target`                         | `400`, `409` duplicate name                                       |
| GET    | `/api/members`                  | List members (`?q=`, `?active=`)                     | `200 Member[]`                       | `400`                                                             |
| POST   | `/api/members`                  | Create member                                        | `201 Member`                         | `400`, `409` duplicate name                                       |
| GET    | `/api/activity`                 | Activity feed (`?limit=`)                            | `200 Activity[]`                     | `400`                                                             |
| GET    | `/api/export.csv`               | Combined CSV export                                  | `200 text/csv`                       | —                                                                 |

List ordering is deterministic: sessions by `startsAt` ascending, targets and members by name
ascending (case-insensitive), activity newest first.

## 10. Verification and CI gates

- `npm run lint`, `npm run format:check`, `npm run typecheck` — static gates for the whole repo.
- `npm test` — Vitest unit suites: `src/shared/domain.test.ts` (validation, transitions, time
  helpers) and `src/server/storage.test.ts` (schema, persistence, transactions, conflict rules).
- `npm run test:client` — Vitest suites under `src/client/tests` for the client's pure
  formatting/routing/summary/error helpers.
- `npm run test:integration` — `src/server/integration.test.ts` exercises the HTTP surface
  (status codes, validation failures, conflict refusals, status machines, CSV export) against the
  real Express app with a temporary SQLite file.
- `npm run build` — Vite client build + `tsc` server build.
- `npm run test:e2e` — Playwright Chromium (desktop and mobile projects) against
  `npm run start:e2e` with a fresh `.tmp/nightward-e2e.sqlite` and no mocked APIs: plan a session,
  assign a target, see the overlap refusal, log an observation, check the activity feed, and export
  the CSV.
- Production smoke: CI starts `node dist/server/index.js` with `.tmp/nightward-smoke.sqlite`, curls
  `http://127.0.0.1:4173/api/health` until it answers `200` with `"status":"ok"`, then kills the
  process.

## 11. Limitations and out of scope

- No authentication, accounts, or per-user permissions; one trusted club network.
- One club per deployment, local SQLite only — no cloud sync, multi-tenant hosting, or collaboration
  across servers.
- Conflict detection is scoped to a single session's schedule. The same member scheduled in two
  different overlapping sessions is not detected (a session is the unit of planning).
- No weather API integration and no ephemeris/visibility calculations; `site`, `bestSeason`, and
  notes capture human judgement.
- CSV export only (one combined file); there is no import pipeline.
- No notifications, attachments, image uploads, or offline/PWA support.
- Analytics read the full table per request; comfortable for club-scale data, not large archives.
- Automated browser coverage runs Chromium only (desktop and mobile emulation).
- Members are not linked to accounts and cannot RSVP to sessions.
