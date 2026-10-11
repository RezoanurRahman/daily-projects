import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { Booking, JobStatus, Material } from '../../src/shared/contracts';
import { JOB_STATUSES, PROCESS_TYPES } from '../../src/shared/contracts';
import {
  DomainError,
  JOB_TRANSITIONS,
  allowedJobTransitions,
  assertNonEmptyString,
  assertNonNegativeNumber,
  assertOneOf,
  assertPositiveInteger,
  assertPositiveNumber,
  assertTransition,
  canTransition,
  computeStockMetrics,
  hoursBetween,
  intervalsOverlap,
  isDomainError,
  isJobStatus,
  isLowStock,
  isNonNegativeNumber,
  isPositiveNumber,
  isTerminalJobStatus,
  isValidEmail,
  isValidIsoDate,
  isValidIsoDateTime,
  isoIntervalsOverlap,
  notFoundError,
  parseIsoInstant,
  parseJobStatus,
  parseProcessType,
  requireIsoInstant,
  toUtcIsoString,
} from '../../src/server/domain';
import {
  DEFAULT_DATABASE_FILE,
  SEED,
  SEED_CONFLICT,
  SEED_LOW_STOCK,
  createDatabase,
  type InklineDatabase,
} from '../../src/server/database';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const VALID_EDGES: ReadonlyArray<readonly [JobStatus, JobStatus]> = [
  ['draft', 'quoted'],
  ['draft', 'cancelled'],
  ['quoted', 'scheduled'],
  ['quoted', 'draft'],
  ['quoted', 'cancelled'],
  ['scheduled', 'in_progress'],
  ['scheduled', 'quoted'],
  ['scheduled', 'cancelled'],
  ['in_progress', 'quality_check'],
  ['in_progress', 'cancelled'],
  ['quality_check', 'ready'],
  ['quality_check', 'in_progress'],
  ['ready', 'delivered'],
];

const ALL_PAIRS: ReadonlyArray<readonly [JobStatus, JobStatus]> = JOB_STATUSES.flatMap(
  (from) => JOB_STATUSES.map((to) => [from, to] as const),
);

function captureError(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }
  throw new Error('Expected function to throw a DomainError');
}

const openDatabases: InklineDatabase[] = [];
const tempDirectories: string[] = [];

function memoryDatabase(seed = true): InklineDatabase {
  const database = createDatabase(':memory:', { seed });
  openDatabases.push(database);
  return database;
}

function tempDatabasePath(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkline-unit-'));
  tempDirectories.push(directory);
  return path.join(directory, 'nested', 'inkline.sqlite');
}

function validJobPayload(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    clientId: 1,
    title: 'Test proof run',
    process: 'digital' as const,
    quantity: 100,
    dueDate: '2026-10-20',
    ...overrides,
  };
}

function cleanupDatabase(database: InklineDatabase): void {
  if (database.isOpen) {
    database.close();
  }
  const index = openDatabases.indexOf(database);
  if (index >= 0) {
    openDatabases.splice(index, 1);
  }
}

/* -------------------------------------------------------------------------- */
/* Job transition graph                                                       */
/* -------------------------------------------------------------------------- */

describe('job status transitions', () => {
  it('declares the documented graph with terminal states', () => {
    expect(JOB_TRANSITIONS).toEqual({
      draft: ['quoted', 'cancelled'],
      quoted: ['scheduled', 'draft', 'cancelled'],
      scheduled: ['in_progress', 'quoted', 'cancelled'],
      in_progress: ['quality_check', 'cancelled'],
      quality_check: ['ready', 'in_progress'],
      ready: ['delivered'],
      delivered: [],
      cancelled: [],
    });
    expect(allowedJobTransitions('delivered')).toEqual([]);
    expect(allowedJobTransitions('cancelled')).toEqual([]);
    expect(isTerminalJobStatus('delivered')).toBe(true);
    expect(isTerminalJobStatus('cancelled')).toBe(true);
    expect(isTerminalJobStatus('ready')).toBe(false);
  });

  it('accepts every valid edge', () => {
    expect(VALID_EDGES).toHaveLength(13);
    for (const [from, to] of VALID_EDGES) {
      expect(canTransition(from, to), `${from} -> ${to}`).toBe(true);
      expect(() => assertTransition(from, to)).not.toThrow();
    }
  });

  it('rejects every other pair, including self-transitions', () => {
    for (const [from, to] of ALL_PAIRS) {
      const isValid = VALID_EDGES.some(([edgeFrom, edgeTo]) => edgeFrom === from && edgeTo === to);
      expect(canTransition(from, to), `${from} -> ${to}`).toBe(isValid);
      if (!isValid) {
        const error = captureError(() => assertTransition(from, to));
        expect(error.code).toBe('INVALID_TRANSITION');
        expect(error.status).toBe(409);
        expect(error.details).toEqual({ from, to, allowed: [...allowedJobTransitions(from)] });
      }
    }
  });

  it('narrows unknown status strings with isJobStatus', () => {
    expect(isJobStatus('quality_check')).toBe(true);
    expect(isJobStatus('shipped')).toBe(false);
    expect(isJobStatus(42)).toBe(false);
    const error = captureError(() => parseJobStatus('shipped'));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(parseJobStatus('ready')).toBe('ready');
    expect(parseProcessType('risograph')).toBe('risograph');
  });
});

