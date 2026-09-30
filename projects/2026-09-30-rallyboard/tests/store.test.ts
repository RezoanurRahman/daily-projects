import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { DashboardResponse, EventDetail, MatchView } from '../src/shared/types';
import { createRequestHandler, resolveStaticPath, type RequestHandler } from '../server/index';
import {
  RallyboardStore,
  StoreError,
  computeDashboardMetrics,
  createSeedData,
} from '../server/store';

function expectStoreError(run: () => unknown, status: number, details?: string): StoreError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    const storeError = error as StoreError;
    expect(storeError.status).toBe(status);
    if (details !== undefined) {
      expect(storeError.details).toBe(details);
    }
    return storeError;
  }
  throw new Error(`Expected the store to fail with status ${status}.`);
}

/* ---------------------------------- seeds --------------------------------- */

describe('seeded board', () => {
  it('ships an active event, a finished event, and an upcoming draft', () => {
    const store = new RallyboardStore();
    const statuses = store.listEvents().map((event) => event.status);
    expect(statuses).toContain('active');
    expect(statuses).toContain('complete');
    expect(statuses).toContain('draft');
    expect(store.listEvents().length).toBeGreaterThanOrEqual(2);
  });

  it('seeds enough participants, matches, and activity for a busy board', () => {
    const store = new RallyboardStore();
    const { participants, matches, events, activity } = createSeedData();

    expect(participants.length).toBeGreaterThanOrEqual(8);
    expect(matches.length).toBeGreaterThanOrEqual(8);
    expect(activity.length).toBeGreaterThanOrEqual(8);
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(matches.filter((match) => match.status === 'live')).toHaveLength(1);
    expect(matches.filter((match) => match.status === 'scheduled').length).toBeGreaterThan(1);
    expect(matches.filter((match) => match.status === 'complete').length).toBeGreaterThan(1);
    expect(new Set(matches.map((match) => match.round)).size).toBeGreaterThan(1);
    expect(store.getActivity().length).toBeGreaterThan(0);
  });

  it('produces identical state for two independently seeded stores', () => {
    const first = new RallyboardStore();
    const second = new RallyboardStore();
    expect(first.getDashboard()).toEqual(second.getDashboard());
  });

  it('stays deterministic after the same mutation sequence', () => {
    const first = new RallyboardStore();
    const second = new RallyboardStore();
    for (const store of [first, second]) {
      const event = store.createEvent({
        name: 'Harbourfront Doubles Cup',
        date: '2026-11-14',
        venue: 'Harbourfront Sports Centre',
        format: 'Double elimination',
      });
      store.addParticipant(event.id, { name: 'Jamie Laurent', seed: 1 });
      store.updateMatch('mat-riverside-r2m1', {
        status: 'complete',
        scoreA: 21,
        scoreB: 19,
        winnerId: 'par-riverside-01',
      });
    }
    expect(first.getDashboard()).toEqual(second.getDashboard());
  });

  it('derives the dashboard metrics from the seeded matches', () => {
    const store = new RallyboardStore();
    const dashboard = store.getDashboard();

    expect(dashboard.metrics).toEqual({
      activeEvents: 1,
      scheduledMatches: 2,
      liveMatches: 1,
      completionRate: 10 / 13,
      checkedInCount: 10,
      participantCount: 16,
    });
    expect(dashboard.metrics.completionRate).toBeGreaterThan(0.5);
    expect(dashboard.metrics.completionRate).toBeLessThan(1);
  });

  it('derives metrics purely from the entities it is handed', () => {
    const { events, participants, matches } = createSeedData();
    expect(computeDashboardMetrics(events, participants, matches)).toEqual(
      computeDashboardMetrics(events, participants, matches),
    );
    expect(computeDashboardMetrics([], [], [])).toEqual({
      activeEvents: 0,
      scheduledMatches: 0,
      liveMatches: 0,
      completionRate: 0,
      checkedInCount: 0,
      participantCount: 0,
    });
  });

  it('lists active event matches first and enriches them with players', () => {
    const store = new RallyboardStore();
    const matches = store.listMatchViews();
    const firstEvent = matches[0]?.eventId;

    expect(firstEvent).toBe('evt-riverside-open');
    expect(matches[0]?.status).toBe('live');
    expect(matches[0]?.playerA?.name).toBe('Maya Okafor');
    expect(matches[0]?.playerB?.name).toBe('Priya Raman');
    expect(matches[0]?.eventName).toBe('Riverside Autumn Open');
    expect(
      matches.every((match) => match.eventId === firstEvent || match.eventName.length > 0),
    ).toBe(true);
  });

  it('scopes event detail to one event in bracket order', () => {
    const store = new RallyboardStore();
    const detail = store.getEventDetail('evt-riverside-open');
    expect(detail).toBeDefined();
    const eventDetail = detail as EventDetail;
    const rounds = eventDetail.matches.map((match) => match.round);

    expect(eventDetail.event.name).toBe('Riverside Autumn Open');
    expect(eventDetail.participants).toHaveLength(8);
    expect(eventDetail.matches).toHaveLength(7);
    expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
    expect(eventDetail.activity.length).toBeGreaterThan(0);
    expect(eventDetail.activity.every((item) => typeof item.message === 'string')).toBe(true);
    expect(store.getEventDetail('evt-nope')).toBeUndefined();
  });
});

