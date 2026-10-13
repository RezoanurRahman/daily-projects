import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  createBooking,
  downloadBookingsCsv,
  getActivity,
  getBookings,
  getDashboard,
  getMembers,
  isAbortError,
  readErrorMessage,
  readValidationFields,
  transitionBooking,
  updateMemberStatus,
} from '../../src/client/api';

interface StubCall {
  url: string;
  init: RequestInit | undefined;
}

function stubFetch(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): StubCall[] {
  const calls: StubCall[] = [];
  const fakeFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(
      new Response(payload, {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
    );
  };
  vi.stubGlobal('fetch', fakeFetch);
  return calls;
}

function requestUrl(call: StubCall | undefined): URL {
  if (!call) throw new Error('fetch was not called');
  return new URL(call.url, 'http://benchflow.test');
}

function requestBody(call: StubCall | undefined): Record<string, unknown> {
  if (!call) throw new Error('fetch was not called');
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('benchflow api client', () => {
  it('unwraps the { data } success envelope', async () => {
    stubFetch(200, { data: { metrics: { activeMembers: 4, availableMachines: 3 } } });
    const dashboard = await getDashboard();
    expect(dashboard).toMatchObject({ metrics: { activeMembers: 4 } });
  });

  it('returns an empty list without inventing records', async () => {
    stubFetch(200, { data: [] });
    await expect(getBookings()).resolves.toEqual([]);
  });

  it('encodes booking filters as query parameters', async () => {
    const calls = stubFetch(200, { data: [] });
    await getBookings({ status: 'confirmed', from: '2026-10-15T00:00:00.000Z' });
    const url = requestUrl(calls[0]);
    expect(url.pathname).toBe('/api/bookings');
    expect(url.searchParams.get('status')).toBe('confirmed');
    expect(url.searchParams.get('from')).toBe('2026-10-15T00:00:00.000Z');
  });

  it('passes member search filters and activity limits through', async () => {
    const calls = stubFetch(200, { data: [] });
    await getMembers({ q: 'ava chen', status: 'active' });
    await getActivity(40);
    const membersUrl = requestUrl(calls[0]);
    expect(membersUrl.searchParams.get('q')).toBe('ava chen');
    expect(membersUrl.searchParams.get('status')).toBe('active');
    const activityUrl = requestUrl(calls[1]);
    expect(activityUrl.pathname).toBe('/api/activity');
    expect(activityUrl.searchParams.get('limit')).toBe('40');
  });

  it('sends JSON bodies for booking creation and transitions', async () => {
    const calls = stubFetch(201, { data: { id: 'booking-new' } });
    await createBooking({
      memberId: 'member-ava',
      machineId: 'machine-cnc-01',
      startsAt: '2026-10-20T10:00:00.000Z',
      endsAt: '2026-10-20T11:00:00.000Z',
      purpose: 'Shelf build',
      materials: [{ materialId: 'material-plywood', quantity: 2 }],
    });
    expect(calls[0]?.init?.method).toBe('POST');
    expect(requestUrl(calls[0]).pathname).toBe('/api/bookings');
    expect(requestBody(calls[0])).toMatchObject({
      purpose: 'Shelf build',
      materials: [{ materialId: 'material-plywood', quantity: 2 }],
    });
    expect((calls[0]?.init?.headers as Record<string, string> | undefined)?.['Content-Type']).toBe(
      'application/json',
    );

    const transitionCalls = stubFetch(200, { data: { id: 'booking-new', status: 'confirmed' } });
    const updated = await transitionBooking('booking-new', 'confirmed');
    expect(updated).toMatchObject({ status: 'confirmed' });
    expect(requestUrl(transitionCalls[0]).pathname).toBe('/api/bookings/booking-new/status');
    expect(transitionCalls[0]?.init?.method).toBe('PATCH');
    expect(requestBody(transitionCalls[0])).toEqual({ status: 'confirmed' });
  });

  it('encodes member ids when suspending and reactivating', async () => {
    const calls = stubFetch(200, { data: { id: 'member-ava', status: 'suspended' } });
    await updateMemberStatus('member/ava', 'suspended');
    const url = requestUrl(calls[0]);
    expect(url.pathname).toBe('/api/members/member%2Fava/status');
    expect(requestBody(calls[0])).toEqual({ status: 'suspended' });
  });

  it('rejects with a typed ApiClientError carrying code, message and fields', async () => {
    stubFetch(400, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        fields: { email: 'Must be a valid email address' },
      },
    });
    const thrown = await getMembers().catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ApiClientError);
    const error = thrown as ApiClientError;
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe('Request validation failed');
    expect(error.status).toBe(400);
    expect(error.fields).toEqual({ email: 'Must be a valid email address' });
    expect(error.fieldError('email')).toBe('Must be a valid email address');
    expect(readErrorMessage(thrown)).toBe('Request validation failed');
  });

  it('surfaces conflict responses without swallowing the status', async () => {
    stubFetch(409, {
      error: { code: 'CONFLICT', message: 'The machine is already booked in that window' },
    });
    const thrown = await getDashboard().catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ApiClientError);
    const error = thrown as ApiClientError;
    expect(error.code).toBe('CONFLICT');
    expect(error.isConflict).toBe(true);
    expect(error.message).toBe('The machine is already booked in that window');
  });

  it('falls back to a readable message when the error envelope is missing', async () => {
    stubFetch(500, {});
    const thrown = await getDashboard().catch((error: unknown) => error);
    const error = thrown as ApiClientError;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.code).toBe('HTTP_500');
    expect(error.message).toMatch(/unexpected error/i);
  });

  it('reports network failures instead of pretending the request succeeded', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const thrown = await getDashboard().catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ApiClientError);
    const error = thrown as ApiClientError;
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBe(0);
    expect(error.isNetworkFailure).toBe(true);
    expect(readErrorMessage(thrown)).toMatch(/could not reach/i);
  });

  it('downloads the CSV export and propagates export failures', async () => {
    stubFetch(200, 'id,member,machine\nbooking-1,Ava Chen,CNC Router 01\n', {
      'Content-Type': 'text/csv',
    });
    const blob = await downloadBookingsCsv();
    expect(blob).toBeInstanceOf(Blob);
    expect(await blob.text()).toContain('Ava Chen');

    stubFetch(404, { error: { code: 'NOT_FOUND', message: 'Export unavailable' } });
    const thrown = await downloadBookingsCsv().catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(ApiClientError);
    expect((thrown as ApiClientError).code).toBe('NOT_FOUND');
  });

  it('maps field-level messages only for validation failures', async () => {
    stubFetch(400, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        fields: { email: 'Must be a valid email address' },
      },
    });
    const validationFields = await getMembers()
      .then(() => ({}))
      .catch((error: unknown) => readValidationFields(error));
    expect(validationFields).toEqual({ email: 'Must be a valid email address' });

    stubFetch(409, {
      error: {
        code: 'CONFLICT',
        message: 'Ava Chen already has booking booking-ava-cnc overlapping 2026-10-15.',
        fields: { startsAt: '2026-10-15T09:00:00.000Z', endsAt: '2026-10-15T10:30:00.000Z' },
      },
    });
    const conflictFields = await getMembers()
      .then(() => ({}))
      .catch((error: unknown) => readValidationFields(error));
    expect(conflictFields).toEqual({});

    expect(readValidationFields(new Error('plain'))).toEqual({});
  });

  it('recognises aborted requests', () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(isAbortError(abort)).toBe(true);
    expect(isAbortError(new Error('boom'))).toBe(false);
  });
});
