/**
 * Inkline HTTP integration tests.
 *
 * These tests boot the real Koa callback (`createApp`) over a real HTTP server
 * backed by a temporary SQLite file through the real `createDatabase()` handle —
 * no mocked routes, no running dev server. The suite covers success paths,
 * boundary validation, failure responses, domain conflicts and persistence
 * after closing/reopening the same database file.
 */
import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/server/app.js';
import { createDatabase, type InklineDatabase } from '../../src/server/database.js';
import type {
  Activity,
  AnalyticsSummary,
  Booking,
  Client,
  DashboardSummary,
  JobDetail,
  JobListItem,
  Material,
  Press,
  Reservation,
} from '../../src/shared/contracts.js';

interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

interface ApiResult {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

let tempDir: string;
let dbFile: string;
let database: InklineDatabase;
let server: Server;
let baseUrl: string;

let createdClientId = 0;
let transitionJobId = 0;
let bookingJobId = 0;
let materialId = 0;
let reservedMaterialId = 0;
let reservationId = 0;
let activeBookingId = 0;
let bookingPressId = 0;
let bookingJobTitle = '';
let transitionedJobTitle = '';

async function startServer(
  instance: InklineDatabase,
): Promise<{ server: Server; baseUrl: string }> {
  const app = createApp(instance);
  const requestListener = app.callback();
  const httpServer = createServer((request, response) => {
    void requestListener(request, response);
  });
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const address = httpServer.address() as AddressInfo;
  return { server: httpServer, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function stopServer(httpServer: Server): Promise<void> {
  if (!httpServer.listening) {
    return;
  }
  await new Promise<void>((resolve) => {
    httpServer.close(() => resolve());
    // Drop idle keep-alive sockets so `close()` settles immediately.
    httpServer.closeAllConnections();
  });
}

async function api(pathname: string, init: RequestInit = {}): Promise<ApiResult> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
  const text = await response.text();
  let json: unknown = null;
  if (text.length > 0) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: response.status, headers: response.headers, text, json };
}

function postJson(pathname: string, payload: unknown): Promise<ApiResult> {
  return api(pathname, { method: 'POST', body: JSON.stringify(payload) });
}

function patchJson(pathname: string, payload: unknown): Promise<ApiResult> {
  return api(pathname, { method: 'PATCH', body: JSON.stringify(payload) });
}

function expectSuccess<T>(result: ApiResult): T {
  expect(result.status, `${result.status} ${result.text}`).toBeLessThan(400);
  const body = result.json as { ok?: boolean; data?: T } | null;
  expect(body).not.toBeNull();
  expect(body?.ok).toBe(true);
  return body?.data as T;
}

function expectFailure(result: ApiResult, status: number, code: string): ApiErrorBody {
  expect(result.status, `${result.status} ${result.text}`).toBe(status);
  const body = result.json as { ok?: boolean; error?: ApiErrorBody } | null;
  expect(body?.ok).toBe(false);
  expect(body?.error).toBeDefined();
  const error = body?.error as ApiErrorBody;
  expect(error.code, error.message).toBe(code);
  expect(typeof error.message).toBe('string');
  expect(error.message.length).toBeGreaterThan(0);
  return error;
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkline-integration-'));
  dbFile = path.join(tempDir, 'inkline-test.sqlite');
  database = createDatabase(dbFile);
  const started = await startServer(database);
  server = started.server;
  baseUrl = started.baseUrl;
});

