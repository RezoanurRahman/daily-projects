/**
 * Benchflow SQLite persistence layer.
 *
 * Owns the single durable database file, the relational schema, and the
 * deterministic seed data. Every connection runs with foreign keys enabled and
 * a busy timeout, and the schema is applied idempotently so callers can reopen
 * an existing file at any time.
 *
 * Conventions:
 * - SQL identifiers are snake_case; the public shapes in `../shared/contracts`
 *   are camelCase.
 * - Timestamps are ISO 8601 strings; certification expiry dates are
 *   `YYYY-MM-DD`.
 * - Seed rows use fixed ids and fixed timestamps so tests can assert exact
 *   values and reopening a database never duplicates data.
 */

import fs from 'node:fs';
import path from 'node:path';

import Database from 'better-sqlite3';

/** Fallback file used when neither an explicit path nor an env var is set. */
export const DEFAULT_DATABASE_FILENAME = './benchflow.sqlite';

/** Name of the environment variable that overrides the default file. */
export const DATABASE_PATH_ENV = 'BENCHFLOW_DB_PATH';

/** Set to `1` to recreate the target file database before opening it. */
export const RESET_DATABASE_ENV = 'BENCHFLOW_RESET_DB';

/** Incremented whenever the schema changes in a way older files must track. */
export const SCHEMA_VERSION = 1;

/** Fixed timestamp stamped on every seeded row that is not time-boxed. */
export const SEED_TIMESTAMP = '2026-10-13T08:00:00.000Z';

/** Fixed "today" reference for the seeded demo data. */
export const SEED_REFERENCE_DATE = '2026-10-13';

/* -------------------------------------------------------------------------- */
/* Schema                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Idempotent schema. Status vocabularies are enforced with CHECK constraints,
 * time ranges are validated both ways (`ends_at` after `starts_at`), stock can
 * never go negative and can never be reserved beyond what is on hand, and
 * `booking_materials` rows cascade with their booking while member, machine
 * and material references stay protected against accidental deletion.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS certifications (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email      TEXT NOT NULL COLLATE NOCASE UNIQUE,
  role       TEXT NOT NULL CHECK (role IN ('member', 'manager')),
  status     TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
  joined_at  TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_members_status ON members(status);
CREATE INDEX IF NOT EXISTS idx_members_name ON members(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS member_certifications (
  member_id        TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  certification_id TEXT NOT NULL REFERENCES certifications(id) ON DELETE RESTRICT,
  expires_on       TEXT CHECK (expires_on IS NULL OR expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  issued_on        TEXT CHECK (issued_on IS NULL OR issued_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  PRIMARY KEY (member_id, certification_id)
);

CREATE INDEX IF NOT EXISTS idx_member_certifications_cert
  ON member_certifications(certification_id);

CREATE TABLE IF NOT EXISTS machines (
  id                        TEXT PRIMARY KEY,
  name                      TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category                  TEXT NOT NULL CHECK (length(trim(category)) > 0),
  location                  TEXT NOT NULL DEFAULT '',
  status                    TEXT NOT NULL CHECK (status IN ('available', 'maintenance', 'retired')),
  requires_certification_id TEXT REFERENCES certifications(id) ON DELETE SET NULL,
  description               TEXT NOT NULL DEFAULT '',
  hourly_rate               REAL NOT NULL CHECK (hourly_rate > 0),
  created_at                TEXT NOT NULL,
  updated_at                TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_machines_status ON machines(status);
CREATE INDEX IF NOT EXISTS idx_machines_category ON machines(category);
CREATE INDEX IF NOT EXISTS idx_machines_certification
  ON machines(requires_certification_id);

CREATE TABLE IF NOT EXISTS materials (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
  unit          TEXT NOT NULL CHECK (length(trim(unit)) > 0),
  location      TEXT NOT NULL DEFAULT '',
  on_hand       REAL NOT NULL CHECK (on_hand >= 0),
  reserved      REAL NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  reorder_point REAL NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (reserved <= on_hand)
);

CREATE INDEX IF NOT EXISTS idx_materials_name ON materials(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS maintenance_blocks (
  id         TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  starts_at  TEXT NOT NULL CHECK (starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*'),
  ends_at    TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*'),
  reason     TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  status     TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_maintenance_blocks_machine_time
  ON maintenance_blocks(machine_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_blocks_time
  ON maintenance_blocks(starts_at, ends_at);

CREATE TABLE IF NOT EXISTS bookings (
  id             TEXT PRIMARY KEY,
  member_id      TEXT NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  machine_id     TEXT NOT NULL REFERENCES machines(id) ON DELETE RESTRICT,
  starts_at      TEXT NOT NULL CHECK (starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*'),
  ends_at        TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*'),
  status         TEXT NOT NULL CHECK (status IN ('requested', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show')),
  purpose        TEXT NOT NULL CHECK (length(trim(purpose)) > 0),
  estimated_cost REAL NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_bookings_time ON bookings(starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_machine_time ON bookings(machine_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_member_time ON bookings(member_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_status_time ON bookings(status, starts_at);

CREATE TABLE IF NOT EXISTS booking_materials (
  booking_id  TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
  quantity    REAL NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (booking_id, material_id)
);

CREATE INDEX IF NOT EXISTS idx_booking_materials_material
  ON booking_materials(material_id);

CREATE TABLE IF NOT EXISTS activity (
  id          TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('booking', 'member', 'machine', 'material', 'maintenance')),
  entity_id   TEXT NOT NULL CHECK (length(trim(entity_id)) > 0),
  action      TEXT NOT NULL CHECK (length(trim(action)) > 0),
  detail      TEXT NOT NULL CHECK (length(trim(detail)) > 0),
  created_at  TEXT NOT NULL,
  CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*')
);

CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity(entity_type, entity_id, created_at DESC, id DESC);
`;

/* -------------------------------------------------------------------------- */
/* Connection helpers                                                          */
/* -------------------------------------------------------------------------- */

