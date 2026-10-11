/**
 * Inkline JSON API (`/api/*`).
 *
 * Every successful response carries the documented `data` envelope
 * (`{ ok: true, data }`) and every failure is
 * `{ ok: false, error: { code, message, details? } }` with a stable
 * machine-readable code:
 *
 * - `INVALID_INPUT`      400 — payload/query/route validation failed
 * - `NOT_FOUND`          404 — unknown id or route
 * - `DUPLICATE`          409 — unique constraint / duplicate write
 * - `INVALID_TRANSITION` 409 — illegal job status move
 * - `BOOKING_CONFLICT`   409 — overlapping active press/job booking
 * - `INSUFFICIENT_STOCK` 409 — reservation exceeds availability
 * - `PAYLOAD_TOO_LARGE`  413 — JSON body above the configured limit
 * - `METHOD_NOT_ALLOWED` 405 — known route, unsupported verb
 * - `DATABASE_ERROR`     500 — unexpected storage failure
 *
 * Validation happens here at the boundary (types, ranges, ISO dates, enums);
 * relational rules — transitions, booking overlap, stock limits — are enforced
 * transactionally by {@link InklineDatabase} and surfaced as `DomainError`s.
 */
import Router from '@koa/router';
import type { Context } from 'koa';

import type {
  ApiErrorBody,
  BookingFilters,
  CreateBookingPayload,
  CreateClientPayload,
  CreateJobPayload,
  CreateMaterialPayload,
  JobCsvRow,
  JobDetail,
  JobFilters,
  TransitionJobPayload,
  UpdateJobPayload,
} from '../shared/contracts.js';
import type { InklineDatabase } from './database.js';
import {
  assertNonEmptyString,
  assertNonNegativeNumber,
  assertPositiveInteger,
  assertPositiveNumber,
  assertTransition,
  assertValidIsoDate,
  isDomainError,
  isJobStatus,
  parseBookingStatus,
  parseJobStatus,
  parseMaterialUnit,
  parseProcessType,
  toUtcIsoString,
} from './domain.js';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export const HTTP_ERROR_CODES = [
  'INVALID_INPUT',
  'NOT_FOUND',
  'DUPLICATE',
  'INVALID_TRANSITION',
  'BOOKING_CONFLICT',
  'INSUFFICIENT_STOCK',
  'PAYLOAD_TOO_LARGE',
  'METHOD_NOT_ALLOWED',
  'DATABASE_ERROR',
] as const;
export type HttpErrorCode = (typeof HTTP_ERROR_CODES)[number];

const DEFAULT_STATUS: Record<HttpErrorCode, number> = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  DUPLICATE: 409,
  INVALID_TRANSITION: 409,
  BOOKING_CONFLICT: 409,
  INSUFFICIENT_STOCK: 409,
  PAYLOAD_TOO_LARGE: 413,
  METHOD_NOT_ALLOWED: 405,
  DATABASE_ERROR: 500,
};

/** Error type thrown by the HTTP layer; mapped onto the JSON error envelope. */
export class ApiError extends Error {
  readonly code: HttpErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: HttpErrorCode, message: string, status?: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status ?? DEFAULT_STATUS[code];
    this.details = details;
  }

  static invalidInput(message: string, details?: unknown): ApiError {
    return new ApiError('INVALID_INPUT', message, 400, details);
  }

  static notFound(message: string, details?: unknown): ApiError {
    return new ApiError('NOT_FOUND', message, 404, details);
  }

  toBody(): ApiErrorBody {
    const body: ApiErrorBody = { code: this.code, message: this.message };
    if (this.details !== undefined) {
      body.details = this.details;
    }
    return body;
  }
}

interface ErrorLike {
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  type?: unknown;
  message?: unknown;
  name?: unknown;
  details?: unknown;
}

/** Domain/DB error codes mapped onto the HTTP vocabulary used by this API. */
const CODE_MAP: Record<string, HttpErrorCode> = {
  VALIDATION_ERROR: 'INVALID_INPUT',
  INVALID_INPUT: 'INVALID_INPUT',
  NOT_FOUND: 'NOT_FOUND',
  DUPLICATE: 'DUPLICATE',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  BOOKING_CONFLICT: 'BOOKING_CONFLICT',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  INTERNAL_ERROR: 'DATABASE_ERROR',
  DATABASE_ERROR: 'DATABASE_ERROR',
};

