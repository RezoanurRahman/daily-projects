/**
 * Nightward repository: the only module that reads or writes club data.
 *
 * Rows are stored snake_case in SQLite and mapped to the shared camelCase
 * contracts here. Every mutation is validated in TypeScript first (the schema
 * CHECK constraints are a second line of defence, not the only one), every
 * mutation that touches more than one table runs in a transaction, and every
 * meaningful change appends an activity entry with a human message.
 *
 * Failures are raised as `StorageError`, which carries a machine code, a
 * status hint for the HTTP layer (400/404/409) and optional field details.
 */

import type {
  Activity,
  AnalyticsData,
  Assignment,
  AssignmentStatus,
  DashboardData,
  Member,
  MemberRole,
  Session,
  SessionStatus,
  SessionSummary,
  Target,
  TargetKind,
} from '../shared/contracts.js';
import {
  completionPercent,
  isAssignmentTransitionAllowed,
  isSessionTransitionAllowed,
  minutesBetween,
  rangesOverlap,
} from '../shared/domain.js';
import type { NightwardDatabase } from './db.js';

// ---------------------------------------------------------------------- errors

/** Machine-readable storage failure codes shared with the HTTP layer. */
export type StorageErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT';

/** Status hint attached to every storage failure. */
export type StorageErrorStatus = 400 | 404 | 409;

export const STORAGE_ERROR_STATUS: Record<StorageErrorCode, StorageErrorStatus> = {
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

/**
 * Typed storage failure. The API layer maps `status` onto the HTTP response and
 * forwards `code`, `message` and `details` into the error envelope.
 */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly status: StorageErrorStatus;
  readonly details: Record<string, string> | null;

  constructor(
    code: StorageErrorCode,
    message: string,
    details: Record<string, string> | null = null,
    status: StorageErrorStatus = STORAGE_ERROR_STATUS[code],
  ) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Alias some HTTP layers prefer when reading the status hint. */
  get statusCode(): number {
    return this.status;
  }
}

function fail(
  code: StorageErrorCode,
  message: string,
  details: Record<string, string> | null = null,
): StorageError {
  return new StorageError(code, message, details);
}

// ------------------------------------------------------------------ constants

const SESSION_STATUSES: readonly SessionStatus[] = [
  'planned',
  'in_progress',
  'completed',
  'cancelled',
];
const ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = ['queued', 'observed', 'skipped'];
const TARGET_KINDS: readonly TargetKind[] = [
  'planet',
  'nebula',
  'galaxy',
  'cluster',
  'double_star',
  'other',
];
const MEMBER_ROLES: readonly MemberRole[] = ['observer', 'lead', 'guest'];

const TITLE_MAX = 100;
const SITE_MAX = 120;
const NAME_MAX = 120;
const CALLSIGN_MAX = 20;
const SEASON_MAX = 60;
const NOTES_MAX = 2000;
const ACTIVITY_DEFAULT_LIMIT = 50;
const ACTIVITY_MAX_LIMIT = 500;

// ------------------------------------------------------------------ db shapes

interface SessionRow {
  id: number;
  title: string;
  site: string;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string;
  created_at: string;
  updated_at: string;
  target_count?: number | null;
  observed_count?: number | null;
}

interface TargetRow {
  id: number;
  name: string;
  kind: string;
  magnitude: number | null;
  best_season: string;
  notes: string;
  created_at: string;
}

interface MemberRow {
  id: number;
  name: string;
  callsign: string;
  role: string;
  active: number;
  created_at: string;
}

interface AssignmentRow {
  id: number;
  session_id: number;
  target_id: number;
  member_id: number;
  planned_start: string;
  planned_end: string;
  priority: number;
  status: string;
  observation_notes: string;
  seeing_rating: number | null;
  observed_at: string | null;
  created_at: string;
  updated_at: string;
  target_name: string;
  target_kind: string;
  member_name: string;
}

interface ActivityRow {
  id: number;
  entity_type: string;
  entity_id: number;
  action: string;
  message: string;
  created_at: string;
}

const SESSION_COLUMNS = `
  s.id, s.title, s.site, s.starts_at, s.ends_at, s.status, s.notes, s.created_at, s.updated_at,
  COUNT(a.id) AS target_count,
  COALESCE(SUM(CASE WHEN a.status = 'observed' THEN 1 ELSE 0 END), 0) AS observed_count
`;

const ASSIGNMENT_COLUMNS = `
  a.id, a.session_id, a.target_id, a.member_id, a.planned_start, a.planned_end, a.priority,
  a.status, a.observation_notes, a.seeing_rating, a.observed_at, a.created_at, a.updated_at,
  t.name AS target_name, t.kind AS target_kind, m.name AS member_name
`;

// ------------------------------------------------------------------ helpers

function nowIso(): string {
  return new Date().toISOString();
}

function requireText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') {
    throw fail('VALIDATION', `A ${field} is required.`, { [field]: 'Required.' });
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    throw fail('VALIDATION', `${field} cannot be empty.`, { [field]: 'Cannot be empty.' });
  }
  if (trimmed.length > max) {
    throw fail('VALIDATION', `${field} must be ${max} characters or fewer.`, {
      [field]: `At most ${max} characters.`,
    });
  }
  return trimmed;
}

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw fail('VALIDATION', `${field} must be text.`, { [field]: 'Must be text.' });
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw fail('VALIDATION', `${field} must be ${max} characters or fewer.`, {
      [field]: `At most ${max} characters.`,
    });
  }
  return trimmed;
}

function requireTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw fail('VALIDATION', `${field} must be an ISO timestamp.`, {
      [field]: 'Required ISO timestamp.',
    });
  }
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) {
    throw fail('VALIDATION', `${field} must be a valid ISO timestamp.`, {
      [field]: 'Invalid timestamp.',
    });
  }
  return new Date(millis).toISOString();
}

function requireId(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  throw fail('NOT_FOUND', 'That identifier does not exist.', { id: 'Unknown id.' });
}

function requireEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw fail('VALIDATION', `${field} must be one of: ${allowed.join(', ')}.`, {
    [field]: `Allowed: ${allowed.join(', ')}.`,
  });
}

function normalizePriority(value: unknown): 1 | 2 | 3 {
  if (value === undefined || value === null) return 1;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 3) {
    return value as 1 | 2 | 3;
  }
  throw fail('VALIDATION', 'priority must be 1, 2 or 3.', { priority: 'Must be 1, 2 or 3.' });
}

function normalizeMagnitude(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const magnitude = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(magnitude) || magnitude < -5 || magnitude > 30) {
    throw fail('VALIDATION', 'magnitude must be a number between -5 and 30.', {
      magnitude: 'Between -5 and 30.',
    });
  }
  return magnitude;
}

function normalizeRating(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5) {
    return value;
  }
  throw fail('VALIDATION', 'seeingRating must be an integer between 1 and 5.', {
    seeingRating: 'Integer between 1 and 5.',
  });
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function kindLabel(kind: string): string {
  return kind.replace(/_/g, ' ');
}

/** `2026-10-23 19:30–20:30 UTC`, widening when the window crosses midnight. */
function formatWindow(startIso: string, endIso: string): string {
  const start = `${startIso.slice(0, 10)} ${startIso.slice(11, 16)}`;
  if (startIso.slice(0, 10) === endIso.slice(0, 10)) {
    return `${start}–${endIso.slice(11, 16)} UTC`;
  }
  return `${start} → ${endIso.slice(0, 10)} ${endIso.slice(11, 16)} UTC`;
}

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseRangeBoundary(value: unknown, field: string, edge: 'start' | 'end'): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw fail('VALIDATION', `${field} must be a date or ISO timestamp.`, {
      [field]: 'Invalid date.',
    });
  }
  const candidate = isDateOnly(value)
    ? `${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`
    : value;
  const millis = Date.parse(candidate);
  if (!Number.isFinite(millis)) {
    throw fail('VALIDATION', `${field} must be a valid date or ISO timestamp.`, {
      [field]: 'Invalid date.',
    });
  }
  return millis;
}

// ------------------------------------------------------------------- inputs

export interface SessionFilters {
  status?: SessionStatus;
  q?: string;
}

export interface CreateSessionInput {
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  notes?: string | null;
}

export interface UpdateSessionInput {
  title?: string;
  site?: string;
  startsAt?: string;
  endsAt?: string;
  notes?: string | null;
  /** Optional shortcut: applies the shared transition rules to the status. */
  status?: SessionStatus;
}

export interface CreateTargetInput {
  name: string;
  kind: TargetKind;
  magnitude?: number | null;
  bestSeason?: string | null;
  notes?: string | null;
}

export interface CreateMemberInput {
  name: string;
  callsign?: string | null;
  role?: MemberRole;
  active?: boolean;
}

/** Fields a member update may change; `active` is the lifecycle flag. */
export interface UpdateMemberInput {
  active: boolean;
}

export interface CreateAssignmentInput {
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority?: number;
}

export interface UpdateAssignmentInput {
  status?: AssignmentStatus;
  plannedStart?: string;
  plannedEnd?: string;
  observationNotes?: string | null;
  seeingRating?: number | null;
  /**
   * Optional observation timestamp. It is only used when the assignment
   * becomes `observed`; a non-null value on a queued update is rejected
   * before SQLite can trip its `observed_at` CHECK constraint.
   */
  observedAt?: string | null;
}

/** A session together with its schedule and its activity trail. */
export type SessionDetail = Session & {
  assignments: Assignment[];
  activity: Activity[];
};

// ------------------------------------------------------------------- mapping

function mapSession(row: SessionRow): Session {
  const targetCount = row.target_count ?? 0;
  const observedCount = row.observed_count ?? 0;
  const session: Session = {
    id: row.id,
    title: row.title,
    site: row.site,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status as SessionStatus,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    targetCount,
    observedCount,
    completionPercent: completionPercent(observedCount, targetCount),
  };
  return session;
}

function mapTarget(row: TargetRow): Target {
  const target: Target = {
    id: row.id,
    name: row.name,
    kind: row.kind as TargetKind,
    magnitude: row.magnitude,
    bestSeason: row.best_season,
    notes: row.notes,
    createdAt: row.created_at,
  };
  return target;
}

function mapMember(row: MemberRow): Member {
  const member: Member = {
    id: row.id,
    name: row.name,
    callsign: row.callsign,
    role: row.role as MemberRole,
    active: row.active === 1,
    createdAt: row.created_at,
  };
  return member;
}

function mapAssignment(row: AssignmentRow): Assignment {
  const assignment: Assignment = {
    id: row.id,
    sessionId: row.session_id,
    targetId: row.target_id,
    memberId: row.member_id,
    plannedStart: row.planned_start,
    plannedEnd: row.planned_end,
    priority: normalizePriority(row.priority),
    status: row.status as AssignmentStatus,
    observationNotes: row.observation_notes,
    seeingRating: row.seeing_rating,
    observedAt: row.observed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    targetName: row.target_name,
    targetKind: row.target_kind as TargetKind,
    memberName: row.member_name,
  };
  return assignment;
}

function mapActivity(row: ActivityRow): Activity {
  const entry: Activity = {
    id: row.id,
    entityType: row.entity_type as Activity['entityType'],
    entityId: row.entity_id,
    action: row.action,
    message: row.message,
    createdAt: row.created_at,
  };
  return entry;
}

// --------------------------------------------------------------- repository

/**
 * Synchronous SQLite repository. Construct one per database handle (for
 * example `createRepository(createDatabase())`) and share it across routes.
 */
export class NightwardRepository {
  private readonly handle: NightwardDatabase;
  private readonly connection: NightwardDatabase['db'];

  constructor(database: NightwardDatabase) {
    this.handle = database;
    this.connection = database.db;
  }

  /** The database handle this repository writes to. */
  get database(): NightwardDatabase {
    return this.handle;
  }

