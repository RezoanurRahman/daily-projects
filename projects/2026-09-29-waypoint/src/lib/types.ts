/**
 * Shared JSON contracts for the Waypoint API.
 *
 * These mirror `server/types.ts` field for field so payloads can travel
 * between the Koa API and the Svelte app without adapters. Everything below is
 * plain JSON: strings, numbers, booleans, arrays and nested objects only.
 */

/** Lifecycle of a trip, from first sketch to post-trip wrap-up. */
export const TRIP_STATUSES = ['planning', 'ready', 'on-the-road', 'complete'] as const;

export type TripStatus = (typeof TRIP_STATUSES)[number];

/** What kind of place a route stop represents. */
export const STOP_KINDS = ['stay', 'food', 'scenic', 'fuel', 'activity'] as const;

export type StopKind = (typeof STOP_KINDS)[number];

/** Packing checklist groups. */
export const PACK_CATEGORIES = ['essentials', 'car', 'comfort', 'activity'] as const;

export type PackCategory = (typeof PACK_CATEGORIES)[number];

/** Alias for callers that spell the packing union out in full. */
export type PackingCategory = PackCategory;

/** Coarse bucket stored on each activity entry. */
export const ACTIVITY_TYPES = [
  'trip-created',
  'trip-updated',
  'stop-added',
  'stop-updated',
  'packing-added',
  'packing-updated'
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

function includesValue<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

/** Narrow an untrusted value to a `TripStatus`. */
export function isTripStatus(value: unknown): value is TripStatus {
  return includesValue(TRIP_STATUSES, value);
}

/** Narrow an untrusted value to a `StopKind`. */
export function isStopKind(value: unknown): value is StopKind {
  return includesValue(STOP_KINDS, value);
}

/** Narrow an untrusted value to a `PackCategory`. */
export function isPackCategory(value: unknown): value is PackCategory {
  return includesValue(PACK_CATEGORIES, value);
}

/** A single stop on a trip's route. */
export interface Stop {
  id: string;
  tripId: string;
  title: string;
  location: string;
  /** ISO calendar date, for example `2026-11-09`. */
  date: string;
  kind: StopKind;
  note: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One line of a trip's packing checklist. */
export interface PackItem {
  id: string;
  tripId: string;
  label: string;
  category: PackCategory;
  packed: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A planned (or remembered) road trip. */
export interface Trip {
  id: string;
  name: string;
  tagline: string;
  origin: string;
  destination: string;
  /** ISO calendar date the trip leaves, for example `2026-11-06`. */
  departureDate: string;
  /** ISO calendar date the trip returns, for example `2026-11-15`. */
  returnDate: string;
  status: TripStatus;
  /** Hex colour the dashboard uses for the trip card accent. */
  coverColor: string;
  stops: Stop[];
  packing: PackItem[];
  createdAt: string;
  updatedAt: string;
}

/** A short human-readable log entry for a mutation. */
export interface Activity {
  id: string;
  tripId: string | null;
  tripName: string | null;
  type: ActivityType;
  message: string;
  createdAt: string;
}

/** Aggregate numbers shown on the dashboard tiles. */
export interface DashboardStats {
  totalTrips: number;
  activeTrips: number;
  completedTrips: number;
  totalStops: number;
  completedStops: number;
  totalPackingItems: number;
  packedItems: number;
  /** Combined stop and packing completion, rounded to 0-100. */
  readiness: number;
  tripsByStatus: Record<TripStatus, number>;
}

/** A stop enriched with the trip it belongs to, used by the dashboard. */
export interface UpcomingStop extends Stop {
  tripName: string;
  tripStatus: TripStatus;
}

/** Payload of `GET /api/dashboard`. */
export interface DashboardResponse {
  stats: DashboardStats;
  trips: Trip[];
  upcomingStops: UpcomingStop[];
  recentActivity: Activity[];
}

/** Body of `POST /api/trips`. */
export interface CreateTripInput {
  name: string;
  tagline: string;
  origin: string;
  destination: string;
  departureDate: string;
  returnDate: string;
  status?: TripStatus;
  coverColor?: string;
}

/** Body of `PATCH /api/trips/:id`. */
export interface UpdateTripInput {
  status: TripStatus;
}

/** Body of `POST /api/trips/:id/stops`. */
export interface CreateStopInput {
  title: string;
  location: string;
  date: string;
  kind: StopKind;
  note?: string;
}

/** Body of `PATCH /api/trips/:id/stops/:stopId`. */
export interface UpdateStopInput {
  completed: boolean;
}

/** Body of `POST /api/trips/:id/packing`. */
export interface CreatePackInput {
  label: string;
  category: PackCategory;
}

/** Backend-compatible alias for `CreatePackInput`. */
export type CreatePackItemInput = CreatePackInput;

/** Body of `PATCH /api/trips/:id/packing/:itemId`. */
export interface UpdatePackItemInput {
  packed: boolean;
}
