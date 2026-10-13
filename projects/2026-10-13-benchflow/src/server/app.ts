/**
 * Benchflow Hapi application layer.
 *
 * `createServer` wires the SQLite store (`./store`), the domain error vocabulary
 * (`./domain`) and the shared typed contracts (`../shared/contracts`) into an
 * HTTP server without starting it. JSON responses use a single envelope:
 * `{ data }` on success, and `{ error: { code, message, fields? } }` for every
 * application failure. The bookings CSV export is the only exception and
 * downloads `text/csv`.
 *
 * The production bundle (`dist/client`) is served with `@hapi/inert` when it
 * exists, with an index.html fallback for browser routes. Unknown `/api/*`
 * requests always answer with a JSON 404 so no Hapi HTML error page can leak.
 */
import * as Hapi from '@hapi/hapi';
import Inert from '@hapi/inert';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  bookingStatuses,
  createBookingSchema,
  createMemberSchema,
  isoDateSchema,
  isoDateTimeSchema,
  machineStatusSchema,
  maintenanceSchema,
  materialAdjustmentSchema,
  memberStatuses,
  memberStatusSchema,
  transitionBookingSchema,
} from '../shared/contracts';
import { openDatabase } from './db';
import { DomainError, isDomainError } from './domain';
import { BenchflowStore } from './store';
import { BOOKING_CSV_FILENAME } from './csv';

export interface CreateServerOptions {
  /** Explicit SQLite path; otherwise `BENCHFLOW_DB_PATH` or `./benchflow.sqlite`. */
  dbPath?: string;
  /** TCP port for `server.start()`; defaults to 4173. */
  port?: number;
  /** Interface to bind; defaults to 0.0.0.0. */
  host?: string;
}

/** Shape shared by every JSON error response. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
    /** Alias of `fields`, kept for SPEC compatibility. */
    details?: Record<string, string>;
  };
}

/** State attached to `server.app` so tests and the CLI can reach the storage. */
export interface BenchflowAppState {
  db: ReturnType<typeof openDatabase>;
  store: BenchflowStore;
}

export const DEFAULT_PORT = 4173;
export const DEFAULT_HOST = '0.0.0.0';
export const SERVICE_NAME = 'benchflow';
export const SERVICE_VERSION = '0.1.0';

const NO_STORE = 'no-store';

/** Access the storage handles attached by {@link createServer}. */
export function getAppState(server: Hapi.Server): BenchflowAppState {
  return server.app as unknown as BenchflowAppState;
}

/* -------------------------------------------------------------------------- */
/* Error rendering                                                            */
/* -------------------------------------------------------------------------- */

const GENERIC_MESSAGE = 'An unexpected error occurred.';
const VALIDATION_MESSAGE = 'The request could not be validated.';

const ERROR_CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'RATE_LIMITED',
};

function errorBody(code: string, message: string, fields?: Record<string, string>): ApiErrorBody {
  if (fields && Object.keys(fields).length > 0) {
    return { error: { code, message, fields, details: fields } };
  }
  return { error: { code, message } };
}

function errorResponse(
  h: Hapi.ResponseToolkit,
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string>,
): Hapi.ResponseObject {
  return h
    .response(errorBody(code, message, fields))
    .code(status)
    .type('application/json');
}

function dataResponse(h: Hapi.ResponseToolkit, data: unknown, status = 200): Hapi.ResponseObject {
  return h.response({ data }).code(status).type('application/json');
}

/** Convert structured hint values into the string map of the error contract. */
function toStringFields(
  fields: Record<string, unknown> | null | undefined,
): Record<string, string> | undefined {
  if (!fields) return undefined;
  const entries = Object.entries(fields).filter(
    ([, value]) => value !== undefined && value !== null,
  );
  if (entries.length === 0) return undefined;
  return Object.fromEntries(
    entries.map(([key, value]) => [
      key,
      typeof value === 'string'
        ? value
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value),
    ]),
  );
}

/** Flatten a Zod issue list into `field -> first message`. */
function fieldMessages(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key =
      issue.path.length > 0 ? issue.path.map((segment) => String(segment)).join('.') : '_root';
    if (!(key in fields)) {
      fields[key] = issue.message;
    }
  }
  return fields;
}

