/**
 * Shared types for the Waypoint API.
 *
 * Every response is plain JSON built from these shapes so the Svelte frontend
 * can render it without adapters.
 */

export const TRIP_STATUSES = [
  "planning",
  "ready",
  "on-the-road",
  "complete",
] as const;

export type TripStatus = (typeof TRIP_STATUSES)[number];

export const STOP_KINDS = [
  "stay",
  "food",
  "scenic",
  "fuel",
  "activity",
] as const;

export type StopKind = (typeof STOP_KINDS)[number];

export const PACK_CATEGORIES = [
  "essentials",
  "car",
  "comfort",
  "activity",
] as const;

export type PackCategory = (typeof PACK_CATEGORIES)[number];

export const ACTIVITY_TYPES = [
  "trip-created",
  "trip-updated",
  "stop-added",
  "stop-updated",
  "packing-added",
  "packing-updated",
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

function includesValue<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === "string" && (values as readonly string[]).includes(value)
  );
}

export function isTripStatus(value: unknown): value is TripStatus {
  return includesValue(TRIP_STATUSES, value);
}

export function isStopKind(value: unknown): value is StopKind {
  return includesValue(STOP_KINDS, value);
}

export function isPackCategory(value: unknown): value is PackCategory {
  return includesValue(PACK_CATEGORIES, value);
}

export interface Stop {
  id: string;
  tripId: string;
  title: string;
  location: string;
  /** ISO calendar date, e.g. 2026-11-09. */
  date: string;
  kind: StopKind;
  note: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PackItem {
  id: string;
  tripId: string;
  label: string;
  category: PackCategory;
  packed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Trip {
  id: string;
  name: string;
  tagline: string;
  origin: string;
  destination: string;
  /** ISO calendar date the trip leaves, e.g. 2026-11-06. */
  departureDate: string;
  /** ISO calendar date the trip returns, e.g. 2026-11-15. */
  returnDate: string;
  status: TripStatus;
  /** Hex color the dashboard uses for the trip card. */
  coverColor: string;
  stops: Stop[];
  packing: PackItem[];
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  tripId: string | null;
  tripName: string | null;
  type: ActivityType;
  message: string;
  createdAt: string;
}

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

export interface UpcomingStop extends Stop {
  tripName: string;
  tripStatus: TripStatus;
}

export interface DashboardResponse {
  stats: DashboardStats;
  trips: Trip[];
  upcomingStops: UpcomingStop[];
  recentActivity: Activity[];
}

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

export interface UpdateTripInput {
  status: TripStatus;
}

export interface CreateStopInput {
  title: string;
  location: string;
  date: string;
  kind: StopKind;
  note?: string;
}

export interface UpdateStopInput {
  completed: boolean;
}

export interface CreatePackItemInput {
  label: string;
  category: PackCategory;
}

export interface UpdatePackItemInput {
  packed: boolean;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}
