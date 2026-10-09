/**
 * Shared Nightward contracts.
 *
 * The Express API and the SolidJS client both import these definitions, so
 * this module must stay free of framework, Node, and database dependencies.
 * IDs are numeric primary keys; timestamps are ISO-8601 strings.
 */

export const SESSION_STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const TARGET_KINDS = [
  'planet',
  'nebula',
  'galaxy',
  'cluster',
  'double_star',
  'other',
] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export const MEMBER_ROLES = ['observer', 'lead', 'guest'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const ASSIGNMENT_STATUSES = ['queued', 'observed', 'skipped'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const ASSIGNMENT_PRIORITIES = [1, 2, 3] as const;
export type AssignmentPriority = (typeof ASSIGNMENT_PRIORITIES)[number];

export const ACTIVITY_ENTITY_TYPES = ['session', 'target', 'member', 'assignment'] as const;
export type ActivityEntityType = (typeof ACTIVITY_ENTITY_TYPES)[number];

export interface Session {
  id: number;
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
  targetCount: number;
  observedCount: number;
  completionPercent: number;
}

export interface Target {
  id: number;
  name: string;
  kind: TargetKind;
  magnitude: number | null;
  bestSeason: string;
  notes: string;
  createdAt: string;
}

export interface Member {
  id: number;
  name: string;
  callsign: string;
  role: MemberRole;
  active: boolean;
  createdAt: string;
}

export interface Assignment {
  id: number;
  sessionId: number;
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority: AssignmentPriority;
  status: AssignmentStatus;
  observationNotes: string;
  seeingRating: number | null;
  observedAt: string | null;
  createdAt: string;
  updatedAt: string;
  targetName: string;
  targetKind: TargetKind;
  memberName: string;
}

export interface Activity {
  id: number;
  entityType: ActivityEntityType;
  entityId: number;
  action: string;
  message: string;
  createdAt: string;
}

export interface SessionSummary {
  id: number;
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  targetCount: number;
  observedCount: number;
  completionPercent: number;
}

export interface DashboardMetrics {
  upcomingSessions: number;
  activeTargets: number;
  observationsLogged: number;
  completionPercent: number;
}

export interface KindBreakdown {
  kind: TargetKind;
  planned: number;
  observed: number;
}

export interface MemberLoad {
  memberId: number;
  memberName: string;
  plannedMinutes: number;
  observedMinutes: number;
}

export interface DashboardData {
  metrics: DashboardMetrics;
  nextSession: SessionSummary | null;
  upcomingSessions: SessionSummary[];
  recentActivity: Activity[];
  typeBreakdown: KindBreakdown[];
  memberLoad: MemberLoad[];
}

export interface AnalyticsData {
  from: string;
  to: string;
  sessionsPlanned: number;
  sessionsCompleted: number;
  targetsPlanned: number;
  observationsLogged: number;
  completionPercent: number;
  observedMinutes: number;
  byKind: KindBreakdown[];
  byMember: MemberLoad[];
}

export interface SessionInput {
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status?: SessionStatus;
  notes?: string;
}

export type CreateSessionRequest = SessionInput;
export type UpdateSessionRequest = Partial<SessionInput>;

export interface TargetInput {
  name: string;
  kind: TargetKind;
  magnitude?: number | null;
  bestSeason?: string;
  notes?: string;
}

export type CreateTargetRequest = TargetInput;
export type UpdateTargetRequest = Partial<TargetInput>;

export interface MemberInput {
  name: string;
  callsign?: string;
  role?: MemberRole;
  active?: boolean;
}

export type CreateMemberRequest = MemberInput;
export type UpdateMemberRequest = Partial<MemberInput>;

export interface AssignmentInput {
  sessionId: number;
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority?: AssignmentPriority;
  status?: AssignmentStatus;
  observationNotes?: string;
  seeingRating?: number | null;
  observedAt?: string | null;
}

export type CreateAssignmentRequest = AssignmentInput;
export type UpdateAssignmentRequest = Partial<AssignmentInput>;

export interface SessionStatusUpdateRequest {
  status: SessionStatus;
}

export interface AssignmentStatusUpdateRequest {
  status: AssignmentStatus;
  observationNotes?: string;
  seeingRating?: number | null;
  observedAt?: string | null;
}

export interface AnalyticsQuery {
  from?: string;
  to?: string;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
}

export interface SessionListResponse {
  sessions: Session[];
}

export interface SessionDetailResponse {
  session: Session;
  assignments: Assignment[];
}

export interface TargetListResponse {
  targets: Target[];
}

export interface MemberListResponse {
  members: Member[];
}

export interface AssignmentListResponse {
  assignments: Assignment[];
}

export interface ActivityListResponse {
  activity: Activity[];
}

/** Error envelope returned by every Nightward API route that can fail. */
export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
  };
}

/** Discriminated result for client-side fetch helpers. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError['error'] };
