import type {
  Activity,
  Analytics,
  Booking,
  BookingStatus,
  Certification,
  CreateBookingInput,
  CreateMemberInput,
  DashboardData,
  Machine,
  MachineStatus,
  MaintenanceBlock,
  MaintenanceInput,
  Material,
  MaterialAdjustmentInput,
  Member,
  MemberStatus,
  TransitionBookingInput,
} from '../shared/contracts';

export type {
  Activity,
  Analytics,
  Booking,
  BookingMaterial,
  BookingStatus,
  Certification,
  CreateBookingInput,
  CreateMemberInput,
  DashboardData,
  Machine,
  MachineStatus,
  MaintenanceBlock,
  MaintenanceInput,
  Material,
  MaterialAdjustmentInput,
  Member,
  MemberCertification,
  MemberRole,
  MemberStatus,
  TransitionBookingInput,
} from '../shared/contracts';

export const API_BASE = '/api';
export const BOOKINGS_CSV_URL = `${API_BASE}/export/bookings.csv`;

export type NotifyType = 'success' | 'error';
export type NotifyHandler = (type: NotifyType, message: string) => void;

export interface OperationalViewProps {
  refreshToken?: number;
  onChanged?: () => void;
  onNotify?: NotifyHandler;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields: Record<string, string> | undefined;

  constructor(
    code: string,
    message: string,
    options: { status?: number; fields?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = options.status ?? 0;
    this.fields = options.fields;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isNetworkFailure(): boolean {
    return this.code === 'NETWORK_ERROR';
  }

  fieldError(field: string): string | undefined {
    return this.fields?.[field];
  }
}

export function isApiClientError(value: unknown): value is ApiClientError {
  return value instanceof ApiClientError;
}

export function readErrorMessage(value: unknown): string {
  if (isApiClientError(value)) return value.message;
  if (value instanceof Error && value.message.trim() !== '') return value.message;
  return 'Something went wrong while talking to the Benchflow API.';
}

export function readErrorFields(value: unknown): Record<string, string> {
  return isApiClientError(value) && value.fields ? value.fields : {};
}

export function readValidationFields(value: unknown): Record<string, string> {
  if (!isApiClientError(value) || value.code !== 'VALIDATION_ERROR') return {};
  return value.fields ?? {};
}

export const NETWORK_FAILURE_MESSAGE =
  'Could not reach the Benchflow API. Check that the server is running, then try again.';

export function isAbortError(value: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      value instanceof DOMException &&
      value.name === 'AbortError') ||
    (value instanceof Error && value.name === 'AbortError')
  );
}

function abortError(): Error {
  const error = new Error('The request was cancelled.');
  error.name = 'AbortError';
  return error;
}

export interface MemberFilters {
  q?: string;
  status?: MemberStatus;
}

export interface BookingFilters {
  status?: BookingStatus;
  from?: string;
  to?: string;
}

export interface BookingTransitionOption {
  status: BookingStatus;
  label: string;
}

export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingTransitionOption[]> = {
  requested: [
    { status: 'confirmed', label: 'Confirm' },
    { status: 'cancelled', label: 'Cancel' },
  ],
  confirmed: [
    { status: 'checked_in', label: 'Check in' },
    { status: 'cancelled', label: 'Cancel' },
    { status: 'no_show', label: 'Mark no-show' },
  ],
  checked_in: [
    { status: 'completed', label: 'Complete' },
    { status: 'cancelled', label: 'Cancel' },
  ],
  completed: [],
  cancelled: [],
  no_show: [],
};

