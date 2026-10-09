import type {
  AssignmentPriority,
  AssignmentStatus,
  Member,
  Session,
  SessionStatus,
  Target,
} from '../shared/contracts';
import { ApiError, parseErrorPayload } from './errors';
import {
  normalizeAnalytics,
  normalizeDashboard,
  normalizeSessionDetail,
  readEntity,
  readList,
  type AnalyticsView,
  type DashboardView,
  type SessionDetailView,
} from './summaries';
import { parseActivity, type ActivityItem } from './entities';
import { isUnknownArray } from './guards';

export const API_BASE = '/api';
export const EXPORT_CSV_URL = `${API_BASE}/export.csv`;

const paths = {
  dashboard: '/dashboard',
  analytics: '/analytics',
  sessions: '/sessions',
  session: (id: number) => `/sessions/${id}`,
  sessionStatus: (id: number) => `/sessions/${id}/status`,
  sessionAssignments: (id: number) => `/sessions/${id}/assignments`,
  assignment: (id: number) => `/assignments/${id}`,
  targets: '/targets',
  members: '/members',
  member: (id: number) => `/members/${id}`,
  activity: '/activity',
} as const;

export interface SessionInput {
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  notes: string;
}

export interface TargetInput {
  name: string;
  kind: string;
  magnitude: number | null;
  bestSeason: string;
  notes: string;
}

export interface MemberInput {
  name: string;
  callsign: string;
  role: string;
}

export interface AssignmentInput {
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority: AssignmentPriority;
}

/** `PATCH /api/assignments/:id`; canonical field names only, no `notes`/`rating` aliases. */
export interface AssignmentUpdate {
  status?: AssignmentStatus;
  observationNotes?: string;
  seeingRating?: number | null;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RequestOptions {
  method?: Method;
  body?: unknown;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = { method, headers, credentials: 'same-origin' };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  try {
    return await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new ApiError(
      'Can’t reach the Nightward API. Check that the server is running and try again.',
      {
        kind: 'network',
      },
    );
  }
}

async function readPayload(response: Response): Promise<unknown> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (!text) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return text;
  }
}

async function failureFor(response: Response): Promise<ApiError> {
  const payload = await readPayload(response);
  const parsed = parseErrorPayload(response.status, payload);
  return new ApiError(parsed.message, { status: response.status, details: parsed.details });
}

async function requestJson(path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await send(path, options);
  if (!response.ok) throw await failureFor(response);
  return readPayload(response);
}

async function requestVoid(path: string, options: RequestOptions = {}): Promise<void> {
  const response = await send(path, options);
  if (!response.ok) throw await failureFor(response);
  await readPayload(response);
}

export async function getDashboard(): Promise<DashboardView> {
  return normalizeDashboard(await requestJson(paths.dashboard));
}

export async function getAnalytics(): Promise<AnalyticsView> {
  return normalizeAnalytics(await requestJson(paths.analytics));
}

export async function listSessions(): Promise<Session[]> {
  return readList<Session>(await requestJson(paths.sessions), 'sessions');
}

export async function getSession(id: number): Promise<SessionDetailView> {
  return normalizeSessionDetail(await requestJson(paths.session(id)));
}

export async function createSession(input: SessionInput): Promise<Session> {
  return readEntity<Session>(
    await requestJson(paths.sessions, { method: 'POST', body: input }),
    'session',
  );
}

export async function updateSession(id: number, input: SessionInput): Promise<Session> {
  return readEntity<Session>(
    await requestJson(paths.session(id), { method: 'PATCH', body: input }),
    'session',
  );
}

export async function updateSessionStatus(id: number, status: SessionStatus): Promise<Session> {
  return readEntity<Session>(
    await requestJson(paths.sessionStatus(id), { method: 'POST', body: { status } }),
    'session',
  );
}

export async function addAssignment(sessionId: number, input: AssignmentInput): Promise<void> {
  await requestVoid(paths.sessionAssignments(sessionId), { method: 'POST', body: input });
}

export async function updateAssignment(id: number, update: AssignmentUpdate): Promise<void> {
  await requestVoid(paths.assignment(id), { method: 'PATCH', body: update });
}

export async function deleteAssignment(id: number): Promise<void> {
  await requestVoid(paths.assignment(id), { method: 'DELETE' });
}

export async function listTargets(): Promise<Target[]> {
  return readList<Target>(await requestJson(paths.targets), 'targets');
}

export async function createTarget(input: TargetInput): Promise<Target> {
  return readEntity<Target>(
    await requestJson(paths.targets, { method: 'POST', body: input }),
    'target',
  );
}

export async function listMembers(): Promise<Member[]> {
  return readList<Member>(await requestJson(paths.members), 'members');
}

export async function createMember(input: MemberInput): Promise<Member> {
  return readEntity<Member>(
    await requestJson(paths.members, { method: 'POST', body: input }),
    'member',
  );
}

/** `PATCH /api/members/:id`; retirement is reversible and keeps the member's history. */
export async function updateMember(id: number, active: boolean): Promise<Member> {
  return readEntity<Member>(
    await requestJson(paths.member(id), { method: 'PATCH', body: { active } }),
    'member',
  );
}

export async function listActivity(): Promise<ActivityItem[]> {
  const payload = await requestJson(paths.activity);
  const raw: unknown[] = isUnknownArray(payload) ? payload : readList<unknown>(payload, 'activity');
  const items: ActivityItem[] = [];
  for (const entry of raw) {
    const parsed = parseActivity(entry);
    if (parsed) items.push(parsed);
  }
  return items;
}

export { ApiError, parseErrorPayload };
export type { ApiDetail, ApiErrorKind, FormFailure } from './errors';
