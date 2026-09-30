/**
 * Rallyboard's Node HTTP API.
 *
 * The request handler is exported on its own so it can be driven directly from
 * tests and tooling; the listening server is only started when this module is
 * the process entrypoint.
 */

import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RallyboardStore, StoreError } from './store';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const MAX_BODY_BYTES = 1_000_000;

const CORS_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
  'Access-Control-Max-Age': '600',
};

const CONTENT_TYPES: Readonly<Record<string, string>> = {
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

export interface RequestHandlerOptions {
  /** Directory holding the built Vite frontend. Defaults to `<project>/dist`. */
  distDir?: string;
}

export type RequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export interface StartServerOptions {
  port?: number;
  host?: string;
  store?: RallyboardStore;
  distDir?: string;
}

/* --------------------------------- handler -------------------------------- */

/**
 * Build the HTTP handler. A fresh seeded store is created when none is given,
 * so the API can also be exercised from tests without starting a listener.
 */
export function createRequestHandler(
  store: RallyboardStore = new RallyboardStore(),
  options: RequestHandlerOptions = {},
): RequestHandler {
  const distDir = options.distDir ?? defaultDistDir();
  return async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      if (method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }
      const url = new URL(req.url ?? '/', `http://${DEFAULT_HOST}`);
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await handleApiRequest(req, res, method, url.pathname, store);
        return;
      }
      await handleStaticRequest(res, method, url.pathname, distDir);
    } catch (error) {
      if (error instanceof StoreError) {
        sendApiError(res, error.status, error.message, error.details);
        return;
      }
      console.error('Rallyboard failed to handle a request:', error);
      sendApiError(res, 500, 'The board hit an unexpected error while handling that request.');
    }
  };
}

/* ----------------------------------- api ---------------------------------- */

async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  store: RallyboardStore,
): Promise<void> {
  if (pathname === '/api/health') {
    if (method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }
    sendJson(res, 200, { status: 'ok', service: 'rallyboard' });
    return;
  }

  if (pathname === '/api/dashboard') {
    if (method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }
    sendJson(res, 200, store.getDashboard());
    return;
  }

  if (pathname === '/api/activity') {
    if (method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }
    sendJson(res, 200, { activity: store.getActivity() });
    return;
  }

  if (pathname === '/api/events') {
    if (method === 'GET') {
      sendJson(res, 200, { events: store.listEvents() });
      return;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      sendJson(res, 201, store.createEvent(body));
      return;
    }
    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  const segments = pathname.split('/').filter((segment) => segment.length > 0);

  if (segments[0] === 'api' && segments[1] === 'events' && segments.length >= 3) {
    const eventId = decodePathSegment(segments[2] ?? '');

    if (segments.length === 3) {
      if (method !== 'GET') {
        sendMethodNotAllowed(res, ['GET']);
        return;
      }
      const detail = store.getEventDetail(eventId);
      if (!detail) {
        sendApiError(res, 404, `No event matches "${eventId}".`);
        return;
      }
      sendJson(res, 200, detail);
      return;
    }

    if (segments.length === 4 && segments[3] === 'participants') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST']);
        return;
      }
      const body = await readJsonBody(req);
      sendJson(res, 201, store.addParticipant(eventId, body));
      return;
    }

    if (segments.length === 4 && segments[3] === 'matches') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST']);
        return;
      }
      const body = await readJsonBody(req);
      sendJson(res, 201, store.createMatch(eventId, body));
      return;
    }
  }

  if (segments[0] === 'api' && segments[1] === 'matches' && segments.length === 3) {
    if (method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }
    const matchId = decodePathSegment(segments[2] ?? '');
    const body = await readJsonBody(req);
    sendJson(res, 200, store.updateMatch(matchId, body));
    return;
  }

  sendApiError(res, 404, `No API route matches ${method} ${pathname}.`);
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new StoreError('The request path contains invalid characters.', 400);
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: string[] = [];
  let size = 0;
  req.setEncoding('utf8');
  for await (const chunk of req as AsyncIterable<string>) {
    size += Buffer.byteLength(chunk);
    if (size > MAX_BODY_BYTES) {
      throw new StoreError('The request body is too large.', 413);
    }
    chunks.push(chunk);
  }
  const raw = chunks.join('').trim();
  if (raw.length === 0) {
    throw new StoreError('A JSON request body is required.');
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new StoreError('The request body is not valid JSON.');
  }
}