/** Current time as an ISO 8601 UTC string; the one clock used by mutations. */
export function nowIso(): string {
  return new Date().toISOString();
}

function isUsablePath(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Resolves the database file from, in order: the explicit argument, the
 * `BENCHFLOW_DB_PATH` environment variable, and `./benchflow.sqlite`.
 */
export function resolveDatabasePath(filePath?: string | null): string {
  if (isUsablePath(filePath)) return filePath.trim();
  const fromEnv = process.env[DATABASE_PATH_ENV];
  if (isUsablePath(fromEnv)) return fromEnv.trim();
  return DEFAULT_DATABASE_FILENAME;
}

export function isMemoryDatabase(db: Database.Database): boolean {
  return db.name === ':memory:' || db.name === '' || db.memory === true;
}

/**
 * Deletes a file database and its SQLite journal siblings. The reset only ever
 * touches the resolved target and `-journal`/`-wal`/`-shm` companions, and the
 * forced removal makes it idempotent when some (or all) of them are absent.
 */
function removeDatabaseFiles(resolvedPath: string): void {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    fs.rmSync(`${resolvedPath}${suffix}`, { force: true });
  }
}

/**
 * Opens a Benchflow database, applies the schema, and seeds deterministic demo
 * data into empty tables. The parent directory is created for file databases
 * and `BENCHFLOW_RESET_DB=1` removes an existing target file (plus its
 * `-journal`/`-wal`/`-shm` siblings) first, so deterministic runs start from a
 * freshly seeded workspace. Memory databases are never reset from disk.
 * Callers own the returned connection and should `close()` it when finished.
 */
