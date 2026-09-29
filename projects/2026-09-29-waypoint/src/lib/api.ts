/**
 * Typed fetch helpers for the Waypoint API.
 *
 * Every call is relative to `/api` so the Vite dev proxy and the production
 * Koa server expose the same paths, and every failure is turned into a single
 * `ApiError` with a message that is safe to show in the UI.
 */
import type {
  Activity,
  CreatePackInput,
  CreateStopInput,
  CreateTripInput,
  DashboardResponse,
  PackItem,
  Stop,
  Trip,
  TripStatus
} from './types';

const API_BASE = '/api';

/** Error thrown for transport failures and non-2xx API responses. */
export class ApiError extends Error {
  /** HTTP status code, or `0` when the request never reached the server. */
  readonly status: number;

  /** Original failure, kept for logging without leaking it into the UI. */
  override readonly cause: unknown;

  constructor(message: string, status: number, cause?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.cause = cause;
  }
}

async function responseMessage(response: Response): Promise<string> {
  const fallback =
    `${response.status} ${response.statusText}`.trim() ||
    `Request failed with status ${response.status}`;

  try {
    const text = await response.text();
    if (!text) return fallback;

    try {
      const payload: unknown = JSON.parse(text);
      if (payload && typeof payload === 'object') {
        const record = payload as Record<string, unknown>;
        const candidate = record.error ?? record.message;
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim();
        }
      }
      if (typeof payload === 'string' && payload.trim()) return payload.trim();
    } catch {
      return text.trim();
    }

    return fallback;
  } catch {
    return fallback;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch (cause) {
    throw new ApiError(
      'Could not reach the Waypoint API. Check that the server is running and try again.',
      0,
      cause
    );
  }

  if (!response.ok) {
    throw new ApiError(await responseMessage(response), response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

function send(method: 'POST' | 'PATCH', body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}

/** Human-readable message for any thrown value, safe to render in the UI. */
export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error.trim();
  return fallback;
}

/** `GET /api/trips` */
export async function listTrips(): Promise<Trip[]> {
  const payload = await request<{ trips: Trip[] }>('/trips');
  return payload.trips ?? [];
}

/** `GET /api/dashboard` */
export async function getDashboard(): Promise<DashboardResponse> {
  return request<DashboardResponse>('/dashboard');
}

/** `GET /api/activity` */
export async function getActivity(): Promise<Activity[]> {
  const payload = await request<{ activity: Activity[] }>('/activity');
  return payload.activity ?? [];
}

/** `POST /api/trips` */
export async function createTrip(input: CreateTripInput): Promise<Trip> {
  const payload = await request<{ trip: Trip }>('/trips', send('POST', input));
  return payload.trip;
}

/** `PATCH /api/trips/:id` */
export async function updateTripStatus(id: string, status: TripStatus): Promise<Trip> {
  const payload = await request<{ trip: Trip }>(
    `/trips/${encodeURIComponent(id)}`,
    send('PATCH', { status })
  );
  return payload.trip;
}

/** `POST /api/trips/:id/stops` */
export async function addStop(tripId: string, input: CreateStopInput): Promise<Stop> {
  const payload = await request<{ stop: Stop }>(
    `/trips/${encodeURIComponent(tripId)}/stops`,
    send('POST', input)
  );
  return payload.stop;
}

/** `PATCH /api/trips/:id/stops/:stopId` */
export async function toggleStop(
  tripId: string,
  stopId: string,
  completed: boolean
): Promise<Stop> {
  const payload = await request<{ stop: Stop }>(
    `/trips/${encodeURIComponent(tripId)}/stops/${encodeURIComponent(stopId)}`,
    send('PATCH', { completed })
  );
  return payload.stop;
}

/** `POST /api/trips/:id/packing` */
export async function addPackingItem(tripId: string, input: CreatePackInput): Promise<PackItem> {
  const payload = await request<{ item: PackItem }>(
    `/trips/${encodeURIComponent(tripId)}/packing`,
    send('POST', input)
  );
  return payload.item;
}

/** `PATCH /api/trips/:id/packing/:itemId` */
export async function togglePackingItem(
  tripId: string,
  itemId: string,
  packed: boolean
): Promise<PackItem> {
  const payload = await request<{ item: PackItem }>(
    `/trips/${encodeURIComponent(tripId)}/packing/${encodeURIComponent(itemId)}`,
    send('PATCH', { packed })
  );
  return payload.item;
}
