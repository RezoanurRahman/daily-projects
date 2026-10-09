/**
 * Nightward HTTP validation.
 *
 * Every route validates its body and query through the zod schemas in this
 * module *before* the repository is called, so malformed ids, unknown enums,
 * bad timestamps, out-of-range pagination and overlong text fail with a
 * `400 VALIDATION_ERROR` envelope instead of reaching SQLite.
 *
 * The shared unions in `src/shared/contracts.ts` and the limits in
 * `src/shared/domain.ts` are the single source of truth: the schemas are built
 * from those constants so HTTP validation cannot drift from the domain types.
 * A few UI aliases (the client's `active`/`low|medium|high` vocabulary and the
 * assignment patch `notes`/`rating` keys) are normalised here on purpose; they
 * never reach storage in their alias form.
 */

import { z } from 'zod';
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
} from '../shared/contracts.js';
import { LIMITS, MAGNITUDE_RANGE, parseTimestamp } from '../shared/domain.js';

/** Field name -> human readable message, used for the error envelope `details`. */
export type FieldErrors = Record<string, string>;

/** Discriminated result returned by every parser in this module. */
export type ParseResult<T> = { ok: true; data: T } | { ok: false; errors: FieldErrors };

/** Default page size for `GET /api/activity` (SPEC AC-4.4). */
export const ACTIVITY_DEFAULT_LIMIT = 20;

/** Largest accepted `?limit=` for `GET /api/activity` (SPEC AC-4.4). */
export const ACTIVITY_MAX_LIMIT = 200;

/** Longest accepted free-text search query. */
export const SEARCH_MAX_LENGTH = 200;

// ----------------------------------------------------------------- primitives

/** Maps zod issues onto the flat `{field: message}` shape of the error envelope. */
function issuesToErrors(error: z.ZodError): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        if (errors[key] === undefined) {
          errors[key] = 'Unknown field.';
        }
      }
      continue;
    }
    const field = issue.path.length === 0 ? 'body' : issue.path.map(String).join('.');
    if (errors[field] === undefined) {
      errors[field] = issue.message;
    }
  }
  return errors;
}

/** Runs a schema and converts failures into field errors instead of throwing. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): ParseResult<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return { ok: false, errors: issuesToErrors(result.error) };
}

/** Validates a `:id` route parameter; malformed ids fail before any lookup. */
export function parseIdParam(value: unknown): ParseResult<number> {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      return { ok: true, data: parsed };
    }
  }
  return { ok: false, errors: { id: 'Identifier must be a positive integer.' } };
}

/** Wraps a schema so an empty query value (`?q=`) is treated as absent. */
function queryValue<T>(schema: z.ZodType<T>): z.ZodType<T | undefined> {
  return z.preprocess((value) => {
    if (typeof value === 'string' && value.trim() === '') {
      return undefined;
    }
    return value;
  }, schema.optional());
}

/** Builds a value schema from a parse function; anything unparseable is an issue. */
function transformedValue<T>(
  parse: (value: unknown) => T | undefined,
  message: string,
): z.ZodType<T> {
  return z.unknown().transform((value, ctx) => {
    const parsed = parse(value);
    if (parsed !== undefined) {
      return parsed;
    }
    ctx.addIssue({ code: 'custom', message });
    return z.NEVER;
  });
}

function requiredText(label: string, max: number): z.ZodString {
  return z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, { error: `${label} is required.` })
    .max(max, { error: `${label} must be at most ${max} characters.` });
}

function optionalText(label: string, max: number): z.ZodOptional<z.ZodString> {
  return z
    .string({ error: `${label} must be text.` })
    .trim()
    .max(max, { error: `${label} must be at most ${max} characters.` })
    .optional();
}

function isoTimestamp(label: string): z.ZodType<string> {
  return z
    .string({ error: `${label} must be a valid ISO-8601 timestamp.` })
    .trim()
    .refine((value) => value !== '' && parseTimestamp(value) !== null, {
      error: `${label} must be a valid ISO-8601 timestamp.`,
    });
}

function positiveId(label: string): z.ZodNumber {
  return z
    .number({ error: `${label} must be a positive integer.` })
    .int({ error: `${label} must be a positive integer.` })
    .min(1, { error: `${label} must be a positive integer.` })
    .max(Number.MAX_SAFE_INTEGER, { error: `${label} must be a positive integer.` });
}

/** True when both instants parse and the window is strictly ordered. */
function windowIsOrdered(start: string | undefined, end: string | undefined): boolean {
  const startMs = parseTimestamp(start);
  const endMs = parseTimestamp(end);
  if (startMs === null || endMs === null) {
    return true;
  }
  return endMs > startMs;
}

