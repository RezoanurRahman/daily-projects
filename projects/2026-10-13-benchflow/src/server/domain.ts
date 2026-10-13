/**
 * Benchflow domain layer.
 *
 * Error vocabulary, status rules and the pure helper functions that encode the
 * scheduling, certification, stock and cost rules. Nothing in this module
 * touches the database or the network, so every rule can be exercised directly
 * from unit tests and reused from the SQLite store and the seed data.
 */

/* -------------------------------------------------------------------------- */
/* Errors                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Stable machine-readable error codes raised by the store.
 *
 * The HTTP layer maps these onto response statuses: `VALIDATION_ERROR` -> 400,
 * `NOT_FOUND` -> 404, and every rule violation -> 409.
 */
export const DOMAIN_ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT',
  'CERTIFICATION_REQUIRED',
  'INSUFFICIENT_STOCK',
  'INVALID_TRANSITION',
  'MEMBER_SUSPENDED',
  'MACHINE_UNAVAILABLE',
  'ACTIVE_BOOKING',
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/** Default HTTP status used for each domain error code. */
export const DOMAIN_ERROR_STATUS: Record<DomainErrorCode, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  CERTIFICATION_REQUIRED: 409,
  INSUFFICIENT_STOCK: 409,
  INVALID_TRANSITION: 409,
  MEMBER_SUSPENDED: 409,
  MACHINE_UNAVAILABLE: 409,
  ACTIVE_BOOKING: 409,
};

export interface DomainErrorOptions {
  /** Overrides {@link DOMAIN_ERROR_STATUS} when supplied. */
  status?: number;
  /** Structured context for the API error envelope. */
  fields?: Record<string, unknown> | null;
}

/**
 * Typed error raised by every store invariant. Carries the stable `code`, the
 * HTTP `status`, the human-readable `message`, and an optional `fields` record
 * with structured context (ids, ranges, offending values).
 */
