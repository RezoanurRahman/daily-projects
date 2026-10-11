/**
 * Inkline domain rules.
 *
 * Everything in this module is pure: no I/O, no database access, no side
 * effects beyond throwing {@link DomainError}. The API layer can map a
 * `DomainError` straight onto an HTTP response through `error.status` and
 * `error.toApiError()`.
 */

import type {
  ApiErrorBody,
  BookingStatus,
  JobStatus,
  MaterialUnit,
  PressStatus,
  ProcessType,
  ReservationStatus,
} from '../shared/contracts.js';
import {
  BOOKING_STATUSES,
  JOB_STATUSES,
  MATERIAL_UNITS,
  PRESS_STATUSES,
  PROCESS_TYPES,
  RESERVATION_STATUSES,
} from '../shared/contracts.js';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export const DOMAIN_ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'DUPLICATE',
  'INVALID_TRANSITION',
  'BOOKING_CONFLICT',
  'INSUFFICIENT_STOCK',
] as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

const DOMAIN_ERROR_STATUS: Record<DomainErrorCode, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  DUPLICATE: 409,
  INVALID_TRANSITION: 409,
  BOOKING_CONFLICT: 409,
  INSUFFICIENT_STOCK: 409,
};

/**
 * Typed error carrying a stable machine-readable `code` so the API layer can
 * distinguish validation failures (400) from domain conflicts (409) and
 * missing records (404) without string matching.
 */
export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(code: DomainErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = DOMAIN_ERROR_STATUS[code];
    this.details = details;
  }

  toApiError(): ApiErrorBody {
    const body: ApiErrorBody = { code: this.code, message: this.message };
    if (this.details !== undefined) {
      body.details = this.details;
    }
    return body;
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError;
}

export function validationError(message: string, details?: unknown): DomainError {
  return new DomainError('VALIDATION_ERROR', message, details);
}

export function notFoundError(entity: string, id?: number | string): DomainError {
  const suffix = id === undefined ? '' : ` ${id}`;
  return new DomainError('NOT_FOUND', `${capitalize(entity)}${suffix} was not found`, {
    entity,
    id,
  });
}

export function duplicateError(entity: string, field: string, value: unknown): DomainError {
  return new DomainError('DUPLICATE', `A ${entity} with this ${field} already exists`, {
    entity,
    field,
    value,
  });
}

export function bookingConflictError(
  resource: 'press' | 'job',
  message: string,
  details: Record<string, unknown>,
): DomainError {
  return new DomainError('BOOKING_CONFLICT', message, { resource, ...details });
}

export function insufficientStockError(
  message: string,
  details: Record<string, unknown>,
): DomainError {
  return new DomainError('INSUFFICIENT_STOCK', message, details);
}

export function invalidTransitionError(
  from: JobStatus,
  to: JobStatus,
  allowed: readonly JobStatus[],
): DomainError {
  return new DomainError('INVALID_TRANSITION', `Cannot move a job from "${from}" to "${to}"`, {
    from,
    to,
    allowed: [...allowed],
  });
}

function capitalize(value: string): string {
  return value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);
}

/* -------------------------------------------------------------------------- */
/* Job status transitions                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Explicit transition graph.
 *
 * - draft -> quoted | cancelled
 * - quoted -> scheduled | draft | cancelled
 * - scheduled -> in_progress | quoted | cancelled
 * - in_progress -> quality_check | cancelled
 * - quality_check -> ready | in_progress
 * - ready -> delivered
 * - delivered and cancelled are terminal
 */
export const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = Object.freeze({
  draft: Object.freeze(['quoted', 'cancelled'] as const),
  quoted: Object.freeze(['scheduled', 'draft', 'cancelled'] as const),
  scheduled: Object.freeze(['in_progress', 'quoted', 'cancelled'] as const),
  in_progress: Object.freeze(['quality_check', 'cancelled'] as const),
  quality_check: Object.freeze(['ready', 'in_progress'] as const),
  ready: Object.freeze(['delivered'] as const),
  delivered: Object.freeze([] as const),
  cancelled: Object.freeze([] as const),
});

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = Object.freeze([
  'delivered',
  'cancelled',
] as const);

