/**
 * Pure Nightward domain rules: status transitions, time arithmetic, and input
 * validation. There are no framework, HTTP, or database dependencies here so
 * the same rules run in the Express API, the Vite client, and unit tests.
 */

import {
  ASSIGNMENT_STATUSES,
  MEMBER_ROLES,
  SESSION_STATUSES,
  TARGET_KINDS,
  type AssignmentPriority,
  type AssignmentStatus,
  type MemberRole,
  type SessionStatus,
  type TargetKind,
} from './contracts.js';

export const LIMITS = {
  sessionTitle: 100,
  sessionSite: 120,
  sessionNotes: 2000,
  targetName: 100,
  targetBestSeason: 40,
  targetNotes: 2000,
  memberName: 100,
  memberCallsign: 40,
  observationNotes: 2000,
} as const;

export const MAGNITUDE_RANGE = { min: -5, max: 30 } as const;

const MS_PER_MINUTE = 60_000;

export type FieldErrors = Record<string, string>;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

/** Thrown by `assertValid` and the time helpers when input cannot be used. */
export class DomainValidationError extends Error {
  readonly errors: FieldErrors;

  constructor(errors: FieldErrors, message = 'Validation failed') {
    super(message);
    this.name = 'DomainValidationError';
    this.errors = errors;
  }
}

/** Unwraps a successful validation result or throws its field errors. */
export function assertValid<T>(result: ValidationResult<T>): T {
  if (result.ok) {
    return result.value;
  }
  throw new DomainValidationError(result.errors);
}

export interface ValidatedSessionInput {
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  notes: string;
}

export interface ValidatedTargetInput {
  name: string;
  kind: TargetKind;
  magnitude: number | null;
  bestSeason: string;
  notes: string;
}

export interface ValidatedMemberInput {
  name: string;
  callsign: string;
  role: MemberRole;
  active: boolean;
}

export interface ValidatedAssignmentInput {
  sessionId: number;
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority: AssignmentPriority;
  status: AssignmentStatus;
  observationNotes: string;
  seeingRating: number | null;
  observedAt: string | null;
}

/** The observing window an assignment has to fit inside. */
export interface SessionWindow {
  startsAt: string;
  endsAt: string;
}

export function isSessionStatus(value: unknown): value is SessionStatus {
  return typeof value === 'string' && (SESSION_STATUSES as readonly string[]).includes(value);
}

export function isTargetKind(value: unknown): value is TargetKind {
  return typeof value === 'string' && (TARGET_KINDS as readonly string[]).includes(value);
}

export function isMemberRole(value: unknown): value is MemberRole {
  return typeof value === 'string' && (MEMBER_ROLES as readonly string[]).includes(value);
}

export function isAssignmentStatus(value: unknown): value is AssignmentStatus {
  return typeof value === 'string' && (ASSIGNMENT_STATUSES as readonly string[]).includes(value);
}

const SESSION_TRANSITIONS: Readonly<Record<SessionStatus, readonly SessionStatus[]>> = {
  planned: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

const ASSIGNMENT_TRANSITIONS: Readonly<Record<AssignmentStatus, readonly AssignmentStatus[]>> = {
  queued: ['observed', 'skipped'],
  observed: [],
  skipped: [],
};

/**
 * Session lifecycle: planned -> in_progress or cancelled, in_progress ->
 * completed or cancelled. Completed and cancelled are terminal; a status is
 * never a valid transition to itself.
 */
export function isSessionTransitionAllowed(from: SessionStatus, to: SessionStatus): boolean {
  return SESSION_TRANSITIONS[from].includes(to);
}

/**
 * Assignment lifecycle: queued -> observed or skipped. Observed and skipped
 * are terminal; a status is never a valid transition to itself.
 */
export function isAssignmentTransitionAllowed(
  from: AssignmentStatus,
  to: AssignmentStatus,
): boolean {
  return ASSIGNMENT_TRANSITIONS[from].includes(to);
}

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/;

const DATE_PARTS_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/;

/** Rejects calendar rollovers such as 2026-02-30 that V8 would accept. */
function hasValidCalendarDate(value: string): boolean {
  const parts = DATE_PARTS_PATTERN.exec(value);
  if (parts === null) {
    return false;
  }
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Parses an ISO-8601 timestamp to epoch milliseconds. UTC, explicit offsets,
 * and offset-less local times are all accepted; anything unparseable returns
 * null. Comparison always happens on the parsed instant, never on the string.
 */
export function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!ISO_TIMESTAMP_PATTERN.test(trimmed) || !hasValidCalendarDate(trimmed)) {
    return null;
  }
  const milliseconds = Date.parse(trimmed);
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

function requireTimestamp(value: string, field: string): number {
  const milliseconds = parseTimestamp(value);
  if (milliseconds === null) {
    throw new DomainValidationError({ [field]: 'Must be a valid ISO timestamp' });
  }
  return milliseconds;
}

/**
 * Half-open overlap test: [aStart, aEnd) intersects [bStart, bEnd). Ranges that
 * merely touch (aEnd === bStart or bEnd === aStart) do not conflict, which is
 * what lets consecutive assignments share a boundary in one session.
 */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const aStartMs = requireTimestamp(aStart, 'aStart');
  const aEndMs = requireTimestamp(aEnd, 'aEnd');
  const bStartMs = requireTimestamp(bStart, 'bStart');
  const bEndMs = requireTimestamp(bEnd, 'bEnd');
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

/** Rounded whole minutes between two instants; negative when end precedes start. */
export function minutesBetween(start: string, end: string): number {
  const startMs = requireTimestamp(start, 'start');
  const endMs = requireTimestamp(end, 'end');
  return Math.round((endMs - startMs) / MS_PER_MINUTE);
}

/**
 * Rounded completion percentage. With no assignments the answer is 0; counts
 * outside [0, total] are clamped so the result is always an integer in 0..100.
 */
export function completionPercent(observedCount: number, totalCount: number): number {
  if (!Number.isFinite(observedCount) || !Number.isFinite(totalCount)) {
    throw new DomainValidationError({ completionPercent: 'Counts must be finite numbers' });
  }
  if (totalCount <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, observedCount / totalCount));
  return Math.round(ratio * 100);
}