/* ------------------------------ event creation ----------------------------- */

describe('createEvent', () => {
  it('creates a draft event, trims its fields, and records activity', () => {
    const store = new RallyboardStore();
    const before = store.getActivity().length;

    const created = store.createEvent({
      name: '  Harbourfront Doubles Cup  ',
      date: '2026-11-14',
      venue: '  Harbourfront Sports Centre  ',
      format: ' Double elimination ',
    });

    expect(created.id).toMatch(/^evt-/);
    expect(created.name).toBe('Harbourfront Doubles Cup');
    expect(created.venue).toBe('Harbourfront Sports Centre');
    expect(created.format).toBe('Double elimination');
    expect(created.status).toBe('draft');
    expect(created.participantCount).toBe(0);
    expect(created.matchCount).toBe(0);
    expect(created.accent).toBe('blue');
    expect(store.getEvent(created.id)).toEqual(created);
    expect(store.getActivity().length).toBe(before + 1);
    expect(store.getActivity()[0]?.message).toContain('Harbourfront Doubles Cup');
  });

  it('rejects blank required fields with a field detail', () => {
    const store = new RallyboardStore();
    const error = expectStoreError(
      () => store.createEvent({ name: '   ', date: '2026-11-14', venue: 'Hall', format: 'Swiss' }),
      400,
      'name',
    );
    expect(error.message).toBe('Event name is required.');
    expectStoreError(
      () => store.createEvent({ name: 'Cup', date: '', venue: 'Hall', format: 'Swiss' }),
      400,
      'date',
    );
    expectStoreError(
      () => store.createEvent({ name: 'Cup', date: '2026-11-14', venue: '', format: 'Swiss' }),
      400,
      'venue',
    );
    expectStoreError(
      () => store.createEvent({ name: 'Cup', date: '2026-11-14', venue: 'Hall', format: '' }),
      400,
      'format',
    );
  });

  it('rejects malformed dates and non-object bodies', () => {
    const store = new RallyboardStore();
    expectStoreError(
      () => store.createEvent({ name: 'Cup', date: '2026-02-31', venue: 'Hall', format: 'Swiss' }),
      400,
      'date',
    );
    expectStoreError(
      () =>
        store.createEvent({ name: 'Cup', date: 'next Saturday', venue: 'Hall', format: 'Swiss' }),
      400,
      'date',
    );
    expectStoreError(() => store.createEvent(null), 400);
    expectStoreError(() => store.createEvent('Cup'), 400);
    expectStoreError(() => store.createEvent([]), 400);
  });
});

/* ----------------------------- participant flow ---------------------------- */