export function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === 'string' && (JOB_STATUSES as readonly string[]).includes(value);
}

export function isTerminalJobStatus(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

export function allowedJobTransitions(status: JobStatus): readonly JobStatus[] {
  return JOB_TRANSITIONS[status] ?? Object.freeze([] as const);
}

/** True when `to` is reachable from `from` in a single declared transition. */
export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return allowedJobTransitions(from).includes(to);
}

/** Throws {@link DomainError} with code `INVALID_TRANSITION` when the move is not allowed. */
export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) {
    throw invalidTransitionError(from, to, allowedJobTransitions(from));
  }
}

/* -------------------------------------------------------------------------- */
/* Primitive validation                                                       */
/* -------------------------------------------------------------------------- */

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && EMAIL_PATTERN.test(value.trim());
}

export function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function isPositiveInteger(value: unknown): value is number {
  return isPositiveNumber(value) && Number.isInteger(value);
}

/** Trims and returns a non-empty string, or throws `VALIDATION_ERROR`. */
export function assertNonEmptyString(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) {
    throw validationError(`${field} must be a non-empty string`, { field });
  }
  return value.trim();
}

/** Returns the number when it is finite and > 0, or throws `VALIDATION_ERROR`. */
export function assertPositiveNumber(value: unknown, field: string): number {
  if (!isPositiveNumber(value)) {
    throw validationError(`${field} must be a positive number`, { field, value });
  }
  return value;
}

/** Returns the number when it is a positive integer, or throws `VALIDATION_ERROR`. */
export function assertPositiveInteger(value: unknown, field: string): number {
  if (!isPositiveInteger(value)) {
    throw validationError(`${field} must be a positive integer`, { field, value });
  }
  return value;
}

/** Returns the number when it is finite and >= 0, or throws `VALIDATION_ERROR`. */
export function assertNonNegativeNumber(value: unknown, field: string): number {
  if (!isNonNegativeNumber(value)) {
    throw validationError(`${field} must be a non-negative number`, { field, value });
  }
  return value;
}

export function assertOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw validationError(`${field} must be one of: ${allowed.join(', ')}`, {
      field,
      value,
      allowed: [...allowed],
    });
  }
  return value as T;
}

/* -------------------------------------------------------------------------- */
/* ISO date and timestamp validation                                          */
/* -------------------------------------------------------------------------- */

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** True for a real calendar date in `YYYY-MM-DD` form (e.g. rejects `2026-02-30`). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return false;
  }
  return day >= 1 && day <= daysInMonth(year, month);
}

/**
 * True for an ISO 8601 timestamp with a `T` separator, e.g.
 * `2026-10-12T09:00`, `2026-10-12T09:00:00Z` or `2026-10-12T11:00:00.000+02:00`.
 * A missing timezone designator is treated as UTC.
 */
export function isValidIsoDateTime(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const match = ISO_DATE_TIME_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const [, year, month, day, hour, minute, second] = match;
  if (!isValidIsoDate(`${year}-${month}-${day}`)) {
    return false;
  }
  return Number(hour) <= 23 && Number(minute) <= 59 && Number(second ?? '0') <= 59;
}

/**
 * Parses an ISO timestamp into epoch milliseconds (UTC), treating a missing
 * timezone designator as UTC. Returns null when the value is not a valid
 * timestamp; callers should prefer {@link requireIsoInstant} to get an error.
 */
export function parseIsoInstant(value: unknown): number | null {
  if (!isValidIsoDateTime(value)) {
    return null;
  }
  const match = ISO_DATE_TIME_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const [, year, month, day, hour, minute, second, fraction, offset] = match;
  const milliseconds = fraction === undefined ? 0 : Number(fraction.padEnd(3, '0'));
  const normalized = `${year}-${month}-${day}T${hour}:${minute}:${
    second ?? '00'
  }.${String(milliseconds).padStart(3, '0')}${offset ?? 'Z'}`;
  const epoch = Date.parse(normalized);
  return Number.isFinite(epoch) ? epoch : null;
}

/** Epoch milliseconds for a valid timestamp, or `VALIDATION_ERROR`. */
export function requireIsoInstant(value: unknown, field: string): number {
  const epoch = parseIsoInstant(value);
  if (epoch === null) {
    throw validationError(`${field} must be an ISO 8601 timestamp`, { field, value });
  }
  return epoch;
}

