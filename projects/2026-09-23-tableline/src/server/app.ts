import { readFileSync, statSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import polka from "polka";
import { isDietaryPreference, isDinnerStatus, isRsvpStatus } from "../shared/types.js";
import type {
  CreateDinnerInput,
  CreateGuestInput,
  DietaryPreference,
  DinnerStatus,
  RsvpStatus,
  UpdateDinnerInput,
  UpdateGuestInput,
  UpdateTaskInput,
} from "../shared/types.js";
import { TablelineStore, type DinnerQuery } from "./storage.js";

/**
 * Polka HTTP API for Tableline.
 *
 * `createApp` builds the routes and `createServer` returns a plain
 * `node:http` server, so tests can listen on an ephemeral port without
 * touching the production entry point in index.ts.
 */

export type TablelineApp = ReturnType<typeof polka>;

export interface CreateAppOptions {
  storage?: TablelineStore;
  /**
   * Directory that holds the built client. `null` disables static serving,
   * which is what the API tests use.
   */
  clientDir?: string | null;
  static?: boolean;
}

type JsonRequest = IncomingMessage & { body?: unknown };
type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const MAX_BODY_BYTES = 1_000_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface DinnerDraft {
  title?: string;
  date?: string;
  time?: string;
  venue?: string;
  host?: string;
  theme?: string;
  status?: DinnerStatus;
  capacity?: number;
  notes?: string;
  menu?: string[];
}

interface GuestDraft {
  name?: string;
  email?: string;
  dietary?: DietaryPreference;
  dietaryNote?: string;
  rsvp?: RsvpStatus;
}

interface TaskDraft {
  label?: string;
  done?: boolean;
  dueDate?: string | null;
}

type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) {
    return;
  }
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", JSON_CONTENT_TYPE);
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function sendEmpty(res: ServerResponse, status: number): void {
  if (res.writableEnded) {
    return;
  }
  res.statusCode = status;
  res.end();
}

function sendPlainNotFound(res: ServerResponse): void {
  if (res.writableEnded) {
    return;
  }
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end("Not found");
}

function requestUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? "/", "http://localhost");
}

function routeParam(req: IncomingMessage, key: string): string {
  const params = (req as IncomingMessage & { params?: Record<string, string> }).params;
  return params?.[key] ?? "";
}

function requestBody(req: IncomingMessage): Record<string, unknown> {
  const body = (req as JsonRequest).body;
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  return {};
}

function isApiRequest(req: IncomingMessage): boolean {
  const pathname = requestUrl(req).pathname;
  return pathname === "/api" || pathname.startsWith("/api/");
}

function hasKey(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key);
}

function isPresent(source: Record<string, unknown>, key: string): boolean {
  return hasKey(source, key) && source[key] !== undefined && source[key] !== null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readCapacity(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.round(parsed);
    }
  }
  return null;
}

/** Menu lines arrive as a list; one semicolon or newline separated string is also accepted. */
function readMenu(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    if (value.some((item) => typeof item !== "string")) {
      return null;
    }
    return value.map((item) => item.trim()).filter((item) => item !== "");
  }
  if (typeof value === "string") {
    return value
      .split(/[\n;]+/)
      .map((item) => item.trim())
      .filter((item) => item !== "");
  }
  return null;
}

