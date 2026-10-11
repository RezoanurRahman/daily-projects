/**
 * Inkline client data layer.
 *
 * Every request targets the relative `/api` surface of the Koa backend and
 * uses the shared envelopes from `src/shared/contracts.ts`:
 * `{ ok: true, data }` on success and `{ ok: false, error: { code, message } }`
 * on failure. Payloads are normalised into contract-typed values so a missing
 * or renamed field degrades to a safe default instead of breaking the UI.
 *
 * This module is framework free: `App.vue` imports it, and it can be unit
 * tested directly against the API.
 */

import {
  ACTIVITY_ENTITY_TYPES,
  ACTIVITY_TYPES,
  BOOKING_STATUSES,
  JOB_STATUSES,
  MATERIAL_UNITS,
  PRESS_STATUSES,
  PROCESS_TYPES,
  RESERVATION_STATUSES,
  type Activity,
  type ActivityType,
  type AnalyticsSummary,
  type Booking,
  type BookingStatus,
  type Client,
  type CreateBookingPayload,
  type CreateJobPayload,
  type CreateMaterialPayload,
  type DashboardSummary,
  type JobDetail,
  type JobListItem,
  type JobStatus,
  type Material,
  type MaterialUnit,
  type Press,
  type PressStatus,
  type ProcessType,
  type Reservation,
  type ReservationStatus,
  type UpdateJobPayload,
} from '../shared/contracts';

export type {
  Activity,
  AnalyticsSummary,
  Booking,
  Client,
  CreateBookingPayload,
  CreateJobPayload,
  CreateMaterialPayload,
  DashboardSummary,
  JobDetail,
  JobListItem,
  JobStatus,
  Material,
  MaterialUnit,
  Press,
  ProcessType,
  Reservation,
  UpdateJobPayload,
} from '../shared/contracts';

export const API_BASE = '/api';
export const JOBS_CSV_URL = `${API_BASE}/export/jobs.csv`;

export type StatusTone = 'info' | 'progress' | 'success' | 'warn' | 'danger' | 'neutral';

/** Select options derived straight from the shared contract vocabularies. */
export const PROCESS_OPTIONS: readonly ProcessType[] = PROCESS_TYPES;
export const MATERIAL_UNIT_OPTIONS: readonly MaterialUnit[] = MATERIAL_UNITS;
export const JOB_STATUS_OPTIONS: readonly JobStatus[] = JOB_STATUSES;

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

/** An API failure, transported in the `{ ok: false, error }` envelope or synthesised. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;

  constructor(code: string, message: string, status = 0, details: unknown = undefined) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isApiError(value: unknown): value is ApiError {
  if (value instanceof ApiError) return true;
  return (
    isRecord(value) &&
    typeof value['code'] === 'string' &&
    typeof value['message'] === 'string' &&
    typeof value['status'] === 'number'
  );
}

/** Human readable message for anything this module throws. */
export function errorMessage(value: unknown): string {
  if (isApiError(value)) return value.message;
  if (value instanceof Error && value.message) return value.message;
  return 'Something went wrong while talking to the Inkline API.';
}

/** `true` when the failure is the documented booking overlap conflict. */
export function isBookingConflict(value: unknown): boolean {
  return isApiError(value) && (value.code === 'BOOKING_CONFLICT' || value.status === 409);
}

function defaultMessageForStatus(status: number): string {
  if (status === 0)
    return 'The Inkline API could not be reached. Check that the server is running and try again.';
  if (status === 400) return 'The server rejected those values. Review the form and try again.';
  if (status === 404) return 'That record no longer exists. Refresh the workspace and try again.';
  if (status === 405) return 'That action is not supported by this Inkline API build.';
  if (status === 409) return 'That change conflicts with something already on the schedule.';
  if (status === 413) return 'That request was too large for the Inkline API.';
  if (status >= 500) return 'The Inkline server hit an unexpected error. Try again in a moment.';
  return `The Inkline API returned an unexpected ${status} response.`;
}

