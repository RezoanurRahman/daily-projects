import { describe, expect, it } from 'vitest';
import { LedgerStore } from '../server/store.js';
import type { Decision, DecisionStatus, Overview } from '../shared/types.js';

const DECISION_STATUSES: readonly DecisionStatus[] = [
  'proposed',
  'decided',
  'deferred',
  'archived',
];

const isIsoTimestamp = (value: unknown): boolean =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

const idsOf = (decisions: readonly Decision[]): string[] =>
  decisions.map((decision) => decision.id).sort();

const firstOrThrow = <T>(items: readonly T[], message: string): T => {
  const [first] = items;
  if (first === undefined) {
    throw new Error(message);
  }
  return first;
};

const countOpenActions = (decisions: readonly Decision[]): number =>
  decisions.reduce(
    (count, decision) => count + decision.actions.filter((action) => !action.completed).length,
    0,
  );

describe('LedgerStore seeded data', () => {
  it('seeds at least four distinct, well-formed decisions', () => {
    const decisions = new LedgerStore().list();

    expect(decisions.length).toBeGreaterThanOrEqual(4);
    expect(new Set(decisions.map((decision) => decision.id)).size).toBe(decisions.length);

    for (const decision of decisions) {
      expect(decision.id.length).toBeGreaterThan(0);
      expect(decision.title.trim().length).toBeGreaterThan(0);
      expect(DECISION_STATUSES).toContain(decision.status);
      expect(Array.isArray(decision.tags)).toBe(true);
      expect(Array.isArray(decision.actions)).toBe(true);
      expect(isIsoTimestamp(decision.createdAt)).toBe(true);
      expect(isIsoTimestamp(decision.updatedAt)).toBe(true);
    }
  });

  it('seeds follow-up actions, including completed work', () => {
    const actions = new LedgerStore().list().flatMap((decision) => decision.actions);

    expect(actions.length).toBeGreaterThan(0);
    expect(actions.some((action) => action.completed)).toBe(true);
  });

  it('exposes a non-empty activity feed tied to the seeded decisions', () => {
    const store = new LedgerStore();
    const decisionIds = new Set(store.list().map((decision) => decision.id));
    const activity = store.getActivity();

    expect(activity.length).toBeGreaterThan(0);

    for (const item of activity) {
      expect(item.id.length).toBeGreaterThan(0);
      expect(isIsoTimestamp(item.createdAt)).toBe(true);
      expect(decisionIds.has(item.decisionId)).toBe(true);
    }
  });
});

describe('LedgerStore.list filters', () => {
  it('filters decisions by status', () => {
    const store = new LedgerStore();
    const all = store.list();
    const sample = firstOrThrow(all, 'expected seeded decisions');
    const expected = all.filter((decision) => decision.status === sample.status);

    const filtered = store.list({ status: sample.status });

    expect(filtered.length).toBeGreaterThan(0);
    expect(idsOf(filtered)).toEqual(idsOf(expected));
    expect(filtered.every((decision) => decision.status === sample.status)).toBe(true);
  });

  it('matches the query filter case-insensitively and excludes non-matches', () => {
    const store = new LedgerStore();
    const byTitleLength = [...store.list()].sort(
      (left, right) => right.title.length - left.title.length,
    );
    const sample = firstOrThrow(byTitleLength, 'expected seeded decisions');
    const term = firstOrThrow(
      sample.title.split(/[^a-zA-Z0-9]+/).filter((word) => word.length >= 4),
      'expected a usable word in the longest seeded title',
    );

    const lower = store.list({ query: term.toLowerCase() });
    const upper = store.list({ query: term.toUpperCase() });

    expect(lower.map((decision) => decision.id)).toContain(sample.id);
    expect(idsOf(lower)).toEqual(idsOf(upper));
    expect(store.list({ query: 'no-such-decision-anywhere' })).toEqual([]);
  });

  it('matches the tag filter case-insensitively and excludes non-matches', () => {
    const store = new LedgerStore();
    const tagged = store.list().filter((decision) => decision.tags.length > 0);
    const sample = firstOrThrow(tagged, 'expected at least one tagged decision');
    const tag = firstOrThrow(sample.tags, 'expected the tagged decision to have a tag');
    const otherCase = tag === tag.toLowerCase() ? tag.toUpperCase() : tag.toLowerCase();

    const matches = store.list({ tag: otherCase });

    expect(matches.map((decision) => decision.id)).toContain(sample.id);
    expect(
      matches.every((decision) =>
        decision.tags.some((candidate) => candidate.toLowerCase() === tag.toLowerCase()),
      ),
    ).toBe(true);
    expect(store.list({ tag: 'no-such-tag-anywhere' })).toEqual([]);
  });
});

