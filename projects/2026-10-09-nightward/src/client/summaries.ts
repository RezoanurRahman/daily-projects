import type { Session } from '../shared/contracts';
import { ApiError } from './errors';
import {
  asArray,
  isRecord,
  isUnknownArray,
  readArray,
  readId,
  readNumber,
  readRecord,
  readString,
  readValue,
  type JsonRecord,
} from './guards';
import {
  parseActivity,
  parseAssignment,
  sortActivityNewestFirst,
  type ActivityItem,
  type AssignmentItem,
} from './entities';

export type { ActivityItem, AssignmentItem };

export function readList<T>(payload: unknown, key: string): T[] {
  const candidate = listCandidate(payload, key);
  if (candidate === undefined) {
    throw new ApiError(`The server sent an unexpected response for ${key}.`, { kind: 'parse' });
  }
  // The API owns the record shape; this only unwraps the container (bare array or wrapper object).
  return candidate as T[];
}

function listCandidate(payload: unknown, key: string): unknown[] | undefined {
  if (isUnknownArray(payload)) return payload;
  if (isRecord(payload)) {
    for (const candidate of [payload[key], payload.items, payload.data, payload.results]) {
      if (isUnknownArray(candidate)) return candidate;
    }
  }
  return undefined;
}

export function readEntity<T>(payload: unknown, key: string): T {
  if (isRecord(payload)) {
    const inner = payload[key];
    if (isRecord(inner)) return inner as T;
    return payload as T;
  }
  throw new ApiError(`The server sent an unexpected response for ${key}.`, { kind: 'parse' });
}

export interface SummaryMetricsView {
  upcomingSessions: number;
  activeTargets: number;
  observationsLogged: number;
  completionPercentage: number;
}

export interface KindCount {
  kind: string;
  count: number;
}

export interface MemberLoadRow {
  id: number | null;
  name: string;
  callsign: string;
  assignments: number;
  observations: number;
}

export interface DashboardView {
  nextSession: Session | null;
  upcomingSessions: Session[];
  metrics: Partial<SummaryMetricsView>;
  kindBreakdown: KindCount[];
  memberLoad: MemberLoadRow[];
  recentActivity: ActivityItem[];
}

export interface AnalyticsView {
  metrics: Partial<SummaryMetricsView>;
  kindBreakdown: KindCount[];
  memberLoad: MemberLoadRow[];
}

export interface SessionDetailView {
  session: Session;
  assignments: AssignmentItem[];
  activity: ActivityItem[];
}

function rootRecord(payload: unknown): JsonRecord {
  if (!isRecord(payload)) return {};
  for (const key of ['summary', 'dashboard', 'analytics', 'data', 'result']) {
    const nested = payload[key];
    if (isRecord(nested)) return nested;
  }
  return payload;
}

export function summaryNumber(payload: unknown, keys: readonly string[]): number | null {
  if (!isRecord(payload)) return null;
  const metrics = isRecord(payload.metrics) ? payload.metrics : null;
  for (const key of keys) {
    const direct = payload[key];
    if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
    if (metrics) {
      const nested = metrics[key];
      if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
    }
  }
  return null;
}

function summaryMetrics(payload: unknown): Partial<SummaryMetricsView> {
  const metrics: Partial<SummaryMetricsView> = {};
  const upcoming = summaryNumber(payload, [
    'upcomingSessions',
    'upcomingCount',
    'upcomingSessionCount',
  ]);
  const activeTargets = summaryNumber(payload, [
    'activeTargets',
    'activeTargetCount',
    'targetsActive',
  ]);
  const observations = summaryNumber(payload, [
    'observationsLogged',
    'observations',
    'observedCount',
    'observationCount',
    'totalObserved',
  ]);
  const completion = summaryNumber(payload, [
    'completionPercentage',
    'completionPercent',
    'completion',
    'percentComplete',
  ]);
  if (upcoming !== null) metrics.upcomingSessions = upcoming;
  if (activeTargets !== null) metrics.activeTargets = activeTargets;
  if (observations !== null) metrics.observationsLogged = observations;
  if (completion !== null) metrics.completionPercentage = completion;
  return metrics;
}

function kindBreakdownOf(payload: unknown): KindCount[] {
  const value = readValue(payload, [
    'targetKindBreakdown',
    'kindBreakdown',
    'targetKinds',
    'kinds',
    'targetsByKind',
  ]);
  const rows: KindCount[] = [];
  if (isUnknownArray(value)) {
    for (const entry of value) {
      if (!isRecord(entry)) continue;
      const kind = readString(entry, ['kind', 'type', 'category', 'name', 'label']);
      const count = readNumber(entry, ['count', 'total', 'value']) ?? 0;
      if (kind) rows.push({ kind, count });
    }
  } else if (isRecord(value)) {
    for (const [kind, count] of Object.entries(value)) {
      if (typeof count === 'number' && Number.isFinite(count)) rows.push({ kind, count });
    }
  }
  return rows.sort(
    (left, right) => right.count - left.count || left.kind.localeCompare(right.kind),
  );
}