export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly status: number;
  readonly fields: Record<string, unknown> | null;
  /** Alias of {@link fields}; both names point at the same record. */
  readonly details: Record<string, unknown> | null;

  constructor(code: DomainErrorCode, message: string, options?: DomainErrorOptions);
  constructor(
    code: DomainErrorCode,
    status: number,
    message: string,
    fields?: Record<string, unknown> | null,
  );
  constructor(
    code: DomainErrorCode,
    statusOrMessage: number | string,
    messageOrFields?: string | DomainErrorOptions | Record<string, unknown> | null,
    maybeFields?: Record<string, unknown> | null,
  ) {
    const positionalStatus = typeof statusOrMessage === 'number';
    const options =
      !positionalStatus && messageOrFields !== null && typeof messageOrFields === 'object'
        ? (messageOrFields as DomainErrorOptions)
        : undefined;
    const status = positionalStatus
      ? statusOrMessage
      : typeof options?.status === 'number'
        ? options.status
        : (DOMAIN_ERROR_STATUS[code] ?? 500);
    const message = positionalStatus
      ? typeof messageOrFields === 'string'
        ? messageOrFields
        : code
      : statusOrMessage;
    const candidate = positionalStatus
      ? maybeFields
      : (messageOrFields as Record<string, unknown> | null | undefined);
    const fields =
      candidate !== null &&
      candidate !== undefined &&
      typeof candidate === 'object' &&
      'fields' in candidate &&
      typeof (candidate as DomainErrorOptions).fields === 'object'
        ? ((candidate as DomainErrorOptions).fields ?? null)
        : ((candidate as Record<string, unknown> | null | undefined) ?? null);
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = status;
    this.fields = fields;
    this.details = fields;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Duck-typed guard so errors survive realms and JSON round trips. */
export function isDomainError(value: unknown): value is DomainError {
  if (value instanceof DomainError) return true;
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { name?: unknown; code?: unknown; message?: unknown };
  return (
    candidate.name === 'DomainError' &&
    typeof candidate.code === 'string' &&
    (DOMAIN_ERROR_CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === 'string'
  );
}

/* -------------------------------------------------------------------------- */
/* Status vocabularies                                                         */
/* -------------------------------------------------------------------------- */

export const MEMBER_STATUSES = ['active', 'suspended'] as const;
export type MemberStatusValue = (typeof MEMBER_STATUSES)[number];

export const MACHINE_STATUSES = ['available', 'maintenance', 'retired'] as const;
export type MachineStatusValue = (typeof MACHINE_STATUSES)[number];

export const BOOKING_STATUSES = [
  'requested',
  'confirmed',
  'checked_in',
  'completed',
  'no_show',
  'cancelled',
] as const;
export type BookingStatusValue = (typeof BOOKING_STATUSES)[number];

export const MATERIAL_UNITS = [
  'sheets',
  'grams',
  'kilograms',
  'milliliters',
  'liters',
  'units',
  'meters',
  'pieces',
] as const;
export type MaterialUnitValue = (typeof MATERIAL_UNITS)[number];

/**
 * Allowed booking transitions. Every move not listed here is rejected:
 * requested -> confirmed/cancelled, confirmed -> checked_in/cancelled/no_show,
 * checked_in -> completed/cancelled. Terminal statuses never change.
 */
export const BOOKING_TRANSITIONS: Record<BookingStatusValue, readonly BookingStatusValue[]> = {
  requested: ['confirmed', 'cancelled'],
  confirmed: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['completed', 'cancelled'],
  completed: [],
  no_show: [],
  cancelled: [],
};

/** Statuses that still hold a machine slot and keep materials reserved. */
export const ACTIVE_BOOKING_STATUSES = ['requested', 'confirmed', 'checked_in'] as const;

/** Statuses after which a booking can never change again. */
export const TERMINAL_BOOKING_STATUSES = ['completed', 'no_show', 'cancelled'] as const;

export function isBookingStatus(value: unknown): value is BookingStatusValue {
  return typeof value === 'string' && (BOOKING_STATUSES as readonly string[]).includes(value);
}

export function isActiveBookingStatus(status: string): boolean {
  return (ACTIVE_BOOKING_STATUSES as readonly string[]).includes(status);
}

export function isTerminalBookingStatus(status: string): boolean {
  return (TERMINAL_BOOKING_STATUSES as readonly string[]).includes(status);
}

/**
 * True when the transition is allowed. Unknown statuses always fail closed.
 */
export function isAllowedBookingTransition(from: string, to: string): boolean {
  const allowed = (BOOKING_TRANSITIONS as Record<string, readonly string[] | undefined>)[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

/* -------------------------------------------------------------------------- */
/* Time helpers                                                                */
/* -------------------------------------------------------------------------- */

/** A half-open `[startAt, endAt)` interval in ISO 8601 form. */
export interface TimeRange {
  startAt: string;
  endAt: string;
}

const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** True for a parseable ISO 8601 calendar date or timestamp string. */
export function isIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_DATE_TIME_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

/** True for a `YYYY-MM-DD` calendar date. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Milliseconds since the epoch, or `NaN` when the value is not a timestamp. */
export function toEpochMillis(value: string): number {
  return isIsoTimestamp(value) ? Date.parse(value) : Number.NaN;
}

/**
 * Validates a booking/maintenance window: both ends must be ISO timestamps and
 * the end must be strictly after the start. Throws `VALIDATION_ERROR`.
 */
export function assertValidTimeRange(startAt: unknown, endAt: unknown): asserts startAt is string {
  const fields: Record<string, unknown> = { startAt, endAt };
  if (!isIsoTimestamp(startAt) || !isIsoTimestamp(endAt)) {
    throw new DomainError('VALIDATION_ERROR', 'Start and end must be ISO 8601 timestamps.', {
      fields,
    });
  }
  if (Date.parse(endAt) <= Date.parse(startAt)) {
    throw new DomainError('VALIDATION_ERROR', 'End must be after start.', { fields });
  }
}

/** Half-open overlap test: `[aStart, aEnd)` against `[bStart, bEnd)`. */
export function timesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

type RangeLike = Partial<TimeRange> & Partial<{ startsAt: string; endsAt: string }>;

function readRange(range: RangeLike): TimeRange | null {
  const startAt = range.startAt ?? range.startsAt;
  const endAt = range.endAt ?? range.endsAt;
  if (typeof startAt !== 'string' || typeof endAt !== 'string') return null;
  return { startAt, endAt };
}

/**
 * Returns the first range that overlaps the candidate window, or `null` when
 * the window is free. Accepts `{ startAt, endAt }` rows as well as
 * `{ startsAt, endsAt }` records such as bookings and maintenance blocks.
 */
export function findTimeConflict<T extends RangeLike>(
  candidateStart: string,
  candidateEnd: string,
  ranges: readonly T[],
): T | null {
  for (const range of ranges) {
    const { startAt, endAt } = readRange(range) ?? { startAt: '', endAt: '' };
    if (!startAt || !endAt) continue;
    if (timesOverlap(candidateStart, candidateEnd, startAt, endAt)) return range;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Numbers                                                                     */
/* -------------------------------------------------------------------------- */

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Rounds a quantity to three decimals to absorb floating-point noise. */
export function normalizeQuantity(value: number): number {
  return roundTo(value, 3);
}

/** Rounds a money amount to cents. */
export function roundMoney(value: number): number {
  return roundTo(value, 2);
}

/** Available stock: `onHand - reserved`, never negative. */
export function calculateAvailable(onHand: number, reserved: number): number {
  return normalizeQuantity(Math.max(0, onHand - reserved));
}

/**
 * Estimated booking cost: fractional hours from the half-open window times the
 * machine hourly rate, rounded to cents. Throws `VALIDATION_ERROR` for an
 * invalid window or rate.
 */
export function calculateBookingCost(startAt: string, endAt: string, hourlyRate: number): number {
  assertValidTimeRange(startAt, endAt);
  if (typeof hourlyRate !== 'number' || !Number.isFinite(hourlyRate) || hourlyRate <= 0) {
    throw new DomainError('VALIDATION_ERROR', 'Hourly rate must be a positive number.', {
      fields: { hourlyRate },
    });
  }
  const hours = (Date.parse(endAt) - Date.parse(startAt)) / 3_600_000;
  return roundMoney(hours * hourlyRate);
}

/**
 * True when a certification with `expiresOn` covers a booking that ends at
 * `bookingEnd`: the expiry date must fall on or after the booking end date
 * (compared by calendar day, so timestamps and dates mix safely).
 */
export function isCertificationValid(
  expiresOn: string | null | undefined,
  bookingEnd: string,
): boolean {
  if (typeof expiresOn !== 'string' || expiresOn.length < 10) return false;
  if (!isIsoTimestamp(bookingEnd)) return false;
  const expiryDate = expiresOn.slice(0, 10);
  const endDate = bookingEnd.slice(0, 10);
  if (!isIsoDate(expiryDate)) return false;
  return expiryDate >= endDate;
}
