import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import Hapi from '@hapi/hapi';
import Inert from '@hapi/inert';
import { registerRoutes } from './routes.js';
import { LedgerStore } from './store.js';

const DEFAULT_PORT = 4173;
const HOST = '0.0.0.0';

function resolvePort(): number {
  const raw = process.env.PORT;
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_PORT;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return DEFAULT_PORT;
  }

  return parsed;
}

/**
 * The frontend build lives in <project-root>/dist. Walk up from this module so
 * the path is correct both when running from source (server/index.ts) and from
 * the compiled output (dist-server/server/index.js).
 */
function resolveDistDir(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));

  for (;;) {
    if (fs.existsSync(path.join(current, 'package.json'))) {
      return path.join(current, 'dist');
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(process.cwd(), 'dist');
    }

    current = parent;
  }
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Normalizes a URL path into a safe relative path, or null when suspicious. */
function safeRelativePath(raw: string): string | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const normalized = decoded.replace(/\\/g, '/');
  if (normalized.split('/').some((segment) => segment === '..')) {
    return null;
  }

  return normalized.replace(/^\/+/, '');
}

function registerStatic(server: Hapi.Server): void {
  const distDir = resolveDistDir();
  const indexFile = path.join(distDir, 'index.html');

  server.route({
    method: 'GET',
    path: '/{param*}',
    handler: (request, h) => {
      const notFound = (): Hapi.ResponseObject =>
        h
          .response({
            statusCode: 404,
            error: 'Not Found',
            message: `Route GET ${request.path} not found`,
          })
          .code(404);

      if (request.path === '/api' || request.path.startsWith('/api/')) {
        return notFound();
      }

      const wildcard = request.params.param;
      const relative = safeRelativePath(typeof wildcard === 'string' ? wildcard : '');
      if (relative === null) {
        return notFound();
      }

      const candidate = path.resolve(distDir, relative);
      if (!isInside(distDir, candidate)) {
        return notFound();
      }

      if (isFile(candidate)) {
        return h.file(candidate, { confine: distDir });
      }

      if (!isFile(indexFile)) {
        return h
          .response({
            statusCode: 404,
            error: 'Not Found',
            message: 'Frontend assets are not built yet. Run "npm run build" and try again.',
          })
          .code(404);
      }

      return h.file(indexFile, { confine: distDir });
    },
  });
}

export async function createServer(store: LedgerStore = new LedgerStore()): Promise<Hapi.Server> {
  const server = Hapi.server({
    host: HOST,
    port: resolvePort(),
    routes: {
      cors: true,
    },
  });

  await server.register(Inert);
  registerRoutes(server, store);
  registerStatic(server);

  return server;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }

  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  const server = await createServer();
  await server.start();

  const { uri } = server.info;
  console.log(`Signal Ledger API listening on ${uri}`);
  console.log(`Health check: ${uri}/api/health`);

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void server.stop({ timeout: 2000 }).then(() => {
        process.exit(0);
      });
    });
  }
}

if (invokedDirectly()) {
  start().catch((error: unknown) => {
    console.error('Failed to start the Signal Ledger API:', error);
    process.exitCode = 1;
  });
}
