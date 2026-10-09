import { describe, expect, it } from 'vitest';
import {
  assignmentCounts,
  filterMembers,
  filterSessions,
  filterTargets,
  normalizeAssignmentStatus,
  normalizeSessionStatus,
  parseActivity,
  parseAssignment,
  progressFromCounts,
  sessionActionAvailability,
  sessionProgressOf,
  sessionStatusOf,
  sessionTitleOf,
  sessionWindowLabel,
  normalizePriority,
  priorityLabelOf,
  priorityRankOf,
  prioritiesOf,
  sessionStatusLabel,
  sortActivityNewestFirst,
  sortSessionsByStart,
  targetKindsOf,
  targetMagnitudeOf,
  targetNameOf,
  toStatusFilter,
  memberActiveOf,
} from '../entities';

const sessions = [
  {
    id: 1,
    title: 'Perseid watch',
    site: 'Ridge',
    startsAt: '2026-10-17T21:00:00.000Z',
    endsAt: '2026-10-18T01:00:00.000Z',
    notes: 'Bring red torches',
    status: 'planned',
  },
  {
    id: 2,
    title: 'Galaxy night',
    site: 'Old quarry',
    startsAt: '2026-10-10T20:00:00.000Z',
    endsAt: '2026-10-11T00:00:00.000Z',
    notes: '',
    status: 'completed',
  },
  {
    id: 3,
    title: 'Cancelled session',
    site: 'Ridge',
    startsAt: '2026-11-02T19:00:00.000Z',
    endsAt: '2026-11-02T22:00:00.000Z',
    notes: '',
    status: 'cancelled',
  },
];

describe('session accessors', () => {
  it('reads titles, statuses, and windows defensively', () => {
    expect(sessionTitleOf(sessions[0])).toBe('Perseid watch');
    expect(sessionStatusOf(sessions[0])).toBe('planned');
    expect(sessionStatusOf({ status: 'in_progress' })).toBe('in_progress');
    expect(sessionStatusOf({ status: 'in-progress' })).toBe('in_progress');
    expect(sessionStatusOf({ status: 'active' })).toBe('in_progress');
    expect(sessionStatusOf({})).toBe('planned');
    expect(
      sessionWindowLabel({
        startAt: '2026-10-17T21:00:00.000Z',
        endsAt: '2026-10-17T23:00:00.000Z',
      }),
    ).toContain('2026');
  });

  it('falls back to readable placeholders for missing data', () => {
    expect(sessionTitleOf(null)).toBe('Untitled session');
    expect(sessionTitleOf({ name: 'Named elsewhere' })).toBe('Named elsewhere');
    expect(sessionWindowLabel({})).toBe('Date to be confirmed');
  });

  it('normalises every status synonym onto the shared in_progress contract', () => {
    expect(normalizeSessionStatus('ACTIVE')).toBe('in_progress');
    expect(normalizeSessionStatus('IN_PROGRESS')).toBe('in_progress');
    expect(normalizeSessionStatus('canceled')).toBe('cancelled');
    expect(normalizeSessionStatus('finished')).toBe('completed');
    expect(normalizeSessionStatus(undefined)).toBe('planned');
    expect(toStatusFilter('in_progress')).toBe('in_progress');
    expect(toStatusFilter('active')).toBe('in_progress');
    expect(toStatusFilter('bogus')).toBe('all');
  });
});

describe('session lists', () => {
  it('filters by status and free text across title, site, and notes', () => {
    expect(filterSessions(sessions, 'ridge', 'all').map((s) => s.id)).toEqual([1, 3]);
    expect(filterSessions(sessions, 'red torches', 'all').map((s) => s.id)).toEqual([1]);
    expect(filterSessions(sessions, '', 'completed').map((s) => s.id)).toEqual([2]);
    expect(filterSessions(sessions, 'ridge', 'cancelled').map((s) => s.id)).toEqual([3]);
    expect(filterSessions(sessions, 'nothing here', 'all')).toEqual([]);
    expect(filterSessions(sessions, '', 'all')).toHaveLength(3);
  });

  it('sorts newest first by default and oldest first on request', () => {
    expect(sortSessionsByStart(sessions).map((s) => s.id)).toEqual([3, 1, 2]);
    expect(sortSessionsByStart(sessions, 'asc').map((s) => s.id)).toEqual([2, 1, 3]);
  });

  it('computes progress from counts and clamps nonsense', () => {
    expect(sessionProgressOf({ observedCount: 3, totalAssignments: 4 })).toBe(75);
    expect(sessionProgressOf({ observedCount: 0, totalAssignments: 0 })).toBeNull();
    expect(sessionProgressOf({ progress: 42 })).toBe(42);
    expect(sessionProgressOf({ progress: 250 })).toBe(100);
    expect(sessionProgressOf({})).toBeNull();
  });
});