/** Human-readable body limit used in error messages (mirrors app.ts). */
const JSON_BODY_LIMIT_LABEL = '32kb';

function toErrorLike(error: unknown): ErrorLike {
  if (typeof error !== 'object' || error === null) {
    return {};
  }
  return error;
}

function messageOf(error: ErrorLike, fallback: string): string {
  return typeof error.message === 'string' && error.message.length > 0 ? error.message : fallback;
}

/** Normalizes anything thrown anywhere in the stack into an {@link ApiError}. */
export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (isDomainError(error)) {
    const mapped: HttpErrorCode = CODE_MAP[error.code] ?? 'DATABASE_ERROR';
    return new ApiError(mapped, error.message, error.status, error.details);
  }

  const like = toErrorLike(error);
  const name = typeof like.name === 'string' ? like.name : '';
  const message = messageOf(like, '');
  const code = typeof like.code === 'string' ? like.code : '';

  // koa-bodyparser failures surface as typed HttpErrors.
  if (
    like.type === 'entity.parse.failed' ||
    (name === 'SyntaxError' && Number(like.status ?? 400) === 400)
  ) {
    return new ApiError('INVALID_INPUT', 'Request body is not valid JSON', 400, {
      parser: message,
    });
  }
  if (like.type === 'entity.too.large') {
    return new ApiError(
      'PAYLOAD_TOO_LARGE',
      `Request body exceeds the ${JSON_BODY_LIMIT_LABEL} limit`,
      413,
    );
  }

  if (code in CODE_MAP) {
    const mapped = CODE_MAP[code];
    return new ApiError(
      mapped,
      message || `Request failed with code ${code}`,
      DEFAULT_STATUS[mapped],
      like.details,
    );
  }
  if (
    code.startsWith('SQLITE_CONSTRAINT_UNIQUE') ||
    code.startsWith('SQLITE_CONSTRAINT_PRIMARYKEY')
  ) {
    return new ApiError('DUPLICATE', message || 'A record with these values already exists', 409);
  }
  if (code.startsWith('SQLITE_CONSTRAINT')) {
    return new ApiError(
      'INVALID_INPUT',
      message || 'The write violated a database constraint',
      400,
    );
  }

  if (name === 'NotFoundError' || /not.?found/i.test(name)) {
    return new ApiError('NOT_FOUND', message || 'Resource not found', 404);
  }
  if (/transition/i.test(name)) {
    return new ApiError('INVALID_TRANSITION', message || 'Invalid status transition', 409);
  }
  if (/conflict/i.test(name)) {
    return new ApiError(
      'BOOKING_CONFLICT',
      message || 'The requested booking conflicts with an existing one',
      409,
    );
  }
  if (/insufficient|stock/i.test(name)) {
    return new ApiError('INSUFFICIENT_STOCK', message || 'Insufficient material stock', 409);
  }
  if (/duplicate/i.test(name)) {
    return new ApiError('DUPLICATE', message || 'A record with these values already exists', 409);
  }
  if (/validation/i.test(name)) {
    return new ApiError('INVALID_INPUT', message || 'Validation failed', 400);
  }

  const status = Number(like.status ?? like.statusCode);
  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    if (status === 404) {
      return new ApiError('NOT_FOUND', message || 'Resource not found', 404);
    }
    if (status === 405) {
      return new ApiError('METHOD_NOT_ALLOWED', message || 'Method not allowed', 405);
    }
    if (status === 413) {
      return new ApiError('PAYLOAD_TOO_LARGE', message || 'Request body is too large', 413);
    }
    if (status >= 500) {
      return new ApiError('DATABASE_ERROR', 'Unexpected server error', 500);
    }
    return new ApiError('INVALID_INPUT', message || 'Invalid request', status);
  }

  // Message-based fallbacks for storage errors without a `code`.
  if (/insufficient|not enough|exceeds available/i.test(message)) {
    return new ApiError('INSUFFICIENT_STOCK', message, 409);
  }
  if (/overlap|already booked|double.?book|conflict/i.test(message)) {
    return new ApiError('BOOKING_CONFLICT', message, 409);
  }
  if (/invalid transition|cannot transition|illegal transition|terminal/i.test(message)) {
    return new ApiError('INVALID_TRANSITION', message, 409);
  }
  if (/UNIQUE constraint failed/i.test(message)) {
    return new ApiError('DUPLICATE', message, 409);
  }
  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return new ApiError('INVALID_INPUT', message, 400);
  }
  if (/constraint failed|NOT NULL constraint|CHECK constraint/i.test(message)) {
    return new ApiError('INVALID_INPUT', message, 400);
  }
  if (/not found/i.test(message)) {
    return new ApiError('NOT_FOUND', message, 404);
  }

  return new ApiError('DATABASE_ERROR', 'Unexpected server error', 500);
}

