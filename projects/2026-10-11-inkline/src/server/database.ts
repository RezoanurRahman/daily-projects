/**
 * Inkline SQLite persistence layer.
 *
 * The module exposes a single entry point, `createDatabase()`, which opens a
 * better-sqlite3 connection synchronously, applies idempotent migrations and
 * seeds deterministic demo data into an empty database. All SQL lives here;
 * routes should only ever call the typed methods on `InklineDatabase`.
 *
 * Conventions:
 * - SQL uses snake_case, the public API uses camelCase (see shared contracts).
 * - Every runtime write stamps `nowIso()` and appends an activity event.
 * - Seed data uses fixed timestamps so tests can assert exact values.
 */

import fs from 'node:fs';
import path from 'node:path';

import Sqlite from 'better-sqlite3';

import type {
  Activity,
  ActivityEntityType,
  ActivityType,
  AnalyticsSummary,
  Booking,
  BookingFilters,
  BookingStatus,
  Client,
  CreateBookingPayload,
  CreateClientPayload,
  CreateJobPayload,
  CreateMaterialPayload,
  CreateReservationPayload,
  DashboardSummary,
  JobCsvRow,
  JobDetail,
  JobFilters,
  JobListItem,
  JobStatus,
  Material,
  MaterialUnit,
  MaterialUsage,
  Press,
  PressStatus,
  PressUtilization,
  ProcessType,
  Reservation,
  ReservationFilters,
  ReservationStatus,
  UpdateClientPayload,
  UpdateJobPayload,
} from '../shared/contracts';
import {
  ACTIVITY_ENTITY_TYPES,
  ACTIVITY_TYPES,
  JOB_STATUSES,
  PROCESS_TYPES,
} from '../shared/contracts';
import {
  assertNonEmptyString,
  assertNonNegativeNumber,
  assertPositiveInteger,
  assertPositiveNumber,
  assertTransition,
  assertValidIsoDate,
  bookingConflictError,
  computeStockMetrics,
  duplicateError,
  insufficientStockError,
  isTerminalJobStatus,
  isValidEmail,
  notFoundError,
  parseBookingStatus,
  parseJobStatus,
  parseMaterialUnit,
  parsePressStatus,
  parseProcessType,
  parseReservationStatus,
  requireIsoInstant,
  toUtcIsoString,
  validationError,
} from './domain';

/* -------------------------------------------------------------------------- */
/* Public constants                                                           */
/* -------------------------------------------------------------------------- */

/** Default database location, relative to the process working directory. */
export const DEFAULT_DATABASE_FILE = '.data/inkline.sqlite';

/** Actor recorded on activity events unless the database was created with one. */
export const DEFAULT_ACTOR = 'Nadia Osei';

/** Window used to compute press utilization percentages. */
export const PRESS_UTILIZATION_WINDOW_DAYS = 30;

const EPSILON = 1e-9;

/** Single source of UTC ISO timestamps for runtime writes. */
export function nowIso(): string {
  return new Date().toISOString();
}

/* -------------------------------------------------------------------------- */
/* Internal row shapes                                                        */
/* -------------------------------------------------------------------------- */