// -------------------------------------------------------------------- enums

/** The UI calls the in-progress session state `active`; storage uses `in_progress`. */
const SESSION_STATUS_ALIASES: Readonly<Record<string, SessionStatus>> = {
  active: 'in_progress',
};

/** The UI can spell double stars and cluster kinds with dashes or spaces. */
const TARGET_KIND_ALIASES: Readonly<Record<string, TargetKind>> = {
  'double-star': 'double_star',
  double_star: 'double_star',
  doublestar: 'double_star',
  'open-cluster': 'cluster',
  open_cluster: 'cluster',
  'globular-cluster': 'cluster',
  globular_cluster: 'cluster',
  moon: 'other',
};

/** The priority picker sends low/medium/high; storage uses 1/2/3. */
const PRIORITY_ALIASES: Readonly<Record<string, AssignmentPriority>> = {
  low: 1,
  medium: 2,
  normal: 2,
  high: 3,
  '1': 1,
  '2': 2,
  '3': 3,
};

const sessionStatusValue = transformedValue<SessionStatus>(
  (value) => {
    if (typeof value !== 'string') return undefined;
    const candidate = value.trim();
    const alias = SESSION_STATUS_ALIASES[candidate];
    if (alias !== undefined) return alias;
    return (SESSION_STATUSES as readonly string[]).includes(candidate)
      ? (candidate as SessionStatus)
      : undefined;
  },
  `Status must be one of: ${SESSION_STATUSES.join(', ')}.`,
);

const assignmentStatusValue = transformedValue<AssignmentStatus>(
  (value) => {
    if (typeof value !== 'string') return undefined;
    const candidate = value.trim();
    return (ASSIGNMENT_STATUSES as readonly string[]).includes(candidate)
      ? (candidate as AssignmentStatus)
      : undefined;
  },
  `Status must be one of: ${ASSIGNMENT_STATUSES.join(', ')}.`,
);

const targetKindValue = transformedValue<TargetKind>(
  (value) => {
    if (typeof value !== 'string') return undefined;
    const candidate = value.trim().toLowerCase();
    const alias = TARGET_KIND_ALIASES[candidate];
    if (alias !== undefined) return alias;
    return (TARGET_KINDS as readonly string[]).includes(candidate)
      ? (candidate as TargetKind)
      : undefined;
  },
  `Kind must be one of: ${TARGET_KINDS.join(', ')}.`,
);

const memberRoleValue = transformedValue<MemberRole>(
  (value) => {
    if (typeof value !== 'string') return undefined;
    const candidate = value.trim();
    return (MEMBER_ROLES as readonly string[]).includes(candidate)
      ? (candidate as MemberRole)
      : undefined;
  },
  `Role must be one of: ${MEMBER_ROLES.join(', ')}.`,
);

const priorityValue = transformedValue<AssignmentPriority>((value) => {
  if (typeof value === 'number') {
    return value === 1 || value === 2 || value === 3 ? value : undefined;
  }
  if (typeof value === 'string') {
    const alias = PRIORITY_ALIASES[value.trim().toLowerCase()];
    if (alias !== undefined) return alias;
  }
  return undefined;
}, 'Priority must be 1, 2, or 3.');

// ------------------------------------------------------------------ sessions

export interface CreateSessionBody {
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  notes?: string;
}

export interface UpdateSessionBody {
  title?: string;
  site?: string;
  startsAt?: string;
  endsAt?: string;
  notes?: string;
}

export const createSessionSchema: z.ZodType<CreateSessionBody> = z
  .strictObject({
    title: requiredText('Title', LIMITS.sessionTitle),
    site: requiredText('Site', LIMITS.sessionSite),
    startsAt: isoTimestamp('Starts at'),
    endsAt: isoTimestamp('Ends at'),
    notes: optionalText('Notes', LIMITS.sessionNotes),
  })
  .refine((value) => windowIsOrdered(value.startsAt, value.endsAt), {
    error: 'The session must end after it starts.',
    path: ['endsAt'],
  });

export const updateSessionSchema: z.ZodType<UpdateSessionBody> = z
  .strictObject({
    title: requiredText('Title', LIMITS.sessionTitle).optional(),
    site: requiredText('Site', LIMITS.sessionSite).optional(),
    startsAt: isoTimestamp('Starts at').optional(),
    endsAt: isoTimestamp('Ends at').optional(),
    notes: optionalText('Notes', LIMITS.sessionNotes),
  })
  .refine((value) => Object.keys(value).length > 0, {
    error: 'Provide at least one field to update.',
  })
  .refine(
    (value) =>
      value.startsAt === undefined ||
      value.endsAt === undefined ||
      windowIsOrdered(value.startsAt, value.endsAt),
    { error: 'The session must end after it starts.', path: ['endsAt'] },
  );