function memberLoadOf(payload: unknown): MemberLoadRow[] {
  const value = readValue(payload, ['memberLoad', 'memberWorkload', 'workload', 'loadByMember']);
  const rows: MemberLoadRow[] = [];
  for (const entry of asArray(value)) {
    if (!isRecord(entry)) continue;
    const member = readRecord(entry, ['member', 'observer']) ?? entry;
    const name =
      readString(member, ['name', 'fullName', 'displayName']) ||
      readString(entry, ['memberName', 'name']);
    if (!name) continue;
    rows.push({
      id: readId(entry, ['memberId', 'id']) ?? readId(member, ['id']),
      name,
      callsign:
        readString(member, ['callsign', 'callSign']) ||
        readString(entry, ['memberCallsign', 'callsign']),
      assignments:
        readNumber(entry, [
          'assignments',
          'assignmentCount',
          'assignedCount',
          'totalAssignments',
        ]) ?? 0,
      observations: readNumber(entry, ['observations', 'observedCount', 'observationCount']) ?? 0,
    });
  }
  return rows.sort(
    (left, right) => right.assignments - left.assignments || left.name.localeCompare(right.name),
  );
}

function activityList(payload: unknown, keys: readonly string[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const raw of readArray(payload, keys)) {
    const parsed = parseActivity(raw);
    if (parsed) items.push(parsed);
  }
  return sortActivityNewestFirst(items);
}

function entityList(payload: unknown, keys: readonly string[]): Session[] {
  const items: Session[] = [];
  for (const raw of asArray(readValue(payload, keys))) {
    if (isRecord(raw)) items.push(readEntity<Session>(raw, 'session'));
  }
  return items;
}

export function normalizeDashboard(payload: unknown): DashboardView {
  const root = rootRecord(payload);
  const upcoming = entityList(root, ['upcomingSessions', 'upcoming', 'nextSessions']);
  const nextRecord = readRecord(root, ['nextSession', 'next', 'nextClearNight']);
  const nestedSession = nextRecord ? readRecord(nextRecord, ['session']) : null;
  const nextSession: Session | null =
    nestedSession !== null
      ? readEntity<Session>(nestedSession, 'session')
      : nextRecord !== null
        ? readEntity<Session>(nextRecord, 'session')
        : (upcoming[0] ?? null);
  return {
    nextSession,
    upcomingSessions: upcoming,
    metrics: summaryMetrics(root),
    kindBreakdown: kindBreakdownOf(root),
    memberLoad: memberLoadOf(root),
    recentActivity: activityList(root, ['recentActivity', 'activity', 'events', 'recent']),
  };
}

export function normalizeAnalytics(payload: unknown): AnalyticsView {
  const root = rootRecord(payload);
  return {
    metrics: summaryMetrics(root),
    kindBreakdown: kindBreakdownOf(root),
    memberLoad: memberLoadOf(root),
  };
}

export function normalizeSessionDetail(payload: unknown): SessionDetailView {
  const nested = readRecord(payload, ['session']);
  const session = readEntity<Session>(nested ?? payload, 'session');
  const sessionId = readId(session, ['id']) ?? null;
  const assignments: AssignmentItem[] = [];
  for (const raw of readArray(payload, ['assignments', 'schedule'])) {
    const parsed = parseAssignment(raw, sessionId);
    if (parsed) assignments.push(parsed);
  }
  assignments.sort((left, right) => {
    const leftTime = left.plannedStart ? new Date(left.plannedStart).getTime() : 0;
    const rightTime = right.plannedStart ? new Date(right.plannedStart).getTime() : 0;
    return leftTime - rightTime || left.id - right.id;
  });
  return {
    session,
    assignments,
    activity: activityList(payload, ['activity', 'events', 'recentActivity']),
  };
}

export function combineMetrics(
  dashboard: DashboardView | undefined,
  analytics: AnalyticsView | undefined,
): SummaryMetricsView {
  const upcoming =
    dashboard?.metrics.upcomingSessions ??
    analytics?.metrics.upcomingSessions ??
    dashboard?.upcomingSessions.length ??
    0;
  const observations =
    analytics?.metrics.observationsLogged ??
    dashboard?.metrics.observationsLogged ??
    sumObservations(dashboard?.memberLoad ?? analytics?.memberLoad ?? []);
  const activeTargets =
    analytics?.metrics.activeTargets ??
    dashboard?.metrics.activeTargets ??
    totalKinds(dashboard, analytics);
  const completion =
    analytics?.metrics.completionPercentage ?? dashboard?.metrics.completionPercentage ?? 0;
  return {
    upcomingSessions: Math.max(0, Math.round(upcoming)),
    activeTargets: Math.max(0, Math.round(activeTargets)),
    observationsLogged: Math.max(0, Math.round(observations)),
    completionPercentage: Math.min(100, Math.max(0, Math.round(completion))),
  };
}

function sumObservations(rows: readonly MemberLoadRow[]): number {
  return rows.reduce((total, row) => total + row.observations, 0);
}

function totalKinds(
  dashboard: DashboardView | undefined,
  analytics: AnalyticsView | undefined,
): number {
  return kindTotal(pickKindBreakdown(dashboard, analytics));
}

export function kindTotal(rows: readonly KindCount[]): number {
  return rows.reduce((total, row) => total + row.count, 0);
}

export function pickKindBreakdown(
  dashboard: DashboardView | undefined,
  analytics: AnalyticsView | undefined,
): KindCount[] {
  if (dashboard && dashboard.kindBreakdown.length > 0) return dashboard.kindBreakdown;
  if (analytics && analytics.kindBreakdown.length > 0) return analytics.kindBreakdown;
  return [];
}

export function pickMemberLoad(
  dashboard: DashboardView | undefined,
  analytics: AnalyticsView | undefined,
): MemberLoadRow[] {
  if (dashboard && dashboard.memberLoad.length > 0) return dashboard.memberLoad;
  if (analytics && analytics.memberLoad.length > 0) return analytics.memberLoad;
  return [];
}