/** Normalizes any accepted timestamp to a canonical UTC ISO string (`...Z`). */
export function toUtcIsoString(value: unknown, field: string): string {
  return new Date(requireIsoInstant(value, field)).toISOString();
}

export function assertValidIsoDate(value: unknown, field: string): string {
  if (!isValidIsoDate(value)) {
    throw validationError(`${field} must be a valid date in YYYY-MM-DD form`, {
      field,
      value,
    });
  }
  return value;
}

export function assertValidIsoDateTime(value: unknown, field: string): string {
  if (!isValidIsoDateTime(value)) {
    throw validationError(`${field} must be a valid ISO 8601 timestamp`, {
      field,
      value,
    });
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/* Enum parsing                                                               */
/* -------------------------------------------------------------------------- */

export function parseJobStatus(value: unknown, field = 'status'): JobStatus {
  return assertOneOf(value, JOB_STATUSES, field);
}

export function parseProcessType(value: unknown, field = 'process'): ProcessType {
  return assertOneOf(value, PROCESS_TYPES, field);
}

export function parsePressStatus(value: unknown, field = 'status'): PressStatus {
  return assertOneOf(value, PRESS_STATUSES, field);
}

export function parseBookingStatus(value: unknown, field = 'status'): BookingStatus {
  return assertOneOf(value, BOOKING_STATUSES, field);
}

export function parseReservationStatus(value: unknown, field = 'status'): ReservationStatus {
  return assertOneOf(value, RESERVATION_STATUSES, field);
}

export function parseMaterialUnit(value: unknown, field = 'unit'): MaterialUnit {
  return assertOneOf(value, MATERIAL_UNITS, field);
}

/* -------------------------------------------------------------------------- */
/* Intervals                                                                  */
/* -------------------------------------------------------------------------- */

/** Half-open interval `[startsAt, endsAt)`: endpoints are UTC ISO timestamps. */
export interface Interval {
  startsAt: string;
  endsAt: string;
}

function requireValidInterval(interval: Interval): { start: number; end: number } {
  const start = requireIsoInstant(interval.startsAt, 'startsAt');
  const end = requireIsoInstant(interval.endsAt, 'endsAt');
  if (end <= start) {
    throw validationError('endsAt must be after startsAt', {
      startsAt: interval.startsAt,
      endsAt: interval.endsAt,
    });
  }
  return { start, end };
}

/**
 * Half-open overlap test: intervals that merely touch (one ends exactly when
 * the other starts) do NOT conflict.
 */
export function intervalsOverlap(a: Interval, b: Interval): boolean {
  const first = requireValidInterval(a);
  const second = requireValidInterval(b);
  return first.start < second.end && second.start < first.end;
}

/** Convenience overload of {@link intervalsOverlap} taking four timestamps. */
export function isoIntervalsOverlap(
  startsAtA: string,
  endsAtA: string,
  startsAtB: string,
  endsAtB: string,
): boolean {
  return intervalsOverlap(
    { startsAt: startsAtA, endsAt: endsAtA },
    { startsAt: startsAtB, endsAt: endsAtB },
  );
}

/** Duration in hours between two valid UTC ISO timestamps (can be fractional). */
export function hoursBetween(startsAt: string, endsAt: string): number {
  const start = requireIsoInstant(startsAt, 'startsAt');
  const end = requireIsoInstant(endsAt, 'endsAt');
  return (end - start) / 3_600_000;
}

/* -------------------------------------------------------------------------- */
/* Material stock rules                                                       */
/* -------------------------------------------------------------------------- */

export interface StockMetrics {
  reserved: number;
  available: number;
  lowStock: boolean;
}

/** `available = onHand - reserved` (floored at zero) and `lowStock = available <= reorderPoint`. */
export function computeStockMetrics(
  onHand: number,
  reserved: number,
  reorderPoint: number,
): StockMetrics {
  const available = Math.max(0, onHand - reserved);
  return { reserved, available, lowStock: available <= reorderPoint };
}

export function isLowStock(available: number, reorderPoint: number): boolean {
  return available <= reorderPoint;
}