describe('LedgerStore.overview', () => {
  it('reports counts that are internally consistent with the decision list', () => {
    const store = new LedgerStore();
    const decisions = store.list();
    const overview: Overview = store.overview();
    const breakdownTotal = Object.values(overview.statusBreakdown).reduce(
      (count, value) => count + value,
      0,
    );

    expect(overview.total).toBe(decisions.length);
    expect(breakdownTotal).toBe(overview.total);
    expect(overview.active).toBe(
      decisions.filter((decision) => decision.status !== 'archived').length,
    );
    expect(overview.openActions).toBe(
      countOpenActions(decisions.filter((decision) => decision.status !== 'archived')),
    );
    expect(overview.dueForReview).toBeGreaterThanOrEqual(0);
    expect(overview.dueForReview).toBeLessThanOrEqual(overview.active);
    expect(overview.decidedThisMonth).toBeGreaterThanOrEqual(0);
    expect(overview.decidedThisMonth).toBeLessThanOrEqual(overview.statusBreakdown.decided);

    for (const decision of decisions) {
      expect(overview.statusBreakdown[decision.status]).toBeGreaterThan(0);
    }
  });
});

describe('LedgerStore.create', () => {
  it('trims input, applies defaults and records activity', () => {
    const store = new LedgerStore();
    const decisionsBefore = store.list().length;
    const activityBefore = store.getActivity(100).length;

    const created = store.create({
      title: '  Adopt trunk-based development  ',
      owner: '  Ada Lovelace  ',
      question: '  How do we reduce merge conflicts?  ',
      tags: ['  Delivery  ', 'delivery', 'Workflow'],
    });

    expect(created.id.length).toBeGreaterThan(0);
    expect(created.title).toBe('Adopt trunk-based development');
    expect(created.owner).toBe('Ada Lovelace');
    expect(created.question).toBe('How do we reduce merge conflicts?');
    expect(created.status).toBe('proposed');
    expect(created.confidence).toBe('medium');
    expect(created.actions).toEqual([]);
    expect(
      created.tags.every((candidate) => candidate.length > 0 && candidate === candidate.trim()),
    ).toBe(true);
    expect(created.tags.filter((candidate) => candidate.toLowerCase() === 'delivery')).toHaveLength(
      1,
    );
    expect(isIsoTimestamp(created.createdAt)).toBe(true);
    expect(isIsoTimestamp(created.updatedAt)).toBe(true);

    expect(store.list().length).toBe(decisionsBefore + 1);
    expect(store.get(created.id).title).toBe(created.title);

    const activityAfter = store.getActivity(100);
    const entry = activityAfter.find((item) => item.decisionId === created.id);

    expect(activityAfter.length).toBeGreaterThan(activityBefore);
    expect(entry?.type).toBe('decision-created');
    expect(entry !== undefined && isIsoTimestamp(entry.createdAt)).toBe(true);
  });

  it('rejects a decision with a blank title', () => {
    const store = new LedgerStore();

    expect(() => store.create({ title: '   ', owner: 'Ada Lovelace' })).toThrow(/title/i);
  });
});