describe('status transitions', () => {
  it('labels the in-progress status for display', () => {
    expect(sessionStatusLabel('in_progress')).toBe('In progress');
    expect(sessionStatusLabel('planned')).toBe('Planned');
  });

  it('only allows legal session actions', () => {
    expect(sessionActionAvailability('planned')).toEqual({
      start: true,
      complete: false,
      cancel: true,
    });
    expect(sessionActionAvailability('in_progress')).toEqual({
      start: false,
      complete: true,
      cancel: true,
    });
    expect(sessionActionAvailability('completed')).toEqual({
      start: false,
      complete: false,
      cancel: false,
    });
    expect(sessionActionAvailability('cancelled')).toEqual({
      start: false,
      complete: false,
      cancel: false,
    });
  });
});

describe('assignment parsing', () => {
  it('accepts flat payloads and nested target/member records', () => {
    const flat = parseAssignment({
      id: 7,
      sessionId: 2,
      targetId: 11,
      memberId: 4,
      plannedStart: '2026-10-17T21:00:00.000Z',
      plannedEnd: '2026-10-17T21:45:00.000Z',
      priority: 'high',
      status: 'queued',
      observationNotes: 'Use the 25mm',
      seeingRating: null,
    });
    expect(flat).toMatchObject({
      id: 7,
      targetId: 11,
      memberId: 4,
      priority: 3,
      status: 'queued',
      notes: 'Use the 25mm',
      rating: null,
    });

    const nested = parseAssignment({
      id: 8,
      sessionId: 2,
      target: { id: 12, name: 'M13', kind: 'globular-cluster' },
      member: { id: 5, name: 'Ava Marsh', callsign: 'AVA' },
      priority: 2,
      status: 'observed',
      seeingRating: 4,
    });
    expect(nested).toMatchObject({
      targetName: 'M13',
      targetKind: 'globular-cluster',
      memberName: 'Ava Marsh',
      memberCallsign: 'AVA',
      priority: 2,
      rating: 4,
    });
  });

  it('round-trips numeric priorities and maps legacy labels onto 1|2|3', () => {
    expect(parseAssignment({ id: 1, priority: 1 })?.priority).toBe(1);
    expect(parseAssignment({ id: 2, priority: 3 })?.priority).toBe(3);
    expect(parseAssignment({ id: 3, priority: '3' })?.priority).toBe(3);
    expect(parseAssignment({ id: 4 })?.priority).toBe(2);
    expect(normalizePriority('low')).toBe(1);
    expect(normalizePriority('medium')).toBe(2);
    expect(normalizePriority('high')).toBe(3);
    expect(normalizePriority(0)).toBe(1);
    expect(normalizePriority(9)).toBe(3);
    expect(normalizePriority('nonsense')).toBe(2);
  });

  it('labels priorities for display', () => {
    expect(priorityLabelOf(1)).toBe('Low');
    expect(priorityLabelOf(2)).toBe('Medium');
    expect(priorityLabelOf(3)).toBe('High');
    expect(priorityLabelOf('high')).toBe('High');
    expect(priorityLabelOf('urgent')).toBe('High');
    expect(priorityLabelOf('odd')).toBe('Odd');
    expect(priorityRankOf('low')).toBe(1);
  });

  it('derives the form options from the schedule and falls back to 1|2|3', () => {
    expect(prioritiesOf([])).toEqual([1, 2, 3]);
    const items = [
      parseAssignment({ id: 1, priority: 3 }),
      parseAssignment({ id: 2, priority: 1 }),
      parseAssignment({ id: 3, priority: 1 }),
    ].flatMap((item) => (item === null ? [] : [item]));
    expect(prioritiesOf(items)).toEqual([1, 3]);
  });

  it('rejects entries without an id and defaults unknown statuses to queued', () => {
    expect(parseAssignment({ targetId: 1 })).toBeNull();
    expect(parseAssignment('nonsense')).toBeNull();
    expect(parseAssignment({ id: 3, status: 'weird' })?.status).toBe('queued');
    expect(normalizeAssignmentStatus('logged')).toBe('observed');
    expect(normalizeAssignmentStatus('missed')).toBe('skipped');
  });

  it('counts statuses and derives progress', () => {
    const items = [
      { id: 1, status: 'observed' },
      { id: 2, status: 'skipped' },
      { id: 3, status: 'queued' },
      { id: 4, status: 'queued' },
    ];
    expect(assignmentCounts(items)).toEqual({ total: 4, observed: 1, queued: 2, skipped: 1 });
    expect(progressFromCounts(1, 4)).toBe(25);
    expect(progressFromCounts(0, 0)).toBe(0);
    expect(progressFromCounts(5, 4)).toBe(100);
  });
});

