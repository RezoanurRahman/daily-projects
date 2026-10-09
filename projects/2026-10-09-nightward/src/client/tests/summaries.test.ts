import { describe, expect, it } from 'vitest';
import { ApiError } from '../errors';
import {
  combineMetrics,
  kindTotal,
  normalizeAnalytics,
  normalizeDashboard,
  normalizeSessionDetail,
  pickKindBreakdown,
  pickMemberLoad,
  readEntity,
  readList,
  summaryNumber,
} from '../summaries';

describe('readList', () => {
  it('accepts a bare array and a wrapped list', () => {
    expect(readList<{ id: number }>([{ id: 1 }], 'sessions')).toEqual([{ id: 1 }]);
    expect(readList<{ id: number }>({ sessions: [{ id: 2 }] }, 'sessions')).toEqual([{ id: 2 }]);
    expect(readList<{ id: number }>({ data: [{ id: 3 }] }, 'sessions')).toEqual([{ id: 3 }]);
    expect(readList<{ id: number }>([], 'sessions')).toEqual([]);
  });

  it('throws a parse error instead of returning a broken list', () => {
    expect(() => readList({ oops: true }, 'sessions')).toThrow(ApiError);
    expect(() => readList(null, 'sessions')).toThrow(/unexpected response/i);
  });
});

describe('readEntity', () => {
  it('unwraps single-record responses', () => {
    expect(readEntity<{ id: number }>({ session: { id: 5 } }, 'session')).toEqual({ id: 5 });
    expect(readEntity<{ id: number }>({ id: 6 }, 'session')).toEqual({ id: 6 });
  });

  it('throws when nothing object-like comes back', () => {
    expect(() => readEntity('nope', 'session')).toThrow(ApiError);
  });
});

describe('normalizeDashboard', () => {
  const payload = {
    metrics: {
      upcomingSessions: 2,
      activeTargets: 14,
      observationsLogged: 31,
      completionPercentage: 62,
    },
    nextSession: {
      session: {
        id: 4,
        title: 'Perseid watch',
        site: 'Ridge',
        startsAt: '2026-10-17T21:00:00.000Z',
      },
    },
    upcomingSessions: [
      { id: 4, title: 'Perseid watch', observedCount: 1, totalAssignments: 4 },
      { id: 5, title: 'Galaxy night' },
    ],
    targetKindBreakdown: [
      { kind: 'galaxy', count: 7 },
      { kind: 'nebula', count: 7 },
    ],
    memberLoad: [
      { member: { id: 2, name: 'Ava Marsh', callsign: 'AVA' }, assignments: 5, observations: 3 },
    ],
    recentActivity: [
      {
        id: 9,
        message: 'Session created',
        entityType: 'session',
        entityId: 4,
        createdAt: '2026-10-09T19:00:00.000Z',
      },
    ],
  };

  it('reads metrics, next session, and breakdowns', () => {
    const dashboard = normalizeDashboard(payload);
    expect(dashboard.nextSession?.id).toBe(4);
    expect(dashboard.upcomingSessions).toHaveLength(2);
    expect(dashboard.metrics).toEqual({
      upcomingSessions: 2,
      activeTargets: 14,
      observationsLogged: 31,
      completionPercentage: 62,
    });
    expect(dashboard.kindBreakdown).toEqual([
      { kind: 'galaxy', count: 7 },
      { kind: 'nebula', count: 7 },
    ]);
    expect(dashboard.memberLoad[0]).toMatchObject({
      name: 'Ava Marsh',
      callsign: 'AVA',
      assignments: 5,
      observations: 3,
    });
    expect(dashboard.recentActivity[0]?.message).toBe('Session created');
  });

  it('tolerates wrapped payloads, missing fields, and map-shaped breakdowns', () => {
    const wrapped = normalizeDashboard({
      data: { targetsByKind: { galaxy: 2, nebula: 5 }, upcoming: [{ id: 1 }] },
    });
    expect(wrapped.kindBreakdown).toEqual([
      { kind: 'nebula', count: 5 },
      { kind: 'galaxy', count: 2 },
    ]);
    expect(wrapped.metrics).toEqual({});
    expect(wrapped.nextSession?.id).toBe(1);

    const empty = normalizeDashboard(undefined);
    expect(empty).toEqual({
      nextSession: null,
      upcomingSessions: [],
      metrics: {},
      kindBreakdown: [],
      memberLoad: [],
      recentActivity: [],
    });
  });

  it('falls back to the first upcoming session when no next session is reported', () => {
    const dashboard = normalizeDashboard({ upcomingSessions: [{ id: 11 }, { id: 12 }] });
    expect(dashboard.nextSession?.id).toBe(11);
  });
});