  // ------------------------------------------------------------- sessions

  listSessions(filters: SessionFilters = {}): SessionSummary[] {
    const clauses: string[] = [];
    const params: string[] = [];

    if (filters.status !== undefined) {
      const status = requireEnum(filters.status, SESSION_STATUSES, 'status');
      clauses.push('s.status = ?');
      params.push(status);
    }
    if (filters.q !== undefined && filters.q !== null) {
      if (typeof filters.q !== 'string') {
        throw fail('VALIDATION', 'q must be text.', { q: 'Must be text.' });
      }
      const query = filters.q.trim();
      if (query !== '') {
        const like = `%${escapeLike(query)}%`;
        clauses.push(`(s.title LIKE ? ESCAPE '\\' OR s.site LIKE ? ESCAPE '\\')`);
        params.push(like, like);
      }
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.connection
      .prepare(
        `SELECT ${SESSION_COLUMNS}
         FROM sessions s
         LEFT JOIN assignments a ON a.session_id = s.id
         ${where}
         GROUP BY s.id
         ORDER BY s.starts_at ASC, s.id ASC`,
      )
      .all(...params) as SessionRow[];

    const summaries: Session[] = rows.map(mapSession);
    return summaries;
  }

  getSession(id: number): SessionDetail {
    const session = this.requireSession(id);
    const assignments = this.assignmentRowsForSession(session.id).map(mapAssignment);
    const activity = this.connection
      .prepare(
        `SELECT id, entity_type, entity_id, action, message, created_at
         FROM activity
         WHERE (entity_type = 'session' AND entity_id = ?)
            OR (entity_type = 'assignment' AND entity_id IN (SELECT id FROM assignments WHERE session_id = ?))
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
      )
      .all(session.id, session.id) as ActivityRow[];

    const detail: SessionDetail = {
      ...session,
      assignments,
      activity: activity.map(mapActivity),
    };
    return detail;
  }

  createSession(input: CreateSessionInput): SessionDetail {
    const title = requireText(input?.title, 'title', TITLE_MAX);
    const site = requireText(input?.site, 'site', SITE_MAX);
    const startsAt = requireTimestamp(input?.startsAt, 'startsAt');
    const endsAt = requireTimestamp(input?.endsAt, 'endsAt');
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw fail('VALIDATION', 'Session end must be after its start.', {
        endsAt: 'End must be after start.',
      });
    }
    const notes = optionalText(input?.notes, 'notes', NOTES_MAX);
    const timestamp = nowIso();

    const sessionId = this.transaction(() => {
      const result = this.connection
        .prepare(
          `INSERT INTO sessions (title, site, starts_at, ends_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'planned', ?, ?, ?)`,
        )
        .run(title, site, startsAt, endsAt, notes, timestamp, timestamp);
      const id = Number(result.lastInsertRowid);
      this.insertActivity(
        'session',
        id,
        'created',
        `Planned session "${title}" at ${site}.`,
        timestamp,
      );
      return id;
    });

    return this.getSession(sessionId);
  }

  updateSession(id: number, input: UpdateSessionInput): SessionDetail {
    const session = this.requireSession(id);
    this.assertSessionMutable(session);

    const title =
      input?.title === undefined ? session.title : requireText(input.title, 'title', TITLE_MAX);
    const site =
      input?.site === undefined ? session.site : requireText(input.site, 'site', SITE_MAX);
    const notes =
      input?.notes === undefined ? session.notes : optionalText(input.notes, 'notes', NOTES_MAX);
    const startsAt =
      input?.startsAt === undefined
        ? session.startsAt
        : requireTimestamp(input.startsAt, 'startsAt');
    const endsAt =
      input?.endsAt === undefined ? session.endsAt : requireTimestamp(input.endsAt, 'endsAt');

    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw fail('VALIDATION', 'Session end must be after its start.', {
        endsAt: 'End must be after start.',
      });
    }

    let status = session.status;
    if (input?.status !== undefined) {
      const requested = requireEnum(input.status, SESSION_STATUSES, 'status');
      if (requested !== session.status) {
        this.assertSessionTransition(session.status, requested);
        status = requested;
      }
    }

    if (startsAt !== session.startsAt || endsAt !== session.endsAt) {
      const outside = this.assignmentRowsForSession(session.id).find(
        (row) =>
          Date.parse(row.planned_start) < Date.parse(startsAt) ||
          Date.parse(row.planned_end) > Date.parse(endsAt),
      );
      if (outside) {
        throw fail(
          'CONFLICT',
          'The new session window would leave existing assignments outside it.',
          {
            startsAt: 'Assignments must stay inside the session window.',
            endsAt: 'Assignments must stay inside the session window.',
          },
        );
      }
    }

    const unchanged =
      title === session.title &&
      site === session.site &&
      notes === session.notes &&
      startsAt === session.startsAt &&
      endsAt === session.endsAt &&
      status === session.status;
    if (unchanged) {
      return this.getSession(session.id);
    }

    const timestamp = nowIso();
    this.transaction(() => {
      this.connection
        .prepare(
          `UPDATE sessions SET title = ?, site = ?, starts_at = ?, ends_at = ?, status = ?, notes = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(title, site, startsAt, endsAt, status, notes, timestamp, session.id);
      const message =
        status !== session.status
          ? `Session "${title}" moved from ${session.status} to ${status}.`
          : `Updated session "${title}" (${formatWindow(startsAt, endsAt)}).`;
      this.insertActivity(
        'session',
        session.id,
        status !== session.status ? 'status_changed' : 'updated',
        message,
        timestamp,
      );
    });

    return this.getSession(session.id);
  }

  transitionSession(id: number, status: SessionStatus): SessionDetail {
    const session = this.requireSession(id);
    const requested = requireEnum(status, SESSION_STATUSES, 'status');
    if (requested === session.status) {
      throw fail('CONFLICT', `Session is already ${session.status}.`, { status: session.status });
    }
    this.assertSessionTransition(session.status, requested);

    const timestamp = nowIso();
    this.transaction(() => {
      this.connection
        .prepare('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?')
        .run(requested, timestamp, session.id);
      this.insertActivity(
        'session',
        session.id,
        'status_changed',
        `Session "${session.title}" moved from ${session.status} to ${requested}.`,
        timestamp,
      );
    });

    return this.getSession(session.id);
  }

