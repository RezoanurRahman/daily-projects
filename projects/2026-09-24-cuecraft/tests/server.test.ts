import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { MemoryStore } from '../src/server/store.js';
import { CUE_KINDS, CUE_STATUSES, SHOW_STATUSES } from '../src/shared/types.js';
import type {
  ApiErrorResponse,
  CueResponse,
  DashboardResponse,
  HealthResponse,
  Show,
  ShowListResponse,
  ShowResponse,
  ShowSummary,
} from '../src/shared/types.js';

const SEEDED_SHOW_IDS: readonly string[] = [
  'show-neon-skyline',
  'show-solstice-live',
  'show-midnight-static',
  'show-lantern-gala',
  'show-winter-lights',
];

const SEEDED_SHOW_ORDER: readonly string[] = [
  'show-winter-lights',
  'show-neon-skyline',
  'show-solstice-live',
  'show-midnight-static',
  'show-lantern-gala',
];

function createTestApp(): Express {
  return createApp(new MemoryStore());
}

async function listShows(app: Express, status?: string): Promise<ShowSummary[]> {
  const response =
    status === undefined
      ? await request(app).get('/api/shows')
      : await request(app).get('/api/shows').query({ status });

  assert.equal(response.status, 200);
  return (response.body as ShowListResponse).shows;
}

async function getShow(app: Express, id: string): Promise<Show> {
  const response = await request(app).get(`/api/shows/${id}`);

  assert.equal(response.status, 200);
  return (response.body as ShowResponse).show;
}

function findShow(shows: ShowSummary[], id: string): ShowSummary {
  const show = shows.find((candidate) => candidate.id === id);
  assert.ok(show, `expected show ${id} to be present`);
  return show;
}

describe('health endpoint', () => {
  it('returns the exact status and service payload', async () => {
    const app = createTestApp();
    const response = await request(app).get('/api/health');

    assert.equal(response.status, 200);
    assert.match(String(response.headers['content-type']), /application\/json/);
    assert.deepEqual(response.body as HealthResponse, {
      status: 'ok',
      service: 'cuecraft',
    });
  });
});

describe('dashboard endpoint', () => {
  it('returns seeded stats, upcoming shows, and recent activity', async () => {
    const app = createTestApp();
    const response = await request(app).get('/api/dashboard');

    assert.equal(response.status, 200);
    const dashboard = response.body as DashboardResponse;
    assert.deepEqual(Object.keys(dashboard).sort(), ['recentActivity', 'stats', 'upcomingShows']);

    const shows = await listShows(app);
    const { stats, upcomingShows, recentActivity } = dashboard;

    assert.deepEqual(Object.keys(stats.showsByStatus).sort(), [...SHOW_STATUSES].sort());
    assert.equal(stats.totalShows, shows.length);
    assert.equal(stats.totalShows, SEEDED_SHOW_IDS.length);
    assert.equal(
      SHOW_STATUSES.reduce((total, status) => total + stats.showsByStatus[status], 0),
      stats.totalShows,
    );
    assert.equal(
      stats.totalCues,
      shows.reduce((total, show) => total + show.cueCount, 0),
    );
    assert.equal(
      stats.completedCues,
      shows.reduce((total, show) => total + show.completedCueCount, 0),
    );
    assert.equal(
      stats.totalRuntimeMinutes,
      shows.reduce((total, show) => total + show.runtimeMinutes, 0),
    );
    for (const value of [
      stats.totalShows,
      stats.draftShows,
      stats.readyShows,
      stats.liveShows,
      stats.archivedShows,
      stats.upcomingShows,
      stats.totalCues,
      stats.completedCues,
      stats.inProgressCues,
      stats.totalRuntimeMinutes,
      stats.averageCompletionPercent,
    ]) {
      assert.ok(
        Number.isInteger(value) && value >= 0,
        `expected a non-negative integer, received ${value}`,
      );
    }

    assert.deepEqual(
      upcomingShows.map((show) => show.id),
      shows.filter((show) => show.status !== 'archived').map((show) => show.id),
    );
    assert.equal(stats.upcomingShows, upcomingShows.length);
    assert.ok(upcomingShows.every((show) => show.status !== 'archived'));

    const neon = findShow(upcomingShows, 'show-neon-skyline');
    assert.equal(neon.status, 'ready');
    assert.equal(neon.cueCount, 5);
    assert.equal(neon.completedCueCount, 2);
    assert.equal(neon.runtimeMinutes, 155);
    assert.equal(neon.completionPercent, 40);

    assert.ok(recentActivity.length > 0);
    for (const activity of recentActivity) {
      assert.equal(typeof activity.id, 'string');
      assert.equal(typeof activity.action, 'string');
      assert.equal(typeof activity.detail, 'string');
      assert.equal(new Date(activity.createdAt).toISOString(), activity.createdAt);
    }
    assert.deepEqual(
      recentActivity.map((activity) => activity.createdAt),
      recentActivity
        .map((activity) => activity.createdAt)
        .sort()
        .reverse(),
    );
  });
});

