/**
 * Tableline shared domain contract.
 *
 * Dependency-free types shared by the Mithril 2 frontend and the Polka 1
 * TypeScript API. Everything is erased at compile time except the small,
 * dependency-free type guards at the bottom of this module.
 *
 * Conventions:
 * - Identifiers are opaque strings (UUIDs or slugs) chosen by the API.
 * - Absent free-text values are the empty string, never `null`/`undefined`.
 * - `null` is reserved for values that genuinely have no value (no due date).
 * - Lists returned by the API always include their full collection in `items`
 *   plus a matching `count`; there is no pagination in the in-memory store.
 */

/** Calendar date in `YYYY-MM-DD` form, e.g. `2026-10-03`. */
export type IsoDate = string;

/** Wall-clock time in 24-hour `HH:MM` form, e.g. `19:30`. */
export type ClockTime = string;

/** ISO 8601 timestamp, e.g. `2026-09-23T18:30:00.000Z`. */
export type IsoTimestamp = string;

/* -------------------------------------------------------------------------- */
/* Enumerations (string unions; the client owns display labels)               */
/* -------------------------------------------------------------------------- */

/** Lifecycle of a dinner. */
export const DINNER_STATUSES = ["planning", "confirmed", "completed"] as const;
export type DinnerStatus = (typeof DINNER_STATUSES)[number];

/** A guest's reply to the invitation. */
export const RSVP_STATUSES = ["invited", "confirmed", "declined"] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];

/** Dietary preference or restriction reported by a guest. */
export const DIETARY_PREFERENCES = [
  "none",
  "vegetarian",
  "vegan",
  "gluten-free",
  "allergy",
] as const;
export type DietaryPreference = (typeof DIETARY_PREFERENCES)[number];

/** Visual tone the client applies to an activity entry. */
export const ACTIVITY_TONES = ["neutral", "positive", "warning"] as const;
export type ActivityTone = (typeof ACTIVITY_TONES)[number];

/* -------------------------------------------------------------------------- */
/* Domain entities                                                             */
/* -------------------------------------------------------------------------- */

export interface Guest {
  id: string;
  name: string;
  email: string;
  /** Defaults to `"none"` when the guest reported no preference. */
  dietary: DietaryPreference;
  /** Free-form context for `dietary`, e.g. "coeliac, separate fryer". Empty string when absent. */
  dietaryNote: string;
  rsvp: RsvpStatus;
  createdAt: IsoTimestamp;
}

export interface DinnerTask {
  id: string;
  label: string;
  done: boolean;
  /** Deadline for the task, or `null` when the task has no due date. */
  dueDate: IsoDate | null;
}

