/**
 * Typed fetch client for the Tableline API.
 *
 * Every call is relative to the current origin, which is all the app needs:
 * the Polka server serves the built client and the API from the same process.
 * Responses are validated and normalised at this boundary, so components can
 * rely on the shared contract without defensive checks of their own.
 */
import {
  ERROR_CODES,
  isActivityTone,
  isDietaryPreference,
  isDinnerStatus,
  isRsvpStatus,
} from "../shared/types.js";
import type {
  Activity,
  ActivityTone,
  CreateDinnerInput,
  CreateGuestInput,
  DashboardStats,
  DietaryPreference,
  Dinner,
  DinnerStatus,
  DinnerTask,
  ErrorCode,
  FieldError,
  Guest,
  RsvpStatus,
  UpdateDinnerInput,
  UpdateGuestInput,
  UpdateTaskInput,
} from "../shared/types.js";

/** Milliseconds before an in-flight request is aborted. */
const DEFAULT_TIMEOUT_MS = 8_000;

const OFFLINE_MESSAGE =
  "Can't reach the Tableline server. Check that it is running, then try again.";
const TIMEOUT_MESSAGE =
  "The Tableline server took too long to answer. Check that it is running, then try again.";

/* -------------------------------------------------------------------------- */
/* Public shapes                                                              */
/* -------------------------------------------------------------------------- */

export interface TablelineApiOptions {
  /** Prefix for every request; empty (the default) keeps calls relative. */
  baseUrl?: string;
  /** Abort timeout in milliseconds. Defaults to 8000. */
  timeoutMs?: number;
  /** Injectable fetch implementation, useful in tests. */
  fetchImpl?: typeof fetch;
}

/** Query for `GET /api/dinners`; both filters are applied server-side. */
export interface DinnerQuery {
  status?: DinnerStatus | "all";
  q?: string;
}

/** Query for `GET /api/activities`. */
export interface ActivityQuery {
  dinnerId?: string;
  limit?: number;
}

/** `PATCH`/`POST` guest responses return the changed guest and its dinner. */
export interface GuestChange {
  guest: Guest;
  dinner: Dinner;
}

/** `PATCH` task responses return the changed task and its dinner. */
export interface TaskChange {
  task: DinnerTask;
  dinner: Dinner;
}

export interface TablelineApi {
  getDashboard(): Promise<DashboardStats>;
  listDinners(query?: DinnerQuery): Promise<Dinner[]>;
  getDinner(id: string): Promise<Dinner>;
  createDinner(input: CreateDinnerInput): Promise<Dinner>;
  updateDinner(id: string, input: UpdateDinnerInput): Promise<Dinner>;
  addGuest(dinnerId: string, input: CreateGuestInput): Promise<GuestChange>;
  updateGuest(dinnerId: string, guestId: string, input: UpdateGuestInput): Promise<GuestChange>;
  updateTask(dinnerId: string, taskId: string, input: UpdateTaskInput): Promise<TaskChange>;
  listActivities(query?: ActivityQuery): Promise<Activity[]>;
}

export interface ApiRequestErrorOptions {
  /** HTTP status, or 0 when the request never reached the server. */
  status?: number;
  code?: ErrorCode | null;
  details?: FieldError[];
  /** True when the request timed out or the network failed. */
  offline?: boolean;
  cause?: unknown;
}

/** A failed API call with a message that is safe to show in the UI. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ErrorCode | null;
  readonly details: FieldError[];
  readonly offline: boolean;

  constructor(message: string, options: ApiRequestErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ApiRequestError";
    this.status = options.status ?? 0;
    this.code = options.code ?? null;
    this.details = options.details ?? [];
    this.offline = options.offline ?? false;
  }
}

/* -------------------------------------------------------------------------- */
/* Unknown-value helpers                                                      */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string, fallback = ""): string {
  const value = source[key];
  return typeof value === "string" ? value : fallback;
}

