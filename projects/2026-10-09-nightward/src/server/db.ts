/**
 * Nightward SQLite connection, schema bootstrap, and deterministic seed data.
 *
 * Every API request runs through the synchronous better-sqlite3 connection
 * created here. Foreign keys are enabled on every connection, the schema is
 * applied idempotently, file databases run in WAL mode so readers never block
 * the single writer, and an empty database is filled with a fixed
 * astronomy-club dataset whose ISO dates sit around 2026-10-09 so tests and
 * screenshots stay stable.
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  AssignmentStatus,
  MemberRole,
  SessionStatus,
  TargetKind,
} from '../shared/contracts.js';

/** Default durable database location, relative to the process working directory. */
export const DEFAULT_DATABASE_FILENAME = '.tmp/nightward.sqlite';

/** Bumped whenever the schema below changes in a way that needs a migration. */
export const SCHEMA_VERSION = 1;

/**
 * Idempotent schema. Snake_case columns are mapped to the shared camelCase
 * contracts by the repository; timestamps are stored as ISO 8601 text and
 * booleans as 0/1 integers.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0 AND length(title) <= 100),
  site        TEXT NOT NULL CHECK (length(trim(site)) > 0 AND length(site) <= 120),
  starts_at   TEXT NOT NULL CHECK (starts_at LIKE '____-__-__T__:__:__%'),
  ends_at     TEXT NOT NULL CHECK (ends_at LIKE '____-__-__T__:__:__%'),
  status      TEXT NOT NULL DEFAULT 'planned'
              CHECK (status IN ('planned', 'in_progress', 'completed', 'cancelled')),
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_sessions_starts_at ON sessions(starts_at);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);

CREATE TABLE IF NOT EXISTS targets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0 AND length(name) <= 120),
  kind        TEXT NOT NULL CHECK (kind IN ('planet', 'nebula', 'galaxy', 'cluster', 'double_star', 'other')),
  magnitude   REAL CHECK (magnitude IS NULL OR (magnitude >= -5 AND magnitude <= 30)),
  best_season TEXT NOT NULL DEFAULT '',
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_targets_name ON targets(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_targets_kind ON targets(kind);

CREATE TABLE IF NOT EXISTS members (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0 AND length(name) <= 120),
  callsign   TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'observer' CHECK (role IN ('observer', 'lead', 'guest')),
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_members_active ON members(active);

CREATE TABLE IF NOT EXISTS assignments (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id        INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  target_id         INTEGER NOT NULL REFERENCES targets(id) ON DELETE RESTRICT,
  member_id         INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  planned_start     TEXT NOT NULL CHECK (planned_start LIKE '____-__-__T__:__:__%'),
  planned_end       TEXT NOT NULL CHECK (planned_end LIKE '____-__-__T__:__:__%'),
  priority          INTEGER NOT NULL DEFAULT 1 CHECK (priority IN (1, 2, 3)),
  status            TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'observed', 'skipped')),
  observation_notes TEXT NOT NULL DEFAULT '',
  seeing_rating     INTEGER CHECK (seeing_rating IS NULL OR (seeing_rating BETWEEN 1 AND 5)),
  observed_at       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (session_id, target_id),
  CHECK (planned_end > planned_start),
  CHECK ((status = 'observed') = (observed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_assignments_session ON assignments(session_id, planned_start);
CREATE INDEX IF NOT EXISTS idx_assignments_member ON assignments(member_id);
CREATE INDEX IF NOT EXISTS idx_assignments_target ON assignments(target_id);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON assignments(status);

CREATE TABLE IF NOT EXISTS activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('session', 'target', 'member', 'assignment')),
  entity_id   INTEGER NOT NULL,
  action      TEXT NOT NULL,
  message     TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity(entity_type, entity_id);
`;

/** True for in-memory or otherwise temporary databases where WAL is unsupported. */
export function isMemoryDatabase(db: Database.Database): boolean {
  return db.name === ':memory:' || db.name === '' || db.memory === true;
}

/**
 * Applies pragmas and the idempotent schema. Safe to call on every connection.
 * `createDatabase` runs this for each database it opens.
 */
export function initializeDatabase(db: Database.Database): void {
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (!isMemoryDatabase(db)) {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA_SQL);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
}

interface SeedMember {
  id: number;
  name: string;
  callsign: string;
  role: MemberRole;
  active: number;
  createdAt: string;
}