/* -------------------------------------------------------------------------- */
/* Domain errors                                                              */
/* -------------------------------------------------------------------------- */

describe('DomainError', () => {
  it('maps codes to HTTP statuses and API envelopes', () => {
    const validation = captureError(() => assertPositiveNumber(-1, 'quantity'));
    expect(validation.code).toBe('VALIDATION_ERROR');
    expect(validation.status).toBe(400);
    expect(validation.toApiError()).toMatchObject({ code: 'VALIDATION_ERROR' });

    const missing = notFoundError('job', 99);
    expect(missing.status).toBe(404);
    expect(missing.message).toBe('Job 99 was not found');
    expect(missing.toApiError()).toEqual({
      code: 'NOT_FOUND',
      message: 'Job 99 was not found',
      details: { entity: 'job', id: 99 },
    });
    expect(isDomainError(missing)).toBe(true);
    expect(isDomainError(new Error('nope'))).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Interval overlap                                                           */
/* -------------------------------------------------------------------------- */

describe('interval overlap', () => {
  it('treats touching intervals as non-conflicting', () => {
    expect(
      intervalsOverlap(
        { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' },
        { startsAt: '2026-10-12T11:00:00Z', endsAt: '2026-10-12T13:00:00Z' },
      ),
    ).toBe(false);
    expect(
      isoIntervalsOverlap(
        '2026-10-12T11:00:00Z',
        '2026-10-12T13:00:00Z',
        '2026-10-12T09:00:00Z',
        '2026-10-12T11:00:00Z',
      ),
    ).toBe(false);
    expect(
      isoIntervalsOverlap(
        '2026-10-12T09:00',
        '2026-10-12T11:00',
        '2026-10-12T08:00',
        '2026-10-12T09:00',
      ),
    ).toBe(false);
  });

  it('detects full, partial and contained overlaps in both orders', () => {
    const window = { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' };
    const cases = [
      { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' },
      { startsAt: '2026-10-12T09:30:00Z', endsAt: '2026-10-12T10:30:00Z' },
      { startsAt: '2026-10-12T10:30:00Z', endsAt: '2026-10-12T12:00:00Z' },
      { startsAt: '2026-10-12T08:00:00Z', endsAt: '2026-10-12T09:30:00Z' },
      { startsAt: '2026-10-12T10:59:59.999Z', endsAt: '2026-10-12T12:00:00Z' },
      { startsAt: '2026-10-12T08:00:00Z', endsAt: '2026-10-12T12:00:00Z' },
    ];
    for (const candidate of cases) {
      expect(intervalsOverlap(window, candidate)).toBe(true);
      expect(intervalsOverlap(candidate, window)).toBe(true);
    }
  });

  it('rejects invalid intervals instead of coercing them', () => {
    const reversed = captureError(() =>
      intervalsOverlap(
        { startsAt: '2026-10-12T11:00:00Z', endsAt: '2026-10-12T09:00:00Z' },
        { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' },
      ),
    );
    expect(reversed.code).toBe('VALIDATION_ERROR');

    const zeroLength = captureError(() =>
      intervalsOverlap(
        { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T09:00:00Z' },
        { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' },
      ),
    );
    expect(zeroLength.code).toBe('VALIDATION_ERROR');

    const garbage = captureError(() =>
      intervalsOverlap(
        { startsAt: 'not-a-date', endsAt: '2026-10-12T11:00:00Z' },
        { startsAt: '2026-10-12T09:00:00Z', endsAt: '2026-10-12T11:00:00Z' },
      ),
    );
    expect(garbage.code).toBe('VALIDATION_ERROR');
    expect(garbage.details).toMatchObject({ field: 'startsAt' });
  });

  it('measures duration in hours', () => {
    expect(hoursBetween('2026-10-12T09:00', '2026-10-12T11:00')).toBe(2);
    expect(hoursBetween('2026-10-12T09:00:00Z', '2026-10-12T09:30:00Z')).toBe(0.5);
  });
});

/* -------------------------------------------------------------------------- */
/* Date and number validation                                                 */
/* -------------------------------------------------------------------------- */

describe('ISO date and timestamp validation', () => {
  it('accepts real calendar dates only', () => {
    expect(isValidIsoDate('2026-10-12')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2026-10-00')).toBe(false);
    expect(isValidIsoDate('2026-1-01')).toBe(false);
    expect(isValidIsoDate('26-10-12')).toBe(false);
    expect(isValidIsoDate('2026-10-12T09:00')).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
  });

  it('accepts ISO timestamps with optional timezone and fractional seconds', () => {
    expect(isValidIsoDateTime('2026-10-12T09:00')).toBe(true);
    expect(isValidIsoDateTime('2026-10-12T09:00:00')).toBe(true);
    expect(isValidIsoDateTime('2026-10-12T09:00:00Z')).toBe(true);
    expect(isValidIsoDateTime('2026-10-12T09:00:00.123Z')).toBe(true);
    expect(isValidIsoDateTime('2026-10-12T09:00:00.1+02:00')).toBe(true);
    expect(isValidIsoDateTime('2026-10-12 09:00')).toBe(false);
    expect(isValidIsoDateTime('2026-10-12')).toBe(false);
    expect(isValidIsoDateTime('2026-10-12T24:00')).toBe(false);
    expect(isValidIsoDateTime('2026-10-12T09:60')).toBe(false);
    expect(isValidIsoDateTime('2026-02-30T09:00')).toBe(false);
    expect(isValidIsoDateTime('yesterday')).toBe(false);
    expect(isValidIsoDateTime(1728723600000)).toBe(false);
  });

  it('parses missing timezones as UTC and canonicalizes output', () => {
    expect(parseIsoInstant('2026-10-12T09:00')).toBe(Date.UTC(2026, 9, 12, 9, 0, 0));
    expect(parseIsoInstant('2026-10-12T09:00:00Z')).toBe(Date.UTC(2026, 9, 12, 9, 0, 0));
    expect(parseIsoInstant('2026-10-12T09:00:00.000Z')).toBe(Date.UTC(2026, 9, 12, 9, 0, 0));
    expect(parseIsoInstant('2026-10-12T11:00:00+02:00')).toBe(Date.UTC(2026, 9, 12, 9, 0, 0));
    expect(parseIsoInstant('2026-10-12T09:00:00.5Z')).toBe(
      Date.UTC(2026, 9, 12, 9, 0, 0) + 500,
    );
    expect(parseIsoInstant('nope')).toBeNull();
    expect(toUtcIsoString('2026-10-12T09:00', 'startsAt')).toBe('2026-10-12T09:00:00.000Z');

    const error = captureError(() => requireIsoInstant('nope', 'endsAt'));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toMatchObject({ field: 'endsAt' });
  });
});

describe('primitive validation', () => {
  it('validates positive and non-negative numbers', () => {
    expect(isPositiveNumber(1)).toBe(true);
    expect(isPositiveNumber(0.5)).toBe(true);
    expect(isPositiveNumber(0)).toBe(false);
    expect(isPositiveNumber(-1)).toBe(false);
    expect(isPositiveNumber(Number.NaN)).toBe(false);
    expect(isPositiveNumber(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isPositiveNumber('5')).toBe(false);
    expect(isPositiveNumber(null)).toBe(false);
    expect(isNonNegativeNumber(0)).toBe(true);
    expect(isNonNegativeNumber(-0.1)).toBe(false);
    expect(assertPositiveNumber(12.5, 'quantity')).toBe(12.5);
    expect(assertPositiveInteger(3, 'quantity')).toBe(3);
    expect(captureError(() => assertPositiveInteger(1.5, 'quantity')).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(assertNonNegativeNumber(0, 'onHand')).toBe(0);
    expect(captureError(() => assertNonNegativeNumber(-2, 'onHand')).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('validates non-empty strings and emails', () => {
    expect(assertNonEmptyString('  Nordwind  ', 'name')).toBe('Nordwind');
    expect(captureError(() => assertNonEmptyString('   ', 'name')).code).toBe('VALIDATION_ERROR');
    expect(captureError(() => assertNonEmptyString(5, 'name')).code).toBe('VALIDATION_ERROR');
    expect(isValidEmail('studio@nordwind.example')).toBe(true);
    expect(isValidEmail('studio@nordwind')).toBe(false);
    expect(isValidEmail('not-an-email')).toBe(false);
  });

  it('asserts enum membership with useful details', () => {
    expect(assertOneOf('digital', PROCESS_TYPES, 'process')).toBe('digital');
    const error = captureError(() => assertOneOf('offset', PROCESS_TYPES, 'process'));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toMatchObject({ field: 'process', value: 'offset' });
  });

  it('computes stock metrics with an inclusive low-stock threshold', () => {
    expect(computeStockMetrics(300, 260, 150)).toEqual({
      reserved: 260,
      available: 40,
      lowStock: true,
    });
    expect(computeStockMetrics(300, 150, 150).lowStock).toBe(true);
    expect(computeStockMetrics(300, 149, 150).lowStock).toBe(false);
    expect(computeStockMetrics(10, 25, 5)).toEqual({
      reserved: 25,
      available: 0,
      lowStock: true,
    });
    expect(isLowStock(150, 150)).toBe(true);
    expect(isLowStock(151, 150)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Seeding and read models                                                    */
/* -------------------------------------------------------------------------- */

describe('database seeding', () => {
  it('seeds deterministic data into an empty database', () => {
    const database = memoryDatabase();
    expect(database.listClients()).toHaveLength(SEED.clients.length);
    expect(database.listJobs()).toHaveLength(SEED.jobs.length);
    expect(database.listPresses()).toHaveLength(SEED.presses.length);
    expect(database.listMaterials()).toHaveLength(SEED.materials.length);
    expect(database.listBookings()).toHaveLength(SEED.bookings.length);
    expect(database.listReservations()).toHaveLength(SEED.reservations.length);
    expect(database.listRecentActivity(100)).toHaveLength(SEED.activity.length);
    expect(database.listClients().find((client) => client.id === 1)).toMatchObject({
      name: 'Nordwind Print Collective',
      createdAt: '2026-09-18T09:15:00.000Z',
    });
    expect(database.listClients().map((client) => client.name)).toEqual([
      'Atlas Coffee Roasters',
      'Cedar & Salt Publishing',
      'Meridian Arts Festival',
      'Nordwind Print Collective',
    ]);
  });

  it('covers every required status and keeps seeds stable across calls', () => {
    const database = memoryDatabase();
    const statuses = new Set(database.listJobs().map((job) => job.status));
    expect(statuses).toEqual(
      new Set(['draft', 'quoted', 'scheduled', 'in_progress', 'quality_check', 'ready']),
    );
    expect(database.seedIfEmpty()).toBe(false);
    expect(database.seedIfEmpty()).toBe(false);
    expect(database.listClients()).toHaveLength(SEED.clients.length);
    expect(database.listJobs()).toHaveLength(SEED.jobs.length);
  });

  it('supports unseeded databases that can be seeded explicitly', () => {
    const database = memoryDatabase(false);
    expect(database.listClients()).toHaveLength(0);
    expect(database.listJobs()).toHaveLength(0);
    expect(database.seedIfEmpty()).toBe(true);
    expect(database.listClients()).toHaveLength(SEED.clients.length);
  });

  it('exposes the conflict window and low-stock material used by E2E tests', () => {
    const database = memoryDatabase();
    const conflictBookings = database.listBookings({
      pressId: SEED_CONFLICT.pressId,
      status: 'active',
    });
    const conflict = conflictBookings.find((booking) => booking.id === SEED_CONFLICT.bookingId);
    expect(conflict).toMatchObject({
      jobId: SEED_CONFLICT.jobId,
      startsAt: SEED_CONFLICT.startsAt,
      endsAt: SEED_CONFLICT.endsAt,
      pressName: SEED_CONFLICT.pressName,
    });

    const lowStock = database
      .listMaterials()
      .find((material) => material.id === SEED_LOW_STOCK.materialId);
    expect(lowStock).toMatchObject({
      sku: SEED_LOW_STOCK.sku,
      available: SEED_LOW_STOCK.available,
      reorderPoint: SEED_LOW_STOCK.reorderPoint,
      lowStock: true,
    });
    const lowStockMaterials = database
      .listMaterials()
      .filter((material: Material) => material.lowStock);
    expect(lowStockMaterials.map((material) => material.id)).toEqual([
      SEED_LOW_STOCK.materialId,
    ]);
  });

  it('defaults to .data/inkline.sqlite', () => {
    expect(DEFAULT_DATABASE_FILE).toBe('.data/inkline.sqlite');
  });
});

describe('queries and filters', () => {
  it('filters, searches and sorts jobs', () => {
    const database = memoryDatabase();
    expect(database.listJobs({ status: 'quoted' }).map((job) => job.code)).toEqual(['JOB-2002']);
    expect(database.listJobs({ process: 'digital' }).map((job) => job.code)).toEqual([
      'JOB-2004',
      'JOB-2005',
    ]);
    expect(database.listJobs({ search: 'atlas' })).toHaveLength(2);
    expect(database.listJobs({ search: 'wayfinding' }).map((job) => job.code)).toEqual([
      'JOB-2003',
    ]);
    expect(database.listJobs({ dueBefore: '2026-10-13' }).map((job) => job.code)).toEqual([
      'JOB-2004',
      'JOB-2005',
    ]);
    expect(database.listJobs({ dueAfter: '2026-10-15' }).map((job) => job.code)).toEqual([
      'JOB-2006',
      'JOB-2002',
      'JOB-2001',
    ]);
    expect(database.listJobs({ clientId: 2 })).toHaveLength(2);
    const sorted = database.listJobs().map((job) => job.dueDate);
    expect(sorted).toEqual([...sorted].sort());
  });

  it('returns joined job detail with bookings, reservations and activity', () => {
    const database = memoryDatabase();
    const job = database.getJob(3);
    expect(job).not.toBeNull();
    expect(job).toMatchObject({
      code: 'JOB-2003',
      clientName: 'Meridian Arts Festival',
      status: 'scheduled',
      quantity: 1200,
    });
    expect(job?.bookings).toHaveLength(1);
    expect(job?.bookings[0]).toMatchObject({ pressName: 'Verde SP-20' });
    expect(job?.reservations).toHaveLength(1);
    expect(job?.reservations[0]).toMatchObject({ materialName: 'Mohawk Superfine Eggshell 270gsm' });
    expect(job?.activity.length).toBeGreaterThanOrEqual(2);
    expect(database.getJobByCode('JOB-2005')?.id).toBe(5);
    expect(database.getJob(999)).toBeNull();
    expect(database.getJobByCode('JOB-9999')).toBeNull();
    expect(captureError(() => database.getJob(0)).code).toBe('VALIDATION_ERROR');
  });

  it('searches clients and filters bookings by window', () => {
    const database = memoryDatabase();
    expect(database.listClients({ search: 'nord' }).map((client) => client.id)).toEqual([1]);
    expect(database.listClients({ search: 'zzz' })).toHaveLength(0);
    expect(database.listBookings({ status: 'active' })).toHaveLength(4);
    expect(database.listBookings({ pressId: 1, status: 'active' })).toHaveLength(2);
    const dayWindow = database.listBookings({
      from: '2026-10-12T00:00:00Z',
      to: '2026-10-13T00:00:00Z',
    });
    expect(dayWindow.map((booking: Booking) => booking.id)).toEqual([1]);
    expect(database.getBooking(1)?.jobCode).toBe('JOB-2003');
    expect(database.getBooking(999)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Transactions and domain rules                                              */
/* -------------------------------------------------------------------------- */

describe('booking conflict rules', () => {
  it('rejects an overlapping active booking on the same press', () => {
    const database = memoryDatabase();
    const error = captureError(() =>
      database.createBooking({
        jobId: 1,
        pressId: SEED_CONFLICT.pressId,
        startsAt: '2026-10-12T09:30',
        endsAt: '2026-10-12T10:30',
      }),
    );
    expect(error.code).toBe('BOOKING_CONFLICT');
    expect(error.status).toBe(409);
    expect(error.details).toMatchObject({
      resource: 'press',
      pressId: SEED_CONFLICT.pressId,
      conflictingBookingId: SEED_CONFLICT.bookingId,
    });
    expect(database.listBookings({ pressId: 1, status: 'active' })).toHaveLength(2);
  });

  it('rejects an overlapping active booking on the same job, even on another press', () => {
    const database = memoryDatabase();
    const error = captureError(() =>
      database.createBooking({
        jobId: SEED_CONFLICT.jobId,
        pressId: 2,
        startsAt: '2026-10-12T10:00:00Z',
        endsAt: '2026-10-12T10:30:00Z',
      }),
    );
    expect(error.code).toBe('BOOKING_CONFLICT');
    expect(error.details).toMatchObject({ resource: 'job', jobId: SEED_CONFLICT.jobId });
  });

  it('allows touching intervals and cancel-then-rebook flows', () => {
    const database = memoryDatabase();
    const touching = database.createBooking({
      jobId: 1,
      pressId: 1,
      startsAt: SEED_CONFLICT.endsAt,
      endsAt: '2026-10-12T12:00:00Z',
    });
    expect(touching.status).toBe('active');
    expect(touching.startsAt).toBe('2026-10-12T11:00:00.000Z');

    const cancelled = database.cancelBooking(touching.id);
    expect(cancelled.status).toBe('cancelled');
    const rebooked = database.createBooking({
      jobId: 1,
      pressId: 1,
      startsAt: SEED_CONFLICT.endsAt,
      endsAt: '2026-10-12T12:00:00Z',
    });
    expect(rebooked.status).toBe('active');

    const doubleCancel = captureError(() => database.cancelBooking(touching.id));
    expect(doubleCancel.code).toBe('VALIDATION_ERROR');
  });

  it('validates booking payloads and refuses terminal jobs', () => {
    const database = memoryDatabase();
    expect(
      captureError(() =>
        database.createBooking({
          jobId: 1,
          pressId: 1,
          startsAt: '2026-10-12T11:00:00Z',
          endsAt: '2026-10-12T09:00:00Z',
        }),
      ).code,
    ).toBe('VALIDATION_ERROR');
    expect(
      captureError(() =>
        database.createBooking({
          jobId: 1,
          pressId: 1,
          startsAt: 'tomorrow',
          endsAt: '2026-10-12T11:00:00Z',
        }),
      ).code,
    ).toBe('VALIDATION_ERROR');
    expect(
      captureError(() =>
        database.createBooking({
          jobId: 999,
          pressId: 1,
          startsAt: '2026-10-20T09:00:00Z',
          endsAt: '2026-10-20T10:00:00Z',
        }),
      ).code,
    ).toBe('NOT_FOUND');
    expect(
      captureError(() =>
        database.createBooking({
          jobId: 1,
          pressId: 999,
          startsAt: '2026-10-20T09:00:00Z',
          endsAt: '2026-10-20T10:00:00Z',
        }),
      ).code,
    ).toBe('NOT_FOUND');

    database.transitionJob(6, 'delivered');
    const terminal = captureError(() =>
      database.createBooking({
        jobId: 6,
        pressId: 3,
        startsAt: '2026-10-20T09:00:00Z',
        endsAt: '2026-10-20T10:00:00Z',
      }),
    );
    expect(terminal.code).toBe('VALIDATION_ERROR');
  });
});

describe('reservation stock rules', () => {
  it('enforces sum(active reservations) + quantity <= on_hand', () => {
    const database = memoryDatabase();
    const materialId = SEED_LOW_STOCK.materialId;

    const exact = database.createReservation({ jobId: 1, materialId, quantity: 40 });
    expect(exact.status).toBe('active');
    expect(database.getMaterial(materialId)?.available).toBe(0);

    const oversell = captureError(() =>
      database.createReservation({ jobId: 1, materialId, quantity: 1 }),
    );
    expect(oversell.code).toBe('INSUFFICIENT_STOCK');
    expect(oversell.status).toBe(409);
    expect(oversell.details).toMatchObject({ materialId, requested: 1, available: 0 });

    const released = database.releaseReservation(exact.id);
    expect(released.status).toBe('released');
    expect(released.releasedAt).not.toBeNull();
    expect(database.getMaterial(materialId)?.available).toBe(40);

    const again = database.createReservation({ jobId: 1, materialId, quantity: 40 });
    expect(again.status).toBe('active');
    expect(captureError(() => database.releaseReservation(exact.id)).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('rejects invalid quantities, unknown records and terminal jobs', () => {
    const database = memoryDatabase();
    expect(
      captureError(() => database.createReservation({ jobId: 1, materialId: 1, quantity: 0 }))
        .code,
    ).toBe('VALIDATION_ERROR');
    expect(
      captureError(() => database.createReservation({ jobId: 1, materialId: 1, quantity: -5 }))
        .code,
    ).toBe('VALIDATION_ERROR');
    expect(
      captureError(() =>
        database.createReservation({ jobId: 1, materialId: 999, quantity: 5 }),
      ).code,
    ).toBe('NOT_FOUND');
    database.transitionJob(6, 'delivered');
    expect(
      captureError(() => database.createReservation({ jobId: 6, materialId: 1, quantity: 5 }))
        .code,
    ).toBe('VALIDATION_ERROR');
  });
});

describe('job lifecycle mutations', () => {
  it('walks a job from draft to delivered and records activity', () => {
    const database = memoryDatabase();
    const before = database.getJob(1)?.activity.length ?? 0;

    expect(database.transitionJob(1, 'quoted').status).toBe('quoted');
    expect(database.transitionJob(1, 'scheduled').status).toBe('scheduled');
    expect(database.transitionJob(1, 'in_progress').status).toBe('in_progress');
    expect(database.transitionJob(1, 'quality_check').status).toBe('quality_check');
    expect(database.transitionJob(1, 'ready').status).toBe('ready');
    const delivered = database.transitionJob(1, 'delivered', { note: 'Handed to courier' });
    expect(delivered.status).toBe('delivered');
    expect(delivered.deliveredAt).not.toBeNull();

    const after = database.getJob(1);
    expect(after?.activity.length).toBe(before + 6);
    expect(after?.activity[0]?.type).toBe('job_status_changed');
    expect(after?.activity[0]?.message).toContain('moved from ready to delivered');
    expect(after?.activity[0]?.message).toContain('Handed to courier');
  });

  it('rejects invalid transitions and unknown jobs', () => {
    const database = memoryDatabase();
    const skip = captureError(() => database.transitionJob(1, 'ready'));
    expect(skip.code).toBe('INVALID_TRANSITION');
    expect(skip.details).toEqual({
      from: 'draft',
      to: 'ready',
      allowed: ['quoted', 'cancelled'],
    });

    expect(captureError(() => database.transitionJob(1, 'draft')).code).toBe(
      'INVALID_TRANSITION',
    );
    expect(
      captureError(() => database.transitionJob(1, 'bogus' as JobStatus)).code,
    ).toBe('VALIDATION_ERROR');
    expect(captureError(() => database.transitionJob(999, 'quoted')).code).toBe('NOT_FOUND');

    database.transitionJob(2, 'cancelled');
    expect(captureError(() => database.transitionJob(2, 'draft')).code).toBe(
      'INVALID_TRANSITION',
    );

    expect(database.updateJobStatus(1, 'quoted').status).toBe('quoted');
  });

  it('creates and updates jobs with validation and activity', () => {
    const database = memoryDatabase();
    const created = database.createJob(validJobPayload());
    expect(created).toMatchObject({
      code: 'JOB-2007',
      status: 'draft',
      clientName: 'Nordwind Print Collective',
      quantity: 100,
    });
    expect(database.listJobs()).toHaveLength(SEED.jobs.length + 1);

    const updated = database.updateJob(created.id, {
      title: 'Revised proof run',
      quantity: 150,
      dueDate: '2026-10-25',
    });
    expect(updated).toMatchObject({ title: 'Revised proof run', quantity: 150 });
    expect(updated.activity[0]?.type).toBe('job_updated');

    expect(captureError(() => database.createJob(validJobPayload({ dueDate: '2026-02-30' }))).code).toBe('VALIDATION_ERROR');
    expect(captureError(() => database.createJob(validJobPayload({ quantity: 0 }))).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      captureError(() => database.createJob(validJobPayload({ clientId: 999 }))).code,
    ).toBe('NOT_FOUND');
    expect(captureError(() => database.createJob(validJobPayload({ process: 'offset' as never }))).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('creates, validates and updates clients with activity', () => {
    const database = memoryDatabase();
    const created = database.createClient({
      name: '  Harbor Letterpress  ',
      email: 'hello@harbor.example',
      company: 'Harbor Co',
    });
    expect(created).toMatchObject({
      id: SEED.clients.length + 1,
      name: 'Harbor Letterpress',
      email: 'hello@harbor.example',
      phone: null,
    });
    expect(database.listRecentActivity(1)[0]?.message).toContain('Harbor Letterpress');

    const updated = database.updateClient(created.id, { phone: '+1 555 000 1111', email: null });
    expect(updated.phone).toBe('+1 555 000 1111');
    expect(updated.email).toBeNull();
    expect(database.listRecentActivity(1)[0]?.type).toBe('client_updated');

    expect(captureError(() => database.createClient({ name: '   ' })).code).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      captureError(() => database.createClient({ name: 'Bad', email: 'not-an-email' })).code,
    ).toBe('VALIDATION_ERROR');
    expect(captureError(() => database.updateClient(999, { name: 'Ghost' })).code).toBe(
      'NOT_FOUND',
    );
    expect(captureError(() => database.getClient(0)).code).toBe('VALIDATION_ERROR');
  });

  it('creates materials and rejects duplicate skus', () => {
    const database = memoryDatabase();
    const material = database.createMaterial({
      name: 'Neenah Classic Crest 110lb',
      sku: 'PAP-110-NC',
      unit: 'sheets',
      onHand: 750,
      reorderPoint: 100,
    });
    expect(material).toMatchObject({ reserved: 0, available: 750, lowStock: false });
    expect(database.listRecentActivity(1)[0]?.type).toBe('material_created');

    const duplicate = captureError(() =>
      database.createMaterial({
        name: 'Copy',
        sku: 'PAP-110-NC',
        unit: 'sheets',
        onHand: 10,
        reorderPoint: 1,
      }),
    );
    expect(duplicate.code).toBe('DUPLICATE');
    expect(duplicate.status).toBe(409);

    expect(
      captureError(() =>
        database.createMaterial({
          name: 'Bad unit',
          sku: 'PAP-BAD',
          unit: 'crates' as never,
          onHand: 10,
          reorderPoint: 1,
        }),
      ).code,
    ).toBe('VALIDATION_ERROR');
  });
});

/* -------------------------------------------------------------------------- */
/* Aggregates and reporting                                                   */
/* -------------------------------------------------------------------------- */

describe('dashboard and analytics', () => {
  it('summarizes the desk', () => {
    const database = memoryDatabase();
    const summary = database.getDashboardSummary();
    expect(summary.totalClients).toBe(4);
    expect(summary.totalJobs).toBe(6);
    expect(summary.activeBookings).toBe(4);
    const statusTotal = Object.values(summary.jobsByStatus).reduce(
      (total, count) => total + count,
      0,
    );
    expect(statusTotal).toBe(6);
    expect(summary.activeJobs).toBe(6);
    expect(summary.lowStockMaterials.map((material) => material.id)).toEqual([3]);
    expect(summary.recentActivity).toHaveLength(8);
    expect(summary.recentActivity[0]?.createdAt).toBe('2026-10-11T08:20:00.000Z');
    expect(summary.upcomingBookings.length).toBeLessThanOrEqual(5);
    for (const job of summary.dueSoon) {
      expect(isTerminalJobStatus(job.status)).toBe(false);
    }
  });

  it('aggregates jobs by status, process and delivery quality', () => {
    const database = memoryDatabase();
    const analytics = database.getAnalyticsSummary();
    expect(analytics.totalJobs).toBe(6);
    expect(analytics.jobsByProcess).toEqual({ screen_print: 3, digital: 2, risograph: 1 });
    expect(analytics.cancelledJobs).toBe(0);
    expect(analytics.completedJobs).toBe(0);
    expect(analytics.onTimeDeliveryRate).toBeNull();
    expect(analytics.averageTurnaroundDays).toBeNull();
    expect(analytics.pressUtilization).toHaveLength(3);
    expect(analytics.materialUsage[0]).toMatchObject({
      materialId: 1,
      reservedQuantity: 1200,
    });
    expect(analytics.activeBookings).toBe(4);

    database.transitionJob(6, 'delivered');
    const afterDelivery = database.getAnalyticsSummary();
    expect(afterDelivery.completedJobs).toBe(1);
    expect(afterDelivery.onTimeDeliveries).toBeLessThanOrEqual(1);
    expect(afterDelivery.onTimeDeliveryRate).not.toBeNull();
    expect(afterDelivery.averageTurnaroundDays).not.toBeNull();
  });

  it('produces CSV-ready job rows with joined press names', () => {
    const database = memoryDatabase();
    const rows = database.listJobCsvRows();
    expect(rows).toHaveLength(6);
    expect(Object.keys(rows[0] ?? {})).toEqual([
      'code',
      'client',
      'title',
      'process',
      'status',
      'quantity',
      'dueDate',
      'press',
      'createdAt',
      'updatedAt',
    ]);
    const signage = rows.find((row) => row.code === 'JOB-2003');
    expect(signage).toMatchObject({
      client: 'Meridian Arts Festival',
      press: 'Verde SP-20',
      status: 'scheduled',
      dueDate: '2026-10-14',
    });
    expect(database.listJobCsvRows({ status: 'draft' })).toHaveLength(1);

    const recent = database.listRecentActivity(3);
    expect(recent).toHaveLength(3);
    expect(captureError(() => database.listRecentActivity(0)).code).toBe('VALIDATION_ERROR');
  });
});

/* -------------------------------------------------------------------------- */
/* Persistence                                                                */
/* -------------------------------------------------------------------------- */

describe('persistence', () => {
  it('creates parent directories, survives close/reopen and never re-seeds', () => {
    const filename = tempDatabasePath();
    const first = createDatabase(filename);
    openDatabases.push(first);
    expect(fs.existsSync(filename)).toBe(true);

    const client = first.createClient({ name: 'Reopen Letterpress' });
    const job = first.createJob(validJobPayload({ clientId: client.id }));
    first.transitionJob(job.id, 'quoted');
    cleanupDatabase(first);

    const second = createDatabase(filename);
    openDatabases.push(second);
    expect(second.listClients()).toHaveLength(SEED.clients.length + 1);
    expect(second.listJobs()).toHaveLength(SEED.jobs.length + 1);
    expect(second.listRecentActivity(100)).toHaveLength(SEED.activity.length + 3);
    const reopenedClient = second
      .listClients()
      .find((candidate) => candidate.id === client.id);
    expect(reopenedClient?.name).toBe('Reopen Letterpress');
    const reopenedJob = second.getJob(job.id);
    expect(reopenedJob?.status).toBe('quoted');
    expect(reopenedJob?.code).toBe('JOB-2007');
    cleanupDatabase(second);
  });
});

/* -------------------------------------------------------------------------- */
/* Cleanup                                                                    */
/* -------------------------------------------------------------------------- */

afterAll(() => {
  for (const database of [...openDatabases]) {
    cleanupDatabase(database);
  }
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