function readNumber(source: Record<string, unknown>, key: string, fallback: number): number {
  const value = source[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function readBoolean(source: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = source[key];
  return typeof value === "boolean" ? value : fallback;
}

function readList(source: Record<string, unknown>, key: string): unknown[] {
  const value = source[key];
  return Array.isArray(value) ? value : [];
}

function readEnum<T extends string>(
  value: unknown,
  guard: (candidate: unknown) => candidate is T,
  fallback: T,
): T {
  return guard(value) ? value : fallback;
}

function readCount(source: Record<string, unknown>, key: string): number {
  return Math.max(0, Math.round(readNumber(source, key, 0)));
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === "AbortError";
  }
  return isRecord(error) && error["name"] === "AbortError";
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

/* -------------------------------------------------------------------------- */
/* Normalisation (unknown JSON -> shared contract)                            */
/* -------------------------------------------------------------------------- */

function normalizeGuest(value: unknown, fallbackId: string): Guest {
  const source = isRecord(value) ? value : {};
  return {
    id: readString(source, "id", fallbackId) || fallbackId,
    name: readString(source, "name", "Unnamed guest"),
    email: readString(source, "email"),
    dietary: readEnum<DietaryPreference>(source["dietary"], isDietaryPreference, "none"),
    dietaryNote: readString(source, "dietaryNote"),
    rsvp: readEnum<RsvpStatus>(source["rsvp"], isRsvpStatus, "invited"),
    createdAt: readString(source, "createdAt"),
  };
}

function normalizeTask(value: unknown, fallbackId: string): DinnerTask {
  const source = isRecord(value) ? value : {};
  const dueDate = source["dueDate"];
  return {
    id: readString(source, "id", fallbackId) || fallbackId,
    label: readString(source, "label", "Untitled task"),
    done: readBoolean(source, "done", false),
    dueDate: typeof dueDate === "string" && dueDate.trim() !== "" ? dueDate : null,
  };
}

/** Coerces one dinner from an unknown payload into the shared contract. */
export function normalizeDinner(value: unknown, fallbackId = "dinner-unknown"): Dinner {
  const source = isRecord(value) ? value : {};
  const id = readString(source, "id", fallbackId) || fallbackId;
  return {
    id,
    title: readString(source, "title", "Untitled dinner"),
    date: readString(source, "date"),
    time: readString(source, "time"),
    venue: readString(source, "venue"),
    host: readString(source, "host"),
    theme: readString(source, "theme"),
    status: readEnum<DinnerStatus>(source["status"], isDinnerStatus, "planning"),
    capacity: Math.max(0, Math.round(readNumber(source, "capacity", 0))),
    notes: readString(source, "notes"),
    menu: readList(source, "menu")
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item !== ""),
    guests: readList(source, "guests").map((guest, index) =>
      normalizeGuest(guest, `${id}-guest-${index + 1}`),
    ),
    tasks: readList(source, "tasks").map((task, index) =>
      normalizeTask(task, `${id}-task-${index + 1}`),
    ),
    createdAt: readString(source, "createdAt"),
    updatedAt: readString(source, "updatedAt"),
  };
}

function normalizeActivity(value: unknown, fallbackId: string): Activity {
  const source = isRecord(value) ? value : {};
  return {
    id: readString(source, "id", fallbackId) || fallbackId,
    dinnerId: readString(source, "dinnerId"),
    message: readString(source, "message", "Activity recorded."),
    tone: readEnum<ActivityTone>(source["tone"], isActivityTone, "neutral"),
    createdAt: readString(source, "createdAt"),
  };
}

function normalizeStats(value: unknown): DashboardStats {
  const source = isRecord(value) ? value : {};
  return {
    dinnerCount: readCount(source, "dinnerCount"),
    upcomingCount: readCount(source, "upcomingCount"),
    confirmedSeats: readCount(source, "confirmedSeats"),
    openTasks: readCount(source, "openTasks"),
    dietaryFlags: readCount(source, "dietaryFlags"),
  };
}

function normalizeFieldError(value: unknown): FieldError {
  const source = isRecord(value) ? value : {};
  return {
    field: readString(source, "field"),
    message: readString(source, "message", "That value is not valid."),
  };
}

/* -------------------------------------------------------------------------- */
/* Envelope parsing                                                           */
/* -------------------------------------------------------------------------- */

function expectRecord(body: unknown): Record<string, unknown> {
  if (!isRecord(body)) {
    throw new ApiRequestError("Tableline received a response it could not read.");
  }
  return body;
}

function expectList(body: unknown, key: string): unknown[] {
  const source = expectRecord(body);
  const value = source[key];
  if (!Array.isArray(value)) {
    throw new ApiRequestError(`Tableline received a response without a "${key}" list.`);
  }
  return value;
}

function expectItem(body: unknown, key: string): unknown {
  const source = expectRecord(body);
  if (!(key in source) || source[key] === null || source[key] === undefined) {
    throw new ApiRequestError(`Tableline received a response without a "${key}" value.`);
  }
  return source[key];
}

function withParseContext<T>(what: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw error;
    }
    throw new ApiRequestError(`Tableline received an unexpected ${what} response.`, {
      cause: error,
    });
  }
}

