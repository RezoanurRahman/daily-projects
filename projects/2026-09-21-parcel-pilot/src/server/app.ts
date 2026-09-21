import { promises as fsPromises } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

import { createServer, plugins, type RequestHandler, type Response, type Server } from 'restify';

import {
  SHIPMENT_PRIORITIES,
  SHIPMENT_STATUSES,
  isIsoDateString,
  isShipmentPriority,
  isShipmentStatus,
  type CreateShipmentInput,
  type UpdateShipmentInput,
} from '../shared/types';
import { ShipmentStore } from './store';

const DIST_DIRECTORY = join(process.cwd(), 'dist');
const MAX_FIELD_LENGTH = 200;
const MAX_NOTE_LENGTH = 600;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

interface ValidationSuccess<T> {
  ok: true;
  value: T;
}

interface ValidationFailure {
  ok: false;
  error: string;
}

type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

function invalid(error: string): ValidationFailure {
  return { ok: false, error };
}

function asRecord(body: unknown): Record<string, unknown> | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  return body as Record<string, unknown>;
}

function readRequiredString(record: Record<string, unknown>, field: string): string | undefined {
  const value = record[field];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FIELD_LENGTH) return undefined;
  return trimmed;
}

function readNote(record: Record<string, unknown>): string | undefined {
  const value = record.note;
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > MAX_NOTE_LENGTH) return undefined;
  return value.trim();
}

function statusError(): string {
  return `"status" must be one of: ${SHIPMENT_STATUSES.join(', ')}.`;
}

function priorityError(): string {
  return `"priority" must be one of: ${SHIPMENT_PRIORITIES.join(', ')}.`;
}

export function validateCreateInput(body: unknown): ValidationResult<CreateShipmentInput> {
  const record = asRecord(body);
  if (!record) return invalid('Request body must be a JSON object.');

  const trackingNumber = readRequiredString(record, 'trackingNumber');
  if (trackingNumber === undefined) {
    return invalid('"trackingNumber" is required and must be a short non-empty string.');
  }
  const carrier = readRequiredString(record, 'carrier');
  if (carrier === undefined) {
    return invalid('"carrier" is required and must be a short non-empty string.');
  }
  const recipient = readRequiredString(record, 'recipient');
  if (recipient === undefined) {
    return invalid('"recipient" is required and must be a short non-empty string.');
  }
  const origin = readRequiredString(record, 'origin');
  if (origin === undefined) {
    return invalid('"origin" is required and must be a short non-empty string.');
  }
  const destination = readRequiredString(record, 'destination');
  if (destination === undefined) {
    return invalid('"destination" is required and must be a short non-empty string.');
  }

  const { status } = record;
  if (!isShipmentStatus(status)) return invalid(statusError());

  const { priority } = record;
  if (!isShipmentPriority(priority)) return invalid(priorityError());

  const { eta } = record;
  if (!(eta === null || isIsoDateString(eta))) {
    return invalid('"eta" must be an ISO date string or null.');
  }

  const note = readNote(record);
  if (note === undefined) {
    return invalid(`"note" must be a string of at most ${MAX_NOTE_LENGTH} characters.`);
  }

  return {
    ok: true,
    value: { trackingNumber, carrier, recipient, origin, destination, status, priority, eta, note },
  };
}

export function validateUpdateInput(body: unknown): ValidationResult<UpdateShipmentInput> {
  const record = asRecord(body);
  if (!record) return invalid('Request body must be a JSON object.');

  const patch: UpdateShipmentInput = {};

  if (record.trackingNumber !== undefined) {
    const trackingNumber = readRequiredString(record, 'trackingNumber');
    if (trackingNumber === undefined) {
      return invalid('"trackingNumber" must be a non-empty string.');
    }
    patch.trackingNumber = trackingNumber;
  }
  if (record.carrier !== undefined) {
    const carrier = readRequiredString(record, 'carrier');
    if (carrier === undefined) return invalid('"carrier" must be a non-empty string.');
    patch.carrier = carrier;
  }
  if (record.recipient !== undefined) {
    const recipient = readRequiredString(record, 'recipient');
    if (recipient === undefined) return invalid('"recipient" must be a non-empty string.');
    patch.recipient = recipient;
  }
  if (record.origin !== undefined) {
    const origin = readRequiredString(record, 'origin');
    if (origin === undefined) return invalid('"origin" must be a non-empty string.');
    patch.origin = origin;
  }
  if (record.destination !== undefined) {
    const destination = readRequiredString(record, 'destination');
    if (destination === undefined) return invalid('"destination" must be a non-empty string.');
    patch.destination = destination;
  }

  if (record.status !== undefined) {
    if (!isShipmentStatus(record.status)) return invalid(statusError());
    patch.status = record.status;
  }
  if (record.priority !== undefined) {
    if (!isShipmentPriority(record.priority)) return invalid(priorityError());
    patch.priority = record.priority;
  }
  if (record.eta !== undefined) {
    if (!(record.eta === null || isIsoDateString(record.eta))) {
      return invalid('"eta" must be an ISO date string or null.');
    }
    patch.eta = record.eta;
  }
  if (record.note !== undefined) {
    const note = readNote(record);
    if (note === undefined) {
      return invalid(`"note" must be a string of at most ${MAX_NOTE_LENGTH} characters.`);
    }
    patch.note = note;
  }

  if (Object.keys(patch).length === 0) {
    return invalid('Provide at least one editable field to update.');
  }
  return { ok: true, value: patch };
}