/* --------------------------------- static --------------------------------- */

async function handleStaticRequest(
  res: ServerResponse,
  method: string,
  pathname: string,
  distDir: string,
): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') {
    sendText(res, 405, 'Only GET and HEAD are supported for static files.');
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    await sendStaticFile(res, join(distDir, 'index.html'), method, true);
    return;
  }

  const target = resolveStaticPath(distDir, pathname);
  if (target === null) {
    sendText(res, 400, 'That static path is not valid.');
    return;
  }
  await sendStaticFile(res, target, method, false);
}

/**
 * Map a request path onto a file inside `distDir`, refusing anything that
 * escapes the directory (including percent-encoded traversal attempts).
 */
export function resolveStaticPath(distDir: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) {
    return null;
  }
  const segments = decoded
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');
  if (segments.length === 0 || segments.some((segment) => segment === '..')) {
    return null;
  }
  const base = resolve(distDir);
  const target = resolve(base, ...segments);
  if (target !== base && !target.startsWith(base + sep)) {
    return null;
  }
  return target;
}

async function sendStaticFile(
  res: ServerResponse,
  filePath: string,
  method: string,
  isIndex: boolean,
): Promise<void> {
  try {
    const body = await readFile(filePath);
    const contentType =
      CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': contentType,
      'Content-Length': body.byteLength,
      'Cache-Control': isIndex ? 'no-store' : 'public, max-age=3600',
    });
    res.end(method === 'HEAD' ? undefined : body);
  } catch {
    if (isIndex) {
      sendMissingUi(res);
      return;
    }
    sendText(res, 404, 'That file is not in the build output.');
  }
}

function sendMissingUi(res: ServerResponse): void {
  const body = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Rallyboard is not built yet</title>
  </head>
  <body>
    <h1>Rallyboard is not built yet</h1>
    <p>Run <code>npm run build</code> to generate <code>dist/index.html</code>, then reload.</p>
    <p>
      The JSON API works without a frontend build: try <a href="/api/health">/api/health</a> or
      <a href="/api/dashboard">/api/dashboard</a>.
    </p>
  </body>
</html>
`;
  res.writeHead(404, {
    ...CORS_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* -------------------------------- responses -------------------------------- */

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...CORS_HEADERS,
    ...extraHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendApiError(
  res: ServerResponse,
  status: number,
  message: string,
  details?: string,
): void {
  sendJson(res, status, details === undefined ? { error: message } : { error: message, details });
}

function sendMethodNotAllowed(res: ServerResponse, allowed: readonly string[]): void {
  sendJson(
    res,
    405,
    { error: `That method is not supported here. Try ${allowed.join(' or ')}.` },
    { Allow: allowed.join(', ') },
  );
}

function sendText(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(message),
    'Cache-Control': 'no-store',
  });
  res.end(message);
}

/* --------------------------------- runtime --------------------------------- */

function defaultDistDir(): string {
  return resolve(fileURLToPath(new URL('..', import.meta.url)), 'dist');
}

function readPort(value: string | undefined): number {
  if (value === undefined || value.trim().length === 0) {
    return DEFAULT_PORT;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65_536 ? parsed : DEFAULT_PORT;
}

/** Start the API and static file server. Also used by scripts that embed Rallyboard. */
export function startServer(options: StartServerOptions = {}): Server {
  const store = options.store ?? new RallyboardStore();
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? readPort(process.env.PORT);
  const server = createServer(createRequestHandler(store, { distDir: options.distDir }));

  server.on('error', (error: Error) => {
    console.error(`Rallyboard could not start on http://${host}:${port}: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    const address = server.address();
    const activePort = typeof address === 'object' && address !== null ? address.port : port;
    console.log(`Rallyboard is listening on http://${host}:${activePort}`);
    console.log(`Health probe: http://${host}:${activePort}/api/health`);
  });

  return server;
}

const invokedPath = process.argv[1];
const isEntrypoint =
  invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href;

if (isEntrypoint) {
  startServer();
}