afterAll(async () => {
  await stopServer(server);
  if (database.isOpen) {
    database.close();
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('health and envelope contract', () => {
  it('GET /api/health reports ok and the sqlite storage', async () => {
    const result = await api('/api/health');
    const data = expectSuccess<{ status: string; storage: string }>(result);
    expect(result.status).toBe(200);
    expect(data).toEqual({ status: 'ok', storage: 'sqlite' });
  });

  it('unknown API routes return a 404 NOT_FOUND envelope', async () => {
    const error = expectFailure(await api('/api/does-not-exist'), 404, 'NOT_FOUND');
    expect(error.message).toContain('/api/does-not-exist');
  });

  it('unsupported verbs return 405 METHOD_NOT_ALLOWED', async () => {
    expectFailure(await api('/api/clients', { method: 'PUT' }), 405, 'METHOD_NOT_ALLOWED');
  });

  it('malformed JSON is rejected with 400 INVALID_INPUT', async () => {
    const result = await api('/api/clients', {
      method: 'POST',
      body: '{"name":',
    });
    const error = expectFailure(result, 400, 'INVALID_INPUT');
    expect(error.message.toLowerCase()).toContain('json');
  });

  it('non-object JSON bodies are rejected with 400 INVALID_INPUT', async () => {
    expectFailure(await postJson('/api/clients', [1, 2, 3]), 400, 'INVALID_INPUT');
  });

  it('rejects bodies above the small JSON limit with 413 PAYLOAD_TOO_LARGE', async () => {
    const oversized = JSON.stringify({ name: 'x'.repeat(40 * 1024) });
    expectFailure(
      await api('/api/clients', { method: 'POST', body: oversized }),
      413,
      'PAYLOAD_TOO_LARGE',
    );
  });
});

describe('clients', () => {
  it('GET /api/clients returns the deterministic seed rows', async () => {
    const clients = expectSuccess<Client[]>(await api('/api/clients'));
    expect(Array.isArray(clients)).toBe(true);
    expect(clients.length).toBeGreaterThanOrEqual(4);
    expect(clients.every((client) => typeof client.id === 'number' && client.name.length > 0)).toBe(
      true,
    );
  });

  it('POST /api/clients creates a client with 201', async () => {
    const result = await postJson('/api/clients', {
      name: 'Integration Studio',
      company: 'Integration Studio LLC',
      email: 'press@integration.example',
      phone: '+1 555 0100',
      notes: 'Created by the integration suite.',
    });
    expect(result.status).toBe(201);
    const client = expectSuccess<Client>(result);
    expect(client.id).toBeGreaterThan(0);
    expect(client.name).toBe('Integration Studio');
    expect(client.email).toBe('press@integration.example');
    expect(typeof client.createdAt).toBe('string');
    createdClientId = client.id;

    const listed = expectSuccess<Client[]>(await api('/api/clients?q=Integration'));
    expect(listed.some((entry) => entry.id === createdClientId)).toBe(true);
  });

  it('PATCH /api/clients/:id updates the client', async () => {
    const result = await patchJson(`/api/clients/${createdClientId}`, {
      phone: '+1 555 0199',
    });
    const client = expectSuccess<Client>(result);
    expect(client.phone).toBe('+1 555 0199');
  });

  it('rejects invalid client payloads', async () => {
    expectFailure(await postJson('/api/clients', {}), 400, 'INVALID_INPUT');
    expectFailure(await postJson('/api/clients', { name: '   ' }), 400, 'INVALID_INPUT');
    expectFailure(
      await postJson('/api/clients', {
        name: 'Bad Email',
        email: 'not-an-email',
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(await patchJson('/api/clients/999999', { name: 'Ghost' }), 404, 'NOT_FOUND');
    expectFailure(await patchJson('/api/clients/abc', { name: 'Ghost' }), 400, 'INVALID_INPUT');
  });
});

describe('jobs', () => {
  it('GET /api/jobs returns seeded jobs and supports filters', async () => {
    const jobs = expectSuccess<JobListItem[]>(await api('/api/jobs'));
    expect(jobs.length).toBeGreaterThanOrEqual(6);

    const drafts = expectSuccess<JobListItem[]>(await api('/api/jobs?status=draft'));
    expect(drafts.every((job) => job.status === 'draft')).toBe(true);

    const searched = expectSuccess<JobListItem[]>(await api('/api/jobs?q=JOB-2001'));
    expect(searched.length).toBeGreaterThanOrEqual(1);
    expect(searched[0].code).toBe('JOB-2001');
  });

  it('returns empty lists (not errors) when nothing matches', async () => {
    const result = await api('/api/jobs?q=zzz-nothing-matches-zzz');
    expect(result.status).toBe(200);
    expect(expectSuccess<JobListItem[]>(result)).toEqual([]);
  });

  it('rejects invalid job filters with 400 INVALID_INPUT', async () => {
    expectFailure(await api('/api/jobs?status=shipped'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/jobs?process=laser'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/jobs?clientId=zero'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/jobs?dueAfter=2026-02-30'), 400, 'INVALID_INPUT');
  });

  it('POST /api/jobs creates a draft job for a known client', async () => {
    const result = await postJson('/api/jobs', {
      clientId: createdClientId,
      title: 'Integration Poster Run',
      process: 'screen_print',
      quantity: 250,
      dueDate: '2026-11-20',
      notes: 'Two-colour poster, matte finish.',
    });
    expect(result.status).toBe(201);
    const job = expectSuccess<JobDetail>(result);
    expect(job.id).toBeGreaterThan(0);
    expect(job.status).toBe('draft');
    expect(job.code).toMatch(/^JOB-\d+$/);
    expect(job.quantity).toBe(250);
    expect(job.clientName).toBe('Integration Studio');
    expect(job.bookings).toEqual([]);
    expect(job.reservations).toEqual([]);
    transitionJobId = job.id;
    transitionedJobTitle = job.title;
  });

  it('rejects invalid job payloads at the boundary', async () => {
    const base = {
      clientId: createdClientId,
      title: 'Invalid Job',
      process: 'digital',
      quantity: 10,
      dueDate: '2026-11-20',
    };
    expectFailure(await postJson('/api/jobs', { ...base, title: '' }), 400, 'INVALID_INPUT');
    expectFailure(await postJson('/api/jobs', { ...base, quantity: 0 }), 400, 'INVALID_INPUT');
    expectFailure(await postJson('/api/jobs', { ...base, quantity: -3 }), 400, 'INVALID_INPUT');
    expectFailure(await postJson('/api/jobs', { ...base, quantity: 2.5 }), 400, 'INVALID_INPUT');
    expectFailure(await postJson('/api/jobs', { ...base, process: 'laser' }), 400, 'INVALID_INPUT');
    expectFailure(
      await postJson('/api/jobs', { ...base, dueDate: '2026-02-30' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/jobs', { ...base, dueDate: 'next tuesday' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(await postJson('/api/jobs', { ...base, clientId: 999999 }), 404, 'NOT_FOUND');
  });

  it('PATCH /api/jobs/:id updates editable fields but not the status', async () => {
    const updated = expectSuccess<JobDetail>(
      await patchJson(`/api/jobs/${transitionJobId}`, {
        quantity: 275,
        process: 'digital',
      }),
    );
    expect(updated.quantity).toBe(275);
    expect(updated.process).toBe('digital');

    expectFailure(await patchJson(`/api/jobs/${transitionJobId}`, {}), 400, 'INVALID_INPUT');
    expectFailure(
      await patchJson(`/api/jobs/${transitionJobId}`, { status: 'quoted' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(await patchJson('/api/jobs/999999', { quantity: 5 }), 404, 'NOT_FOUND');
  });

  it('GET /api/jobs/:id returns detail with activity', async () => {
    const job = expectSuccess<JobDetail>(await api(`/api/jobs/${transitionJobId}`));
    expect(job.id).toBe(transitionJobId);
    expect(job.activity.some((event) => event.type === 'job_created')).toBe(true);
  });

  it('handles missing and malformed ids', async () => {
    expectFailure(await api('/api/jobs/999999'), 404, 'NOT_FOUND');
    expectFailure(await api('/api/jobs/abc'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/jobs/0'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/jobs/-4'), 400, 'INVALID_INPUT');
  });
});

describe('job status transitions', () => {
  it('rejects unknown status values and illegal transitions', async () => {
    expectFailure(
      await postJson(`/api/jobs/${transitionJobId}/status`, {
        status: 'shipped',
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson(`/api/jobs/${transitionJobId}/status`, {
        status: 'delivered',
      }),
      409,
      'INVALID_TRANSITION',
    );
    expectFailure(
      await postJson(`/api/jobs/${transitionJobId}/status`, {
        status: 'draft',
      }),
      409,
      'INVALID_TRANSITION',
    );
    expectFailure(
      await postJson('/api/jobs/999999/status', { status: 'quoted' }),
      404,
      'NOT_FOUND',
    );
  });

  it('walks the full legal transition chain to delivered', async () => {
    const chain = [
      'quoted',
      'scheduled',
      'in_progress',
      'quality_check',
      'ready',
      'delivered',
    ] as const;
    for (const status of chain) {
      const result = await postJson(`/api/jobs/${transitionJobId}/status`, {
        status,
      });
      const job = expectSuccess<JobDetail>(result);
      expect(job.status).toBe(status);
    }
    const delivered = expectSuccess<JobDetail>(await api(`/api/jobs/${transitionJobId}`));
    expect(delivered.status).toBe('delivered');
    expect(delivered.deliveredAt).not.toBeNull();
    expect(delivered.activity.some((event) => event.type === 'job_status_changed')).toBe(true);

    // delivered is terminal
    expectFailure(
      await postJson(`/api/jobs/${transitionJobId}/status`, {
        status: 'cancelled',
      }),
      409,
      'INVALID_TRANSITION',
    );
  });
});

describe('presses and bookings', () => {
  it('GET /api/presses lists the seeded presses', async () => {
    const presses = expectSuccess<Press[]>(await api('/api/presses'));
    expect(presses.length).toBeGreaterThanOrEqual(3);
    expect(presses.some((press) => press.status === 'available')).toBe(true);
  });

  it('GET /api/bookings lists bookings and hides nothing by default', async () => {
    const bookings = expectSuccess<Booking[]>(await api('/api/bookings'));
    expect(bookings.length).toBeGreaterThanOrEqual(3);
    const active = bookings.filter((booking) => booking.status === 'active');
    expect(active.length).toBeGreaterThanOrEqual(3);
    expect(
      active.every((booking) => booking.pressName.length > 0 && booking.jobCode.length > 0),
    ).toBe(true);
  });

  it('creates a non-conflicting booking with 201 and cancels it with 204', async () => {
    const jobResult = await postJson('/api/jobs', {
      clientId: createdClientId,
      title: 'Booking Flow Job',
      process: 'risograph',
      quantity: 40,
      dueDate: '2027-05-10',
    });
    const job = expectSuccess<JobDetail>(jobResult);
    bookingJobId = job.id;
    bookingJobTitle = job.title;

    const presses = expectSuccess<Press[]>(await api('/api/presses'));
    const press = presses.find((entry) => entry.status === 'available');
    expect(press).toBeDefined();
    bookingPressId = press?.id ?? 0;

    const result = await postJson('/api/bookings', {
      jobId: bookingJobId,
      pressId: bookingPressId,
      startsAt: '2027-05-04T09:00:00Z',
      endsAt: '2027-05-04T10:00:00Z',
      notes: 'Integration booking.',
    });
    expect(result.status).toBe(201);
    const booking = expectSuccess<Booking>(result);
    expect(booking.status).toBe('active');
    expect(booking.jobId).toBe(bookingJobId);
    expect(booking.pressId).toBe(bookingPressId);
    expect(booking.startsAt).toBe('2027-05-04T09:00:00.000Z');
    activeBookingId = booking.id;

    const result204 = await api(`/api/bookings/${activeBookingId}`, {
      method: 'DELETE',
    });
    expect(result204.status).toBe(204);
    expect(result204.text).toBe('');

    const activeForJob = expectSuccess<Booking[]>(
      await api(`/api/bookings?jobId=${bookingJobId}&status=active`),
    );
    expect(activeForJob.some((entry) => entry.id === activeBookingId)).toBe(false);

    expectFailure(await api('/api/bookings/999999', { method: 'DELETE' }), 404, 'NOT_FOUND');
    expectFailure(
      await api('/api/bookings/not-a-number', { method: 'DELETE' }),
      400,
      'INVALID_INPUT',
    );
  });

  it('rejects invalid booking payloads', async () => {
    const valid = {
      jobId: bookingJobId,
      pressId: bookingPressId,
      startsAt: '2027-06-01T09:00:00Z',
      endsAt: '2027-06-01T10:00:00Z',
    };
    expectFailure(
      await postJson('/api/bookings', {
        ...valid,
        endsAt: '2027-06-01T08:00:00Z',
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/bookings', { ...valid, startsAt: 'tomorrow' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/bookings', { ...valid, endsAt: 'not-a-date' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/bookings', {
        pressId: bookingPressId,
        ...{ startsAt: valid.startsAt, endsAt: valid.endsAt },
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(await postJson('/api/bookings', { ...valid, jobId: 999999 }), 404, 'NOT_FOUND');
    expectFailure(await postJson('/api/bookings', { ...valid, pressId: 999999 }), 404, 'NOT_FOUND');
  });

  it('detects an overlapping active press booking with 409 BOOKING_CONFLICT', async () => {
    const bookings = expectSuccess<Booking[]>(await api('/api/bookings?status=active'));
    const seeded = bookings.find((booking) => booking.pressId === 1) ?? bookings[0];
    expect(seeded).toBeDefined();
    if (seeded === undefined) {
      return;
    }
    const overlapStart = new Date(Date.parse(seeded.startsAt) + 30 * 60_000).toISOString();
    const overlapEnd = new Date(Date.parse(seeded.startsAt) + 90 * 60_000).toISOString();

    const conflict = expectFailure(
      await postJson('/api/bookings', {
        jobId: bookingJobId,
        pressId: seeded.pressId,
        startsAt: overlapStart,
        endsAt: overlapEnd,
      }),
      409,
      'BOOKING_CONFLICT',
    );
    expect(conflict.message.toLowerCase()).toMatch(/booked|conflict|overlap/);
    expect((conflict.details as { resource?: string } | undefined)?.resource).toBe('press');
  });

  it('allows a booking that only touches the end of an existing interval', async () => {
    const bookings = expectSuccess<Booking[]>(await api('/api/bookings?status=active'));
    const seeded = bookings.find((booking) => booking.pressId === 1);
    expect(seeded).toBeDefined();
    if (seeded === undefined) {
      return;
    }
    const touchingStart = seeded.endsAt;
    const touchingEnd = new Date(Date.parse(seeded.endsAt) + 60 * 60_000).toISOString();
    const result = await postJson('/api/bookings', {
      jobId: bookingJobId,
      pressId: seeded.pressId,
      startsAt: touchingStart,
      endsAt: touchingEnd,
    });
    const booking = expectSuccess<Booking>(result);
    expect(booking.status).toBe('active');
    await api(`/api/bookings/${booking.id}`, { method: 'DELETE' });
  });
});

describe('materials and reservations', () => {
  it('GET /api/materials exposes computed stock fields', async () => {
    const materials = expectSuccess<Material[]>(await api('/api/materials'));
    expect(materials.length).toBeGreaterThanOrEqual(6);
    for (const material of materials) {
      expect(material.available).toBe(Math.max(0, material.onHand - material.reserved));
      expect(material.lowStock).toBe(material.available <= material.reorderPoint);
    }
    expect(materials.some((material) => material.lowStock)).toBe(true);
  });

  it('POST /api/materials creates a material and validates the payload', async () => {
    const result = await postJson('/api/materials', {
      name: 'Integration Test Stock',
      sku: 'tst-001',
      unit: 'sheets',
      onHand: 500,
      reorderPoint: 100,
    });
    expect(result.status).toBe(201);
    const material = expectSuccess<Material>(result);
    expect(material.sku).toBe('TST-001');
    expect(material.reserved).toBe(0);
    expect(material.available).toBe(500);
    expect(material.lowStock).toBe(false);
    materialId = material.id;

    expectFailure(
      await postJson('/api/materials', {
        name: 'No unit',
        sku: 'X-1',
        onHand: 1,
        reorderPoint: 0,
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/materials', {
        name: 'Bad unit',
        sku: 'X-2',
        unit: 'pallets',
        onHand: 1,
        reorderPoint: 0,
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/materials', {
        name: 'Negative',
        sku: 'X-3',
        unit: 'units',
        onHand: -5,
        reorderPoint: 0,
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson('/api/materials', {
        name: '',
        sku: 'X-4',
        unit: 'units',
        onHand: 5,
        reorderPoint: 0,
      }),
      400,
      'INVALID_INPUT',
    );
  });

  it('rejects reservations that exceed availability with 409 INSUFFICIENT_STOCK', async () => {
    const error = expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, {
        materialId,
        quantity: 100_000,
      }),
      409,
      'INSUFFICIENT_STOCK',
    );
    expect(error.message.toLowerCase()).toContain('available');
    expect((error.details as { materialId?: number } | undefined)?.materialId).toBe(materialId);
  });

  it('rejects invalid reservation payloads', async () => {
    expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, {
        materialId,
        quantity: 0,
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, {
        materialId,
        quantity: -2,
      }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, { quantity: 1 }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, {
        materialId: 999999,
        quantity: 1,
      }),
      404,
      'NOT_FOUND',
    );
    expectFailure(
      await postJson('/api/jobs/999999/reservations', {
        materialId,
        quantity: 1,
      }),
      404,
      'NOT_FOUND',
    );
    expectFailure(
      await postJson(`/api/jobs/${bookingJobId}/reservations`, {
        jobId: bookingJobId + 999,
        materialId,
        quantity: 1,
      }),
      400,
      'INVALID_INPUT',
    );
    // delivered jobs no longer accept reservations
    expectFailure(
      await postJson(`/api/jobs/${transitionJobId}/reservations`, {
        materialId,
        quantity: 1,
      }),
      400,
      'INVALID_INPUT',
    );
  });

  it('reserves stock, updates availability and then releases it', async () => {
    const before = expectSuccess<Material[]>(await api('/api/materials')).find(
      (entry) => entry.id === materialId,
    );
    expect(before).toBeDefined();

    const result = await postJson(`/api/jobs/${bookingJobId}/reservations`, {
      materialId,
      quantity: 75,
    });
    expect(result.status).toBe(201);
    const reservation = expectSuccess<Reservation>(result);
    expect(reservation.jobId).toBe(bookingJobId);
    expect(reservation.materialId).toBe(materialId);
    expect(reservation.quantity).toBe(75);
    expect(reservation.status).toBe('active');
    reservationId = reservation.id;
    reservedMaterialId = reservation.materialId;

    const during = expectSuccess<Material[]>(await api('/api/materials')).find(
      (entry) => entry.id === materialId,
    );
    expect(during?.reserved).toBe((before?.reserved ?? 0) + 75);
    expect(during?.available).toBe((before?.available ?? 0) - 75);

    const detail = expectSuccess<JobDetail>(await api(`/api/jobs/${bookingJobId}`));
    expect(detail.reservations.some((entry) => entry.id === reservationId)).toBe(true);

    const released = await api(`/api/reservations/${reservationId}`, {
      method: 'DELETE',
    });
    expect(released.status).toBe(204);
    expect(released.text).toBe('');

    const after = expectSuccess<Material[]>(await api('/api/materials')).find(
      (entry) => entry.id === reservedMaterialId,
    );
    expect(after?.reserved).toBe(before?.reserved);
    expect(after?.available).toBe(before?.available);

    expectFailure(
      await api(`/api/reservations/${reservationId}`, { method: 'DELETE' }),
      400,
      'INVALID_INPUT',
    );
    expectFailure(await api('/api/reservations/999999', { method: 'DELETE' }), 404, 'NOT_FOUND');
    expectFailure(await api('/api/reservations/abc', { method: 'DELETE' }), 400, 'INVALID_INPUT');
  });
});

describe('dashboard, analytics and activity', () => {
  it('GET /api/dashboard aggregates the studio state', async () => {
    const dashboard = expectSuccess<DashboardSummary>(await api('/api/dashboard'));
    expect(dashboard.totalClients).toBeGreaterThanOrEqual(5);
    expect(dashboard.totalJobs).toBeGreaterThanOrEqual(8);
    expect(typeof dashboard.jobsByStatus.draft).toBe('number');
    expect(Array.isArray(dashboard.upcomingBookings)).toBe(true);
    expect(Array.isArray(dashboard.lowStockMaterials)).toBe(true);
    expect(dashboard.lowStockMaterials.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(dashboard.recentActivity)).toBe(true);
  });

  it('GET /api/analytics reports status, process and press breakdowns', async () => {
    const analytics = expectSuccess<AnalyticsSummary>(await api('/api/analytics'));
    expect(analytics.totalJobs).toBeGreaterThanOrEqual(8);
    expect(analytics.jobsByProcess.digital).toBeGreaterThanOrEqual(1);
    expect(analytics.jobsByProcess.screen_print).toBeGreaterThanOrEqual(1);
    expect(analytics.completedJobs).toBeGreaterThanOrEqual(1);
    expect(analytics.pressUtilization.length).toBeGreaterThanOrEqual(3);
  });

  it('GET /api/activity returns recent audit events and validates limit', async () => {
    const activity = expectSuccess<Activity[]>(await api('/api/activity'));
    expect(activity.length).toBeGreaterThanOrEqual(1);
    expect(activity.some((event) => event.type === 'job_status_changed')).toBe(true);

    const limited = expectSuccess<Activity[]>(await api('/api/activity?limit=3'));
    expect(limited.length).toBeLessThanOrEqual(3);

    expectFailure(await api('/api/activity?limit=0'), 400, 'INVALID_INPUT');
    expectFailure(await api('/api/activity?limit=nope'), 400, 'INVALID_INPUT');
  });
});

describe('CSV export', () => {
  it('GET /api/export/jobs.csv returns a downloadable CSV without the JSON envelope', async () => {
    const result = await api('/api/export/jobs.csv');
    expect(result.status).toBe(200);
    expect(result.headers.get('content-type')).toContain('text/csv');
    expect(result.headers.get('content-disposition')).toContain('attachment');
    expect(result.headers.get('content-disposition')).toContain('inkline-jobs.csv');
    expect(
      result.text.startsWith(
        'code,client,title,process,status,quantity,dueDate,press,createdAt,updatedAt',
      ),
    ).toBe(true);
    expect(result.text).toContain(bookingJobTitle);
    expect(result.text).toContain(transitionedJobTitle);
    expect(result.json).toBeNull();
  });

  it('escapes commas, quotes and newlines in CSV cells', async () => {
    const client = expectSuccess<Client>(
      await postJson('/api/clients', { name: 'He said "Hi", Inc.' }),
    );
    expectSuccess<JobDetail>(
      await postJson('/api/jobs', {
        clientId: client.id,
        title: 'Poster, "special" edition',
        process: 'digital',
        quantity: 5,
        dueDate: '2027-01-15',
        notes: 'First line\nSecond line',
      }),
    );

    const result = await api('/api/export/jobs.csv');
    expect(result.status).toBe(200);
    expect(result.text).toContain('"He said ""Hi"", Inc."');
    expect(result.text).toContain('"Poster, ""special"" edition"');
  });
});

describe('persistence', () => {
  it('keeps records after closing and reopening the same database file', async () => {
    await stopServer(server);
    database.close();

    database = createDatabase(dbFile);
    const restarted = await startServer(database);
    server = restarted.server;
    baseUrl = restarted.baseUrl;

    // Seeding must not run twice on a non-empty database.
    const clients = expectSuccess<Client[]>(await api('/api/clients'));
    expect(clients.filter((client) => client.name === 'Integration Studio')).toHaveLength(1);

    const jobs = expectSuccess<JobListItem[]>(await api('/api/jobs'));
    expect(jobs.some((job) => job.id === bookingJobId && job.title === bookingJobTitle)).toBe(true);
    expect(jobs.some((job) => job.id === transitionJobId)).toBe(true);

    const materials = expectSuccess<Material[]>(await api('/api/materials'));
    const testMaterial = materials.find((material) => material.id === materialId);
    expect(testMaterial).toBeDefined();
    expect(testMaterial?.onHand).toBe(500);

    // Released reservations stay released.
    expect(testMaterial?.reserved).toBe(0);

    const detail = expectSuccess<JobDetail>(await api(`/api/jobs/${bookingJobId}`));
    expect(detail.reservations.every((entry) => entry.status === 'released')).toBe(true);
  });
});