function errorFromPayload(payload: unknown, status: number): ApiError {
  const record = isRecord(payload) ? payload : {};
  const envelope = isRecord(record['error']) ? record['error'] : record;
  const code = pickString(envelope, ['code'], '') || `http_${status}`;
  const message = pickString(envelope, ['message'], '') || defaultMessageForStatus(status);
  const details = envelope['details'];
  return new ApiError(code, message, status, details);
}

/* -------------------------------------------------------------------------- */
/* Transport                                                                  */
/* -------------------------------------------------------------------------- */

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
}

async function readPayload(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function isAbortError(value: unknown): boolean {
  return value instanceof Error && value.name === 'AbortError';
}

/** Performs a request and returns the unwrapped `data` payload. */
async function requestJson(path: string, options: RequestOptions = {}): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    credentials: 'same-origin',
  };
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    throw new ApiError(
      'NETWORK_ERROR',
      'The Inkline API could not be reached. Check that the server is running and try again.',
      0,
    );
  }

  const payload = await readPayload(response);
  if (!response.ok) throw errorFromPayload(payload, response.status);
  if (isRecord(payload) && payload['error']) throw errorFromPayload(payload, response.status);
  if (isRecord(payload) && 'data' in payload) return payload['data'];
  return payload;
}

/* -------------------------------------------------------------------------- */
/* Payload readers                                                            */
/* -------------------------------------------------------------------------- */

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(record: JsonObject, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function asNullableString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 'true') return true;
  if (value === 0 || value === 'false') return false;
  return fallback;
}

function pickString(record: JsonObject, keys: string[], fallback = ''): string {
  return asString(pick(record, ...keys), fallback);
}

function readArray(payload: unknown, key: string): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function toEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof value === 'string') {
    for (const candidate of allowed) {
      if (candidate === value) return candidate;
    }
  }
  return fallback;
}

/* -------------------------------------------------------------------------- */
/* Normalizers                                                                */
/* -------------------------------------------------------------------------- */

