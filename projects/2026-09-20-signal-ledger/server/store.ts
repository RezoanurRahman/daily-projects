import { randomUUID } from 'node:crypto';
import {
  DEFAULT_CONFIDENCE,
  DEFAULT_STATUS,
  isConfidence,
  isDecisionStatus,
  isRecord,
  type Action,
  type ActionInput,
  type ActionPatch,
  type ActivityItem,
  type ActivityType,
  type Decision,
  type DecisionFilters,
  type DecisionInput,
  type DecisionPatch,
  type DecisionStatus,
  type Overview,
} from '../shared/types.js';

export class LedgerError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
  }
}

export class ValidationError extends LedgerError {
  constructor(message: string) {
    super(message, 400);
  }
}

export class NotFoundError extends LedgerError {
  constructor(message: string) {
    super(message, 404);
  }
}

const DAY_MS = 86_400_000;
const MAX_ACTIVITY = 500;
const DEFAULT_ACTIVITY_LIMIT = 25;

function nowIso(): string {
  return new Date().toISOString();
}

function cloneAction(action: Action): Action {
  return { ...action };
}

function cloneDecision(decision: Decision): Decision {
  return {
    ...decision,
    tags: [...decision.tags],
    actions: decision.actions.map(cloneAction),
  };
}

function cloneActivity(item: ActivityItem): ActivityItem {
  return { ...item };
}

function buildActivityItem(event: {
  type: ActivityType;
  decision: Decision;
  message: string;
  createdAt: string;
  actionId?: string;
}): ActivityItem {
  const item: ActivityItem = {
    id: `evt_${randomUUID()}`,
    type: event.type,
    decisionId: event.decision.id,
    decisionTitle: event.decision.title,
    title: event.decision.title,
    message: event.message,
    detail: event.message,
    createdAt: event.createdAt,
    timestamp: event.createdAt,
  };

  if (event.actionId !== undefined) {
    item.actionId = event.actionId;
  }

  return item;
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${field} is required and must be a non-empty string`);
  }

  return value.trim();
}

function optionalString(value: unknown, field: string): string {
  if (value === undefined || value === null) {
    return '';
  }

  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be a string`);
  }

  return value.trim();
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${field} must be a boolean`);
  }

  return value;
}

function optionalStatus(value: unknown): DecisionStatus {
  if (value === undefined || value === null) {
    return DEFAULT_STATUS;
  }

  if (!isDecisionStatus(value)) {
    throw new ValidationError('status must be one of proposed, decided, deferred, archived');
  }

  return value;
}

function optionalConfidence(value: unknown): Decision['confidence'] {
  if (value === undefined || value === null) {
    return DEFAULT_CONFIDENCE;
  }

  if (!isConfidence(value)) {
    throw new ValidationError('confidence must be one of low, medium, high');
  }

  return value;
}

/**
 * Accepts an ISO-8601 date/time string or null. Empty strings normalize to
 * null so form inputs can clear a review date without extra client logic.
 */
function optionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be an ISO date string or null`);
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }

  if (Number.isNaN(Date.parse(trimmed))) {
    throw new ValidationError(`${field} must be a valid ISO date string`);
  }

  return trimmed;
}

/** Trims, drops empties and de-duplicates tags case-insensitively. */
function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of tags) {
    const tag = raw.trim();
    if (tag === '') {
      continue;
    }

    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    normalized.push(tag);
  }

  return normalized;
}

function tagsFrom(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new ValidationError('tags must be an array of strings');
  }

  return normalizeTags(
    value.map((tag) => {
      if (typeof tag !== 'string') {
        throw new ValidationError('tags must be an array of strings');
      }

      return tag;
    }),
  );
}

function compareByCreatedAtDescending(left: Decision, right: Decision): number {
  return right.createdAt.localeCompare(left.createdAt);
}

export class LedgerStore {
  private readonly decisions = new Map<string, Decision>();

  private activity: ActivityItem[] = [];

  constructor(seed = true) {
    if (seed) {
      this.seed();
    }
  }