interface SeedTarget {
  id: number;
  name: string;
  kind: TargetKind;
  magnitude: number | null;
  bestSeason: string;
  notes: string;
  createdAt: string;
}

interface SeedSession {
  id: number;
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

interface SeedAssignment {
  id: number;
  sessionId: number;
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority: 1 | 2 | 3;
  status: AssignmentStatus;
  observationNotes: string;
  seeingRating: number | null;
  observedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SeedActivity {
  entityType: 'session' | 'target' | 'member' | 'assignment';
  entityId: number;
  action: string;
  message: string;
  createdAt: string;
}

const SEED_MEMBERS: readonly SeedMember[] = [
  {
    id: 1,
    name: 'Mira Chen',
    callsign: 'MC-7',
    role: 'lead',
    active: 1,
    createdAt: '2026-09-18T15:00:00.000Z',
  },
  {
    id: 2,
    name: 'Idris Bello',
    callsign: 'IB-3',
    role: 'observer',
    active: 1,
    createdAt: '2026-09-18T15:10:00.000Z',
  },
  {
    id: 3,
    name: 'Sofia Marchetti',
    callsign: 'SM-11',
    role: 'observer',
    active: 1,
    createdAt: '2026-09-18T15:20:00.000Z',
  },
  {
    id: 4,
    name: 'Theo Okafor',
    callsign: 'TO-2',
    role: 'guest',
    active: 0,
    createdAt: '2026-09-18T15:30:00.000Z',
  },
];

const SEED_TARGETS: readonly SeedTarget[] = [
  {
    id: 1,
    name: 'Andromeda Galaxy',
    kind: 'galaxy',
    magnitude: 3.4,
    bestSeason: 'Autumn',
    notes: 'Large bright core; best with low power.',
    createdAt: '2026-09-19T16:00:00.000Z',
  },
  {
    id: 2,
    name: 'Orion Nebula',
    kind: 'nebula',
    magnitude: 4,
    bestSeason: 'Winter',
    notes: 'Trapezium cluster resolves at high power.',
    createdAt: '2026-09-19T16:05:00.000Z',
  },
  {
    id: 3,
    name: 'Saturn',
    kind: 'planet',
    magnitude: 0.6,
    bestSeason: 'Late summer',
    notes: 'Ring tilt widens through the season.',
    createdAt: '2026-09-19T16:10:00.000Z',
  },
  {
    id: 4,
    name: 'Pleiades',
    kind: 'cluster',
    magnitude: 1.6,
    bestSeason: 'Winter',
    notes: 'Wide-field favourite; watch for nebulosity.',
    createdAt: '2026-09-19T16:15:00.000Z',
  },
  {
    id: 5,
    name: 'Albireo',
    kind: 'double_star',
    magnitude: 3.1,
    bestSeason: 'Summer',
    notes: 'Gold and blue pair, easy split.',
    createdAt: '2026-09-19T16:20:00.000Z',
  },
  {
    id: 6,
    name: 'Jupiter',
    kind: 'planet',
    magnitude: -2.2,
    bestSeason: 'Autumn',
    notes: 'Galilean moons shift from night to night.',
    createdAt: '2026-09-19T16:25:00.000Z',
  },
  {
    id: 7,
    name: 'Veil Nebula',
    kind: 'nebula',
    magnitude: 7,
    bestSeason: 'Summer',
    notes: 'Use an OIII filter from the dark field.',
    createdAt: '2026-09-19T16:30:00.000Z',
  },
  {
    id: 8,
    name: 'Comet C/2025 A6',
    kind: 'other',
    magnitude: 6.5,
    bestSeason: 'Autumn',
    notes: 'Check the ephemeris before each session.',
    createdAt: '2026-09-19T16:35:00.000Z',
  },
];

const SEED_SESSIONS: readonly SeedSession[] = [
  {
    id: 1,
    title: 'October public night',
    site: 'Ridgeline Rim',
    startsAt: '2026-10-02T20:00:00.000Z',
    endsAt: '2026-10-03T00:30:00.000Z',
    status: 'completed',
    notes: 'Clear all evening; 24 visitors signed the log.',
    createdAt: '2026-09-28T18:20:00.000Z',
    updatedAt: '2026-10-03T08:45:00.000Z',
  },
  {
    id: 2,
    title: 'Gemini meteor watch',
    site: 'Pine Flat Overlook',
    startsAt: '2026-10-08T19:30:00.000Z',
    endsAt: '2026-10-09T04:00:00.000Z',
    status: 'in_progress',
    notes: 'Thin cloud rolled in after midnight; still open on the board.',
    createdAt: '2026-10-08T18:00:00.000Z',
    updatedAt: '2026-10-08T19:40:00.000Z',
  },
  {
    id: 3,
    title: 'Deep-sky marathon',
    site: 'Ridgeline Rim',
    startsAt: '2026-10-23T18:30:00.000Z',
    endsAt: '2026-10-24T02:00:00.000Z',
    status: 'planned',
    notes: 'Bring the 10-inch; the list is stacked.',
    createdAt: '2026-10-01T17:30:00.000Z',
    updatedAt: '2026-10-01T17:30:00.000Z',
  },
  {
    id: 4,
    title: 'New-moon retreat',
    site: 'Black Mesa Field',
    startsAt: '2026-11-13T17:00:00.000Z',
    endsAt: '2026-11-14T01:30:00.000Z',
    status: 'planned',
    notes: 'Overnight camp; the kitchen rota is on the board.',
    createdAt: '2026-10-05T09:15:00.000Z',
    updatedAt: '2026-10-05T09:15:00.000Z',
  },
];

const SEED_ASSIGNMENTS: readonly SeedAssignment[] = [
  {
    id: 1,
    sessionId: 1,
    targetId: 1,
    memberId: 1,
    plannedStart: '2026-10-02T20:30:00.000Z',
    plannedEnd: '2026-10-02T21:30:00.000Z',
    priority: 1,
    status: 'observed',
    observationNotes: 'Dust lanes obvious at 48x.',
    seeingRating: 4,
    observedAt: '2026-10-02T21:35:00.000Z',
    createdAt: '2026-09-28T18:25:00.000Z',
    updatedAt: '2026-10-02T21:35:00.000Z',
  },
  {
    id: 2,
    sessionId: 1,
    targetId: 3,
    memberId: 2,
    plannedStart: '2026-10-02T21:45:00.000Z',
    plannedEnd: '2026-10-02T22:45:00.000Z',
    priority: 2,
    status: 'observed',
    observationNotes: 'Steady seeing; Cassini division crisp.',
    seeingRating: 5,
    observedAt: '2026-10-02T22:40:00.000Z',
    createdAt: '2026-09-28T18:30:00.000Z',
    updatedAt: '2026-10-02T22:40:00.000Z',
  },
  {
    id: 3,
    sessionId: 1,
    targetId: 4,
    memberId: 3,
    plannedStart: '2026-10-02T23:00:00.000Z',
    plannedEnd: '2026-10-02T23:45:00.000Z',
    priority: 3,
    status: 'observed',
    observationNotes: 'Nebulosity faint; moon rising.',
    seeingRating: 3,
    observedAt: '2026-10-02T23:30:00.000Z',
    createdAt: '2026-09-28T18:35:00.000Z',
    updatedAt: '2026-10-02T23:30:00.000Z',
  },
  {
    id: 4,
    sessionId: 2,
    targetId: 2,
    memberId: 1,
    plannedStart: '2026-10-08T20:00:00.000Z',
    plannedEnd: '2026-10-08T21:00:00.000Z',
    priority: 1,
    status: 'observed',
    observationNotes: 'Trapezium clean at 120x.',
    seeingRating: 4,
    observedAt: '2026-10-08T20:55:00.000Z',
    createdAt: '2026-10-08T18:05:00.000Z',
    updatedAt: '2026-10-08T20:55:00.000Z',
  },
  {
    id: 5,
    sessionId: 2,
    targetId: 6,
    memberId: 2,
    plannedStart: '2026-10-08T20:30:00.000Z',
    plannedEnd: '2026-10-08T21:30:00.000Z',
    priority: 2,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-08T18:10:00.000Z',
    updatedAt: '2026-10-08T18:10:00.000Z',
  },
  {
    id: 6,
    sessionId: 2,
    targetId: 8,
    memberId: 3,
    plannedStart: '2026-10-08T21:00:00.000Z',
    plannedEnd: '2026-10-08T21:45:00.000Z',
    priority: 2,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-08T18:15:00.000Z',
    updatedAt: '2026-10-08T18:15:00.000Z',
  },
  {
    id: 7,
    sessionId: 2,
    targetId: 7,
    memberId: 1,
    plannedStart: '2026-10-08T22:00:00.000Z',
    plannedEnd: '2026-10-08T23:00:00.000Z',
    priority: 1,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-08T18:20:00.000Z',
    updatedAt: '2026-10-08T18:20:00.000Z',
  },
  {
    id: 8,
    sessionId: 2,
    targetId: 5,
    memberId: 2,
    plannedStart: '2026-10-08T22:15:00.000Z',
    plannedEnd: '2026-10-08T22:45:00.000Z',
    priority: 3,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-08T18:25:00.000Z',
    updatedAt: '2026-10-08T18:25:00.000Z',
  },
  {
    id: 9,
    sessionId: 3,
    targetId: 7,
    memberId: 1,
    plannedStart: '2026-10-23T19:30:00.000Z',
    plannedEnd: '2026-10-23T20:30:00.000Z',
    priority: 1,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-01T17:35:00.000Z',
    updatedAt: '2026-10-01T17:35:00.000Z',
  },
  {
    id: 10,
    sessionId: 3,
    targetId: 1,
    memberId: 2,
    plannedStart: '2026-10-23T21:00:00.000Z',
    plannedEnd: '2026-10-23T22:00:00.000Z',
    priority: 1,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-01T17:40:00.000Z',
    updatedAt: '2026-10-01T17:40:00.000Z',
  },
  {
    id: 11,
    sessionId: 3,
    targetId: 8,
    memberId: 3,
    plannedStart: '2026-10-23T19:45:00.000Z',
    plannedEnd: '2026-10-23T20:30:00.000Z',
    priority: 3,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-01T17:45:00.000Z',
    updatedAt: '2026-10-01T17:45:00.000Z',
  },
  {
    id: 12,
    sessionId: 3,
    targetId: 4,
    memberId: 1,
    plannedStart: '2026-10-23T21:00:00.000Z',
    plannedEnd: '2026-10-23T22:00:00.000Z',
    priority: 2,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-01T17:50:00.000Z',
    updatedAt: '2026-10-01T17:50:00.000Z',
  },
  {
    id: 13,
    sessionId: 4,
    targetId: 2,
    memberId: 1,
    plannedStart: '2026-11-13T18:00:00.000Z',
    plannedEnd: '2026-11-13T19:00:00.000Z',
    priority: 1,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-05T09:20:00.000Z',
    updatedAt: '2026-10-05T09:20:00.000Z',
  },
  {
    id: 14,
    sessionId: 4,
    targetId: 5,
    memberId: 3,
    plannedStart: '2026-11-13T19:00:00.000Z',
    plannedEnd: '2026-11-13T19:45:00.000Z',
    priority: 2,
    status: 'queued',
    observationNotes: '',
    seeingRating: null,
    observedAt: null,
    createdAt: '2026-10-05T09:25:00.000Z',
    updatedAt: '2026-10-05T09:25:00.000Z',
  },
];

const SEED_ACTIVITY: readonly SeedActivity[] = [
  {
    entityType: 'member',
    entityId: 1,
    action: 'created',
    message: 'Added member Mira Chen (lead).',
    createdAt: '2026-09-18T15:00:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 2,
    action: 'created',
    message: 'Added member Idris Bello (observer).',
    createdAt: '2026-09-18T15:10:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 3,
    action: 'created',
    message: 'Added member Sofia Marchetti (observer).',
    createdAt: '2026-09-18T15:20:00.000Z',
  },
  {
    entityType: 'member',
    entityId: 4,
    action: 'created',
    message: 'Added member Theo Okafor (guest).',
    createdAt: '2026-09-18T15:30:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 1,
    action: 'created',
    message: 'Added target "Andromeda Galaxy" (galaxy).',
    createdAt: '2026-09-19T16:00:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 2,
    action: 'created',
    message: 'Added target "Orion Nebula" (nebula).',
    createdAt: '2026-09-19T16:05:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 3,
    action: 'created',
    message: 'Added target "Saturn" (planet).',
    createdAt: '2026-09-19T16:10:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 4,
    action: 'created',
    message: 'Added target "Pleiades" (cluster).',
    createdAt: '2026-09-19T16:15:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 5,
    action: 'created',
    message: 'Added target "Albireo" (double star).',
    createdAt: '2026-09-19T16:20:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 6,
    action: 'created',
    message: 'Added target "Jupiter" (planet).',
    createdAt: '2026-09-19T16:25:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 7,
    action: 'created',
    message: 'Added target "Veil Nebula" (nebula).',
    createdAt: '2026-09-19T16:30:00.000Z',
  },
  {
    entityType: 'target',
    entityId: 8,
    action: 'created',
    message: 'Added target "Comet C/2025 A6" (other).',
    createdAt: '2026-09-19T16:35:00.000Z',
  },
  {
    entityType: 'session',
    entityId: 1,
    action: 'created',
    message: 'Planned session "October public night" at Ridgeline Rim.',
    createdAt: '2026-09-28T18:20:00.000Z',
  },
  {
    entityType: 'session',
    entityId: 1,
    action: 'started',
    message: 'Session "October public night" started at Ridgeline Rim.',
    createdAt: '2026-10-02T20:05:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 1,
    action: 'observed',
    message: 'Observed "Andromeda Galaxy" by Mira Chen (rating 4/5).',
    createdAt: '2026-10-02T21:35:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 2,
    action: 'observed',
    message: 'Observed "Saturn" by Idris Bello (rating 5/5).',
    createdAt: '2026-10-02T22:40:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 3,
    action: 'observed',
    message: 'Observed "Pleiades" by Sofia Marchetti (rating 3/5).',
    createdAt: '2026-10-02T23:30:00.000Z',
  },
  {
    entityType: 'session',
    entityId: 1,
    action: 'completed',
    message: 'Session "October public night" completed.',
    createdAt: '2026-10-03T08:45:00.000Z',
  },
  {
    entityType: 'session',
    entityId: 2,
    action: 'created',
    message: 'Planned session "Gemini meteor watch" at Pine Flat Overlook.',
    createdAt: '2026-10-08T18:00:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 5,
    action: 'queued',
    message: 'Queued "Jupiter" for Idris Bello.',
    createdAt: '2026-10-08T18:10:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 7,
    action: 'queued',
    message: 'Queued "Veil Nebula" for Mira Chen.',
    createdAt: '2026-10-08T18:20:00.000Z',
  },
  {
    entityType: 'session',
    entityId: 2,
    action: 'started',
    message: 'Session "Gemini meteor watch" started at Pine Flat Overlook.',
    createdAt: '2026-10-08T19:40:00.000Z',
  },
  {
    entityType: 'assignment',
    entityId: 4,
    action: 'observed',
    message: 'Observed "Orion Nebula" by Mira Chen (rating 4/5).',
    createdAt: '2026-10-08T20:55:00.000Z',
  },
];

/** True when no club data has been written yet, so seeding is safe. */
function isEmptyDatabase(db: Database.Database): boolean {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM sessions) +
         (SELECT COUNT(*) FROM targets) +
         (SELECT COUNT(*) FROM members) +
         (SELECT COUNT(*) FROM assignments) +
         (SELECT COUNT(*) FROM activity) AS total`,
    )
    .get() as { total: number } | undefined;
  return (row?.total ?? 0) === 0;
}

/**
 * Fills an empty database with the fixed club dataset: four members, eight
 * targets across every kind, four sessions (completed, in progress, two
 * planned), fourteen assignments with observed and queued records, and a
 * matching activity trail. All timestamps are fixed ISO strings near
 * 2026-10-09 so repeated runs are byte-for-byte identical.
 */
export function seedDatabase(db: Database.Database): void {
  const insertMember = db.prepare(
    `INSERT INTO members (id, name, callsign, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertTarget = db.prepare(
    `INSERT INTO targets (id, name, kind, magnitude, best_season, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertSession = db.prepare(
    `INSERT INTO sessions (id, title, site, starts_at, ends_at, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertAssignment = db.prepare(
    `INSERT INTO assignments (
       id, session_id, target_id, member_id, planned_start, planned_end, priority, status,
       observation_notes, seeing_rating, observed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertActivity = db.prepare(
    `INSERT INTO activity (entity_type, entity_id, action, message, created_at) VALUES (?, ?, ?, ?, ?)`,
  );

  const seed = db.transaction(() => {
    for (const member of SEED_MEMBERS) {
      insertMember.run(
        member.id,
        member.name,
        member.callsign,
        member.role,
        member.active,
        member.createdAt,
      );
    }
    for (const target of SEED_TARGETS) {
      insertTarget.run(
        target.id,
        target.name,
        target.kind,
        target.magnitude,
        target.bestSeason,
        target.notes,
        target.createdAt,
      );
    }
    for (const session of SEED_SESSIONS) {
      insertSession.run(
        session.id,
        session.title,
        session.site,
        session.startsAt,
        session.endsAt,
        session.status,
        session.notes,
        session.createdAt,
        session.updatedAt,
      );
    }
    for (const assignment of SEED_ASSIGNMENTS) {
      insertAssignment.run(
        assignment.id,
        assignment.sessionId,
        assignment.targetId,
        assignment.memberId,
        assignment.plannedStart,
        assignment.plannedEnd,
        assignment.priority,
        assignment.status,
        assignment.observationNotes,
        assignment.seeingRating,
        assignment.observedAt,
        assignment.createdAt,
        assignment.updatedAt,
      );
    }
    for (const entry of SEED_ACTIVITY) {
      insertActivity.run(
        entry.entityType,
        entry.entityId,
        entry.action,
        entry.message,
        entry.createdAt,
      );
    }
  });

  seed();
}

/**
 * A Nightward database handle: the live better-sqlite3 connection plus the
 * lifecycle helpers the API and tests need.
 */
export interface NightwardDatabase {
  /** The underlying synchronous better-sqlite3 connection. */
  readonly db: Database.Database;
  /** Resolved filename the connection was opened with (`:memory:` for tests). */
  readonly filename: string;
  /** Whether this handle seeds empty databases. */
  readonly seedEnabled: boolean;
  /** Idempotent close; safe to call twice. */
  close(): void;
  /** Deletes every row, resets id sequences, then reseeds when seeding is on. */
  reset(): void;
}

export interface CreateDatabaseOptions {
  /** Force seeding off (`false`) or on (`true`); defaults to `NIGHTWARD_SEED !== '0'`. */
  seed?: boolean;
}

function removeDatabaseFiles(filename: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${filename}${suffix}`;
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  }
}

class SqliteNightwardDatabase implements NightwardDatabase {
  readonly filename: string;
  readonly seedEnabled: boolean;
  private readonly handle: Database.Database;

  constructor(handle: Database.Database, filename: string, seedEnabled: boolean) {
    this.handle = handle;
    this.filename = filename;
    this.seedEnabled = seedEnabled;
  }

  get db(): Database.Database {
    return this.handle;
  }

  close(): void {
    if (this.handle.open) {
      this.handle.close();
    }
  }

  reset(): void {
    const wipe = this.handle.transaction(() => {
      this.handle.exec(
        'DELETE FROM activity; DELETE FROM assignments; DELETE FROM sessions; DELETE FROM targets; DELETE FROM members;',
      );
      this.handle
        .prepare(
          `DELETE FROM sqlite_sequence WHERE name IN ('sessions', 'targets', 'members', 'assignments', 'activity')`,
        )
        .run();
    });
    wipe();
    if (this.seedEnabled && isEmptyDatabase(this.handle)) {
      seedDatabase(this.handle);
    }
  }
}

/**
 * Opens (or creates) the Nightward database and makes sure the schema exists.
 *
 * - Default filename: `process.env.NIGHTWARD_DB_PATH` or `.tmp/nightward.sqlite`.
 * - `NIGHTWARD_RESET_DB=1` deletes the existing file (and its WAL sidecars)
 *   before opening; `:memory:` is never touched.
 * - `NIGHTWARD_SEED=0` (or `options.seed: false`) disables seed data.
 * - Parent directories are created automatically.
 */
export function createDatabase(
  filename: string = process.env.NIGHTWARD_DB_PATH ?? DEFAULT_DATABASE_FILENAME,
  options: CreateDatabaseOptions = {},
): NightwardDatabase {
  const resolvedFilename = filename === ':memory:' ? ':memory:' : path.resolve(filename);
  const seedEnabled = options.seed ?? process.env.NIGHTWARD_SEED !== '0';

  if (resolvedFilename !== ':memory:') {
    if (process.env.NIGHTWARD_RESET_DB === '1') {
      removeDatabaseFiles(resolvedFilename);
    }
    fs.mkdirSync(path.dirname(resolvedFilename), { recursive: true });
  }

  const handle = new Database(resolvedFilename);
  try {
    initializeDatabase(handle);
    if (seedEnabled && isEmptyDatabase(handle)) {
      seedDatabase(handle);
    }
  } catch (error) {
    handle.close();
    throw error;
  }

  return new SqliteNightwardDatabase(handle, resolvedFilename, seedEnabled);
}
