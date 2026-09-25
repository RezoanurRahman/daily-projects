/**
 * Shared Shiftwell domain types.
 *
 * The Fastify API returns exactly these shapes as JSON, so the React client can
 * import this module for type-only help without pulling in any server code.
 */

export const SHIFT_STATUSES = [
  "open",
  "covered",
  "in-progress",
  "complete",
] as const;

export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export function isShiftStatus(value: unknown): value is ShiftStatus {
  return SHIFT_STATUSES.some((status) => status === value);
}

export const ACTIVITY_KINDS = [
  "shift-created",
  "status-updated",
  "volunteer-assigned",
  "volunteer-removed",
  "volunteer-checked-in",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** A volunteer committed to a shift. */
export interface Assignment {
  volunteerId: string;
  /** ISO 8601 timestamp for when the volunteer was added to the rota. */
  assignedAt: string;
  checkedIn: boolean;
}

/** One rota slot that needs volunteers. */
export interface Shift {
  id: string;
  title: string;
  /** Calendar day in YYYY-MM-DD form. */
  date: string;
  /** 24-hour clock, HH:MM. */
  startTime: string;
  /** 24-hour clock, HH:MM, always later than startTime. */
  endTime: string;
  location: string;
  /** How many volunteers the shift needs. */
  needed: number;
  notes: string;
  status: ShiftStatus;
  assignments: Assignment[];
  /** ISO 8601 timestamp for when the shift was created. */
  createdAt: string;
}

/** A person who can be rostered onto shifts. */
export interface Volunteer {
  id: string;
  name: string;
  initials: string;
  role: string;
  /** Hex colour used by the client for avatars and chips. */
  color: string;
  /** Short human-readable availability summary. */
  availability: string;
  /** How many shifts the volunteer is currently assigned to. */
  shifts: number;
  /** Total rostered hours across all assigned shifts. */
  hours: number;
}

/** A single line in the workspace activity feed, newest first. */
export interface Activity {
  id: string;
  kind: ActivityKind;
  message: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
}

/**
 * Request body for creating a shift. Every field is validated and normalised
 * by the store, so values arriving from HTTP are deliberately typed loosely.
 */
export interface ShiftDraft {
  title?: unknown;
  date?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  location?: unknown;
  needed?: unknown;
  notes?: unknown;
}

/** Query options accepted by `GET /api/shifts` and the store. */
export interface ShiftFilter {
  status?: ShiftStatus | "all";
  /** Case-insensitive match against title, location, and notes. */
  search?: string;
}

/** Dashboard roll-up returned by `GET /api/summary`. */
export interface Summary {
  upcomingShifts: number;
  openShifts: number;
  volunteers: number;
  coveragePercent: number;
  nextShift: Shift | null;
}