describe('addParticipant', () => {
  it('registers a participant and advances the event counts', () => {
    const store = new RallyboardStore();
    const event = store.createEvent({
      name: 'Harbourfront Doubles Cup',
      date: '2026-11-14',
      venue: 'Harbourfront Sports Centre',
      format: 'Double elimination',
    });
    const before = store.getActivity().length;

    const participant = store.addParticipant(event.id, {
      name: '  Jamie Laurent  ',
      seed: 3,
      checkedIn: true,
    });

    expect(participant.id).toMatch(/^par-/);
    expect(participant.name).toBe('Jamie Laurent');
    expect(participant.seed).toBe(3);
    expect(participant.checkedIn).toBe(true);
    expect(participant.eventId).toBe(event.id);
    expect(store.getEvent(event.id)?.participantCount).toBe(1);
    expect(store.listParticipants(event.id)).toHaveLength(1);
    expect(store.getActivity().length).toBe(before + 1);
  });

  it('defaults an unseeded participant to awaiting check-in', () => {
    const store = new RallyboardStore();
    const participant = store.addParticipant('evt-riverside-open', { name: 'Ari Gomez' });
    expect(participant.seed).toBeNull();
    expect(participant.checkedIn).toBe(false);
  });

  it('rejects unknown events, blank names, and bad seeds', () => {
    const store = new RallyboardStore();
    expectStoreError(() => store.addParticipant('evt-missing', { name: 'Ari Gomez' }), 404);
    expectStoreError(
      () => store.addParticipant('evt-riverside-open', { name: '   ' }),
      400,
      'name',
    );
    expectStoreError(
      () => store.addParticipant('evt-riverside-open', { name: 'Ari Gomez', seed: 0 }),
      400,
      'seed',
    );
    expectStoreError(
      () => store.addParticipant('evt-riverside-open', { name: 'Ari Gomez', checkedIn: 'yes' }),
      400,
      'checkedIn',
    );
  });
});

/* ------------------------------ match creation ----------------------------- */

describe('createMatch', () => {
  it('schedules an open match and advances the event counts', () => {
    const store = new RallyboardStore();
    const match = store.createMatch('evt-riverside-open', {
      round: 3,
      label: 'Final',
      court: 'Court 1',
      scheduledAt: '2026-09-30T13:30:00.000Z',
      playerAId: 'par-riverside-01',
      playerBId: 'par-riverside-02',
    });

    expect(match.id).toMatch(/^mat-/);
    expect(match.status).toBe('scheduled');
    expect(match.scoreA).toBeNull();
    expect(match.scoreB).toBeNull();
    expect(match.winnerId).toBeNull();
    expect(store.getEvent('evt-riverside-open')?.matchCount).toBe(8);
  });

  it('rejects participants who belong to another event', () => {
    const store = new RallyboardStore();
    expectStoreError(
      () =>
        store.createMatch('evt-riverside-open', {
          round: 1,
          label: 'Exhibition',
          court: 'Court 1',
          scheduledAt: '2026-09-30T15:00:00.000Z',
          playerAId: 'par-riverside-01',
          playerBId: 'par-cedar-01',
        }),
      400,
      'playerBId',
    );
  });

  it('rejects unknown events, bad rounds, duplicate players, and bad times', () => {
    const base = {
      round: 1,
      label: 'Exhibition',
      court: 'Court 1',
      scheduledAt: '2026-09-30T15:00:00.000Z',
      playerAId: null,
      playerBId: null,
    };
    const store = new RallyboardStore();
    expectStoreError(() => store.createMatch('evt-missing', base), 404);
    expectStoreError(
      () => store.createMatch('evt-riverside-open', { ...base, round: 0 }),
      400,
      'round',
    );
    expectStoreError(
      () =>
        store.createMatch('evt-riverside-open', {
          ...base,
          playerAId: 'par-riverside-01',
          playerBId: 'par-riverside-01',
        }),
      400,
      'playerBId',
    );
    expectStoreError(
      () => store.createMatch('evt-riverside-open', { ...base, scheduledAt: 'soon' }),
      400,
      'scheduledAt',
    );
    expectStoreError(
      () => store.createMatch('evt-riverside-open', { ...base, label: '  ' }),
      400,
      'label',
    );
  });
});

/* ------------------------------ match updates ------------------------------ */

