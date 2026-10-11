/**
 * Inkline Koa application factory.
 *
 * `createApp()` wires the HTTP boundary together:
 *
 * 1. consistent error handling for every route (JSON envelope),
 * 2. `koa-bodyparser` with a deliberately small JSON body limit,
 * 3. the JSON API router (`/api/*`),
 * 4. static serving of the Vite build (`dist/client`) plus an SPA fallback,
 *    which never shadows `/api/*`.
 */
import fs from 'node:fs';
import path from 'node:path';

import Koa, { type Context, type Next } from 'koa';
import bodyParser from 'koa-bodyparser';
import serve from 'koa-static';

import { createDatabase, type InklineDatabase } from './database.js';
import { ApiError, createRouter, normalizeError } from './routes.js';

/** Maximum accepted JSON payload (small on purpose: API payloads are tiny). */
export const JSON_BODY_LIMIT = '32kb';

export interface CreateAppOptions {
  /**
   * Explicit directory that contains the built client (`index.html` + assets).
   * Defaults to `INKLINE_CLIENT_DIR` or `<cwd>/dist/client` when that build
   * actually exists.
   */
  clientDir?: string;
}

/** Returns the first candidate client directory that contains `index.html`. */
export function resolveClientDir(explicit?: string): string | null {
  const candidates = [
    explicit,
    process.env.INKLINE_CLIENT_DIR,
    path.resolve(process.cwd(), 'dist/client'),
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate.length === 0) {
      continue;
    }
    const directory = path.resolve(candidate);
    if (fs.existsSync(path.join(directory, 'index.html'))) {
      return directory;
    }
  }
  return null;
}

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

/** Mounts the built client; `/api/*` requests always fall through to the API. */
function mountClient(app: Koa, clientDir: string): void {
  const serveClient = serve(clientDir, { index: 'index.html', hidden: false });
  app.use(async (ctx, next) => {
    if (isApiPath(ctx.path)) {
      await next();
      return;
    }
    await serveClient(ctx, next);
  });
}

/** Serves `index.html` for client-side routes (`GET /schedule`, ...). */
function serveSpaFallback(ctx: Context, clientDir: string): void {
  ctx.status = 200;
  ctx.type = 'html';
  ctx.set('Cache-Control', 'no-cache');
  ctx.body = fs.createReadStream(path.join(clientDir, 'index.html'));
}

/**
 * Terminal handler for every response the router and static middleware left
 * behind: unmatched routes become the JSON error envelope (or the SPA shell for
 * browser navigations), and `router.allowedMethods()` (mounted last) upgrades
 * known paths with unsupported verbs to a `405` before this runs.
 */
function createFinalizer(clientDir: string | null) {
  return async (ctx: Context, next: Next): Promise<void> => {
    await next();
    const responsePending = ctx.body === undefined || ctx.body === null;
    if (!responsePending) {
      return;
    }
    const isNavigation = ctx.method === 'GET' || ctx.method === 'HEAD';
    if (ctx.status === 404 && isNavigation && clientDir !== null && !isApiPath(ctx.path)) {
      serveSpaFallback(ctx, clientDir);
      return;
    }
    if (ctx.status < 400) {
      return;
    }
    const noun = isApiPath(ctx.path) ? 'API route' : 'route';
    const status = ctx.status;
    ctx.status = status;
    if (status === 404) {
      ctx.body = {
        ok: false,
        error: { code: 'NOT_FOUND', message: `No ${noun} matches ${ctx.method} ${ctx.path}` },
      };
      return;
    }
    if (status === 405) {
      ctx.body = {
        ok: false,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: `${ctx.method} is not supported for ${ctx.path}`,
        },
      };
      return;
    }
    if (status >= 500) {
      ctx.body = {
        ok: false,
        error: { code: 'DATABASE_ERROR', message: 'Unexpected server error' },
      };
      return;
    }
    ctx.body = {
      ok: false,
      error: { code: 'INVALID_INPUT', message: `Request failed with status ${status}` },
    };
  };
}

/**
 * Builds a Koa application bound to `database`. When omitted (for example in a
 * quick script) a default connection to `.data/inkline.sqlite` is opened.
 */
export function createApp(
  database: InklineDatabase = createDatabase(),
  options: CreateAppOptions = {},
): Koa {
  const app = new Koa();
  app.proxy = true;

  app.on('error', (error: unknown) => {
    const apiError = normalizeError(error);
    if (apiError.status >= 500) {
      console.error('[inkline] unhandled server error:', error);
    }
  });

  // 1. Error boundary: any thrown ApiError / DomainError / parser error is
  //    converted into a stable JSON envelope.
  app.use(async (ctx, next) => {
    try {
      await next();
    } catch (error: unknown) {
      const apiError = normalizeError(error);
      if (apiError.status >= 500) {
        console.error(`[inkline] ${ctx.method} ${ctx.path} failed:`, error);
      }
      ctx.status = apiError.status;
      ctx.set('Content-Type', 'application/json; charset=utf-8');
      ctx.body = { ok: false, error: apiError.toBody() };
    }
  });

  // 2. JSON body parsing with a small limit.
  app.use(
    bodyParser({
      enableTypes: ['json'],
      jsonLimit: JSON_BODY_LIMIT,
    }),
  );

  // 3. The JSON API.
  const router = createRouter(database);
  app.use(router.routes());

  // 4. Built client (production).
  const clientDir = resolveClientDir(options.clientDir);
  if (clientDir !== null) {
    mountClient(app, clientDir);
  }

  // 5. Terminal responses: SPA fallback + JSON envelopes.
  app.use(createFinalizer(clientDir));

  // 6. 405/OPTIONS handling runs last so pending responses are upgraded with a
  //    proper `Allow` header before step 5 turns them into the envelope.
  app.use(router.allowedMethods());

  return app;
}

export { ApiError };