function defaultStatusMessage(status: number): string {
  if (status === 400 || status === 422) {
    return "Tableline couldn't accept those details. Check the form and try again.";
  }
  if (status === 404) {
    return "The server couldn't find that resource. It may have been removed.";
  }
  if (status === 409) {
    return "That change clashes with the current plan. Refresh and try again.";
  }
  if (status >= 500) {
    return "The Tableline server hit a problem. Try again in a moment.";
  }
  return `The request failed (HTTP ${status}).`;
}

function toApiError(status: number, body: unknown): ApiRequestError {
  const source = isRecord(body) ? body : null;
  const raw: unknown = source === null ? null : source["error"];

  if (typeof raw === "string" && raw.trim() !== "") {
    return new ApiRequestError(raw.trim(), { status });
  }

  if (isRecord(raw)) {
    const message = readString(raw, "message");
    const details = readList(raw, "details").map(normalizeFieldError);
    const code: ErrorCode | null = isErrorCode(raw["code"]) ? raw["code"] : null;
    return new ApiRequestError(message.trim() === "" ? defaultStatusMessage(status) : message, {
      status,
      code,
      details,
    });
  }

  return new ApiRequestError(defaultStatusMessage(status), { status });
}

/** Human-readable text for any thrown value; safe to render in the UI. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    const detail = error.details.find((entry) => entry.message.trim() !== "");
    return detail === undefined ? error.message : `${error.message} (${detail.message})`;
  }
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return "Something went wrong. Try again.";
}

/** True when the request timed out or the server could not be reached. */
export function isOfflineError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.offline;
}

/** Field-level errors reported by the API, if any. */
export function fieldErrorsOf(error: unknown): FieldError[] {
  return error instanceof ApiRequestError ? error.details : [];
}

/* -------------------------------------------------------------------------- */
/* Request plumbing                                                           */
/* -------------------------------------------------------------------------- */

function queryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, value);
    }
  }
  const text = search.toString();
  return text === "" ? "" : `?${text}`;
}

function dinnerPath(id: string): string {
  return `/api/dinners/${encodeURIComponent(id)}`;
}

/**
 * Creates a Tableline API client. `baseUrl` is empty by default, which keeps
 * every request relative to the page the app was served from.
 */