export function toClient(raw: unknown, fallbackId = 0): Client {
  const record = isRecord(raw) ? raw : {};
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    name: pickString(record, ['name'], 'Unnamed client'),
    company: asNullableString(record['company']),
    email: asNullableString(record['email']),
    phone: asNullableString(record['phone']),
    notes: asNullableString(record['notes']),
    createdAt: pickString(record, ['createdAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toJobListItem(raw: unknown, fallbackId = 0): JobListItem {
  const record = isRecord(raw) ? raw : {};
  const id = Math.round(asNumber(pick(record, 'id'), fallbackId));
  return {
    id,
    code: pickString(record, ['code'], `JOB-${id}`),
    title: pickString(record, ['title'], 'Untitled print job'),
    clientId: Math.round(asNumber(record['clientId'])),
    clientName: pickString(record, ['clientName'], 'Unassigned client'),
    clientEmail: asNullableString(record['clientEmail']),
    process: toEnum(record['process'], PROCESS_TYPES, 'digital'),
    status: toEnum(record['status'], JOB_STATUSES, 'draft'),
    quantity: Math.max(0, Math.round(asNumber(record['quantity']))),
    dueDate: pickString(record, ['dueDate']),
    createdAt: pickString(record, ['createdAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toBooking(raw: unknown, fallbackId = 0): Booking {
  const record = isRecord(raw) ? raw : {};
  const jobId = Math.round(asNumber(record['jobId']));
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    jobId,
    jobCode: pickString(record, ['jobCode'], `JOB-${jobId}`),
    jobTitle: pickString(record, ['jobTitle'], 'Print job'),
    pressId: Math.round(asNumber(record['pressId'])),
    pressName: pickString(record, ['pressName'], 'Press'),
    startsAt: pickString(record, ['startsAt']),
    endsAt: pickString(record, ['endsAt']),
    status: toEnum(record['status'], BOOKING_STATUSES, 'active'),
    notes: asNullableString(record['notes']),
    createdAt: pickString(record, ['createdAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toPress(raw: unknown, fallbackId = 0): Press {
  const record = isRecord(raw) ? raw : {};
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    name: pickString(record, ['name'], 'Unnamed press'),
    model: asNullableString(record['model']),
    process: toEnum(record['process'], PROCESS_TYPES, 'digital'),
    maxSheetWidthMm: Math.round(asNumber(record['maxSheetWidthMm'])),
    maxSheetHeightMm: Math.round(asNumber(record['maxSheetHeightMm'])),
    hourlyRate: Math.max(0, asNumber(record['hourlyRate'])),
    status: toEnum(record['status'], PRESS_STATUSES, 'available'),
    notes: asNullableString(record['notes']),
    createdAt: pickString(record, ['createdAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toMaterial(raw: unknown, fallbackId = 0): Material {
  const record = isRecord(raw) ? raw : {};
  const onHand = Math.max(0, asNumber(pick(record, 'onHand', 'stock', 'stockQuantity')));
  const reserved = Math.max(0, asNumber(record['reserved']));
  const reorderPoint = Math.max(0, asNumber(pick(record, 'reorderPoint', 'reorderLevel')));
  const available = Math.max(0, asNullableNumber(record['available']) ?? onHand - reserved);
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    name: pickString(record, ['name'], 'Unnamed material'),
    sku: pickString(record, ['sku'], 'N/A'),
    unit: toEnum(record['unit'], MATERIAL_UNITS, 'units'),
    onHand,
    reorderPoint,
    reserved,
    available,
    lowStock: asBoolean(record['lowStock'], available <= reorderPoint),
    createdAt: pickString(record, ['createdAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toReservation(raw: unknown, fallbackId = 0, fallbackJobId = 0): Reservation {
  const record = isRecord(raw) ? raw : {};
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    jobId: Math.round(asNumber(record['jobId'], fallbackJobId)),
    jobCode: pickString(record, ['jobCode']),
    materialId: Math.round(asNumber(record['materialId'])),
    materialName: pickString(record, ['materialName'], 'Material'),
    unit: toEnum(record['unit'], MATERIAL_UNITS, 'units'),
    quantity: Math.max(0, asNumber(record['quantity'])),
    status: toEnum(record['status'], RESERVATION_STATUSES, 'active'),
    createdAt: pickString(record, ['createdAt']),
    releasedAt: asNullableString(record['releasedAt']),
    updatedAt: pickString(record, ['updatedAt']),
  };
}

export function toActivity(raw: unknown, fallbackId = 0): Activity {
  const record = isRecord(raw) ? raw : {};
  return {
    id: Math.round(asNumber(pick(record, 'id'), fallbackId)),
    type: toEnum(record['type'], ACTIVITY_TYPES, 'job_updated'),
    entityType: toEnum(record['entityType'], ACTIVITY_ENTITY_TYPES, 'job'),
    entityId: Math.round(asNumber(record['entityId'])),
    message: pickString(record, ['message'], 'Studio activity recorded.'),
    actor: pickString(record, ['actor'], 'Studio desk'),
    createdAt: pickString(record, ['createdAt']),
  };
}

export function toJobDetail(raw: unknown, fallbackId = 0): JobDetail {
  const record = isRecord(raw) ? raw : {};
  const base = toJobListItem(record, fallbackId);
  const jobId = base.id;
  return {
    ...base,
    notes: asNullableString(record['notes']),
    deliveredAt: asNullableString(record['deliveredAt']),
    bookings: readArray(record['bookings'], 'bookings').map((entry, index) =>
      toBooking(entry, index + 1),
    ),
    reservations: readArray(record['reservations'], 'reservations').map((entry, index) =>
      toReservation(entry, index + 1, jobId),
    ),
    activity: readArray(record['activity'], 'activity').map((entry, index) =>
      toActivity(entry, index + 1),
    ),
  };
}

function toJobStatusCounts(raw: unknown): Record<JobStatus, number> {
  const counts: Record<JobStatus, number> = {
    draft: 0,
    quoted: 0,
    scheduled: 0,
    in_progress: 0,
    quality_check: 0,
    ready: 0,
    delivered: 0,
    cancelled: 0,
  };
  if (!isRecord(raw)) return counts;
  for (const status of JOB_STATUSES) {
    counts[status] = Math.max(0, Math.round(asNumber(raw[status])));
  }
  return counts;
}

function toProcessCounts(raw: unknown): Record<ProcessType, number> {
  const counts: Record<ProcessType, number> = { screen_print: 0, digital: 0, risograph: 0 };
  if (!isRecord(raw)) return counts;
  for (const process of PROCESS_TYPES) {
    counts[process] = Math.max(0, Math.round(asNumber(raw[process])));
  }
  return counts;
}

export function toDashboard(raw: unknown): DashboardSummary {
  const record = isRecord(raw) ? raw : {};
  return {
    totalClients: Math.max(0, Math.round(asNumber(record['totalClients']))),
    totalJobs: Math.max(0, Math.round(asNumber(record['totalJobs']))),
    activeJobs: Math.max(0, Math.round(asNumber(record['activeJobs']))),
    jobsByStatus: toJobStatusCounts(record['jobsByStatus']),
    activeBookings: Math.max(0, Math.round(asNumber(record['activeBookings']))),
    upcomingBookings: readArray(record['upcomingBookings'], 'upcomingBookings').map(
      (entry, index) => toBooking(entry, index + 1),
    ),
    lowStockMaterials: readArray(record['lowStockMaterials'], 'lowStockMaterials').map(
      (entry, index) => toMaterial(entry, index + 1),
    ),
    dueSoon: readArray(record['dueSoon'], 'dueSoon').map((entry, index) =>
      toJobListItem(entry, index + 1),
    ),
    recentActivity: readArray(record['recentActivity'], 'recentActivity').map((entry, index) =>
      toActivity(entry, index + 1),
    ),
  };
}

export function toAnalytics(raw: unknown): AnalyticsSummary {
  const record = isRecord(raw) ? raw : {};
  const rate = asNullableNumber(record['onTimeDeliveryRate']);
  return {
    totalJobs: Math.max(0, Math.round(asNumber(record['totalJobs']))),
    jobsByStatus: toJobStatusCounts(record['jobsByStatus']),
    jobsByProcess: toProcessCounts(record['jobsByProcess']),
    completedJobs: Math.max(0, Math.round(asNumber(record['completedJobs']))),
    cancelledJobs: Math.max(0, Math.round(asNumber(record['cancelledJobs']))),
    onTimeDeliveries: Math.max(0, Math.round(asNumber(record['onTimeDeliveries']))),
    onTimeDeliveryRate: rate === null ? null : Math.min(1, Math.max(0, rate)),
    averageTurnaroundDays: asNullableNumber(record['averageTurnaroundDays']),
    pressUtilization: readArray(record['pressUtilization'], 'pressUtilization').map((entry) => {
      const press = isRecord(entry) ? entry : {};
      return {
        pressId: Math.round(asNumber(press['pressId'])),
        pressName: pickString(press, ['pressName'], 'Press'),
        bookedHours: Math.max(0, asNumber(press['bookedHours'])),
        windowDays: Math.max(0, Math.round(asNumber(press['windowDays']))),
        utilizationPercent: Math.max(0, asNumber(press['utilizationPercent'])),
      };
    }),
    materialUsage: readArray(record['materialUsage'], 'materialUsage').map((entry) => {
      const material = isRecord(entry) ? entry : {};
      return {
        materialId: Math.round(asNumber(material['materialId'])),
        name: pickString(material, ['name'], 'Material'),
        sku: pickString(material, ['sku'], 'N/A'),
        unit: toEnum(material['unit'], MATERIAL_UNITS, 'units'),
        onHand: Math.max(0, asNumber(material['onHand'])),
        reservedQuantity: Math.max(0, asNumber(material['reservedQuantity'])),
      };
    }),
    activeBookings: Math.max(0, Math.round(asNumber(record['activeBookings']))),
  };
}

/* -------------------------------------------------------------------------- */
/* Endpoints                                                                  */
/* -------------------------------------------------------------------------- */

export async function fetchDashboard(signal?: AbortSignal): Promise<DashboardSummary> {
  return toDashboard(await requestJson('/dashboard', { signal }));
}

export async function fetchAnalytics(signal?: AbortSignal): Promise<AnalyticsSummary> {
  return toAnalytics(await requestJson('/analytics', { signal }));
}

export async function fetchClients(signal?: AbortSignal): Promise<Client[]> {
  const payload = await requestJson('/clients', { signal });
  return readArray(payload, 'items').map((entry, index) => toClient(entry, index + 1));
}

export async function fetchJobs(signal?: AbortSignal): Promise<JobListItem[]> {
  const payload = await requestJson('/jobs', { signal });
  return readArray(payload, 'items').map((entry, index) => toJobListItem(entry, index + 1));
}

export async function fetchJobDetail(jobId: number, signal?: AbortSignal): Promise<JobDetail> {
  return toJobDetail(await requestJson(`/jobs/${jobId}`, { signal }), jobId);
}

export async function fetchPresses(signal?: AbortSignal): Promise<Press[]> {
  const payload = await requestJson('/presses', { signal });
  return readArray(payload, 'items').map((entry, index) => toPress(entry, index + 1));
}

export async function fetchBookings(signal?: AbortSignal): Promise<Booking[]> {
  const payload = await requestJson('/bookings', { signal });
  return readArray(payload, 'items').map((entry, index) => toBooking(entry, index + 1));
}

export async function fetchMaterials(signal?: AbortSignal): Promise<Material[]> {
  const payload = await requestJson('/materials', { signal });
  return readArray(payload, 'items').map((entry, index) => toMaterial(entry, index + 1));
}

export async function createJob(payload: CreateJobPayload): Promise<JobDetail> {
  return toJobDetail(await requestJson('/jobs', { method: 'POST', body: payload }));
}

export async function updateJob(jobId: number, payload: UpdateJobPayload): Promise<JobDetail> {
  return toJobDetail(
    await requestJson(`/jobs/${jobId}`, { method: 'PATCH', body: payload }),
    jobId,
  );
}

export async function updateJobStatus(jobId: number, status: JobStatus): Promise<JobDetail> {
  return toJobDetail(
    await requestJson(`/jobs/${jobId}/status`, { method: 'POST', body: { status } }),
    jobId,
  );
}

export async function createBooking(payload: CreateBookingPayload): Promise<Booking> {
  return toBooking(await requestJson('/bookings', { method: 'POST', body: payload }));
}

export async function deleteBooking(bookingId: number): Promise<void> {
  await requestJson(`/bookings/${bookingId}`, { method: 'DELETE' });
}

export async function createMaterial(payload: CreateMaterialPayload): Promise<Material> {
  return toMaterial(await requestJson('/materials', { method: 'POST', body: payload }));
}

export async function createReservation(
  jobId: number,
  payload: { materialId: number; quantity: number },
): Promise<Reservation> {
  return toReservation(
    await requestJson(`/jobs/${jobId}/reservations`, { method: 'POST', body: payload }),
    0,
    jobId,
  );
}

export async function releaseReservation(reservationId: number): Promise<void> {
  await requestJson(`/reservations/${reservationId}`, { method: 'DELETE' });
}

/* -------------------------------------------------------------------------- */
/* Job status vocabulary                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Client mirror of the server transition graph (`src/server/domain.ts`).
 * The API rejects illegal moves with `INVALID_TRANSITION`, which the detail
 * panel surfaces verbatim, so this map only drives the primary next action.
 */
const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  draft: ['quoted', 'cancelled'],
  quoted: ['scheduled', 'draft', 'cancelled'],
  scheduled: ['in_progress', 'quoted', 'cancelled'],
  in_progress: ['quality_check', 'cancelled'],
  quality_check: ['ready', 'in_progress'],
  ready: ['delivered'],
  delivered: [],
  cancelled: [],
};

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['delivered', 'cancelled'];

const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  draft: 'Draft',
  quoted: 'Quoted',
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  quality_check: 'Quality check',
  ready: 'Ready',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

const PROCESS_LABELS: Record<ProcessType, string> = {
  screen_print: 'Screen print',
  digital: 'Digital',
  risograph: 'Risograph',
};

const STATUS_TONES: Record<JobStatus, StatusTone> = {
  draft: 'neutral',
  quoted: 'info',
  scheduled: 'info',
  in_progress: 'progress',
  quality_check: 'progress',
  ready: 'success',
  delivered: 'success',
  cancelled: 'danger',
};

const BOOKING_TONES: Record<BookingStatus, StatusTone> = {
  active: 'info',
  completed: 'success',
  cancelled: 'danger',
};

const PRESS_TONES: Record<PressStatus, StatusTone> = {
  available: 'success',
  maintenance: 'warn',
  offline: 'danger',
};

const RESERVATION_TONES: Record<ReservationStatus, StatusTone> = {
  active: 'info',
  released: 'neutral',
};

export function isTerminalStatus(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

/** The next production step, or `null` when the job is closed or only cancellable. */
export function nextStatusFor(status: JobStatus): JobStatus | null {
  const allowed = JOB_TRANSITIONS[status];
  return allowed.find((candidate) => candidate !== 'cancelled') ?? null;
}

/** Every legal move from a status, including cancellation. */
export function allowedStatusesFor(status: JobStatus): readonly JobStatus[] {
  return JOB_TRANSITIONS[status];
}

export function jobStatusLabel(status: JobStatus): string {
  return JOB_STATUS_LABELS[status];
}

export function humanize(value: string): string {
  const normalized = value.replace(/[_-]+/g, ' ').trim();
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : '';
}

export function bookingStatusLabel(status: BookingStatus): string {
  return humanize(status);
}

export function pressStatusLabel(status: PressStatus): string {
  return humanize(status);
}

export function reservationStatusLabel(status: ReservationStatus): string {
  return humanize(status);
}

export function processLabel(process: ProcessType): string {
  return PROCESS_LABELS[process];
}

export function statusTone(status: JobStatus): StatusTone {
  return STATUS_TONES[status];
}

export function bookingTone(status: BookingStatus): StatusTone {
  return BOOKING_TONES[status];
}

export function pressTone(status: PressStatus): StatusTone {
  return PRESS_TONES[status];
}

export function reservationTone(status: ReservationStatus): StatusTone {
  return RESERVATION_TONES[status];
}

export function activityTone(type: ActivityType): StatusTone {
  if (type.endsWith('_cancelled') || type.endsWith('_released')) return 'warn';
  if (type === 'job_status_changed') return 'progress';
  return 'info';
}

export function materialSignal(material: Material): { label: string; tone: StatusTone } {
  if (material.available <= 0) return { label: 'Out of stock', tone: 'danger' };
  if (material.lowStock) return { label: 'Reorder soon', tone: 'warn' };
  return { label: 'Healthy', tone: 'success' };
}

export function jobMatchesQuery(job: JobListItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    job.title,
    job.code,
    job.clientName,
    processLabel(job.process),
    jobStatusLabel(job.status),
  ].some((field) => field.toLowerCase().includes(needle));
}

export function formatMaterialUnit(unit: MaterialUnit): string {
  return unit === 'milliliters' ? 'ml' : unit;
}

/* -------------------------------------------------------------------------- */
/* Date and number formatting                                                 */
/* -------------------------------------------------------------------------- */

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function parseDateValue(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1] ?? '');
    const month = Number(dateOnly[2] ?? '');
    const day = Number(dateOnly[3] ?? '');
    if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
      return new Date(year, month - 1, day);
    }
    return null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

export function formatDate(value: string): string {
  const date = parseDateValue(value);
  return date ? DATE_FORMAT.format(date) : '—';
}

export function formatDay(value: string): string {
  const date = parseDateValue(value);
  return date ? DAY_FORMAT.format(date) : '—';
}

export function formatDateTime(value: string): string {
  const date = parseDateValue(value);
  return date ? DATE_TIME_FORMAT.format(date) : '—';
}

export function formatTime(value: string): string {
  const date = parseDateValue(value);
  return date ? TIME_FORMAT.format(date) : '—';
}

export function formatTimeRange(startsAt: string, endsAt: string): string {
  const start = parseDateValue(startsAt);
  const end = parseDateValue(endsAt);
  if (!start) return end ? formatDateTime(endsAt) : 'Time to be confirmed';
  if (!end) return formatDateTime(startsAt);
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();
  if (sameDay) return `${TIME_FORMAT.format(start)} – ${TIME_FORMAT.format(end)}`;
  return `${DATE_TIME_FORMAT.format(start)} → ${DATE_TIME_FORMAT.format(end)}`;
}

/** `YYYY-MM-DD` for a timestamp, keeping the UTC calendar day of the API value. */
export function isoDateStamp(value: string): string {
  const direct = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (direct && direct[1]) return direct[1];
  const date = parseDateValue(value);
  if (!date) return '';
  const pad = (input: number): string => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `YYYY-MM-DD HH:MM` (UTC) reference stamp used on the press schedule. */
export function isoStamp(value: string): string {
  const day = isoDateStamp(value);
  if (!day) return '';
  const time = /T(\d{2}:\d{2})/.exec(value);
  return time && time[1] ? `${day} ${time[1]}` : day;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 }).format(value);
}

export function formatMetric(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return formatNumber(value);
}

export function formatPercent(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `${formatNumber(Math.round(rate * 1000) / 10)}%`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function daysUntilDue(value: string, now: Date = new Date()): number | null {
  const date = parseDateValue(value);
  if (!date) return null;
  return Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
}

export function isDueSoon(value: string, now: Date = new Date(), horizonDays = 7): boolean {
  const days = daysUntilDue(value, now);
  return days !== null && days >= 0 && days <= horizonDays;
}

export function isOverdue(value: string, now: Date = new Date()): boolean {
  const days = daysUntilDue(value, now);
  return days !== null && days < 0;
}

export function formatDueLabel(value: string, now: Date = new Date()): string {
  const days = daysUntilDue(value, now);
  if (days === null) return 'No due date';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days === -1) return '1 day overdue';
  if (days < 0) return `${Math.abs(days)} days overdue`;
  if (days <= 7) return `Due in ${days} days`;
  return formatDate(value);
}

/** Duration in hours between two timestamps, or `null` when either is unusable. */
export function durationHours(startsAt: string, endsAt: string): number | null {
  const start = parseDateValue(startsAt);
  const end = parseDateValue(endsAt);
  if (!start || !end) return null;
  const hours = (end.getTime() - start.getTime()) / 3_600_000;
  return hours > 0 ? hours : null;
}

/** Format a `Date` for a `datetime-local` input value. */
export function toDateTimeLocalValue(date: Date): string {
  const pad = (input: number): string => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** Convert a `datetime-local` input value into a UTC ISO-8601 instant. */
export function localInputToIso(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}
