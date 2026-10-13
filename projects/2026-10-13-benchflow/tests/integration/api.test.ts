/**
 * Benchflow API integration tests.
 *
 * Each test boots the real Hapi server (`createServer`) over `server.inject`
 * against its own freshly seeded SQLite file under `.tmp/tests`. Nothing is
 * mocked: Zod validation, the transactional store, domain rules and the CSV
 * serialiser all run for real, and every database file is closed and deleted
 * after its test. Seed ids and windows are fixed by `src/server/db.ts`, so the
 * expectations below are exact rather than shape-only.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Server, ServerInjectResponse } from '@hapi/hapi';
import { afterAll, describe, expect, it } from 'vitest';

import { createServer } from '../../src/server/app';
import { openDatabase } from '../../src/server/db';
import type { BenchflowStore } from '../../src/server/store';
import type {
  Activity,
  Analytics,
  Booking,
  Certification,
  DashboardData,
  Machine,
  MaintenanceBlock,
  Material,
  Member,
} from '../../src/shared/contracts';

/* -------------------------------------------------------------------------- */
/* Temporary database helpers                                                 */
/* -------------------------------------------------------------------------- */

const TESTS_TMP_DIR = path.resolve(process.cwd(), '.tmp', 'tests');
const tempFiles = new Set<string>();
let fileCounter = 0;

function uniqueDatabasePath(label: string): string {
  fs.mkdirSync(TESTS_TMP_DIR, { recursive: true });
  fileCounter += 1;
  const file = path.join(
    TESTS_TMP_DIR,
    `${label}-${process.pid}-${Date.now()}-${fileCounter}.sqlite`,
  );
  tempFiles.add(file);
  return file;
}

function removeDatabaseFile(file: string): void {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    fs.rmSync(`${file}${suffix}`, { force: true });
  }
  tempFiles.delete(file);
}

afterAll(() => {
  for (const file of [...tempFiles]) {
    removeDatabaseFile(file);
  }
});

type BenchflowDatabase = ReturnType<typeof openDatabase>;

interface ServerApplication {
  db: BenchflowDatabase;
  store: BenchflowStore;
}

interface Suite {
  server: Server;
  dbFile: string;
}

function applicationOf(server: Server): ServerApplication {
  return server.app as unknown as ServerApplication;
}

/** Boots a seeded server on a unique file, then always stops, closes and deletes it. */
async function withServer(label: string, fn: (suite: Suite) => Promise<void>): Promise<void> {
  const dbFile = uniqueDatabasePath(label);
  let server: Server | null = null;
  try {
    server = await createServer({ dbPath: dbFile });
    await server.initialize();
    await fn({ server, dbFile });
  } finally {
    if (server !== null) {
      try {
        await server.stop();
      } finally {
        applicationOf(server).db.close();
      }
    }
    removeDatabaseFile(dbFile);
  }
}

/* -------------------------------------------------------------------------- */
/* Injection helpers                                                          */
/* -------------------------------------------------------------------------- */

type Method = 'GET' | 'POST' | 'PATCH';

function request(
  server: Server,
  method: Method,
  url: string,
  payload?: object,
): Promise<ServerInjectResponse> {
  return server.inject(payload === undefined ? { method, url } : { method, url, payload });
}

interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

function expectData<T>(res: ServerInjectResponse, expectedStatus = 200): T {
  expect(res.statusCode, `${res.statusCode} ${res.payload}`).toBe(expectedStatus);
  const body = res.result as { data?: T } | null;
  expect(body, 'response body').not.toBeNull();
  expect(body, 'response body carries a data property').toHaveProperty('data');
  return (body as { data: T }).data;
}

function expectError(res: ServerInjectResponse, status: number, code: string): ApiErrorBody {
  expect(res.statusCode, `${res.statusCode} ${res.payload}`).toBe(status);
  const body = res.result as { error?: ApiErrorBody } | null;
  expect(body?.error, `expected an error envelope, got ${res.payload}`).toBeDefined();
  const error = body?.error as ApiErrorBody;
  expect(error.code, `expected code ${code}, got ${error.code}: ${error.message}`).toBe(code);
  expect(typeof error.message).toBe('string');
  expect(error.message.length).toBeGreaterThan(0);
  return error;
}