/** Read a required path parameter as a non-empty string. */
function pathParam(request: Hapi.Request, name: string): string {
  const value = (request.params as Record<string, unknown>)[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DomainError('VALIDATION_ERROR', 400, `The "${name}" path parameter is required.`, {
      [name]: 'Required',
    });
  }
  return value;
}

/** Validate untrusted input, raising the contract's 400 error on failure. */
function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError('VALIDATION_ERROR', 400, VALIDATION_MESSAGE, fieldMessages(result.error));
  }
  return result.data;
}

function isBoomLike(
  value: unknown,
): value is { output: { statusCode: number; payload: { message?: unknown } } } {
  return (
    typeof value === 'object' && value !== null && (value as { isBoom?: unknown }).isBoom === true
  );
}

function renderError(
  request: Hapi.Request,
  h: Hapi.ResponseToolkit,
  error: unknown,
): Hapi.ResponseObject {
  if (isDomainError(error)) {
    const status = error.status >= 400 && error.status <= 599 ? error.status : 500;
    if (status >= 500) {
      request.server.log(['benchflow', 'error'], error);
      return errorResponse(h, status, error.code, GENERIC_MESSAGE);
    }
    return errorResponse(h, status, error.code, error.message, toStringFields(error.fields));
  }
  if (error instanceof z.ZodError) {
    return errorResponse(h, 400, 'VALIDATION_ERROR', VALIDATION_MESSAGE, fieldMessages(error));
  }
  request.server.log(
    ['benchflow', 'error'],
    error instanceof Error ? error : new Error(String(error)),
  );
  return errorResponse(h, 500, 'INTERNAL_ERROR', GENERIC_MESSAGE);
}

type ApiHandler = (
  request: Hapi.Request,
  h: Hapi.ResponseToolkit,
) => Promise<Hapi.ResponseObject> | Hapi.ResponseObject;