export interface SessionStatusBody {
  status: SessionStatus;
}

export const sessionStatusSchema: z.ZodType<SessionStatusBody> = z.strictObject({
  status: sessionStatusValue,
});

// ------------------------------------------------------------------- targets

export interface CreateTargetBody {
  name: string;
  kind: TargetKind;
  magnitude?: number | null;
  bestSeason?: string;
  notes?: string;
}

export const createTargetSchema: z.ZodType<CreateTargetBody> = z.strictObject({
  name: requiredText('Name', LIMITS.targetName),
  kind: targetKindValue,
  magnitude: z
    .number({ error: 'Magnitude must be a number between -5 and 30.' })
    .min(MAGNITUDE_RANGE.min, {
      error: `Magnitude must be between ${MAGNITUDE_RANGE.min} and ${MAGNITUDE_RANGE.max}.`,
    })
    .max(MAGNITUDE_RANGE.max, {
      error: `Magnitude must be between ${MAGNITUDE_RANGE.min} and ${MAGNITUDE_RANGE.max}.`,
    })
    .nullable()
    .optional(),
  bestSeason: optionalText('Best season', LIMITS.targetBestSeason),
  notes: optionalText('Notes', LIMITS.targetNotes),
});

// ------------------------------------------------------------------- members

export interface CreateMemberBody {
  name: string;
  callsign?: string;
  role?: MemberRole;
  active?: boolean;
}

export const createMemberSchema: z.ZodType<CreateMemberBody> = z.strictObject({
  name: requiredText('Name', LIMITS.memberName),
  callsign: optionalText('Callsign', LIMITS.memberCallsign),
  role: memberRoleValue.optional(),
  active: z.boolean({ error: 'Active must be true or false.' }).optional(),
});

export interface UpdateMemberBody {
  active: boolean;
}

/**
 * `PATCH /api/members/:id` retires or reactivates a member. `active` is
 * required and must be a real boolean, so `{}`, `{ "active": "false" }` and
 * unknown fields all fail validation before the repository runs.
 */
export const updateMemberSchema: z.ZodType<UpdateMemberBody> = z.strictObject({
  active: z.boolean({ error: 'Active must be true or false.' }),
});

// --------------------------------------------------------------- assignments

export interface CreateAssignmentBody {
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority?: AssignmentPriority;
}

export const createAssignmentSchema: z.ZodType<CreateAssignmentBody> = z
  .strictObject({
    targetId: positiveId('Target id'),
    memberId: positiveId('Member id'),
    plannedStart: isoTimestamp('Planned start'),
    plannedEnd: isoTimestamp('Planned end'),
    priority: priorityValue.optional(),
  })
  .refine((value) => windowIsOrdered(value.plannedStart, value.plannedEnd), {
    error: 'The planned end must be after the planned start.',
    path: ['plannedEnd'],
  });

export interface UpdateAssignmentBody {
  status?: AssignmentStatus;
  plannedStart?: string;
  plannedEnd?: string;
  observationNotes?: string;
  seeingRating?: number | null;
  observedAt?: string | null;
}

/**
 * The assignment card posts `notes`/`rating`; the canonical keys win whenever
 * both spellings are present, and the aliases are erased before validation so
 * error details always name the canonical field.
 */
function normalizeAssignmentPatch(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input;
  }
  const record: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  if (record.observationNotes === undefined && record.notes !== undefined) {
    record.observationNotes = record.notes;
  }
  if (record.seeingRating === undefined && record.rating !== undefined) {
    record.seeingRating = record.rating;
  }
  delete record.notes;
  delete record.rating;
  return record;
}