describe('activity parsing', () => {
  it('builds readable entity labels from nested records', () => {
    const nested = parseActivity({
      id: 3,
      action: 'assignment.observed',
      createdAt: '2026-10-09T20:00:00.000Z',
      target: { id: 12, name: 'M13' },
      entityType: 'assignment',
      entityId: 12,
    });
    expect(nested?.entityLabel).toBe('M13');
    expect(nested?.message.toLowerCase()).toContain('observed');

    const flat = parseActivity({
      id: 4,
      message: 'Session cancelled',
      entityType: 'session',
      entityId: 2,
    });
    expect(flat?.entityLabel).toBe('Session #2');
    expect(flat?.message).toBe('Session cancelled');
    expect(parseActivity(null)).toBeNull();
  });

  it('sorts newest first and tolerates missing timestamps', () => {
    const items = [
      parseActivity({ id: 1, message: 'Old', createdAt: '2026-10-01T10:00:00.000Z' }),
      parseActivity({ id: 2, message: 'New', createdAt: '2026-10-09T10:00:00.000Z' }),
      parseActivity({ id: 3, message: 'Undated' }),
    ].flatMap((item) => (item === null ? [] : [item]));
    expect(sortActivityNewestFirst(items).map((item) => item.id)).toEqual([2, 1, 3]);
  });
});

describe('target and member helpers', () => {
  it('collects kinds from data and falls back to defaults', () => {
    expect(targetKindsOf([{ kind: 'galaxy' }, { kind: 'galaxy' }, { kind: 'nebula' }])).toEqual([
      'galaxy',
      'nebula',
    ]);
    expect(targetKindsOf([]).length).toBeGreaterThan(0);
    expect(targetKindsOf([{ kind: '' }]).length).toBeGreaterThan(0);
  });

  it('filters targets and members', () => {
    const targets = [
      { id: 1, name: 'M31', kind: 'galaxy', bestSeason: 'autumn' },
      { id: 2, name: 'M13', kind: 'globular-cluster', bestSeason: 'summer' },
    ];
    expect(filterTargets(targets, 'm3', 'all').map((t) => t.id)).toEqual([1]);
    expect(filterTargets(targets, '', 'globular-cluster').map((t) => t.id)).toEqual([2]);
    expect(filterTargets(targets, 'zzz', 'all')).toEqual([]);
    expect(targetNameOf(targets[0])).toBe('M31');
    expect(targetMagnitudeOf({ magnitude: 3.44 })).toBe(3.44);
    expect(targetMagnitudeOf({})).toBeNull();

    const members = [
      { id: 1, name: 'Ava', callsign: 'AVA', role: 'lead', active: true },
      { id: 2, name: 'Ben', callsign: 'BEN', role: 'guest', status: 'inactive' },
    ];
    expect(filterMembers(members, 'ava', 'all').map((m) => m.id)).toEqual([1]);
    expect(filterMembers(members, '', 'inactive').map((m) => m.id)).toEqual([2]);
    expect(filterMembers(members, '', 'active').map((m) => m.id)).toEqual([1]);
    expect(memberActiveOf(members[0])).toBe(true);
    expect(memberActiveOf(members[1])).toBe(false);
    expect(memberActiveOf({})).toBe(true);
  });

  it('reads the retirement flag as the source of truth for the toggle direction', () => {
    expect(memberActiveOf({ active: true })).toBe(true);
    expect(memberActiveOf({ active: false })).toBe(false);
    expect(memberActiveOf({ active: 'false' })).toBe(false);
    expect(memberActiveOf({ active: 'true' })).toBe(true);
    expect(memberActiveOf({ active: false, status: 'active' })).toBe(false);
    expect(memberActiveOf({ active: true, status: 'inactive' })).toBe(true);
    expect(memberActiveOf({ status: 'retired' })).toBe(false);
    expect(memberActiveOf({ status: 'archived' })).toBe(false);
    expect(memberActiveOf({ status: 'active' })).toBe(true);
    expect(memberActiveOf(null)).toBe(true);
  });

  it('keeps retired members in the roster until a status filter excludes them', () => {
    const roster = [
      { id: 1, name: 'Ava', callsign: 'AVA', role: 'lead', active: false },
      { id: 2, name: 'Ben', callsign: 'BEN', role: 'observer', active: true },
    ];
    expect(filterMembers(roster, '', 'all').map((member) => member.id)).toEqual([1, 2]);
    expect(filterMembers(roster, 'ava', 'all').map((member) => member.id)).toEqual([1]);
    expect(filterMembers(roster, '', 'active').map((member) => member.id)).toEqual([2]);
    expect(filterMembers(roster, '', 'inactive').map((member) => member.id)).toEqual([1]);
  });
});