describe('show listing', () => {
  it('returns seeded shows as ordered summaries', async () => {
    const app = createTestApp();
    const shows = await listShows(app);

    assert.deepEqual(
      shows.map((show) => show.id),
      SEEDED_SHOW_ORDER,
    );
    for (const show of shows) {
      assert.ok(SEEDED_SHOW_IDS.includes(show.id), `unexpected show ${show.id}`);
      assert.equal('cues' in show, false);
      assert.ok(SHOW_STATUSES.includes(show.status));
      assert.ok(Number.isInteger(show.cueCount) && show.cueCount >= 0);
      assert.ok(
        Number.isInteger(show.completedCueCount) && show.completedCueCount <= show.cueCount,
      );
      assert.ok(Number.isInteger(show.runtimeMinutes) && show.runtimeMinutes >= 0);
      assert.ok(show.completionPercent >= 0 && show.completionPercent <= 100);
    }

    const neonDetail = await getShow(app, 'show-neon-skyline');
    const neon = findShow(shows, 'show-neon-skyline');
    assert.equal(neon.cueCount, neonDetail.cues.length);
    assert.equal(
      neon.completedCueCount,
      neonDetail.cues.filter((cue) => cue.status === 'complete').length,
    );
    assert.equal(
      neon.runtimeMinutes,
      neonDetail.cues.reduce((total, cue) => total + cue.durationMinutes, 0),
    );
    assert.equal(
      neon.completionPercent,
      Math.round((neon.completedCueCount / neon.cueCount) * 100),
    );
  });

  it('filters by status and rejects unknown status values', async () => {
    const app = createTestApp();
    const all = await listShows(app, 'all');

    assert.deepEqual(
      (await listShows(app)).map((show) => show.id),
      all.map((show) => show.id),
    );

    let filteredTotal = 0;
    for (const status of SHOW_STATUSES) {
      const filtered = await listShows(app, status);
      assert.ok(filtered.length > 0, `expected seeded ${status} shows`);
      assert.ok(filtered.every((show) => show.status === status));
      filteredTotal += filtered.length;
    }
    assert.equal(filteredTotal, all.length);
    assert.deepEqual(
      (await listShows(app, 'ready')).map((show) => show.id),
      ['show-neon-skyline'],
    );

    const response = await request(app).get('/api/shows').query({ status: 'nope' });
    assert.equal(response.status, 400);
    const error = response.body as ApiErrorResponse;
    assert.equal(error.error, 'Validation failed');
    assert.ok(error.details?.join(' ').includes('"status"'));
  });
});

describe('show detail', () => {
  it('returns the show with its cues in running order', async () => {
    const app = createTestApp();
    const show = await getShow(app, 'show-neon-skyline');

    assert.equal(show.id, 'show-neon-skyline');
    assert.equal(show.status, 'ready');
    assert.equal(show.cues.length, 5);
    assert.deepEqual(
      show.cues.map((cue) => cue.position),
      [1, 2, 3, 4, 5],
    );
    for (const cue of show.cues) {
      assert.equal(typeof cue.id, 'string');
      assert.ok(cue.title.length > 0);
      assert.ok(CUE_KINDS.includes(cue.kind));
      assert.ok(CUE_STATUSES.includes(cue.status));
      assert.ok(Number.isInteger(cue.durationMinutes) && cue.durationMinutes >= 0);
    }

    const doors = show.cues.find((cue) => cue.id === 'cue-neon-doors');
    assert.ok(doors, 'expected the seeded doors cue');
    assert.equal(doors.position, 1);
    assert.equal(doors.kind, 'transition');
    assert.equal(doors.durationMinutes, 20);
    assert.equal(doors.status, 'complete');
  });

  it('returns 404 for an unknown show', async () => {
    const app = createTestApp();
    const response = await request(app).get('/api/shows/show-nope');

    assert.equal(response.status, 404);
    const error = response.body as ApiErrorResponse;
    assert.equal(error.error, 'Show not found');
    assert.ok(error.details?.length);
  });
});