  list(filters: DecisionFilters = {}): Decision[] {
    const status = filters.status;
    const tag = filters.tag?.trim().toLowerCase();
    const query = filters.query?.trim().toLowerCase();

    return [...this.decisions.values()]
      .filter((decision) => status === undefined || decision.status === status)
      .filter((decision) => {
        if (tag === undefined || tag === '') {
          return true;
        }

        return decision.tags.some((candidate) => candidate.toLowerCase() === tag);
      })
      .filter((decision) => {
        if (query === undefined || query === '') {
          return true;
        }

        const haystack = [
          decision.title,
          decision.question,
          decision.context,
          decision.outcome,
          decision.owner,
          ...decision.tags,
        ];

        return haystack.some((value) => value.toLowerCase().includes(query));
      })
      .sort(compareByCreatedAtDescending)
      .map(cloneDecision);
  }

  get(id: string): Decision {
    return cloneDecision(this.requireDecision(id));
  }

  create(input: DecisionInput): Decision {
    if (!isRecord(input)) {
      throw new ValidationError('decision payload must be an object');
    }

    const now = nowIso();
    const decision: Decision = {
      id: `dec_${randomUUID()}`,
      title: requireNonEmptyString(input.title, 'title'),
      question: optionalString(input.question, 'question'),
      context: optionalString(input.context, 'context'),
      outcome: optionalString(input.outcome, 'outcome'),
      owner: optionalString(input.owner, 'owner'),
      status: optionalStatus(input.status),
      confidence: optionalConfidence(input.confidence),
      reviewDate: optionalDate(input.reviewDate, 'reviewDate'),
      tags: input.tags === undefined ? [] : tagsFrom(input.tags),
      actions: [],
      createdAt: now,
      updatedAt: now,
    };

    if (input.actions !== undefined) {
      if (!Array.isArray(input.actions)) {
        throw new ValidationError('actions must be an array');
      }

      decision.actions = input.actions.map((action) => this.buildAction(action, now));
    }

    this.decisions.set(decision.id, decision);
    this.record({
      type: 'decision-created',
      decision,
      message: `Decision created: ${decision.title}`,
    });

    for (const action of decision.actions) {
      this.record({
        type: 'action-added',
        decision,
        action,
        message: `Action added: ${action.label}`,
      });

      if (action.completed) {
        this.record({
          type: 'action-completed',
          decision,
          action,
          message: `Action completed: ${action.label}`,
        });
      }
    }

    return cloneDecision(decision);
  }

  update(id: string, patch: DecisionPatch): Decision {
    const decision = this.requireDecision(id);

    if (!isRecord(patch)) {
      throw new ValidationError('decision patch must be an object');
    }

    let changed = false;

    if (patch.title !== undefined) {
      decision.title = requireNonEmptyString(patch.title, 'title');
      changed = true;
    }

    if (patch.question !== undefined) {
      decision.question = optionalString(patch.question, 'question');
      changed = true;
    }

    if (patch.context !== undefined) {
      decision.context = optionalString(patch.context, 'context');
      changed = true;
    }

    if (patch.outcome !== undefined) {
      decision.outcome = optionalString(patch.outcome, 'outcome');
      changed = true;
    }

    if (patch.owner !== undefined) {
      decision.owner = optionalString(patch.owner, 'owner');
      changed = true;
    }

    if (patch.status !== undefined) {
      const status = optionalStatus(patch.status);
      if (status !== decision.status) {
        const previous = decision.status;
        decision.status = status;
        changed = true;
        this.record({
          type: 'status-changed',
          decision,
          message: `Status changed from ${previous} to ${status}`,
        });
      }
    }

    if (patch.confidence !== undefined) {
      decision.confidence = optionalConfidence(patch.confidence);
      changed = true;
    }

    if (patch.reviewDate !== undefined) {
      decision.reviewDate = optionalDate(patch.reviewDate, 'reviewDate');
      changed = true;
    }

    if (patch.tags !== undefined) {
      decision.tags = tagsFrom(patch.tags);
      changed = true;
    }

    if (changed) {
      decision.updatedAt = nowIso();
      this.record({
        type: 'decision-updated',
        decision,
        message: `Decision updated: ${decision.title}`,
      });
    }

    return cloneDecision(decision);
  }

  remove(id: string): Decision {
    const decision = this.requireDecision(id);
    this.decisions.delete(id);

    return cloneDecision(decision);
  }

