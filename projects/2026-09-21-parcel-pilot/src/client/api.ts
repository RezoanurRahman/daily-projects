import type {
  CreateShipmentInput,
  DashboardResponse,
  Shipment,
  UpdateShipmentInput,
} from '../shared/types';

/** Error thrown for every failed API interaction, including network failures. */
export class ApiError extends Error {
  /** HTTP status code, or 0 when the request never reached the server. */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Something went wrong while talking to the Parcel Pilot API.';
}

/** True when a fetch was cancelled through an `AbortSignal`. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const MESSAGE_KEYS = ['message', 'error', 'detail'] as const;

async function readBodyText(response: Response): Promise<string | null> {
  try {
    return await response.text();
  } catch {
    return null;
  }
}

/** Pull a human-readable message out of a Restify error body. */
async function readErrorMessage(response: Response): Promise<string> {
  const fallback = response.statusText.trim()
    ? `${response.status} ${response.statusText}`
    : `The request failed with status ${response.status}.`;

  const body = await readBodyText(response);
  if (body === null) {
    return fallback;
  }

  const trimmed = body.trim();
  if (!trimmed) {
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'string' && parsed.trim()) {
      return parsed.trim();
    }
    if (isRecord(parsed)) {
      for (const key of MESSAGE_KEYS) {
        const value = parsed[key];
        if (typeof value === 'string' && value.trim()) {
          return value.trim();
        }
      }
    }
  } catch {
    if (trimmed.length <= 200 && !trimmed.startsWith('<')) {
      return trimmed;
    }
  }

  return fallback;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new ApiError(
      'Could not reach the Parcel Pilot API. Check that the server is running, then try again.',
      0,
    );
  }

  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), response.status);
  }

  const text = await response.text();
  if (!text.trim()) {
    throw new ApiError('The Parcel Pilot API returned an empty response.', response.status);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(
      'The Parcel Pilot API returned a response that was not valid JSON.',
      response.status,
    );
  }
}

export function fetchDashboard(signal?: AbortSignal): Promise<DashboardResponse> {
  return request<DashboardResponse>('/api/dashboard', { signal });
}

export function createShipment(input: CreateShipmentInput): Promise<Shipment> {
  return request<Shipment>('/api/shipments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateShipment(id: string, changes: UpdateShipmentInput): Promise<Shipment> {
  return request<Shipment>(`/api/shipments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
}

export async function deleteShipment(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/shipments/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