describe('LedgerStore.update', () => {
  it('changes fields and records activity without touching the other values', () => {
    const store = new LedgerStore();
    const target = firstOrThrow(
      store.list().filter((decision) => decision.status !== 'archived'),
      'expected a non-archived seeded decision',
    );
    const activityBefore = store.getActivity(100).length;

    const updated = store.update(target.id, {
      status: 'decided',
      outcome: '  Ship the pilot to two teams  ',
    });

    expect(updated.id).toBe(target.id);
    expect(updated.status).toBe('decided');
    expect(updated.outcome).toBe('Ship the pilot to two teams');
    expect(updated.title).toBe(target.title);
    expect(isIsoTimestamp(updated.updatedAt)).toBe(true);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(target.updatedAt));
    expect(store.get(target.id).status).toBe('decided');

    const activityAfter = store.getActivity(100);

    expect(activityAfter.length).toBeGreaterThan(activityBefore);
    expect(
      activityAfter.some(
        (item) => item.decisionId === target.id && item.type === 'decision-updated',
      ),
    ).toBe(true);
  });
});

describe('LedgerStore actions', () => {
  it('adds an open action and reflects it in the overview', () => {
    const store = new LedgerStore();
    const target = firstOrThrow(
      store.list().filter((decision) => decision.status !== 'archived'),
      'expected a non-archived seeded decision',
    );
    const openBefore = store.overview().openActions;

    const action = store.addAction(target.id, {
      label: '  Draft the rollout plan  ',
      assignee: '  Grace Hopper  ',
    });

    expect(action.id.length).toBeGreaterThan(0);
    expect(action.label).toBe('Draft the rollout plan');
    expect(action.assignee).toBe('Grace Hopper');
    expect(action.completed).toBe(false);
    expect(isIsoTimestamp(action.createdAt)).toBe(true);
    expect(store.overview().openActions).toBe(openBefore + 1);
    expect(store.get(target.id).actions.some((item) => item.id === action.id)).toBe(true);
  });

  it('toggles completion, updating the overview and the activity feed', () => {
    const store = new LedgerStore();
    const target = firstOrThrow(
      store.list().filter((decision) => decision.status !== 'archived'),
      'expected a non-archived seeded decision',
    );
    const action = store.addAction(target.id, { label: 'Write the migration guide' });
    const openWithAction = store.overview().openActions;

    const completed = store.updateAction(target.id, action.id, { completed: true });

    expect(completed.completed).toBe(true);
    expect(store.overview().openActions).toBe(openWithAction - 1);
    expect(
      store
        .getActivity(100)
        .some((item) => item.decisionId === target.id && item.type === 'action-completed'),
    ).toBe(true);

    const reopened = store.updateAction(target.id, action.id, { completed: false });

    expect(reopened.completed).toBe(false);
    expect(store.overview().openActions).toBe(openWithAction);
  });
});

describe('LedgerStore missing records', () => {
  const missingDecisionId = 'decision-that-does-not-exist';
  const missingActionId = 'action-that-does-not-exist';

  it('throws an error naming the missing decision', () => {
    const store = new LedgerStore();

    expect(() => store.get(missingDecisionId)).toThrow(missingDecisionId);
    expect(() => store.update(missingDecisionId, { status: 'decided' })).toThrow(missingDecisionId);
    expect(() => store.addAction(missingDecisionId, { label: 'Follow up' })).toThrow(
      missingDecisionId,
    );
    expect(() => store.remove(missingDecisionId)).toThrow(missingDecisionId);
  });

  it('throws an error naming the missing action', () => {
    const store = new LedgerStore();
    const target = firstOrThrow(
      store.list().filter((decision) => decision.status !== 'archived'),
      'expected a non-archived seeded decision',
    );

    expect(() => store.updateAction(target.id, missingActionId, { completed: true })).toThrow(
      missingActionId,
    );
  });
});