  // -------------------------------------------------------------- targets

  listTargets(q?: string): Target[] {
    const query = typeof q === 'string' ? q.trim() : '';
    const rows =
      query === ''
        ? (this.connection
            .prepare(
              `SELECT id, name, kind, magnitude, best_season, notes, created_at
               FROM targets ORDER BY name COLLATE NOCASE ASC, id ASC`,
            )
            .all() as TargetRow[])
        : (this.connection
            .prepare(
              `SELECT id, name, kind, magnitude, best_season, notes, created_at
               FROM targets WHERE name LIKE ? ESCAPE '\\'
               ORDER BY name COLLATE NOCASE ASC, id ASC`,
            )
            .all(`%${escapeLike(query)}%`) as TargetRow[]);
    return rows.map(mapTarget);
  }

  createTarget(input: CreateTargetInput): Target {
    const name = requireText(input?.name, 'name', NAME_MAX);
    const kind = requireEnum(input?.kind, TARGET_KINDS, 'kind');
    const magnitude = normalizeMagnitude(input?.magnitude);
    const bestSeason = optionalText(input?.bestSeason, 'bestSeason', SEASON_MAX);
    const notes = optionalText(input?.notes, 'notes', NOTES_MAX);

    const duplicate = this.connection
      .prepare('SELECT id FROM targets WHERE name = ? COLLATE NOCASE')
      .get(name) as { id: number } | undefined;
    if (duplicate) {
      throw fail('CONFLICT', `A target named "${name}" already exists.`, {
        name: 'Name already in use.',
      });
    }

    const timestamp = nowIso();
    const targetId = this.transaction(() => {
      const result = this.connection
        .prepare(
          `INSERT INTO targets (name, kind, magnitude, best_season, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(name, kind, magnitude, bestSeason, notes, timestamp);
      const id = Number(result.lastInsertRowid);
      this.insertActivity(
        'target',
        id,
        'created',
        `Added target "${name}" (${kindLabel(kind)}).`,
        timestamp,
      );
      return id;
    });

    return this.requireTarget(targetId);
  }

  // -------------------------------------------------------------- members

  listMembers(active?: boolean): Member[] {
    const where = active === true ? 'WHERE active = 1' : active === false ? 'WHERE active = 0' : '';
    const rows = this.connection
      .prepare(
        `SELECT id, name, callsign, role, active, created_at FROM members
         ${where} ORDER BY name COLLATE NOCASE ASC, id ASC`,
      )
      .all() as MemberRow[];
    return rows.map(mapMember);
  }

  createMember(input: CreateMemberInput): Member {
    const name = requireText(input?.name, 'name', NAME_MAX);
    const callsign = optionalText(input?.callsign, 'callsign', CALLSIGN_MAX);
    const role =
      input?.role === undefined ? 'observer' : requireEnum(input.role, MEMBER_ROLES, 'role');
    const active = input?.active === undefined ? true : Boolean(input.active);

    const duplicate = this.connection
      .prepare('SELECT id FROM members WHERE name = ? COLLATE NOCASE')
      .get(name) as { id: number } | undefined;
    if (duplicate) {
      throw fail('CONFLICT', `A member named "${name}" already exists.`, {
        name: 'Name already in use.',
      });
    }

    const timestamp = nowIso();
    const memberId = this.transaction(() => {
      const result = this.connection
        .prepare(
          'INSERT INTO members (name, callsign, role, active, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(name, callsign, role, active ? 1 : 0, timestamp);
      const id = Number(result.lastInsertRowid);
      const suffix = callsign === '' ? '' : `, call sign ${callsign}`;
      this.insertActivity(
        'member',
        id,
        'created',
        `Added member ${name} (${role}${suffix}).`,
        timestamp,
      );
      return id;
    });

    return this.requireMember(memberId);
  }

  /**
   * Retires (`active: false`) or reactivates (`active: true`) a member. The
   * row and its history stay intact, so existing assignments keep their
   * member reference. Setting the value it already has is a no-op without an
   * activity entry; a real change writes exactly one `updated` entry.
   */
  updateMember(id: number, input: UpdateMemberInput): Member {
    const member = this.requireMember(id);
    if (typeof input?.active !== 'boolean') {
      throw fail('VALIDATION', 'active must be true or false.', {
        active: 'Must be true or false.',
      });
    }
    const active = input.active;
    if (active === member.active) {
      return member;
    }

    const timestamp = nowIso();
    this.transaction(() => {
      this.connection
        .prepare('UPDATE members SET active = ? WHERE id = ?')
        .run(active ? 1 : 0, member.id);
      this.insertActivity(
        'member',
        member.id,
        'updated',
        active
          ? `Reactivated member ${member.name} (active).`
          : `Retired member ${member.name} (inactive; history is kept).`,
        timestamp,
      );
    });

    return this.requireMember(member.id);
  }

  // ---------------------------------------------------------- assignments

  addAssignment(sessionId: number, input: CreateAssignmentInput): Assignment {
    const session = this.requireSession(sessionId);
    this.assertSessionAcceptsAssignments(session);
    const target = this.requireTarget(input?.targetId);
    const member = this.requireMember(input?.memberId);
    const plannedStart = requireTimestamp(input?.plannedStart, 'plannedStart');
    const plannedEnd = requireTimestamp(input?.plannedEnd, 'plannedEnd');
    const priority = normalizePriority(input?.priority);
    this.assertAssignmentWindow(plannedStart, plannedEnd, session);

    const siblings = this.assignmentRowsForSession(session.id);
    const duplicate = siblings.find((row) => row.target_id === target.id);
    if (duplicate) {
      throw fail('CONFLICT', `"${target.name}" is already scheduled for this session.`, {
        targetId: 'Target already assigned to this session.',
      });
    }
    const clash = siblings.find(
      (row) =>
        row.member_id === member.id &&
        rangesOverlap(row.planned_start, row.planned_end, plannedStart, plannedEnd),
    );
    if (clash) {
      throw fail(
        'CONFLICT',
        `${member.name} already has "${clash.target_name}" scheduled from ${formatWindow(
          clash.planned_start,
          clash.planned_end,
        )}.`,
        { memberId: 'Overlaps another assignment for this member.' },
      );
    }

    const timestamp = nowIso();
    const assignmentId = this.transaction(() => {
      const result = this.connection
        .prepare(
          `INSERT INTO assignments (
             session_id, target_id, member_id, planned_start, planned_end, priority, status,
             observation_notes, seeing_rating, observed_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'queued', '', NULL, NULL, ?, ?)`,
        )
        .run(
          session.id,
          target.id,
          member.id,
          plannedStart,
          plannedEnd,
          priority,
          timestamp,
          timestamp,
        );
      const id = Number(result.lastInsertRowid);
      this.insertActivity(
        'assignment',
        id,
        'queued',
        `Queued "${target.name}" for ${member.name} (${formatWindow(plannedStart, plannedEnd)}).`,
        timestamp,
      );
      return id;
    });

    return this.requireAssignment(assignmentId);
  }

  updateAssignment(id: number, input: UpdateAssignmentInput): Assignment {
    const assignment = this.requireAssignment(id);
    const session = this.requireSession(assignment.sessionId);
    this.assertSessionAcceptsAssignments(session);
    if (assignment.status !== 'queued') {
      throw fail(
        'CONFLICT',
        `Only queued assignments can be edited; this one is already ${assignment.status}.`,
        { status: `Terminal status: ${assignment.status}.` },
      );
    }

    const nextStatus: AssignmentStatus =
      input?.status === undefined
        ? 'queued'
        : requireEnum(input.status, ASSIGNMENT_STATUSES, 'status');
    if (nextStatus !== 'queued' && !isAssignmentTransitionAllowed('queued', nextStatus)) {
      throw fail('CONFLICT', `An assignment cannot move from queued to ${nextStatus}.`, {
        status: `From queued, allowed: observed, skipped.`,
      });
    }

    const plannedStart =
      input?.plannedStart === undefined
        ? assignment.plannedStart
        : requireTimestamp(input.plannedStart, 'plannedStart');
    const plannedEnd =
      input?.plannedEnd === undefined
        ? assignment.plannedEnd
        : requireTimestamp(input.plannedEnd, 'plannedEnd');
    this.assertAssignmentWindow(plannedStart, plannedEnd, session);

    const clash = this.assignmentRowsForSession(session.id).find(
      (row) =>
        row.id !== assignment.id &&
        row.member_id === assignment.memberId &&
        rangesOverlap(row.planned_start, row.planned_end, plannedStart, plannedEnd),
    );
    if (clash) {
      throw fail(
        'CONFLICT',
        `${assignment.memberName} already has "${clash.target_name}" scheduled from ${formatWindow(
          clash.planned_start,
          clash.planned_end,
        )}.`,
        { memberId: 'Overlaps another assignment for this member.' },
      );
    }

    const observationNotes =
      input?.observationNotes === undefined
        ? assignment.observationNotes
        : optionalText(input.observationNotes, 'observationNotes', NOTES_MAX);
    const seeingRating =
      input?.seeingRating === undefined
        ? assignment.seeingRating
        : normalizeRating(input.seeingRating);
    const suppliedObservedAt = input?.observedAt;
    let observedAt: string | null;
    if (nextStatus === 'observed') {
      observedAt =
        suppliedObservedAt === undefined || suppliedObservedAt === null
          ? (assignment.observedAt ?? nowIso())
          : requireTimestamp(suppliedObservedAt, 'observedAt');
    } else {
      if (
        nextStatus === 'queued' &&
        suppliedObservedAt !== undefined &&
        suppliedObservedAt !== null
      ) {
        throw fail(
          'VALIDATION',
          'observedAt can only be supplied when the assignment is observed.',
          {
            observedAt: 'Only allowed with status observed.',
          },
        );
      }
      // Skipped rows keep observed_at NULL (SQL CHECK); a supplied timestamp is ignored.
      observedAt = null;
    }

    const unchanged =
      nextStatus === assignment.status &&
      plannedStart === assignment.plannedStart &&
      plannedEnd === assignment.plannedEnd &&
      observationNotes === assignment.observationNotes &&
      seeingRating === assignment.seeingRating &&
      observedAt === assignment.observedAt;
    if (unchanged) {
      return assignment;
    }

    const timestamp = nowIso();
    this.transaction(() => {
      this.connection
        .prepare(
          `UPDATE assignments
           SET planned_start = ?, planned_end = ?, status = ?, observation_notes = ?,
               seeing_rating = ?, observed_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          plannedStart,
          plannedEnd,
          nextStatus,
          observationNotes,
          seeingRating,
          observedAt,
          timestamp,
          assignment.id,
        );

      let action = 'updated';
      let message = `Updated assignment "${assignment.targetName}" for ${assignment.memberName}.`;
      if (nextStatus === 'observed') {
        action = 'observed';
        const rating = seeingRating === null ? '' : ` (rating ${seeingRating}/5)`;
        message = `Observed "${assignment.targetName}" by ${assignment.memberName}${rating}.`;
      } else if (nextStatus === 'skipped') {
        action = 'skipped';
        const reason = observationNotes === '' ? '' : ` — ${observationNotes}`;
        message = `Skipped "${assignment.targetName}" for ${assignment.memberName}${reason}.`;
      }
      this.insertActivity('assignment', assignment.id, action, message, timestamp);
    });

    return this.requireAssignment(assignment.id);
  }