export function openDatabase(filePath?: string): Database.Database {
  const target = resolveDatabasePath(filePath);
  if (target === ':memory:') {
    const db = new Database(':memory:');
    initializeDatabase(db);
    seedDatabase(db);
    return db;
  }
  const resolved = path.resolve(target);
  if (process.env[RESET_DATABASE_ENV]?.trim() === '1') {
    removeDatabaseFiles(resolved);
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new Database(resolved);
  try {
    initializeDatabase(db);
    seedDatabase(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/**
 * Enables the connection pragmas and applies the idempotent schema. Safe to
 * call on every connection; an existing database keeps its rows.
 */
export function initializeDatabase(db: Database.Database): void {
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (!isMemoryDatabase(db)) {
    // WAL keeps read-only UI queries from blocking the single writer.
    db.pragma('journal_mode = WAL');
  }
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA_SQL);
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current < SCHEMA_VERSION) {
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Seed data                                                                   */
/* -------------------------------------------------------------------------- */

export interface SeedCertification {
  id: string;
  name: string;
  description: string;
}

export interface SeedMember {
  id: string;
  name: string;
  email: string;
  role: 'member' | 'manager';
  status: 'active' | 'suspended';
  joinedAt: string;
}

export interface SeedMemberCertification {
  memberId: string;
  certificationId: string;
  expiresOn: string;
  issuedOn: string;
}

export interface SeedMachine {
  id: string;
  name: string;
  category: string;
  location: string;
  status: 'available' | 'maintenance' | 'retired';
  requiresCertificationId: string;
  description: string;
  hourlyRate: number;
}

export interface SeedMaterial {
  id: string;
  name: string;
  unit: string;
  location: string;
  onHand: number;
  reorderPoint: number;
}

export interface SeedBookingMaterial {
  materialId: string;
  quantity: number;
}

export interface SeedBooking {
  id: string;
  memberId: string;
  machineId: string;
  startsAt: string;
  endsAt: string;
  status: 'requested' | 'confirmed' | 'checked_in' | 'completed' | 'no_show' | 'cancelled';
  purpose: string;
  materials: readonly SeedBookingMaterial[];
}

export interface SeedMaintenanceBlock {
  id: string;
  machineId: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdAt: string;
}

export interface SeedActivity {
  entityType: 'booking' | 'member' | 'machine' | 'material' | 'maintenance';
  entityId: string;
  action: string;
  detail: string;
  createdAt: string;
}

export const SEED_CERTIFICATIONS: readonly SeedCertification[] = [
  {
    id: 'cert-wood',
    name: 'Woodshop Safety',
    description: 'Table saw, band saw, and hand tool safety induction.',
  },
  {
    id: 'cert-cnc',
    name: 'CNC Router Operator',
    description: 'ShopBot setup, VCarve toolpaths, and dust collection.',
  },
  {
    id: 'cert-laser',
    name: 'Laser Cutter Operator',
    description: 'Laser safety, approved materials, and exhaust handling.',
  },
  {
    id: 'cert-metal',
    name: 'Metal Shop Basics',
    description: 'Cold saw, drill press, and angle grinder fundamentals.',
  },
  {
    id: 'cert-print',
    name: '3D Printing Basics',
    description: 'Slicer setup, filament handling, and print removal.',
  },
];

export const SEED_MEMBERS: readonly SeedMember[] = [
  {
    id: 'member-ava',
    name: 'Ava Chen',
    email: 'ava.chen@example.com',
    role: 'manager',
    status: 'active',
    joinedAt: '2025-03-15',
  },
  {
    id: 'member-ben',
    name: 'Ben Ortiz',
    email: 'ben.ortiz@example.com',
    role: 'member',
    status: 'active',
    joinedAt: '2025-04-02',
  },
  {
    id: 'member-cora',
    name: 'Cora Malik',
    email: 'cora.malik@example.com',
    role: 'member',
    status: 'suspended',
    joinedAt: '2025-06-20',
  },
  {
    id: 'member-dee',
    name: 'Dee Nakamura',
    email: 'dee.nakamura@example.com',
    role: 'member',
    status: 'active',
    joinedAt: '2025-09-05',
  },
  {
    id: 'member-eli',
    name: 'Eli Thompson',
    email: 'eli.thompson@example.com',
    role: 'member',
    status: 'suspended',
    joinedAt: '2026-01-12',
  },
];

export const SEED_MEMBER_CERTIFICATIONS: readonly SeedMemberCertification[] = [
  {
    memberId: 'member-ava',
    certificationId: 'cert-wood',
    expiresOn: '2027-03-31',
    issuedOn: '2025-03-15',
  },
  {
    memberId: 'member-ava',
    certificationId: 'cert-cnc',
    expiresOn: '2026-12-31',
    issuedOn: '2026-01-10',
  },
  {
    memberId: 'member-ben',
    certificationId: 'cert-laser',
    expiresOn: '2026-10-18',
    issuedOn: '2025-10-18',
  },
  {
    memberId: 'member-ben',
    certificationId: 'cert-wood',
    expiresOn: '2026-11-30',
    issuedOn: '2025-11-30',
  },
  {
    memberId: 'member-ben',
    certificationId: 'cert-cnc',
    expiresOn: '2026-12-31',
    issuedOn: '2026-02-14',
  },
  {
    memberId: 'member-cora',
    certificationId: 'cert-wood',
    expiresOn: '2026-08-01',
    issuedOn: '2025-08-01',
  },
  {
    memberId: 'member-cora',
    certificationId: 'cert-laser',
    expiresOn: '2026-12-15',
    issuedOn: '2025-12-15',
  },
  {
    memberId: 'member-dee',
    certificationId: 'cert-cnc',
    expiresOn: '2026-11-30',
    issuedOn: '2025-11-30',
  },
  {
    memberId: 'member-dee',
    certificationId: 'cert-laser',
    expiresOn: '2027-01-15',
    issuedOn: '2026-01-15',
  },
  {
    memberId: 'member-eli',
    certificationId: 'cert-metal',
    expiresOn: '2027-06-30',
    issuedOn: '2026-06-30',
  },
];

export const SEED_MACHINES: readonly SeedMachine[] = [
  {
    id: 'machine-cnc-01',
    name: 'ShopBot CNC Router',
    category: 'wood',
    location: 'Woodshop bay 2',
    status: 'available',
    requiresCertificationId: 'cert-cnc',
    description: '1220 x 2440 mm bed; dust collection required.',
    hourlyRate: 45,
  },
  {
    id: 'machine-laser-01',
    name: 'Epilog Laser Cutter',
    category: 'digital fabrication',
    location: 'Clean room',
    status: 'available',
    requiresCertificationId: 'cert-laser',
    description: '60 W CO2 laser; approved materials only.',
    hourlyRate: 30,
  },
  {
    id: 'machine-lathe-01',
    name: 'Jet Metal Lathe',
    category: 'metal',
    location: 'Metal shop',
    status: 'maintenance',
    requiresCertificationId: 'cert-metal',
    description: 'Offline for spindle bearing replacement.',
    hourlyRate: 40,
  },
  {
    id: 'machine-printer-01',
    name: 'Prusa 3D Printer',
    category: 'digital fabrication',
    location: 'Storage',
    status: 'retired',
    requiresCertificationId: 'cert-print',
    description: 'Retired from service; kept for parts.',
    hourlyRate: 25,
  },
  {
    id: 'machine-saw-01',
    name: 'Panel Saw',
    category: 'wood',
    location: 'Woodshop bay 1',
    status: 'available',
    requiresCertificationId: 'cert-wood',
    description: 'Full-sheet breakdown station.',
    hourlyRate: 20,
  },
];

export const SEED_MATERIALS: readonly SeedMaterial[] = [
  {
    id: 'material-plywood',
    name: 'Birch Plywood 18mm',
    unit: 'sheets',
    location: 'Woodshop bay 2',
    onHand: 24,
    reorderPoint: 10,
  },
  {
    id: 'material-mdf',
    name: 'MDF Sheet 12mm',
    unit: 'sheets',
    location: 'Woodshop rack A',
    onHand: 15,
    reorderPoint: 8,
  },
  {
    id: 'material-filament',
    name: 'PLA Filament (Black)',
    unit: 'grams',
    location: 'Digital lab cabinet',
    onHand: 1500,
    reorderPoint: 2000,
  },
  {
    id: 'material-aluminium',
    name: 'Aluminium Sheet 2mm',
    unit: 'sheets',
    location: 'Metal shop rack',
    onHand: 10,
    reorderPoint: 4,
  },
  {
    id: 'material-acrylic',
    name: 'Cast Acrylic 3mm (Clear)',
    unit: 'sheets',
    location: 'Clean room shelf',
    onHand: 40,
    reorderPoint: 12,
  },
];

export const SEED_BOOKINGS: readonly SeedBooking[] = [
  {
    id: 'booking-ben-cnc',
    memberId: 'member-ben',
    machineId: 'machine-cnc-01',
    startsAt: '2026-10-09T09:00:00.000Z',
    endsAt: '2026-10-09T11:30:00.000Z',
    status: 'completed',
    purpose: 'Cut cabinet shelves for the tool wall.',
    materials: [{ materialId: 'material-plywood', quantity: 4 }],
  },
  {
    id: 'booking-dee-laser',
    memberId: 'member-dee',
    machineId: 'machine-laser-01',
    startsAt: '2026-10-10T13:00:00.000Z',
    endsAt: '2026-10-10T15:00:00.000Z',
    status: 'completed',
    purpose: 'Engraved donor plaques for the autumn fundraiser.',
    materials: [{ materialId: 'material-acrylic', quantity: 2 }],
  },
  {
    id: 'booking-ava-cnc',
    memberId: 'member-ava',
    machineId: 'machine-cnc-01',
    startsAt: '2026-10-15T09:00:00.000Z',
    endsAt: '2026-10-15T10:30:00.000Z',
    status: 'confirmed',
    purpose: 'Batch of plywood storage bins.',
    materials: [{ materialId: 'material-plywood', quantity: 6 }],
  },
  {
    id: 'booking-dee-laser-next',
    memberId: 'member-dee',
    machineId: 'machine-laser-01',
    startsAt: '2026-10-20T13:00:00.000Z',
    endsAt: '2026-10-20T15:30:00.000Z',
    status: 'requested',
    purpose: 'Acrylic signage for the member showcase.',
    materials: [{ materialId: 'material-acrylic', quantity: 3 }],
  },
];

export const SEED_MAINTENANCE_BLOCKS: readonly SeedMaintenanceBlock[] = [
  {
    id: 'block-lathe-service',
    machineId: 'machine-lathe-01',
    startsAt: '2026-10-18T08:00:00.000Z',
    endsAt: '2026-10-18T12:00:00.000Z',
    reason: 'Spindle bearing replacement',
    createdAt: '2026-10-11T14:00:00.000Z',
  },
];

export const SEED_ACTIVITY: readonly SeedActivity[] = [
  {
    entityType: 'member',
    entityId: 'member-ava',
    action: 'created',
    detail: 'Added Ava Chen as manager with 2 certifications.',
    createdAt: '2026-10-05T09:00:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 'member-ben',
    action: 'created',
    detail: 'Added Ben Ortiz as member with 3 certifications.',
    createdAt: '2026-10-05T09:05:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 'member-dee',
    action: 'created',
    detail: 'Added Dee Nakamura as member with 2 certifications.',
    createdAt: '2026-10-05T09:10:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 'member-cora',
    action: 'status_changed',
    detail: 'Cora Malik suspended pending membership fee renewal.',
    createdAt: '2026-10-08T16:20:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 'member-eli',
    action: 'status_changed',
    detail: 'Eli Thompson suspended while travelling; reactivates in November.',
    createdAt: '2026-10-09T08:30:00.000Z',
  },
  {
    entityType: 'material',
    entityId: 'material-plywood',
    action: 'adjusted',
    detail: 'Adjusted Birch Plywood 18mm by +12 sheets (autumn restock).',
    createdAt: '2026-10-09T11:00:00.000Z',
  },
  {
    entityType: 'machine',
    entityId: 'machine-lathe-01',
    action: 'status_changed',
    detail: 'Jet Metal Lathe status changed from available to maintenance.',
    createdAt: '2026-10-11T13:45:00.000Z',
  },
  {
    entityType: 'maintenance',
    entityId: 'block-lathe-service',
    action: 'scheduled',
    detail:
      'Maintenance scheduled for Jet Metal Lathe on 2026-10-18 from 08:00 to 12:00 (Spindle bearing replacement).',
    createdAt: '2026-10-11T14:00:00.000Z',
  },
  {
    entityType: 'booking',
    entityId: 'booking-ava-cnc',
    action: 'created',
    detail: 'Ava Chen booked ShopBot CNC Router on 2026-10-15 from 09:00 to 10:30.',
    createdAt: '2026-10-12T10:15:00.000Z',
  },
  {
    entityType: 'booking',
    entityId: 'booking-ava-cnc',
    action: 'status_changed',
    detail: 'ShopBot CNC Router booking for Ava Chen moved from requested to confirmed.',
    createdAt: '2026-10-12T10:30:00.000Z',
  },
  {
    entityType: 'booking',
    entityId: 'booking-dee-laser-next',
    action: 'created',
    detail: 'Dee Nakamura booked Epilog Laser Cutter on 2026-10-20 from 13:00 to 15:30.',
    createdAt: '2026-10-12T11:00:00.000Z',
  },
  {
    entityType: 'booking',
    entityId: 'booking-dee-laser',
    action: 'status_changed',
    detail: 'Epilog Laser Cutter booking for Dee Nakamura moved from checked_in to completed.',
    createdAt: '2026-10-10T15:05:00.000Z',
  },
  {
    entityType: 'booking',
    entityId: 'booking-ben-cnc',
    action: 'status_changed',
    detail: 'ShopBot CNC Router booking for Ben Ortiz moved from checked_in to completed.',
    createdAt: '2026-10-09T11:35:00.000Z',
  },
];

export interface SeedCounts {
  certifications: number;
  members: number;
  memberCertifications: number;
  machines: number;
  materials: number;
  maintenanceBlocks: number;
  bookings: number;
  bookingMaterials: number;
  activity: number;
}

function tableIsEmpty(db: Database.Database, table: string): boolean {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
  return row.count === 0;
}

/**
 * Inserts the deterministic demo dataset. Each table is only populated when it
 * is empty, so reopening an existing file is a no-op and hand-entered rows are
 * never overwritten. Everything runs in one transaction.
 */
export function seedDatabase(db: Database.Database): SeedCounts {
  const insertCertification = db.prepare(
    `INSERT INTO certifications (id, name, description, created_at, updated_at)
     VALUES (@id, @name, @description, @createdAt, @createdAt)`,
  );
  const insertMember = db.prepare(
    `INSERT INTO members (id, name, email, role, status, joined_at, updated_at)
     VALUES (@id, @name, @email, @role, @status, @joinedAt, @updatedAt)`,
  );
  const insertMemberCertification = db.prepare(
    `INSERT INTO member_certifications (member_id, certification_id, expires_on, issued_on)
     VALUES (@memberId, @certificationId, @expiresOn, @issuedOn)`,
  );
  const insertMachine = db.prepare(
    `INSERT INTO machines (id, name, category, location, status, requires_certification_id, description, hourly_rate, created_at, updated_at)
     VALUES (@id, @name, @category, @location, @status, @requiresCertificationId, @description, @hourlyRate, @createdAt, @createdAt)`,
  );
  const insertMaterial = db.prepare(
    `INSERT INTO materials (id, name, unit, location, on_hand, reserved, reorder_point, created_at, updated_at)
     VALUES (@id, @name, @unit, @location, @onHand, 0, @reorderPoint, @createdAt, @createdAt)`,
  );
  const insertBooking = db.prepare(
    `INSERT INTO bookings (id, member_id, machine_id, starts_at, ends_at, status, purpose, estimated_cost, created_at, updated_at)
     VALUES (@id, @memberId, @machineId, @startsAt, @endsAt, @status, @purpose, @estimatedCost, @createdAt, @updatedAt)`,
  );
  const insertBookingMaterial = db.prepare(
    `INSERT INTO booking_materials (booking_id, material_id, quantity)
     VALUES (@bookingId, @materialId, @quantity)`,
  );
  const insertMaintenance = db.prepare(
    `INSERT INTO maintenance_blocks (id, machine_id, starts_at, ends_at, reason, status, created_at, updated_at)
     VALUES (@id, @machineId, @startsAt, @endsAt, @reason, 'scheduled', @createdAt, @createdAt)`,
  );
  const insertActivity = db.prepare(
    `INSERT INTO activity (id, entity_type, entity_id, action, detail, created_at)
     VALUES (@id, @entityType, @entityId, @action, @detail, @createdAt)`,
  );
  const hourlyRateById = new Map(SEED_MACHINES.map((machine) => [machine.id, machine.hourlyRate]));

  const counts: SeedCounts = {
    certifications: 0,
    members: 0,
    memberCertifications: 0,
    machines: 0,
    materials: 0,
    maintenanceBlocks: 0,
    bookings: 0,
    bookingMaterials: 0,
    activity: 0,
  };

  const run = db.transaction(() => {
    if (tableIsEmpty(db, 'certifications')) {
      for (const certification of SEED_CERTIFICATIONS) {
        insertCertification.run({ ...certification, createdAt: SEED_TIMESTAMP });
        counts.certifications += 1;
      }
    }
    if (tableIsEmpty(db, 'members')) {
      for (const member of SEED_MEMBERS) {
        insertMember.run({ ...member, updatedAt: SEED_TIMESTAMP });
        counts.members += 1;
      }
    }
    if (tableIsEmpty(db, 'member_certifications')) {
      for (const link of SEED_MEMBER_CERTIFICATIONS) {
        insertMemberCertification.run(link);
        counts.memberCertifications += 1;
      }
    }
    if (tableIsEmpty(db, 'machines')) {
      for (const machine of SEED_MACHINES) {
        insertMachine.run({ ...machine, createdAt: SEED_TIMESTAMP });
        counts.machines += 1;
      }
    }
    if (tableIsEmpty(db, 'materials')) {
      for (const material of SEED_MATERIALS) {
        insertMaterial.run({ ...material, createdAt: SEED_TIMESTAMP });
        counts.materials += 1;
      }
    }
    if (tableIsEmpty(db, 'bookings')) {
      for (const booking of SEED_BOOKINGS) {
        const hourlyRate = hourlyRateById.get(booking.machineId) ?? 0;
        const durationMs = Date.parse(booking.endsAt) - Date.parse(booking.startsAt);
        const estimatedCost = Math.round((durationMs / 3_600_000) * hourlyRate * 100) / 100;
        insertBooking.run({
          id: booking.id,
          memberId: booking.memberId,
          machineId: booking.machineId,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          status: booking.status,
          purpose: booking.purpose,
          estimatedCost,
          createdAt: booking.startsAt,
          updatedAt: booking.startsAt,
        });
        counts.bookings += 1;
        for (const line of booking.materials) {
          insertBookingMaterial.run({
            bookingId: booking.id,
            materialId: line.materialId,
            quantity: line.quantity,
          });
          counts.bookingMaterials += 1;
        }
      }
    }
    if (tableIsEmpty(db, 'maintenance_blocks')) {
      for (const block of SEED_MAINTENANCE_BLOCKS) {
        insertMaintenance.run(block);
        counts.maintenanceBlocks += 1;
      }
    }
    if (tableIsEmpty(db, 'activity')) {
      SEED_ACTIVITY.forEach((event, index) => {
        insertActivity.run({ id: `activity-${String(index + 1).padStart(4, '0')}`, ...event });
        counts.activity += 1;
      });
    }
    // Reserved is derived data: recompute it from the booking lines so the
    // stock ledger can never disagree with the bookings table.
    db.prepare(
      `UPDATE materials
          SET reserved = COALESCE((
                SELECT SUM(bm.quantity)
                  FROM booking_materials bm
                  JOIN bookings b ON b.id = bm.booking_id
                 WHERE bm.material_id = materials.id
                   AND b.status IN ('requested', 'confirmed', 'checked_in')
              ), 0)`,
    ).run();
  });

  run();
  return counts;
}