  addAction(decisionId: string, input: ActionInput): Action {
    const decision = this.requireDecision(decisionId);
    const now = nowIso();
    const action = this.buildAction(input, now);

    decision.actions.push(action);
    decision.updatedAt = now;
    this.record({
      type: 'action-added',
      decision,
      action,
      message: `Action added: ${action.label}`,
    });

    if (action.completed) {
      this.record({
        type: 'action-completed',
        decision,
        action,
        message: `Action completed: ${action.label}`,
      });
    }

    return cloneAction(action);
  }

  updateAction(decisionId: string, actionId: string, patch: ActionPatch): Action {
    const decision = this.requireDecision(decisionId);
    const action = decision.actions.find((candidate) => candidate.id === actionId);

    if (action === undefined) {
      throw new NotFoundError(`Action "${actionId}" was not found on decision "${decisionId}"`);
    }

    if (!isRecord(patch)) {
      throw new ValidationError('action patch must be an object');
    }

    let changed = false;

    if (patch.label !== undefined) {
      action.label = requireNonEmptyString(patch.label, 'label');
      changed = true;
    }

    if (patch.assignee !== undefined) {
      action.assignee = optionalString(patch.assignee, 'assignee');
      changed = true;
    }

    if (patch.dueDate !== undefined) {
      action.dueDate = optionalDate(patch.dueDate, 'dueDate');
      changed = true;
    }

    if (patch.completed !== undefined) {
      const completed = requireBoolean(patch.completed, 'completed');
      if (completed !== action.completed) {
        action.completed = completed;
        changed = true;

        if (completed) {
          this.record({
            type: 'action-completed',
            decision,
            action,
            message: `Action completed: ${action.label}`,
          });
        }
      }
    }

    if (changed) {
      decision.updatedAt = nowIso();
    }

    return cloneAction(action);
  }

  /** Look up an action without knowing which decision owns it. */
  getAction(actionId: string): Action {
    return cloneAction(this.requireAction(actionId).action);
  }

  /**
   * Update an action addressed by its own id. Convenience for clients that
   * track actions independently of their parent decision.
   */
  updateActionById(actionId: string, patch: ActionPatch): Action {
    const { decision, action } = this.requireAction(actionId);
    return this.updateAction(decision.id, action.id, patch);
  }

  /** Most recent activity first. */
  getActivity(limit = DEFAULT_ACTIVITY_LIMIT): ActivityItem[] {
    const size = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : DEFAULT_ACTIVITY_LIMIT;
    if (size === 0) {
      return [];
    }

    return this.activity
      .slice(Math.max(0, this.activity.length - size))
      .reverse()
      .map(cloneActivity);
  }

  overview(): Overview {
    const decisions = [...this.decisions.values()];
    const today = nowIso().slice(0, 10);
    const month = nowIso().slice(0, 7);
    const statusBreakdown: Record<DecisionStatus, number> = {
      proposed: 0,
      decided: 0,
      deferred: 0,
      archived: 0,
    };

    let active = 0;
    let dueForReview = 0;
    let openActions = 0;
    let decidedThisMonth = 0;

    for (const decision of decisions) {
      statusBreakdown[decision.status] += 1;

      const archived = decision.status === 'archived';
      if (!archived) {
        active += 1;
        openActions += decision.actions.filter((action) => !action.completed).length;

        if (decision.reviewDate !== null && decision.reviewDate.slice(0, 10) <= today) {
          dueForReview += 1;
        }
      }

      if (decision.status === 'decided' && decision.updatedAt.slice(0, 7) === month) {
        decidedThisMonth += 1;
      }
    }

    return {
      total: decisions.length,
      active,
      dueForReview,
      openActions,
      decidedThisMonth,
      statusBreakdown,
    };
  }

  private requireDecision(id: string): Decision {
    const decision = this.decisions.get(id);
    if (decision === undefined) {
      throw new NotFoundError(`Decision "${id}" was not found`);
    }

    return decision;
  }

  private requireAction(actionId: string): { decision: Decision; action: Action } {
    for (const decision of this.decisions.values()) {
      const action = decision.actions.find((candidate) => candidate.id === actionId);
      if (action !== undefined) {
        return { decision, action };
      }
    }

    throw new NotFoundError(`Action "${actionId}" was not found`);
  }

  private buildAction(value: unknown, createdAt: string): Action {
    if (!isRecord(value)) {
      throw new ValidationError('action must be an object');
    }

    return {
      id: `act_${randomUUID()}`,
      label: requireNonEmptyString(value.label, 'action label'),
      assignee: optionalString(value.assignee, 'action assignee'),
      dueDate: optionalDate(value.dueDate, 'action dueDate'),
      completed:
        value.completed === undefined ? false : requireBoolean(value.completed, 'action completed'),
      createdAt,
    };
  }