export function createTablelineApi(options: TablelineApiOptions = {}): TablelineApi {
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;

  async function requestJson(path: string, init: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}${path}`, { ...init, signal: controller.signal });
      const text = await response.text();
      let body: unknown = null;
      if (text.trim() !== "") {
        try {
          body = JSON.parse(text);
        } catch {
          if (!response.ok) {
            throw toApiError(response.status, null);
          }
          throw new ApiRequestError("Tableline received a response it could not read.", {
            status: response.status,
          });
        }
      }
      if (!response.ok) {
        throw toApiError(response.status, body);
      }
      return body;
    } catch (error) {
      if (error instanceof ApiRequestError) {
        throw error;
      }
      if (isAbortError(error)) {
        throw new ApiRequestError(TIMEOUT_MESSAGE, { offline: true, cause: error });
      }
      throw new ApiRequestError(OFFLINE_MESSAGE, { offline: true, cause: error });
    } finally {
      window.clearTimeout(timer);
    }
  }

  function getJson(path: string): Promise<unknown> {
    return requestJson(path, { method: "GET", headers: { Accept: "application/json" } });
  }

  function sendJson(path: string, method: "POST" | "PATCH", payload: unknown): Promise<unknown> {
    return requestJson(path, {
      method,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  function parseDinners(body: unknown): Dinner[] {
    return withParseContext("dinner list", () =>
      expectList(body, "dinners").map((dinner, index) =>
        normalizeDinner(dinner, `dinner-${index + 1}`),
      ),
    );
  }

  return {
    async getDashboard(): Promise<DashboardStats> {
      const body = await getJson("/api/dashboard");
      return withParseContext("dashboard", () => normalizeStats(expectItem(body, "stats")));
    },

    async listDinners(query: DinnerQuery = {}): Promise<Dinner[]> {
      const search = queryString({ status: query.status, q: query.q });
      const body = await getJson(`/api/dinners${search}`);
      return parseDinners(body);
    },

    async getDinner(id: string): Promise<Dinner> {
      const body = await getJson(dinnerPath(id));
      return withParseContext("dinner", () => normalizeDinner(expectItem(body, "dinner"), id));
    },

    async createDinner(input: CreateDinnerInput): Promise<Dinner> {
      const body = await sendJson("/api/dinners", "POST", input);
      return withParseContext("dinner", () => normalizeDinner(expectItem(body, "dinner")));
    },

    async updateDinner(id: string, input: UpdateDinnerInput): Promise<Dinner> {
      const body = await sendJson(dinnerPath(id), "PATCH", input);
      return withParseContext("dinner", () => normalizeDinner(expectItem(body, "dinner"), id));
    },

    async addGuest(dinnerId: string, input: CreateGuestInput): Promise<GuestChange> {
      const body = await sendJson(`${dinnerPath(dinnerId)}/guests`, "POST", input);
      return withParseContext("guest", () => ({
        guest: normalizeGuest(expectItem(body, "guest"), `${dinnerId}-guest-new`),
        dinner: normalizeDinner(expectItem(body, "dinner"), dinnerId),
      }));
    },

    async updateGuest(
      dinnerId: string,
      guestId: string,
      input: UpdateGuestInput,
    ): Promise<GuestChange> {
      const path = `${dinnerPath(dinnerId)}/guests/${encodeURIComponent(guestId)}`;
      const body = await sendJson(path, "PATCH", input);
      return withParseContext("guest", () => ({
        guest: normalizeGuest(expectItem(body, "guest"), guestId),
        dinner: normalizeDinner(expectItem(body, "dinner"), dinnerId),
      }));
    },

    async updateTask(
      dinnerId: string,
      taskId: string,
      input: UpdateTaskInput,
    ): Promise<TaskChange> {
      const path = `${dinnerPath(dinnerId)}/tasks/${encodeURIComponent(taskId)}`;
      const body = await sendJson(path, "PATCH", input);
      return withParseContext("task", () => ({
        task: normalizeTask(expectItem(body, "task"), taskId),
        dinner: normalizeDinner(expectItem(body, "dinner"), dinnerId),
      }));
    },

    async listActivities(query: ActivityQuery = {}): Promise<Activity[]> {
      const search = queryString({
        dinnerId: query.dinnerId,
        limit: query.limit === undefined ? undefined : String(query.limit),
      });
      const body = await getJson(`/api/activities${search}`);
      return withParseContext("activity list", () =>
        expectList(body, "activities").map((activity, index) =>
          normalizeActivity(activity, `activity-${index + 1}`),
        ),
      );
    },
  };
}
