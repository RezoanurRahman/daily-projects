import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Member, Session } from '../../shared/contracts';
import {
  addAssignment,
  createSession,
  updateAssignment,
  updateMember,
  updateSessionStatus,
} from '../api';
import { ApiError } from '../errors';

interface CapturedRequest {
  url: string;
  method: string;
  body: unknown;
  headers: Headers;
}

/** Stubs `fetch` and records every request so tests can assert on the exact wire payload. */
function captureFetch(payload: unknown, status = 200): CapturedRequest[] {
  const calls: CapturedRequest[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const bodyText = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: bodyText === undefined ? undefined : (JSON.parse(bodyText) as unknown),
      headers: new Headers(init?.headers),
    });
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const member: Member = {
  id: 7,
  name: 'Ava Chen',
  callsign: 'AVA',
  role: 'observer',
  active: true,
  createdAt: '2026-10-01T00:00:00.000Z',
};

const session: Session = {
  id: 4,
  title: 'Perseid watch',
  site: 'Ridge',
  startsAt: '2026-10-17T21:00:00.000Z',
  endsAt: '2026-10-18T01:00:00.000Z',
  status: 'planned',
  notes: '',
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  targetCount: 0,
  observedCount: 0,
  completionPercent: 0,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('session payloads', () => {
  it('sends the shared in_progress status to the status endpoint', async () => {
    const calls = captureFetch({ session: { ...session, status: 'in_progress' } });
    const updated = await updateSessionStatus(4, 'in_progress');

    expect(updated.status).toBe('in_progress');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/sessions/4/status');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual({ status: 'in_progress' });
    expect(calls[0]?.headers.get('Content-Type')).toBe('application/json');
  });

  it('creates sessions with the strict session body', async () => {
    const calls = captureFetch({ session }, 201);
    await createSession({
      title: 'Perseid watch',
      site: 'Ridge',
      startsAt: '2026-10-17T21:00:00.000Z',
      endsAt: '2026-10-18T01:00:00.000Z',
      notes: '',
    });
    expect(calls[0]?.url).toBe('/api/sessions');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual({
      title: 'Perseid watch',
      site: 'Ridge',
      startsAt: '2026-10-17T21:00:00.000Z',
      endsAt: '2026-10-18T01:00:00.000Z',
      notes: '',
    });
  });
});

describe('assignment payloads', () => {
  it('creates assignments with numeric priorities only', async () => {
    const calls = captureFetch({ assignment: { id: 9 } }, 201);
    await addAssignment(4, {
      targetId: 7,
      memberId: 3,
      plannedStart: '2026-10-17T21:00:00.000Z',
      plannedEnd: '2026-10-17T21:45:00.000Z',
      priority: 3,
    });

    expect(calls[0]?.url).toBe('/api/sessions/4/assignments');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual({
      targetId: 7,
      memberId: 3,
      plannedStart: '2026-10-17T21:00:00.000Z',
      plannedEnd: '2026-10-17T21:45:00.000Z',
      priority: 3,
    });
    expect(JSON.stringify(calls[0]?.body)).not.toMatch(/"high"|"medium"|"low"/);
  });

  it('patches observations with the canonical observationNotes/seeingRating keys', async () => {
    const calls = captureFetch({ assignment: { id: 9 } });
    await updateAssignment(9, {
      status: 'observed',
      observationNotes: 'Steady seeing; split M13 clearly.',
      seeingRating: 4,
    });

    expect(calls[0]?.url).toBe('/api/assignments/9');
    expect(calls[0]?.method).toBe('PATCH');
    expect(calls[0]?.body).toEqual({
      status: 'observed',
      observationNotes: 'Steady seeing; split M13 clearly.',
      seeingRating: 4,
    });
    expect(JSON.stringify(calls[0]?.body)).not.toMatch(/"(notes|rating)"/);
  });

  it('keeps an explicit null seeing rating', async () => {
    const calls = captureFetch({ assignment: { id: 9 } });
    await updateAssignment(9, { observationNotes: '', seeingRating: null });
    expect(calls[0]?.body).toEqual({ observationNotes: '', seeingRating: null });
  });
});

describe('member retirement payloads', () => {
  it('patches a member with the exact active flag and returns the updated member', async () => {
    const calls = captureFetch({ member: { ...member, active: false } });
    const updated = await updateMember(7, false);

    expect(updated).toEqual({ ...member, active: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/members/7');
    expect(calls[0]?.method).toBe('PATCH');
    expect(calls[0]?.body).toEqual({ active: false });
    expect(Object.keys(calls[0]?.body as object)).toEqual(['active']);
    expect(calls[0]?.headers.get('Content-Type')).toBe('application/json');
  });

  it('restores a retired member with { active: true }', async () => {
    const calls = captureFetch({ member: { ...member, active: true } });
    const updated = await updateMember(7, true);

    expect(updated.active).toBe(true);
    expect(updated.name).toBe('Ava Chen');
    expect(calls[0]?.url).toBe('/api/members/7');
    expect(calls[0]?.method).toBe('PATCH');
    expect(calls[0]?.body).toEqual({ active: true });
  });

  it('maps a refusal from the server onto the ApiError with its details', async () => {
    captureFetch(
      {
        error: {
          code: 'CONFLICT',
          message: 'The club keeps at least one active lead.',
          details: { active: 'Assign another lead before retiring this member.' },
        },
      },
      409,
    );

    const failure: unknown = await updateMember(7, false).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    const apiError = failure as ApiError;
    expect(apiError.status).toBe(409);
    expect(apiError.message).toBe('The club keeps at least one active lead.');
    expect(apiError.detailFor('active')).toBe('Assign another lead before retiring this member.');
  });

  it('reports a member that no longer exists as an http 404 failure', async () => {
    captureFetch({ error: { code: 'NOT_FOUND', message: 'No member #99 exists.' } }, 404);

    const failure: unknown = await updateMember(99, false).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
    expect((failure as ApiError).kind).toBe('http');
    expect((failure as ApiError).message).toBe('No member #99 exists.');
  });

  it('surfaces a network failure as a readable network ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );

    const failure: unknown = await updateMember(7, false).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).kind).toBe('network');
    expect((failure as ApiError).message).toMatch(/server is running/i);
  });

  it('rejects an unexpected response body with a parse failure', async () => {
    captureFetch('member updated', 200);

    const failure: unknown = await updateMember(7, false).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).kind).toBe('parse');
  });
});

describe('error envelopes', () => {
  it("maps the server's Record<string, string> details onto the ApiError", async () => {
    captureFetch(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The request failed validation.',
          details: { plannedEnd: 'The planned end must be after the planned start.' },
        },
      },
      400,
    );

    const failure: unknown = await updateSessionStatus(4, 'in_progress').catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    const apiError = failure as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.message).toBe('The request failed validation.');
    expect(apiError.details).toEqual([
      { field: 'plannedEnd', message: 'The planned end must be after the planned start.' },
    ]);
    expect(apiError.detailFor('plannedEnd')).toBe(
      'The planned end must be after the planned start.',
    );
    expect(apiError.detailFor('plannedStart')).toBeNull();
  });

  it('surfaces a network failure as a readable ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    const failure: unknown = await addAssignment(4, {
      targetId: 7,
      memberId: 3,
      plannedStart: '2026-10-17T21:00:00.000Z',
      plannedEnd: '2026-10-17T21:45:00.000Z',
      priority: 2,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).kind).toBe('network');
  });
});
