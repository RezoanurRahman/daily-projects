/**
 * Mendery JSON API.
 *
 * Every route lives under `/api` and answers with JSON. Requests are validated
 * before they reach the store, so malformed bodies and values turn into 400
 * responses and unknown routes or resources turn into 404 responses. Errors are
 * serialised by hand, which keeps stack traces on the server.
 */

import {
  createApp,
  createError,
  eventHandler,
  getRequestURL,
  readBody,
  setResponseStatus,
  type H3Event,
} from "h3";

import {
  PRIORITIES,
  REPAIR_STATUSES,
  type CreateRepairInput,
  type Priority,
  type RepairStatus,
  type UpdateRepairInput,
} from "../shared/types";

import { RepairInputError, type RepairStore } from "./store";

const CREATE_FIELDS = new Set([
  "title",
  "room",
  "category",
  "priority",
  "status",
  "dueDate",
  "estimatedCost",
  "notes",
]);

const UPDATE_FIELDS = new Set([
  "title",
  "room",
  "category",
  "priority",
  "status",
  "dueDate",
  "estimatedCost",
  "notes",
]);

const PART_FIELDS = new Set(["name"]);
const TOGGLE_FIELDS = new Set(["complete"]);

const STATUS_TEXTS: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  405: "Method Not Allowed",
  500: "Internal Server Error",
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function createApi(store: RepairStore) {
  const app = createApp();

  app.use(
    eventHandler(async (event) => {
      try {
        return await handleRequest(store, event);
      } catch (error) {
        return respondWithError(event, error);
      }
    }),
  );

  return app;
}

async function handleRequest(
  store: RepairStore,
  event: H3Event,
): Promise<unknown> {
  const method = event.method.toUpperCase();
  const url = getRequestURL(event);
  const segments = splitPath(url.pathname);
  const [root, resource, repairId, subresource, partId] = segments;

  if (root !== "api") throw notFound(method, url.pathname);

  if (segments.length === 2 && resource === "health" && method === "GET") {
    return { status: "ok", service: "mendery" };
  }

  if (segments.length === 2 && resource === "repairs") {
    if (method === "GET") return { repairs: store.listRepairs() };
    if (method === "POST") {
      const repair = store.createRepair(await readCreateInput(event));
      setResponseStatus(event, 201);
      return { repair };
    }
  }

  if (
    segments.length === 3 &&
    resource === "repairs" &&
    repairId !== undefined
  ) {
    if (method === "GET") {
      const repair = store.getRepair(repairId);
      if (repair === undefined) throw missingRepair(repairId);
      return { repair };
    }
    if (method === "PATCH") {
      const repair = store.updateRepair(repairId, await readUpdateInput(event));
      if (repair === undefined) throw missingRepair(repairId);
      return { repair };
    }
  }

  if (
    segments.length === 4 &&
    resource === "repairs" &&
    repairId !== undefined &&
    subresource === "parts" &&
    method === "POST"
  ) {
    const repair = store.addPart(repairId, await readPartName(event));
    if (repair === undefined) throw missingRepair(repairId);
    setResponseStatus(event, 201);
    return { repair };
  }

  if (
    segments.length === 5 &&
    resource === "repairs" &&
    repairId !== undefined &&
    subresource === "parts" &&
    partId !== undefined &&
    method === "PATCH"
  ) {
    const complete = await readPartComplete(event);
    const repair = store.togglePart(repairId, partId, complete);
    if (repair === undefined) throw missingPart(repairId, partId);
    return { repair };
  }

  if (segments.length === 2 && resource === "activity" && method === "GET") {
    return { activity: store.listActivity() };
  }

  throw notFound(method, url.pathname);
}

function respondWithError(event: H3Event, error: unknown): unknown {
  const statusCode = statusCodeOf(error);
  if (statusCode >= 500) {
    console.error("[api] Unhandled request error:", error);
  }

  setResponseStatus(event, statusCode);
  return {
    statusCode,
    statusMessage: STATUS_TEXTS[statusCode] ?? "Error",
    message: messageOf(error, statusCode),
  };
}

function statusCodeOf(error: unknown): number {
  if (error instanceof RepairInputError) return 400;
  if (isRecord(error) && typeof error.statusCode === "number") {
    const { statusCode } = error;
    if (statusCode >= 400 && statusCode <= 599) return statusCode;
  }
  return 500;
}