  private record(event: {
    type: ActivityType;
    decision: Decision;
    message: string;
    action?: Action;
    createdAt?: string;
  }): void {
    this.activity.push(
      buildActivityItem({
        type: event.type,
        decision: event.decision,
        message: event.message,
        createdAt: event.createdAt ?? nowIso(),
        ...(event.action === undefined ? {} : { actionId: event.action.id }),
      }),
    );

    if (this.activity.length > MAX_ACTIVITY) {
      this.activity.splice(0, this.activity.length - MAX_ACTIVITY);
    }
  }

  private seed(): void {
    const now = Date.now();
    const iso = (ms: number): string => new Date(ms).toISOString();
    const daysAgo = (days: number): string => iso(now - days * DAY_MS);
    const daysAhead = (days: number): string => iso(now + days * DAY_MS);
    const thisMonth = (day: number): string => {
      const current = new Date(now);
      const clamped = Math.min(day, current.getUTCDate());
      return new Date(
        Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), clamped, 9, 0, 0),
      ).toISOString();
    };
    const completedAt = new Map<string, string>();
    const seedAction = (
      id: string,
      label: string,
      assignee: string,
      dueDate: string | null,
      completed: boolean,
      createdAt: string,
      finishedAt?: string,
    ): Action => {
      if (completed && finishedAt !== undefined) {
        completedAt.set(id, finishedAt);
      }

      return { id, label, assignee, dueDate, completed, createdAt };
    };

    const decisions: Decision[] = [
      {
        id: 'dec_event_sourcing',
        title: 'Adopt append-only event log for ledger writes',
        question:
          'Should every ledger mutation be recorded as an immutable event instead of an in-place update?',
        context:
          'Two enterprise pilots asked for a tamper-evident audit trail, and support kept answering "who changed this?" by hand.',
        outcome:
          'Accepted. Mutations append events; current state is derived and cached. Hapi handlers publish events rather than update rows.',
        owner: 'Priya Raman',
        status: 'decided',
        confidence: 'high',
        reviewDate: daysAhead(30),
        tags: ['engineering', 'architecture', 'audit'],
        actions: [
          seedAction(
            'act_schema_migration',
            'Draft append-only schema migration',
            'Priya Raman',
            daysAgo(20),
            true,
            daysAgo(57),
            daysAgo(28),
          ),
          seedAction(
            'act_write_benchmark',
            'Benchmark write amplification at 1M events',
            'Daniel Okafor',
            daysAhead(7),
            false,
            daysAgo(41),
          ),
          seedAction(
            'act_adr_014',
            'Write ADR-014 covering event replay',
            'Priya Raman',
            daysAhead(21),
            false,
            daysAgo(24),
          ),
        ],
        createdAt: daysAgo(62),
        updatedAt: thisMonth(3),
      },
      {
        id: 'dec_status_taxonomy',
        title: 'Replace free-text status with four fixed decision states',
        question:
          'How do we stop status drift between proposed, decided, deferred and archived work?',
        context:
          'The register drift made the old status column meaningless and broke every dashboard rollup.',
        outcome:
          'Adopted the four-state taxonomy. Legacy labels were mapped once and the intake form now requires a state.',
        owner: 'Marco Silva',
        status: 'decided',
        confidence: 'medium',
        reviewDate: daysAhead(14),
        tags: ['product', 'taxonomy'],
        actions: [
          seedAction(
            'act_legacy_status_map',
            'Map legacy statuses onto the new taxonomy',
            'Marco Silva',
            daysAgo(16),
            true,
            daysAgo(26),
            daysAgo(19),
          ),
          seedAction(
            'act_intake_copy',
            'Update intake form copy for deferred decisions',
            'Marco Silva',
            daysAhead(3),
            false,
            daysAgo(11),
          ),
        ],
        createdAt: daysAgo(28),
        updatedAt: thisMonth(9),
      },
      {
        id: 'dec_dark_mode',
        title: 'Ship dark mode in the dashboard',
        question: 'Is a dark theme worth the design tokens work before the Q4 release?',
        context:
          'A third of beta users work late shifts; contrast complaints cluster around the review queue table.',
        outcome: 'Deferred until the token audit lands; revisit after the accessibility pass.',
        owner: 'Ana Petrova',
        status: 'deferred',
        confidence: 'low',
        reviewDate: daysAgo(6),
        tags: ['design', 'ui'],
        actions: [
          seedAction(
            'act_contrast_audit',
            'Audit color contrast tokens',
            'Ana Petrova',
            daysAgo(30),
            true,
            daysAgo(45),
            daysAgo(33),
          ),
          seedAction(
            'act_theme_toggle',
            'Prototype a theme toggle in the Lit shell',
            'Ana Petrova',
            daysAgo(2),
            false,
            daysAgo(31),
          ),
        ],
        createdAt: daysAgo(47),
        updatedAt: daysAgo(14),
      },
      {
        id: 'dec_local_first_sync',
        title: 'Ship local-first sync before cloud accounts',
        question:
          'Should the next milestone make the register usable offline, or add team accounts first?',
        context:
          'Field research shows teams editing decisions on planes and in client basements with no signal.',
        outcome: '',
        owner: 'Jo Chen',
        status: 'proposed',
        confidence: 'medium',
        reviewDate: daysAhead(21),
        tags: ['product', 'offline'],
        actions: [
          seedAction(
            'act_design_partners',
            'Interview five design partners about offline sync',
            'Jo Chen',
            daysAhead(10),
            false,
            daysAgo(8),
          ),
        ],
        createdAt: daysAgo(9),
        updatedAt: daysAgo(9),
      },
      {
        id: 'dec_hapi_vs_fastify',
        title: 'Keep Hapi for the ledger API instead of moving to Fastify',
        question: 'Is the plugin ecosystem strong enough to justify staying on Hapi 21?',
        context:
          'A performance scare during load testing prompted a framework review for the API tier.',
        outcome:
          'Stayed on Hapi. The slowdown was a missing index, and the plugin model keeps static serving plus API in one process.',
        owner: 'Priya Raman',
        status: 'archived',
        confidence: 'high',
        reviewDate: null,
        tags: ['engineering', 'framework'],
        actions: [
          seedAction(
            'act_fastify_spike',
            'Spike Fastify plugin parity for auth and static files',
            'Priya Raman',
            daysAgo(100),
            true,
            daysAgo(138),
            daysAgo(110),
          ),
        ],
        createdAt: daysAgo(140),
        updatedAt: daysAgo(96),
      },
    ];

    const events: ActivityItem[] = [];
    const pushEvent = (
      type: ActivityType,
      decision: Decision,
      createdAt: string,
      message: string,
      actionId?: string,
    ): void => {
      events.push(
        buildActivityItem({
          type,
          decision,
          message,
          createdAt,
          ...(actionId === undefined ? {} : { actionId }),
        }),
      );
    };

    for (const decision of decisions) {
      this.decisions.set(decision.id, decision);
      pushEvent(
        'decision-created',
        decision,
        decision.createdAt,
        `Decision created: ${decision.title}`,
      );

      for (const action of decision.actions) {
        pushEvent(
          'action-added',
          decision,
          action.createdAt,
          `Action added: ${action.label}`,
          action.id,
        );

        const finishedAt = completedAt.get(action.id);
        if (action.completed && finishedAt !== undefined) {
          pushEvent(
            'action-completed',
            decision,
            finishedAt,
            `Action completed: ${action.label}`,
            action.id,
          );
        }
      }
    }

    const byId = (id: string): Decision => {
      const decision = this.decisions.get(id);
      if (decision === undefined) {
        throw new Error(`Seed decision "${id}" is missing`);
      }

      return decision;
    };

    pushEvent(
      'status-changed',
      byId('dec_status_taxonomy'),
      thisMonth(9),
      'Status changed from proposed to decided',
    );
    pushEvent(
      'decision-updated',
      byId('dec_event_sourcing'),
      thisMonth(3),
      'Decision updated: Adopt append-only event log for ledger writes',
    );
    pushEvent(
      'status-changed',
      byId('dec_dark_mode'),
      daysAgo(14),
      'Status changed from decided to deferred',
    );
    pushEvent(
      'decision-updated',
      byId('dec_hapi_vs_fastify'),
      daysAgo(96),
      'Decision updated: Keep Hapi for the ledger API instead of moving to Fastify',
    );

    events.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    this.activity = events;
  }
}
