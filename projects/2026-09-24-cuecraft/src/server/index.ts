import path from 'node:path';
import type { Server } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import type { Express, Request, Response } from 'express';
import type { ApiErrorResponse } from '../shared/types.js';
import { createApp } from './app.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(currentDir, '../../dist');

function resolvePort(): number {
  const parsed = Number.parseInt(process.env.PORT ?? '', 10);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
    return parsed;
  }
  return 3000;
}

export function createServerApp(): Express {
  const app = createApp();

  app.use(express.static(distDir));

  app.use((request: Request, res: Response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const body: ApiErrorResponse = {
        error: 'Not found',
        details: ['No route matches this request.'],
      };
      res.status(404).json(body);
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'), (error) => {
      if (error && !res.headersSent) {
        const body: ApiErrorResponse = {
          error: 'Site is not built',
          details: ['The dist directory has no index.html yet. Run the frontend build first.'],
        };
        res.status(404).json(body);
      }
    });
  });

  return app;
}

export function startServer(port: number = resolvePort()): Server {
  const server = createServerApp().listen(port, () => {
    const address = server.address();
    const activePort = typeof address === 'object' && address !== null ? address.port : port;
    console.log(`Cuecraft listening on http://localhost:${activePort}`);
  });
  return server;
}

const isTestRuntime = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint || !isTestRuntime) {
  startServer();
}