/* -------------------------------------------------------------------------- */
/* Request validation helpers                                                 */
/* -------------------------------------------------------------------------- */

type UnknownRecord = Record<string, unknown>;

const ID_PATTERN = /^[1-9]\d*$/;
const MAX_TITLE_LENGTH = 120;
const MAX_NAME_LENGTH = 120;
const MAX_NOTE_LENGTH = 2000;
const MAX_SKU_LENGTH = 40;
const MAX_QUERY_LENGTH = 120;
const DEFAULT_ACTIVITY_LIMIT = 50;
const MAX_ACTIVITY_LIMIT = 200;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseIdParam(raw: unknown, field = 'id'): number {
  const value = typeof raw === 'string' ? raw : '';
  if (!ID_PATTERN.test(value)) {
    throw ApiError.invalidInput(`${field} must be a positive integer`, {
      field,
      value: raw,
    });
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) {
    throw ApiError.invalidInput(`${field} is out of range`, {
      field,
      value: raw,
    });
  }
  return id;
}

function requireBody(ctx: Context): UnknownRecord {
  const body: unknown = ctx.request.body;
  if (!isRecord(body)) {
    throw ApiError.invalidInput('Request body must be a JSON object');
  }
  return body;
}

function hasKey(body: UnknownRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

/** Trims and length-checks a required string field. */
function requireText(body: UnknownRecord, field: string, maxLength: number): string {
  const value = assertNonEmptyString(body[field], field);
  if (value.length > maxLength) {
    throw ApiError.invalidInput(`${field} must be at most ${maxLength} characters`, {
      field,
      maxLength,
    });
  }
  return value;
}

/** Optional free-text field: `undefined` when absent, `null` when blank. */
function optionalText(
  body: UnknownRecord,
  field: string,
  maxLength: number,
): string | null | undefined {
  if (!hasKey(body, field)) {
    return undefined;
  }
  const value = body[field];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw ApiError.invalidInput(`${field} must be a string`, { field, value });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw ApiError.invalidInput(`${field} must be at most ${maxLength} characters`, {
      field,
      maxLength,
    });
  }
  return trimmed;
}

function optionalEmail(body: UnknownRecord, field: string): string | null | undefined {
  const value = optionalText(body, field, 160);
  if (value === null || value === undefined) {
    return value;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw ApiError.invalidInput(`${field} must be a valid email address`, {
      field,
      value,
    });
  }
  return value;
}