function messageOf(error: unknown, statusCode: number): string {
  if (statusCode >= 500) return "The server hit an unexpected error.";
  if (isRecord(error) && typeof error.message === "string") {
    const message = error.message.trim();
    if (message.length > 0) return message;
  }
  return statusCode === 404
    ? "The requested resource was not found."
    : "The request could not be processed.";
}

function splitPath(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        throw badRequest("The request path is not valid URL encoding.");
      }
    });
}

async function readJsonBody(event: H3Event): Promise<Record<string, unknown>> {
  const body = await readBody(event);
  if (!isRecord(body)) {
    throw badRequest("A JSON object body is required.");
  }
  return body;
}

function assertOnlyFields(
  body: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): void {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      throw badRequest(`Unknown field "${key}" in the request body.`);
    }
  }
}

async function readCreateInput(event: H3Event): Promise<CreateRepairInput> {
  const body = await readJsonBody(event);
  assertOnlyFields(body, CREATE_FIELDS);

  return {
    title: readText(body.title, "title"),
    room: readText(body.room, "room"),
    category: readText(body.category, "category"),
    priority: readPriority(body.priority),
    status: body.status === undefined ? undefined : readStatus(body.status),
    dueDate: readDueDate(body.dueDate),
    estimatedCost: readCost(body.estimatedCost),
    notes: readNotes(body.notes),
  };
}

async function readUpdateInput(event: H3Event): Promise<UpdateRepairInput> {
  const body = await readJsonBody(event);
  assertOnlyFields(body, UPDATE_FIELDS);

  const patch: UpdateRepairInput = {};
  if (body.title !== undefined) patch.title = readText(body.title, "title");
  if (body.room !== undefined) patch.room = readText(body.room, "room");
  if (body.category !== undefined) {
    patch.category = readText(body.category, "category");
  }
  if (body.priority !== undefined) patch.priority = readPriority(body.priority);
  if (body.status !== undefined) patch.status = readStatus(body.status);
  if (body.dueDate !== undefined) patch.dueDate = readDueDate(body.dueDate);
  if (body.estimatedCost !== undefined) {
    patch.estimatedCost = readCost(body.estimatedCost);
  }
  if (body.notes !== undefined) patch.notes = readNotes(body.notes);

  return patch;
}

async function readPartName(event: H3Event): Promise<string> {
  const body = await readJsonBody(event);
  assertOnlyFields(body, PART_FIELDS);
  return readText(body.name, "name");
}

async function readPartComplete(event: H3Event): Promise<boolean> {
  const body = await readJsonBody(event);
  assertOnlyFields(body, TOGGLE_FIELDS);
  if (typeof body.complete !== "boolean") {
    throw badRequest('A boolean "complete" value is required.');
  }
  return body.complete;
}

function readText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw badRequest(`A non-empty "${field}" string is required.`);
  }
  return value.trim();
}

function readPriority(value: unknown): Priority {
  if (
    typeof value !== "string" ||
    !(PRIORITIES as readonly string[]).includes(value)
  ) {
    throw badRequest(`"priority" must be one of: ${PRIORITIES.join(", ")}.`);
  }
  return value as Priority;
}

function readStatus(value: unknown): RepairStatus {
  if (
    typeof value !== "string" ||
    !(REPAIR_STATUSES as readonly string[]).includes(value)
  ) {
    throw badRequest(`"status" must be one of: ${REPAIR_STATUSES.join(", ")}.`);
  }
  return value as RepairStatus;
}

function readDueDate(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw badRequest('"dueDate" must be a YYYY-MM-DD date or null.');
  }
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== value
  ) {
    throw badRequest(`"${value}" is not a real calendar date.`);
  }
  return value;
}

function readCost(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw badRequest(
      '"estimatedCost" must be a number greater than or equal to zero.',
    );
  }
  return value;
}

function readNotes(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    throw badRequest('"notes" must be a string.');
  }
  return value;
}

function badRequest(message: string) {
  return createError({
    statusCode: 400,
    statusMessage: "Bad Request",
    message,
  });
}

function notFound(method: string, pathname: string) {
  return createError({
    statusCode: 404,
    statusMessage: "Not Found",
    message: `No API route matches ${method} ${pathname}.`,
  });
}

function missingRepair(id: string) {
  return createError({
    statusCode: 404,
    statusMessage: "Not Found",
    message: `Repair "${id}" was not found.`,
  });
}

function missingPart(repairId: string, partId: string) {
  return createError({
    statusCode: 404,
    statusMessage: "Not Found",
    message: `Part "${partId}" was not found on repair "${repairId}".`,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
