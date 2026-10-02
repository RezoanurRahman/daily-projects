import { existsSync, realpathSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Polka } from 'polka';
import sirv from 'sirv';
import { createApp } from './app.js';
import { MealStore } from './store.js';

const DEFAULT_PORT = 4173;
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

export interface RunningServer {
  app: Polka;
  server: http.Server;
  port: number;
}

function resolvePort(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return DEFAULT_PORT;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : DEFAULT_PORT;
}

export function resolveClientDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'dist/client'),
    path.resolve(MODULE_DIR, '../dist/client'),
    path.resolve(MODULE_DIR, '../../dist/client'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function startServer(store: MealStore = new MealStore()): RunningServer {
  const app = createApp(store);
  const clientDir = resolveClientDir();

  if (clientDir) {
    app.use(sirv(clientDir, { single: true, dev: process.env.NODE_ENV !== 'production' }));
  }

  const port = resolvePort(process.env.PORT);
  const server = http.createServer();
  server.on('request', app.handler);
  server.listen(port, () => {
    console.log(`[batchday] API listening on http://localhost:${port}`);
    if (clientDir) {
      console.log(`[batchday] serving client from ${clientDir}`);
    }
  });

  return { app, server, port };
}

export function isDirectRun(entry: string | undefined = process.argv[1]): boolean {
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  startServer();
}
