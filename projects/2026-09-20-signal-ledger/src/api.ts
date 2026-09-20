/**
 * Typed, same-origin client for the Signal Ledger Hapi API.
 *
 * Every helper returns the backend's bare payload (arrays stay arrays, single
 * resources stay objects) and throws an {@link ApiError} with a readable
 * message for network failures and non-2xx responses.
 */

import {
  isRecord,
  type Action,
  type ActionInput,
  type ActionPatch,
  type ActivityItem,
  type Decision,
  type DecisionInput,
  type DecisionPatch,
  type Overview,
} from './types.js';
import type { DecisionListQuery } from './types.js';

export const API_ROOT = '/api';

/** Error raised for network failures and non-2xx API responses. */
export class ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(message: string, status = 0, path = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.path = path;
  }
}

function fallbackMessage(response: Response): string {
  const status = `${response.status}${response.statusText === '' ? '' : ` ${response.statusText}`}`;
  return `Request failed with status ${status}.`;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (text.trim() === '') return fallbackMessage(response);

    const payload: unknown = JSON.parse(text);
    if (isRecord(payload)) {
      for (const key of ['message', 'error', 'detail'] as const) {
        const value = payload[key];
        if (typeof value === 'string' && value.trim() !== '') return value.trim();
      }
    }
  } catch {
    // A non-JSON error body is fine; fall through to the status line.
  }

  return fallbackMessage(response);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(
      'Could not reach the Signal Ledger API. Check that the server is running.',
      0,
      path,
    );
  }

  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), response.status, path);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (text.trim() === '') return undefined as T;
  return JSON.parse(text) as T;
}

function queryString(query: DecisionListQuery): string {
  const params = new URLSearchParams();

  if (query.status !== undefined) params.set('status', query.status);

  const search =
    ('query' in query ? query.query : undefined) ?? ('q' in query ? query.q : undefined);
  if (search !== undefined && search.trim() !== '') params.set('q', search.trim());

  if (query.tag !== undefined && query.tag.trim() !== '') params.set('tag', query.tag.trim());

  const serialized = params.toString();
  return serialized === '' ? '' : `?${serialized}`;
}

function decisionPath(id: string): string {
  const trimmed = id.trim();
  if (trimmed === '') throw new ApiError('A decision id is required.', 0, '/decisions');
  return `/decisions/${encodeURIComponent(trimmed)}`;
}

export async function getOverview(): Promise<Overview> {
  return request<Overview>('/overview');
}

export async function getDecisions(query: DecisionListQuery = {}): Promise<Decision[]> {
  return request<Decision[]>(`/decisions${queryString(query)}`);
}

export async function getDecision(id: string): Promise<Decision> {
  return request<Decision>(decisionPath(id));
}

export async function createDecision(input: DecisionInput): Promise<Decision> {
  return request<Decision>('/decisions', { method: 'POST', body: JSON.stringify(input) });
}

export async function updateDecision(id: string, patch: DecisionPatch): Promise<Decision> {
  return request<Decision>(decisionPath(id), { method: 'PATCH', body: JSON.stringify(patch) });
}

export async function deleteDecision(id: string): Promise<Decision> {
  return request<Decision>(decisionPath(id), { method: 'DELETE' });
}

export async function addAction(decisionId: string, input: ActionInput): Promise<Action> {
  return request<Action>(`${decisionPath(decisionId)}/actions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAction(
  decisionId: string,
  actionId: string,
  patch: ActionPatch,
): Promise<Action> {
  const trimmedActionId = actionId.trim();
  if (trimmedActionId === '') throw new ApiError('An action id is required.', 0, '/actions');

  return request<Action>(
    `${decisionPath(decisionId)}/actions/${encodeURIComponent(trimmedActionId)}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
}

export async function getActivity(limit?: number): Promise<ActivityItem[]> {
  const suffix = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
  return request<ActivityItem[]>(`/activity${suffix}`);
}

/** Convenience namespace for consumers that prefer a single import. */
export const api = {
  getOverview,
  getDecisions,
  getDecision,
  createDecision,
  updateDecision,
  deleteDecision,
  addAction,
  updateAction,
  getActivity,
} as const;

/* Aliases kept for callers that use the `fetch*` naming style. */
export const fetchOverview = getOverview;
export const fetchDecisions = getDecisions;
export const fetchDecision = getDecision;
export const fetchActivity = getActivity;