function validateDinner(raw: Record<string, unknown>, partial: boolean): Validation<DinnerDraft> {
  const draft: DinnerDraft = {};
  let touched = false;

  if (!partial || isPresent(raw, "title")) {
    const title = textOf(raw["title"]);
    if (title === "") {
      return fail("title is required");
    }
    if (title.length > 160) {
      return fail("title must be 160 characters or fewer");
    }
    draft.title = title;
    touched = true;
  }

  if (!partial || isPresent(raw, "date")) {
    const date = textOf(raw["date"]);
    if (date === "") {
      return fail("date is required");
    }
    if (!isValidDate(date)) {
      return fail("date must be an ISO date in YYYY-MM-DD form");
    }
    draft.date = date;
    touched = true;
  }

  if (!partial || isPresent(raw, "time")) {
    const time = textOf(raw["time"]);
    if (time === "") {
      return fail("time is required");
    }
    if (!TIME_PATTERN.test(time)) {
      return fail("time must use 24-hour HH:MM form");
    }
    draft.time = time;
    touched = true;
  }

  if (!partial || isPresent(raw, "venue")) {
    const venue = textOf(raw["venue"]);
    if (venue === "") {
      return fail("venue is required");
    }
    if (venue.length > 160) {
      return fail("venue must be 160 characters or fewer");
    }
    draft.venue = venue;
    touched = true;
  }

  if (!partial || isPresent(raw, "host")) {
    const host = textOf(raw["host"]);
    if (host === "") {
      return fail("host is required");
    }
    if (host.length > 120) {
      return fail("host must be 120 characters or fewer");
    }
    draft.host = host;
    touched = true;
  }

  if (!partial || isPresent(raw, "capacity")) {
    const capacity = readCapacity(raw["capacity"]);
    if (capacity === null) {
      return fail("capacity is required and must be a whole number");
    }
    if (capacity < 0) {
      return fail("capacity cannot be negative");
    }
    if (capacity > 500) {
      return fail("capacity must be 500 seats or fewer");
    }
    draft.capacity = capacity;
    touched = true;
  }

  if (isPresent(raw, "theme")) {
    const theme = textOf(raw["theme"]);
    if (theme.length > 160) {
      return fail("theme must be 160 characters or fewer");
    }
    draft.theme = theme;
    touched = true;
  }

  if (isPresent(raw, "notes")) {
    const notes = textOf(raw["notes"]);
    if (notes.length > 2000) {
      return fail("notes must be 2000 characters or fewer");
    }
    draft.notes = notes;
    touched = true;
  }

  if (isPresent(raw, "menu")) {
    const menu = readMenu(raw["menu"]);
    if (menu === null) {
      return fail("menu must be a list of menu items");
    }
    if (menu.length > 40) {
      return fail("menu must have 40 items or fewer");
    }
    if (menu.some((item) => item.length > 200)) {
      return fail("each menu item must be 200 characters or fewer");
    }
    draft.menu = menu;
    touched = true;
  }

  if (isPresent(raw, "status")) {
    const status = textOf(raw["status"]);
    if (!isDinnerStatus(status)) {
      return fail('status must be "planning", "confirmed", or "completed"');
    }
    draft.status = status;
    touched = true;
  }

  if (partial && !touched) {
    return fail("Provide at least one supported dinner field to update");
  }
  return { ok: true, value: draft };
}

function validateGuest(raw: Record<string, unknown>, partial: boolean): Validation<GuestDraft> {
  const draft: GuestDraft = {};
  let touched = false;

  if (!partial || isPresent(raw, "name")) {
    const name = textOf(raw["name"]);
    if (name === "") {
      return fail("name is required");
    }
    if (name.length > 120) {
      return fail("name must be 120 characters or fewer");
    }
    draft.name = name;
    touched = true;
  }

  if (isPresent(raw, "email")) {
    const email = textOf(raw["email"]);
    if (email !== "" && !EMAIL_PATTERN.test(email)) {
      return fail("email must be a valid email address");
    }
    draft.email = email;
    touched = true;
  }

  if (isPresent(raw, "rsvp")) {
    const rsvp = textOf(raw["rsvp"]) || "invited";
    if (!isRsvpStatus(rsvp)) {
      return fail('rsvp must be "invited", "confirmed", or "declined"');
    }
    draft.rsvp = rsvp;
    touched = true;
  }

  if (isPresent(raw, "dietary")) {
    const dietary = textOf(raw["dietary"]) || "none";
    if (!isDietaryPreference(dietary)) {
      return fail('dietary must be "none", "vegetarian", "vegan", "gluten-free", or "allergy"');
    }
    draft.dietary = dietary;
    touched = true;
  }

  if (isPresent(raw, "dietaryNote")) {
    const note = textOf(raw["dietaryNote"]);
    if (note.length > 400) {
      return fail("dietaryNote must be 400 characters or fewer");
    }
    draft.dietaryNote = note;
    touched = true;
  }

  if (partial && !touched) {
    return fail("Provide at least one supported guest field to update");
  }
  return { ok: true, value: draft };
}