describe('show creation', () => {
  it('rejects a payload with missing required fields', async () => {
    const app = createTestApp();
    const before = await listShows(app);

    const empty = await request(app).post('/api/shows').send({});
    assert.equal(empty.status, 400);
    const emptyError = empty.body as ApiErrorResponse;
    assert.equal(emptyError.error, 'Validation failed');
    const emptyDetails = emptyError.details?.join(' ') ?? '';
    for (const field of ['title', 'venue', 'showDate', 'doorsAt']) {
      assert.ok(emptyDetails.includes(`"${field}"`), `expected details to mention ${field}`);
    }

    const partial = await request(app).post('/api/shows').send({ title: 'Only a title' });
    assert.equal(partial.status, 400);
    const partialDetails = (partial.body as ApiErrorResponse).details?.join(' ') ?? '';
    for (const field of ['venue', 'showDate', 'doorsAt']) {
      assert.ok(partialDetails.includes(`"${field}"`), `expected details to mention ${field}`);
    }

    assert.equal((await listShows(app)).length, before.length);
  });

  it('creates a show with defaults and exposes it through the API', async () => {
    const app = createTestApp();
    const payload = {
      title: 'Cuecraft Test Night',
      venue: 'Test Hall',
      showDate: '2026-11-14',
      doorsAt: '19:15',
    };

    const response = await request(app).post('/api/shows').send(payload);
    assert.equal(response.status, 201);
    const { show } = response.body as ShowResponse;
    assert.ok(show.id.startsWith('show-'));
    assert.deepEqual(
      {
        title: show.title,
        venue: show.venue,
        showDate: show.showDate,
        doorsAt: show.doorsAt,
        status: show.status,
        note: show.note,
        cues: show.cues,
      },
      { ...payload, status: 'draft', note: '', cues: [] },
    );

    const summary = findShow(await listShows(app), show.id);
    assert.equal(summary.cueCount, 0);
    assert.equal(summary.completedCueCount, 0);
    assert.equal(summary.runtimeMinutes, 0);
    assert.equal(summary.completionPercent, 0);

    assert.deepEqual(await getShow(app, show.id), show);
  });

  it('rejects malformed status, date, and time values', async () => {
    const app = createTestApp();
    const before = await listShows(app);
    const valid = {
      title: 'Validation Night',
      venue: 'Test Hall',
      showDate: '2026-11-14',
      doorsAt: '19:15',
    };
    const cases: Array<[string, Record<string, unknown>]> = [
      ['status', { status: 'nope' }],
      ['showDate', { showDate: '14/11/2026' }],
      ['showDate', { showDate: '2026-02-30' }],
      ['doorsAt', { doorsAt: '24:30' }],
      ['doorsAt', { doorsAt: '7:15 PM' }],
    ];

    for (const [field, override] of cases) {
      const response = await request(app)
        .post('/api/shows')
        .send({ ...valid, ...override });
      assert.equal(response.status, 400, `expected 400 for ${field}`);
      const error = response.body as ApiErrorResponse;
      assert.equal(error.error, 'Validation failed');
      assert.ok(error.details?.join(' ').includes(`"${field}"`));
    }

    assert.equal((await listShows(app)).length, before.length);
  });
});