describe('normalizeAnalytics and combineMetrics', () => {
  it('reads analytics metrics and breakdowns', () => {
    const analytics = normalizeAnalytics({
      completionPercentage: 48,
      observationsLogged: 12,
      targetKindBreakdown: [{ kind: 'planet', count: 3 }],
      memberLoad: [{ name: 'Ben', assignments: 2, observations: 1 }],
    });
    expect(analytics.metrics).toEqual({ observationsLogged: 12, completionPercentage: 48 });
    expect(kindTotal(analytics.kindBreakdown)).toBe(3);
    expect(analytics.memberLoad[0]?.name).toBe('Ben');
  });

  it('prefers dashboard values and derives the rest', () => {
    const dashboard = normalizeDashboard({
      metrics: { activeTargets: 9 },
      upcomingSessions: [{ id: 1 }, { id: 2 }, { id: 3 }],
      memberLoad: [
        { name: 'Ava', assignments: 4, observations: 3 },
        { name: 'Ben', assignments: 2, observations: 1 },
      ],
    });
    const analytics = normalizeAnalytics({ completionPercentage: 55, observationsLogged: 4 });
    expect(combineMetrics(dashboard, analytics)).toEqual({
      upcomingSessions: 3,
      activeTargets: 9,
      observationsLogged: 4,
      completionPercentage: 55,
    });
  });

  it('derives observations and completion when the API omits metrics', () => {
    const dashboard = normalizeDashboard({
      upcomingSessions: [{ id: 1 }],
      targetKindBreakdown: [{ kind: 'galaxy', count: 4 }],
      memberLoad: [{ name: 'Ava', assignments: 3, observations: 2 }],
    });
    const metrics = combineMetrics(dashboard, undefined);
    expect(metrics.observationsLogged).toBe(2);
    expect(metrics.activeTargets).toBe(4);
    expect(metrics.upcomingSessions).toBe(1);
    expect(metrics.completionPercentage).toBe(0);
  });

  it('clamps out-of-range numbers and survives missing data', () => {
    const analytics = normalizeAnalytics({ completionPercentage: 130, observationsLogged: -4 });
    expect(combineMetrics(undefined, analytics)).toEqual({
      upcomingSessions: 0,
      activeTargets: 0,
      observationsLogged: 0,
      completionPercentage: 100,
    });
    expect(combineMetrics(undefined, undefined).completionPercentage).toBe(0);
  });

  it('picks the first non-empty breakdown source', () => {
    const dashboard = normalizeDashboard({ kindBreakdown: [] });
    const analytics = normalizeAnalytics({ kindBreakdown: [{ kind: 'moon', count: 1 }] });
    expect(pickKindBreakdown(dashboard, analytics)).toEqual([{ kind: 'moon', count: 1 }]);
    expect(pickMemberLoad(dashboard, analytics)).toEqual([]);
    expect(summaryNumber({ metrics: { upcoming: 4 } }, ['upcoming'])).toBe(4);
    expect(summaryNumber({}, ['upcoming'])).toBeNull();
  });
});

describe('normalizeSessionDetail', () => {
  const assignments = [
    {
      id: 2,
      targetId: 7,
      memberId: 3,
      plannedStart: '2026-10-17T22:00:00.000Z',
      plannedEnd: '2026-10-17T22:45:00.000Z',
      priority: 3,
      status: 'queued',
      target: { id: 7, name: 'M13' },
      member: { id: 3, name: 'Ava Marsh', callsign: 'AVA' },
    },
    {
      id: 1,
      targetId: 8,
      memberId: 4,
      plannedStart: '2026-10-17T21:00:00.000Z',
      plannedEnd: '2026-10-17T21:40:00.000Z',
      priority: 1,
      status: 'observed',
      seeingRating: 5,
    },
    { targetId: 9 },
    'garbage',
  ];

  it('normalises assignments in start order and skips malformed entries', () => {
    const detail = normalizeSessionDetail({
      session: { id: 1, title: 'Perseid watch', site: 'Ridge', status: 'planned' },
      assignments,
      activity: [{ id: 5, message: 'Assignment added', createdAt: '2026-10-09T18:00:00.000Z' }],
    });
    expect(detail.session).toMatchObject({ id: 1, title: 'Perseid watch' });
    expect(detail.assignments.map((item) => item.id)).toEqual([1, 2]);
    expect(detail.assignments[1]?.targetName).toBe('M13');
    expect(detail.assignments[1]?.priority).toBe(3);
    expect(detail.assignments[0]?.priority).toBe(1);
    expect(detail.assignments[0]?.rating).toBe(5);
    expect(detail.activity[0]?.message).toBe('Assignment added');
  });

  it('accepts a flat payload without nested session', () => {
    const detail = normalizeSessionDetail({ id: 3, title: 'Flat session', assignments: [] });
    expect(detail.session).toMatchObject({ id: 3, title: 'Flat session' });
    expect(detail.assignments).toEqual([]);
    expect(detail.activity).toEqual([]);
  });

  it('ignores wrapper keys that are not arrays', () => {
    const detail = normalizeSessionDetail({
      session: { id: 4 },
      assignments: 'nope',
      activity: 12,
    });
    expect(detail.assignments).toEqual([]);
    expect(detail.activity).toEqual([]);
  });
});