describe('updateMatch', () => {
  it('keeps recorded scores when a match goes live', () => {
    const store = new RallyboardStore();
    const match = store.updateMatch('mat-riverside-r2m1', { status: 'live' });

    expect(match.status).toBe('live');
    expect(match.scoreA).toBe(18);
    expect(match.scoreB).toBe(16);
    expect(match.winnerId).toBeNull();
    expect(match.playerA?.name).toBe('Maya Okafor');
  });

  it('records a completed result and advances the event progress', () => {
    const store = new RallyboardStore();
    const before = store.getEvent('evt-riverside-open');
    const beforeRate = store.getDashboard().metrics.completionRate;

    const updated = store.updateMatch('mat-riverside-r2m2', {
      status: 'complete',
      scoreA: 21,
      scoreB: 15,
      winnerId: 'par-riverside-03',
    });

    expect(updated.status).toBe('complete');
    expect(updated.scoreA).toBe(21);
    expect(updated.scoreB).toBe(15);
    expect(updated.winnerId).toBe('par-riverside-03');
    expect(updated.playerA?.id).toBe('par-riverside-03');

    const after = store.getEvent('evt-riverside-open');
    expect(after?.completedMatchCount).toBe((before?.completedMatchCount ?? 0) + 1);
    expect(store.getDashboard().metrics.completionRate).toBeGreaterThan(beforeRate);
  });

  it('requires a winner when a completed match has two players', () => {
    const store = new RallyboardStore();
    expectStoreError(
      () => store.updateMatch('mat-riverside-r2m2', { status: 'complete' }),
      400,
      'winnerId',
    );
  });

  it('accepts a completed result that only names the winner', () => {
    const store = new RallyboardStore();
    const updated = store.updateMatch('mat-riverside-r2m2', {
      status: 'complete',
      winnerId: 'par-riverside-05',
    });
    expect(updated.status).toBe('complete');
    expect(updated.winnerId).toBe('par-riverside-05');
  });

  it('rejects negative or fractional scores and unsupported statuses', () => {
    const store = new RallyboardStore();
    expectStoreError(() => store.updateMatch('mat-riverside-r2m1', { scoreA: -1 }), 400, 'scoreA');
    expectStoreError(() => store.updateMatch('mat-riverside-r2m1', { scoreB: 4.5 }), 400, 'scoreB');
    expectStoreError(
      () => store.updateMatch('mat-riverside-r2m1', { scoreA: '21' as unknown as number }),
      400,
      'scoreA',
    );
    expectStoreError(
      () => store.updateMatch('mat-riverside-r2m1', { status: 'paused' as never }),
      400,
      'status',
    );
    expectStoreError(
      () => store.updateMatch('mat-riverside-r2m2', { winnerId: 'par-cedar-01' }),
      400,
      'winnerId',
    );
    expectStoreError(() => store.updateMatch('mat-missing', { status: 'live' }), 404);
  });

  it('clears a stale winner when a match returns to the schedule', () => {
    const store = new RallyboardStore();
    const updated = store.updateMatch('mat-riverside-r1m1', { status: 'scheduled' });
    expect(updated.status).toBe('scheduled');
    expect(updated.winnerId).toBeNull();
    expect(store.getEvent('evt-riverside-open')?.completedMatchCount).toBe(3);
  });
});

/* ------------------------------- http handler ------------------------------ */

interface FakeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

async function callHandler(
  handler: RequestHandler,
  method: string,
  path: string,
  body?: unknown,
  rawBody?: string,
): Promise<FakeResponse> {
  const payload = rawBody ?? (body === undefined ? '' : JSON.stringify(body));
  const req = Readable.from(payload.length > 0 ? [payload] : []) as unknown as IncomingMessage;
  req.method = method;
  req.url = path;
  req.headers = { 'content-type': 'application/json' };

  const headers: Record<string, string> = {};
  const chunks: string[] = [];
  let status = 0;

  const res = {
    writeHead(nextStatus: number, nextHeaders?: Record<string, string | number>) {
      status = nextStatus;
      for (const [name, value] of Object.entries(nextHeaders ?? {})) {
        headers[name.toLowerCase()] = String(value);
      }
      return this;
    },
    end(chunk?: string | Buffer) {
      if (typeof chunk === 'string') {
        chunks.push(chunk);
      }
      return this;
    },
  } as unknown as ServerResponse;

  await handler(req, res);
  return { status, headers, body: chunks.join('') };
}

function testHandler(): RequestHandler {
  return createRequestHandler(new RallyboardStore(), {
    distDir: join(process.cwd(), 'tests', '.missing-dist'),
  });
}