describe('cue creation', () => {
  it('adds a cue and grows the show runtime summary', async () => {
    const app = createTestApp();
    const before = findShow(await listShows(app), 'show-neon-skyline');
    const dashboardBefore = (await request(app).get('/api/dashboard')).body as DashboardResponse;

    const response = await request(app).post('/api/shows/show-neon-skyline/cues').send({
      title: 'Encore reprise',
      kind: 'music',
      durationMinutes: 12,
      owner: 'Priya Raman',
    });

    assert.equal(response.status, 201);
    const { cue } = response.body as CueResponse;
    assert.ok(cue.id.startsWith('cue-'));
    assert.equal(cue.status, 'queued');
    assert.equal(cue.position, before.cueCount + 1);

    const after = findShow(await listShows(app), 'show-neon-skyline');
    assert.equal(after.cueCount, before.cueCount + 1);
    assert.equal(after.runtimeMinutes, before.runtimeMinutes + 12);
    assert.equal(after.completedCueCount, before.completedCueCount);
    assert.equal(
      after.completionPercent,
      Math.round((before.completedCueCount / after.cueCount) * 100),
    );

    const dashboardAfter = (await request(app).get('/api/dashboard')).body as DashboardResponse;
    assert.equal(dashboardAfter.stats.totalCues, dashboardBefore.stats.totalCues + 1);
    assert.equal(
      dashboardAfter.stats.totalRuntimeMinutes,
      dashboardBefore.stats.totalRuntimeMinutes + 12,
    );

    const detail = await getShow(app, 'show-neon-skyline');
    assert.deepEqual(detail.cues[detail.cues.length - 1], cue);
  });

  it('rejects malformed cue fields', async () => {
    const app = createTestApp();
    const before = findShow(await listShows(app), 'show-midnight-static');
    const valid = { title: 'Encore', kind: 'music', durationMinutes: 12 };
    const cases: Array<[string, Record<string, unknown>]> = [
      ['title', { title: '   ' }],
      ['kind', { kind: 'dance' }],
      ['durationMinutes', { durationMinutes: -5 }],
      ['durationMinutes', { durationMinutes: 2.5 }],
      ['durationMinutes', { durationMinutes: 'twelve' }],
      ['status', { status: 'done' }],
    ];

    for (const [field, override] of cases) {
      const response = await request(app)
        .post('/api/shows/show-midnight-static/cues')
        .send({ ...valid, ...override });
      assert.equal(response.status, 400, `expected 400 for ${field}`);
      const error = response.body as ApiErrorResponse;
      assert.equal(error.error, 'Validation failed');
      assert.ok(error.details?.join(' ').includes(`"${field}"`));
    }

    assert.equal(findShow(await listShows(app), 'show-midnight-static').cueCount, before.cueCount);
  });

  it('returns 404 when the show does not exist', async () => {
    const app = createTestApp();
    const response = await request(app)
      .post('/api/shows/show-nope/cues')
      .send({ title: 'Orphan cue', kind: 'music', durationMinutes: 5 });

    assert.equal(response.status, 404);
    assert.equal((response.body as ApiErrorResponse).error, 'Show not found');
  });
});

describe('cue updates', () => {
  it('marks a cue complete and updates the show completion summary', async () => {
    const app = createTestApp();
    const created = (
      await request(app)
        .post('/api/shows/show-neon-skyline/cues')
        .send({ title: 'Encore reprise', kind: 'music', durationMinutes: 12 })
    ).body as CueResponse;
    const before = findShow(await listShows(app), 'show-neon-skyline');

    const response = await request(app)
      .patch(`/api/shows/show-neon-skyline/cues/${created.cue.id}`)
      .send({ status: 'complete' });

    assert.equal(response.status, 200);
    const { cue } = response.body as CueResponse;
    assert.equal(cue.id, created.cue.id);
    assert.equal(cue.status, 'complete');

    const after = findShow(await listShows(app), 'show-neon-skyline');
    assert.equal(after.cueCount, before.cueCount);
    assert.equal(after.runtimeMinutes, before.runtimeMinutes);
    assert.equal(after.completedCueCount, before.completedCueCount + 1);
    assert.equal(
      after.completionPercent,
      Math.round(((before.completedCueCount + 1) / before.cueCount) * 100),
    );
    assert.ok(after.completionPercent > before.completionPercent);

    const detail = await getShow(app, 'show-neon-skyline');
    assert.equal(detail.cues.find((candidate) => candidate.id === cue.id)?.status, 'complete');
  });

  it('rejects malformed cue updates', async () => {
    const app = createTestApp();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['status', { status: 'done' }],
      ['kind', { kind: 'dance' }],
      ['durationMinutes', { durationMinutes: -1 }],
      ['durationMinutes', { durationMinutes: 1.5 }],
      ['position', { position: -2 }],
    ];

    for (const [field, override] of cases) {
      const response = await request(app)
        .patch('/api/shows/show-neon-skyline/cues/cue-neon-headline')
        .send(override);
      assert.equal(response.status, 400, `expected 400 for ${field}`);
      const error = response.body as ApiErrorResponse;
      assert.equal(error.error, 'Validation failed');
      assert.ok(error.details?.join(' ').includes(`"${field}"`));
    }

    const empty = await request(app)
      .patch('/api/shows/show-neon-skyline/cues/cue-neon-headline')
      .send({});
    assert.equal(empty.status, 400);
    assert.equal((empty.body as ApiErrorResponse).error, 'Validation failed');
  });

  it('returns 404 for an unknown cue or show', async () => {
    const app = createTestApp();

    const missingCue = await request(app)
      .patch('/api/shows/show-neon-skyline/cues/cue-nope')
      .send({ status: 'complete' });
    assert.equal(missingCue.status, 404);
    assert.equal((missingCue.body as ApiErrorResponse).error, 'Cue not found');

    const missingShow = await request(app)
      .patch('/api/shows/show-nope/cues/cue-nope')
      .send({ status: 'complete' });
    assert.equal(missingShow.status, 404);
    assert.equal((missingShow.body as ApiErrorResponse).error, 'Show not found');
  });
});

