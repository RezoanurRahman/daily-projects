import type { IncomingMessage, ServerResponse } from 'node:http';
import polka, { type Polka } from 'polka';
import type { CreateMealInput, CreateShoppingItemInput, PrepStatus } from '../src/shared/types.js';
import { MealStore } from './store.js';

const MAX_BODY_BYTES = 64 * 1024;
const ALLOWED_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';

const NOT_FOUND_PATTERN = /not found/i;
const VALIDATION_PATTERN = /(is required|must be|cannot be negative|unknown\s)/i;

interface RouteDefinition {
  pattern: RegExp;
  methods: readonly string[];
}

const API_ROUTES: readonly RouteDefinition[] = [
  { pattern: /^\/api\/health\/?$/, methods: ['GET'] },
  { pattern: /^\/api\/overview\/?$/, methods: ['GET'] },
  { pattern: /^\/api\/meals\/?$/, methods: ['POST'] },
  { pattern: /^\/api\/meals\/[^/]+\/status\/?$/, methods: ['PATCH'] },
  { pattern: /^\/api\/meals\/[^/]+\/?$/, methods: ['DELETE'] },
  { pattern: /^\/api\/shopping\/?$/, methods: ['POST'] },
  { pattern: /^\/api\/shopping\/[^/]+\/?$/, methods: ['PATCH', 'DELETE'] },
];

class RequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function sendNoContent(res: ServerResponse): void {
  res.statusCode = 204;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.removeHeader('Content-Type');
  res.removeHeader('Content-Length');
  res.end();
}

function asErrorResponse(error: unknown): { status: number; message: string } {
  if (error instanceof RequestError) {
    return { status: error.status, message: error.message };
  }

  const record = isRecord(error) ? error : null;
  const status = typeof record?.status === 'number' ? record.status : NaN;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';

  if (Number.isInteger(status) && status >= 400 && status < 600) {
    return { status, message: message || 'Request failed' };
  }
  if (NOT_FOUND_PATTERN.test(message)) {
    return { status: 404, message };
  }
  if (VALIDATION_PATTERN.test(message)) {
    return { status: 400, message };
  }
  return { status: 500, message: 'Internal server error' };
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;

    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(new RequestError(413, 'Request body is too large'));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        reject(new RequestError(400, 'Request body is required'));
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new RequestError(400, 'Malformed JSON body'));
      }
    });

    req.on('error', () => {
      reject(new RequestError(400, 'Request body could not be read'));
    });
  });
}

async function readJsonObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await readJsonBody(req);
  if (!isRecord(body)) {
    throw new RequestError(400, 'Request body must be a JSON object');
  }
  return body;
}

type RouteAction = () => unknown | Promise<unknown>;

async function respond(
  res: ServerResponse,
  action: RouteAction,
  successStatus = 200,
): Promise<void> {
  try {
    const payload = await action();
    if (successStatus === 204) {
      sendNoContent(res);
      return;
    }
    sendJson(res, successStatus, payload);
  } catch (error) {
    const { status, message } = asErrorResponse(error);
    if (status >= 500) {
      console.error('[batchday] request failed:', error);
    }
    sendJson(res, status, { error: message, status });
  }
}

export function createApp(store: MealStore = new MealStore()): Polka {
  const app = polka({
    onNoMatch: (_req, res) => {
      sendJson(res, 404, { error: 'Route not found', status: 404 });
    },
    onError: (error, _req, res) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const { status, message } = asErrorResponse(error);
      sendJson(res, status, { error: message, status });
    },
  });

  app.use((req, res, next) => {
    const requestedHeaders = req.headers['access-control-request-headers'];
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    res.setHeader(
      'Access-Control-Allow-Headers',
      typeof requestedHeaders === 'string' && requestedHeaders.length > 0
        ? requestedHeaders
        : 'Content-Type',
    );
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Allow', ALLOWED_METHODS);
      res.end();
      return;
    }

    next();
  });

  app.get('/api/health', (_req, res) =>
    respond(res, () => ({ status: 'ok', service: 'batchday' })),
  );

  app.get('/api/overview', (_req, res) => respond(res, () => store.getOverview()));

  app.post('/api/meals', (req, res) =>
    respond(
      res,
      async () => {
        const body = await readJsonObject(req);
        return store.createMeal(body as unknown as CreateMealInput);
      },
      201,
    ),
  );

  app.patch('/api/meals/:id/status', (req, res) =>
    respond(res, async () => {
      const body = await readJsonObject(req);
      const status = body.status;
      if (typeof status !== 'string') {
        throw new RequestError(400, 'status is required');
      }
      return store.updateMealStatus(req.params.id, status as PrepStatus);
    }),
  );

  app.delete('/api/meals/:id', (req, res) =>
    respond(res, () => store.deleteMeal(req.params.id), 204),
  );

  app.post('/api/shopping', (req, res) =>
    respond(
      res,
      async () => {
        const body = await readJsonObject(req);
        return store.createShoppingItem(body as unknown as CreateShoppingItemInput);
      },
      201,
    ),
  );

  app.patch('/api/shopping/:id', (req, res) =>
    respond(res, async () => {
      const body = await readJsonObject(req);
      const checked = body.checked;
      if (typeof checked !== 'boolean') {
        throw new RequestError(400, 'checked must be a boolean');
      }
      return store.updateShoppingChecked(req.params.id, checked);
    }),
  );

  app.delete('/api/shopping/:id', (req, res) =>
    respond(res, () => store.deleteShoppingItem(req.params.id), 204),
  );

  app.all('*', (req, res, next) => {
    const path = req.path;
    const isApiPath = path === '/api' || path.startsWith('/api/');
    if (!isApiPath) {
      next();
      return;
    }

    const route = API_ROUTES.find((entry) => entry.pattern.test(path));
    if (route) {
      res.setHeader('Allow', [...route.methods, 'OPTIONS'].join(', '));
      sendJson(res, 405, {
        error: `${req.method} is not allowed for ${path}`,
        status: 405,
      });
      return;
    }

    sendJson(res, 404, { error: `Unknown API route: ${path}`, status: 404 });
  });

  return app;
}