describe('HTTP handler', () => {
  it('answers the health probe', async () => {
    const response = await callHandler(testHandler(), 'GET', '/api/health');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(JSON.parse(response.body)).toEqual({ status: 'ok', service: 'rallyboard' });
  });

  it('serves the dashboard with metrics, matches, and activity', async () => {
    const response = await callHandler(testHandler(), 'GET', '/api/dashboard');
    const payload = JSON.parse(response.body) as DashboardResponse;
    expect(response.status).toBe(200);
    expect(payload.events.length).toBeGreaterThanOrEqual(2);
    expect(payload.matches.length).toBeGreaterThanOrEqual(8);
    expect(payload.activity.length).toBeGreaterThan(0);
    expect(payload.metrics.liveMatches).toBe(1);
  });

  it('creates an event and rejects blank input', async () => {
    const created = await callHandler(testHandler(), 'POST', '/api/events', {
      name: 'Harbourfront Doubles Cup',
      date: '2026-11-14',
      venue: 'Harbourfront Sports Centre',
      format: 'Double elimination',
    });
    expect(created.status).toBe(201);
    expect(JSON.parse(created.body)).toMatchObject({ name: 'Harbourfront Doubles Cup' });

    const invalid = await callHandler(testHandler(), 'POST', '/api/events', {
      name: '   ',
      date: '',
      venue: '',
      format: '',
    });
    expect(invalid.status).toBe(400);
    expect(JSON.parse(invalid.body)).toMatchObject({ error: expect.any(String) });
  });

  it('returns 404 for unknown resources and bad JSON', async () => {
    const handler = testHandler();
    expect((await callHandler(handler, 'GET', '/api/events/evt-nope')).status).toBe(404);
    expect((await callHandler(handler, 'GET', '/api/nope')).status).toBe(404);

    const badJson = await callHandler(handler, 'POST', '/api/events', undefined, '{not json');
    expect(badJson.status).toBe(400);
    expect(JSON.parse(badJson.body)).toMatchObject({ error: expect.any(String) });

    const emptyBody = await callHandler(handler, 'POST', '/api/events', undefined, '');
    expect(emptyBody.status).toBe(400);
  });

  it('supports CORS preflight and keeps JSON responses CORS-friendly', async () => {
    const preflight = await callHandler(testHandler(), 'OPTIONS', '/api/events');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('*');

    const health = await callHandler(testHandler(), 'GET', '/api/health');
    expect(health.headers['access-control-allow-origin']).toBe('*');
  });

  it('explains a missing frontend build instead of crashing', async () => {
    const response = await callHandler(testHandler(), 'GET', '/');
    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('npm run build');
  });
});

describe('resolveStaticPath', () => {
  it('resolves asset paths inside the dist directory', () => {
    const distDir = resolve('/srv/rallyboard/dist');
    expect(resolveStaticPath(distDir, '/assets/app-123.js')).toBe(
      resolve(distDir, 'assets', 'app-123.js'),
    );
    expect(resolveStaticPath(distDir, '/assets/nested/app.css')).toBe(
      resolve(distDir, 'assets', 'nested', 'app.css'),
    );
  });

  it('refuses traversal, encoded traversal, and null bytes', () => {
    const distDir = resolve('/srv/rallyboard/dist');
    expect(resolveStaticPath(distDir, '/../package.json')).toBeNull();
    expect(resolveStaticPath(distDir, '/assets/%2e%2e/%2e%2e/package.json')).toBeNull();
    expect(resolveStaticPath(distDir, '/assets/%00.js')).toBeNull();
    expect(resolveStaticPath(distDir, '/assets/%E0%A4%A')).toBeNull();
    expect(resolveStaticPath(distDir, '/')).toBeNull();
  });
});

/* --------------------------------- metadata -------------------------------- */

describe('seed metadata', () => {
  it('uses fixed 2026 dates, stable ids, and palette accents', () => {
    const { events, participants, matches } = createSeedData();
    expect(events.every((event) => event.date.startsWith('2026-'))).toBe(true);
    expect(participants.every((participant) => participant.id.startsWith('par-'))).toBe(true);
    expect(matches.every((match) => match.id.startsWith('mat-'))).toBe(true);
    expect(new Set(events.map((event) => event.accent)).size).toBeGreaterThan(1);
    expect(events.map((event) => event.id)).toEqual([
      'evt-riverside-open',
      'evt-cedar-jam',
      'evt-lakeside-trials',
    ]);
  });

  it('returns copies so callers cannot mutate stored state', () => {
    const store = new RallyboardStore();
    const event = store.getEvent('evt-riverside-open');
    const originalName = event?.name;
    if (event) {
      event.name = 'Tampered';
    }
    expect(store.getEvent('evt-riverside-open')?.name).toBe(originalName);

    const view = store.getMatchView('mat-riverside-r2m1') as MatchView;
    view.scoreA = 99;
    expect(store.getMatchView('mat-riverside-r2m1')?.scoreA).toBe(18);
  });
});
