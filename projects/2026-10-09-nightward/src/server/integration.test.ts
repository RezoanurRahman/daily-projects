/**
 * Nightward HTTP integration tests.
 *
 * Every case drives the real Express app with supertest: `createApp` is built
 * on its own isolated `:memory:` database (or a throwaway file for the
 * persistence case), so the suite never touches the user database at
 * `.tmp/nightward.sqlite`. The cases cover validation envelopes, CRUD, the
 * schedule conflict rules, the status machines, empty filters, dashboard and
 * analytics, the activity feed, CSV export, restart persistence and the SPA
 * fallback.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { createDatabase, type NightwardDatabase } from './db.js';

const SESSION_START = '2031-04-03T20:00:00.000Z';
const SESSION_END = '2031-04-03T23:00:00.000Z';

const CSV_HEADER =
  'record,id,session_id,title,name,member,site,kind,status,priority,starts_at,ends_at,planned_start,planned_end,observed_at,notes';

const openDatabases: NightwardDatabase[] = [];
const tempDirectories: string[] = [];

function openDatabase(filename: string, seed = false): NightwardDatabase {
  const database = createDatabase(filename, { seed });
  openDatabases.push(database);
  return database;
}

function testApp(seed = false): { app: Express; database: NightwardDatabase } {
  const database = openDatabase(':memory:', seed);
  return { app: createApp(database), database };
}

function tempDirectory(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close();
  }
  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory !== undefined) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});

// ------------------------------------------------------------------- types

interface SessionBody {
  id: number;
  title: string;
  site: string;
  startsAt: string;
  endsAt: string;
  status: string;
  notes: string;
  targetCount: number;
  observedCount: number;
  completionPercent: number;
}

interface TargetBody {
  id: number;
  name: string;
  kind: string;
  magnitude: number | null;
  bestSeason: string;
  notes: string;
}

interface MemberBody {
  id: number;
  name: string;
  callsign: string;
  role: string;
  active: boolean;
}

interface AssignmentBody {
  id: number;
  sessionId: number;
  targetId: number;
  memberId: number;
  plannedStart: string;
  plannedEnd: string;
  priority: number;
  status: string;
  observationNotes: string;
  seeingRating: number | null;
  observedAt: string | null;
  targetName: string;
  memberName: string;
}

interface ActivityBody {
  id: number;
  entityType: string;
  entityId: number;
  action: string;
  message: string;
  createdAt: string;
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, string> };
}

// --------------------------------------------------------------- shortcuts

async function createSession(
  app: Express,
  overrides: Record<string, unknown> = {},
): Promise<SessionBody> {
  const response = await request(app)
    .post('/api/sessions')
    .send({
      title: 'Messier marathon',
      site: 'Ridge field',
      startsAt: SESSION_START,
      endsAt: SESSION_END,
      ...overrides,
    });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as { session: SessionBody }).session;
}

async function createTarget(
  app: Express,
  overrides: Record<string, unknown> = {},
): Promise<TargetBody> {
  const response = await request(app)
    .post('/api/targets')
    .send({ name: 'M13 Hercules Cluster', kind: 'cluster', ...overrides });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as { target: TargetBody }).target;
}

async function createMember(
  app: Express,
  overrides: Record<string, unknown> = {},
): Promise<MemberBody> {
  const response = await request(app)
    .post('/api/members')
    .send({ name: 'Ava Marsh', role: 'observer', ...overrides });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as { member: MemberBody }).member;
}

async function createAssignment(
  app: Express,
  sessionId: number,
  overrides: Record<string, unknown> = {},
): Promise<AssignmentBody> {
  const response = await request(app)
    .post(`/api/sessions/${sessionId}/assignments`)
    .send({
      targetId: 1,
      memberId: 1,
      plannedStart: '2031-04-03T20:30:00.000Z',
      plannedEnd: '2031-04-03T21:30:00.000Z',
      ...overrides,
    });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return (response.body as { assignment: AssignmentBody }).assignment;
}

async function plannerFixtures(app: Express): Promise<{
  session: SessionBody;
  target: TargetBody;
  member: MemberBody;
}> {
  const session = await createSession(app);
  const target = await createTarget(app);
  const member = await createMember(app, { callsign: 'AVA', role: 'lead' });
  return { session, target, member };
}

function errorOf(response: { body: unknown }): ErrorBody['error'] {
  return (response.body as ErrorBody).error;
}

// -------------------------------------------------------------------- tests

describe('health and API fallbacks', () => {
  it('answers the health probe with the storage backend and no-store caching', async () => {
    const { app } = testApp();
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', storage: 'sqlite' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('never lets an unknown API path fall through to HTML', async () => {
    const { app } = testApp();

    const get = await request(app).get('/api/does-not-exist');
    expect(get.status).toBe(404);
    expect(get.headers['content-type']).toContain('application/json');
    expect(errorOf(get).code).toBe('NOT_FOUND');

    const post = await request(app).post('/api/does-not-exist').send({ any: 'thing' });
    expect(post.status).toBe(404);
    expect(errorOf(post).code).toBe('NOT_FOUND');
  });

  it('renders unexpected failures as a 500 envelope without stack traces', async () => {
    const { app, database } = testApp();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      database.close();
      const response = await request(app).get('/api/dashboard');
      expect(response.status).toBe(500);
      expect(errorOf(response).code).toBe('INTERNAL_ERROR');
      expect(errorOf(response).message).toBe('Nightward could not complete that request.');
      expect(response.body.error).not.toHaveProperty('stack');
    } finally {
      logged.mockRestore();
    }
  });

  it('returns 400 instead of 500 for a malformed JSON body', async () => {
    const { app } = testApp();
    const response = await request(app)
      .post('/api/sessions')
      .set('Content-Type', 'application/json')
      .send('{"title": ');

    expect(response.status).toBe(400);
    expect(errorOf(response).code).toBe('VALIDATION_ERROR');
  });
});

describe('sessions and the session status machine', () => {
  it('creates, lists, reads, and updates a session', async () => {
    const { app } = testApp();

    const created = await createSession(app, { notes: 'Bring the 12 inch' });
    expect(created.title).toBe('Messier marathon');
    expect(created.status).toBe('planned');
    expect(created.notes).toBe('Bring the 12 inch');
    expect(created.targetCount).toBe(0);
    expect(created.completionPercent).toBe(0);

    const list = await request(app).get('/api/sessions');
    expect(list.status).toBe(200);
    expect(list.body.sessions).toHaveLength(1);
    expect(list.body.sessions[0].id).toBe(created.id);

    const detail = await request(app).get(`/api/sessions/${created.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.session.id).toBe(created.id);
    expect(detail.body.assignments).toEqual([]);
    expect(detail.body.activity[0].action).toBe('created');

    const patched = await request(app)
      .patch(`/api/sessions/${created.id}`)
      .send({ title: 'Messier marathon II', notes: 'Tripod checked' });
    expect(patched.status).toBe(200);
    expect(patched.body.session.title).toBe('Messier marathon II');
    expect(patched.body.session.notes).toBe('Tripod checked');
  });

  it('orders the list by start time and filters by status and search text', async () => {
    const { app } = testApp();
    await createSession(app, { title: 'Late night', startsAt: SESSION_START, endsAt: SESSION_END });
    await createSession(app, {
      title: 'Early evening',
      startsAt: '2031-04-01T18:00:00.000Z',
      endsAt: '2031-04-01T20:00:00.000Z',
    });

    const all = await request(app).get('/api/sessions');
    expect(all.body.sessions.map((session: SessionBody) => session.title)).toEqual([
      'Early evening',
      'Late night',
    ]);

    const filtered = await request(app).get('/api/sessions?status=planned&q=early');
    expect(filtered.status).toBe(200);
    expect(filtered.body.sessions).toHaveLength(1);
    expect(filtered.body.sessions[0].title).toBe('Early evening');

    const empty = await request(app).get('/api/sessions?status=planned&q=nothing-matches');
    expect(empty.status).toBe(200);
    expect(empty.body.sessions).toEqual([]);

    const anonymous = await request(app).get('/api/sessions?q=');
    expect(anonymous.status).toBe(200);
    expect(anonymous.body.sessions).toHaveLength(2);
  });

  it('rejects invalid create payloads with field details and stores nothing', async () => {
    const { app } = testApp();

    const cases: { body: Record<string, unknown>; field: string }[] = [
      { body: {}, field: 'title' },
      {
        body: { title: 'Ok', site: 'Ok', startsAt: 'not-a-date', endsAt: SESSION_END },
        field: 'startsAt',
      },
      {
        body: {
          title: 'Ok',
          site: 'Ok',
          startsAt: SESSION_END,
          endsAt: SESSION_START,
        },
        field: 'endsAt',
      },
      {
        body: {
          title: 'x'.repeat(101),
          site: 'Ok',
          startsAt: SESSION_START,
          endsAt: SESSION_END,
        },
        field: 'title',
      },
      {
        body: {
          title: 'Ok',
          site: 'Ok',
          startsAt: SESSION_START,
          endsAt: SESSION_END,
          notes: 'n'.repeat(2001),
        },
        field: 'notes',
      },
      {
        body: {
          title: 'Ok',
          site: 'Ok',
          startsAt: SESSION_START,
          endsAt: SESSION_END,
          unexpected: true,
        },
        field: 'unexpected',
      },
    ];

    for (const testCase of cases) {
      const response = await request(app).post('/api/sessions').send(testCase.body);
      expect(response.status, JSON.stringify(testCase.body)).toBe(400);
      expect(errorOf(response).code).toBe('VALIDATION_ERROR');
      expect(errorOf(response).details?.[testCase.field], testCase.field).toBeDefined();
    }

    const empty = await request(app).post('/api/sessions').send({});
    expect(empty.status).toBe(400);
    expect(errorOf(empty).details?.title).toBeDefined();
    expect(errorOf(empty).details?.site).toBeDefined();

    const none = await request(app).post('/api/sessions');
    expect(none.status).toBe(400);
    expect(errorOf(none).code).toBe('VALIDATION_ERROR');

    const list = await request(app).get('/api/sessions');
    expect(list.body.sessions).toEqual([]);
  });

  it('rejects malformed identifiers with 400 and unknown identifiers with 404', async () => {
    const { app } = testApp();

    const malformed = await request(app).get('/api/sessions/not-a-number');
    expect(malformed.status).toBe(400);
    expect(errorOf(malformed).code).toBe('VALIDATION_ERROR');
    expect(errorOf(malformed).details?.id).toBeDefined();

    const zero = await request(app).get('/api/sessions/0');
    expect(zero.status).toBe(400);

    const missing = await request(app).get('/api/sessions/424242');
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe('NOT_FOUND');
  });

  it('rejects empty patches, unknown fields, and edits to closed sessions', async () => {
    const { app } = testApp();
    const session = await createSession(app);

    const empty = await request(app).patch(`/api/sessions/${session.id}`).send({});
    expect(empty.status).toBe(400);
    expect(errorOf(empty).code).toBe('VALIDATION_ERROR');

    const unknown = await request(app)
      .patch(`/api/sessions/${session.id}`)
      .send({ status: 'completed' });
    expect(unknown.status).toBe(400);
    expect(errorOf(unknown).details?.status).toBe('Unknown field.');

    await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'cancelled' })
      .expect(200);

    const closed = await request(app)
      .patch(`/api/sessions/${session.id}`)
      .send({ title: 'Too late' });
    expect(closed.status).toBe(409);
    expect(errorOf(closed).code).toBe('CONFLICT');
  });

  it('refuses a session window edit that would leave assignments outside it', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    await createAssignment(app, session.id, { targetId: target.id, memberId: member.id });

    const shrinking = await request(app)
      .patch(`/api/sessions/${session.id}`)
      .send({ endsAt: '2031-04-03T21:00:00.000Z' });
    expect(shrinking.status).toBe(409);
    expect(errorOf(shrinking).code).toBe('CONFLICT');

    const badTimestamp = await request(app)
      .patch(`/api/sessions/${session.id}`)
      .send({ startsAt: 'last Tuesday' });
    expect(badTimestamp.status).toBe(400);
    expect(errorOf(badTimestamp).details?.startsAt).toBeDefined();
  });

  it('walks planned -> in_progress -> completed and refuses illegal transitions', async () => {
    const { app } = testApp();
    const session = await createSession(app);

    const skippedStep = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'completed' });
    expect(skippedStep.status).toBe(409);
    expect(errorOf(skippedStep).code).toBe('CONFLICT');

    const started = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'in_progress' });
    expect(started.status).toBe(200);
    expect(started.body.session.status).toBe('in_progress');

    const repeated = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'in_progress' });
    expect(repeated.status).toBe(409);

    const completed = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'completed' });
    expect(completed.status).toBe(200);
    expect(completed.body.session.status).toBe('completed');

    const reopen = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'in_progress' });
    expect(reopen.status).toBe(409);

    const unknownStatus = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'paused' });
    expect(unknownStatus.status).toBe(400);
    expect(errorOf(unknownStatus).code).toBe('VALIDATION_ERROR');

    const missing = await request(app)
      .post('/api/sessions/424242/status')
      .send({ status: 'in_progress' });
    expect(missing.status).toBe(404);
  });

  it('accepts the UI `active` alias for the in-progress state', async () => {
    const { app } = testApp();
    const session = await createSession(app);

    const started = await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'active' });

    expect(started.status).toBe(200);
    expect(started.body.session.status).toBe('in_progress');
  });

  it('rejects overlong and unknown session filters', async () => {
    const { app } = testApp();
    await createSession(app);

    const badStatus = await request(app).get('/api/sessions?status=paused');
    expect(badStatus.status).toBe(400);
    expect(errorOf(badStatus).code).toBe('VALIDATION_ERROR');
    expect(errorOf(badStatus).details?.status).toBeDefined();

    const longQuery = await request(app).get(`/api/sessions?q=${'x'.repeat(201)}`);
    expect(longQuery.status).toBe(400);
    expect(errorOf(longQuery).details?.q).toBeDefined();
  });
});

describe('target and member libraries', () => {
  it('creates targets and refuses duplicate names case-insensitively', async () => {
    const { app } = testApp();
    const target = await createTarget(app, {
      name: 'Andromeda Galaxy',
      kind: 'galaxy',
      magnitude: 3.4,
    });
    expect(target.kind).toBe('galaxy');
    expect(target.magnitude).toBe(3.4);

    const duplicate = await request(app)
      .post('/api/targets')
      .send({ name: 'andromeda galaxy', kind: 'galaxy' });
    expect(duplicate.status).toBe(409);
    expect(errorOf(duplicate).code).toBe('CONFLICT');
    expect(errorOf(duplicate).details?.name).toBeDefined();
  });

  it('validates target kinds, magnitudes, lengths, and bodies', async () => {
    const { app } = testApp();

    const unknownKind = await request(app)
      .post('/api/targets')
      .send({ name: 'Comet Nishimura', kind: 'comet' });
    expect(unknownKind.status).toBe(400);
    expect(errorOf(unknownKind).details?.kind).toBeDefined();

    const badMagnitude = await request(app)
      .post('/api/targets')
      .send({ name: 'Too bright', kind: 'planet', magnitude: 40 });
    expect(badMagnitude.status).toBe(400);
    expect(errorOf(badMagnitude).details?.magnitude).toBeDefined();

    const longName = await request(app)
      .post('/api/targets')
      .send({ name: 'n'.repeat(121), kind: 'nebula' });
    expect(longName.status).toBe(400);
    expect(errorOf(longName).details?.name).toBeDefined();

    const empty = await request(app).post('/api/targets').send({});
    expect(empty.status).toBe(400);
    expect(errorOf(empty).details?.name).toBeDefined();
    expect(errorOf(empty).details?.kind).toBeDefined();

    const noMagnitude = await createTarget(app, {
      name: 'Unmeasured faint fuzzy',
      kind: 'other',
      magnitude: null,
    });
    expect(noMagnitude.magnitude).toBeNull();
  });

  it('searches targets and returns an empty list when nothing matches', async () => {
    const { app } = testApp();
    await createTarget(app, { name: 'Orion Nebula', kind: 'nebula' });
    await createTarget(app, { name: 'Pleiades', kind: 'cluster' });

    const match = await request(app).get('/api/targets?q=orion');
    expect(match.status).toBe(200);
    expect(match.body.targets).toHaveLength(1);
    expect(match.body.targets[0].name).toBe('Orion Nebula');

    const empty = await request(app).get('/api/targets?q=zzz');
    expect(empty.status).toBe(200);
    expect(empty.body.targets).toEqual([]);

    const overlong = await request(app).get(`/api/targets?q=${'y'.repeat(201)}`);
    expect(overlong.status).toBe(400);
    expect(errorOf(overlong).details?.q).toBeDefined();
  });

  it('creates members, validates roles, and filters by active state and name', async () => {
    const { app } = testApp();
    const active = await createMember(app, { name: 'Ava Marsh', callsign: 'AVA', role: 'lead' });
    expect(active.role).toBe('lead');
    expect(active.active).toBe(true);
    await createMember(app, { name: 'Retired Rick', role: 'guest', active: false });

    const duplicate = await request(app).post('/api/members').send({ name: 'ava marsh' });
    expect(duplicate.status).toBe(409);
    expect(errorOf(duplicate).details?.name).toBeDefined();

    const badRole = await request(app).post('/api/members').send({ name: 'Nova', role: 'pilot' });
    expect(badRole.status).toBe(400);
    expect(errorOf(badRole).details?.role).toBeDefined();

    const actives = await request(app).get('/api/members?active=true');
    expect(actives.status).toBe(200);
    expect(actives.body.members.map((member: MemberBody) => member.name)).toEqual(['Ava Marsh']);

    const inactive = await request(app).get('/api/members?active=false');
    expect(inactive.body.members.map((member: MemberBody) => member.name)).toEqual([
      'Retired Rick',
    ]);

    const search = await request(app).get('/api/members?q=rick');
    expect(search.body.members.map((member: MemberBody) => member.name)).toEqual(['Retired Rick']);

    const nowhere = await request(app).get('/api/members?q=nobody');
    expect(nowhere.status).toBe(200);
    expect(nowhere.body.members).toEqual([]);

    const badActive = await request(app).get('/api/members?active=maybe');
    expect(badActive.status).toBe(400);
    expect(errorOf(badActive).details?.active).toBeDefined();
  });

  it('retires and reactivates a member through PATCH without losing history', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    await createAssignment(app, session.id, { targetId: target.id, memberId: member.id });

    const retired = await request(app).patch(`/api/members/${member.id}`).send({ active: false });
    expect(retired.status, JSON.stringify(retired.body)).toBe(200);
    expect(retired.body.member).toMatchObject({
      id: member.id,
      name: 'Ava Marsh',
      callsign: 'AVA',
      role: 'lead',
      active: false,
    });

    const inactive = await request(app).get('/api/members?active=false');
    expect(inactive.body.members.map((row: MemberBody) => row.id)).toEqual([member.id]);

    const detail = await request(app).get(`/api/sessions/${session.id}`);
    expect(detail.body.assignments).toHaveLength(1);
    expect(detail.body.assignments[0].memberName).toBe('Ava Marsh');

    const activity = await request(app).get('/api/activity?limit=10');
    expect(
      activity.body.activity.some(
        (entry: ActivityBody) =>
          entry.entityType === 'member' &&
          entry.entityId === member.id &&
          entry.action === 'updated' &&
          entry.message.toLowerCase().includes('inactive'),
      ),
    ).toBe(true);

    const repeat = await request(app).patch(`/api/members/${member.id}`).send({ active: false });
    expect(repeat.status).toBe(200);
    expect(repeat.body.member.active).toBe(false);

    const restored = await request(app).patch(`/api/members/${member.id}`).send({ active: true });
    expect(restored.status).toBe(200);
    expect(restored.body.member.active).toBe(true);
    const actives = await request(app).get('/api/members?active=true');
    expect(actives.body.members.map((row: MemberBody) => row.id)).toEqual([member.id]);
  });

  it('validates member patches, unknown fields, and unknown ids', async () => {
    const { app } = testApp();
    const member = await createMember(app);

    const empty = await request(app).patch(`/api/members/${member.id}`).send({});
    expect(empty.status).toBe(400);
    expect(errorOf(empty).code).toBe('VALIDATION_ERROR');
    expect(errorOf(empty).details?.active).toBeDefined();

    const stringBoolean = await request(app)
      .patch(`/api/members/${member.id}`)
      .send({ active: 'false' });
    expect(stringBoolean.status).toBe(400);
    expect(errorOf(stringBoolean).details?.active).toBeDefined();

    const unknownField = await request(app)
      .patch(`/api/members/${member.id}`)
      .send({ active: false, role: 'lead' });
    expect(unknownField.status).toBe(400);
    expect(errorOf(unknownField).details?.role).toBeDefined();

    const malformed = await request(app).patch('/api/members/abc').send({ active: false });
    expect(malformed.status).toBe(400);
    expect(errorOf(malformed).details?.id).toBeDefined();

    const missing = await request(app).patch('/api/members/9999').send({ active: false });
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe('NOT_FOUND');

    const untouched = await request(app).get('/api/members');
    expect(untouched.body.members).toHaveLength(1);
    expect(untouched.body.members[0].active).toBe(true);
  });
});

describe('assignment scheduling and observations', () => {
  it('queues a target for a member and returns the joined assignment', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);

    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
      priority: 3,
    });

    expect(assignment.sessionId).toBe(session.id);
    expect(assignment.targetName).toBe('M13 Hercules Cluster');
    expect(assignment.memberName).toBe('Ava Marsh');
    expect(assignment.status).toBe('queued');
    expect(assignment.priority).toBe(3);

    const detail = await request(app).get(`/api/sessions/${session.id}`);
    expect(detail.body.session.targetCount).toBe(1);
    expect(detail.body.assignments).toHaveLength(1);
  });

  it('accepts the UI priority vocabulary and rejects unknown priorities', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const other = await createTarget(app, { name: 'Saturn', kind: 'planet' });

    const high = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
      priority: 'high',
    });
    expect(high.priority).toBe(3);

    const medium = await createAssignment(app, session.id, {
      targetId: other.id,
      memberId: member.id,
      priority: 'medium',
      plannedStart: '2031-04-03T21:45:00.000Z',
      plannedEnd: '2031-04-03T22:30:00.000Z',
    });
    expect(medium.priority).toBe(2);

    const bad = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T20:00:00.000Z',
      plannedEnd: '2031-04-03T20:30:00.000Z',
      priority: 'urgent',
    });
    expect(bad.status).toBe(400);
    expect(errorOf(bad).details?.priority).toBeDefined();
  });

  it('refuses a duplicate target in the same session', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    await createAssignment(app, session.id, { targetId: target.id, memberId: member.id });

    const duplicate = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:45:00.000Z',
      plannedEnd: '2031-04-03T22:15:00.000Z',
    });

    expect(duplicate.status).toBe(409);
    expect(errorOf(duplicate).code).toBe('CONFLICT');
    expect(errorOf(duplicate).details?.targetId).toBeDefined();
  });

  it('refuses overlapping windows for one member but allows touching windows', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const second = await createTarget(app, { name: 'Albireo', kind: 'double_star' });

    await createAssignment(app, session.id, { targetId: target.id, memberId: member.id });

    const overlap = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: second.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:00:00.000Z',
      plannedEnd: '2031-04-03T22:00:00.000Z',
    });
    expect(overlap.status).toBe(409);
    expect(errorOf(overlap).details?.memberId).toBeDefined();

    const touching = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: second.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:30:00.000Z',
      plannedEnd: '2031-04-03T22:00:00.000Z',
    });
    expect(touching.status).toBe(201);
    expect(touching.body.assignment.status).toBe('queued');
  });

  it('rejects windows outside the session, inverted windows, and unknown references', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);

    const outsideStart = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T19:00:00.000Z',
      plannedEnd: '2031-04-03T20:30:00.000Z',
    });
    expect(outsideStart.status).toBe(400);
    expect(errorOf(outsideStart).code).toBe('VALIDATION_ERROR');
    expect(errorOf(outsideStart).details?.plannedStart).toBeDefined();

    const outsideEnd = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T22:30:00.000Z',
      plannedEnd: '2031-04-03T23:30:00.000Z',
    });
    expect(outsideEnd.status).toBe(400);
    expect(errorOf(outsideEnd).code).toBe('VALIDATION_ERROR');
    expect(errorOf(outsideEnd).message).toMatch(/inside the session window/i);

    const inverted = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:00:00.000Z',
      plannedEnd: '2031-04-03T21:00:00.000Z',
    });
    expect(inverted.status).toBe(400);
    expect(errorOf(inverted).details?.plannedEnd).toBeDefined();

    const malformedId = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: 'first',
      memberId: member.id,
      plannedStart: '2031-04-03T20:30:00.000Z',
      plannedEnd: '2031-04-03T21:00:00.000Z',
    });
    expect(malformedId.status).toBe(400);
    expect(errorOf(malformedId).details?.targetId).toBeDefined();

    const unknownTarget = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: 999,
      memberId: member.id,
      plannedStart: '2031-04-03T20:30:00.000Z',
      plannedEnd: '2031-04-03T21:00:00.000Z',
    });
    expect(unknownTarget.status).toBe(404);

    const unknownMember = await request(app).post(`/api/sessions/${session.id}/assignments`).send({
      targetId: target.id,
      memberId: 999,
      plannedStart: '2031-04-03T20:30:00.000Z',
      plannedEnd: '2031-04-03T21:00:00.000Z',
    });
    expect(unknownMember.status).toBe(404);

    const unknownSession = await request(app).post('/api/sessions/999/assignments').send({
      targetId: target.id,
      memberId: member.id,
      plannedStart: '2031-04-03T20:30:00.000Z',
      plannedEnd: '2031-04-03T21:00:00.000Z',
    });
    expect(unknownSession.status).toBe(404);
  });

  it('edits queued assignments and enforces the window and overlap rules again', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const second = await createTarget(app, { name: 'Albireo', kind: 'double_star' });
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });
    const other = await createAssignment(app, session.id, {
      targetId: second.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:45:00.000Z',
      plannedEnd: '2031-04-03T22:15:00.000Z',
    });

    const moved = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ plannedStart: '2031-04-03T20:15:00.000Z', plannedEnd: '2031-04-03T21:40:00.000Z' });
    expect(moved.status).toBe(200);
    expect(moved.body.assignment.plannedEnd).toBe('2031-04-03T21:40:00.000Z');

    const clash = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ plannedStart: '2031-04-03T21:50:00.000Z', plannedEnd: '2031-04-03T22:10:00.000Z' });
    expect(clash.status).toBe(409);
    expect(errorOf(clash).details?.memberId).toBeDefined();

    const outside = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ plannedStart: '2031-04-03T23:30:00.000Z', plannedEnd: '2031-04-03T23:45:00.000Z' });
    expect(outside.status).toBe(400);
    expect(errorOf(outside).details?.plannedStart).toBeDefined();

    const unknownTargetUpdate = await request(app)
      .patch(`/api/assignments/${other.id}`)
      .send({ status: 'observed', targetId: 999 });
    expect(unknownTargetUpdate.status).toBe(400);
    expect(errorOf(unknownTargetUpdate).details?.targetId).toBe('Unknown field.');
  });

  it('logs an observation through the canonical keys and the notes/rating aliases', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });

    const observed = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed', notes: 'Great seeing, split at 180x', rating: 4 });

    expect(observed.status).toBe(200);
    expect(observed.body.assignment.status).toBe('observed');
    expect(observed.body.assignment.observationNotes).toBe('Great seeing, split at 180x');
    expect(observed.body.assignment.seeingRating).toBe(4);
    expect(observed.body.assignment.observedAt).toBeTruthy();

    const detail = await request(app).get(`/api/sessions/${session.id}`);
    expect(detail.body.session.observedCount).toBe(1);
    expect(detail.body.session.completionPercent).toBe(100);
    expect(detail.body.activity.some((entry: ActivityBody) => entry.action === 'observed')).toBe(
      true,
    );

    const terminal = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ notes: 'One more look' });
    expect(terminal.status).toBe(409);
    expect(errorOf(terminal).code).toBe('CONFLICT');
  });

  it('records a supplied observedAt and rejects it outside an observed transition', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });

    const invalid = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed', observedAt: 'soon enough' });
    expect(invalid.status).toBe(400);
    expect(errorOf(invalid).code).toBe('VALIDATION_ERROR');
    expect(errorOf(invalid).details?.observedAt).toBeDefined();

    const premature = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ observedAt: '2031-04-03T21:00:00.000Z' });
    expect(premature.status).toBe(400);
    expect(errorOf(premature).code).toBe('VALIDATION_ERROR');
    expect(errorOf(premature).details?.observedAt).toBeDefined();

    const queued = await request(app).get(`/api/sessions/${session.id}`);
    expect(queued.body.assignments[0].status).toBe('queued');
    expect(queued.body.assignments[0].observedAt).toBeNull();

    const observed = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed', observedAt: '2031-04-03T21:12:45.000Z', seeingRating: 5 });
    expect(observed.status, JSON.stringify(observed.body)).toBe(200);
    expect(observed.body.assignment.status).toBe('observed');
    expect(observed.body.assignment.observedAt).toBe('2031-04-03T21:12:45.000Z');
    expect(observed.body.assignment.seeingRating).toBe(5);

    const activity = await request(app).get('/api/activity?limit=10');
    expect(activity.body.activity.some((entry: ActivityBody) => entry.action === 'observed')).toBe(
      true,
    );

    const terminal = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed', observedAt: '2031-04-03T21:30:00.000Z' });
    expect(terminal.status).toBe(409);
  });

  it('falls back to the transition time for a null observedAt and stores null when skipped', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const first = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });

    const observed = await request(app)
      .patch(`/api/assignments/${first.id}`)
      .send({ status: 'observed', observedAt: null });
    expect(observed.status, JSON.stringify(observed.body)).toBe(200);
    expect(observed.body.assignment.observedAt).toBeTruthy();
    expect(Number.isFinite(Date.parse(observed.body.assignment.observedAt))).toBe(true);

    const secondTarget = await createTarget(app, { name: 'M57 Ring Nebula', kind: 'nebula' });
    const second = await createAssignment(app, session.id, {
      targetId: secondTarget.id,
      memberId: member.id,
      plannedStart: '2031-04-03T21:30:00.000Z',
      plannedEnd: '2031-04-03T22:15:00.000Z',
    });
    const skipped = await request(app).patch(`/api/assignments/${second.id}`).send({
      status: 'skipped',
      observedAt: '2031-04-03T21:40:00.000Z',
      observationNotes: 'Clouds rolled in',
    });
    expect(skipped.status, JSON.stringify(skipped.body)).toBe(200);
    expect(skipped.body.assignment.status).toBe('skipped');
    expect(skipped.body.assignment.observedAt).toBeNull();
    expect(skipped.body.assignment.observationNotes).toBe('Clouds rolled in');
  });

  it('prefers canonical keys and validates alias values', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });

    const canonical = await request(app).patch(`/api/assignments/${assignment.id}`).send({
      observationNotes: 'canonical wins',
      notes: 'alias loses',
      seeingRating: 2,
      rating: 5,
    });
    expect(canonical.status).toBe(200);
    expect(canonical.body.assignment.observationNotes).toBe('canonical wins');
    expect(canonical.body.assignment.seeingRating).toBe(2);

    const badRating = await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ rating: 9 });
    expect(badRating.status).toBe(400);
    expect(errorOf(badRating).details?.seeingRating).toBeDefined();

    const empty = await request(app).patch(`/api/assignments/${assignment.id}`).send({});
    expect(empty.status).toBe(400);
    expect(errorOf(empty).code).toBe('VALIDATION_ERROR');
  });

  it('deletes only queued assignments and reports 404 for missing rows', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });

    const malformed = await request(app).delete('/api/assignments/abc');
    expect(malformed.status).toBe(400);

    const deleted = await request(app).delete(`/api/assignments/${assignment.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, id: assignment.id });

    const again = await request(app).delete(`/api/assignments/${assignment.id}`);
    expect(again.status).toBe(404);

    const observed = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });
    await request(app)
      .patch(`/api/assignments/${observed.id}`)
      .send({ status: 'skipped' })
      .expect(200);

    const refused = await request(app).delete(`/api/assignments/${observed.id}`);
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('CONFLICT');
  });
});

describe('dashboard and analytics', () => {
  it('computes dashboard metrics, breakdowns, and member load from persisted rows', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });
    await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed', rating: 5 })
      .expect(200);

    const dashboard = await request(app).get('/api/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers['cache-control']).toBe('no-store');
    expect(dashboard.body.metrics).toMatchObject({
      upcomingSessions: 1,
      activeTargets: 1,
      observationsLogged: 1,
      completionPercent: 100,
    });
    expect(dashboard.body.nextSession.id).toBe(session.id);
    expect(dashboard.body.upcomingSessions).toHaveLength(1);
    expect(dashboard.body.recentActivity[0].action).toBe('observed');
    expect(dashboard.body.typeBreakdown).toContainEqual({
      kind: 'cluster',
      planned: 1,
      observed: 1,
    });
    expect(dashboard.body.kindBreakdown).toContainEqual({
      kind: 'cluster',
      count: 1,
      planned: 1,
      observed: 1,
    });
    expect(dashboard.body.memberLoad[0]).toMatchObject({
      memberId: member.id,
      memberName: 'Ava Marsh',
      assignments: 1,
      observations: 1,
    });
    expect(dashboard.body.memberLoad[0].callsign).toBe('AVA');
  });

  it('reports a calm dashboard when the club has no data yet', async () => {
    const { app } = testApp();
    const dashboard = await request(app).get('/api/dashboard');

    expect(dashboard.status).toBe(200);
    expect(dashboard.body.metrics).toEqual({
      upcomingSessions: 0,
      activeTargets: 0,
      observationsLogged: 0,
      completionPercent: 0,
    });
    expect(dashboard.body.nextSession).toBeNull();
    expect(dashboard.body.upcomingSessions).toEqual([]);
    expect(dashboard.body.recentActivity).toEqual([]);
    expect(dashboard.body.typeBreakdown).toEqual([]);
    expect(dashboard.body.memberLoad).toEqual([]);
  });

  it('filters analytics by range and rejects inverted or malformed ranges', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });
    await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed' })
      .expect(200);
    await createSession(app, {
      title: 'Next month',
      startsAt: '2031-05-03T20:00:00.000Z',
      endsAt: '2031-05-03T23:00:00.000Z',
    });

    const unfiltered = await request(app).get('/api/analytics');
    expect(unfiltered.status, JSON.stringify(unfiltered.body)).toBe(200);
    expect(unfiltered.body.sessionsPlanned).toBe(2);

    const inRange = await request(app).get('/api/analytics?from=2031-04-01&to=2031-04-05');
    expect(inRange.status).toBe(200);
    expect(inRange.body).toMatchObject({
      from: '2031-04-01',
      to: '2031-04-05',
      sessionsPlanned: 1,
      sessionsCompleted: 0,
      targetsPlanned: 1,
      observationsLogged: 1,
      completionPercent: 100,
      observedMinutes: 60,
    });
    expect(inRange.body.byKind).toContainEqual({ kind: 'cluster', planned: 1, observed: 1 });
    expect(inRange.body.byMember).toContainEqual({
      memberId: member.id,
      memberName: 'Ava Marsh',
      plannedMinutes: 60,
      observedMinutes: 60,
    });

    const inverted = await request(app).get('/api/analytics?from=2031-05-01&to=2031-04-01');
    expect(inverted.status).toBe(400);
    expect(errorOf(inverted).code).toBe('VALIDATION_ERROR');
    expect(errorOf(inverted).details?.from).toBeDefined();

    const malformed = await request(app).get('/api/analytics?from=soon&to=later');
    expect(malformed.status).toBe(400);
    expect(errorOf(malformed).details?.from).toBeDefined();

    const emptyRange = await request(app).get('/api/analytics?from=2030-01-01&to=2030-01-02');
    expect(emptyRange.status).toBe(200);
    expect(emptyRange.body.sessionsPlanned).toBe(0);
    expect(emptyRange.body.targetsPlanned).toBe(0);
    expect(emptyRange.body.byKind).toEqual([]);
  });

  it('counts a completed night as completed analytics', async () => {
    const { app } = testApp();
    const session = await createSession(app);
    await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'in_progress' })
      .expect(200);
    await request(app)
      .post(`/api/sessions/${session.id}/status`)
      .send({ status: 'completed' })
      .expect(200);

    const analytics = await request(app).get('/api/analytics?from=2031-04-03&to=2031-04-03');
    expect(analytics.body.sessionsPlanned).toBe(1);
    expect(analytics.body.sessionsCompleted).toBe(1);
  });
});

describe('activity feed', () => {
  it('returns the newest entries first with a default limit of 20 and a hard cap', async () => {
    const { app } = testApp();
    for (let index = 1; index <= 25; index += 1) {
      await createTarget(app, { name: `Target ${index}`, kind: 'other' });
    }

    const page = await request(app).get('/api/activity');
    expect(page.status).toBe(200);
    expect(page.body.activity).toHaveLength(20);
    expect(page.body.activity[0].message).toContain('Target 25');

    const times = page.body.activity.map((entry: ActivityBody) => entry.createdAt);
    const sorted = [...times].sort().reverse();
    expect(times).toEqual(sorted);

    const limited = await request(app).get('/api/activity?limit=2');
    expect(limited.body.activity).toHaveLength(2);

    for (const bad of ['0', '-1', '201', 'many']) {
      const response = await request(app).get(`/api/activity?limit=${bad}`);
      expect(response.status, bad).toBe(400);
      expect(errorOf(response).code).toBe('VALIDATION_ERROR');
      expect(errorOf(response).details?.limit, bad).toBeDefined();
    }
  });
});

describe('CSV export', () => {
  it('serves one attachment with a header and a row per entity type', async () => {
    const { app } = testApp();
    const { session, target, member } = await plannerFixtures(app);
    const assignment = await createAssignment(app, session.id, {
      targetId: target.id,
      memberId: member.id,
    });
    await request(app)
      .patch(`/api/assignments/${assignment.id}`)
      .send({ status: 'observed' })
      .expect(200);

    const response = await request(app).get('/api/export.csv');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="nightward-export.csv"',
    );

    const lines = response.text.split('\r\n').filter((line) => line !== '');
    expect(lines[0]).toBe(CSV_HEADER);
    expect(lines).toHaveLength(5);
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      'record',
      'session',
      'target',
      'member',
      'assignment',
    ]);
    expect(response.text).toContain('Messier marathon');
    expect(response.text).toContain('M13 Hercules Cluster');
    expect(response.text).toContain('Ava Marsh');
    expect(lines.some((line) => line.startsWith('session,'))).toBe(true);
    expect(lines.some((line) => line.startsWith('target,'))).toBe(true);
    expect(lines.some((line) => line.startsWith('member,'))).toBe(true);
    expect(lines.some((line) => line.startsWith('assignment,'))).toBe(true);
  });
});

describe('persistence', () => {
  it('serves rows written before a restart from the same database file', async () => {
    const directory = tempDirectory('nightward-api-');
    const filename = path.join(directory, 'club.sqlite');

    const first = openDatabase(filename);
    const firstApp = createApp(first);
    const session = await createSession(firstApp, { title: 'Durable night' });
    const target = await createTarget(firstApp, { name: 'Durable target', kind: 'nebula' });
    const member = await createMember(firstApp, { name: 'Durable member' });
    await createAssignment(firstApp, session.id, { targetId: target.id, memberId: member.id });
    first.close();

    const second = openDatabase(filename);
    const secondApp = createApp(second);
    const list = await request(secondApp).get('/api/sessions');
    expect(list.status).toBe(200);
    expect(list.body.sessions).toHaveLength(1);
    expect(list.body.sessions[0].title).toBe('Durable night');

    const detail = await request(secondApp).get(`/api/sessions/${session.id}`);
    expect(detail.body.assignments).toHaveLength(1);
    expect(detail.body.assignments[0].targetName).toBe('Durable target');
    expect(detail.body.assignments[0].memberName).toBe('Durable member');
  });
});

describe('SPA fallback', () => {
  it('serves index.html for non-API GETs while keeping API 404s as JSON', async () => {
    const clientDir = tempDirectory('nightward-client-');
    fs.writeFileSync(
      path.join(clientDir, 'index.html'),
      '<!doctype html><html><body><div id="root">Nightward shell</div></body></html>',
      'utf8',
    );
    const database = openDatabase(':memory:');
    const app = createApp(database, { clientDir });

    const root = await request(app).get('/');
    expect(root.status).toBe(200);
    expect(root.headers['content-type']).toContain('text/html');
    expect(root.text).toContain('Nightward shell');

    const deepLink = await request(app).get('/sessions/42');
    expect(deepLink.status).toBe(200);
    expect(deepLink.text).toContain('Nightward shell');

    const missingApi = await request(app).get('/api/nothing-here');
    expect(missingApi.status).toBe(404);
    expect(missingApi.headers['content-type']).toContain('application/json');
    expect(errorOf(missingApi).code).toBe('NOT_FOUND');
  });
});