async function fetchMembers(server: Server, query = ''): Promise<Member[]> {
  return expectData<Member[]>(await request(server, 'GET', `/api/members${query}`));
}

async function fetchMaterials(server: Server): Promise<Material[]> {
  return expectData<Material[]>(await request(server, 'GET', '/api/materials'));
}

async function fetchBookings(server: Server, query = ''): Promise<Booking[]> {
  return expectData<Booking[]>(await request(server, 'GET', `/api/bookings${query}`));
}

async function materialById(server: Server, id: string): Promise<Material> {
  const material = (await fetchMaterials(server)).find((entry) => entry.id === id);
  expect(material, `material ${id}`).toBeDefined();
  return material as Material;
}

async function memberById(server: Server, id: string): Promise<Member> {
  const member = (await fetchMembers(server)).find((entry) => entry.id === id);
  expect(member, `member ${id}`).toBeDefined();
  return member as Member;
}

async function fetchActivity(server: Server, query = ''): Promise<Activity[]> {
  return expectData<Activity[]>(await request(server, 'GET', `/api/activity${query}`));
}

/* -------------------------------------------------------------------------- */
/* Fixtures: unique future slots that never touch a seeded booking            */
/* -------------------------------------------------------------------------- */

const SLOT_PRIMARY_START = '2026-11-17T09:00:00.000Z';
const SLOT_PRIMARY_END = '2026-11-17T11:00:00.000Z';

function bookingPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    memberId: 'member-ava',
    machineId: 'machine-cnc-01',
    startsAt: SLOT_PRIMARY_START,
    endsAt: SLOT_PRIMARY_END,
    purpose: 'Cut prototype brackets',
    materials: [{ materialId: 'material-plywood', quantity: 3 }],
    ...overrides,
  };
}

async function createBooking(
  server: Server,
  overrides: Record<string, unknown> = {},
): Promise<Booking> {
  return expectData<Booking>(
    await request(server, 'POST', '/api/bookings', bookingPayload(overrides)),
    201,
  );
}

/* -------------------------------------------------------------------------- */
/* Health and seeded reads                                                    */
/* -------------------------------------------------------------------------- */

