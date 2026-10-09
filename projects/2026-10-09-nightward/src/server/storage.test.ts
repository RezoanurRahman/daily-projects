/**
 * Nightward storage tests.
 *
 * Every case opens its own in-memory database with seeding switched off, so
 * the tests never touch the user database at `.tmp/nightward.sqlite`. The
 * persistence case uses a throwaway directory under the OS temp folder.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, type NightwardDatabase } from './db.js';
import {
  createRepository,
  NightwardRepository,
  StorageError,
  type UpdateMemberInput,
} from './repository.js';

const SESSION_START = '2030-05-01T20:00:00.000Z';
const SESSION_END = '2030-05-02T02:00:00.000Z';

const openHandles: NightwardDatabase[] = [];
const tempDirs: string[] = [];

function memoryDatabase(options: { seed?: boolean } = { seed: false }): NightwardDatabase {
  const database = createDatabase(':memory:', options);
  openHandles.push(database);
  return database;
}

function tempDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nightward-storage-'));
  tempDirs.push(directory);
  return directory;
}

function storageErrorOf(action: () => unknown): StorageError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(StorageError);
    return error as StorageError;
  }
  throw new Error('Expected the call to throw a StorageError.');
}

afterEach(() => {
  while (openHandles.length > 0) {
    openHandles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory !== undefined) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});

function basicFixtures(database: NightwardDatabase) {
  const repository = createRepository(database);
  const target = repository.createTarget({ name: 'Orion Nebula', kind: 'nebula', magnitude: 4 });
  const member = repository.createMember({ name: 'Mira Chen', callsign: 'MC-7', role: 'lead' });
  const session = repository.createSession({
    title: 'Test night',
    site: 'Test field',
    startsAt: SESSION_START,
    endsAt: SESSION_END,
  });
  return { repository, target, member, session };
}

describe('schema and connection', () => {
  it('enables foreign keys, records the schema version, and creates every table', () => {
    const database = memoryDatabase();
    expect(database.db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(database.db.pragma('user_version', { simple: true })).toBe(1);

    const names = (
      database.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(names).toEqual(
      expect.arrayContaining(['activity', 'assignments', 'members', 'sessions', 'targets']),
    );

    const indexes = (
      database.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'idx_activity_created',
        'idx_assignments_member',
        'idx_assignments_session',
        'idx_members_active',
        'idx_sessions_starts_at',
        'idx_targets_name',
      ]),
    );
  });

  it('rejects rows that violate CHECK constraints even when written directly', () => {
    const database = memoryDatabase();
    database.db
      .prepare(
        `INSERT INTO sessions (title, site, starts_at, ends_at, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'planned', '', ?, ?)`,
      )
      .run('Direct', 'Field', SESSION_START, SESSION_END, SESSION_START, SESSION_START);

    expect(() =>
      database.db
        .prepare(
          `INSERT INTO sessions (title, site, starts_at, ends_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'archived', '', ?, ?)`,
        )
        .run('Bad status', 'Field', SESSION_START, SESSION_END, SESSION_START, SESSION_START),
    ).toThrow(/CHECK/);

    expect(() =>
      database.db
        .prepare(
          `INSERT INTO sessions (title, site, starts_at, ends_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'planned', '', ?, ?)`,
        )
        .run('Backwards', 'Field', SESSION_END, SESSION_START, SESSION_START, SESSION_START),
    ).toThrow(/CHECK/);
  });

  it('refuses assignments that reference missing sessions, targets, or members', () => {
    const database = memoryDatabase();
    const insert = database.db.prepare(
      `INSERT INTO assignments (
         session_id, target_id, member_id, planned_start, planned_end, priority, status,
         observation_notes, seeing_rating, observed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, 'queued', '', NULL, NULL, ?, ?)`,
    );
    expect(() =>
      insert.run(999, 1, 1, SESSION_START, SESSION_END, SESSION_START, SESSION_START),
    ).toThrow(/FOREIGN KEY/i);
  });
});

describe('targets and members', () => {
  it('creates, searches, and lists targets with camelCase fields', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    repository.createTarget({
      name: 'Andromeda Galaxy',
      kind: 'galaxy',
      magnitude: 3.4,
      bestSeason: 'Autumn',
    });
    repository.createTarget({ name: 'Jupiter', kind: 'planet', magnitude: -2.2 });

    const all = repository.listTargets();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ name: 'Andromeda Galaxy', kind: 'galaxy', magnitude: 3.4 });
    expect(typeof all[0]?.createdAt).toBe('string');
    expect(repository.listTargets('jup')).toHaveLength(1);
    expect(repository.listTargets('nothing here')).toHaveLength(0);
  });

  it('rejects duplicate target names regardless of case with a conflict error', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    repository.createTarget({ name: 'Andromeda Galaxy', kind: 'galaxy' });

    const error = storageErrorOf(() =>
      repository.createTarget({ name: 'andromeda galaxy', kind: 'galaxy' }),
    );
    expect(error.code).toBe('CONFLICT');
    expect(error.status).toBe(409);
    expect(error.statusCode).toBe(409);
    expect(error.details).toMatchObject({ name: 'Name already in use.' });
  });

  it('validates target kind and magnitude', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    expect(
      storageErrorOf(() => repository.createTarget({ name: 'X', kind: 'asteroid' as never })).code,
    ).toBe('VALIDATION');
    expect(
      storageErrorOf(() => repository.createTarget({ name: 'X', kind: 'planet', magnitude: 99 }))
        .status,
    ).toBe(400);
    expect(
      storageErrorOf(() => repository.createTarget({ name: '   ', kind: 'planet' })).status,
    ).toBe(400);
  });

  it('creates members with defaults and filters by active state', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const activeMember = repository.createMember({ name: 'Idris Bello', callsign: 'IB-3' });
    expect(activeMember).toMatchObject({ role: 'observer', active: true, callsign: 'IB-3' });
    repository.createMember({ name: 'Theo Okafor', role: 'guest', active: false });

    expect(repository.listMembers()).toHaveLength(2);
    expect(repository.listMembers(true).map((member) => member.name)).toEqual(['Idris Bello']);
    expect(repository.listMembers(false).map((member) => member.name)).toEqual(['Theo Okafor']);

    const error = storageErrorOf(() => repository.createMember({ name: 'idris bello' }));
    expect(error.status).toBe(409);
  });

  it('retires and reactivates a member without losing history or logging no-ops', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });
    const before = repository.listActivity().length;

    const retired = repository.updateMember(member.id, { active: false });
    expect(retired).toMatchObject({
      id: member.id,
      name: 'Mira Chen',
      callsign: 'MC-7',
      role: 'lead',
      active: false,
    });

    const activity = repository.listActivity();
    expect(activity).toHaveLength(before + 1);
    expect(activity[0]).toMatchObject({
      entityType: 'member',
      entityId: member.id,
      action: 'updated',
    });
    expect(activity[0]?.message).toContain('Retired member Mira Chen');
    expect(activity[0]?.message).toContain('inactive');

    // The history survives retirement: the assignment still joins the member.
    const detail = repository.getSession(session.id);
    expect(detail.assignments).toHaveLength(1);
    expect(detail.assignments[0]?.memberName).toBe('Mira Chen');
    expect(repository.listMembers(true)).toEqual([]);
    expect(repository.listMembers(false).map((row) => row.id)).toEqual([member.id]);

    // Repeating the same value is a no-op: same row, no extra activity entry.
    expect(repository.updateMember(member.id, { active: false })).toEqual(retired);
    expect(repository.listActivity()).toHaveLength(before + 1);

    const reactivated = repository.updateMember(member.id, { active: true });
    expect(reactivated.active).toBe(true);
    expect(repository.listMembers(true).map((row) => row.id)).toEqual([member.id]);
    expect(repository.listActivity()).toHaveLength(before + 2);
    expect(repository.listActivity()[0]?.message).toContain('Reactivated member Mira Chen');
    expect(repository.listActivity()[0]?.message).toContain('active');
  });

  it('rejects malformed member updates and unknown members', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const member = repository.createMember({ name: 'Idris Bello' });

    expect(repository.updateMember(member.id, { active: true }).active).toBe(true);

    for (const bad of ['false', 0, null, undefined]) {
      const error = storageErrorOf(() =>
        repository.updateMember(member.id, { active: bad } as unknown as UpdateMemberInput),
      );
      expect(error.code).toBe('VALIDATION');
      expect(error.status).toBe(400);
      expect(error.statusCode).toBe(400);
      expect(error.details).toMatchObject({ active: 'Must be true or false.' });
    }

    const missing = storageErrorOf(() => repository.updateMember(424242, { active: false }));
    expect(missing.code).toBe('NOT_FOUND');
    expect(missing.status).toBe(404);
    expect(storageErrorOf(() => repository.updateMember(0, { active: false })).status).toBe(404);
    expect(
      storageErrorOf(() => repository.updateMember('abc' as never, { active: false })).status,
    ).toBe(404);
  });
});

describe('sessions', () => {
  it('creates a session, maps counts, and returns not found for missing ids', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const created = repository.createSession({
      title: 'Deep-sky marathon',
      site: 'Ridgeline Rim',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
      notes: 'Bring the 10-inch.',
    });

    expect(created).toMatchObject({
      title: 'Deep-sky marathon',
      site: 'Ridgeline Rim',
      status: 'planned',
      targetCount: 0,
      observedCount: 0,
      completionPercent: 0,
      assignments: [],
    });
    expect(created.notes).toBe('Bring the 10-inch.');
    expect(created.activity.map((entry) => entry.action)).toContain('created');

    const summaries = repository.listSessions();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ id: created.id, title: created.title, targetCount: 0 });

    expect(storageErrorOf(() => repository.getSession(9999)).code).toBe('NOT_FOUND');
    expect(storageErrorOf(() => repository.getSession(-1)).status).toBe(404);
  });

  it('filters sessions by status and search text', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    repository.createSession({
      title: 'October public night',
      site: 'Ridgeline Rim',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
    });
    const second = repository.createSession({
      title: 'New-moon retreat',
      site: 'Black Mesa Field',
      startsAt: '2030-06-01T20:00:00.000Z',
      endsAt: '2030-06-02T02:00:00.000Z',
    });
    repository.transitionSession(second.id, 'in_progress');

    expect(repository.listSessions({ status: 'planned' })).toHaveLength(1);
    expect(
      repository.listSessions({ status: 'in_progress' }).map((session) => session.title),
    ).toEqual(['New-moon retreat']);
    expect(repository.listSessions({ q: 'mesa' }).map((session) => session.title)).toEqual([
      'New-moon retreat',
    ]);
    expect(repository.listSessions({ q: 'nothing' })).toHaveLength(0);
    expect(repository.listSessions({ status: 'planned', q: 'public' })).toHaveLength(1);

    repository.createSession({
      title: 'Perseid peak (100% cloud-free)',
      site: 'Ridge',
      startsAt: '2030-07-01T20:00:00.000Z',
      endsAt: '2030-07-02T02:00:00.000Z',
    });
    expect(repository.listSessions({ q: '100%' }).map((session) => session.title)).toEqual([
      'Perseid peak (100% cloud-free)',
    ]);
  });

  it('rejects sessions whose end is not after their start', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    expect(
      storageErrorOf(() =>
        repository.createSession({
          title: 'Bad',
          site: 'Field',
          startsAt: SESSION_END,
          endsAt: SESSION_START,
        }),
      ).status,
    ).toBe(400);
    expect(
      storageErrorOf(() =>
        repository.createSession({
          title: 'Same',
          site: 'Field',
          startsAt: SESSION_START,
          endsAt: SESSION_START,
        }),
      ).code,
    ).toBe('VALIDATION');
  });

  it('updates editable fields and keeps assignments inside a shrunk window', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T22:00:00.000Z',
      plannedEnd: '2030-05-01T23:00:00.000Z',
    });

    const updated = repository.updateSession(session.id, {
      title: 'Renamed night',
      notes: 'Cloud backup plan.',
    });
    expect(updated.title).toBe('Renamed night');
    expect(updated.notes).toBe('Cloud backup plan.');

    const error = storageErrorOf(() =>
      repository.updateSession(session.id, { startsAt: '2030-05-01T22:30:00.000Z' }),
    );
    expect(error.status).toBe(409);
    expect(error.code).toBe('CONFLICT');
  });

  it('follows the shared session transition rules and freezes terminal sessions', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const session = repository.createSession({
      title: 'Transition night',
      site: 'Field',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
    });

    expect(storageErrorOf(() => repository.transitionSession(session.id, 'completed')).status).toBe(
      409,
    );
    expect(repository.transitionSession(session.id, 'in_progress').status).toBe('in_progress');
    const completed = repository.transitionSession(session.id, 'completed');
    expect(completed.status).toBe('completed');
    expect(
      storageErrorOf(() => repository.transitionSession(session.id, 'in_progress')).status,
    ).toBe(409);
    expect(
      storageErrorOf(() => repository.updateSession(session.id, { title: 'Too late' })).code,
    ).toBe('CONFLICT');
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: 1,
          memberId: 1,
          plannedStart: SESSION_START,
          plannedEnd: SESSION_END,
        }),
      ).status,
    ).toBe(409);

    const cancelled = repository.createSession({
      title: 'Cancelled night',
      site: 'Field',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
    });
    expect(repository.transitionSession(cancelled.id, 'cancelled').status).toBe('cancelled');
    expect(storageErrorOf(() => repository.transitionSession(cancelled.id, 'planned')).status).toBe(
      409,
    );
    expect(
      storageErrorOf(() => repository.transitionSession(cancelled.id, 'nonsense' as never)).status,
    ).toBe(400);
  });
});

describe('assignments', () => {
  it('adds assignments inside the session window and reports outside windows as validation errors', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);

    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
      priority: 2,
    });
    expect(assignment).toMatchObject({
      status: 'queued',
      priority: 2,
      seeingRating: null,
      observedAt: null,
      targetName: 'Orion Nebula',
      memberName: 'Mira Chen',
    });

    const otherTarget = repository.createTarget({ name: 'Vega', kind: 'double_star' });
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: otherTarget.id,
          memberId: member.id,
          plannedStart: '2030-05-01T19:00:00.000Z',
          plannedEnd: '2030-05-01T20:00:00.000Z',
        }),
      ).status,
    ).toBe(400);
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: otherTarget.id,
          memberId: member.id,
          plannedStart: '2030-05-01T23:30:00.000Z',
          plannedEnd: '2030-05-02T03:00:00.000Z',
        }),
      ).code,
    ).toBe('VALIDATION');
  });

  it('treats duplicate targets and overlapping member windows as conflicts, adjacent windows as fine', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const otherTarget = repository.createTarget({ name: 'Vega', kind: 'double_star' });
    const otherMember = repository.createMember({ name: 'Idris Bello' });

    repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    const duplicate = storageErrorOf(() =>
      repository.addAssignment(session.id, {
        targetId: target.id,
        memberId: otherMember.id,
        plannedStart: '2030-05-01T22:00:00.000Z',
        plannedEnd: '2030-05-01T23:00:00.000Z',
      }),
    );
    expect(duplicate.code).toBe('CONFLICT');
    expect(duplicate.status).toBe(409);

    const overlap = storageErrorOf(() =>
      repository.addAssignment(session.id, {
        targetId: otherTarget.id,
        memberId: member.id,
        plannedStart: '2030-05-01T21:00:00.000Z',
        plannedEnd: '2030-05-01T22:00:00.000Z',
      }),
    );
    expect(overlap.code).toBe('CONFLICT');
    expect(overlap.message).toContain('Mira Chen');

    const adjacent = repository.addAssignment(session.id, {
      targetId: otherTarget.id,
      memberId: member.id,
      plannedStart: '2030-05-01T21:30:00.000Z',
      plannedEnd: '2030-05-01T22:15:00.000Z',
    });
    expect(adjacent.status).toBe('queued');

    const parallelMember = repository.createTarget({ name: 'Albireo', kind: 'double_star' });
    const second = repository.addAssignment(session.id, {
      targetId: parallelMember.id,
      memberId: otherMember.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });
    expect(second.memberName).toBe('Idris Bello');
  });

  it('validates priority, unknown targets, and unknown members', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: target.id,
          memberId: member.id,
          plannedStart: '2030-05-01T20:30:00.000Z',
          plannedEnd: '2030-05-01T21:30:00.000Z',
          priority: 7,
        }),
      ).status,
    ).toBe(400);
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: 12345,
          memberId: member.id,
          plannedStart: '2030-05-01T20:30:00.000Z',
          plannedEnd: '2030-05-01T21:30:00.000Z',
        }),
      ).code,
    ).toBe('NOT_FOUND');
    expect(
      storageErrorOf(() =>
        repository.addAssignment(session.id, {
          targetId: target.id,
          memberId: 54321,
          plannedStart: '2030-05-01T20:30:00.000Z',
          plannedEnd: '2030-05-01T21:30:00.000Z',
        }),
      ).status,
    ).toBe(404);
  });

  it('marks assignments observed through updateAssignment, setting observedAt automatically', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    const observed = repository.updateAssignment(assignment.id, {
      status: 'observed',
      seeingRating: 4,
      observationNotes: 'Dust lanes obvious at 48x.',
    });
    expect(observed.status).toBe('observed');
    expect(observed.seeingRating).toBe(4);
    expect(observed.observedAt).not.toBeNull();
    expect(Number.isFinite(Date.parse(observed.observedAt ?? ''))).toBe(true);

    expect(
      storageErrorOf(() => repository.updateAssignment(assignment.id, { status: 'queued' })).status,
    ).toBe(409);
    expect(
      storageErrorOf(() =>
        repository.updateAssignment(assignment.id, { plannedStart: SESSION_START }),
      ).code,
    ).toBe('CONFLICT');
    expect(storageErrorOf(() => repository.deleteQueuedAssignment(assignment.id)).status).toBe(409);
  });

  it('skips assignments without an observed timestamp and refuses invalid ratings', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    expect(
      storageErrorOf(() => repository.updateAssignment(assignment.id, { seeingRating: 9 })).status,
    ).toBe(400);

    const skipped = repository.updateAssignment(assignment.id, {
      status: 'skipped',
      observationNotes: 'Cloud cover moved in.',
    });
    expect(skipped.status).toBe('skipped');
    expect(skipped.observedAt).toBeNull();
    expect(skipped.observationNotes).toBe('Cloud cover moved in.');
    expect(
      storageErrorOf(() => repository.updateAssignment(assignment.id, { status: 'observed' }))
        .status,
    ).toBe(409);
  });

  it('records a supplied observedAt and rejects timestamps outside an observed transition', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    const invalid = storageErrorOf(() =>
      repository.updateAssignment(assignment.id, {
        status: 'observed',
        observedAt: 'last Tuesday',
      }),
    );
    expect(invalid.code).toBe('VALIDATION');
    expect(invalid.status).toBe(400);
    expect(invalid.details).toMatchObject({ observedAt: 'Invalid timestamp.' });

    const premature = storageErrorOf(() =>
      repository.updateAssignment(assignment.id, { observedAt: '2030-05-01T21:00:00.000Z' }),
    );
    expect(premature.code).toBe('VALIDATION');
    expect(premature.status).toBe(400);
    expect(premature.details?.observedAt).toBeDefined();
    const untouched = repository
      .getSession(session.id)
      .assignments.find((row) => row.id === assignment.id);
    expect(untouched?.status).toBe('queued');
    expect(untouched?.observedAt).toBeNull();

    const observed = repository.updateAssignment(assignment.id, {
      status: 'observed',
      observedAt: '2030-05-01T21:05:30.000Z',
      seeingRating: 3,
    });
    expect(observed.status).toBe('observed');
    expect(observed.observedAt).toBe('2030-05-01T21:05:30.000Z');
    expect(observed.seeingRating).toBe(3);
    expect(repository.listActivity()[0]).toMatchObject({
      entityType: 'assignment',
      entityId: assignment.id,
      action: 'observed',
    });
  });

  it('treats a null observedAt as the transition time and clears it for skipped rows', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const first = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    const observed = repository.updateAssignment(first.id, {
      status: 'observed',
      observedAt: null,
    });
    expect(observed.status).toBe('observed');
    expect(observed.observedAt).not.toBeNull();
    expect(Number.isFinite(Date.parse(observed.observedAt ?? ''))).toBe(true);

    const secondTarget = repository.createTarget({ name: 'Vega', kind: 'double_star' });
    const second = repository.addAssignment(session.id, {
      targetId: secondTarget.id,
      memberId: member.id,
      plannedStart: '2030-05-01T22:00:00.000Z',
      plannedEnd: '2030-05-01T23:00:00.000Z',
    });
    const skipped = repository.updateAssignment(second.id, {
      status: 'skipped',
      observedAt: null,
      observationNotes: 'Cloud cover.',
    });
    expect(skipped.status).toBe('skipped');
    expect(skipped.observedAt).toBeNull();
    expect(skipped.observationNotes).toBe('Cloud cover.');

    // A stale timestamp on a skip is ignored: skipped rows must keep NULL.
    const thirdTarget = repository.createTarget({ name: 'Albireo', kind: 'double_star' });
    const third = repository.addAssignment(session.id, {
      targetId: thirdTarget.id,
      memberId: member.id,
      plannedStart: '2030-05-01T23:00:00.000Z',
      plannedEnd: '2030-05-01T23:30:00.000Z',
    });
    const staleSkip = repository.updateAssignment(third.id, {
      status: 'skipped',
      observedAt: '2030-05-01T23:05:00.000Z',
    });
    expect(staleSkip.status).toBe('skipped');
    expect(staleSkip.observedAt).toBeNull();
  });

  it('updates queued times without tripping its own overlap guard and deletes queued rows once', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });

    const moved = repository.updateAssignment(assignment.id, {
      plannedStart: '2030-05-01T22:00:00.000Z',
      plannedEnd: '2030-05-01T23:00:00.000Z',
    });
    expect(moved.plannedStart).toBe('2030-05-01T22:00:00.000Z');

    const removed = repository.deleteQueuedAssignment(assignment.id);
    expect(removed.id).toBe(assignment.id);
    expect(repository.getSession(session.id).assignments).toHaveLength(0);
    expect(storageErrorOf(() => repository.deleteQueuedAssignment(assignment.id)).code).toBe(
      'NOT_FOUND',
    );
  });
});

describe('activity trail', () => {
  it('records a human message for every mutation and lists newest first', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    const before = repository.listActivity().length;
    const assignment = repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });
    const extraTarget = repository.createTarget({ name: 'Vega', kind: 'double_star' });
    const deletable = repository.addAssignment(session.id, {
      targetId: extraTarget.id,
      memberId: member.id,
      plannedStart: '2030-05-01T22:00:00.000Z',
      plannedEnd: '2030-05-01T22:30:00.000Z',
    });
    repository.updateAssignment(assignment.id, { status: 'observed', seeingRating: 5 });
    repository.deleteQueuedAssignment(deletable.id);

    const activity = repository.listActivity();
    expect(activity.length).toBeGreaterThan(before);
    expect(activity[0]?.message).toContain('Removed queued assignment');
    expect(activity[1]?.message).toContain('Observed');
    expect(activity[2]?.message).toContain('Queued');
    for (const entry of activity) {
      expect(entry.message.trim()).not.toBe('');
      expect(Number.isFinite(Date.parse(entry.createdAt))).toBe(true);
    }

    const detail = repository.getSession(session.id);
    expect(detail.activity.some((entry) => entry.entityType === 'assignment')).toBe(true);
    expect(detail.activity.some((entry) => entry.entityType === 'session')).toBe(true);

    const limited = repository.listActivity(3);
    expect(limited).toHaveLength(3);
  });

  it('does not log a no-op session update', () => {
    const database = memoryDatabase();
    const { repository, session } = basicFixtures(database);
    repository.createTarget({ name: 'Vega', kind: 'double_star' });
    const before = repository.listActivity().length;

    repository.updateSession(session.id, { title: session.title, site: session.site });

    expect(repository.listActivity().length).toBe(before);
  });
});

describe('dashboard and analytics', () => {
  it('seeds a deterministic dataset: four sessions, eight targets, four members, and mixed assignments', () => {
    const database = memoryDatabase({ seed: true });
    const repository = createRepository(database);

    expect(repository.listTargets()).toHaveLength(8);
    expect(new Set(repository.listTargets().map((target) => target.kind)).size).toBe(6);
    expect(repository.listMembers()).toHaveLength(4);
    expect(repository.listMembers(true)).toHaveLength(3);

    const sessions = repository.listSessions();
    expect(sessions).toHaveLength(4);
    expect(sessions.filter((session) => session.status === 'completed')).toHaveLength(1);
    expect(sessions.filter((session) => session.status === 'in_progress')).toHaveLength(1);
    expect(sessions.filter((session) => session.status === 'planned')).toHaveLength(2);

    const observed = sessions.reduce((total, session) => total + session.observedCount, 0);
    const queued = sessions.reduce((total, session) => total + session.targetCount, 0) - observed;
    expect(observed).toBeGreaterThanOrEqual(1);
    expect(queued).toBeGreaterThanOrEqual(5);

    const activity = repository.listActivity(100);
    expect(activity.length).toBeGreaterThanOrEqual(20);
    expect(activity[0]?.createdAt ?? '').not.toBe('');
    const timestamps = activity.map((entry) => Date.parse(entry.createdAt));
    const sorted = [...timestamps].sort((a, b) => b - a);
    expect(timestamps).toEqual(sorted);
  });

  it('computes seeded dashboard counters deterministically', () => {
    const database = memoryDatabase({ seed: true });
    const repository = createRepository(database);
    const dashboard = repository.getDashboard();

    expect(dashboard.metrics.activeTargets).toBe(8);
    expect(dashboard.metrics.observationsLogged).toBe(4);
    expect(dashboard.metrics.completionPercent).toBe(29);
    expect(dashboard.recentActivity).toHaveLength(10);
    expect(dashboard.typeBreakdown).toEqual([
      { kind: 'planet', planned: 2, observed: 1 },
      { kind: 'nebula', planned: 4, observed: 1 },
      { kind: 'galaxy', planned: 2, observed: 1 },
      { kind: 'cluster', planned: 2, observed: 1 },
      { kind: 'double_star', planned: 2, observed: 0 },
      { kind: 'other', planned: 2, observed: 0 },
    ]);
    const mira = dashboard.memberLoad.find((entry) => entry.memberName === 'Mira Chen');
    expect(mira).toEqual({
      memberId: 1,
      memberName: 'Mira Chen',
      plannedMinutes: 360,
      observedMinutes: 120,
    });
    expect(dashboard.upcomingSessions.every((session) => session.status !== 'completed')).toBe(
      true,
    );
  });

  it('computes booking-style dashboard values on a controlled database', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const doubleStar = repository.createTarget({ name: 'Albireo', kind: 'double_star' });
    const galaxy = repository.createTarget({ name: 'Andromeda Galaxy', kind: 'galaxy' });
    const lead = repository.createMember({ name: 'Ada', role: 'lead' });
    repository.createMember({ name: 'Ben', role: 'observer' });

    const past = repository.createSession({
      title: 'Past night',
      site: 'Ridge',
      startsAt: '2020-01-01T20:00:00.000Z',
      endsAt: '2020-01-02T02:00:00.000Z',
    });
    const pastAssignment = repository.addAssignment(past.id, {
      targetId: doubleStar.id,
      memberId: lead.id,
      plannedStart: '2020-01-01T20:30:00.000Z',
      plannedEnd: '2020-01-01T21:30:00.000Z',
    });
    repository.updateAssignment(pastAssignment.id, { status: 'observed' });
    repository.transitionSession(past.id, 'in_progress');
    repository.transitionSession(past.id, 'completed');

    const future = repository.createSession({
      title: 'Future night',
      site: 'Ridge',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
    });

    repository.addAssignment(future.id, {
      targetId: galaxy.id,
      memberId: lead.id,
      plannedStart: '2030-05-01T21:00:00.000Z',
      plannedEnd: '2030-05-01T22:00:00.000Z',
    });

    const dashboard = repository.getDashboard();
    expect(dashboard.metrics).toEqual({
      upcomingSessions: 1,
      activeTargets: 2,
      observationsLogged: 1,
      completionPercent: 50,
    });
    expect(dashboard.nextSession?.title).toBe('Future night');
    expect(dashboard.upcomingSessions.map((session) => session.title)).toEqual(['Future night']);
    expect(dashboard.typeBreakdown).toEqual([
      { kind: 'galaxy', planned: 1, observed: 0 },
      { kind: 'double_star', planned: 1, observed: 1 },
    ]);
    expect(dashboard.memberLoad).toEqual([
      { memberId: lead.id, memberName: 'Ada', plannedMinutes: 120, observedMinutes: 60 },
    ]);
  });

  it('computes analytics for the whole seed dataset and for explicit date ranges', () => {
    const database = memoryDatabase({ seed: true });
    const repository = createRepository(database);

    const all = repository.getAnalytics();
    expect(all.from).toBe('2026-10-02');
    expect(all.to).toBe('2026-11-13');
    expect(all.sessionsPlanned).toBe(4);
    expect(all.sessionsCompleted).toBe(1);
    expect(all.targetsPlanned).toBe(14);
    expect(all.observationsLogged).toBe(4);
    expect(all.completionPercent).toBe(29);
    expect(all.observedMinutes).toBe(225);
    expect(all.byKind).toContainEqual({ kind: 'nebula', planned: 4, observed: 1 });
    expect(all.byMember).toContainEqual({
      memberId: 1,
      memberName: 'Mira Chen',
      plannedMinutes: 360,
      observedMinutes: 120,
    });

    const october = repository.getAnalytics('2026-10-05', '2026-10-31');
    expect(october.from).toBe('2026-10-05');
    expect(october.to).toBe('2026-10-31');
    expect(october.sessionsPlanned).toBe(2);
    expect(october.sessionsCompleted).toBe(0);
    expect(october.targetsPlanned).toBe(9);
    expect(october.observationsLogged).toBe(1);
    expect(october.observedMinutes).toBe(60);
    expect(october.completionPercent).toBe(11);

    const empty = repository.getAnalytics('2027-01-01', '2027-12-31');
    expect(empty.sessionsPlanned).toBe(0);
    expect(empty.targetsPlanned).toBe(0);
    expect(empty.completionPercent).toBe(0);
    expect(empty.observedMinutes).toBe(0);
    expect(empty.byKind).toEqual([]);

    expect(storageErrorOf(() => repository.getAnalytics('not-a-date')).status).toBe(400);
    expect(storageErrorOf(() => repository.getAnalytics('2026-12-01', '2026-01-01')).status).toBe(
      400,
    );
    expect(storageErrorOf(() => repository.getAnalytics(undefined, 'garbage')).code).toBe(
      'VALIDATION',
    );
  });

  it('returns an empty dashboard safely on an unseeded database', () => {
    const database = memoryDatabase();
    const repository = createRepository(database);
    const dashboard = repository.getDashboard();
    expect(dashboard.metrics).toEqual({
      upcomingSessions: 0,
      activeTargets: 0,
      observationsLogged: 0,
      completionPercent: 0,
    });
    expect(dashboard.nextSession).toBeNull();
    expect(dashboard.upcomingSessions).toEqual([]);
    expect(dashboard.recentActivity).toEqual([]);
    expect(dashboard.typeBreakdown).toEqual([]);
    expect(dashboard.memberLoad).toEqual([]);
  });
});

describe('csv export', () => {
  it('writes one escaped row per session, target, member, and assignment', () => {
    const database = memoryDatabase();
    const { repository, target, member, session } = basicFixtures(database);
    repository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });
    repository.updateSession(session.id, { notes: 'Quotes "and", commas' });

    const csv = repository.exportCsv();
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe(
      'record,id,session_id,title,name,member,site,kind,status,priority,starts_at,ends_at,planned_start,planned_end,observed_at,notes',
    );
    expect(lines).toHaveLength(5);
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      'record',
      'session',
      'target',
      'member',
      'assignment',
    ]);
    expect(lines[1]?.startsWith('session,')).toBe(true);
    expect(lines[1]).toContain('"Quotes ""and"", commas"');

    const targetRow = lines[2]?.split(',') ?? [];
    expect(targetRow[0]).toBe('target');
    expect(targetRow[4]).toBe('Orion Nebula');
    expect(targetRow[7]).toBe('nebula');
    expect(targetRow[15]).toBe('magnitude 4');

    const memberRow = lines[3]?.split(',') ?? [];
    expect(memberRow[0]).toBe('member');
    expect(memberRow[4]).toBe('Mira Chen');
    expect(memberRow[5]).toBe('MC-7');
    expect(memberRow[8]).toBe('lead');

    expect(lines[4]?.startsWith('assignment,')).toBe(true);
    expect(lines[4]).toContain('Orion Nebula');
    expect(lines[4]).toContain('Mira Chen');
  });

  it('fills target notes, member status, and retiring state into the shared columns', () => {
    const database = memoryDatabase();
    const { repository, member } = basicFixtures(database);
    repository.createTarget({
      name: 'Veil Nebula',
      kind: 'nebula',
      magnitude: 7,
      bestSeason: 'Summer',
      notes: 'Needs a UHC filter, wide field',
    });
    repository.updateMember(member.id, { active: false });

    const lines = repository.exportCsv().trim().split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      'record',
      'session',
      'target',
      'target',
      'member',
    ]);

    const veiled = lines.find((line) => line.includes('Veil Nebula'));
    expect(veiled).toContain('"magnitude 7; best season Summer; Needs a UHC filter, wide field"');

    const memberFields = lines[4]?.split(',') ?? [];
    expect(memberFields[0]).toBe('member');
    expect(memberFields[4]).toBe('Mira Chen');
    expect(memberFields[5]).toBe('MC-7');
    expect(memberFields[8]).toBe('lead (inactive)');
  });
});

describe('persistence', () => {
  it('keeps data across closing and reopening a file database', () => {
    const directory = tempDirectory();
    const filename = path.join(directory, 'nested', 'nightward.sqlite');

    const first = createDatabase(filename, { seed: false });
    const firstRepository = createRepository(first);
    const target = firstRepository.createTarget({
      name: 'Veil Nebula',
      kind: 'nebula',
      magnitude: 7,
    });
    const member = firstRepository.createMember({ name: 'Sofia Marchetti' });
    const session = firstRepository.createSession({
      title: 'Persisted night',
      site: 'Black Mesa Field',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
    });
    firstRepository.addAssignment(session.id, {
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2030-05-01T20:30:00.000Z',
      plannedEnd: '2030-05-01T21:30:00.000Z',
    });
    first.close();

    const second = createDatabase(filename, { seed: false });
    const secondRepository = new NightwardRepository(second);
    expect(second.db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(second.db.pragma('journal_mode', { simple: true })).toBe('wal');
    const detail = secondRepository.getSession(session.id);
    expect(detail.title).toBe('Persisted night');
    expect(detail.assignments).toHaveLength(1);
    expect(detail.assignments[0]?.targetName).toBe('Veil Nebula');
    expect(secondRepository.listMembers(true).map((row) => row.name)).toEqual(['Sofia Marchetti']);
    expect(secondRepository.listActivity().length).toBeGreaterThan(0);
    second.close();
  });

  it('seeds an empty database once and can reseed or clear it through reset', () => {
    const seeded = memoryDatabase({ seed: true });
    const seededRepository = createRepository(seeded);
    expect(seededRepository.listTargets()).toHaveLength(8);
    expect(
      createRepository(seeded).createTarget({ name: 'Extra target', kind: 'other' }),
    ).toBeDefined();
    expect(seededRepository.listTargets()).toHaveLength(9);
    seeded.reset();
    expect(seededRepository.listTargets()).toHaveLength(8);

    const bare = memoryDatabase();
    const bareRepository = createRepository(bare);
    bareRepository.createTarget({ name: 'Only target', kind: 'planet' });
    expect(bareRepository.listTargets()).toHaveLength(1);
    bare.reset();
    expect(bareRepository.listTargets()).toHaveLength(0);
    expect(bareRepository.listActivity()).toHaveLength(0);
  });

  it('honours NIGHTWARD_SEED=0 while leaving explicit options in control', () => {
    const previous = process.env.NIGHTWARD_SEED;
    process.env.NIGHTWARD_SEED = '0';
    try {
      const disabled = memoryDatabase();
      expect(createRepository(disabled).listTargets()).toHaveLength(0);
      const forced = memoryDatabase({ seed: true });
      expect(createRepository(forced).listTargets()).toHaveLength(8);
    } finally {
      if (previous === undefined) {
        delete process.env.NIGHTWARD_SEED;
      } else {
        process.env.NIGHTWARD_SEED = previous;
      }
    }
  });
});
