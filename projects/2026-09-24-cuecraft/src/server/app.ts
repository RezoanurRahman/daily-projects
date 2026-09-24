import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { CUE_KINDS, CUE_STATUSES, SHOW_STATUSES, SHOW_STATUS_FILTERS } from '../shared/types.js';
import type {
  ApiErrorResponse,
  CreateCueInput,
  CreateShowInput,
  DashboardResponse,
  HealthResponse,
  ShowListResponse,
  ShowStatusFilter,
  UpdateCueInput,
  UpdateShowInput,
} from '../shared/types.js';
import { MemoryStore } from './store.js';

type JsonObject = Record<string, unknown>;

interface RequiredOptions {
  required?: boolean;
}

interface StringOptions extends RequiredOptions {
  allowEmpty?: boolean;
}

export class ValidationError extends Error {
  readonly details: string[];

  constructor(details: string[]) {
    super('Validation failed');
    this.name = 'ValidationError';
    this.details = details;
  }
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asObject(body: unknown, errors: string[]): JsonObject {
  if (isJsonObject(body)) return body;
  errors.push('Request body must be a JSON object.');
  return {};
}

function readString(
  source: JsonObject,
  field: string,
  errors: string[],
  options: StringOptions = {},
): string | undefined {
  const value = source[field];
  if (value === undefined || value === null) {
    if (options.required) {
      errors.push(`"${field}" is required and must be a non-empty string.`);
    }
    return undefined;
  }
  if (typeof value !== 'string') {
    errors.push(`"${field}" must be a string.`);
    return undefined;
  }
  if (options.allowEmpty) return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push(`"${field}" must be a non-empty string.`);
    return undefined;
  }
  return trimmed;
}

function isIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readIsoDate(
  source: JsonObject,
  field: string,
  errors: string[],
  options: RequiredOptions = {},
): string | undefined {
  if (source[field] === undefined || source[field] === null) {
    if (options.required) {
      errors.push(`"${field}" is required and must be an ISO date in YYYY-MM-DD format.`);
    }
    return undefined;
  }
  const value = readString(source, field, errors);
  if (value === undefined) return undefined;
  if (!isIsoDate(value)) {
    errors.push(`"${field}" must be an ISO date in YYYY-MM-DD format.`);
    return undefined;
  }
  return value;
}

function readClockTime(
  source: JsonObject,
  field: string,
  errors: string[],
  options: RequiredOptions = {},
): string | undefined {
  if (source[field] === undefined || source[field] === null) {
    if (options.required) {
      errors.push(`"${field}" is required and must be a 24-hour time in HH:mm format.`);
    }
    return undefined;
  }
  const value = readString(source, field, errors);
  if (value === undefined) return undefined;
  if (!CLOCK_TIME_PATTERN.test(value)) {
    errors.push(`"${field}" must be a 24-hour time in HH:mm format.`);
    return undefined;
  }
  return value;
}

function readEnum<T extends string>(
  source: JsonObject,
  field: string,
  allowed: readonly T[],
  errors: string[],
  options: RequiredOptions = {},
): T | undefined {
  const value = source[field];
  if (value === undefined || value === null) {
    if (options.required) {
      errors.push(`"${field}" is required and must be one of: ${allowed.join(', ')}.`);
    }
    return undefined;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    errors.push(`"${field}" must be one of: ${allowed.join(', ')}.`);
    return undefined;
  }
  return value as T;
}

function readNonNegativeInteger(
  source: JsonObject,
  field: string,
  errors: string[],
  options: RequiredOptions = {},
): number | undefined {
  const value = source[field];
  if (value === undefined || value === null) {
    if (options.required) {
      errors.push(`"${field}" is required and must be a non-negative integer.`);
    }
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    errors.push(`"${field}" must be a non-negative integer.`);
    return undefined;
  }
  return value;
}