export const updateAssignmentSchema: z.ZodType<UpdateAssignmentBody> = z.preprocess(
  normalizeAssignmentPatch,
  z
    .strictObject({
      status: assignmentStatusValue.optional(),
      plannedStart: isoTimestamp('Planned start').optional(),
      plannedEnd: isoTimestamp('Planned end').optional(),
      observationNotes: optionalText('Observation notes', LIMITS.observationNotes),
      seeingRating: z
        .number({ error: 'Seeing rating must be a whole number from 1 to 5.' })
        .int({ error: 'Seeing rating must be a whole number from 1 to 5.' })
        .min(1, { error: 'Seeing rating must be a whole number from 1 to 5.' })
        .max(5, { error: 'Seeing rating must be a whole number from 1 to 5.' })
        .nullable()
        .optional(),
      observedAt: isoTimestamp('Observed at').nullable().optional(),
    })
    .refine((value) => Object.keys(value).length > 0, {
      error: 'Provide at least one field to update.',
    })
    .refine(
      (value) =>
        value.plannedStart === undefined ||
        value.plannedEnd === undefined ||
        windowIsOrdered(value.plannedStart, value.plannedEnd),
      { error: 'The planned end must be after the planned start.', path: ['plannedEnd'] },
    ),
) as z.ZodType<UpdateAssignmentBody>;

// ------------------------------------------------------------------- queries

export interface SessionListQuery {
  status?: SessionStatus;
  q?: string;
}

export const sessionsQuerySchema: z.ZodType<SessionListQuery> = z.object({
  status: queryValue(sessionStatusValue),
  q: queryValue(
    z
      .string({ error: 'Search must be text.' })
      .trim()
      .max(SEARCH_MAX_LENGTH, {
        error: `Search must be at most ${SEARCH_MAX_LENGTH} characters.`,
      }),
  ),
});

export interface TargetListQuery {
  q?: string;
}

export const targetsQuerySchema: z.ZodType<TargetListQuery> = z.object({
  q: queryValue(
    z
      .string({ error: 'Search must be text.' })
      .trim()
      .max(SEARCH_MAX_LENGTH, {
        error: `Search must be at most ${SEARCH_MAX_LENGTH} characters.`,
      }),
  ),
});

export interface MemberListQuery {
  q?: string;
  active?: boolean;
}

const activeQueryValue: z.ZodType<boolean> = transformedValue<boolean>((value) => {
  if (typeof value !== 'string' && typeof value !== 'boolean') return undefined;
  const normalized = typeof value === 'boolean' ? value : value.trim().toLowerCase();
  if (normalized === true || normalized === 'true' || normalized === '1') return true;
  if (normalized === false || normalized === 'false' || normalized === '0') return false;
  return undefined;
}, 'Active must be true or false.');

export const membersQuerySchema: z.ZodType<MemberListQuery> = z.object({
  q: queryValue(
    z
      .string({ error: 'Search must be text.' })
      .trim()
      .max(SEARCH_MAX_LENGTH, {
        error: `Search must be at most ${SEARCH_MAX_LENGTH} characters.`,
      }),
  ),
  active: queryValue(activeQueryValue),
});

export interface ActivityQuery {
  limit?: number;
}

const activityLimitValue: z.ZodType<number> = transformedValue<number>((value) => {
  const candidate =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isSafeInteger(candidate) || candidate < 1 || candidate > ACTIVITY_MAX_LIMIT) {
    return undefined;
  }
  return candidate;
}, `Limit must be a whole number from 1 to ${ACTIVITY_MAX_LIMIT}.`);

export const activityQuerySchema: z.ZodType<ActivityQuery> = z.object({
  limit: queryValue(activityLimitValue),
});

export interface AnalyticsQueryBody {
  from?: string;
  to?: string;
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Mirrors the repository: a date-only bound widens to the whole UTC day. */
function boundaryMillis(value: string, edge: 'start' | 'end'): number | null {
  if (isDateOnly(value)) {
    return Date.parse(`${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`);
  }
  return parseTimestamp(value);
}

function analyticsBoundary(label: string): z.ZodType<string | undefined> {
  return z.unknown().transform((value, ctx) => {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value === 'string') {
      const candidate = value.trim();
      if (candidate === '') {
        return undefined;
      }
      if (boundaryMillis(candidate, 'start') !== null) {
        return candidate;
      }
    }
    ctx.addIssue({
      code: 'custom',
      message: `${label} must be a valid date or ISO-8601 timestamp.`,
    });
    return z.NEVER;
  });
}

export const analyticsQuerySchema: z.ZodType<AnalyticsQueryBody> = z
  .object({
    from: analyticsBoundary('From').optional(),
    to: analyticsBoundary('To').optional(),
  })
  .refine(
    (value) => {
      const fromMs = value.from === undefined ? null : boundaryMillis(value.from, 'start');
      const toMs = value.to === undefined ? null : boundaryMillis(value.to, 'end');
      return fromMs === null || toMs === null || fromMs <= toMs;
    },
    {
      error: 'The analytics range is inverted: from must not be after to.',
      path: ['from'],
    },
  );