interface ClientRow {
  id: number;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface JobRow {
  id: number;
  code: string;
  client_id: number;
  title: string;
  process: string;
  status: string;
  quantity: number;
  due_date: string;
  notes: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
  client_name: string;
  client_email: string | null;
}

interface PressRow {
  id: number;
  name: string;
  model: string | null;
  process: string;
  max_sheet_width_mm: number;
  max_sheet_height_mm: number;
  hourly_rate: number;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface BookingRow {
  id: number;
  job_id: number;
  press_id: number;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  job_code: string;
  job_title: string;
  press_name: string;
}

interface MaterialRow {
  id: number;
  name: string;
  sku: string;
  unit: string;
  on_hand: number;
  reorder_point: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  reserved: number;
}

interface ReservationRow {
  id: number;
  job_id: number;
  material_id: number;
  quantity: number;
  status: string;
  created_at: string;
  released_at: string | null;
  updated_at: string;
  job_code: string;
  material_name: string;
  material_unit: string;
}

interface ActivityRow {
  id: number;
  type: string;
  entity_type: string;
  entity_id: number;
  message: string;
  actor: string;
  created_at: string;
}

interface ConflictingBookingRow {
  id: number;
  job_id: number;
  press_id: number;
  starts_at: string;
  ends_at: string;
}

/* -------------------------------------------------------------------------- */
/* Row mappers                                                                */
/* -------------------------------------------------------------------------- */

function mapClient(row: ClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapJob(row: JobRow): JobListItem {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    clientId: row.client_id,
    clientName: row.client_name,
    clientEmail: row.client_email,
    process: parseProcessType(row.process),
    status: parseJobStatus(row.status),
    quantity: row.quantity,
    dueDate: row.due_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPress(row: PressRow): Press {
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    process: parseProcessType(row.process),
    maxSheetWidthMm: row.max_sheet_width_mm,
    maxSheetHeightMm: row.max_sheet_height_mm,
    hourlyRate: row.hourly_rate,
    status: parsePressStatus(row.status),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBooking(row: BookingRow): Booking {
  return {
    id: row.id,
    jobId: row.job_id,
    jobCode: row.job_code,
    jobTitle: row.job_title,
    pressId: row.press_id,
    pressName: row.press_name,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: parseBookingStatus(row.status),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMaterial(row: MaterialRow): Material {
  const metrics = computeStockMetrics(row.on_hand, row.reserved, row.reorder_point);
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    unit: parseMaterialUnit(row.unit),
    onHand: row.on_hand,
    reorderPoint: row.reorder_point,
    reserved: metrics.reserved,
    available: metrics.available,
    lowStock: metrics.lowStock,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReservation(row: ReservationRow): Reservation {
  return {
    id: row.id,
    jobId: row.job_id,
    jobCode: row.job_code,
    materialId: row.material_id,
    materialName: row.material_name,
    unit: parseMaterialUnit(row.material_unit),
    quantity: row.quantity,
    status: parseReservationStatus(row.status),
    createdAt: row.created_at,
    releasedAt: row.released_at,
    updatedAt: row.updated_at,
  };
}

function mapActivity(row: ActivityRow): Activity {
  const type = row.type as ActivityType;
  if (!(ACTIVITY_TYPES as readonly string[]).includes(type)) {
    throw validationError('Stored activity type is not recognized', { type });
  }
  const entityType = row.entity_type as ActivityEntityType;
  if (!(ACTIVITY_ENTITY_TYPES as readonly string[]).includes(entityType)) {
    throw validationError('Stored activity entity type is not recognized', { entityType });
  }
  return {
    id: row.id,
    type,
    entityType,
    entityId: row.entity_id,
    message: row.message,
    actor: row.actor,
    createdAt: row.created_at,
  };
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function nullableString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw validationError(`${field} must be a string or null`, { field, value });
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function nullableEmail(value: unknown, field: string): string | null {
  const email = nullableString(value, field);
  if (email !== null && !isValidEmail(email)) {
    throw validationError(`${field} must be a valid email address`, { field, value });
  }
  return email;
}

function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function addDays(dateIso: string, days: number): string {
  const epoch = requireIsoInstant(`${dateIso}T00:00:00Z`, 'date');
  return new Date(epoch + days * 86_400_000).toISOString().slice(0, 10);
}

function zeroJobCounts(): Record<JobStatus, number> {
  const counts = {} as Record<JobStatus, number>;
  for (const status of JOB_STATUSES) {
    counts[status] = 0;
  }
  return counts;
}

function zeroProcessCounts(): Record<ProcessType, number> {
  const counts = {} as Record<ProcessType, number>;
  for (const process of PROCESS_TYPES) {
    counts[process] = 0;
  }
  return counts;
}

/* -------------------------------------------------------------------------- */
/* SQL                                                                        */
/* -------------------------------------------------------------------------- */

const MIGRATION_1 = `
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  company TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE TABLE IF NOT EXISTS presses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  model TEXT,
  process TEXT NOT NULL CHECK (process IN ('screen_print', 'digital', 'risograph')),
  max_sheet_width_mm INTEGER NOT NULL CHECK (max_sheet_width_mm > 0),
  max_sheet_height_mm INTEGER NOT NULL CHECK (max_sheet_height_mm > 0),
  hourly_rate REAL NOT NULL CHECK (hourly_rate >= 0),
  status TEXT NOT NULL CHECK (status IN ('available', 'maintenance', 'offline')),
  notes TEXT,
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  process TEXT NOT NULL CHECK (process IN ('screen_print', 'digital', 'risograph')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'quoted', 'scheduled', 'in_progress', 'quality_check', 'ready', 'delivered', 'cancelled'
  )),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  notes TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  press_id INTEGER NOT NULL REFERENCES presses(id) ON DELETE RESTRICT,
  starts_at TEXT NOT NULL CHECK (starts_at LIKE '____-__-__T__:__:__%'),
  ends_at TEXT NOT NULL CHECK (ends_at LIKE '____-__-__T__:__:__%'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'completed')),
  notes TEXT,
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%'),
  CHECK (ends_at > starts_at)
) STRICT;

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  sku TEXT NOT NULL UNIQUE CHECK (length(trim(sku)) > 0),
  unit TEXT NOT NULL CHECK (unit IN ('sheets', 'grams', 'milliliters', 'units')),
  on_hand REAL NOT NULL CHECK (on_hand >= 0),
  reorder_point REAL NOT NULL CHECK (reorder_point >= 0),
  notes TEXT,
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%'),
  released_at TEXT,
  updated_at TEXT NOT NULL CHECK (updated_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN (
    'client_created', 'client_updated', 'job_created', 'job_updated', 'job_status_changed',
    'booking_created', 'booking_cancelled', 'material_created',
    'reservation_created', 'reservation_released'
  )),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('client', 'job', 'press', 'booking', 'material', 'reservation')),
  entity_id INTEGER NOT NULL,
  message TEXT NOT NULL CHECK (length(trim(message)) > 0),
  actor TEXT NOT NULL DEFAULT 'Inkline Desk',
  created_at TEXT NOT NULL CHECK (created_at LIKE '____-__-__T__:__:__%')
) STRICT;

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_due_date ON jobs(due_date);
CREATE INDEX IF NOT EXISTS idx_jobs_client_id ON jobs(client_id);
CREATE INDEX IF NOT EXISTS idx_bookings_press_window ON bookings(press_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_job_window ON bookings(job_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_reservations_material_status ON reservations(material_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_job ON reservations(job_id);
CREATE INDEX IF NOT EXISTS idx_activity_created_at ON activity(created_at, id);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity(entity_type, entity_id);
`;

const MIGRATIONS: readonly string[] = [MIGRATION_1];

const CLIENT_SELECT = `
SELECT c.id, c.name, c.company, c.email, c.phone, c.notes, c.created_at, c.updated_at
FROM clients c
`;

const JOB_SELECT = `
SELECT j.id, j.code, j.client_id, j.title, j.process, j.status, j.quantity, j.due_date,
       j.notes, j.delivered_at, j.created_at, j.updated_at,
       c.name AS client_name, c.email AS client_email
FROM jobs j
JOIN clients c ON c.id = j.client_id
`;

const PRESS_SELECT = `
SELECT p.id, p.name, p.model, p.process, p.max_sheet_width_mm, p.max_sheet_height_mm,
       p.hourly_rate, p.status, p.notes, p.created_at, p.updated_at
FROM presses p
`;

const BOOKING_SELECT = `
SELECT b.id, b.job_id, b.press_id, b.starts_at, b.ends_at, b.status, b.notes,
       b.created_at, b.updated_at,
       j.code AS job_code, j.title AS job_title, p.name AS press_name
FROM bookings b
JOIN jobs j ON j.id = b.job_id
JOIN presses p ON p.id = b.press_id
`;

const MATERIAL_SELECT = `
SELECT m.id, m.name, m.sku, m.unit, m.on_hand, m.reorder_point, m.notes,
       m.created_at, m.updated_at,
       COALESCE((
         SELECT SUM(r.quantity) FROM reservations r
         WHERE r.material_id = m.id AND r.status = 'active'
       ), 0) AS reserved
FROM materials m
`;

const RESERVATION_SELECT = `
SELECT r.id, r.job_id, r.material_id, r.quantity, r.status, r.created_at, r.released_at,
       r.updated_at,
       j.code AS job_code, m.name AS material_name, m.unit AS material_unit
FROM reservations r
JOIN jobs j ON j.id = r.job_id
JOIN materials m ON m.id = r.material_id
`;

const ACTIVITY_SELECT = `
SELECT a.id, a.type, a.entity_type, a.entity_id, a.message, a.actor, a.created_at
FROM activity a
`;

/* -------------------------------------------------------------------------- */
/* Deterministic seed data (fixed dates around 2026-10-11)                    */
/* -------------------------------------------------------------------------- */

export interface SeedClient {
  id: number;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeedPress {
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

export interface SeedJob {
  id: number;
  code: string;
  clientId: number;
  title: string;
  process: ProcessType;
  status: JobStatus;
  quantity: number;
  dueDate: string;
  notes: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeedMaterial {
  id: number;
  name: string;
  sku: string;
  unit: MaterialUnit;
  onHand: number;
  reorderPoint: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeedBooking {
  id: number;
  jobId: number;
  pressId: number;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeedReservation {
  id: number;
  jobId: number;
  materialId: number;
  quantity: number;
  status: ReservationStatus;
  createdAt: string;
  releasedAt: string | null;
  updatedAt: string;
}

export interface SeedActivity {
  id: number;
  type: ActivityType;
  entityType: ActivityEntityType;
  entityId: number;
  message: string;
  actor: string;
  createdAt: string;
}

export interface SeedData {
  clients: readonly SeedClient[];
  presses: readonly SeedPress[];
  jobs: readonly SeedJob[];
  materials: readonly SeedMaterial[];
  bookings: readonly SeedBooking[];
  reservations: readonly SeedReservation[];
  activity: readonly SeedActivity[];
}

/**
 * Fixed seed bundle. Integration tests can rely on these exact ids, names and
 * timestamps because they are re-created verbatim for every empty database.
 *
 * - 4 clients, 6 jobs (draft, quoted, scheduled, in_progress, quality_check, ready),
 *   3 presses, 6 materials (material 3 is low stock), 4 active + 1 cancelled +
 *   1 completed booking, 5 reservations (4 active), 26 activity rows.
 * - Press 1 has an active booking `2026-10-12T09:00:00.000Z` -
 *   `2026-10-12T11:00:00.000Z` (booking 1, job 3) for scheduling-conflict tests.
 */
export const SEED: SeedData = {
  clients: [
    {
      id: 1,
      name: 'Nordwind Print Collective',
      company: 'Nordwind GmbH',
      email: 'studio@nordwind.example',
      phone: '+49 30 5550 118',
      notes: 'Monthly poster runs; prefers recycled stocks.',
      createdAt: '2026-09-18T09:15:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
    {
      id: 2,
      name: 'Atlas Coffee Roasters',
      company: 'Atlas Coffee Roasters LLC',
      email: 'print@atlascoffee.example',
      phone: '+1 503 555 0142',
      notes: 'Label reprints on a two-week cadence.',
      createdAt: '2026-09-19T10:02:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
    {
      id: 3,
      name: 'Meridian Arts Festival',
      company: 'Meridian Cultural Trust',
      email: 'logistics@meridianfestival.example',
      phone: '+44 20 7946 0301',
      notes: 'Wayfinding and signage; firm drop-dead dates.',
      createdAt: '2026-09-20T12:40:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
    {
      id: 4,
      name: 'Cedar & Salt Publishing',
      company: 'Cedar & Salt LLC',
      email: 'production@cedarsalt.example',
      phone: '+1 415 555 0177',
      notes: 'Zines and dust jackets; risograph specialist.',
      createdAt: '2026-09-21T15:25:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
  ],
  presses: [
    {
      id: 1,
      name: 'Verde SP-20',
      model: 'Vandercook SP-20',
      process: 'screen_print',
      maxSheetWidthMm: 500,
      maxSheetHeightMm: 700,
      hourlyRate: 85,
      status: 'available',
      notes: 'Main workhorse for poster runs.',
      createdAt: '2026-01-06T08:00:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
    {
      id: 2,
      name: 'Cirrus Digital 4800',
      model: 'Aurelia XJ-4800',
      process: 'digital',
      maxSheetWidthMm: 330,
      maxSheetHeightMm: 488,
      hourlyRate: 60,
      status: 'available',
      notes: 'Short-run labels and jackets.',
      createdAt: '2026-01-06T08:00:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
    {
      id: 3,
      name: 'Riso SF 9450',
      model: 'Riso SF 9450',
      process: 'risograph',
      maxSheetWidthMm: 310,
      maxSheetHeightMm: 420,
      hourlyRate: 35,
      status: 'available',
      notes: 'Zine and chapbook runs.',
      createdAt: '2026-01-06T08:00:00.000Z',
      updatedAt: '2026-10-08T08:00:00.000Z',
    },
  ],
  jobs: [
    {
      id: 1,
      code: 'JOB-2001',
      clientId: 4,
      title: 'Risograph zine covers',
      process: 'risograph',
      status: 'draft',
      quantity: 250,
      dueDate: '2026-10-21',
      notes: 'Two-colour cover; fluorescent pink and black.',
      deliveredAt: null,
      createdAt: '2026-10-09T10:05:00.000Z',
      updatedAt: '2026-10-09T10:05:00.000Z',
    },
    {
      id: 2,
      code: 'JOB-2002',
      clientId: 1,
      title: 'Limited edition tour posters',
      process: 'screen_print',
      status: 'quoted',
      quantity: 500,
      dueDate: '2026-10-16',
      notes: 'Numbered run; deckled edge trim.',
      deliveredAt: null,
      createdAt: '2026-10-06T14:20:00.000Z',
      updatedAt: '2026-10-07T09:12:00.000Z',
    },
    {
      id: 3,
      code: 'JOB-2003',
      clientId: 3,
      title: 'Festival wayfinding signage',
      process: 'screen_print',
      status: 'scheduled',
      quantity: 1200,
      dueDate: '2026-10-14',
      notes: 'Weatherproof board stock; three designs.',
      deliveredAt: null,
      createdAt: '2026-10-03T09:00:00.000Z',
      updatedAt: '2026-10-03T09:15:00.000Z',
    },
    {
      id: 4,
      code: 'JOB-2004',
      clientId: 2,
      title: 'Roastery label reprint',
      process: 'digital',
      status: 'in_progress',
      quantity: 800,
      dueDate: '2026-10-12',
      notes: 'Roll labels cut to 90 mm.',
      deliveredAt: null,
      createdAt: '2026-10-01T11:30:00.000Z',
      updatedAt: '2026-10-08T08:45:00.000Z',
    },
    {
      id: 5,
      code: 'JOB-2005',
      clientId: 4,
      title: 'Hardcover dust jackets',
      process: 'digital',
      status: 'quality_check',
      quantity: 300,
      dueDate: '2026-10-13',
      notes: 'Matte laminate; spine width 32 mm.',
      deliveredAt: null,
      createdAt: '2026-09-29T15:45:00.000Z',
      updatedAt: '2026-10-10T11:35:00.000Z',
    },
    {
      id: 6,
      code: 'JOB-2006',
      clientId: 2,
      title: 'Enamel signage set',
      process: 'screen_print',
      status: 'ready',
      quantity: 150,
      dueDate: '2026-10-15',
      notes: 'Four-colour enamel; kiln run complete.',
      deliveredAt: null,
      createdAt: '2026-09-25T08:30:00.000Z',
      updatedAt: '2026-10-06T11:05:00.000Z',
    },
  ],
  materials: [
    {
      id: 1,
      name: 'Mohawk Superfine Eggshell 270gsm',
      sku: 'PAP-270-SF',
      unit: 'sheets',
      onHand: 2400,
      reorderPoint: 500,
      notes: 'Primary poster stock.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-10-03T09:10:00.000Z',
    },
    {
      id: 2,
      name: 'Accent Opaque 120lb Cover',
      sku: 'PAP-120-AO',
      unit: 'sheets',
      onHand: 900,
      reorderPoint: 250,
      notes: 'Label and packaging stock.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-10-01T11:40:00.000Z',
    },
    {
      id: 3,
      name: 'French Paper Speckletone 80# Text',
      sku: 'PAP-80-SP',
      unit: 'sheets',
      onHand: 300,
      reorderPoint: 150,
      notes: 'Dust jacket and zine interiors.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-09-29T16:00:00.000Z',
    },
    {
      id: 4,
      name: 'Speedball Acrylic Ink Black',
      sku: 'INK-BLK-1L',
      unit: 'milliliters',
      onHand: 5000,
      reorderPoint: 1000,
      notes: 'Screen printing base black.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-01-06T08:10:00.000Z',
    },
    {
      id: 5,
      name: 'Speedball Acrylic Ink Process Cyan',
      sku: 'INK-CYN-1L',
      unit: 'milliliters',
      onHand: 4200,
      reorderPoint: 1000,
      notes: 'Four-colour process cyan.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-09-29T16:05:00.000Z',
    },
    {
      id: 6,
      name: 'Riso Fluorescent Pink Ink',
      sku: 'INK-RISO-PINK',
      unit: 'milliliters',
      onHand: 900,
      reorderPoint: 200,
      notes: 'Risograph spot colour.',
      createdAt: '2026-01-06T08:10:00.000Z',
      updatedAt: '2026-10-07T09:12:00.000Z',
    },
  ],
  bookings: [
    {
      id: 1,
      jobId: 3,
      pressId: 1,
      startsAt: '2026-10-12T09:00:00.000Z',
      endsAt: '2026-10-12T11:00:00.000Z',
      status: 'active',
      notes: 'Signage day one.',
      createdAt: '2026-10-03T09:20:00.000Z',
      updatedAt: '2026-10-03T09:20:00.000Z',
    },
    {
      id: 2,
      jobId: 4,
      pressId: 2,
      startsAt: '2026-10-11T13:00:00.000Z',
      endsAt: '2026-10-11T15:30:00.000Z',
      status: 'active',
      notes: 'Label reprint run.',
      createdAt: '2026-10-08T09:00:00.000Z',
      updatedAt: '2026-10-08T09:00:00.000Z',
    },
    {
      id: 3,
      jobId: 5,
      pressId: 2,
      startsAt: '2026-10-13T09:30:00.000Z',
      endsAt: '2026-10-13T11:00:00.000Z',
      status: 'active',
      notes: 'Late proof pass before quality check.',
      createdAt: '2026-10-09T16:20:00.000Z',
      updatedAt: '2026-10-09T16:20:00.000Z',
    },
    {
      id: 4,
      jobId: 2,
      pressId: 1,
      startsAt: '2026-10-16T10:00:00.000Z',
      endsAt: '2026-10-16T13:00:00.000Z',
      status: 'active',
      notes: 'Pencilled in before quote confirmation.',
      createdAt: '2026-10-11T08:20:00.000Z',
      updatedAt: '2026-10-11T08:20:00.000Z',
    },
    {
      id: 5,
      jobId: 1,
      pressId: 3,
      startsAt: '2026-10-17T09:00:00.000Z',
      endsAt: '2026-10-17T11:30:00.000Z',
      status: 'cancelled',
      notes: 'Cancelled; paper stock unavailable.',
      createdAt: '2026-10-10T15:00:00.000Z',
      updatedAt: '2026-10-10T15:10:00.000Z',
    },
    {
      id: 6,
      jobId: 6,
      pressId: 1,
      startsAt: '2026-10-06T09:00:00.000Z',
      endsAt: '2026-10-06T11:00:00.000Z',
      status: 'completed',
      notes: 'Enamel plates completed.',
      createdAt: '2026-10-01T09:00:00.000Z',
      updatedAt: '2026-10-06T11:05:00.000Z',
    },
  ],
  reservations: [
    {
      id: 1,
      jobId: 3,
      materialId: 1,
      quantity: 1200,
      status: 'active',
      createdAt: '2026-10-03T09:10:00.000Z',
      releasedAt: null,
      updatedAt: '2026-10-03T09:10:00.000Z',
    },
    {
      id: 2,
      jobId: 4,
      materialId: 2,
      quantity: 400,
      status: 'active',
      createdAt: '2026-10-01T11:40:00.000Z',
      releasedAt: null,
      updatedAt: '2026-10-01T11:40:00.000Z',
    },
    {
      id: 3,
      jobId: 5,
      materialId: 3,
      quantity: 260,
      status: 'active',
      createdAt: '2026-09-29T16:00:00.000Z',
      releasedAt: null,
      updatedAt: '2026-09-29T16:00:00.000Z',
    },
    {
      id: 4,
      jobId: 5,
      materialId: 5,
      quantity: 600,
      status: 'active',
      createdAt: '2026-09-29T16:05:00.000Z',
      releasedAt: null,
      updatedAt: '2026-09-29T16:05:00.000Z',
    },
    {
      id: 5,
      jobId: 2,
      materialId: 6,
      quantity: 300,
      status: 'released',
      createdAt: '2026-10-06T14:30:00.000Z',
      releasedAt: '2026-10-07T09:12:00.000Z',
      updatedAt: '2026-10-07T09:12:00.000Z',
    },
  ],
  activity: [
    {
      id: 1,
      type: 'client_created',
      entityType: 'client',
      entityId: 1,
      message: 'Client Nordwind Print Collective added to the desk',
      actor: 'Nadia Osei',
      createdAt: '2026-09-18T09:15:00.000Z',
    },
    {
      id: 2,
      type: 'client_created',
      entityType: 'client',
      entityId: 2,
      message: 'Client Atlas Coffee Roasters added to the desk',
      actor: 'Nadia Osei',
      createdAt: '2026-09-19T10:02:00.000Z',
    },
    {
      id: 3,
      type: 'client_created',
      entityType: 'client',
      entityId: 3,
      message: 'Client Meridian Arts Festival added to the desk',
      actor: 'Miles Tran',
      createdAt: '2026-09-20T12:40:00.000Z',
    },
    {
      id: 4,
      type: 'client_created',
      entityType: 'client',
      entityId: 4,
      message: 'Client Cedar & Salt Publishing added to the desk',
      actor: 'Miles Tran',
      createdAt: '2026-09-21T15:25:00.000Z',
    },
    {
      id: 5,
      type: 'job_created',
      entityType: 'job',
      entityId: 6,
      message: 'Job JOB-2006 created for Atlas Coffee Roasters',
      actor: 'Nadia Osei',
      createdAt: '2026-09-25T08:30:00.000Z',
    },
    {
      id: 6,
      type: 'job_created',
      entityType: 'job',
      entityId: 5,
      message: 'Job JOB-2005 created for Cedar & Salt Publishing',
      actor: 'Miles Tran',
      createdAt: '2026-09-29T15:45:00.000Z',
    },
    {
      id: 7,
      type: 'reservation_created',
      entityType: 'reservation',
      entityId: 3,
      message: 'Reserved 260 sheets of French Paper Speckletone 80# Text for JOB-2005',
      actor: 'Miles Tran',
      createdAt: '2026-09-29T16:00:00.000Z',
    },
    {
      id: 8,
      type: 'reservation_created',
      entityType: 'reservation',
      entityId: 4,
      message: 'Reserved 600 milliliters of Speedball Acrylic Ink Process Cyan for JOB-2005',
      actor: 'Miles Tran',
      createdAt: '2026-09-29T16:05:00.000Z',
    },
    {
      id: 9,
      type: 'booking_created',
      entityType: 'booking',
      entityId: 6,
      message: 'Booking 6 added on Verde SP-20 for JOB-2006',
      actor: 'Nadia Osei',
      createdAt: '2026-10-01T09:00:00.000Z',
    },
    {
      id: 10,
      type: 'job_created',
      entityType: 'job',
      entityId: 4,
      message: 'Job JOB-2004 created for Atlas Coffee Roasters',
      actor: 'Nadia Osei',
      createdAt: '2026-10-01T11:30:00.000Z',
    },
    {
      id: 11,
      type: 'reservation_created',
      entityType: 'reservation',
      entityId: 2,
      message: 'Reserved 400 sheets of Accent Opaque 120lb Cover for JOB-2004',
      actor: 'Nadia Osei',
      createdAt: '2026-10-01T11:40:00.000Z',
    },
    {
      id: 12,
      type: 'job_created',
      entityType: 'job',
      entityId: 3,
      message: 'Job JOB-2003 created for Meridian Arts Festival',
      actor: 'Miles Tran',
      createdAt: '2026-10-03T09:00:00.000Z',
    },
    {
      id: 13,
      type: 'reservation_created',
      entityType: 'reservation',
      entityId: 1,
      message: 'Reserved 1200 sheets of Mohawk Superfine Eggshell 270gsm for JOB-2003',
      actor: 'Miles Tran',
      createdAt: '2026-10-03T09:10:00.000Z',
    },
    {
      id: 14,
      type: 'job_status_changed',
      entityType: 'job',
      entityId: 3,
      message: 'Job JOB-2003 moved from quoted to scheduled',
      actor: 'Miles Tran',
      createdAt: '2026-10-03T09:15:00.000Z',
    },
    {
      id: 15,
      type: 'booking_created',
      entityType: 'booking',
      entityId: 1,
      message:
        'Booking 1 confirmed for JOB-2003 on Verde SP-20 from 2026-10-12T09:00:00.000Z to 2026-10-12T11:00:00.000Z',
      actor: 'Miles Tran',
      createdAt: '2026-10-03T09:20:00.000Z',
    },
    {
      id: 16,
      type: 'job_status_changed',
      entityType: 'job',
      entityId: 6,
      message: 'Job JOB-2006 moved from quality_check to ready',
      actor: 'Nadia Osei',
      createdAt: '2026-10-06T11:05:00.000Z',
    },
    {
      id: 17,
      type: 'job_created',
      entityType: 'job',
      entityId: 2,
      message: 'Job JOB-2002 created for Nordwind Print Collective',
      actor: 'Nadia Osei',
      createdAt: '2026-10-06T14:20:00.000Z',
    },
    {
      id: 18,
      type: 'reservation_created',
      entityType: 'reservation',
      entityId: 5,
      message: 'Reserved 300 milliliters of Riso Fluorescent Pink Ink for JOB-2002',
      actor: 'Nadia Osei',
      createdAt: '2026-10-06T14:30:00.000Z',
    },
    {
      id: 19,
      type: 'reservation_released',
      entityType: 'reservation',
      entityId: 5,
      message: 'Released 300 milliliters of Riso Fluorescent Pink Ink from JOB-2002',
      actor: 'Miles Tran',
      createdAt: '2026-10-07T09:12:00.000Z',
    },
    {
      id: 20,
      type: 'job_status_changed',
      entityType: 'job',
      entityId: 4,
      message: 'Job JOB-2004 moved from scheduled to in_progress',
      actor: 'Miles Tran',
      createdAt: '2026-10-08T08:45:00.000Z',
    },
    {
      id: 21,
      type: 'booking_created',
      entityType: 'booking',
      entityId: 2,
      message: 'Booking 2 added on Cirrus Digital 4800 for JOB-2004',
      actor: 'Miles Tran',
      createdAt: '2026-10-08T09:00:00.000Z',
    },
    {
      id: 22,
      type: 'job_created',
      entityType: 'job',
      entityId: 1,
      message: 'Job JOB-2001 created for Cedar & Salt Publishing',
      actor: 'Nadia Osei',
      createdAt: '2026-10-09T10:05:00.000Z',
    },
    {
      id: 23,
      type: 'booking_created',
      entityType: 'booking',
      entityId: 3,
      message: 'Booking 3 added on Cirrus Digital 4800 for JOB-2005',
      actor: 'Nadia Osei',
      createdAt: '2026-10-09T16:20:00.000Z',
    },
    {
      id: 24,
      type: 'job_status_changed',
      entityType: 'job',
      entityId: 5,
      message: 'Job JOB-2005 moved from in_progress to quality_check',
      actor: 'Miles Tran',
      createdAt: '2026-10-10T11:35:00.000Z',
    },
    {
      id: 25,
      type: 'booking_cancelled',
      entityType: 'booking',
      entityId: 5,
      message: 'Booking 5 cancelled for JOB-2001 on Riso SF 9450',
      actor: 'Nadia Osei',
      createdAt: '2026-10-10T15:10:00.000Z',
    },
    {
      id: 26,
      type: 'booking_created',
      entityType: 'booking',
      entityId: 4,
      message: 'Booking 4 added on Verde SP-20 for JOB-2002',
      actor: 'Nadia Osei',
      createdAt: '2026-10-11T08:20:00.000Z',
    },
  ],
};

/**
 * Exact conflict window available for end-to-end scheduling tests: press 1 is
 * booked from 09:00 to 11:00 UTC on 2026-10-12 by seeded booking 1.
 */
export const SEED_CONFLICT = Object.freeze({
  bookingId: 1,
  pressId: 1,
  pressName: 'Verde SP-20',
  jobId: 3,
  jobCode: 'JOB-2003',
  startsAt: '2026-10-12T09:00:00.000Z',
  endsAt: '2026-10-12T11:00:00.000Z',
});

/** The seeded low-stock material (available 40 <= reorder point 150). */
export const SEED_LOW_STOCK = Object.freeze({
  materialId: 3,
  sku: 'PAP-80-SP',
  available: 40,
  reorderPoint: 150,
  unit: 'sheets' as const,
});

/* -------------------------------------------------------------------------- */
/* Database handle                                                            */
/* -------------------------------------------------------------------------- */

export interface CreateDatabaseOptions {
  /** Seed deterministic demo data when the database is empty (default true). */
  seed?: boolean;
  /** Actor name recorded on activity rows written through this handle. */
  actor?: string;
}

export type TransitionOptions = {
  note?: string | null;
};

/**
 * Typed, synchronous handle over the Inkline SQLite database.
 *
 * Create it with `createDatabase()`. Lists return plain arrays; lookups return
 * `null` when a record does not exist. Mutations validate their input and throw
 * {@link DomainError} with stable codes:
 * `VALIDATION_ERROR` (400), `NOT_FOUND` (404), `DUPLICATE` (409),
 * `INVALID_TRANSITION` / `BOOKING_CONFLICT` / `INSUFFICIENT_STOCK` (409).
 */
export class InklineDatabase {
  private readonly raw: Sqlite.Database;
  private readonly actor: string;
  private readonly databaseFile: string;

  constructor(filename: string, options: CreateDatabaseOptions = {}) {
    this.databaseFile = filename;
    this.actor = options.actor ?? DEFAULT_ACTOR;

    if (filename !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    }

    this.raw = new Sqlite(filename);
    this.raw.pragma('foreign_keys = ON');
    this.raw.pragma('busy_timeout = 5000');
    if (filename !== ':memory:') {
      this.raw.pragma('journal_mode = WAL');
    }
    this.raw.pragma('synchronous = NORMAL');
  }

  /** Absolute path (or `:memory:`) this handle is connected to. */
  get file(): string {
    return this.databaseFile;
  }

  get isOpen(): boolean {
    return this.raw.open;
  }

  /** Applies migrations and seeds an empty database; safe to call repeatedly. */
  initialize(): void {
    this.migrate();
    this.seedIfEmpty();
  }

  /** Applies pending schema migrations (idempotent, tracked via `user_version`). */
  migrate(): void {
    const current = Number(this.raw.pragma('user_version', { simple: true }) ?? 0);
    for (let version = current; version < MIGRATIONS.length; version += 1) {
      const migration = MIGRATIONS[version];
      if (migration === undefined) {
        break;
      }
      const apply = this.raw.transaction(() => {
        this.raw.exec(migration);
        this.raw.pragma(`user_version = ${version + 1}`);
      });
      apply.immediate();
    }
  }

  /**
   * Inserts the deterministic seed bundle only when every core table is empty.
   * Re-running it on an existing database (including after close/reopen) is a
   * no-op, so records are never duplicated.
   */
  seedIfEmpty(): boolean {
    const counts = this.stmt<[], { total: number }>(
      `SELECT (
         (SELECT COUNT(*) FROM clients) + (SELECT COUNT(*) FROM jobs) +
         (SELECT COUNT(*) FROM presses) + (SELECT COUNT(*) FROM materials) +
         (SELECT COUNT(*) FROM bookings) + (SELECT COUNT(*) FROM reservations) +
         (SELECT COUNT(*) FROM activity)
       ) AS total`,
    ).get();
    if (counts === undefined || counts.total > 0) {
      return false;
    }

    const insertClient = this.stmt<
      [number, string, string | null, string | null, string | null, string | null, string, string]
    >(
      `INSERT INTO clients (id, name, company, email, phone, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertPress = this.stmt<
      [
        number,
        string,
        string | null,
        string,
        number,
        number,
        number,
        string,
        string | null,
        string,
        string,
      ]
    >(
      `INSERT INTO presses (id, name, model, process, max_sheet_width_mm, max_sheet_height_mm,
                            hourly_rate, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertJob = this.stmt<
      [
        number,
        string,
        number,
        string,
        string,
        string,
        number,
        string,
        string | null,
        string | null,
        string,
        string,
      ]
    >(
      `INSERT INTO jobs (id, code, client_id, title, process, status, quantity, due_date,
                         notes, delivered_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMaterial = this.stmt<
      [number, string, string, string, number, number, string | null, string, string]
    >(
      `INSERT INTO materials (id, name, sku, unit, on_hand, reorder_point, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertBooking = this.stmt<
      [number, number, number, string, string, string, string | null, string, string]
    >(
      `INSERT INTO bookings (id, job_id, press_id, starts_at, ends_at, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertReservation = this.stmt<
      [number, number, number, number, string, string, string | null, string]
    >(
      `INSERT INTO reservations (id, job_id, material_id, quantity, status, created_at, released_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertActivity = this.stmt<
      [number, string, string, number, string, string, string]
    >(
      `INSERT INTO activity (id, type, entity_type, entity_id, message, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    const runSeed = this.raw.transaction(() => {
      for (const client of SEED.clients) {
        insertClient.run(
          client.id,
          client.name,
          client.company,
          client.email,
          client.phone,
          client.notes,
          client.createdAt,
          client.updatedAt,
        );
      }
      for (const press of SEED.presses) {
        insertPress.run(
          press.id,
          press.name,
          press.model,
          press.process,
          press.maxSheetWidthMm,
          press.maxSheetHeightMm,
          press.hourlyRate,
          press.status,
          press.notes,
          press.createdAt,
          press.updatedAt,
        );
      }
      for (const job of SEED.jobs) {
        insertJob.run(
          job.id,
          job.code,
          job.clientId,
          job.title,
          job.process,
          job.status,
          job.quantity,
          job.dueDate,
          job.notes,
          job.deliveredAt,
          job.createdAt,
          job.updatedAt,
        );
      }
      for (const material of SEED.materials) {
        insertMaterial.run(
          material.id,
          material.name,
          material.sku,
          material.unit,
          material.onHand,
          material.reorderPoint,
          material.notes,
          material.createdAt,
          material.updatedAt,
        );
      }
      for (const booking of SEED.bookings) {
        insertBooking.run(
          booking.id,
          booking.jobId,
          booking.pressId,
          booking.startsAt,
          booking.endsAt,
          booking.status,
          booking.notes,
          booking.createdAt,
          booking.updatedAt,
        );
      }
      for (const reservation of SEED.reservations) {
        insertReservation.run(
          reservation.id,
          reservation.jobId,
          reservation.materialId,
          reservation.quantity,
          reservation.status,
          reservation.createdAt,
          reservation.releasedAt,
          reservation.updatedAt,
        );
      }
      for (const activityRow of SEED.activity) {
        insertActivity.run(
          activityRow.id,
          activityRow.type,
          activityRow.entityType,
          activityRow.entityId,
          activityRow.message,
          activityRow.actor,
          activityRow.createdAt,
        );
      }
    });
    runSeed.immediate();
    return true;
  }

  /** Closes the underlying connection. Safe to call once. */
  close(): void {
    if (this.raw.open) {
      this.raw.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Clients                                                             */
  /* ------------------------------------------------------------------ */

  listClients(options: { search?: string } = {}): Client[] {
    const search = options.search?.trim();
    if (search !== undefined && search.length > 0) {
      const pattern = likePattern(search);
      return this.stmt<[string, string, string], ClientRow>(
        `${CLIENT_SELECT}
         WHERE c.name LIKE ? ESCAPE '\\' OR c.company LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\'
         ORDER BY c.name COLLATE NOCASE, c.id`,
      )
        .all(pattern, pattern, pattern)
        .map(mapClient);
    }
    return this.stmt<[], ClientRow>(
      `${CLIENT_SELECT} ORDER BY c.name COLLATE NOCASE, c.id`,
    )
      .all()
      .map(mapClient);
  }

  getClient(id: number): Client | null {
    const row = this.getClientRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : mapClient(row);
  }

  createClient(payload: CreateClientPayload): Client {
    const input: Partial<CreateClientPayload> = payload ?? {};
    const name = assertNonEmptyString(input.name, 'name');
    const company = nullableString(input.company, 'company');
    const email = nullableEmail(input.email, 'email');
    const phone = nullableString(input.phone, 'phone');
    const notes = nullableString(input.notes, 'notes');
    const now = nowIso();

    return this.immediateTransaction(() => {
      const info = this.stmt<
        [string, string | null, string | null, string | null, string | null, string, string]
      >(
        `INSERT INTO clients (name, company, email, phone, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(name, company, email, phone, notes, now, now);
      const id = Number(info.lastInsertRowid);
      this.recordActivity('client_created', 'client', id, `Client ${name} added to the desk`);
      return this.requireClient(id);
    });
  }

  updateClient(id: number, payload: UpdateClientPayload): Client {
    const clientId = assertPositiveInteger(id, 'id');
    const input: Partial<UpdateClientPayload> = payload ?? {};
    const existing = this.requireClientRow(clientId);

    const sets: string[] = [];
    const params: unknown[] = [];
    const changed: string[] = [];
    if (input.name !== undefined) {
      sets.push('name = ?');
      params.push(assertNonEmptyString(input.name, 'name'));
      changed.push('name');
    }
    if (input.company !== undefined) {
      sets.push('company = ?');
      params.push(nullableString(input.company, 'company'));
      changed.push('company');
    }
    if (input.email !== undefined) {
      sets.push('email = ?');
      params.push(nullableEmail(input.email, 'email'));
      changed.push('email');
    }
    if (input.phone !== undefined) {
      sets.push('phone = ?');
      params.push(nullableString(input.phone, 'phone'));
      changed.push('phone');
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      params.push(nullableString(input.notes, 'notes'));
      changed.push('notes');
    }

    if (sets.length === 0) {
      return mapClient(existing);
    }

    params.push(nowIso(), clientId);
    this.immediateTransaction(() => {
      this.stmt<unknown[], unknown>(
        `UPDATE clients SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`,
      ).run(...params);
      this.recordActivity(
        'client_updated',
        'client',
        clientId,
        `Client ${existing.name} updated (${changed.join(', ')})`,
      );
    });
    return this.requireClient(clientId);
  }

  /* ------------------------------------------------------------------ */
  /* Jobs                                                                */
  /* ------------------------------------------------------------------ */

  listJobs(filters: JobFilters = {}): JobListItem[] {
    const { clause, params } = this.buildJobWhere(filters);
    return this.stmt<unknown[], JobRow>(
      `${JOB_SELECT}${clause} ORDER BY j.due_date ASC, j.id ASC`,
    )
      .all(...params)
      .map(mapJob);
  }

  getJob(id: number): JobDetail | null {
    const row = this.getJobRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : this.hydrateJob(row);
  }

  getJobByCode(code: string): JobDetail | null {
    const normalized = assertNonEmptyString(code, 'code');
    const row = this.stmt<[string], JobRow>(`${JOB_SELECT} WHERE j.code = ?`).get(normalized);
    return row === undefined ? null : this.hydrateJob(row);
  }

  createJob(payload: CreateJobPayload): JobDetail {
    const input: Partial<CreateJobPayload> = payload ?? {};
    const clientId = assertPositiveInteger(input.clientId, 'clientId');
    const title = assertNonEmptyString(input.title, 'title');
    const process = parseProcessType(input.process);
    const quantity = assertPositiveInteger(input.quantity, 'quantity');
    const dueDate = assertValidIsoDate(input.dueDate, 'dueDate');
    const notes = nullableString(input.notes, 'notes');
    const now = nowIso();

    return this.immediateTransaction(() => {
      const client = this.requireClientRow(clientId);
      const latest = this.stmt<[], { next_code: number | null }>(
        `SELECT MAX(CAST(SUBSTR(code, 5) AS INTEGER)) AS next_code
         FROM jobs WHERE code LIKE 'JOB-%'`,
      ).get();
      const code = `JOB-${latest?.next_code == null ? 2001 : latest.next_code + 1}`;
      const info = this.stmt<
        [string, number, string, string, number, string, string | null, string, string]
      >(
        `INSERT INTO jobs (code, client_id, title, process, status, quantity, due_date, notes,
                           created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
      ).run(code, clientId, title, process, quantity, dueDate, notes, now, now);
      const id = Number(info.lastInsertRowid);
      this.recordActivity('job_created', 'job', id, `Job ${code} created for ${client.name}`);
      return this.requireJobDetail(id);
    });
  }

  updateJob(id: number, payload: UpdateJobPayload): JobDetail {
    const jobId = assertPositiveInteger(id, 'id');
    const input: Partial<UpdateJobPayload> = payload ?? {};
    const existing = this.requireJobRow(jobId);

    const sets: string[] = [];
    const params: unknown[] = [];
    const changed: string[] = [];
    if (input.clientId !== undefined) {
      const clientId = assertPositiveInteger(input.clientId, 'clientId');
      this.requireClientRow(clientId);
      sets.push('client_id = ?');
      params.push(clientId);
      changed.push('client');
    }
    if (input.title !== undefined) {
      sets.push('title = ?');
      params.push(assertNonEmptyString(input.title, 'title'));
      changed.push('title');
    }
    if (input.process !== undefined) {
      sets.push('process = ?');
      params.push(parseProcessType(input.process));
      changed.push('process');
    }
    if (input.quantity !== undefined) {
      sets.push('quantity = ?');
      params.push(assertPositiveInteger(input.quantity, 'quantity'));
      changed.push('quantity');
    }
    if (input.dueDate !== undefined) {
      sets.push('due_date = ?');
      params.push(assertValidIsoDate(input.dueDate, 'dueDate'));
      changed.push('dueDate');
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      params.push(nullableString(input.notes, 'notes'));
      changed.push('notes');
    }

    if (sets.length === 0) {
      return this.requireJobDetail(jobId);
    }

    params.push(nowIso(), jobId);
    this.immediateTransaction(() => {
      this.stmt<unknown[], unknown>(
        `UPDATE jobs SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`,
      ).run(...params);
      this.recordActivity(
        'job_updated',
        'job',
        jobId,
        `Job ${existing.code} updated (${changed.join(', ')})`,
      );
    });
    return this.requireJobDetail(jobId);
  }

  /**
   * Validates and applies a status transition inside a transaction, stamps
   * `delivered_at` when the job is delivered and appends an activity row.
   */
  transitionJob(id: number, nextStatus: JobStatus, options: TransitionOptions = {}): JobDetail {
    const jobId = assertPositiveInteger(id, 'id');
    const status = parseJobStatus(nextStatus, 'status');
    const note = nullableString(options.note, 'note');

    return this.immediateTransaction(() => {
      const job = this.requireJobRow(jobId);
      const from = parseJobStatus(job.status);
      assertTransition(from, status);
      const now = nowIso();
      const deliveredAt = status === 'delivered' ? now : job.delivered_at;
      this.stmt<[string, string | null, string, number]>(
        `UPDATE jobs SET status = ?, delivered_at = ?, updated_at = ? WHERE id = ?`,
      ).run(status, deliveredAt, now, jobId);
      const suffix = note === null ? '' : ` — ${note}`;
      this.recordActivity(
        'job_status_changed',
        'job',
        jobId,
        `Job ${job.code} moved from ${from} to ${status}${suffix}`,
      );
      return this.requireJobDetail(jobId);
    });
  }

  /** Alias of {@link transitionJob} for callers that speak in status updates. */
  updateJobStatus(id: number, nextStatus: JobStatus, options: TransitionOptions = {}): JobDetail {
    return this.transitionJob(id, nextStatus, options);
  }

  /* ------------------------------------------------------------------ */
  /* Presses                                                             */
  /* ------------------------------------------------------------------ */

  listPresses(): Press[] {
    return this.stmt<[], PressRow>(`${PRESS_SELECT} ORDER BY p.id ASC`).all().map(mapPress);
  }

  getPress(id: number): Press | null {
    const row = this.getPressRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : mapPress(row);
  }

  /* ------------------------------------------------------------------ */
  /* Bookings                                                            */
  /* ------------------------------------------------------------------ */

  listBookings(filters: BookingFilters = {}): Booking[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.pressId !== undefined) {
      conditions.push('b.press_id = ?');
      params.push(assertPositiveInteger(filters.pressId, 'pressId'));
    }
    if (filters.jobId !== undefined) {
      conditions.push('b.job_id = ?');
      params.push(assertPositiveInteger(filters.jobId, 'jobId'));
    }
    if (filters.status !== undefined) {
      conditions.push('b.status = ?');
      params.push(parseBookingStatus(filters.status));
    }
    if (filters.from !== undefined) {
      conditions.push('b.ends_at > ?');
      params.push(toUtcIsoString(filters.from, 'from'));
    }
    if (filters.to !== undefined) {
      conditions.push('b.starts_at < ?');
      params.push(toUtcIsoString(filters.to, 'to'));
    }
    const clause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    return this.stmt<unknown[], BookingRow>(
      `${BOOKING_SELECT}${clause} ORDER BY b.starts_at ASC, b.id ASC`,
    )
      .all(...params)
      .map(mapBooking);
  }

  getBooking(id: number): Booking | null {
    const row = this.getBookingRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : mapBooking(row);
  }

  /**
   * Creates an active booking. Rejects overlapping active bookings on the same
   * press and on the same job (`BOOKING_CONFLICT`); touching intervals are fine.
   */
  createBooking(payload: CreateBookingPayload): Booking {
    const input: Partial<CreateBookingPayload> = payload ?? {};
    const jobId = assertPositiveInteger(input.jobId, 'jobId');
    const pressId = assertPositiveInteger(input.pressId, 'pressId');
    const startsAt = toUtcIsoString(input.startsAt, 'startsAt');
    const endsAt = toUtcIsoString(input.endsAt, 'endsAt');
    if (requireIsoInstant(startsAt, 'startsAt') >= requireIsoInstant(endsAt, 'endsAt')) {
      throw validationError('endsAt must be after startsAt', { startsAt, endsAt });
    }
    const notes = nullableString(input.notes, 'notes');
    const now = nowIso();

    return this.immediateTransaction(() => {
      const job = this.requireJobRow(jobId);
      const jobStatus = parseJobStatus(job.status);
      if (isTerminalJobStatus(jobStatus)) {
        throw validationError(
          `Job ${job.code} is ${jobStatus} and cannot receive new bookings`,
          { jobId, status: jobStatus },
        );
      }
      const press = this.requirePressRow(pressId);
      const pressStatus = parsePressStatus(press.status);
      if (pressStatus !== 'available') {
        throw validationError(`Press ${press.name} is ${pressStatus} and not bookable`, {
          pressId,
          status: pressStatus,
        });
      }

      const pressConflict = this.findConflictingBooking('press_id', pressId, startsAt, endsAt);
      if (pressConflict !== null) {
        throw bookingConflictError(
          'press',
          `Press ${press.name} is already booked from ${pressConflict.starts_at} to ${pressConflict.ends_at}`,
          {
            pressId,
            conflictingBookingId: pressConflict.id,
            conflictingJobId: pressConflict.job_id,
            startsAt,
            endsAt,
          },
        );
      }

      const jobConflict = this.findConflictingBooking('job_id', jobId, startsAt, endsAt);
      if (jobConflict !== null) {
        throw bookingConflictError(
          'job',
          `Job ${job.code} already has a booking from ${jobConflict.starts_at} to ${jobConflict.ends_at}`,
          {
            jobId,
            conflictingBookingId: jobConflict.id,
            conflictingPressId: jobConflict.press_id,
            startsAt,
            endsAt,
          },
        );
      }

      const info = this.stmt<
        [number, number, string, string, string | null, string, string]
      >(
        `INSERT INTO bookings (job_id, press_id, starts_at, ends_at, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
      ).run(jobId, pressId, startsAt, endsAt, notes, now, now);
      const bookingId = Number(info.lastInsertRowid);
      this.recordActivity(
        'booking_created',
        'booking',
        bookingId,
        `Booking ${bookingId} confirmed for ${job.code} on ${press.name} from ${startsAt} to ${endsAt}`,
      );
      return this.requireBooking(bookingId);
    });
  }

  /** Cancels an active booking; cancelling twice is a validation error. */
  cancelBooking(id: number): Booking {
    const bookingId = assertPositiveInteger(id, 'id');
    return this.immediateTransaction(() => {
      const booking = this.requireBookingRow(bookingId);
      const status = parseBookingStatus(booking.status);
      if (status !== 'active') {
        throw validationError(`Booking ${bookingId} is ${status} and cannot be cancelled`, {
          bookingId,
          status,
        });
      }
      const now = nowIso();
      this.stmt<[string, number]>(
        `UPDATE bookings SET status = 'cancelled', updated_at = ? WHERE id = ?`,
      ).run(now, bookingId);
      this.recordActivity(
        'booking_cancelled',
        'booking',
        bookingId,
        `Booking ${bookingId} cancelled for ${booking.job_code} on ${booking.press_name}`,
      );
      return this.requireBooking(bookingId);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Materials and reservations                                          */
  /* ------------------------------------------------------------------ */

  listMaterials(): Material[] {
    return this.stmt<[], MaterialRow>(`${MATERIAL_SELECT} ORDER BY m.name COLLATE NOCASE, m.id`)
      .all()
      .map(mapMaterial);
  }

  getMaterial(id: number): Material | null {
    const row = this.getMaterialRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : mapMaterial(row);
  }

  createMaterial(payload: CreateMaterialPayload): Material {
    const input: Partial<CreateMaterialPayload> = payload ?? {};
    const name = assertNonEmptyString(input.name, 'name');
    const sku = assertNonEmptyString(input.sku, 'sku');
    const unit = parseMaterialUnit(input.unit);
    const onHand = assertNonNegativeNumber(input.onHand, 'onHand');
    const reorderPoint = assertNonNegativeNumber(input.reorderPoint, 'reorderPoint');
    const now = nowIso();

    return this.immediateTransaction(() => {
      const duplicate = this.stmt<[string], { id: number }>(
        `SELECT id FROM materials WHERE sku = ?`,
      ).get(sku);
      if (duplicate !== undefined) {
        throw duplicateError('material', 'sku', sku);
      }
      const info = this.stmt<[string, string, string, number, number, string, string]>(
        `INSERT INTO materials (name, sku, unit, on_hand, reorder_point, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(name, sku, unit, onHand, reorderPoint, now, now);
      const id = Number(info.lastInsertRowid);
      this.recordActivity(
        'material_created',
        'material',
        id,
        `Material ${name} (${sku}) added with ${formatAmount(onHand)} ${unit} on hand`,
      );
      return this.requireMaterial(id);
    });
  }

  listReservations(filters: ReservationFilters = {}): Reservation[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.jobId !== undefined) {
      conditions.push('r.job_id = ?');
      params.push(assertPositiveInteger(filters.jobId, 'jobId'));
    }
    if (filters.materialId !== undefined) {
      conditions.push('r.material_id = ?');
      params.push(assertPositiveInteger(filters.materialId, 'materialId'));
    }
    if (filters.status !== undefined) {
      conditions.push('r.status = ?');
      params.push(parseReservationStatus(filters.status));
    }
    const clause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    return this.stmt<unknown[], ReservationRow>(
      `${RESERVATION_SELECT}${clause} ORDER BY r.created_at ASC, r.id ASC`,
    )
      .all(...params)
      .map(mapReservation);
  }

  getReservation(id: number): Reservation | null {
    const row = this.getReservationRow(assertPositiveInteger(id, 'id'));
    return row === null ? null : mapReservation(row);
  }

  /**
   * Reserves material for a job inside a transaction. Enforces
   * `sum(active reservations) + quantity <= on_hand`; throws
   * `INSUFFICIENT_STOCK` (409) when the request would oversell the stock.
   */
  createReservation(payload: CreateReservationPayload): Reservation {
    const input: Partial<CreateReservationPayload> = payload ?? {};
    const jobId = assertPositiveInteger(input.jobId, 'jobId');
    const materialId = assertPositiveInteger(input.materialId, 'materialId');
    const quantity = assertPositiveNumber(input.quantity, 'quantity');
    const now = nowIso();

    return this.immediateTransaction(() => {
      const job = this.requireJobRow(jobId);
      const jobStatus = parseJobStatus(job.status);
      if (isTerminalJobStatus(jobStatus)) {
        throw validationError(
          `Job ${job.code} is ${jobStatus} and cannot reserve materials`,
          { jobId, status: jobStatus },
        );
      }
      const material = this.requireMaterialRow(materialId);
      const reserved = this.sumActiveReserved(materialId);
      const available = material.on_hand - reserved;
      if (quantity - available > EPSILON) {
        throw insufficientStockError(
          `Only ${formatAmount(Math.max(available, 0))} ${material.unit} of ${material.name} available`,
          {
            materialId,
            materialName: material.name,
            requested: quantity,
            available: Math.max(available, 0),
            unit: material.unit,
          },
        );
      }
      const info = this.stmt<[number, number, number, string, string]>(
        `INSERT INTO reservations (job_id, material_id, quantity, status, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?)`,
      ).run(jobId, materialId, quantity, now, now);
      const id = Number(info.lastInsertRowid);
      this.recordActivity(
        'reservation_created',
        'reservation',
        id,
        `Reserved ${formatAmount(quantity)} ${material.unit} of ${material.name} for ${job.code}`,
      );
      return this.requireReservation(id);
    });
  }

  /** Releases an active reservation, returning the quantity to stock. */
  releaseReservation(id: number): Reservation {
    const reservationId = assertPositiveInteger(id, 'id');
    return this.immediateTransaction(() => {
      const reservation = this.requireReservationRow(reservationId);
      const status = parseReservationStatus(reservation.status);
      if (status !== 'active') {
        throw validationError(`Reservation ${reservationId} is already ${status}`, {
          reservationId,
          status,
        });
      }
      const now = nowIso();
      this.stmt<[string, string, number]>(
        `UPDATE reservations SET status = 'released', released_at = ?, updated_at = ? WHERE id = ?`,
      ).run(now, now, reservationId);
      this.recordActivity(
        'reservation_released',
        'reservation',
        reservationId,
        `Released ${formatAmount(reservation.quantity)} ${reservation.material_unit} of ${reservation.material_name} from ${reservation.job_code}`,
      );
      return this.requireReservation(reservationId);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Activity, dashboard and analytics                                   */
  /* ------------------------------------------------------------------ */

  listRecentActivity(limit = 10): Activity[] {
    const safeLimit = assertPositiveInteger(limit, 'limit');
    return this.stmt<[number], ActivityRow>(
      `${ACTIVITY_SELECT} ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    )
      .all(safeLimit)
      .map(mapActivity);
  }

  listActivityFor(
    entityType: ActivityEntityType,
    entityId: number,
    limit = 50,
  ): Activity[] {
    const safeEntity = assertOneOfActivityEntity(entityType);
    const safeId = assertPositiveInteger(entityId, 'entityId');
    const safeLimit = assertPositiveInteger(limit, 'limit');
    return this.stmt<[string, number, number], ActivityRow>(
      `${ACTIVITY_SELECT}
       WHERE a.entity_type = ? AND a.entity_id = ?
       ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    )
      .all(safeEntity, safeId, safeLimit)
      .map(mapActivity);
  }

  getDashboardSummary(): DashboardSummary {
    const now = nowIso();
    const today = now.slice(0, 10);
    const weekAhead = addDays(today, 7);

    const totalClients = this.countOf('clients');
    const totalJobs = this.countOf('jobs');
    const jobsByStatus = zeroJobCounts();
    for (const row of this.stmt<[], { status: string; count: number }>(
      `SELECT status, COUNT(*) AS count FROM jobs GROUP BY status`,
    ).all()) {
      jobsByStatus[parseJobStatus(row.status)] = row.count;
    }
    const activeBookings = this.stmt<[], { count: number }>(
      `SELECT COUNT(*) AS count FROM bookings WHERE status = 'active'`,
    ).get()?.count ?? 0;
    const upcomingBookings = this.stmt<[string, number], BookingRow>(
      `${BOOKING_SELECT} WHERE b.status = 'active' AND b.ends_at >= ?
       ORDER BY b.starts_at ASC, b.id ASC LIMIT ?`,
    )
      .all(now, 5)
      .map(mapBooking);
    const materials = this.listMaterials();
    const lowStockMaterials = materials.filter((material) => material.lowStock);
    const dueSoon = this.listJobs({ dueAfter: today, dueBefore: weekAhead }).filter(
      (job) => !isTerminalJobStatus(job.status),
    );

    return {
      totalClients,
      totalJobs,
      activeJobs: totalJobs - jobsByStatus.delivered - jobsByStatus.cancelled,
      jobsByStatus,
      activeBookings,
      upcomingBookings,
      lowStockMaterials,
      dueSoon,
      recentActivity: this.listRecentActivity(8),
    };
  }

  getAnalyticsSummary(): AnalyticsSummary {
    const jobsByStatus = zeroJobCounts();
    for (const row of this.stmt<[], { status: string; count: number }>(
      `SELECT status, COUNT(*) AS count FROM jobs GROUP BY status`,
    ).all()) {
      jobsByStatus[parseJobStatus(row.status)] = row.count;
    }
    const jobsByProcess = zeroProcessCounts();
    for (const row of this.stmt<[], { process: string; count: number }>(
      `SELECT process, COUNT(*) AS count FROM jobs GROUP BY process`,
    ).all()) {
      jobsByProcess[parseProcessType(row.process)] = row.count;
    }

    const delivery = this.stmt<[], { delivered: number; on_time: number }>(
      `SELECT COUNT(*) AS delivered,
              COALESCE(SUM(CASE WHEN substr(delivered_at, 1, 10) <= due_date THEN 1 ELSE 0 END), 0) AS on_time
       FROM jobs WHERE status = 'delivered' AND delivered_at IS NOT NULL`,
    ).get();
    const completedJobs = delivery?.delivered ?? 0;
    const onTimeDeliveries = delivery?.on_time ?? 0;

    const turnaround = this.stmt<[], { days: number | null }>(
      `SELECT AVG(julianday(substr(delivered_at, 1, 10)) - julianday(substr(created_at, 1, 10))) AS days
       FROM jobs WHERE status = 'delivered' AND delivered_at IS NOT NULL`,
    ).get();
    const averageTurnaroundDays =
      turnaround?.days == null ? null : roundTo(turnaround.days, 1);

    const windowMs = PRESS_UTILIZATION_WINDOW_DAYS * 86_400_000;
    const nowMs = requireIsoInstant(nowIso(), 'now');
    const windowStartMs = nowMs - windowMs / 2;
    const windowEndMs = nowMs + windowMs / 2;
    const bookingRows = this.stmt<[], { press_id: number; starts_at: string; ends_at: string }>(
      `SELECT press_id, starts_at, ends_at FROM bookings WHERE status IN ('active', 'completed')`,
    ).all();
    const bookedHoursByPress = new Map<number, number>();
    for (const row of bookingRows) {
      const start = Math.max(requireIsoInstant(row.starts_at, 'starts_at'), windowStartMs);
      const end = Math.min(requireIsoInstant(row.ends_at, 'ends_at'), windowEndMs);
      if (end > start) {
        bookedHoursByPress.set(
          row.press_id,
          (bookedHoursByPress.get(row.press_id) ?? 0) + (end - start) / 3_600_000,
        );
      }
    }
    const pressUtilization: PressUtilization[] = this.listPresses().map((press) => {
      const bookedHours = roundTo(bookedHoursByPress.get(press.id) ?? 0, 2);
      return {
        pressId: press.id,
        pressName: press.name,
        bookedHours,
        windowDays: PRESS_UTILIZATION_WINDOW_DAYS,
        utilizationPercent: roundTo(
          (bookedHours / (PRESS_UTILIZATION_WINDOW_DAYS * 8)) * 100,
          1,
        ),
      };
    });

    const materialUsage: MaterialUsage[] = this.stmt<
      [],
      { id: number; name: string; sku: string; unit: string; on_hand: number; reserved: number }
    >(
      `SELECT m.id, m.name, m.sku, m.unit, m.on_hand,
              COALESCE((
                SELECT SUM(r.quantity) FROM reservations r
                WHERE r.material_id = m.id AND r.status = 'active'
              ), 0) AS reserved
       FROM materials m
       ORDER BY reserved DESC, m.id ASC`,
    )
      .all()
      .map((row) => ({
        materialId: row.id,
        name: row.name,
        sku: row.sku,
        unit: parseMaterialUnit(row.unit),
        onHand: row.on_hand,
        reservedQuantity: row.reserved,
      }));

    const activeBookings = this.stmt<[], { count: number }>(
      `SELECT COUNT(*) AS count FROM bookings WHERE status = 'active'`,
    ).get()?.count ?? 0;

    return {
      totalJobs: this.countOf('jobs'),
      jobsByStatus,
      jobsByProcess,
      completedJobs,
      cancelledJobs: jobsByStatus.cancelled,
      onTimeDeliveries,
      onTimeDeliveryRate:
        completedJobs === 0 ? null : roundTo(onTimeDeliveries / completedJobs, 3),
      averageTurnaroundDays,
      pressUtilization,
      materialUsage,
      activeBookings,
    };
  }

  /** Flat rows for CSV export: one row per job with its press names joined. */
  listJobCsvRows(filters: JobFilters = {}): JobCsvRow[] {
    const { clause, params } = this.buildJobWhere(filters);
    return this.stmt<
      unknown[],
      {
        code: string;
        client_name: string;
        title: string;
        process: string;
        status: string;
        quantity: number;
        due_date: string;
        press_names: string;
        created_at: string;
        updated_at: string;
      }
    >(
      `SELECT j.code, c.name AS client_name, j.title, j.process, j.status, j.quantity,
              j.due_date, COALESCE(GROUP_CONCAT(DISTINCT p.name), '') AS press_names,
              j.created_at, j.updated_at
       FROM jobs j
       JOIN clients c ON c.id = j.client_id
       LEFT JOIN bookings b ON b.job_id = j.id AND b.status IN ('active', 'completed')
       LEFT JOIN presses p ON p.id = b.press_id
       ${clause}
       GROUP BY j.id
       ORDER BY j.code ASC`,
    )
      .all(...params)
      .map((row) => ({
        code: row.code,
        client: row.client_name,
        title: row.title,
        process: parseProcessType(row.process),
        status: parseJobStatus(row.status),
        quantity: row.quantity,
        dueDate: row.due_date,
        press: row.press_names,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
  }

  /* ------------------------------------------------------------------ */
  /* Internals                                                           */
  /* ------------------------------------------------------------------ */

  private stmt<Params extends unknown[], Result = unknown>(sql: string): Sqlite.Statement<Params, Result> {
    return this.raw.prepare<Params, Result>(sql);
  }

  private immediateTransaction<T>(fn: () => T): T {
    return this.raw.transaction(fn).immediate();
  }

  private countOf(table: 'clients' | 'jobs' | 'materials' | 'bookings' | 'reservations'): number {
    return this.stmt<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0;
  }

  private buildJobWhere(filters: JobFilters): { clause: string; params: unknown[] } {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.status !== undefined) {
      conditions.push('j.status = ?');
      params.push(parseJobStatus(filters.status));
    }
    if (filters.process !== undefined) {
      conditions.push('j.process = ?');
      params.push(parseProcessType(filters.process));
    }
    if (filters.clientId !== undefined) {
      conditions.push('j.client_id = ?');
      params.push(assertPositiveInteger(filters.clientId, 'clientId'));
    }
    if (filters.dueAfter !== undefined) {
      conditions.push('j.due_date >= ?');
      params.push(assertValidIsoDate(filters.dueAfter, 'dueAfter'));
    }
    if (filters.dueBefore !== undefined) {
      conditions.push('j.due_date <= ?');
      params.push(assertValidIsoDate(filters.dueBefore, 'dueBefore'));
    }
    const search = filters.search?.trim();
    if (search !== undefined && search.length > 0) {
      conditions.push(
        `(j.code LIKE ? ESCAPE '\\' OR j.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')`,
      );
      const pattern = likePattern(search);
      params.push(pattern, pattern, pattern);
    }
    const clause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    return { clause, params };
  }

  private hydrateJob(row: JobRow): JobDetail {
    const base = mapJob(row);
    return {
      ...base,
      notes: row.notes,
      deliveredAt: row.delivered_at,
      bookings: this.listBookings({ jobId: row.id }),
      reservations: this.listReservations({ jobId: row.id }),
      activity: this.listActivityFor('job', row.id),
    };
  }

  private getClientRow(id: number): ClientRow | null {
    return this.stmt<[number], ClientRow>(`${CLIENT_SELECT} WHERE c.id = ?`).get(id) ?? null;
  }

  private requireClientRow(id: number): ClientRow {
    const row = this.getClientRow(id);
    if (row === null) {
      throw notFoundError('client', id);
    }
    return row;
  }

  private requireClient(id: number): Client {
    return mapClient(this.requireClientRow(id));
  }

  private getJobRow(id: number): JobRow | null {
    return this.stmt<[number], JobRow>(`${JOB_SELECT} WHERE j.id = ?`).get(id) ?? null;
  }

  private requireJobRow(id: number): JobRow {
    const row = this.getJobRow(id);
    if (row === null) {
      throw notFoundError('job', id);
    }
    return row;
  }

  private requireJobDetail(id: number): JobDetail {
    return this.hydrateJob(this.requireJobRow(id));
  }

  private getPressRow(id: number): PressRow | null {
    return this.stmt<[number], PressRow>(`${PRESS_SELECT} WHERE p.id = ?`).get(id) ?? null;
  }

  private requirePressRow(id: number): PressRow {
    const row = this.getPressRow(id);
    if (row === null) {
      throw notFoundError('press', id);
    }
    return row;
  }

  private getBookingRow(id: number): BookingRow | null {
    return this.stmt<[number], BookingRow>(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) ?? null;
  }

  private requireBookingRow(id: number): BookingRow {
    const row = this.getBookingRow(id);
    if (row === null) {
      throw notFoundError('booking', id);
    }
    return row;
  }

  private requireBooking(id: number): Booking {
    return mapBooking(this.requireBookingRow(id));
  }

  private findConflictingBooking(
    column: 'press_id' | 'job_id',
    id: number,
    startsAt: string,
    endsAt: string,
  ): ConflictingBookingRow | null {
    return (
      this.stmt<[number, string, string], ConflictingBookingRow>(
        `SELECT id, job_id, press_id, starts_at, ends_at FROM bookings
         WHERE ${column} = ? AND status = 'active' AND starts_at < ? AND ends_at > ?
         ORDER BY starts_at ASC LIMIT 1`,
      ).get(id, endsAt, startsAt) ?? null
    );
  }

  private getMaterialRow(id: number): MaterialRow | null {
    return this.stmt<[number], MaterialRow>(`${MATERIAL_SELECT} WHERE m.id = ?`).get(id) ?? null;
  }

  private requireMaterialRow(id: number): MaterialRow {
    const row = this.getMaterialRow(id);
    if (row === null) {
      throw notFoundError('material', id);
    }
    return row;
  }

  private requireMaterial(id: number): Material {
    return mapMaterial(this.requireMaterialRow(id));
  }

  private sumActiveReserved(materialId: number): number {
    return (
      this.stmt<[number], { total: number }>(
        `SELECT COALESCE(SUM(quantity), 0) AS total FROM reservations
         WHERE material_id = ? AND status = 'active'`,
      ).get(materialId)?.total ?? 0
    );
  }

  private getReservationRow(id: number): ReservationRow | null {
    return (
      this.stmt<[number], ReservationRow>(`${RESERVATION_SELECT} WHERE r.id = ?`).get(id) ?? null
    );
  }

  private requireReservationRow(id: number): ReservationRow {
    const row = this.getReservationRow(id);
    if (row === null) {
      throw notFoundError('reservation', id);
    }
    return row;
  }

  private requireReservation(id: number): Reservation {
    return mapReservation(this.requireReservationRow(id));
  }

  private recordActivity(
    type: ActivityType,
    entityType: ActivityEntityType,
    entityId: number,
    message: string,
    actor: string = this.actor,
  ): number {
    const info = this.stmt<[string, string, number, string, string, string]>(
      `INSERT INTO activity (type, entity_type, entity_id, message, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(type, entityType, entityId, message, actor, nowIso());
    return Number(info.lastInsertRowid);
  }
}

function assertOneOfActivityEntity(value: ActivityEntityType): ActivityEntityType {
  if (!(ACTIVITY_ENTITY_TYPES as readonly string[]).includes(value)) {
    throw validationError('entityType is not a known activity entity', { value });
  }
  return value;
}

/**
 * Opens (creating parent directories when needed), migrates and seeds an
 * Inkline database. Pass `:memory:` for throwaway test databases.
 */
export function createDatabase(
  filename: string = DEFAULT_DATABASE_FILE,
  options: CreateDatabaseOptions = {},
): InklineDatabase {
  const database = new InklineDatabase(filename, options);
  database.migrate();
  if (options.seed !== false) {
    database.seedIfEmpty();
  }
  return database;
}
