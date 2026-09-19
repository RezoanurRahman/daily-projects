import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import cors from '@koa/cors';
import Router from '@koa/router';
import Koa, { type Context, type Next } from 'koa';
import bodyParser from 'koa-bodyparser';

import type {
  ActivityResponse,
  ApiError,
  CareInput,
  CareLogResponse,
  CreatePlantInput,
  HealthResponse,
  Overview,
  PlantsResponse,
  PlantStatusFilter,
  UpdatePlantInput,
} from '../shared/types.js';
import { PlantStore, StoreError, ValidationError } from './store.js';

const SERVICE_NAME = 'leafline';

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function clientDirectory(): string {
  const base = typeof __dirname === 'string' ? path.resolve(__dirname, '..', '..') : process.cwd();
  return path.join(base, 'dist', 'client');
}

const CLIENT_DIR = clientDirectory();

export function createApp(store: PlantStore = new PlantStore()): Koa {
  const app = new Koa();
  const router = new Router();

  router.get('/api/health', (ctx) => {
    const payload: HealthResponse = { status: 'ok', service: SERVICE_NAME };
    ctx.status = 200;
    ctx.body = payload;
  });

  router.get('/api/overview', (ctx) => {
    const payload: Overview = store.overview();
    ctx.status = 200;
    ctx.body = payload;
  });

  router.get('/api/plants', (ctx) => {
    const status = queryValue(ctx.query.status) as PlantStatusFilter | undefined;
    const search = queryValue(ctx.query.search);
    const payload: PlantsResponse = { plants: store.list({ status, search }) };
    ctx.status = 200;
    ctx.body = payload;
  });

  router.post('/api/plants', (ctx) => {
    const plant = store.create((ctx.request.body ?? {}) as CreatePlantInput);
    ctx.status = 201;
    ctx.body = plant;
  });

  router.patch('/api/plants/:id', (ctx) => {
    const plant = store.update(ctx.params.id, (ctx.request.body ?? {}) as UpdatePlantInput);
    ctx.status = 200;
    ctx.body = plant;
  });

  router.delete('/api/plants/:id', (ctx) => {
    store.remove(ctx.params.id);
    ctx.status = 204;
    ctx.body = null;
  });

  router.post('/api/plants/:id/care', (ctx) => {
    const payload: CareLogResponse = store.logCare(
      ctx.params.id,
      (ctx.request.body ?? {}) as CareInput,
    );
    ctx.status = 201;
    ctx.body = payload;
  });

  router.get('/api/activity', (ctx) => {
    const payload: ActivityResponse = { activity: store.activities(parseLimit(ctx.query.limit)) };
    ctx.status = 200;
    ctx.body = payload;
  });

  app.use(cors());
  app.use(errorHandler);
  app.use(bodyParser());
  app.use(router.routes());
  app.use(router.allowedMethods());
  app.use(staticClient);
  app.use(jsonResponses);

  return app;
}

async function errorHandler(ctx: Context, next: Next): Promise<void> {
  try {
    await next();
  } catch (error) {
    const status = statusForError(error);
    const payload: ApiError = { error: messageForError(error, status) };
    if (status >= 500) {
      console.error('[leafline] request failed', error);
    }
    ctx.status = status;
    ctx.body = payload;
  }
}

function statusForError(error: unknown): number {
  if (error instanceof StoreError) {
    return error.statusCode;
  }
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { status?: unknown; statusCode?: unknown };
    const status =
      typeof candidate.statusCode === 'number' ? candidate.statusCode : candidate.status;
    if (typeof status === 'number' && status >= 400 && status <= 599) {
      return status;
    }
  }
  return 500;
}

function messageForError(error: unknown, status: number): string {
  if (status >= 500) {
    return 'Internal server error';
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Request failed';
}

async function staticClient(ctx: Context, next: Next): Promise<void> {
  if (ctx.method === 'GET' || ctx.method === 'HEAD') {
    const served = await serveClientAsset(ctx);
    if (served) return;
  }
  await next();
}

async function serveClientAsset(ctx: Context): Promise<boolean> {
  if (ctx.path.startsWith('/api')) {
    return false;
  }

  const relative = safeRelativePath(ctx.path);
  if (relative && (await sendFile(ctx, path.join(CLIENT_DIR, relative)))) {
    return true;
  }

  if (path.extname(ctx.path) === '' && (await sendFile(ctx, path.join(CLIENT_DIR, 'index.html')))) {
    return true;
  }

  return false;
}

function safeRelativePath(requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const relative = decoded.replace(/^\/+/, '');
  if (relative === '') {
    return null;
  }

  const normalized = path.normalize(relative);
  if (normalized.startsWith('..') || path.isAbsolute(normalized)) {
    return null;
  }

  return normalized;
}

async function sendFile(ctx: Context, filePath: string): Promise<boolean> {
  try {
    const stats = await stat(filePath);
    if (!stats.isFile()) {
      return false;
    }

    const data = await readFile(filePath);
    ctx.status = 200;
    ctx.type = CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    ctx.set('Cache-Control', cacheControlFor(filePath));
    ctx.length = data.byteLength;
    ctx.body = data;
    return true;
  } catch {
    return false;
  }
}

function cacheControlFor(filePath: string): string {
  if (path.basename(filePath) === 'index.html') {
    return 'no-cache';
  }
  return filePath.includes(`${path.sep}assets${path.sep}`)
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600';
}

function queryValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
}

function parseLimit(value: unknown): number | undefined {
  const raw = queryValue(value);
  if (raw === undefined || raw.trim() === '') {
    return undefined;
  }
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ValidationError('limit must be a positive whole number');
  }
  return limit;
}

function jsonResponses(ctx: Context): void {
  if (ctx.body !== undefined && ctx.body !== null) {
    return;
  }
  if (ctx.status === 404) {
    const payload: ApiError = { error: 'Not found' };
    ctx.status = 404;
    ctx.body = payload;
    return;
  }
  if (ctx.status === 405 && ctx.path.startsWith('/api')) {
    const payload: ApiError = { error: 'Method not allowed' };
    ctx.status = 405;
    ctx.body = payload;
  }
}