function validateTask(raw: Record<string, unknown>): Validation<TaskDraft> {
  const draft: TaskDraft = {};
  let touched = false;

  if (isPresent(raw, "label")) {
    const label = textOf(raw["label"]);
    if (label === "") {
      return fail("label must not be empty");
    }
    if (label.length > 200) {
      return fail("label must be 200 characters or fewer");
    }
    draft.label = label;
    touched = true;
  }

  if (isPresent(raw, "done")) {
    const done = raw["done"];
    if (typeof done !== "boolean") {
      return fail("done must be a boolean");
    }
    draft.done = done;
    touched = true;
  }

  if (hasKey(raw, "dueDate")) {
    const value = raw["dueDate"];
    if (value === null) {
      draft.dueDate = null;
      touched = true;
    } else {
      const dueDate = textOf(value);
      if (dueDate !== "" && !isValidDate(dueDate)) {
        return fail("dueDate must be an ISO date in YYYY-MM-DD form or null");
      }
      draft.dueDate = dueDate;
      touched = true;
    }
  }

  if (!touched) {
    return fail("Provide at least one supported task field to update");
  }
  return { ok: true, value: draft };
}

/** Reads and parses the JSON request body, if one was sent. */
function readBody(
  req: IncomingMessage,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const finish = (result: { ok: true; value: unknown } | { ok: false; error: string }) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };

    req.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        finish({ ok: false, error: "Request body is too large" });
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (text === "") {
        finish({ ok: true, value: {} });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(text) as unknown });
      } catch {
        finish({ ok: false, error: "Request body must be valid JSON" });
      }
    });
    req.on("error", () => {
      finish({ ok: false, error: "Could not read the request body" });
    });
  });
}

function hasBody(req: IncomingMessage): boolean {
  const length = req.headers["content-length"];
  if (typeof length === "string" && Number(length) > 0) {
    return true;
  }
  return typeof req.headers["transfer-encoding"] === "string";
}

/** Wraps a handler so an unexpected throw becomes a JSON 500, not a hang. */
function guard(handler: Middleware): Middleware {
  return (req, res, next) => {
    try {
      const result: unknown = handler(req, res, next);
      if (result instanceof Promise) {
        result.catch(() => {
          sendJson(res, 500, { error: "Internal server error" });
        });
      }
    } catch {
      sendJson(res, 500, { error: "Internal server error" });
    }
  };
}

function contentTypeFor(file: string): string {
  const extension = path.extname(file).toLowerCase();
  switch (extension) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
    case ".map":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".ico":
      return "image/x-icon";
    case ".webp":
      return "image/webp";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

function sendFile(res: ServerResponse, file: string, headOnly: boolean): void {
  const body = readFileSync(file);
  res.statusCode = 200;
  res.setHeader("Content-Type", contentTypeFor(file));
  res.setHeader("Content-Length", body.byteLength);
  res.end(headOnly ? undefined : body);
}

/** Minimal static file server used only when sirv cannot be loaded. */
function createFallbackStatic(clientDir: string): Middleware {
  return (req, res, next) => {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      next();
      return;
    }
    const relative = decodeURIComponent(requestUrl(req).pathname).replace(/^\/+/, "");
    const indexFile = path.join(clientDir, "index.html");
    if (relative !== "") {
      const candidate = path.resolve(clientDir, relative);
      if (candidate.startsWith(clientDir) && isFile(candidate)) {
        sendFile(res, candidate, method === "HEAD");
        return;
      }
    }
    if (isFile(indexFile)) {
      sendFile(res, indexFile, method === "HEAD");
      return;
    }
    next();
  };
}

type SirvFactory = (dir: string, options?: Record<string, unknown>) => Middleware;

function tryLoadSirv(root: string): SirvFactory | null {
  try {
    const loaded: unknown = createRequire(root)("sirv");
    const factory =
      typeof loaded === "function"
        ? loaded
        : typeof (loaded as { default?: unknown }).default === "function"
          ? (loaded as { default: unknown }).default
          : null;
    return typeof factory === "function" ? (factory as SirvFactory) : null;
  } catch {
    return null;
  }
}