export interface Dinner {
  id: string;
  title: string;
  /** Date the dinner is hosted, `YYYY-MM-DD`. */
  date: IsoDate;
  /** Start time, `HH:MM`. */
  time: ClockTime;
  venue: string;
  /** Name of the host, e.g. "Amara Okafor". */
  host: string;
  /** Empty string when the dinner has no theme. */
  theme: string;
  status: DinnerStatus;
  /** Maximum number of seats, a non-negative integer; `0` means no stated limit. */
  capacity: number;
  /** Empty string when there are no notes. */
  notes: string;
  /** Menu item labels in serving order, e.g. `["Roast squash", "Cardamom tart"]`. */
  menu: string[];
  guests: Guest[];
  tasks: DinnerTask[];
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface Activity {
  id: string;
  /** Id of the dinner this entry belongs to. */
  dinnerId: string;
  message: string;
  tone: ActivityTone;
  createdAt: IsoTimestamp;
}

/** Aggregate counters for the dashboard. Computed by the API, never stored. */
export interface DashboardStats {
  /** All dinners in the store. */
  dinnerCount: number;
  /** Dinners with status `"planning"` or `"confirmed"` whose date is today or later. */
  upcomingCount: number;
  /** Seats already taken by guests whose `rsvp` is `"confirmed"`, across all dinners. */
  confirmedSeats: number;
  /** Tasks with `done === false`, across all dinners. */
  openTasks: number;
  /** Guests whose `dietary` is not `"none"`, across all dinners. */
  dietaryFlags: number;
}

/* -------------------------------------------------------------------------- */
/* Write payloads                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Body for `POST /api/dinners`. Guests and tasks start empty and are added
 * through their own endpoints.
 */
export interface CreateDinnerInput {
  title: string;
  date: IsoDate;
  time: ClockTime;
  venue: string;
  host: string;
  /** Non-negative integer; defaults to `0` meaning "no stated limit". */
  capacity?: number;
  theme?: string;
  /** Defaults to `"planning"`. */
  status?: DinnerStatus;
  notes?: string;
  menu?: string[];
}

/**
 * Body for `PATCH /api/dinners/:id`. Every field is optional; only the keys
 * present are applied. `menu` replaces the whole menu when present. Guests and
 * tasks are intentionally excluded so a dinner edit cannot drop RSVPs or
 * to-dos; use the guest and task endpoints instead.
 */
export interface UpdateDinnerInput {
  title?: string;
  date?: IsoDate;
  time?: ClockTime;
  venue?: string;
  host?: string;
  capacity?: number;
  theme?: string;
  status?: DinnerStatus;
  notes?: string;
  menu?: string[];
}

/** Body for `POST /api/dinners/:id/guests`. */
export interface CreateGuestInput {
  name: string;
  email: string;
  /** Defaults to `"none"`. */
  dietary?: DietaryPreference;
  dietaryNote?: string;
  /** Defaults to `"invited"`. */
  rsvp?: RsvpStatus;
}

/** Body for `PATCH /api/dinners/:id/guests/:guestId`; every field is optional. */
export interface UpdateGuestInput {
  name?: string;
  email?: string;
  dietary?: DietaryPreference;
  dietaryNote?: string;
  rsvp?: RsvpStatus;
}

/** Body for `PATCH /api/dinners/:id/tasks/:taskId`; every field is optional. */
export interface UpdateTaskInput {
  label?: string;
  done?: boolean;
  /** Set `null` to clear the due date. */
  dueDate?: IsoDate | null;
}

/* -------------------------------------------------------------------------- */
/* API envelopes                                                               */
/* -------------------------------------------------------------------------- */

/** Response body for `GET /api/health`. */
export interface HealthResponse {
  status: "ok";
  service: string;
  /** Server clock at the time of the response. */
  timestamp: IsoTimestamp;
}

/** Response body for every collection endpoint. */
export interface ListResponse<T> {
  items: T[];
  /** Always `items.length`; provided so clients need not recompute it. */
  count: number;
}

/** Response body for single-resource create/read/update endpoints. */
export interface ItemResponse<T> {
  item: T;
}

/** Machine-readable error kinds. */
export const ERROR_CODES = [
  "bad_request",
  "validation_error",
  "not_found",
  "conflict",
  "internal_error",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** One invalid field from a `validation_error` response. */
export interface FieldError {
  /** Request path of the invalid value, e.g. `"capacity"` or `"guests[0].email"`. */
  field: string;
  message: string;
}

export interface ApiError {
  code: ErrorCode;
  /** Human-readable summary safe to surface in the UI. */
  message: string;
  /** Present when `code` is `"validation_error"`. */
  details?: FieldError[];
}

/** Response body for every non-2xx status. */
export interface ErrorResponse {
  error: ApiError;
}

/* -------------------------------------------------------------------------- */
/* Type guards                                                                 */
/* -------------------------------------------------------------------------- */

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function isDinnerStatus(value: unknown): value is DinnerStatus {
  return oneOf(DINNER_STATUSES, value);
}

export function isRsvpStatus(value: unknown): value is RsvpStatus {
  return oneOf(RSVP_STATUSES, value);
}

export function isDietaryPreference(value: unknown): value is DietaryPreference {
  return oneOf(DIETARY_PREFERENCES, value);
}

export function isActivityTone(value: unknown): value is ActivityTone {
  return oneOf(ACTIVITY_TONES, value);
}