export function bookingTransitions(status: BookingStatus): readonly BookingTransitionOption[] {
  return BOOKING_TRANSITIONS[status];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function pickString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function pickFields(source: Record<string, unknown>): Record<string, string> | undefined {
  const fields = source['fields'];
  if (!isRecord(fields)) return undefined;
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string' && value.trim() !== '') result[key] = value;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function defaultMessageForStatus(status: number): string {
  if (status === 400) {
    return 'The Benchflow API rejected those values. Check the form and try again.';
  }
  if (status === 404) {
    return 'That record no longer exists. Refresh the workspace and try again.';
  }
  if (status === 405) {
    return 'That action is not supported by this Benchflow build.';
  }
  if (status === 409) {
    return 'That change conflicts with something already on the schedule.';
  }
  if (status === 413) {
    return 'That request was too large for the Benchflow API.';
  }
  if (status >= 500) {
    return 'The Benchflow server hit an unexpected error. Try again in a moment.';
  }
  return `The Benchflow API returned an unexpected ${status} response.`;
}

function errorFromPayload(status: number, payload: unknown): ApiClientError {
  const record = isRecord(payload) ? payload : {};
  const envelope = isRecord(record['error']) ? record['error'] : record;
  const code = pickString(envelope, 'code') ?? `HTTP_${status}`;
  const message = pickString(envelope, 'message') ?? defaultMessageForStatus(status);
  return new ApiClientError(code, message, { status, fields: pickFields(envelope) });
}

async function readPayload(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function unwrapData<T>(payload: unknown): T {
  if (isRecord(payload) && Object.prototype.hasOwnProperty.call(payload, 'data')) {
    return payload['data'] as T;
  }
  return payload as T;
}

type QueryValue = string | number | undefined | null;

function withQuery(path: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query === '' ? path : `${path}?${query}`;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = { method, headers, credentials: 'same-origin' };
  if (signal) init.signal = signal;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    if (isAbortError(cause)) throw abortError();
    throw new ApiClientError('NETWORK_ERROR', NETWORK_FAILURE_MESSAGE);
  }

  const payload = await readPayload(response);
  if (!response.ok) throw errorFromPayload(response.status, payload);
  return unwrapData<T>(payload);
}

export function getDashboard(signal?: AbortSignal): Promise<DashboardData> {
  return request<DashboardData>(`${API_BASE}/dashboard`, { signal });
}

export function getAnalytics(signal?: AbortSignal): Promise<Analytics> {
  return request<Analytics>(`${API_BASE}/analytics`, { signal });
}

export function getCertifications(signal?: AbortSignal): Promise<Certification[]> {
  return request<Certification[]>(`${API_BASE}/certifications`, { signal });
}

export function getMembers(filters: MemberFilters = {}, signal?: AbortSignal): Promise<Member[]> {
  return request<Member[]>(
    withQuery(`${API_BASE}/members`, { q: filters.q, status: filters.status }),
    {
      signal,
    },
  );
}

export function createMember(input: CreateMemberInput, signal?: AbortSignal): Promise<Member> {
  return request<Member>(`${API_BASE}/members`, { method: 'POST', body: input, signal });
}

export function updateMemberStatus(
  memberId: string,
  status: MemberStatus,
  signal?: AbortSignal,
): Promise<Member> {
  return request<Member>(`${API_BASE}/members/${encodeURIComponent(memberId)}/status`, {
    method: 'PATCH',
    body: { status },
    signal,
  });
}

export function getMachines(signal?: AbortSignal): Promise<Machine[]> {
  return request<Machine[]>(`${API_BASE}/machines`, { signal });
}

export function updateMachineStatus(
  machineId: string,
  status: MachineStatus,
  signal?: AbortSignal,
): Promise<Machine> {
  return request<Machine>(`${API_BASE}/machines/${encodeURIComponent(machineId)}/status`, {
    method: 'PATCH',
    body: { status },
    signal,
  });
}

export function scheduleMaintenance(
  machineId: string,
  input: MaintenanceInput,
  signal?: AbortSignal,
): Promise<MaintenanceBlock> {
  return request<MaintenanceBlock>(
    `${API_BASE}/machines/${encodeURIComponent(machineId)}/maintenance`,
    { method: 'POST', body: input, signal },
  );
}

export function getMaintenance(signal?: AbortSignal): Promise<MaintenanceBlock[]> {
  return request<MaintenanceBlock[]>(`${API_BASE}/maintenance`, { signal });
}

export function getMaterials(signal?: AbortSignal): Promise<Material[]> {
  return request<Material[]>(`${API_BASE}/materials`, { signal });
}

export function adjustMaterial(
  materialId: string,
  input: MaterialAdjustmentInput,
  signal?: AbortSignal,
): Promise<Material> {
  return request<Material>(`${API_BASE}/materials/${encodeURIComponent(materialId)}/stock`, {
    method: 'PATCH',
    body: input,
    signal,
  });
}

export function getBookings(
  filters: BookingFilters = {},
  signal?: AbortSignal,
): Promise<Booking[]> {
  return request<Booking[]>(
    withQuery(`${API_BASE}/bookings`, {
      status: filters.status,
      from: filters.from,
      to: filters.to,
    }),
    { signal },
  );
}

export function createBooking(input: CreateBookingInput, signal?: AbortSignal): Promise<Booking> {
  return request<Booking>(`${API_BASE}/bookings`, { method: 'POST', body: input, signal });
}

export function transitionBooking(
  bookingId: string,
  status: BookingStatus,
  signal?: AbortSignal,
): Promise<Booking> {
  const body: TransitionBookingInput = { status };
  return request<Booking>(`${API_BASE}/bookings/${encodeURIComponent(bookingId)}/status`, {
    method: 'PATCH',
    body,
    signal,
  });
}

export function getActivity(limit?: number, signal?: AbortSignal): Promise<Activity[]> {
  return request<Activity[]>(withQuery(`${API_BASE}/activity`, { limit }), { signal });
}

export const listActivity = getActivity;
export const listBookings = getBookings;
export const listCertifications = getCertifications;
export const listMachines = getMachines;
export const listMaintenance = getMaintenance;
export const listMaterials = getMaterials;
export const listMembers = getMembers;

export async function downloadBookingsCsv(signal?: AbortSignal): Promise<Blob> {
  const init: RequestInit = { headers: { Accept: 'text/csv' }, credentials: 'same-origin' };
  if (signal) init.signal = signal;

  let response: Response;
  try {
    response = await fetch(BOOKINGS_CSV_URL, init);
  } catch (cause) {
    if (isAbortError(cause)) throw abortError();
    throw new ApiClientError('NETWORK_ERROR', NETWORK_FAILURE_MESSAGE);
  }

  if (!response.ok) {
    const payload = await readPayload(response);
    throw errorFromPayload(response.status, payload);
  }

  return response.blob();
}
