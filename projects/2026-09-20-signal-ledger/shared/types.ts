/**
 * Shared domain types for Signal Ledger.
 *
 * These types are consumed by both the Hapi API (server/) and the Lit
 * frontend. Keep this module dependency-free so it can be imported from any
 * runtime (Node or browser) without pulling in server-only code.
 */

export const DECISION_STATUSES = ['proposed', 'decided', 'deferred', 'archived'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];

export const ACTIVITY_TYPES = [
  'decision-created',
  'decision-updated',
  'status-changed',
  'action-added',
  'action-completed',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const DEFAULT_STATUS: DecisionStatus = 'proposed';
export const DEFAULT_CONFIDENCE: Confidence = 'medium';

export interface Action {
  id: string;
  label: string;
  assignee: string;
  dueDate: string | null;
  completed: boolean;
  createdAt: string;
}

export interface Decision {
  id: string;
  title: string;
  question: string;
  context: string;
  outcome: string;
  owner: string;
  status: DecisionStatus;
  confidence: Confidence;
  reviewDate: string | null;
  tags: string[];
  actions: Action[];
  createdAt: string;
  updatedAt: string;
}

export interface ActionInput {
  label: string;
  assignee?: string;
  dueDate?: string | null;
  completed?: boolean;
}

export interface ActionPatch {
  label?: string;
  assignee?: string;
  dueDate?: string | null;
  completed?: boolean;
}

export interface DecisionInput {
  title: string;
  question?: string;
  context?: string;
  outcome?: string;
  owner?: string;
  status?: DecisionStatus;
  confidence?: Confidence;
  reviewDate?: string | null;
  tags?: string[];
  actions?: ActionInput[];
}

/**
 * Partial update for a decision. `actions` are managed through the dedicated
 * action endpoints, so they are intentionally not patchable here.
 */
export interface DecisionPatch {
  title?: string;
  question?: string;
  context?: string;
  outcome?: string;
  owner?: string;
  status?: DecisionStatus;
  confidence?: Confidence;
  reviewDate?: string | null;
  tags?: string[];
}

export interface ActivityItem {
  id: string;
  type: ActivityType;
  decisionId: string;
  /** Title of the decision this entry belongs to. */
  decisionTitle: string;
  /** Alias of `decisionTitle` kept for clients that read a generic title field. */
  title: string;
  actionId?: string;
  /** Human readable summary of what happened. */
  message: string;
  /** Alias of `message`, used by the dashboard activity feed. */
  detail: string;
  /** ISO timestamp of the event. */
  createdAt: string;
  /** Alias of `createdAt`, used by the dashboard activity feed. */
  timestamp: string;
}

export interface Overview {
  total: number;
  active: number;
  dueForReview: number;
  openActions: number;
  decidedThisMonth: number;
  statusBreakdown: Record<DecisionStatus, number>;
}

export interface DecisionFilters {
  status?: DecisionStatus;
  /** Case-insensitive substring match across title/question/context/outcome/tags/owner. */
  query?: string;
  /** Case-insensitive exact match against a decision tag. */
  tag?: string;
}

export interface HealthResponse {
  status: 'ok';
  service: 'signal-ledger';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDecisionStatus(value: unknown): value is DecisionStatus {
  return typeof value === 'string' && (DECISION_STATUSES as readonly string[]).includes(value);
}

export function isConfidence(value: unknown): value is Confidence {
  return typeof value === 'string' && (CONFIDENCE_LEVELS as readonly string[]).includes(value);
}

export function isActivityType(value: unknown): value is ActivityType {
  return typeof value === 'string' && (ACTIVITY_TYPES as readonly string[]).includes(value);
}

export function isAction(value: unknown): value is Action {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    typeof value.assignee === 'string' &&
    (typeof value.dueDate === 'string' || value.dueDate === null) &&
    typeof value.completed === 'boolean' &&
    typeof value.createdAt === 'string'
  );
}

export function isDecision(value: unknown): value is Decision {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.question === 'string' &&
    typeof value.context === 'string' &&
    typeof value.outcome === 'string' &&
    typeof value.owner === 'string' &&
    isDecisionStatus(value.status) &&
    isConfidence(value.confidence) &&
    (typeof value.reviewDate === 'string' || value.reviewDate === null) &&
    Array.isArray(value.tags) &&
    value.tags.every((tag) => typeof tag === 'string') &&
    Array.isArray(value.actions) &&
    value.actions.every(isAction) &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string'
  );
}