/**
 * True when the half-open interval [start, end) is strictly ordered and sits
 * inside the session window, touching either boundary is allowed.
 */
export function isWithinSessionWindow(start: string, end: string, window: SessionWindow): boolean {
  const startMs = parseTimestamp(start);
  const endMs = parseTimestamp(end);
  const windowStartMs = parseTimestamp(window.startsAt);
  const windowEndMs = parseTimestamp(window.endsAt);
  if (startMs === null || endMs === null || windowStartMs === null || windowEndMs === null) {
    return false;
  }
  return startMs < endMs && startMs >= windowStartMs && endMs <= windowEndMs;
}

function asRecord(input: unknown): Record<string, unknown> | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return null;
  }
  return input as Record<string, unknown>;
}

function trimmedString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

function hasErrors(errors: FieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

function bodyError<T>(): ValidationResult<T> {
  return { ok: false, errors: { body: 'Expected a JSON object' } };
}

/**
 * Validates a session create payload. `status` defaults to `planned` and
 * `notes` to an empty string; text fields are trimmed. For updates, merge the
 * patch over the stored session and validate the merged object.
 */
export function validateSessionInput(input: unknown): ValidationResult<ValidatedSessionInput> {
  const record = asRecord(input);
  if (record === null) {
    return bodyError();
  }

  const errors: FieldErrors = {};

  const title = trimmedString(record.title);
  if (title === null || title.length === 0) {
    errors.title = 'Title is required';
  } else if (title.length > LIMITS.sessionTitle) {
    errors.title = `Title must be at most ${LIMITS.sessionTitle} characters`;
  }

  const site = trimmedString(record.site);
  if (site === null || site.length === 0) {
    errors.site = 'Site is required';
  } else if (site.length > LIMITS.sessionSite) {
    errors.site = `Site must be at most ${LIMITS.sessionSite} characters`;
  }

  const startsAt = trimmedString(record.startsAt);
  const endsAt = trimmedString(record.endsAt);
  const startsAtMs = parseTimestamp(startsAt);
  const endsAtMs = parseTimestamp(endsAt);

  if (startsAt === null || startsAtMs === null) {
    errors.startsAt = 'Starts at must be a valid ISO timestamp';
  }
  if (endsAt === null || endsAtMs === null) {
    errors.endsAt = 'Ends at must be a valid ISO timestamp';
  } else if (startsAtMs !== null && endsAtMs <= startsAtMs) {
    errors.endsAt = 'Session must end after it starts';
  }

  let status: SessionStatus = 'planned';
  if (record.status !== undefined) {
    if (isSessionStatus(record.status)) {
      status = record.status;
    } else {
      errors.status = `Status must be one of: ${SESSION_STATUSES.join(', ')}`;
    }
  }

  let notes = '';
  if (record.notes !== undefined && record.notes !== null) {
    if (typeof record.notes !== 'string') {
      errors.notes = 'Notes must be a string';
    } else {
      notes = record.notes.trim();
      if (notes.length > LIMITS.sessionNotes) {
        errors.notes = `Notes must be at most ${LIMITS.sessionNotes} characters`;
      }
    }
  }

  if (
    !hasErrors(errors) &&
    title !== null &&
    site !== null &&
    startsAt !== null &&
    endsAt !== null
  ) {
    return { ok: true, value: { title, site, startsAt, endsAt, status, notes } };
  }
  return { ok: false, errors };
}

/**
 * Validates a target create payload. A missing or null magnitude becomes null;
 * otherwise it must be a finite number between -5 and 30.
 */
export function validateTargetInput(input: unknown): ValidationResult<ValidatedTargetInput> {
  const record = asRecord(input);
  if (record === null) {
    return bodyError();
  }

  const errors: FieldErrors = {};

  const name = trimmedString(record.name);
  if (name === null || name.length === 0) {
    errors.name = 'Name is required';
  } else if (name.length > LIMITS.targetName) {
    errors.name = `Name must be at most ${LIMITS.targetName} characters`;
  }

  let kind: TargetKind | null = null;
  if (record.kind === undefined) {
    errors.kind = 'Kind is required';
  } else if (isTargetKind(record.kind)) {
    kind = record.kind;
  } else {
    errors.kind = `Kind must be one of: ${TARGET_KINDS.join(', ')}`;
  }

  let magnitude: number | null = null;
  if (record.magnitude !== undefined && record.magnitude !== null) {
    if (typeof record.magnitude !== 'number' || !Number.isFinite(record.magnitude)) {
      errors.magnitude = 'Magnitude must be a finite number';
    } else if (record.magnitude < MAGNITUDE_RANGE.min || record.magnitude > MAGNITUDE_RANGE.max) {
      errors.magnitude = `Magnitude must be between ${MAGNITUDE_RANGE.min} and ${MAGNITUDE_RANGE.max}`;
    } else {
      magnitude = record.magnitude;
    }
  }

  let bestSeason = '';
  if (record.bestSeason !== undefined && record.bestSeason !== null) {
    if (typeof record.bestSeason !== 'string') {
      errors.bestSeason = 'Best season must be a string';
    } else {
      bestSeason = record.bestSeason.trim();
      if (bestSeason.length > LIMITS.targetBestSeason) {
        errors.bestSeason = `Best season must be at most ${LIMITS.targetBestSeason} characters`;
      }
    }
  }

  let notes = '';
  if (record.notes !== undefined && record.notes !== null) {
    if (typeof record.notes !== 'string') {
      errors.notes = 'Notes must be a string';
    } else {
      notes = record.notes.trim();
      if (notes.length > LIMITS.targetNotes) {
        errors.notes = `Notes must be at most ${LIMITS.targetNotes} characters`;
      }
    }
  }

  if (!hasErrors(errors) && name !== null && kind !== null) {
    return { ok: true, value: { name, kind, magnitude, bestSeason, notes } };
  }
  return { ok: false, errors };
}

/**
 * Validates a member create payload. `callsign` defaults to an empty string,
 * `role` to `observer`, and `active` to true.
 */
export function validateMemberInput(input: unknown): ValidationResult<ValidatedMemberInput> {
  const record = asRecord(input);
  if (record === null) {
    return bodyError();
  }

  const errors: FieldErrors = {};

  const name = trimmedString(record.name);
  if (name === null || name.length === 0) {
    errors.name = 'Name is required';
  } else if (name.length > LIMITS.memberName) {
    errors.name = `Name must be at most ${LIMITS.memberName} characters`;
  }

  let callsign = '';
  if (record.callsign !== undefined && record.callsign !== null) {
    if (typeof record.callsign !== 'string') {
      errors.callsign = 'Callsign must be a string';
    } else {
      callsign = record.callsign.trim();
      if (callsign.length > LIMITS.memberCallsign) {
        errors.callsign = `Callsign must be at most ${LIMITS.memberCallsign} characters`;
      }
    }
  }

  let role: MemberRole = 'observer';
  if (record.role !== undefined) {
    if (isMemberRole(record.role)) {
      role = record.role;
    } else {
      errors.role = `Role must be one of: ${MEMBER_ROLES.join(', ')}`;
    }
  }

  let active = true;
  if (record.active !== undefined) {
    if (typeof record.active === 'boolean') {
      active = record.active;
    } else {
      errors.active = 'Active must be true or false';
    }
  }

  if (!hasErrors(errors) && name !== null) {
    return { ok: true, value: { name, callsign, role, active } };
  }
  return { ok: false, errors };
}

/**
 * Validates an assignment create payload. `priority` defaults to 2 and
 * `status` to `queued`. When the owning session is known, pass its window so
 * the planned interval is checked against it. For updates, merge the patch
 * over the stored assignment and validate the merged object.
 */
export function validateAssignmentInput(
  input: unknown,
  sessionWindow?: SessionWindow,
): ValidationResult<ValidatedAssignmentInput> {
  const record = asRecord(input);
  if (record === null) {
    return bodyError();
  }

  const errors: FieldErrors = {};

  const sessionId = positiveInteger(record.sessionId);
  if (sessionId === null) {
    errors.sessionId = 'Session id must be a positive integer';
  }

  const targetId = positiveInteger(record.targetId);
  if (targetId === null) {
    errors.targetId = 'Target id must be a positive integer';
  }

  const memberId = positiveInteger(record.memberId);
  if (memberId === null) {
    errors.memberId = 'Member id must be a positive integer';
  }

  const plannedStart = trimmedString(record.plannedStart);
  const plannedEnd = trimmedString(record.plannedEnd);
  const plannedStartMs = parseTimestamp(plannedStart);
  const plannedEndMs = parseTimestamp(plannedEnd);

  if (plannedStart === null || plannedStartMs === null) {
    errors.plannedStart = 'Planned start must be a valid ISO timestamp';
  }
  if (plannedEnd === null || plannedEndMs === null) {
    errors.plannedEnd = 'Planned end must be a valid ISO timestamp';
  } else if (plannedStartMs !== null && plannedEndMs <= plannedStartMs) {
    errors.plannedEnd = 'Planned end must be after planned start';
  }

  if (sessionWindow !== undefined) {
    const windowStartMs = parseTimestamp(sessionWindow.startsAt);
    const windowEndMs = parseTimestamp(sessionWindow.endsAt);
    if (windowStartMs !== null && windowEndMs !== null) {
      const startsInside =
        plannedStartMs !== null && plannedStartMs >= windowStartMs && plannedStartMs <= windowEndMs;
      const endsInside =
        plannedEndMs !== null && plannedEndMs >= windowStartMs && plannedEndMs <= windowEndMs;
      if (plannedStartMs !== null && !startsInside) {
        errors.plannedStart = 'Assignment must start inside the session window';
      }
      if (plannedEndMs !== null && !endsInside) {
        errors.plannedEnd = 'Assignment must end inside the session window';
      }
    }
  }

  let priority: AssignmentPriority = 2;
  if (record.priority !== undefined) {
    if (record.priority === 1 || record.priority === 2 || record.priority === 3) {
      priority = record.priority;
    } else {
      errors.priority = 'Priority must be 1, 2, or 3';
    }
  }

  let status: AssignmentStatus = 'queued';
  if (record.status !== undefined) {
    if (isAssignmentStatus(record.status)) {
      status = record.status;
    } else {
      errors.status = `Status must be one of: ${ASSIGNMENT_STATUSES.join(', ')}`;
    }
  }

  let observationNotes = '';
  if (record.observationNotes !== undefined && record.observationNotes !== null) {
    if (typeof record.observationNotes !== 'string') {
      errors.observationNotes = 'Observation notes must be a string';
    } else {
      observationNotes = record.observationNotes.trim();
      if (observationNotes.length > LIMITS.observationNotes) {
        errors.observationNotes = `Observation notes must be at most ${LIMITS.observationNotes} characters`;
      }
    }
  }

  let seeingRating: number | null = null;
  if (record.seeingRating !== undefined && record.seeingRating !== null) {
    const value = record.seeingRating;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
      errors.seeingRating = 'Seeing rating must be a whole number from 1 to 5';
    } else {
      seeingRating = value;
    }
  }

  let observedAt: string | null = null;
  if (record.observedAt !== undefined && record.observedAt !== null) {
    const value = trimmedString(record.observedAt);
    if (value === null || parseTimestamp(value) === null) {
      errors.observedAt = 'Observed at must be a valid ISO timestamp';
    } else {
      observedAt = value;
    }
  }

  if (
    !hasErrors(errors) &&
    sessionId !== null &&
    targetId !== null &&
    memberId !== null &&
    plannedStart !== null &&
    plannedEnd !== null
  ) {
    return {
      ok: true,
      value: {
        sessionId,
        targetId,
        memberId,
        plannedStart,
        plannedEnd,
        priority,
        status,
        observationNotes,
        seeingRating,
        observedAt,
      },
    };
  }
  return { ok: false, errors };
}