function parseCreateShow(body: unknown): CreateShowInput {
  const errors: string[] = [];
  const source = asObject(body, errors);
  const title = readString(source, 'title', errors, { required: true });
  const venue = readString(source, 'venue', errors, { required: true });
  const showDate = readIsoDate(source, 'showDate', errors, { required: true });
  const doorsAt = readClockTime(source, 'doorsAt', errors, { required: true });
  const status = readEnum(source, 'status', SHOW_STATUSES, errors);
  const note = readString(source, 'note', errors, { allowEmpty: true });

  if (errors.length > 0 || !title || !venue || !showDate || !doorsAt) {
    throw new ValidationError(errors.length > 0 ? errors : ['Invalid show payload.']);
  }

  const input: CreateShowInput = { title, venue, showDate, doorsAt };
  if (status !== undefined) input.status = status;
  if (note !== undefined) input.note = note;
  return input;
}

function parseUpdateShow(body: unknown): UpdateShowInput {
  const errors: string[] = [];
  const source = asObject(body, errors);
  const title = readString(source, 'title', errors);
  const venue = readString(source, 'venue', errors);
  const showDate = readIsoDate(source, 'showDate', errors);
  const doorsAt = readClockTime(source, 'doorsAt', errors);
  const status = readEnum(source, 'status', SHOW_STATUSES, errors);
  const note = readString(source, 'note', errors, { allowEmpty: true });

  if (errors.length > 0) throw new ValidationError(errors);

  const input: UpdateShowInput = {};
  if (title !== undefined) input.title = title;
  if (venue !== undefined) input.venue = venue;
  if (showDate !== undefined) input.showDate = showDate;
  if (doorsAt !== undefined) input.doorsAt = doorsAt;
  if (status !== undefined) input.status = status;
  if (note !== undefined) input.note = note;

  if (Object.keys(input).length === 0) {
    throw new ValidationError(['Provide at least one show field to update.']);
  }
  return input;
}

function parseCreateCue(body: unknown): CreateCueInput {
  const errors: string[] = [];
  const source = asObject(body, errors);
  const title = readString(source, 'title', errors, { required: true });
  const kind = readEnum(source, 'kind', CUE_KINDS, errors, { required: true });
  const durationMinutes = readNonNegativeInteger(source, 'durationMinutes', errors, {
    required: true,
  });
  const owner = readString(source, 'owner', errors);
  const notes = readString(source, 'notes', errors, { allowEmpty: true });
  const status = readEnum(source, 'status', CUE_STATUSES, errors);

  if (errors.length > 0 || !title || !kind || durationMinutes === undefined) {
    throw new ValidationError(errors.length > 0 ? errors : ['Invalid cue payload.']);
  }

  const input: CreateCueInput = { title, kind, durationMinutes };
  if (owner !== undefined) input.owner = owner;
  if (notes !== undefined) input.notes = notes;
  if (status !== undefined) input.status = status;
  return input;
}

function parseUpdateCue(body: unknown): UpdateCueInput {
  const errors: string[] = [];
  const source = asObject(body, errors);
  const title = readString(source, 'title', errors);
  const kind = readEnum(source, 'kind', CUE_KINDS, errors);
  const durationMinutes = readNonNegativeInteger(source, 'durationMinutes', errors);
  const owner = readString(source, 'owner', errors);
  const notes = readString(source, 'notes', errors, { allowEmpty: true });
  const status = readEnum(source, 'status', CUE_STATUSES, errors);
  const position = readNonNegativeInteger(source, 'position', errors);

  if (errors.length > 0) throw new ValidationError(errors);

  const input: UpdateCueInput = {};
  if (title !== undefined) input.title = title;
  if (kind !== undefined) input.kind = kind;
  if (durationMinutes !== undefined) input.durationMinutes = durationMinutes;
  if (owner !== undefined) input.owner = owner;
  if (notes !== undefined) input.notes = notes;
  if (status !== undefined) input.status = status;
  if (position !== undefined) input.position = position;

  if (Object.keys(input).length === 0) {
    throw new ValidationError(['Provide at least one cue field to update.']);
  }
  return input;
}

function sendNotFound(res: Response, resource: string): void {
  const body: ApiErrorResponse = {
    error: `${resource} not found`,
    details: [`No ${resource.toLowerCase()} exists with that id.`],
  };
  res.status(404).json(body);
}

