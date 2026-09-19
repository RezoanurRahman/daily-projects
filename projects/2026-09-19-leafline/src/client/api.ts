import type { Activity, CareType, CreatePlantInput, Overview, PlantView } from '../shared/types';

export interface PlantQuery {
  search?: string;
  status?: string;
}

export interface PlantListResponse {
  plants: PlantView[];
}

export interface ActivityListResponse {
  activity: Activity[];
}

export interface CareRequest {
  type: CareType;
  note?: string;
}

export interface CareResult {
  plant: PlantView;
  activity: Activity;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type RuntimeEnv = { VITE_API_BASE?: string };

const env = (import.meta as ImportMeta & { env?: RuntimeEnv }).env ?? {};

export const API_BASE = (env.VITE_API_BASE ?? '').replace(/\/+$/, '');

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE}${path}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }

  const search = params.toString();
  return search ? `${url}?${search}` : url;
}

async function errorMessage(response: Response): Promise<string> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return `Request failed with status ${response.status}.`;
  }

  if (!text) return `Request failed with status ${response.status}.`;

  try {
    const payload = JSON.parse(text) as { error?: unknown; message?: unknown };
    const detail = typeof payload.error === 'string' ? payload.error : payload.message;
    if (typeof detail === 'string' && detail.trim()) return detail;
  } catch {
    return text.slice(0, 240);
  }

  return text.slice(0, 240);
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, signal } = options;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers:
        body === undefined
          ? { Accept: 'application/json' }
          : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError(
      'Could not reach the Leafline server. Check your connection and try again.',
      0,
    );
  }

  if (!response.ok) {
    throw new ApiError(await errorMessage(response), response.status);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (!text) return undefined as T;

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('The server returned an unexpected response.', response.status);
  }
}

export function getOverview(): Promise<Overview> {
  return request<Overview>('/api/overview');
}

export async function getPlants(query: PlantQuery = {}): Promise<PlantView[]> {
  const data = await request<PlantListResponse>('/api/plants', {
    query: { search: query.search, status: query.status },
  });
  return Array.isArray(data.plants) ? data.plants : [];
}

export async function getActivity(): Promise<Activity[]> {
  const data = await request<ActivityListResponse>('/api/activity');
  return Array.isArray(data.activity) ? data.activity : [];
}

export function createPlant(input: CreatePlantInput): Promise<PlantView> {
  return request<PlantView>('/api/plants', { method: 'POST', body: input });
}

export function updatePlant(id: string, input: Partial<CreatePlantInput>): Promise<PlantView> {
  return request<PlantView>(`/api/plants/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function deletePlant(id: string): Promise<void> {
  return request<void>(`/api/plants/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function logCare(id: string, input: CareRequest): Promise<CareResult> {
  return request<CareResult>(`/api/plants/${encodeURIComponent(id)}/care`, {
    method: 'POST',
    body: input,
  });
}