describe('show updates', () => {
  it('updates the status across detail, list, and dashboard views', async () => {
    const app = createTestApp();
    const before = (await request(app).get('/api/dashboard')).body as DashboardResponse;
    assert.equal(findShow(before.upcomingShows, 'show-neon-skyline').status, 'ready');

    const response = await request(app)
      .patch('/api/shows/show-neon-skyline')
      .send({ status: 'live' });
    assert.equal(response.status, 200);
    const { show } = response.body as ShowResponse;
    assert.equal(show.id, 'show-neon-skyline');
    assert.equal(show.status, 'live');

    assert.equal((await getShow(app, 'show-neon-skyline')).status, 'live');
    assert.ok(
      (await listShows(app, 'live')).some((candidate) => candidate.id === 'show-neon-skyline'),
    );

    const after = (await request(app).get('/api/dashboard')).body as DashboardResponse;
    assert.equal(after.stats.liveShows, before.stats.liveShows + 1);
    assert.equal(after.stats.readyShows, before.stats.readyShows - 1);
  });

  it('rejects malformed show updates', async () => {
    const app = createTestApp();
    const cases: Array<[string, Record<string, unknown>]> = [
      ['status', { status: 'nope' }],
      ['showDate', { showDate: '10/10/2026' }],
      ['doorsAt', { doorsAt: '9am' }],
    ];

    for (const [field, override] of cases) {
      const response = await request(app).patch('/api/shows/show-neon-skyline').send(override);
      assert.equal(response.status, 400, `expected 400 for ${field}`);
      const error = response.body as ApiErrorResponse;
      assert.equal(error.error, 'Validation failed');
      assert.ok(error.details?.join(' ').includes(`"${field}"`));
    }

    const empty = await request(app).patch('/api/shows/show-neon-skyline').send({});
    assert.equal(empty.status, 400);
    assert.equal((empty.body as ApiErrorResponse).error, 'Validation failed');
  });

  it('returns 404 for an unknown show', async () => {
    const app = createTestApp();
    const response = await request(app).patch('/api/shows/show-nope').send({ status: 'ready' });

    assert.equal(response.status, 404);
    assert.equal((response.body as ApiErrorResponse).error, 'Show not found');
  });
});

describe('show deletion', () => {
  it('deletes a created show and confirms it is gone', async () => {
    const app = createTestApp();
    const created = (
      await request(app).post('/api/shows').send({
        title: 'Delete Me',
        venue: 'Nowhere Hall',
        showDate: '2026-12-01',
        doorsAt: '20:00',
      })
    ).body as ShowResponse;

    const response = await request(app).delete(`/api/shows/${created.show.id}`);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { ok: true });

    assert.equal((await request(app).get(`/api/shows/${created.show.id}`)).status, 404);
    assert.ok(!(await listShows(app)).some((show) => show.id === created.show.id));

    const again = await request(app).delete(`/api/shows/${created.show.id}`);
    assert.equal(again.status, 404);
  });
});

describe('MemoryStore unit behaviour', () => {
  it('starts empty when seeding is disabled', () => {
    const store = new MemoryStore({ seed: false });

    assert.deepEqual(store.listShows(), []);
    assert.equal(store.getShow('show-neon-skyline'), undefined);
    assert.deepEqual(store.listActivities(), []);

    const dashboard = store.dashboard();
    assert.equal(dashboard.stats.totalShows, 0);
    assert.equal(dashboard.stats.totalCues, 0);
    assert.equal(dashboard.stats.averageCompletionPercent, 0);
    assert.deepEqual(dashboard.upcomingShows, []);
    assert.deepEqual(dashboard.recentActivity, []);
  });

  it('summarizes a created show and its cues', () => {
    const store = new MemoryStore({ seed: false });
    const show = store.createShow({
      title: 'Unit Night',
      venue: 'Unit Hall',
      showDate: '2026-11-01',
      doorsAt: '18:00',
    });
    const cue = store.createCue(show.id, {
      title: 'Doors',
      kind: 'transition',
      durationMinutes: 15,
    });
    assert.ok(cue);

    const [summary] = store.listShows();
    assert.equal(summary.id, show.id);
    assert.equal(summary.cueCount, 1);
    assert.equal(summary.runtimeMinutes, 15);
    assert.equal(summary.completionPercent, 0);

    const updated = store.updateCue(show.id, cue.id, { status: 'complete' });
    assert.equal(updated?.status, 'complete');
    assert.equal(store.listShows()[0].completionPercent, 100);
  });
});
