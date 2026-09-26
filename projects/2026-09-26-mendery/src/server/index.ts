/**
 * Mendery production server.
 *
 * `/api/*` requests are handed to the h3 app from {@link createApi}; everything
 * else is served from the Vite build in `dist/`, with an index.html fallback
 * for client-side routes. The module never opens a port on import - only
 * `npm start` (or an explicit `startServer()` call) listens.
 */

import { readFile, stat } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { toNodeListener } from "h3";

import { createApi } from "./api";
import { createRepairStore, type RepairStore } from "./store";

const DEFAULT_PORT = 4173;
const DIST_DIR = resolve(fileURLToPath(new URL("../../dist", import.meta.url)));

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
};

export interface MenderyServer extends Server {
  /** The port the server actually bound, useful when starting on port 0. */
  readonly port: number;
  /** The local address of the running server, for example `http://127.0.0.1:4173`. */
  readonly url: string;
  /** Stops the server and releases the port. */
  stop(): Promise<void>;
}

export function createHttpServer(store?: RepairStore): Server {
  const repairStore = store ?? createRepairStore();
  const apiListener = toNodeListener(createApi(repairStore));

  return createServer((request, response) => {
    const method = (request.method ?? "GET").toUpperCase();

    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      sendText(response, 400, "Bad Request", "The request URL is malformed.");
      return;
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      void apiListener(request, response);
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendText(
        response,
        405,
        "Method Not Allowed",
        "Only GET and HEAD requests are served static files.",
      );
      return;
    }

    void serveStatic(response, pathname, method === "HEAD").catch(
      (error: unknown) => {
        console.error("[server] Failed to serve a static file:", error);
        if (response.headersSent) response.destroy();
        else {
          sendText(
            response,
            500,
            "Internal Server Error",
            "The requested file could not be read.",
          );
        }
      },
    );
  });
}

export async function startServer(
  port: number = defaultPort(),
  store?: RepairStore,
): Promise<MenderyServer> {
  const server = createHttpServer(store);
  await listen(server, port);

  const address = server.address();
  const boundPort =
    typeof address === "object" && address !== null ? address.port : port;
  const url = `http://127.0.0.1:${boundPort}`;

  Object.assign(server, {
    port: boundPort,
    url,
    stop: () => stopServer(server),
  });

  console.log(`Mendery listening on ${url} (health: ${url}/api/health)`);

  return server as MenderyServer;
}

function defaultPort(): number {
  const parsed = Number(process.env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      rejectPromise(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolvePromise();
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port);
  });
}

function stopServer(server: Server): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    if (!server.listening) {
      resolvePromise();
      return;
    }
    server.close((error) => (error ? rejectPromise(error) : resolvePromise()));
    server.closeAllConnections();
  });
}

async function serveStatic(
  response: ServerResponse,
  pathname: string,
  headOnly: boolean,
): Promise<void> {
  const decoded = decodePath(pathname);
  if (decoded === null) {
    sendText(response, 404, "Not Found", "Not found.");
    return;
  }

  const normalized = decoded.replace(/\\/g, "/");
  const relative = normalized.replace(/^\/+/, "");
  const looksLikeFile = extname(normalized).length > 0;

  if (relative.length > 0) {
    const candidate = resolve(DIST_DIR, relative);
    if (isInsideDist(candidate)) {
      const sent = await sendFileIfExists(response, candidate, headOnly);
      if (sent) return;
    }
  }

  if (looksLikeFile) {
    sendText(response, 404, "Not Found", "Not found.");
    return;
  }

  const fallback = resolve(DIST_DIR, "index.html");
  if (await sendFileIfExists(response, fallback, headOnly)) return;

  sendText(
    response,
    404,
    "Not Found",
    "Mendery has no built frontend yet. Run `npm run build` first.",
  );
}

async function sendFileIfExists(
  response: ServerResponse,
  filePath: string,
  headOnly: boolean,
): Promise<boolean> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(filePath);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;

  const body = await readFile(filePath);
  response.writeHead(200, {
    "Content-Type":
      MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": String(body.byteLength),
    "Cache-Control": cacheControlFor(filePath),
    "X-Content-Type-Options": "nosniff",
  });

  if (headOnly) response.end();
  else response.end(body);
  return true;
}

function cacheControlFor(filePath: string): string {
  const assetDir = resolve(DIST_DIR, "assets") + sep;
  return filePath.startsWith(assetDir)
    ? "public, max-age=31536000, immutable"
    : "no-cache";
}

function isInsideDist(target: string): boolean {
  return target === DIST_DIR || target.startsWith(DIST_DIR + sep);
}

function decodePath(pathname: string): string | null {
  try {
    const decoded = decodeURIComponent(pathname);
    return decoded.includes("\0") ? null : decoded;
  } catch {
    return null;
  }
}

function sendText(
  response: ServerResponse,
  statusCode: number,
  statusMessage: string,
  message: string,
): void {
  const body = `${statusMessage}: ${message}\n`;
  response.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  resolve(invokedPath) === fileURLToPath(import.meta.url)
) {
  startServer().catch((error: unknown) => {
    console.error("[server] Mendery failed to start:", error);
    process.exitCode = 1;
  });
}
