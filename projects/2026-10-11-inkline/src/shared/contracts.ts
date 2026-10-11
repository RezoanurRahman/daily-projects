/**
 * Inkline shared contracts.
 *
 * This module is the single source of truth for everything that crosses the
 * HTTP boundary. Persistence tables use snake_case, but every API-facing value
 * (request payloads, responses, filters) is camelCase and every entity id is a
 * number.
 */

/* -------------------------------------------------------------------------- */
/* Literal unions and status vocabularies                                     */
/* -------------------------------------------------------------------------- */

export const JOB_STATUSES = [
  'draft',
  'quoted',
  'scheduled',
  'in_progress',
  'quality_check',
  'ready',
  'delivered',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const PROCESS_TYPES = ['screen_print', 'digital', 'risograph'] as const;
export type ProcessType = (typeof PROCESS_TYPES)[number];

export const PRESS_STATUSES = ['available', 'maintenance', 'offline'] as const;
export type PressStatus = (typeof PRESS_STATUSES)[number];

export const BOOKING_STATUSES = ['active', 'cancelled', 'completed'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const RESERVATION_STATUSES = ['active', 'released'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export const MATERIAL_UNITS = ['sheets', 'grams', 'milliliters', 'units'] as const;
export type MaterialUnit = (typeof MATERIAL_UNITS)[number];

export const ACTIVITY_TYPES = [
  'client_created',
  'client_updated',
  'job_created',
  'job_updated',
  'job_status_changed',
  'booking_created',
  'booking_cancelled',
  'material_created',
  'reservation_created',
  'reservation_released',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const ACTIVITY_ENTITY_TYPES = [
  'client',
  'job',
  'press',
  'booking',
  'material',
  'reservation',
] as const;
export type ActivityEntityType = (typeof ACTIVITY_ENTITY_TYPES)[number];

/**
 * Stable machine-readable error codes returned in API error envelopes.
 *
 * This is the public wire vocabulary emitted by the HTTP layer. The domain
 * layer uses an internal vocabulary (`VALIDATION_ERROR`, `INTERNAL_ERROR`)
 * that is mapped onto these codes at the HTTP boundary, so clients only ever
 * observe the values below.
 */
export const API_ERROR_CODES = [
  'INVALID_INPUT',
  'NOT_FOUND',
  'DUPLICATE',
  'INVALID_TRANSITION',
  'BOOKING_CONFLICT',
  'INSUFFICIENT_STOCK',
  'PAYLOAD_TOO_LARGE',
  'METHOD_NOT_ALLOWED',
  'DATABASE_ERROR',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/* -------------------------------------------------------------------------- */
/* Core entities                                                              */
/* -------------------------------------------------------------------------- */

export interface Client {
  id: number;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Row shape used by job list, search and filter endpoints. */
export interface JobListItem {
  id: number;
  code: string;
  title: string;
  clientId: number;
  clientName: string;
  clientEmail: string | null;
  process: ProcessType;
  status: JobStatus;
  quantity: number;
  /** Calendar due date in `YYYY-MM-DD` (UTC). */
  dueDate: string;
  createdAt: string;
  updatedAt: string;
}

/** Job with its joined bookings, reservations and audit trail. */
export interface JobDetail extends JobListItem {
  notes: string | null;
  /** UTC ISO timestamp set when the job reaches `delivered`. */
  deliveredAt: string | null;
  bookings: Booking[];
  reservations: Reservation[];
  activity: Activity[];
}

export interface Press {
  id: number;
  name: string;
  model: string | null;
  process: ProcessType;
  maxSheetWidthMm: number;
  maxSheetHeightMm: number;
  hourlyRate: number;
  status: PressStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Booking {
  id: number;
  jobId: number;
  jobCode: string;
  jobTitle: string;
  pressId: number;
  pressName: string;
  /** UTC ISO timestamps; intervals are half-open `[startsAt, endsAt)`. */
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Material {
  id: number;
  name: string;
  sku: string;
  unit: MaterialUnit;
  onHand: number;
  reorderPoint: number;
  /** Sum of quantities on active reservations (computed). */
  reserved: number;
  /** `onHand - reserved`, never below zero (computed). */
  available: number;
  /** `available <= reorderPoint` (computed). */
  lowStock: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Reservation {
  id: number;
  jobId: number;
  jobCode: string;
  materialId: number;
  materialName: string;
  unit: MaterialUnit;
  quantity: number;
  status: ReservationStatus;
  createdAt: string;
  /** UTC ISO timestamp set when the reservation is released. */
  releasedAt: string | null;
  updatedAt: string;
}

export interface Activity {
  id: number;
  type: ActivityType;
  entityType: ActivityEntityType;
  entityId: number;
  message: string;
  actor: string;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/* Aggregates                                                                 */
/* -------------------------------------------------------------------------- */

export interface DashboardSummary {
  totalClients: number;
  totalJobs: number;
  /** Jobs that are neither `delivered` nor `cancelled`. */
  activeJobs: number;
  jobsByStatus: Record<JobStatus, number>;
  activeBookings: number;
  /** Next active bookings starting from now, ascending. */
  upcomingBookings: Booking[];
  /** Materials whose available quantity is at or below the reorder point. */
  lowStockMaterials: Material[];
  /** Non-terminal jobs due within the next 7 days, soonest first. */
  dueSoon: JobListItem[];
  recentActivity: Activity[];
}

export interface PressUtilization {
  pressId: number;
  pressName: string;
  bookedHours: number;
  windowDays: number;
  /** Percentage of an 8-hour working day booked during the window. */
  utilizationPercent: number;
}

export interface MaterialUsage {
  materialId: number;
  name: string;
  sku: string;
  unit: MaterialUnit;
  onHand: number;
  reservedQuantity: number;
}

export interface AnalyticsSummary {
  totalJobs: number;
  jobsByStatus: Record<JobStatus, number>;
  jobsByProcess: Record<ProcessType, number>;
  completedJobs: number;
  cancelledJobs: number;
  /** Delivered jobs whose delivery timestamp fell on or before the due date. */
  onTimeDeliveries: number;
  /** `onTimeDeliveries / completedJobs`, or null when nothing delivered yet. */
  onTimeDeliveryRate: number | null;
  /** Mean days from job creation to delivery, or null when nothing delivered. */
  averageTurnaroundDays: number | null;
  pressUtilization: PressUtilization[];
  materialUsage: MaterialUsage[];
  activeBookings: number;
}

/** Flat, CSV-export-ready projection of a job row. */
export interface JobCsvRow {
  code: string;
  client: string;
  title: string;
  process: ProcessType;
  status: JobStatus;
  quantity: number;
  dueDate: string;
  press: string;
  createdAt: string;
  updatedAt: string;
}

/* -------------------------------------------------------------------------- */
/* Request payloads and filters                                               */
/* -------------------------------------------------------------------------- */

export interface CreateClientPayload {
  name: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
}

export type UpdateClientPayload = Partial<CreateClientPayload>;

export interface CreateJobPayload {
  clientId: number;
  title: string;
  process: ProcessType;
  quantity: number;
  dueDate: string;
  notes?: string | null;
}

export type UpdateJobPayload = Partial<CreateJobPayload>;

export interface TransitionJobPayload {
  status: JobStatus;
  note?: string | null;
}

export interface CreateBookingPayload {
  jobId: number;
  pressId: number;
  startsAt: string;
  endsAt: string;
  notes?: string | null;
}

export interface CreateMaterialPayload {
  name: string;
  sku: string;
  unit: MaterialUnit;
  onHand: number;
  reorderPoint: number;
}

export interface CreateReservationPayload {
  jobId: number;
  materialId: number;
  quantity: number;
}

export interface JobFilters {
  status?: JobStatus;
  process?: ProcessType;
  clientId?: number;
  /** Case-insensitive substring matched against job code, title and client name. */
  search?: string;
  /** Inclusive lower bound on `dueDate` (`YYYY-MM-DD`). */
  dueAfter?: string;
  /** Inclusive upper bound on `dueDate` (`YYYY-MM-DD`). */
  dueBefore?: string;
}

export interface BookingFilters {
  pressId?: number;
  jobId?: number;
  status?: BookingStatus;
  /** Only bookings that overlap this UTC ISO instant or later. */
  from?: string;
  /** Only bookings that overlap this UTC ISO instant or earlier. */
  to?: string;
}

export interface ReservationFilters {
  jobId?: number;
  materialId?: number;
  status?: ReservationStatus;
}

/* -------------------------------------------------------------------------- */
/* API envelopes                                                              */
/* -------------------------------------------------------------------------- */

/** Error envelope body; `code` is typed as `string` so clients tolerate unknown values. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
}

export interface ApiErrorResponse {
  ok: false;
  error: ApiErrorBody;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface ListResponse<T> {
  items: T[];
  total: number;
}

export function isApiSuccess<T>(response: ApiResponse<T>): response is ApiSuccessResponse<T> {
  return response.ok === true;
}

export function isApiError<T>(response: ApiResponse<T>): response is ApiErrorResponse {
  return response.ok === false;
}