/** Wrap a handler so every thrown error becomes the shared JSON error shape. */
function guard(handler: ApiHandler): ApiHandler {
  return async (request, h) => {
    try {
      return await handler(request, h);
    } catch (error) {
      return renderError(request, h, error);
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Query schemas                                                              */
/* -------------------------------------------------------------------------- */

const memberListQuerySchema = z.object({
  q: z.string().trim().max(120, 'q must be at most 120 characters').optional(),
  status: z.enum(memberStatuses).optional(),
});

const bookingListQuerySchema = z.object({
  status: z.enum(bookingStatuses).optional(),
  from: z.union([isoDateTimeSchema, isoDateSchema]).optional().describe('ISO 8601 lower bound'),
  to: z.union([isoDateTimeSchema, isoDateSchema]).optional().describe('ISO 8601 upper bound'),
});

const activityQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a whole number')
    .transform((value) => Number.parseInt(value, 10))
    .refine((value) => value >= 1 && value <= 100, 'limit must be between 1 and 100')
    .optional(),
});

/* -------------------------------------------------------------------------- */
/* API routes                                                                 */
/* -------------------------------------------------------------------------- */

function registerApiRoutes(server: Hapi.Server, store: BenchflowStore, startedAt: number): void {
  server.route({
    method: 'GET',
    path: '/api/health',
    options: { description: 'Liveness probe', tags: ['api'] },
    handler: guard(async (_request, h) =>
      h
        .response({
          status: 'ok',
          service: SERVICE_NAME,
          storage: 'sqlite',
          version: SERVICE_VERSION,
          uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
        })
        .type('application/json')
        .header('Cache-Control', NO_STORE),
    ),
  });

  server.route({
    method: 'GET',
    path: '/api/dashboard',
    options: { description: 'Dashboard metrics, upcoming bookings and alerts', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.getDashboard())),
  });

  server.route({
    method: 'GET',
    path: '/api/analytics',
    options: { description: 'Utilization and status analytics', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.getAnalytics())),
  });

  server.route({
    method: 'GET',
    path: '/api/certifications',
    options: { description: 'Certification catalogue', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.listCertifications())),
  });

  server.route({
    method: 'GET',
    path: '/api/members',
    options: { description: 'Searchable member directory', tags: ['api'] },
    handler: guard(async (request, h) => {
      const filters = parseInput(memberListQuerySchema, request.query);
      return dataResponse(h, store.listMembers(filters));
    }),
  });

  server.route({
    method: 'POST',
    path: '/api/members',
    options: { description: 'Register a member', tags: ['api'] },
    handler: guard(async (request, h) => {
      const input = parseInput(createMemberSchema, request.payload ?? {});
      return dataResponse(h, store.createMember(input), 201);
    }),
  });

  server.route({
    method: 'PATCH',
    path: '/api/members/{id}/status',
    options: { description: 'Suspend or reactivate a member', tags: ['api'] },
    handler: guard(async (request, h) => {
      const { status } = parseInput(memberStatusSchema, request.payload ?? {});
      return dataResponse(h, store.updateMemberStatus(pathParam(request, 'id'), status));
    }),
  });

  server.route({
    method: 'GET',
    path: '/api/machines',
    options: { description: 'Machine catalogue', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.listMachines())),
  });

  server.route({
    method: 'PATCH',
    path: '/api/machines/{id}/status',
    options: { description: 'Change a machine status', tags: ['api'] },
    handler: guard(async (request, h) => {
      const { status } = parseInput(machineStatusSchema, request.payload ?? {});
      return dataResponse(h, store.updateMachineStatus(pathParam(request, 'id'), status));
    }),
  });

  server.route({
    method: 'POST',
    path: '/api/machines/{id}/maintenance',
    options: { description: 'Schedule a maintenance blackout', tags: ['api'] },
    handler: guard(async (request, h) => {
      const input = parseInput(maintenanceSchema, request.payload ?? {});
      return dataResponse(h, store.scheduleMaintenance(pathParam(request, 'id'), input), 201);
    }),
  });

  server.route({
    method: 'GET',
    path: '/api/maintenance',
    options: { description: 'Maintenance blackout list', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.listMaintenance())),
  });

  server.route({
    method: 'GET',
    path: '/api/materials',
    options: { description: 'Material inventory', tags: ['api'] },
    handler: guard(async (_request, h) => dataResponse(h, store.listMaterials())),
  });

  server.route({
    method: 'PATCH',
    path: '/api/materials/{id}/stock',
    options: { description: 'Adjust on-hand material stock', tags: ['api'] },
    handler: guard(async (request, h) => {
      const input = parseInput(materialAdjustmentSchema, request.payload ?? {});
      return dataResponse(h, store.adjustMaterial(pathParam(request, 'id'), input));
    }),
  });

  server.route({
    method: 'GET',
    path: '/api/bookings',
    options: { description: 'Booking list filtered by status and time window', tags: ['api'] },
    handler: guard(async (request, h) => {
      const filters = parseInput(bookingListQuerySchema, request.query);
      return dataResponse(h, store.listBookings(filters));
    }),
  });

  server.route({
    method: 'POST',
    path: '/api/bookings',
    options: { description: 'Create a conflict-aware booking', tags: ['api'] },
    handler: guard(async (request, h) => {
      const input = parseInput(createBookingSchema, request.payload ?? {});
      return dataResponse(h, store.createBooking(input), 201);
    }),
  });

  server.route({
    method: 'PATCH',
    path: '/api/bookings/{id}/status',
    options: { description: 'Transition a booking status', tags: ['api'] },
    handler: guard(async (request, h) => {
      const { status } = parseInput(transitionBookingSchema, request.payload ?? {});
      return dataResponse(h, store.transitionBooking(pathParam(request, 'id'), status));
    }),
  });

  server.route({
    method: 'GET',
    path: '/api/activity',
    options: { description: 'Recent audit trail entries', tags: ['api'] },
    handler: guard(async (request, h) => {
      const { limit } = parseInput(activityQuerySchema, request.query);
      return dataResponse(h, store.listActivity(limit));
    }),
  });

  server.route({
    method: 'GET',
    path: '/api/export/bookings.csv',
    options: { description: 'Download every booking as CSV', tags: ['api', 'export'] },
    handler: guard(async (_request, h) => {
      const csv = store.exportBookings();
      return h
        .response(csv)
        .code(200)
        .type('text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${BOOKING_CSV_FILENAME}"`)
        .header('Cache-Control', NO_STORE);
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Static client + SPA fallback                                               */
/* -------------------------------------------------------------------------- */

function isFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveClientDirectory(): string | null {
  const configured = process.env.BENCHFLOW_CLIENT_DIR?.trim();
  const candidates = [configured, path.resolve(process.cwd(), 'dist', 'client')].filter(
    (value): value is string => Boolean(value),
  );
  const withIndex = candidates.find((candidate) => isFile(path.join(candidate, 'index.html')));
  if (withIndex) return withIndex;
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Resolve a request path inside the client directory, rejecting traversal.
 * Returns `null` when the path is not a file that may be served.
 */
function resolveClientFile(clientDir: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = path.posix.normalize(decoded).replace(/^\/+/, '');
  if (relative === '' || relative.startsWith('..') || path.posix.isAbsolute(relative)) {
    return null;
  }
  const absolute = path.resolve(clientDir, relative);
  const prefix = clientDir.endsWith(path.sep) ? clientDir : `${clientDir}${path.sep}`;
  if (absolute !== clientDir && !absolute.startsWith(prefix)) return null;
  return isFile(absolute) ? absolute : null;
}

function registerClientRoutes(server: Hapi.Server): void {
  const clientDir = resolveClientDirectory();

  server.route({
    method: 'GET',
    path: '/{path*}',
    options: { description: 'Static client assets and SPA fallback', tags: ['client'] },
    handler: guard(async (request, h) => {
      const requestPath = request.path;
      if (requestPath === '/api' || requestPath.startsWith('/api/')) {
        return errorResponse(
          h,
          404,
          'NOT_FOUND',
          `No API route matches ${request.method.toUpperCase()} ${requestPath}.`,
        );
      }
      if (!clientDir) {
        return errorResponse(
          h,
          404,
          'NOT_FOUND',
          'The client build is not available. Run "npm run build" first.',
        );
      }

      const asset = resolveClientFile(clientDir, requestPath);
      if (asset) {
        return h.file(asset, { confine: clientDir, etagMethod: 'simple' });
      }

      const indexFile = path.join(clientDir, 'index.html');
      const accept = request.headers.accept;
      const wantsHtml = typeof accept === 'string' && accept.includes('text/html');
      const isBrowserRoute = path.posix.extname(requestPath) === '' && wantsHtml;
      if (isBrowserRoute && isFile(indexFile)) {
        return h
          .file(indexFile, { confine: clientDir, etagMethod: 'simple' })
          .header('Cache-Control', NO_STORE);
      }

      return errorResponse(
        h,
        404,
        'NOT_FOUND',
        `No resource matches ${request.method.toUpperCase()} ${requestPath}.`,
      );
    }),
  });
}

/* -------------------------------------------------------------------------- */
/* Server factory                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Build the Hapi server around a freshly opened SQLite database. The database
 * and store are exposed on `server.app` for integration tests; the caller owns
 * `server.start()` and closing `store.app.db` after `server.stop()`.
 */
export async function createServer(options: CreateServerOptions = {}): Promise<Hapi.Server> {
  const server = Hapi.server({
    port: options.port ?? DEFAULT_PORT,
    host: options.host ?? DEFAULT_HOST,
    routes: {
      payload: {
        maxBytes: 1_048_576,
      },
      response: {
        emptyStatusCode: 204,
      },
    },
  });

  const db = openDatabase(options.dbPath);
  const store = new BenchflowStore(db);
  const appState = server.app as unknown as Record<string, unknown>;
  appState.db = db;
  appState.store = store;

  const startedAt = Date.now();

  await server.register(Inert);
  registerApiRoutes(server, store, startedAt);
  registerClientRoutes(server);

  server.ext('onPreResponse', (request, h) => {
    const response = request.response;
    if (!isBoomLike(response)) return h.continue;
    if (!(request.path === '/api' || request.path.startsWith('/api/'))) return h.continue;

    const status = response.output.statusCode;
    const code =
      ERROR_CODE_BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED');
    let message: string;
    if (status >= 500) {
      request.server.log(['benchflow', 'error'], response);
      message = GENERIC_MESSAGE;
    } else if (status === 404) {
      message = `No API route matches ${request.method.toUpperCase()} ${request.path}.`;
    } else {
      const payloadMessage = response.output.payload.message;
      message =
        typeof payloadMessage === 'string' && payloadMessage.length > 0
          ? payloadMessage
          : 'Bad request.';
    }
    return errorResponse(h, status, code, message);
  });

  return server;
}
