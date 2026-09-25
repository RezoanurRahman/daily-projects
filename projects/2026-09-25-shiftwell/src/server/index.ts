import { existsSync, statSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { createStore, StoreError, type ShiftwellStore } from "./store.js";
import { isShiftStatus, SHIFT_STATUSES, type ShiftFilter } from "./types.js";

export interface BuildAppOptions {
  /** Injectable store, mainly so tests can hold their own workspace. */
  store?: ShiftwellStore;
  logger?: boolean;
  /** Directory holding the built Vite client. Defaults to `<cwd>/dist`. */
  distDir?: string;
}

/**
 * Builds the Shiftwell API: JSON routes first, then the built client and a
 * trailing wildcard fallback for client-side routes.
 */
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const store = options.store ?? createStore();
  const distDir = options.distDir ?? path.resolve(process.cwd(), "dist");
  const distExists = existsSync(distDir);
  const hasClient = distExists && existsSync(path.join(distDir, "index.html"));
  const app = Fastify({ logger: options.logger ?? false });

  if (distExists) {
    // `wildcard: false` keeps the plugin from claiming `/*`, so API 404s and
    // the SPA fallback below stay under our control.
    void app.register(fastifyStatic, {
      root: distDir,
      wildcard: false,
      index: false,
      decorateReply: true,
    });
  }

  app.get("/api/health", () => ({ status: "ok", service: "shiftwell" }));

  app.get("/api/summary", () => store.getSummary());

  app.get("/api/shifts", (request, reply) => {
    const query = asRecord(request.query);
    const rawStatus = query["status"];
    const status = typeof rawStatus === "string" ? rawStatus : "all";
    if (status !== "all" && !isShiftStatus(status)) {
      return reply.code(400).send({
        error: `status must be one of all, ${SHIFT_STATUSES.join(", ")}.`,
      });
    }

    const filter: ShiftFilter = { status };
    if (typeof query["search"] === "string") {
      filter.search = query["search"];
    }
    return { shifts: store.listShifts(filter) };
  });

  app.get("/api/shifts/:id", (request, reply) => {
    const { id } = request.params as { id: string };
    const shift = store.getShift(id);
    if (!shift) {
      return reply.code(404).send({ error: `Shift ${id} was not found.` });
    }
    return { shift };
  });

  app.post("/api/shifts", (request, reply) => {
    const shift = store.createShift(asRecord(request.body));
    return reply.code(201).send({ shift });
  });

  app.patch("/api/shifts/:id", (request) => {
    const { id } = request.params as { id: string };
    const { status } = asRecord(request.body);
    return { shift: store.updateShiftStatus(id, status) };
  });

  app.post("/api/shifts/:id/assignments", (request, reply) => {
    const { id } = request.params as { id: string };
    const { volunteerId } = asRecord(request.body);
    const shift = store.assignVolunteer(
      id,
      readRequiredText(volunteerId, "volunteerId"),
    );
    return reply.code(201).send({ shift });
  });

  app.delete("/api/shifts/:id/assignments/:volunteerId", (request) => {
    const { id, volunteerId } = request.params as {
      id: string;
      volunteerId: string;
    };
    return { shift: store.removeAssignment(id, volunteerId) };
  });

  app.post("/api/shifts/:id/assignments/:volunteerId/checkin", (request) => {
    const { id, volunteerId } = request.params as {
      id: string;
      volunteerId: string;
    };
    const { checkedIn } = asRecord(request.body);
    return {
      shift: store.checkInAssignment(
        id,
        volunteerId,
        typeof checkedIn === "boolean" ? checkedIn : true,
      ),
    };
  });

  app.get("/api/volunteers", () => ({ volunteers: store.listVolunteers() }));

  app.get("/api/activity", () => ({ activity: store.listActivity() }));

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      error: `Route ${request.method} ${request.url} was not found.`,
    }),
  );

  // Client delivery last: `/` and then a wildcard fallback for SPA deep links.
  app.get("/", (_request, reply) => {
    if (hasClient) {
      return reply.sendFile("index.html");
    }
    return reply.send(rootPayload(distExists));
  });

  app.get("/*", (request, reply) => {
    if (isApiPath(request.url)) {
      return reply.code(404).send({
        error: `Route ${request.method} ${request.url} was not found.`,
      });
    }
    if (!hasClient) {
      return reply.code(404).send({
        error: distExists
          ? "Client build is missing an index.html entry point."
          : "Shiftwell API is running, but no client build was found in dist/.",
      });
    }
    const relative = resolveClientPath(request.url);
    if (relative && isClientFile(distDir, relative)) {
      return reply.sendFile(relative);
    }
    return reply.sendFile("index.html");
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof StoreError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    const statusCode =
      typeof error.statusCode === "number" ? error.statusCode : 500;
    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({ error: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "Unexpected server error." });
  });

  return app;
}

/** Port used by `start()`, falling back to 3000 when PORT is unset or invalid. */
export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env["PORT"]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 3000;
}

export interface StartOptions {
  port?: number;
  host?: string;
  distDir?: string;
}

export async function start(
  options: StartOptions = {},
): Promise<FastifyInstance> {
  const app = buildApp(
    options.distDir === undefined
      ? { logger: true }
      : { logger: true, distDir: options.distDir },
  );
  const port = options.port ?? resolvePort();
  const host = options.host ?? "0.0.0.0";
  await app.listen({ port, host });

  const shutdown = (signal: NodeJS.Signals): void => {
    void (async () => {
      app.log.info(`Received ${signal}, closing Shiftwell Server...`);
      await app.close();
      process.exit(0);
    })();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  return app;
}

function rootPayload(distExists: boolean): Record<string, unknown> {
  return {
    status: "ok",
    service: "shiftwell",
    message: distExists
      ? "Client build found, but it is missing index.html."
      : "Shiftwell API is running. Run `npm run build` to serve the client from dist/.",
    endpoints: {
      health: "/api/health",
      summary: "/api/summary",
      shifts: "/api/shifts",
      volunteers: "/api/volunteers",
      activity: "/api/activity",
    },
  };
}

/** Maps a request URL to a safe path relative to the client build directory. */
function resolveClientPath(url: string): string | null {
  const queryIndex = url.indexOf("?");
  const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, "");
  if (relative === "" || relative.includes("..")) {
    return null;
  }
  return relative;
}

function isApiPath(url: string): boolean {
  const queryIndex = url.indexOf("?");
  const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);
  return rawPath === "/api" || rawPath.startsWith("/api/");
}

function isClientFile(distDir: string, relative: string): boolean {
  try {
    return statSync(path.join(distDir, relative)).isFile();
  } catch {
    return false;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function readRequiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new StoreError(400, `${field} is required.`);
  }
  return value.trim();
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  // This package builds to CommonJS, so `import.meta.url` is unavailable and
  // `__filename` is the equivalent of the current module's file URL.
  return path.resolve(entry) === __filename;
}

if (isDirectRun()) {
  start().catch((error: unknown) => {
    console.error("Shiftwell failed to start:", error);
    process.exitCode = 1;
  });
}