function sendError(res: Response, status: number, message: string): void {
  res.send(status, { error: message });
}

function errorStatus(error: unknown): number {
  if (typeof error === 'object' && error !== null) {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode <= 599) return statusCode;
  }
  return 400;
}

function jsonBodyParser(): RequestHandler {
  const handlers: RequestHandler[] = plugins.bodyParser({ mapParams: false });
  return (req, res, next) => {
    let index = 0;
    const runParser = (error?: unknown): void => {
      if (error) {
        const status = errorStatus(error);
        sendError(
          res,
          status,
          status === 413 ? 'Request body is too large.' : 'Request body must be valid JSON.',
        );
        return;
      }
      const handler = handlers[index];
      index += 1;
      if (handler === undefined) {
        next();
        return;
      }
      try {
        handler(req, res, runParser);
      } catch {
        sendError(res, 400, 'Request body must be valid JSON.');
      }
    };
    runParser();
  };
}

function requestPath(url: string): string | undefined {
  try {
    return decodeURIComponent(new URL(url, 'http://localhost').pathname);
  } catch {
    return undefined;
  }
}

function contentTypeFor(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

async function statFile(filePath: string): Promise<string | undefined> {
  try {
    const stats = await fsPromises.stat(filePath);
    return stats.isFile() ? filePath : undefined;
  } catch {
    return undefined;
  }
}

async function resolveStaticFile(pathname: string): Promise<string | undefined> {
  const relative = pathname.replace(/^[/\\]+/, '');
  const candidate = resolve(DIST_DIRECTORY, relative);
  const insideDist =
    candidate === DIST_DIRECTORY || candidate.startsWith(`${DIST_DIRECTORY}${sep}`);
  if (!insideDist) return undefined;

  const direct = await statFile(candidate);
  if (direct) return direct;
  if (extname(pathname) !== '') return undefined;
  return statFile(join(DIST_DIRECTORY, 'index.html'));
}

async function serveStatic(res: Response, pathname: string): Promise<void> {
  const filePath = await resolveStaticFile(pathname);
  if (!filePath) {
    sendError(res, 404, 'Not found.');
    return;
  }
  try {
    const body = await fsPromises.readFile(filePath);
    const immutable = filePath.includes(`${sep}assets${sep}`);
    res.setHeader('Content-Type', contentTypeFor(filePath));
    res.setHeader('Content-Length', body.byteLength);
    res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.end(body);
  } catch {
    sendError(res, 500, 'Static asset could not be read.');
  }
}

function readRouteParam(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function createApp(store: ShipmentStore = new ShipmentStore()): Server {
  const server = createServer({ name: 'parcel-pilot', version: '1.0.0' });

  server.use(plugins.queryParser());
  server.use(jsonBodyParser());

  server.get('/api/health', (_req, res, next) => {
    res.send(200, { status: 'ok', service: 'parcel-pilot' });
    next();
  });

  server.get('/api/dashboard', (_req, res, next) => {
    res.send(200, store.getDashboard());
    next();
  });

  server.post('/api/shipments', (req, res, next) => {
    const result = validateCreateInput(req.body);
    if (!result.ok) {
      sendError(res, 400, result.error);
      return;
    }
    if (store.findShipmentByTrackingNumber(result.value.trackingNumber)) {
      sendError(
        res,
        400,
        `A shipment with tracking number "${result.value.trackingNumber}" already exists.`,
      );
      return;
    }
    const shipment = store.createShipment(result.value);
    res.setHeader('Location', `/api/shipments/${shipment.id}`);
    res.send(201, shipment);
    next();
  });

  server.patch('/api/shipments/:id', (req, res, next) => {
    const id = readRouteParam(req.params?.id);
    const result = validateUpdateInput(req.body);
    if (!result.ok) {
      sendError(res, 400, result.error);
      return;
    }
    const shipment = store.updateShipment(id, result.value);
    if (!shipment) {
      sendError(res, 404, `No shipment found with id "${id}".`);
      return;
    }
    res.send(200, shipment);
    next();
  });

  server.del('/api/shipments/:id', (req, res, next) => {
    const id = readRouteParam(req.params?.id);
    if (!store.removeShipment(id)) {
      sendError(res, 404, `No shipment found with id "${id}".`);
      return;
    }
    res.send(200, { deleted: true });
    next();
  });

  server.get('/*', async (req, res) => {
    const pathname = requestPath(req.url ?? '/');
    if (pathname === undefined) {
      sendError(res, 400, 'Malformed request path.');
      return;
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      sendError(res, 404, `No API route matches ${pathname}.`);
      return;
    }
    await serveStatic(res, pathname);
  });

  return server;
}