describe('health and seeded reads', () => {
  it('reports service health without needing a client build', async () => {
    await withServer('health', async ({ server }) => {
      const res = await request(server, 'GET', '/api/health');
      expect(res.statusCode).toBe(200);
      const payload = res.result as Record<string, unknown>;
      const health = (payload.data ?? payload) as Record<string, unknown>;
      expect(health.status).toBe('ok');
      expect(health.service).toBe('benchflow');
      expect(health.storage).toBe('sqlite');
    });
  });

  it('serves seeded members, certifications and query filters', async () => {
    await withServer('seeded-members', async ({ server }) => {
      const certifications = expectData<Certification[]>(
        await request(server, 'GET', '/api/certifications'),
      );
      expect(certifications).toHaveLength(5);
      expect(certifications.map((entry) => entry.id)).toContain('cert-wood');

      const members = await fetchMembers(server);
      expect(members).toHaveLength(5);
      expect(members.map((entry) => entry.id)).toEqual(
        expect.arrayContaining(['member-ava', 'member-ben', 'member-cora', 'member-dee']),
      );

      const ava = await memberById(server, 'member-ava');
      expect(ava.name).toBe('Ava Chen');
      expect(ava.role).toBe('manager');
      expect(ava.status).toBe('active');
      expect(ava.certifications.map((entry) => entry.certificationId)).toEqual(
        expect.arrayContaining(['cert-wood', 'cert-cnc']),
      );
      expect(ava.bookingCount).toBeGreaterThanOrEqual(1);

      const active = await fetchMembers(server, '?status=active');
      expect(active.length).toBeGreaterThanOrEqual(3);
      expect(active.every((entry) => entry.status === 'active')).toBe(true);
      expect(active.map((entry) => entry.id)).not.toContain('member-cora');

      const search = await fetchMembers(server, '?q=ava');
      expect(search).toHaveLength(1);
      expect(search[0]?.id).toBe('member-ava');

      expectError(
        await request(server, 'GET', '/api/members?status=unknown'),
        400,
        'VALIDATION_ERROR',
      );
    });
  });

  it('serves seeded machines and the maintenance blackout', async () => {
    await withServer('seeded-machines', async ({ server }) => {
      const machines = expectData<Machine[]>(await request(server, 'GET', '/api/machines'));
      expect(machines).toHaveLength(5);

      const cnc = machines.find((entry) => entry.id === 'machine-cnc-01');
      expect(cnc).toBeDefined();
      expect(cnc?.name).toBe('ShopBot CNC Router');
      expect(cnc?.hourlyRate).toBe(45);
      expect(cnc?.requiresCertificationId).toBe('cert-cnc');
      expect(cnc?.requiresCertificationName).toBe('CNC Router Operator');
      expect(cnc?.nextBookingAt).toContain('2026-10-15');

      const lathe = machines.find((entry) => entry.id === 'machine-lathe-01');
      expect(lathe?.status).toBe('maintenance');

      const maintenance = expectData<MaintenanceBlock[]>(
        await request(server, 'GET', '/api/maintenance'),
      );
      expect(maintenance).toHaveLength(1);
      expect(maintenance[0]).toMatchObject({
        id: 'block-lathe-service',
        machineId: 'machine-lathe-01',
        machineName: 'Jet Metal Lathe',
        status: 'scheduled',
      });
    });
  });

  it('serves seeded materials with derived availability', async () => {
    await withServer('seeded-materials', async ({ server }) => {
      const materials = await fetchMaterials(server);
      expect(materials).toHaveLength(5);

      const plywood = materials.find((entry) => entry.id === 'material-plywood');
      expect(plywood).toMatchObject({ onHand: 24, reserved: 6, available: 18, reorderPoint: 10 });

      const filament = materials.find((entry) => entry.id === 'material-filament');
      expect(filament).toMatchObject({ onHand: 1500, reserved: 0, available: 1500 });
      expect(filament?.reorderPoint).toBe(2000);
    });
  });

  it('serves seeded bookings with joined names and material lines', async () => {
    await withServer('seeded-bookings', async ({ server }) => {
      const bookings = await fetchBookings(server);
      expect(bookings).toHaveLength(4);

      const confirmed = bookings.find((entry) => entry.id === 'booking-ava-cnc');
      expect(confirmed).toBeDefined();
      expect(confirmed).toMatchObject({
        memberId: 'member-ava',
        memberName: 'Ava Chen',
        machineId: 'machine-cnc-01',
        machineName: 'ShopBot CNC Router',
        status: 'confirmed',
        startsAt: '2026-10-15T09:00:00.000Z',
        endsAt: '2026-10-15T10:30:00.000Z',
        estimatedCost: 67.5,
      });
      expect(confirmed?.materials).toEqual([
        { materialId: 'material-plywood', name: 'Birch Plywood 18mm', unit: 'sheets', quantity: 6 },
      ]);

      const filtered = await fetchBookings(server, '?status=confirmed');
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.id).toBe('booking-ava-cnc');

      const windowed = await fetchBookings(
        server,
        '?from=2026-10-15T00:00:00.000Z&to=2026-10-16T00:00:00.000Z',
      );
      expect(windowed.map((entry) => entry.id)).toContain('booking-ava-cnc');

      expectError(
        await request(server, 'GET', '/api/bookings?status=bogus'),
        400,
        'VALIDATION_ERROR',
      );
      expectError(
        await request(server, 'GET', '/api/bookings?from=not-a-date'),
        400,
        'VALIDATION_ERROR',
      );
    });
  });

  it('aggregates the dashboard and analytics from stored records', async () => {
    await withServer('seeded-dashboard', async ({ server }) => {
      const dashboard = expectData<DashboardData>(await request(server, 'GET', '/api/dashboard'));
      expect(dashboard.metrics.activeMembers).toBe(3);
      expect(dashboard.metrics.availableMachines).toBe(3);
      expect(dashboard.metrics.lowStockMaterials).toBe(1);
      expect(dashboard.metrics.utilizationPercent).toBeGreaterThanOrEqual(0);
      expect(dashboard.metrics.utilizationPercent).toBeLessThanOrEqual(100);
      expect(dashboard.upcomingBookings.length).toBeGreaterThanOrEqual(2);
      expect(
        dashboard.upcomingBookings.every((booking) =>
          ['requested', 'confirmed', 'checked_in'].includes(booking.status),
        ),
      ).toBe(true);
      expect(dashboard.alerts.length).toBeGreaterThanOrEqual(1);

      const analytics = expectData<Analytics>(await request(server, 'GET', '/api/analytics'));
      expect(analytics.bookingCount).toBe(4);
      expect(analytics.statusBreakdown).toMatchObject({
        requested: 1,
        confirmed: 1,
        completed: 2,
        checked_in: 0,
        cancelled: 0,
        no_show: 0,
      });
      expect(analytics.lowStockMaterials).toBe(1);
      expect(analytics.topMachines.length).toBeGreaterThanOrEqual(1);
      expect(analytics.utilizationPercent).toBeGreaterThanOrEqual(0);
      expect(analytics.utilizationPercent).toBeLessThanOrEqual(100);
    });
  });

  it('serves the activity ledger and validates the limit query', async () => {
    await withServer('seeded-activity', async ({ server }) => {
      const activity = await fetchActivity(server);
      expect(activity.length).toBeGreaterThanOrEqual(12);
      expect(activity[0]).toMatchObject({
        entityType: expect.any(String),
        entityId: expect.any(String),
        action: expect.any(String),
      });
      expect(activity.some((entry) => entry.entityType === 'booking')).toBe(true);

      const limited = await fetchActivity(server, '?limit=3');
      expect(limited).toHaveLength(3);

      expectError(await request(server, 'GET', '/api/activity?limit=0'), 400, 'VALIDATION_ERROR');
      expectError(
        await request(server, 'GET', '/api/activity?limit=nope'),
        400,
        'VALIDATION_ERROR',
      );
      expectError(await request(server, 'GET', '/api/activity?limit=101'), 400, 'VALIDATION_ERROR');
    });
  });

  it('answers unknown API routes with a JSON 404', async () => {
    await withServer('unknown-route', async ({ server }) => {
      const res = await request(server, 'GET', '/api/does-not-exist');
      expectError(res, 404, 'NOT_FOUND');
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Member creation and persistence                                            */
/* -------------------------------------------------------------------------- */

describe('member creation and persistence', () => {
  it('rejects a malformed member with 400 VALIDATION_ERROR and field messages', async () => {
    await withServer('member-validation', async ({ server }) => {
      const error = expectError(
        await request(server, 'POST', '/api/members', { name: 'A', email: 'not-an-email' }),
        400,
        'VALIDATION_ERROR',
      );
      expect(error.fields).toBeDefined();
      expect(typeof error.fields?.email).toBe('string');
      expect(typeof error.fields?.name).toBe('string');
    });
  });

  it('creates a member that survives stop, close and reopen on the same file', async () => {
    const dbFile = uniqueDatabasePath('member-persistence');
    const email = 'persisted.maker@example.com';
    let server: Server | null = null;
    try {
      server = await createServer({ dbPath: dbFile });
      await server.initialize();

      const created = expectData<Member>(
        await request(server, 'POST', '/api/members', {
          name: 'Persisted Maker',
          email,
          role: 'manager',
          certificationIds: ['cert-wood'],
        }),
        201,
      );
      expect(created.name).toBe('Persisted Maker');
      expect(created.status).toBe('active');
      expect(created.role).toBe('manager');
      expect(created.certifications.map((entry) => entry.certificationId)).toContain('cert-wood');

      await server.stop();
      applicationOf(server).db.close();

      server = await createServer({ dbPath: dbFile });
      await server.initialize();

      const members = await fetchMembers(server);
      const matches = members.filter((entry) => entry.email === email);
      expect(matches).toHaveLength(1);
      expect(matches[0]?.id).toBe(created.id);
      expect(matches[0]?.certifications.map((entry) => entry.certificationId)).toContain(
        'cert-wood',
      );
      // Seeding must not run twice on an existing file.
      expect(members).toHaveLength(6);
    } finally {
      if (server !== null) {
        try {
          await server.stop();
        } finally {
          applicationOf(server).db.close();
        }
      }
      removeDatabaseFile(dbFile);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Booking workflows                                                          */
/* -------------------------------------------------------------------------- */

describe('booking workflows', () => {
  it('creates a booking, reserves materials and computes the fractional-hour cost', async () => {
    await withServer('booking-create', async ({ server }) => {
      const before = await materialById(server, 'material-plywood');
      const booking = await createBooking(server);

      expect(booking.status).toBe('requested');
      expect(booking.memberName).toBe('Ava Chen');
      expect(booking.machineName).toBe('ShopBot CNC Router');
      expect(booking.estimatedCost).toBe(90);
      expect(booking.materials).toEqual([
        { materialId: 'material-plywood', name: 'Birch Plywood 18mm', unit: 'sheets', quantity: 3 },
      ]);

      const after = await materialById(server, 'material-plywood');
      expect(after.onHand).toBe(before.onHand);
      expect(after.reserved).toBe(before.reserved + 3);
      expect(after.available).toBe(before.available - 3);

      const bookings = await fetchBookings(server);
      expect(bookings.map((entry) => entry.id)).toContain(booking.id);

      const activity = await fetchActivity(server, '?limit=100');
      expect(
        activity.some((entry) => entry.entityType === 'booking' && entry.entityId === booking.id),
      ).toBe(true);
    });
  });

  it('rejects overlapping bookings for the same machine and the same member with 409 CONFLICT', async () => {
    await withServer('booking-conflict', async ({ server }) => {
      await createBooking(server);

      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            startsAt: '2026-11-17T10:30:00.000Z',
            endsAt: '2026-11-17T12:00:00.000Z',
          }),
        ),
        409,
        'CONFLICT',
      );

      // Same member on a different machine: the member may not be double-booked either.
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            machineId: 'machine-saw-01',
            startsAt: '2026-11-17T10:00:00.000Z',
            endsAt: '2026-11-17T11:00:00.000Z',
            materials: [],
          }),
        ),
        409,
        'CONFLICT',
      );

      // Touching boundaries are legal: 11:00 starts exactly when the first booking ends.
      const backToBack = await createBooking(server, {
        startsAt: '2026-11-17T11:00:00.000Z',
        endsAt: '2026-11-17T12:00:00.000Z',
        materials: [],
      });
      expect(backToBack.status).toBe('requested');
    });
  });

  it('rejects a booking that exceeds available material stock', async () => {
    await withServer('booking-stock', async ({ server }) => {
      const plywood = await materialById(server, 'material-plywood');
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            startsAt: '2026-11-18T09:00:00.000Z',
            endsAt: '2026-11-18T10:00:00.000Z',
            materials: [{ materialId: 'material-plywood', quantity: plywood.available + 1 }],
          }),
        ),
        409,
        'INSUFFICIENT_STOCK',
      );

      // The rejected booking must not have reserved anything.
      const unchanged = await materialById(server, 'material-plywood');
      expect(unchanged.reserved).toBe(plywood.reserved);
    });
  });

  it('rejects unknown members and machines, and invalid transitions', async () => {
    await withServer('booking-failures', async ({ server }) => {
      expectError(
        await request(server, 'POST', '/api/bookings', bookingPayload({ memberId: 'member-nope' })),
        404,
        'NOT_FOUND',
      );
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({ machineId: 'machine-nope' }),
        ),
        404,
        'NOT_FOUND',
      );

      const booking = await createBooking(server);
      expectError(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'completed',
        }),
        409,
        'INVALID_TRANSITION',
      );
      expectError(
        await request(server, 'PATCH', '/api/bookings/booking-nope/status', {
          status: 'confirmed',
        }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'teleported',
        }),
        400,
        'VALIDATION_ERROR',
      );
    });
  });

  it('rejects suspended members, expired certifications and unavailable machines', async () => {
    await withServer('booking-eligibility', async ({ server }) => {
      // Cora is suspended (her laser certification is still in date).
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            memberId: 'member-cora',
            machineId: 'machine-laser-01',
            startsAt: '2026-11-19T13:00:00.000Z',
            endsAt: '2026-11-19T14:00:00.000Z',
            materials: [],
          }),
        ),
        409,
        'MEMBER_SUSPENDED',
      );

      // Ben's laser certification expires 2026-10-18, before this booking ends.
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            memberId: 'member-ben',
            machineId: 'machine-laser-01',
            startsAt: '2026-11-19T14:00:00.000Z',
            endsAt: '2026-11-19T15:00:00.000Z',
            materials: [],
          }),
        ),
        409,
        'CERTIFICATION_REQUIRED',
      );

      // Take the panel saw out of service, then try to book it.
      expectData<Machine>(
        await request(server, 'PATCH', '/api/machines/machine-saw-01/status', {
          status: 'maintenance',
        }),
      );
      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            machineId: 'machine-saw-01',
            startsAt: '2026-11-18T14:00:00.000Z',
            endsAt: '2026-11-18T15:00:00.000Z',
            materials: [],
          }),
        ),
        409,
        'MACHINE_UNAVAILABLE',
      );
    });
  });

  it('moves a booking through confirmed, checked_in, completed and settles stock and activity', async () => {
    await withServer('booking-lifecycle', async ({ server }) => {
      const before = await materialById(server, 'material-plywood');

      const booking = await createBooking(server, {
        startsAt: '2026-11-19T09:00:00.000Z',
        endsAt: '2026-11-19T11:00:00.000Z',
        materials: [{ materialId: 'material-plywood', quantity: 2 }],
      });
      expect((await materialById(server, 'material-plywood')).reserved).toBe(before.reserved + 2);

      const confirmed = expectData<Booking>(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'confirmed',
        }),
      );
      expect(confirmed.status).toBe('confirmed');

      const checkedIn = expectData<Booking>(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'checked_in',
        }),
      );
      expect(checkedIn.status).toBe('checked_in');

      const completed = expectData<Booking>(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'completed',
        }),
      );
      expect(completed.status).toBe('completed');

      const settled = await materialById(server, 'material-plywood');
      expect(settled.reserved).toBe(before.reserved);
      expect(settled.onHand).toBe(before.onHand - 2);
      expect(settled.available).toBe(before.available - 2);

      const activity = await fetchActivity(server, '?limit=100');
      const bookingEvents = activity.filter((entry) => entry.entityId === booking.id);
      expect(bookingEvents.length).toBeGreaterThanOrEqual(4);
      expect(
        bookingEvents.some((entry) => /complet/i.test(`${entry.action} ${entry.detail}`)),
      ).toBe(true);
    });
  });

  it('releases reserved stock when a booking is cancelled and refuses further changes', async () => {
    await withServer('booking-cancel', async ({ server }) => {
      const before = await materialById(server, 'material-plywood');
      const booking = await createBooking(server, {
        startsAt: '2026-11-20T09:00:00.000Z',
        endsAt: '2026-11-20T10:00:00.000Z',
        materials: [{ materialId: 'material-plywood', quantity: 5 }],
      });
      expect((await materialById(server, 'material-plywood')).reserved).toBe(before.reserved + 5);

      const cancelled = expectData<Booking>(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'cancelled',
        }),
      );
      expect(cancelled.status).toBe('cancelled');

      const after = await materialById(server, 'material-plywood');
      expect(after.onHand).toBe(before.onHand);
      expect(after.reserved).toBe(before.reserved);
      expect(after.available).toBe(before.available);

      expectError(
        await request(server, 'PATCH', `/api/bookings/${booking.id}/status`, {
          status: 'confirmed',
        }),
        409,
        'INVALID_TRANSITION',
      );
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Maintenance blackouts and stock adjustments                                */
/* -------------------------------------------------------------------------- */

describe('maintenance and adjustments', () => {
  it('rejects maintenance that overlaps an active booking', async () => {
    await withServer('maintenance-conflict', async ({ server }) => {
      expectError(
        await request(server, 'POST', '/api/machines/machine-cnc-01/maintenance', {
          startsAt: '2026-10-15T09:30:00.000Z',
          endsAt: '2026-10-15T10:30:00.000Z',
          reason: 'Belt tension check',
        }),
        409,
        'CONFLICT',
      );
    });
  });

  it('schedules maintenance, then blocks bookings and overlapping blackouts', async () => {
    await withServer('maintenance-success', async ({ server }) => {
      const block = expectData<MaintenanceBlock>(
        await request(server, 'POST', '/api/machines/machine-saw-01/maintenance', {
          startsAt: '2026-11-19T13:00:00.000Z',
          endsAt: '2026-11-19T15:00:00.000Z',
          reason: 'Blade replacement',
        }),
        201,
      );
      expect(block).toMatchObject({
        machineId: 'machine-saw-01',
        machineName: 'Panel Saw',
        status: 'scheduled',
      });

      const maintenance = expectData<MaintenanceBlock[]>(
        await request(server, 'GET', '/api/maintenance'),
      );
      expect(maintenance.map((entry) => entry.id)).toContain(block.id);

      expectError(
        await request(server, 'POST', '/api/machines/machine-saw-01/maintenance', {
          startsAt: '2026-11-19T14:00:00.000Z',
          endsAt: '2026-11-19T16:00:00.000Z',
          reason: 'Second pass',
        }),
        409,
        'CONFLICT',
      );

      expectError(
        await request(
          server,
          'POST',
          '/api/bookings',
          bookingPayload({
            machineId: 'machine-saw-01',
            startsAt: '2026-11-19T14:00:00.000Z',
            endsAt: '2026-11-19T14:30:00.000Z',
            materials: [],
          }),
        ),
        409,
        'CONFLICT',
      );
    });
  });

  it('refuses an adjustment that would push onHand below reserved', async () => {
    await withServer('adjustment-guard', async ({ server }) => {
      const plywood = await materialById(server, 'material-plywood');
      expectError(
        await request(server, 'PATCH', '/api/materials/material-plywood/stock', {
          delta: -(plywood.onHand - plywood.reserved + 1),
          reason: 'Stocktake correction',
        }),
        409,
        'CONFLICT',
      );

      const error = expectError(
        await request(server, 'PATCH', '/api/materials/material-plywood/stock', {
          delta: 0,
          reason: 'No change',
        }),
        400,
        'VALIDATION_ERROR',
      );
      expect(error.fields).toBeDefined();
    });
  });

  it('applies a positive adjustment and records the activity entry', async () => {
    await withServer('adjustment-success', async ({ server }) => {
      const before = await materialById(server, 'material-filament');
      const adjusted = expectData<Material>(
        await request(server, 'PATCH', '/api/materials/material-filament/stock', {
          delta: 600,
          reason: 'Restock delivery',
        }),
      );
      expect(adjusted.onHand).toBe(before.onHand + 600);
      expect(adjusted.reserved).toBe(before.reserved);
      expect(adjusted.available).toBe(before.available + 600);

      const activity = await fetchActivity(server, '?limit=100');
      expect(
        activity.some(
          (entry) =>
            entry.entityType === 'material' &&
            entry.entityId === 'material-filament' &&
            entry.detail.includes('Restock delivery'),
        ),
      ).toBe(true);
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Status guards                                                              */
/* -------------------------------------------------------------------------- */

describe('status guards', () => {
  it('refuses to suspend a member with an active upcoming booking', async () => {
    await withServer('member-suspend-guard', async ({ server }) => {
      expectError(
        await request(server, 'PATCH', '/api/members/member-ava/status', { status: 'suspended' }),
        409,
        'ACTIVE_BOOKING',
      );
      expect((await memberById(server, 'member-ava')).status).toBe('active');
    });
  });

  it('refuses to take a machine out of service while it has active bookings', async () => {
    await withServer('machine-status-guard', async ({ server }) => {
      expectError(
        await request(server, 'PATCH', '/api/machines/machine-cnc-01/status', {
          status: 'maintenance',
        }),
        409,
        'ACTIVE_BOOKING',
      );
    });
  });
});

/* -------------------------------------------------------------------------- */
/* CSV export                                                                 */
/* -------------------------------------------------------------------------- */

describe('CSV export', () => {
  it('returns a downloadable text/csv attachment with the documented header', async () => {
    await withServer('csv-header', async ({ server }) => {
      const res = await request(server, 'GET', '/api/export/bookings.csv');
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain('attachment');
      expect(res.headers['content-disposition']).toContain('benchflow-bookings.csv');

      const csv = res.payload;
      expect(
        csv.startsWith(
          'id,member,machine,startsAt,endsAt,status,purpose,estimatedCost,materials\n',
        ),
      ).toBe(true);
      expect(csv).toContain('booking-ava-cnc');
      expect(csv).toContain('Ava Chen');
      expect(res.result).not.toHaveProperty('data');
    });
  });

  it('escapes commas and quotes in exported fields', async () => {
    await withServer('csv-escaping', async ({ server }) => {
      await createBooking(server, { purpose: 'Cut "shelves", now' });
      const res = await request(server, 'GET', '/api/export/bookings.csv');
      expect(res.statusCode).toBe(200);
      expect(res.payload).toContain('"Cut ""shelves"", now"');
    });
  });
});
