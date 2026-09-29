import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import Koa from "koa";
import type { Context } from "koa";
import bodyParser from "koa-bodyparser";
import serve from "koa-static";
import { ApiError, createRouter } from "./routes.js";
import { WaypointStore } from "./store.js";

export const DEFAULT_PORT = 4173;

const DIST_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "dist",
);

interface ErrorWithStatus extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  headers?: Record<string, string>;
}

function statusFor(error: unknown): number {
  if (error instanceof ApiError) {
    return error.status;
  }
  if (error && typeof error === "object") {
    const candidate = error as ErrorWithStatus;
    if (typeof candidate.status === "number" && candidate.status >= 400) {
      return candidate.status;
    }
    if (
      typeof candidate.statusCode === "number" &&
      candidate.statusCode >= 400
    ) {
      return candidate.statusCode;
    }
  }
  return 500;
}

function messageFor(error: unknown, status: number): string {
  if (status >= 500) {
    return "Internal Server Error";
  }
  if (error && typeof error === "object") {
    const candidate = error as ErrorWithStatus;
    if (
      candidate.type === "entity.parse.failed" ||
      (status === 400 && error instanceof SyntaxError)
    ) {
      return "Request body must be valid JSON";
    }
    if (typeof candidate.message === "string" && candidate.message.length > 0) {
      return candidate.message;
    }
  }
  return "Request failed";
}

function headersFor(error: unknown): Record<string, string> | undefined {
  if (error && typeof error === "object") {
    return (error as ErrorWithStatus).headers;
  }
  return undefined;
}

async function sendAppShell(ctx: Context): Promise<void> {
  try {
    const html = await readFile(path.join(DIST_DIR, "index.html"), "utf8");
    ctx.type = "html";
    ctx.body = html;
  } catch {
    ctx.status = 404;
    ctx.body = {
      error: "Not found",
      message:
        'The frontend build is missing. Run "npm run build" to create dist/.',
    };
  }
}

/**
 * Builds the Koa application: JSON error handling, body parsing, the /api
 * router, static assets from dist/, and an SPA fallback for non-API GETs.
 *
 * @param store Optional store instance; tests can pass their own.
 */
export function createApp(store: WaypointStore = new WaypointStore()): Koa {
  const app = new Koa();

  app.use(async (ctx, next) => {
    try {
      await next();
      if (!ctx.body && (ctx.status === 405 || ctx.status === 501)) {
        ctx.body = { error: ctx.message, message: ctx.message };
      }
    } catch (error) {
      const status = statusFor(error);
      const message = messageFor(error, status);
      ctx.status = status;
      ctx.body = { error: message, message };
      const headers = headersFor(error);
      if (headers) {
        for (const [name, value] of Object.entries(headers)) {
          ctx.set(name, value);
        }
      }
      if (status >= 500) {
        ctx.app.emit("error", error, ctx);
      }
    }
  });

  app.use(bodyParser({ enableTypes: ["json"], jsonLimit: "1mb" }));

  const router = createRouter(store);
  app.use(router.routes());
  app.use(router.allowedMethods());

  app.use(serve(DIST_DIR));

  app.use(async (ctx) => {
    if (ctx.path === "/api" || ctx.path.startsWith("/api/")) {
      ctx.status = 404;
      ctx.body = {
        error: "Not found",
        message: `No API route for ${ctx.method} ${ctx.path}`,
      };
      return;
    }
    if (ctx.method === "GET" || ctx.method === "HEAD") {
      await sendAppShell(ctx);
      return;
    }
    ctx.status = 404;
    ctx.body = {
      error: "Not found",
      message: `No route for ${ctx.method} ${ctx.path}`,
    };
  });

  return app;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const parsedPort = Number.parseInt(process.env.PORT ?? "", 10);
  const port = Number.isNaN(parsedPort) ? DEFAULT_PORT : parsedPort;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Waypoint is running at http://localhost:${port}`);
  });
}