function queryValue(ctx: Context, names: readonly string[]): string | undefined {
  for (const name of names) {
    const raw = ctx.query[name];
    const value = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function optionalQueryEnum<T extends string>(
  ctx: Context,
  names: readonly string[],
  parse: (value: unknown, field: string) => T,
): T | undefined {
  const value = queryValue(ctx, names);
  if (value === undefined) {
    return undefined;
  }
  return parse(value, names[0]);
}

function optionalQueryId(ctx: Context, name: string): number | undefined {
  const value = queryValue(ctx, [name]);
  if (value === undefined) {
    return undefined;
  }
  return parseIdParam(value, name);
}

function optionalQueryText(
  ctx: Context,
  names: readonly string[],
  maxLength: number,
): string | undefined {
  const value = queryValue(ctx, names);
  if (value === undefined) {
    return undefined;
  }
  if (value.length > maxLength) {
    throw ApiError.invalidInput(`${names[0]} must be at most ${maxLength} characters`, {
      field: names[0],
      maxLength,
    });
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/* CSV rendering                                                              */
/* -------------------------------------------------------------------------- */

const CSV_COLUMNS: readonly (keyof JobCsvRow)[] = [
  'code',
  'client',
  'title',
  'process',
  'status',
  'quantity',
  'dueDate',
  'press',
  'createdAt',
  'updatedAt',
];

/** Converts a cell value to text without relying on `Object#toString`. */
function csvText(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
    case 'boolean':
      return String(value);
    case 'object':
      return value === null ? '' : (JSON.stringify(value) ?? '');
    default:
      return '';
  }
}

/** RFC 4180 escaping: quote when the value contains `"`, `,`, CR or LF. */
export function csvCell(value: unknown): string {
  const text = csvText(value);
  return /["\r\n,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Renders CSV-ready job rows (from the database) into a CSV document. */
export function renderJobsCsv(rows: readonly JobCsvRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(row[column])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/* -------------------------------------------------------------------------- */
/* Router                                                                     */
/* -------------------------------------------------------------------------- */

export function createRouter(database: InklineDatabase): Router {
  const router = new Router({ prefix: '/api' });

  /* ------------------------------- health -------------------------------- */

  router.get('/health', (ctx) => {
    ctx.body = { ok: true, data: { status: 'ok', storage: 'sqlite' } };
  });

  /* ------------------------------- clients ------------------------------- */

  router.get('/clients', (ctx) => {
    const search = optionalQueryText(ctx, ['q', 'search'], MAX_QUERY_LENGTH);
    const clients = database.listClients(search === undefined ? {} : { search });
    ctx.body = { ok: true, data: clients };
  });

  router.post('/clients', (ctx) => {
    const body = requireBody(ctx);
    const payload: CreateClientPayload = {
      name: requireText(body, 'name', MAX_NAME_LENGTH),
    };
    const company = optionalText(body, 'company', MAX_NAME_LENGTH);
    const email = optionalEmail(body, 'email');
    const phone = optionalText(body, 'phone', 40);
    const notes = optionalText(body, 'notes', MAX_NOTE_LENGTH);
    if (company !== undefined) payload.company = company;
    if (email !== undefined) payload.email = email;
    if (phone !== undefined) payload.phone = phone;
    if (notes !== undefined) payload.notes = notes;

    const client = database.createClient(payload);
    ctx.status = 201;
    ctx.body = { ok: true, data: client };
  });

  router.patch('/clients/:id', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'clientId');
    const body = requireBody(ctx);
    const payload: Partial<CreateClientPayload> = {};
    if (hasKey(body, 'name')) payload.name = requireText(body, 'name', MAX_NAME_LENGTH);
    const company = optionalText(body, 'company', MAX_NAME_LENGTH);
    const email = optionalEmail(body, 'email');
    const phone = optionalText(body, 'phone', 40);
    const notes = optionalText(body, 'notes', MAX_NOTE_LENGTH);
    if (company !== undefined) payload.company = company;
    if (email !== undefined) payload.email = email;
    if (phone !== undefined) payload.phone = phone;
    if (notes !== undefined) payload.notes = notes;
    if (Object.keys(payload).length === 0) {
      throw ApiError.invalidInput('Provide at least one client field to update');
    }

    const client = database.updateClient(id, payload);
    ctx.body = { ok: true, data: client };
  });

  /* -------------------------------- jobs --------------------------------- */

  router.get('/jobs', (ctx) => {
    const filters: JobFilters = {};
    const status = optionalQueryEnum(ctx, ['status'], parseJobStatus);
    const process = optionalQueryEnum(ctx, ['process'], parseProcessType);
    const clientId = optionalQueryId(ctx, 'clientId');
    const search = optionalQueryText(ctx, ['q', 'search'], MAX_QUERY_LENGTH);
    const dueAfter = optionalQueryText(ctx, ['dueAfter'], 10);
    const dueBefore = optionalQueryText(ctx, ['dueBefore'], 10);
    if (status !== undefined) filters.status = status;
    if (process !== undefined) filters.process = process;
    if (clientId !== undefined) filters.clientId = clientId;
    if (search !== undefined) filters.search = search;
    if (dueAfter !== undefined) filters.dueAfter = assertValidIsoDate(dueAfter, 'dueAfter');
    if (dueBefore !== undefined) filters.dueBefore = assertValidIsoDate(dueBefore, 'dueBefore');

    const jobs = database.listJobs(filters);
    ctx.body = { ok: true, data: jobs };
  });

  router.post('/jobs', (ctx) => {
    const body = requireBody(ctx);
    const payload: CreateJobPayload = {
      clientId: assertPositiveInteger(body.clientId, 'clientId'),
      title: requireText(body, 'title', MAX_TITLE_LENGTH),
      process: parseProcessType(body.process),
      quantity: assertPositiveInteger(body.quantity, 'quantity'),
      dueDate: assertValidIsoDate(body.dueDate, 'dueDate'),
    };
    const notes = optionalText(body, 'notes', MAX_NOTE_LENGTH);
    if (notes !== undefined) payload.notes = notes;

    const job = database.createJob(payload);
    ctx.status = 201;
    ctx.body = { ok: true, data: job };
  });

  router.get('/jobs/:id', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'jobId');
    const job = database.getJob(id);
    if (job === null) {
      throw ApiError.notFound(`Job ${id} was not found`, { entity: 'job', id });
    }
    ctx.body = { ok: true, data: job };
  });

  router.patch('/jobs/:id', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'jobId');
    const body = requireBody(ctx);
    if (hasKey(body, 'status')) {
      throw ApiError.invalidInput('Use POST /api/jobs/:id/status to change a job status', {
        field: 'status',
      });
    }
    const payload: UpdateJobPayload = {};
    if (hasKey(body, 'clientId'))
      payload.clientId = assertPositiveInteger(body.clientId, 'clientId');
    if (hasKey(body, 'title')) payload.title = requireText(body, 'title', MAX_TITLE_LENGTH);
    if (hasKey(body, 'process')) payload.process = parseProcessType(body.process);
    if (hasKey(body, 'quantity'))
      payload.quantity = assertPositiveInteger(body.quantity, 'quantity');
    if (hasKey(body, 'dueDate')) payload.dueDate = assertValidIsoDate(body.dueDate, 'dueDate');
    const notes = optionalText(body, 'notes', MAX_NOTE_LENGTH);
    if (notes !== undefined) payload.notes = notes;
    if (Object.keys(payload).length === 0) {
      throw ApiError.invalidInput('Provide at least one job field to update');
    }

    const job = database.updateJob(id, payload);
    ctx.body = { ok: true, data: job };
  });

  router.post('/jobs/:id/status', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'jobId');
    const body = requireBody(ctx);
    const status = parseJobStatus(body.status);
    const note = optionalText(body, 'note', 280);

    const current = database.getJob(id);
    if (current === null) {
      throw ApiError.notFound(`Job ${id} was not found`, { entity: 'job', id });
    }
    if (isJobStatus(current.status)) {
      assertTransition(current.status, status);
    }

    const transition: TransitionJobPayload = { status };
    if (note !== undefined) transition.note = note;

    const job: JobDetail = database.transitionJob(id, transition.status, {
      note: transition.note ?? null,
    });
    ctx.body = { ok: true, data: job };
  });

  /* ------------------------------- presses -------------------------------- */

  router.get('/presses', (ctx) => {
    ctx.body = { ok: true, data: database.listPresses() };
  });

  /* ------------------------------- bookings ------------------------------- */

  router.get('/bookings', (ctx) => {
    const filters: BookingFilters = {};
    const status = optionalQueryEnum(ctx, ['status'], parseBookingStatus);
    const pressId = optionalQueryId(ctx, 'pressId');
    const jobId = optionalQueryId(ctx, 'jobId');
    const from = optionalQueryText(ctx, ['from'], 40);
    const to = optionalQueryText(ctx, ['to'], 40);
    if (status !== undefined) filters.status = status;
    if (pressId !== undefined) filters.pressId = pressId;
    if (jobId !== undefined) filters.jobId = jobId;
    if (from !== undefined) filters.from = toUtcIsoString(from, 'from');
    if (to !== undefined) filters.to = toUtcIsoString(to, 'to');

    ctx.body = { ok: true, data: database.listBookings(filters) };
  });

  router.post('/bookings', (ctx) => {
    const body = requireBody(ctx);
    const jobId = assertPositiveInteger(body.jobId, 'jobId');
    const pressId = assertPositiveInteger(body.pressId, 'pressId');
    const startsAtRaw = body.startsAt ?? body.start;
    const endsAtRaw = body.endsAt ?? body.end;
    if (startsAtRaw === undefined) {
      throw ApiError.invalidInput('startsAt is required', {
        field: 'startsAt',
      });
    }
    if (endsAtRaw === undefined) {
      throw ApiError.invalidInput('endsAt is required', { field: 'endsAt' });
    }
    const startsAt = toUtcIsoString(startsAtRaw, 'startsAt');
    const endsAt = toUtcIsoString(endsAtRaw, 'endsAt');
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw ApiError.invalidInput('endsAt must be after startsAt', {
        startsAt,
        endsAt,
      });
    }

    const payload: CreateBookingPayload = { jobId, pressId, startsAt, endsAt };
    const notes = optionalText(body, 'notes', MAX_NOTE_LENGTH);
    if (notes !== undefined) payload.notes = notes;

    const booking = database.createBooking(payload);
    ctx.status = 201;
    ctx.body = { ok: true, data: booking };
  });

  router.delete('/bookings/:id', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'bookingId');
    database.cancelBooking(id);
    ctx.status = 204;
    ctx.body = null;
  });

  /* ------------------------------- materials ------------------------------ */

  router.get('/materials', (ctx) => {
    ctx.body = { ok: true, data: database.listMaterials() };
  });

  router.post('/materials', (ctx) => {
    const body = requireBody(ctx);
    const onHandRaw = body.onHand ?? body.stockQuantity;
    const reorderRaw = body.reorderPoint ?? body.reorderLevel;
    const payload: CreateMaterialPayload = {
      name: requireText(body, 'name', MAX_NAME_LENGTH),
      sku: requireText(body, 'sku', MAX_SKU_LENGTH).toUpperCase(),
      unit: parseMaterialUnit(body.unit),
      onHand: assertNonNegativeNumber(onHandRaw, 'onHand'),
      reorderPoint: assertNonNegativeNumber(reorderRaw, 'reorderPoint'),
    };

    const material = database.createMaterial(payload);
    ctx.status = 201;
    ctx.body = { ok: true, data: material };
  });

  /* ----------------------------- reservations ----------------------------- */

  router.post('/jobs/:id/reservations', (ctx) => {
    const jobId = parseIdParam(ctx.params.id, 'jobId');
    const body = requireBody(ctx);
    const materialId = assertPositiveInteger(body.materialId, 'materialId');
    const quantity = assertPositiveNumber(body.quantity, 'quantity');
    if (hasKey(body, 'jobId') && body.jobId !== undefined && body.jobId !== null) {
      const bodyJobId = assertPositiveInteger(body.jobId, 'jobId');
      if (bodyJobId !== jobId) {
        throw ApiError.invalidInput('jobId in the body must match the jobId in the URL', {
          field: 'jobId',
          urlJobId: jobId,
          bodyJobId,
        });
      }
    }

    const reservation = database.createReservation({
      jobId,
      materialId,
      quantity,
    });
    ctx.status = 201;
    ctx.body = { ok: true, data: reservation };
  });

  router.delete('/reservations/:id', (ctx) => {
    const id = parseIdParam(ctx.params.id, 'reservationId');
    database.releaseReservation(id);
    ctx.status = 204;
    ctx.body = null;
  });

  /* ------------------------------- insights ------------------------------- */

  router.get('/dashboard', (ctx) => {
    ctx.body = { ok: true, data: database.getDashboardSummary() };
  });

  router.get('/analytics', (ctx) => {
    ctx.body = { ok: true, data: database.getAnalyticsSummary() };
  });

  router.get('/activity', (ctx) => {
    const rawLimit = queryValue(ctx, ['limit']);
    let limit = DEFAULT_ACTIVITY_LIMIT;
    if (rawLimit !== undefined) {
      limit = Math.min(parseIdParam(rawLimit, 'limit'), MAX_ACTIVITY_LIMIT);
    }
    ctx.body = { ok: true, data: database.listRecentActivity(limit) };
  });

  /* --------------------------------- export ------------------------------- */

  router.get('/export/jobs.csv', (ctx) => {
    const rows = database.listJobCsvRows();
    ctx.set('Content-Type', 'text/csv; charset=utf-8');
    ctx.set('Content-Disposition', 'attachment; filename="inkline-jobs.csv"');
    ctx.status = 200;
    ctx.body = renderJobsCsv(rows);
  });

  return router;
}
