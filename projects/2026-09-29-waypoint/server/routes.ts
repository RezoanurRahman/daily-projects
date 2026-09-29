import Router from "@koa/router";
import type { Context } from "koa";
import type {
  CreatePackItemInput,
  CreateStopInput,
  CreateTripInput,
  PackCategory,
  StopKind,
  TripStatus,
} from "./types.js";
import { PACK_CATEGORIES, STOP_KINDS, TRIP_STATUSES } from "./types.js";
import { WaypointStore } from "./store.js";

/** Error with an HTTP status that index.ts turns into a JSON response. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function readBody(ctx: Context): Record<string, unknown> {
  const body = (ctx.request as unknown as { body?: unknown }).body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }
  return body as Record<string, unknown>;
}

function readParam(ctx: Context, name: string): string {
  const params = (ctx as Context & { params?: Record<string, string> }).params;
  const value = params?.[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new ApiError(400, `Missing route parameter: ${name}`);
  }
  return value;
}

function requireString(
  body: Record<string, unknown>,
  field: string,
  maxLength = 200,
): string {
  const value = body[field];
  if (typeof value !== "string") {
    throw new ApiError(400, `${field} is required and must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ApiError(400, `${field} must not be empty`);
  }
  if (trimmed.length > maxLength) {
    throw new ApiError(
      400,
      `${field} must be ${maxLength} characters or fewer`,
    );
  }
  return trimmed;
}

function optionalString(
  body: Record<string, unknown>,
  field: string,
  maxLength = 200,
): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new ApiError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.length > maxLength) {
    throw new ApiError(
      400,
      `${field} must be ${maxLength} characters or fewer`,
    );
  }
  return trimmed;
}

function requireIsoDate(body: Record<string, unknown>, field: string): string {
  const value = requireString(body, field, 40);
  const matchesIsoShape =
    ISO_DATE_PATTERN.test(value) || ISO_DATE_TIME_PATTERN.test(value);
  if (!matchesIsoShape || Number.isNaN(Date.parse(value))) {
    throw new ApiError(400, `${field} must be an ISO date such as 2026-10-10`);
  }
  return value;
}

function requireEnumValue<T extends string>(
  body: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
): T {
  const value = body[field];
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new ApiError(400, `${field} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

function optionalEnumValue<T extends string>(
  body: Record<string, unknown>,
  field: string,
  allowed: readonly T[],
): T | undefined {
  if (body[field] === undefined || body[field] === null) {
    return undefined;
  }
  return requireEnumValue(body, field, allowed);
}

function requireBoolean(body: Record<string, unknown>, field: string): boolean {
  const value = body[field];
  if (typeof value !== "boolean") {
    throw new ApiError(400, `${field} must be a boolean`);
  }
  return value;
}

function parseCreateTrip(body: Record<string, unknown>): CreateTripInput {
  const departureDate = requireIsoDate(body, "departureDate");
  const returnDate = requireIsoDate(body, "returnDate");
  if (Date.parse(returnDate) < Date.parse(departureDate)) {
    throw new ApiError(400, "returnDate must be on or after departureDate");
  }

  const input: CreateTripInput = {
    name: requireString(body, "name", 120),
    tagline: requireString(body, "tagline", 160),
    origin: requireString(body, "origin", 120),
    destination: requireString(body, "destination", 120),
    departureDate,
    returnDate,
  };

  const status = optionalEnumValue(body, "status", TRIP_STATUSES);
  if (status) {
    input.status = status;
  }
  const coverColor = optionalString(body, "coverColor", 32);
  if (coverColor) {
    if (!HEX_COLOR_PATTERN.test(coverColor)) {
      throw new ApiError(400, "coverColor must be a hex color such as #2e6f8e");
    }
    input.coverColor = coverColor;
  }
  return input;
}

function parseCreateStop(body: Record<string, unknown>): CreateStopInput {
  const input: CreateStopInput = {
    title: requireString(body, "title", 120),
    location: requireString(body, "location", 160),
    date: requireIsoDate(body, "date"),
    kind: requireEnumValue<StopKind>(body, "kind", STOP_KINDS),
  };
  const note = optionalString(body, "note", 500);
  if (note) {
    input.note = note;
  }
  return input;
}

function parseCreatePackItem(
  body: Record<string, unknown>,
): CreatePackItemInput {
  return {
    label: requireString(body, "label", 120),
    category: requireEnumValue<PackCategory>(body, "category", PACK_CATEGORIES),
  };
}

/**
 * Builds the Waypoint API router, mounted under /api.
 *
 * @param store Optional store instance; tests can pass their own.
 */
export function createRouter(
  store: WaypointStore = new WaypointStore(),
): Router {
  const router = new Router({ prefix: "/api" });

  router.get("/health", (ctx) => {
    ctx.body = { status: "ok", service: "waypoint" };
  });

  router.get("/trips", (ctx) => {
    ctx.body = { trips: store.listTrips() };
  });

  router.get("/dashboard", (ctx) => {
    ctx.body = store.getDashboard();
  });

  router.get("/activity", (ctx) => {
    ctx.body = { activity: store.listActivity() };
  });

  router.post("/trips", (ctx) => {
    const trip = store.createTrip(parseCreateTrip(readBody(ctx)));
    ctx.status = 201;
    ctx.body = { trip };
  });

  router.patch("/trips/:id", (ctx) => {
    const id = readParam(ctx, "id");
    const status = requireEnumValue<TripStatus>(
      readBody(ctx),
      "status",
      TRIP_STATUSES,
    );
    const trip = store.updateTripStatus(id, status);
    if (!trip) {
      throw new ApiError(404, `Trip "${id}" was not found`);
    }
    ctx.body = { trip };
  });

  router.post("/trips/:id/stops", (ctx) => {
    const id = readParam(ctx, "id");
    const input = parseCreateStop(readBody(ctx));
    const stop = store.addStop(id, input);
    if (!stop) {
      throw new ApiError(404, `Trip "${id}" was not found`);
    }
    ctx.status = 201;
    ctx.body = { stop };
  });

  router.patch("/trips/:id/stops/:stopId", (ctx) => {
    const id = readParam(ctx, "id");
    const stopId = readParam(ctx, "stopId");
    const completed = requireBoolean(readBody(ctx), "completed");
    if (!store.getTrip(id)) {
      throw new ApiError(404, `Trip "${id}" was not found`);
    }
    const stop = store.setStopCompleted(id, stopId, completed);
    if (!stop) {
      throw new ApiError(404, `Stop "${stopId}" was not found`);
    }
    ctx.body = { stop };
  });

  router.post("/trips/:id/packing", (ctx) => {
    const id = readParam(ctx, "id");
    const input = parseCreatePackItem(readBody(ctx));
    const item = store.addPackItem(id, input);
    if (!item) {
      throw new ApiError(404, `Trip "${id}" was not found`);
    }
    ctx.status = 201;
    ctx.body = { item };
  });

  router.patch("/trips/:id/packing/:itemId", (ctx) => {
    const id = readParam(ctx, "id");
    const itemId = readParam(ctx, "itemId");
    const packed = requireBoolean(readBody(ctx), "packed");
    if (!store.getTrip(id)) {
      throw new ApiError(404, `Trip "${id}" was not found`);
    }
    const item = store.setPackItemPacked(id, itemId, packed);
    if (!item) {
      throw new ApiError(404, `Packing item "${itemId}" was not found`);
    }
    ctx.body = { item };
  });

  return router;
}