  deleteQueuedAssignment(id: number): Assignment {
    const assignment = this.requireAssignment(id);
    const session = this.requireSession(assignment.sessionId);
    this.assertSessionAcceptsAssignments(session);
    if (assignment.status !== 'queued') {
      throw fail(
        'CONFLICT',
        `Only queued assignments can be deleted; this one is already ${assignment.status}.`,
        { status: `Terminal status: ${assignment.status}.` },
      );
    }

    const timestamp = nowIso();
    this.transaction(() => {
      this.connection.prepare('DELETE FROM assignments WHERE id = ?').run(assignment.id);
      this.insertActivity(
        'assignment',
        assignment.id,
        'deleted',
        `Removed queued assignment "${assignment.targetName}" for ${assignment.memberName}.`,
        timestamp,
      );
    });

    return assignment;
  }

  // ------------------------------------------------------------- activity

  listActivity(limit: number = ACTIVITY_DEFAULT_LIMIT): Activity[] {
    const size = Number.isFinite(limit)
      ? Math.min(Math.max(Math.trunc(limit), 1), ACTIVITY_MAX_LIMIT)
      : ACTIVITY_DEFAULT_LIMIT;
    const rows = this.connection
      .prepare(
        `SELECT id, entity_type, entity_id, action, message, created_at
         FROM activity ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(size) as ActivityRow[];
    return rows.map(mapActivity);
  }

  // ------------------------------------------------------------ dashboard

  getDashboard(): DashboardData {
    const nowMs = Date.now();
    const sessions = this.listSessions();
    const upcoming: SessionSummary[] = sessions.filter(
      (session) =>
        (session.status === 'planned' || session.status === 'in_progress') &&
        Date.parse(session.endsAt) >= nowMs,
    );
    const nextSession: SessionSummary | null = upcoming[0] ?? null;

    const activeTargets = this.countRows('SELECT COUNT(*) AS total FROM targets');
    const observationsLogged = this.countRows(
      `SELECT COUNT(*) AS total FROM assignments WHERE status = 'observed'`,
    );
    const assignmentsTotal = this.countRows('SELECT COUNT(*) AS total FROM assignments');

    const load = this.loadAggregates();
    const dashboard: DashboardData = {
      metrics: {
        upcomingSessions: upcoming.length,
        activeTargets,
        observationsLogged,
        completionPercent: completionPercent(observationsLogged, assignmentsTotal),
      },
      nextSession,
      upcomingSessions: upcoming,
      recentActivity: this.listActivity(10),
      typeBreakdown: load.typeBreakdown,
      memberLoad: load.memberLoad,
    };
    return dashboard;
  }

  // ------------------------------------------------------------ analytics

  getAnalytics(from?: string, to?: string): AnalyticsData {
    const fromMs = parseRangeBoundary(from, 'from', 'start');
    const toMs = parseRangeBoundary(to, 'to', 'end');
    if (fromMs !== null && toMs !== null && fromMs > toMs) {
      throw fail('VALIDATION', 'The analytics range is inverted: from must not be after to.', {
        from: 'Must not be after to.',
      });
    }

    const sessionRows = this.connection
      .prepare(
        `SELECT s.id, s.title, s.site, s.starts_at, s.ends_at, s.status, s.notes, s.created_at, s.updated_at
         FROM sessions s ORDER BY s.starts_at ASC, s.id ASC`,
      )
      .all() as SessionRow[];

    const lower = fromMs ?? Number.NEGATIVE_INFINITY;
    const upper = toMs ?? Number.POSITIVE_INFINITY;

    const inRange = sessionRows.filter((row) => {
      const start = Date.parse(row.starts_at);
      return start >= lower && start <= upper;
    });
    const rangeIds = new Set(inRange.map((row) => row.id));

    const assignments = this.assignmentRows().filter((row) => rangeIds.has(row.session_id));
    const observationsLogged = assignments.filter((row) => row.status === 'observed').length;
    const targetsPlanned = assignments.length;
    const observedMinutes = assignments
      .filter((row) => row.status === 'observed')
      .reduce((total, row) => total + minutesBetween(row.planned_start, row.planned_end), 0);

    const kindTotals = new Map<TargetKind, { planned: number; observed: number }>();
    for (const row of assignments) {
      const kind = row.target_kind as TargetKind;
      const entry = kindTotals.get(kind) ?? { planned: 0, observed: 0 };
      entry.planned += 1;
      if (row.status === 'observed') entry.observed += 1;
      kindTotals.set(kind, entry);
    }

    const memberTotals = new Map<
      number,
      { memberName: string; plannedMinutes: number; observedMinutes: number }
    >();
    for (const row of assignments) {
      const entry = memberTotals.get(row.member_id) ?? {
        memberName: row.member_name,
        plannedMinutes: 0,
        observedMinutes: 0,
      };
      const duration = minutesBetween(row.planned_start, row.planned_end);
      entry.plannedMinutes += duration;
      if (row.status === 'observed') entry.observedMinutes += duration;
      memberTotals.set(row.member_id, entry);
    }

    const sessionsPlanned = inRange.filter((row) => row.status !== 'cancelled').length;
    const sessionsCompleted = inRange.filter((row) => row.status === 'completed').length;

    const hasFrom = from !== undefined && from !== '';
    const hasTo = to !== undefined && to !== '';
    let echoFrom = hasFrom ? (from as string) : (sessionRows[0]?.starts_at.slice(0, 10) ?? '');
    let echoTo = hasTo
      ? (to as string)
      : (sessionRows[sessionRows.length - 1]?.starts_at.slice(0, 10) ?? '');
    if (echoFrom !== '' && echoTo !== '' && echoFrom > echoTo) {
      // Keep the echoed range readable when one side was inferred.
      if (hasFrom && !hasTo) echoTo = echoFrom;
      else if (!hasFrom && hasTo) echoFrom = echoTo;
    }

    const analytics: AnalyticsData = {
      from: echoFrom,
      to: echoTo,
      sessionsPlanned,
      sessionsCompleted,
      targetsPlanned,
      observationsLogged,
      completionPercent: completionPercent(observationsLogged, targetsPlanned),
      observedMinutes,
      byKind: TARGET_KINDS.filter((kind) => kindTotals.has(kind)).map((kind) => ({
        kind,
        planned: kindTotals.get(kind)?.planned ?? 0,
        observed: kindTotals.get(kind)?.observed ?? 0,
      })),
      byMember: [...memberTotals.entries()]
        .map(([memberId, entry]) => ({
          memberId,
          memberName: entry.memberName,
          plannedMinutes: entry.plannedMinutes,
          observedMinutes: entry.observedMinutes,
        }))
        .sort(
          (a, b) => b.plannedMinutes - a.plannedMinutes || a.memberName.localeCompare(b.memberName),
        ),
    };
    return analytics;
  }

  // ----------------------------------------------------------------- csv

  /**
   * One RFC 4180 CSV with a header and one escaped row for every session,
   * target, member and assignment (SPEC AC-5.4). Fields that do not apply to
   * an entity stay empty; target magnitude and best season live in the notes
   * column because the shared header has no dedicated columns for them. The
   * API layer attaches the filename via Content-Disposition.
   */
  exportCsv(): string {
    const lines: string[] = [CSV_COLUMNS.join(',')];

    const sessions = this.connection
      .prepare(
        `SELECT id, title, site, starts_at, ends_at, status, notes, created_at, updated_at
         FROM sessions ORDER BY id ASC`,
      )
      .all() as SessionRow[];
    for (const session of sessions) {
      lines.push(
        csvRow({
          record: 'session',
          id: session.id,
          title: session.title,
          name: '',
          site: session.site,
          status: session.status,
          starts_at: session.starts_at,
          ends_at: session.ends_at,
          notes: session.notes,
        }),
      );
    }

    const targets = this.connection
      .prepare(
        `SELECT id, name, kind, magnitude, best_season, notes, created_at
         FROM targets ORDER BY id ASC`,
      )
      .all() as TargetRow[];
    for (const target of targets) {
      const notes = [
        target.magnitude === null ? '' : `magnitude ${target.magnitude}`,
        target.best_season === '' ? '' : `best season ${target.best_season}`,
        target.notes,
      ]
        .filter((part) => part !== '')
        .join('; ');
      lines.push(
        csvRow({
          record: 'target',
          id: target.id,
          name: target.name,
          kind: target.kind,
          notes,
        }),
      );
    }

    const members = this.connection
      .prepare('SELECT id, name, callsign, role, active, created_at FROM members ORDER BY id ASC')
      .all() as MemberRow[];
    for (const member of members) {
      lines.push(
        csvRow({
          record: 'member',
          id: member.id,
          name: member.name,
          member: member.callsign,
          status: member.active === 1 ? member.role : `${member.role} (inactive)`,
        }),
      );
    }

    const assignments = this.assignmentRows();
    const sessionTitles = new Map(sessions.map((session) => [session.id, session.title]));
    for (const assignment of assignments) {
      lines.push(
        csvRow({
          record: 'assignment',
          id: assignment.id,
          session_id: assignment.session_id,
          title: sessionTitles.get(assignment.session_id) ?? '',
          name: assignment.target_name,
          member: assignment.member_name,
          kind: assignment.target_kind,
          status: assignment.status,
          priority: assignment.priority,
          planned_start: assignment.planned_start,
          planned_end: assignment.planned_end,
          observed_at: assignment.observed_at ?? '',
          notes: assignment.observation_notes,
        }),
      );
    }

    return `${lines.join('\r\n')}\r\n`;
  }

  // --------------------------------------------------------- api aliases

  /** Alias for `addAssignment`, matching the POST /sessions/:id/assignments route. */
  createAssignment(sessionId: number, input: CreateAssignmentInput): Assignment {
    return this.addAssignment(sessionId, input);
  }

  /** Alias for `deleteQueuedAssignment`; still refuses non-queued rows. */
  deleteAssignment(id: number): Assignment {
    return this.deleteQueuedAssignment(id);
  }

  /** Alias for `transitionSession`, matching the POST /sessions/:id/status route. */
  setSessionStatus(id: number, status: SessionStatus): SessionDetail {
    return this.transitionSession(id, status);
  }

  // ------------------------------------------------------------ internals

  private transaction<T>(work: () => T): T {
    return this.connection.transaction(work)();
  }

  private insertActivity(
    entityType: string,
    entityId: number,
    action: string,
    message: string,
    createdAt: string,
  ): void {
    this.connection
      .prepare(
        'INSERT INTO activity (entity_type, entity_id, action, message, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(entityType, entityId, action, message, createdAt);
  }

  private countRows(sql: string): number {
    const row = this.connection.prepare(sql).get() as { total: number } | undefined;
    return row?.total ?? 0;
  }

  private requireSession(id: number): Session {
    const sessionId = requireId(id);
    const row = this.connection
      .prepare(
        `SELECT ${SESSION_COLUMNS}
         FROM sessions s
         LEFT JOIN assignments a ON a.session_id = s.id
         WHERE s.id = ?
         GROUP BY s.id`,
      )
      .get(sessionId) as SessionRow | undefined;
    if (!row) {
      throw fail('NOT_FOUND', `Session ${sessionId} was not found.`, { id: String(sessionId) });
    }
    return mapSession(row);
  }

  private requireTarget(id: unknown): Target {
    const targetId = requireId(id);
    const row = this.connection
      .prepare(
        `SELECT id, name, kind, magnitude, best_season, notes, created_at FROM targets WHERE id = ?`,
      )
      .get(targetId) as TargetRow | undefined;
    if (!row) {
      throw fail('NOT_FOUND', `Target ${targetId} was not found.`, { id: String(targetId) });
    }
    return mapTarget(row);
  }

  private requireMember(id: unknown): Member {
    const memberId = requireId(id);
    const row = this.connection
      .prepare('SELECT id, name, callsign, role, active, created_at FROM members WHERE id = ?')
      .get(memberId) as MemberRow | undefined;
    if (!row) {
      throw fail('NOT_FOUND', `Member ${memberId} was not found.`, { id: String(memberId) });
    }
    return mapMember(row);
  }

  private requireAssignment(id: number): Assignment {
    const assignmentId = requireId(id);
    const row = this.connection
      .prepare(
        `SELECT ${ASSIGNMENT_COLUMNS} FROM assignments a
                JOIN targets t ON t.id = a.target_id
                JOIN members m ON m.id = a.member_id
                WHERE a.id = ?`,
      )
      .get(assignmentId) as AssignmentRow | undefined;
    if (!row) {
      throw fail('NOT_FOUND', `Assignment ${assignmentId} was not found.`, {
        id: String(assignmentId),
      });
    }
    return mapAssignment(row);
  }

  private assignmentRows(): AssignmentRow[] {
    return this.connection
      .prepare(
        `SELECT ${ASSIGNMENT_COLUMNS}
         FROM assignments a
         JOIN targets t ON t.id = a.target_id
         JOIN members m ON m.id = a.member_id
         ORDER BY a.planned_start ASC, a.id ASC`,
      )
      .all() as AssignmentRow[];
  }

  private assignmentRowsForSession(sessionId: number): AssignmentRow[] {
    return this.connection
      .prepare(
        `SELECT ${ASSIGNMENT_COLUMNS}
         FROM assignments a
         JOIN targets t ON t.id = a.target_id
         JOIN members m ON m.id = a.member_id
         WHERE a.session_id = ?
         ORDER BY a.planned_start ASC, a.id ASC`,
      )
      .all(sessionId) as AssignmentRow[];
  }

  /** Dashboard/analytics share the per-kind and per-member load aggregation. */
  private loadAggregates(): {
    typeBreakdown: DashboardData['typeBreakdown'];
    memberLoad: DashboardData['memberLoad'];
  } {
    const assignments = this.assignmentRows();
    const kindTotals = new Map<TargetKind, { planned: number; observed: number }>();
    for (const row of assignments) {
      const kind = row.target_kind as TargetKind;
      const entry = kindTotals.get(kind) ?? { planned: 0, observed: 0 };
      entry.planned += 1;
      if (row.status === 'observed') entry.observed += 1;
      kindTotals.set(kind, entry);
    }

    const memberTotals = new Map<
      number,
      { memberName: string; plannedMinutes: number; observedMinutes: number }
    >();
    for (const row of assignments) {
      const entry = memberTotals.get(row.member_id) ?? {
        memberName: row.member_name,
        plannedMinutes: 0,
        observedMinutes: 0,
      };
      const duration = minutesBetween(row.planned_start, row.planned_end);
      entry.plannedMinutes += duration;
      if (row.status === 'observed') entry.observedMinutes += duration;
      memberTotals.set(row.member_id, entry);
    }

    return {
      typeBreakdown: TARGET_KINDS.filter((kind) => kindTotals.has(kind)).map((kind) => ({
        kind,
        planned: kindTotals.get(kind)?.planned ?? 0,
        observed: kindTotals.get(kind)?.observed ?? 0,
      })),
      memberLoad: [...memberTotals.entries()]
        .map(([memberId, entry]) => ({
          memberId,
          memberName: entry.memberName,
          plannedMinutes: entry.plannedMinutes,
          observedMinutes: entry.observedMinutes,
        }))
        .sort(
          (a, b) => b.plannedMinutes - a.plannedMinutes || a.memberName.localeCompare(b.memberName),
        ),
    };
  }

  private assertSessionMutable(session: Session): void {
    if (session.status === 'completed' || session.status === 'cancelled') {
      throw fail('CONFLICT', `This session is ${session.status} and can no longer be changed.`, {
        status: `Terminal status: ${session.status}.`,
      });
    }
  }

  private assertSessionAcceptsAssignments(session: Session): void {
    if (session.status === 'completed' || session.status === 'cancelled') {
      throw fail('CONFLICT', `Assignments cannot change while the session is ${session.status}.`, {
        status: `Terminal status: ${session.status}.`,
      });
    }
  }

  private assertSessionTransition(from: SessionStatus, to: SessionStatus): void {
    if (!isSessionTransitionAllowed(from, to)) {
      throw fail('CONFLICT', `A session cannot move from ${from} to ${to}.`, {
        status: `From ${from}, this transition is not allowed.`,
      });
    }
  }

  private assertAssignmentWindow(startIso: string, endIso: string, session: Session): void {
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      throw fail('VALIDATION', 'The assignment must end after it starts.', {
        plannedEnd: 'End must be after start.',
      });
    }
    if (
      Date.parse(startIso) < Date.parse(session.startsAt) ||
      Date.parse(endIso) > Date.parse(session.endsAt)
    ) {
      throw fail(
        'VALIDATION',
        `The assignment must fall inside the session window (${formatWindow(session.startsAt, session.endsAt)}).`,
        { plannedStart: 'Outside the session window.' },
      );
    }
  }
}

/** Shared export columns; the exact order is part of SPEC AC-5.4. */
const CSV_COLUMNS = [
  'record',
  'id',
  'session_id',
  'title',
  'name',
  'member',
  'site',
  'kind',
  'status',
  'priority',
  'starts_at',
  'ends_at',
  'planned_start',
  'planned_end',
  'observed_at',
  'notes',
] as const;

type CsvColumn = (typeof CSV_COLUMNS)[number];

/** Renders one export record in the shared column order, escaping every cell. */
function csvRow(values: Partial<Record<CsvColumn, string | number | null>>): string {
  return CSV_COLUMNS.map((column) => csvCell(values[column] ?? '')).join(',');
}

function csvCell(value: string | number): string {
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Factory used by the API layer; equivalent to `new NightwardRepository(db)`. */
export function createRepository(database: NightwardDatabase): NightwardRepository {
  return new NightwardRepository(database);
}

/** Secondary spelling kept for callers that prefer a fully qualified name. */
export const createNightwardRepository = createRepository;