function isJsonParseError(error: unknown): boolean {
  if (!(error instanceof SyntaxError)) return false;
  const candidate = error as SyntaxError & { status?: number; type?: string };
  return candidate.status === 400 || candidate.type === 'entity.parse.failed';
}

export function createApp(store: MemoryStore = new MemoryStore()): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json());

  app.use((request: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (request.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_request, res) => {
    const body: HealthResponse = { status: 'ok', service: 'cuecraft' };
    res.json(body);
  });

  app.get('/api/dashboard', (_request, res) => {
    const body: DashboardResponse = store.dashboard();
    res.json(body);
  });

  app.get('/api/shows', (request, res) => {
    const rawStatus = request.query.status;
    let status: ShowStatusFilter = 'all';
    if (rawStatus !== undefined) {
      const valid =
        typeof rawStatus === 'string' &&
        SHOW_STATUS_FILTERS.includes(rawStatus as ShowStatusFilter);
      if (!valid) {
        throw new ValidationError([`"status" must be one of: ${SHOW_STATUS_FILTERS.join(', ')}.`]);
      }
      status = rawStatus as ShowStatusFilter;
    }
    const body: ShowListResponse = { shows: store.listShows(status) };
    res.json(body);
  });

  app.get('/api/shows/:id', (request, res) => {
    const show = store.getShow(request.params.id);
    if (show === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    res.json({ show });
  });

  app.post('/api/shows', (request, res) => {
    const input = parseCreateShow(request.body);
    res.status(201).json({ show: store.createShow(input) });
  });

  app.patch('/api/shows/:id', (request, res) => {
    const input = parseUpdateShow(request.body);
    const show = store.updateShow(request.params.id, input);
    if (show === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    res.json({ show });
  });

  app.delete('/api/shows/:id', (request, res) => {
    const existing = store.getShow(request.params.id);
    if (existing === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    if (existing.status === 'live') {
      const body: ApiErrorResponse = {
        error: 'Show is live',
        details: [`A live show cannot be deleted. Mark "${existing.title}" archived first.`],
      };
      res.status(409).json(body);
      return;
    }
    store.deleteShow(existing.id);
    res.json({ ok: true });
  });

  app.post('/api/shows/:showId/cues', (request, res) => {
    const input = parseCreateCue(request.body);
    const cue = store.createCue(request.params.showId, input);
    if (cue === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    res.status(201).json({ cue });
  });

  app.patch('/api/shows/:showId/cues/:cueId', (request, res) => {
    const input = parseUpdateCue(request.body);
    if (store.getShow(request.params.showId) === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    const cue = store.updateCue(request.params.showId, request.params.cueId, input);
    if (cue === undefined) {
      sendNotFound(res, 'Cue');
      return;
    }
    res.json({ cue });
  });

  app.delete('/api/shows/:showId/cues/:cueId', (request, res) => {
    if (store.getShow(request.params.showId) === undefined) {
      sendNotFound(res, 'Show');
      return;
    }
    const removed = store.deleteCue(request.params.showId, request.params.cueId);
    if (!removed) {
      sendNotFound(res, 'Cue');
      return;
    }
    res.json({ ok: true });
  });

  app.use('/api', (_request, res) => {
    const body: ApiErrorResponse = {
      error: 'Not found',
      details: ['No API route matches this request.'],
    };
    res.status(404).json(body);
  });

  app.use((error: unknown, request: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof ValidationError) {
      const body: ApiErrorResponse = {
        error: 'Validation failed',
        details: error.details,
      };
      res.status(400).json(body);
      return;
    }
    if (isJsonParseError(error)) {
      const body: ApiErrorResponse = {
        error: 'Invalid JSON body',
        details: ['The request body must be valid JSON.'],
      };
      res.status(400).json(body);
      return;
    }
    console.error(error);
    const body: ApiErrorResponse = { error: 'Internal server error' };
    res.status(500).json(body);
  });

  return app;
}