/** sirv is optional, so a missing or broken copy falls back to plain files. */
function loadSirv(): SirvFactory | null {
  const roots = [path.join(process.cwd(), "package.json")];
  const entry = process.argv[1];
  if (entry) {
    roots.unshift(path.resolve(entry));
  }
  for (const root of roots) {
    const factory = tryLoadSirv(root);
    if (factory) {
      return factory;
    }
  }
  return null;
}

function tryCreateSirv(factory: SirvFactory, clientDir: string): Middleware | null {
  try {
    return factory(clientDir, { single: true, dev: false });
  } catch {
    return null;
  }
}

function createStaticMiddleware(clientDir: string): Middleware {
  const sirvFactory = loadSirv();
  const sirvMiddleware = sirvFactory ? tryCreateSirv(sirvFactory, clientDir) : null;
  return sirvMiddleware ?? createFallbackStatic(clientDir);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function looksLikeClientDir(dir: string): boolean {
  return isFile(path.join(dir, "index.html"));
}

function defaultClientCandidates(): string[] {
  const candidates: string[] = [];
  const configured = process.env.TABLELINE_CLIENT_DIR;
  if (configured) {
    candidates.push(configured);
  }
  const entry = process.argv[1];
  if (entry) {
    const entryDir = path.dirname(path.resolve(entry));
    candidates.push(
      path.join(entryDir, "client"),
      path.join(entryDir, "..", "client"),
      path.join(entryDir, "..", "..", "dist", "client"),
      path.join(entryDir, "..", "..", "client"),
    );
  }
  candidates.push(path.join(process.cwd(), "dist", "client"), path.join(process.cwd(), "client"));
  return candidates;
}

/**
 * Finds the built client directory from the compiled server location, the
 * working directory, or `TABLELINE_CLIENT_DIR`. Returns null when nothing
 * usable exists, which is the normal case for tests and fresh checkouts.
 */
export function resolveClientDir(explicit?: string | null): string | null {
  if (explicit === null) {
    return null;
  }
  const candidates = explicit !== undefined ? [explicit] : defaultClientCandidates();
  for (const candidate of candidates) {
    const dir = path.resolve(candidate);
    if (looksLikeClientDir(dir)) {
      return dir;
    }
  }
  return null;
}

export function createApp(options: CreateAppOptions = {}): TablelineApp {
  const store = options.storage ?? new TablelineStore();
  const clientDir = options.static === false ? null : resolveClientDir(options.clientDir);
  const serveStatic = clientDir ? createStaticMiddleware(clientDir) : null;

  const onNoMatch = (req: IncomingMessage, res: ServerResponse): void => {
    if (isApiRequest(req)) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const method = (req.method ?? "GET").toUpperCase();
    if (serveStatic && (method === "GET" || method === "HEAD")) {
      let passed = false;
      serveStatic(req, res, () => {
        passed = true;
      });
      if (!passed) {
        return;
      }
    }
    sendPlainNotFound(res);
  };

  const app = polka({ onNoMatch });

  const cors: Middleware = (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if ((req.method ?? "").toUpperCase() === "OPTIONS") {
      sendEmpty(res, 204);
      return;
    }
    next();
  };

  const jsonBody: Middleware = (req, res, next) => {
    const method = (req.method ?? "GET").toUpperCase();
    if (method !== "POST" && method !== "PATCH" && method !== "PUT") {
      next();
      return;
    }
    if (!hasBody(req)) {
      (req as JsonRequest).body = {};
      next();
      return;
    }
    void readBody(req).then(
      (result) => {
        if (!result.ok) {
          sendJson(res, 400, { error: result.error });
          return;
        }
        (req as JsonRequest).body = result.value;
        next();
      },
      () => {
        sendJson(res, 400, { error: "Could not read the request body" });
      },
    );
  };

  const health: Middleware = (_req, res) => {
    sendJson(res, 200, {
      status: "ok",
      service: "tableline",
      timestamp: new Date().toISOString(),
    });
  };

  const dashboard: Middleware = (_req, res) => {
    sendJson(res, 200, { stats: store.getDashboardStats() });
  };

  const listDinners: Middleware = (req, res) => {
    const url = requestUrl(req);
    const statusParam = (url.searchParams.get("status") ?? "").trim().toLowerCase();
    const query: DinnerQuery = {};
    if (statusParam !== "" && statusParam !== "all") {
      if (!isDinnerStatus(statusParam)) {
        sendJson(res, 400, {
          error: 'status must be "planning", "confirmed", "completed", or "all"',
        });
        return;
      }
      query.status = statusParam;
    }
    const search = (url.searchParams.get("q") ?? url.searchParams.get("query") ?? "").trim();
    if (search !== "") {
      query.q = search;
    }
    sendJson(res, 200, { dinners: store.listDinners(query) });
  };

  const readDinner: Middleware = (req, res) => {
    const dinner = store.getDinner(routeParam(req, "id"));
    if (!dinner) {
      sendJson(res, 404, { error: "Dinner not found" });
      return;
    }
    sendJson(res, 200, { dinner });
  };

  const createDinner: Middleware = (req, res) => {
    const result = validateDinner(requestBody(req), false);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    const dinner = store.createDinner(result.value as CreateDinnerInput);
    sendJson(res, 201, { dinner });
  };

  const patchDinner: Middleware = (req, res) => {
    const id = routeParam(req, "id");
    const result = validateDinner(requestBody(req), true);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    const dinner = store.updateDinner(id, result.value as UpdateDinnerInput);
    if (!dinner) {
      sendJson(res, 404, { error: "Dinner not found" });
      return;
    }
    sendJson(res, 200, { dinner });
  };

  const addGuest: Middleware = (req, res) => {
    const result = validateGuest(requestBody(req), false);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    const change = store.addGuest(routeParam(req, "id"), result.value as CreateGuestInput);
    if (!change) {
      sendJson(res, 404, { error: "Dinner not found" });
      return;
    }
    sendJson(res, 201, { guest: change.guest, dinner: change.dinner });
  };

  const patchGuest: Middleware = (req, res) => {
    const result = validateGuest(requestBody(req), true);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    const dinnerId = routeParam(req, "id");
    const change = store.updateGuest(
      dinnerId,
      routeParam(req, "guestId"),
      result.value as UpdateGuestInput,
    );
    if (!change) {
      sendJson(res, 404, {
        error: store.getDinner(dinnerId) ? "Guest not found" : "Dinner not found",
      });
      return;
    }
    sendJson(res, 200, { guest: change.guest, dinner: change.dinner });
  };

  const patchTask: Middleware = (req, res) => {
    const result = validateTask(requestBody(req));
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    const dinnerId = routeParam(req, "id");
    const change = store.updateTask(
      dinnerId,
      routeParam(req, "taskId"),
      result.value as UpdateTaskInput,
    );
    if (!change) {
      sendJson(res, 404, {
        error: store.getDinner(dinnerId) ? "Task not found" : "Dinner not found",
      });
      return;
    }
    sendJson(res, 200, { task: change.task, dinner: change.dinner });
  };

  const listActivities: Middleware = (req, res) => {
    const url = requestUrl(req);
    const dinnerId = (url.searchParams.get("dinnerId") ?? "").trim();
    const requested = Number(url.searchParams.get("limit") ?? "");
    const limit = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : undefined;
    let activities = store.listActivities();
    if (dinnerId !== "") {
      activities = activities.filter((activity) => activity.dinnerId === dinnerId);
    }
    if (limit !== undefined) {
      activities = activities.slice(0, limit);
    }
    sendJson(res, 200, { activities });
  };

  app.use(cors);
  app.use(jsonBody);

  app.get("/api/health", guard(health));
  app.get("/api/dashboard", guard(dashboard));
  app.get("/api/dinners", guard(listDinners));
  app.get("/api/dinners/:id", guard(readDinner));
  app.post("/api/dinners", guard(createDinner));
  app.patch("/api/dinners/:id", guard(patchDinner));
  app.post("/api/dinners/:id/guests", guard(addGuest));
  app.patch("/api/dinners/:id/guests/:guestId", guard(patchGuest));
  app.patch("/api/dinners/:id/tasks/:taskId", guard(patchTask));
  app.get("/api/activities", guard(listActivities));

  return app;
}

/** Creates a fresh `node:http` server around the Polka app. */
export function createServer(options: CreateAppOptions = {}): Server {
  const app = createApp(options);
  return createHttpServer(app.handler as unknown as RequestListener);
}
