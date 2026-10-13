/**
 * Benchflow domain and store unit tests.
 *
 * The pure helpers in `src/server/domain.ts` encode the product rules that the
 * API and UI rely on (half-open time ranges, the booking status graph,
 * certification expiry, derived availability and fractional-hour pricing).
 * They are exercised directly, without HTTP or SQLite, so every failure points
 * at the rule itself. A focused store section then proves the same rules hold
 * when a real `BenchflowStore` mutates a temporary SQLite file under
 * `.tmp/tests`; each file has a unique name and is removed in `finally` or
 * `afterAll`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { BookingStatus, CreateBookingInput } from '../../src/shared/contracts';
import {
  DomainError,
  assertValidTimeRange,
  calculateAvailable,
  calculateBookingCost,
  findTimeConflict,
  isAllowedBookingTransition,
  isCertificationValid,
} from '../../src/server/domain';
import { openDatabase } from '../../src/server/db';
import { BenchflowStore } from '../../src/server/store';

/* -------------------------------------------------------------------------- */
/* Temporary database helpers                                                 */
/* -------------------------------------------------------------------------- */

const TESTS_TMP_DIR = path.resolve(process.cwd(), '.tmp', 'tests');
const tempFiles = new Set<string>();
let fileCounter = 0;

/** Creates a unique SQLite path under `.tmp/tests`, never a repository database. */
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

/** Runs `fn` against a freshly seeded store, then always closes and deletes the file. */
function withStore(label: string, fn: (store: BenchflowStore, file: string) => void): void {
  const file = uniqueDatabasePath(label);
  const db = openDatabase(file);
  try {
    const store = new BenchflowStore(db);
    fn(store, file);
  } finally {
    db.close();
    removeDatabaseFile(file);
  }
}

function captureDomainError(fn: () => unknown): DomainError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }
  throw new Error('Expected the call to throw a DomainError');
}

/* -------------------------------------------------------------------------- */
/* Shared fixtures                                                            */
/* -------------------------------------------------------------------------- */

const RANGE_START = '2026-10-15T09:00:00.000Z';
const RANGE_END = '2026-10-15T10:00:00.000Z';

const BOOKING_STATUSES: readonly BookingStatus[] = [
  'requested',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
];

/** The one transition graph the product allows (all other edges are rejected). */
const ALLOWED_TRANSITIONS: ReadonlyArray<readonly [BookingStatus, BookingStatus]> = [
  ['requested', 'confirmed'],
  ['requested', 'cancelled'],
  ['confirmed', 'checked_in'],
  ['confirmed', 'cancelled'],
  ['confirmed', 'no_show'],
  ['checked_in', 'completed'],
  ['checked_in', 'cancelled'],
];

function isAllowedEdge(from: BookingStatus, to: BookingStatus): boolean {
  return ALLOWED_TRANSITIONS.some(([a, b]) => a === from && b === to);
}

/* -------------------------------------------------------------------------- */
/* assertValidTimeRange                                                       */
/* -------------------------------------------------------------------------- */

describe('assertValidTimeRange', () => {
  it('accepts an ordered ISO interval and returns no error', () => {
    expect(() => assertValidTimeRange(RANGE_START, RANGE_END)).not.toThrow();
    expect(() =>
      assertValidTimeRange('2026-10-15T09:00:00.000Z', '2026-10-15T09:01:00.000Z'),
    ).not.toThrow();
  });

  it('rejects zero-length and reversed intervals with VALIDATION_ERROR', () => {
    for (const [start, end] of [
      [RANGE_START, RANGE_START],
      ['2026-10-15T10:00:00.000Z', '2026-10-15T09:00:00.000Z'],
    ] as const) {
      const error = captureDomainError(() => assertValidTimeRange(start, end));
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.status).toBe(400);
      expect(error.message.length).toBeGreaterThan(0);
    }
  });

  it('rejects missing and unparsable timestamps', () => {
    for (const [start, end] of [
      ['', RANGE_END],
      [RANGE_START, ''],
      ['not-a-date', RANGE_END],
      [RANGE_START, '2026-13-45T99:99:99.000Z'],
      ['yesterday', 'tomorrow'],
    ] as const) {
      const error = captureDomainError(() => assertValidTimeRange(start, end));
      expect(error.code).toBe('VALIDATION_ERROR');
    }
  });
});

/* -------------------------------------------------------------------------- */
/* findTimeConflict                                                           */
/* -------------------------------------------------------------------------- */

describe('findTimeConflict', () => {
  it('reports no conflict when the candidate only touches an existing range', () => {
    const morning = { startAt: '2026-10-15T09:00:00.000Z', endAt: '2026-10-15T10:00:00.000Z' };
    const afternoon = { startAt: '2026-10-15T11:00:00.000Z', endAt: '2026-10-15T12:00:00.000Z' };

    // Candidate starts exactly when the existing booking ends.
    expect(
      findTimeConflict('2026-10-15T10:00:00.000Z', '2026-10-15T10:30:00.000Z', [morning]),
    ).toBeNull();
    // Candidate ends exactly when the existing booking starts.
    expect(
      findTimeConflict('2026-10-15T08:30:00.000Z', '2026-10-15T09:00:00.000Z', [morning]),
    ).toBeNull();
    // Candidate sits in the gap between two ranges.
    expect(
      findTimeConflict('2026-10-15T10:10:00.000Z', '2026-10-15T10:50:00.000Z', [
        morning,
        afternoon,
      ]),
    ).toBeNull();
  });

  it('returns no conflict against an empty range list', () => {
    expect(findTimeConflict(RANGE_START, RANGE_END, [])).toBeNull();
  });

  it('finds partial, identical, containing and contained overlaps', () => {
    const existing = { startAt: '2026-10-15T09:00:00.000Z', endAt: '2026-10-15T10:00:00.000Z' };
    const cases = [
      ['2026-10-15T09:30:00.000Z', '2026-10-15T10:30:00.000Z'], // overlaps the tail
      ['2026-10-15T08:30:00.000Z', '2026-10-15T09:30:00.000Z'], // overlaps the head
      ['2026-10-15T09:00:00.000Z', '2026-10-15T10:00:00.000Z'], // identical
      ['2026-10-15T08:00:00.000Z', '2026-10-15T11:00:00.000Z'], // contains the existing range
      ['2026-10-15T09:15:00.000Z', '2026-10-15T09:45:00.000Z'], // contained by the existing range
    ] as const;

    for (const [start, end] of cases) {
      const conflict = findTimeConflict(start, end, [existing]);
      expect(conflict, `${start} -> ${end} should conflict with the existing range`).toEqual(
        existing,
      );
    }
  });

  it('returns the specific conflicting range from a list of candidates', () => {
    const ranges = [
      { startAt: '2026-10-15T07:00:00.000Z', endAt: '2026-10-15T08:00:00.000Z' },
      { startAt: '2026-10-15T12:00:00.000Z', endAt: '2026-10-15T13:00:00.000Z' },
    ];

    expect(findTimeConflict('2026-10-15T06:00:00.000Z', '2026-10-15T07:30:00.000Z', ranges)).toBe(
      ranges[0],
    );
    expect(findTimeConflict('2026-10-15T12:30:00.000Z', '2026-10-15T14:00:00.000Z', ranges)).toBe(
      ranges[1],
    );
  });

  it('accepts booking-style rows that use startsAt/endsAt', () => {
    const booking = {
      id: 'booking-x',
      startsAt: '2026-10-15T09:00:00.000Z',
      endsAt: '2026-10-15T10:00:00.000Z',
    };
    expect(
      findTimeConflict('2026-10-15T09:30:00.000Z', '2026-10-15T09:45:00.000Z', [booking]),
    ).toBe(booking);
    expect(
      findTimeConflict('2026-10-15T10:00:00.000Z', '2026-10-15T10:30:00.000Z', [booking]),
    ).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Booking transition graph                                                   */
/* -------------------------------------------------------------------------- */

describe('isAllowedBookingTransition', () => {
  it('allows exactly the declared status graph', () => {
    for (const from of BOOKING_STATUSES) {
      for (const to of BOOKING_STATUSES) {
        expect(
          isAllowedBookingTransition(from, to),
          `expected ${from} -> ${to} to be allowed`,
        ).toBe(isAllowedEdge(from, to));
      }
    }
  });

  it('rejects every remaining pair, including self and terminal transitions', () => {
    for (const from of BOOKING_STATUSES) {
      for (const to of BOOKING_STATUSES) {
        if (!isAllowedEdge(from, to)) {
          expect(
            isAllowedBookingTransition(from, to),
            `expected ${from} -> ${to} to be rejected`,
          ).toBe(false);
        }
      }
    }
    // Terminal states can never move again.
    for (const terminal of ['completed', 'cancelled', 'no_show'] as const) {
      for (const to of BOOKING_STATUSES) {
        expect(isAllowedBookingTransition(terminal, to)).toBe(false);
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Certification expiry and availability                                      */
/* -------------------------------------------------------------------------- */

describe('isCertificationValid', () => {
  it('accepts a certification that expires after the booking ends', () => {
    expect(isCertificationValid('2026-12-31', '2026-10-15T18:00:00.000Z')).toBe(true);
  });

  it('accepts a certification that expires on the booking end day (boundary)', () => {
    expect(isCertificationValid('2026-10-15', '2026-10-15T18:00:00.000Z')).toBe(true);
    expect(isCertificationValid('2026-10-15', '2026-10-15T00:00:00.000Z')).toBe(true);
  });

  it('rejects an expired certification', () => {
    expect(isCertificationValid('2026-10-14', '2026-10-15T09:00:00.000Z')).toBe(false);
    expect(isCertificationValid('2020-01-01', '2026-10-15T09:00:00.000Z')).toBe(false);
  });
});

describe('calculateAvailable', () => {
  it('derives availability as onHand minus reserved', () => {
    expect(calculateAvailable(12, 5)).toBe(7);
    expect(calculateAvailable(0, 0)).toBe(0);
    expect(calculateAvailable(4, 4)).toBe(0);
    expect(calculateAvailable(10.5, 2.25)).toBeCloseTo(8.25, 5);
    expect(calculateAvailable(3, 5)).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Booking cost                                                               */
/* -------------------------------------------------------------------------- */

describe('calculateBookingCost', () => {
  it('charges fractional hours at the machine rate', () => {
    expect(calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T11:00:00.000Z', 40)).toBe(
      80,
    );
    expect(calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T10:30:00.000Z', 40)).toBe(
      60,
    );
    expect(calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T09:30:00.000Z', 40)).toBe(
      20,
    );
    expect(calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T11:45:00.000Z', 20)).toBe(
      55,
    );
  });

  it('rounds monetary results to cents', () => {
    // 20 minutes at 33.00/hour is exactly 11.00; any rounding choice must keep it exact.
    expect(calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T09:20:00.000Z', 33)).toBe(
      11,
    );
  });

  it('rejects invalid ranges and non-positive rates with VALIDATION_ERROR', () => {
    const reversed = captureDomainError(() =>
      calculateBookingCost('2026-11-16T10:00:00.000Z', '2026-11-16T09:00:00.000Z', 40),
    );
    expect(reversed.code).toBe('VALIDATION_ERROR');

    for (const rate of [0, -12, Number.NaN, Number.POSITIVE_INFINITY]) {
      const error = captureDomainError(() =>
        calculateBookingCost('2026-11-16T09:00:00.000Z', '2026-11-16T10:00:00.000Z', rate),
      );
      expect(error.code, `rate ${rate}`).toBe('VALIDATION_ERROR');
    }
  });
});

/* -------------------------------------------------------------------------- */
/* BenchflowStore: seeded workshop and transactional rules                    */
/* -------------------------------------------------------------------------- */

const STORE_SLOT_START = '2026-11-20T09:00:00.000Z';
const STORE_SLOT_END = '2026-11-20T11:00:00.000Z';

function findById<T extends { id: string }>(items: readonly T[], id: string): T {
  const found = items.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Expected fixture ${id} among ${items.map((item) => item.id).join(', ')}`);
  }
  return found;
}

function storeBookingInput(overrides: Partial<CreateBookingInput> = {}): CreateBookingInput {
  return {
    memberId: 'member-ava',
    machineId: 'machine-cnc-01',
    startsAt: STORE_SLOT_START,
    endsAt: STORE_SLOT_END,
    purpose: 'Unit test booking',
    materials: [{ materialId: 'material-plywood', quantity: 2 }],
    ...overrides,
  };
}

describe('BenchflowStore seeded workshop', () => {
  it('projects the deterministic seed data with derived fields', () => {
    withStore('store-seed', (store) => {
      expect(store.listCertifications()).toHaveLength(5);

      const members = store.listMembers();
      expect(members).toHaveLength(5);
      const ava = findById(members, 'member-ava');
      expect(ava.role).toBe('manager');
      expect(ava.status).toBe('active');
      expect(ava.certifications.map((entry) => entry.certificationId)).toEqual(
        expect.arrayContaining(['cert-wood', 'cert-cnc']),
      );
      expect(ava.bookingCount).toBeGreaterThanOrEqual(1);
      expect(findById(members, 'member-cora').status).toBe('suspended');

      const machines = store.listMachines();
      expect(machines).toHaveLength(5);
      expect(findById(machines, 'machine-cnc-01')).toMatchObject({
        status: 'available',
        hourlyRate: 45,
        requiresCertificationId: 'cert-cnc',
        requiresCertificationName: 'CNC Router Operator',
      });
      expect(findById(machines, 'machine-lathe-01').status).toBe('maintenance');

      const plywood = findById(store.listMaterials(), 'material-plywood');
      expect(plywood).toMatchObject({ onHand: 24, reserved: 6, available: 18 });

      expect(store.listBookings()).toHaveLength(4);
      expect(store.listMaintenance()).toHaveLength(1);
      expect(store.listActivity(100).length).toBeGreaterThanOrEqual(12);

      expect(store.getDashboard().metrics.activeMembers).toBe(3);
      expect(store.getAnalytics().bookingCount).toBe(4);
    });
  });

  it('creates a booking, reserves materials and prices fractional hours', () => {
    withStore('store-create', (store) => {
      const before = findById(store.listMaterials(), 'material-plywood');
      const booking = store.createBooking(storeBookingInput());

      expect(booking.status).toBe('requested');
      expect(booking.memberName).toBe('Ava Chen');
      expect(booking.machineName).toBe('ShopBot CNC Router');
      expect(booking.estimatedCost).toBe(90);
      expect(booking.materials).toEqual([
        { materialId: 'material-plywood', name: 'Birch Plywood 18mm', unit: 'sheets', quantity: 2 },
      ]);

      const after = findById(store.listMaterials(), 'material-plywood');
      expect(after.onHand).toBe(before.onHand);
      expect(after.reserved).toBe(before.reserved + 2);
      expect(after.available).toBe(before.available - 2);

      expect(store.listBookings().map((entry) => entry.id)).toContain(booking.id);
      expect(store.listActivity(100).some((entry) => entry.entityId === booking.id)).toBe(true);
    });
  });

  it('rejects invalid time ranges with VALIDATION_ERROR', () => {
    withStore('store-range', (store) => {
      const reversed = captureDomainError(() =>
        store.createBooking(storeBookingInput({ endsAt: STORE_SLOT_START })),
      );
      expect(reversed.code).toBe('VALIDATION_ERROR');
    });
  });

  it('rejects machine and member overlaps while allowing touching boundaries', () => {
    withStore('store-conflict', (store) => {
      store.createBooking(storeBookingInput());

      const machineConflict = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            memberId: 'member-dee',
            startsAt: '2026-11-20T10:30:00.000Z',
            endsAt: '2026-11-20T12:00:00.000Z',
            materials: [],
          }),
        ),
      );
      expect(machineConflict.code).toBe('CONFLICT');

      const memberConflict = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            machineId: 'machine-saw-01',
            startsAt: '2026-11-20T10:00:00.000Z',
            endsAt: '2026-11-20T10:30:00.000Z',
            materials: [],
          }),
        ),
      );
      expect(memberConflict.code).toBe('CONFLICT');

      const touching = store.createBooking(
        storeBookingInput({
          startsAt: '2026-11-20T11:00:00.000Z',
          endsAt: '2026-11-20T12:00:00.000Z',
          materials: [],
        }),
      );
      expect(touching.status).toBe('requested');
    });
  });

  it('requires a certification that is valid at the booking end', () => {
    withStore('store-certification', (store) => {
      // Ben's laser certification expires 2026-10-18, before this November booking ends.
      const expired = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            memberId: 'member-ben',
            machineId: 'machine-laser-01',
            materials: [],
          }),
        ),
      );
      expect(expired.code).toBe('CERTIFICATION_REQUIRED');

      // Ava holds no laser certification at all.
      const missing = captureDomainError(() =>
        store.createBooking(storeBookingInput({ machineId: 'machine-laser-01', materials: [] })),
      );
      expect(missing.code).toBe('CERTIFICATION_REQUIRED');
    });
  });

  it('rejects suspended members and machines that are out of service', () => {
    withStore('store-eligibility', (store) => {
      // Cora's laser certification is valid until 2026-12-15; the suspension blocks her.
      const suspended = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            memberId: 'member-cora',
            machineId: 'machine-laser-01',
            materials: [],
          }),
        ),
      );
      expect(suspended.code).toBe('MEMBER_SUSPENDED');

      store.updateMachineStatus('machine-saw-01', 'maintenance');
      const unavailable = captureDomainError(() =>
        store.createBooking(storeBookingInput({ machineId: 'machine-saw-01', materials: [] })),
      );
      expect(unavailable.code).toBe('MACHINE_UNAVAILABLE');
    });
  });

  it('rejects insufficient stock after aggregating duplicate material lines', () => {
    withStore('store-stock', (store) => {
      const plywood = findById(store.listMaterials(), 'material-plywood');

      const oversized = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            materials: [{ materialId: 'material-plywood', quantity: plywood.available + 1 }],
          }),
        ),
      );
      expect(oversized.code).toBe('INSUFFICIENT_STOCK');

      // 10 + 10 sheets exceed the 18 available even though each line fits.
      const duplicated = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            materials: [
              { materialId: 'material-plywood', quantity: 10 },
              { materialId: 'material-plywood', quantity: 10 },
            ],
          }),
        ),
      );
      expect(duplicated.code).toBe('INSUFFICIENT_STOCK');

      // Neither rejection may leak a reservation.
      expect(findById(store.listMaterials(), 'material-plywood').reserved).toBe(plywood.reserved);
    });
  });

  it('moves a booking through the status graph and consumes stock exactly once', () => {
    withStore('store-lifecycle', (store) => {
      const before = findById(store.listMaterials(), 'material-plywood');
      const booking = store.createBooking(storeBookingInput());

      const invalid = captureDomainError(() => store.transitionBooking(booking.id, 'completed'));
      expect(invalid.code).toBe('INVALID_TRANSITION');

      expect(store.transitionBooking(booking.id, 'confirmed').status).toBe('confirmed');
      expect(store.transitionBooking(booking.id, 'checked_in').status).toBe('checked_in');
      expect(store.transitionBooking(booking.id, 'completed').status).toBe('completed');

      const after = findById(store.listMaterials(), 'material-plywood');
      expect(after.onHand).toBe(before.onHand - 2);
      expect(after.reserved).toBe(before.reserved);
      expect(after.available).toBe(before.available - 2);

      const terminal = captureDomainError(() => store.transitionBooking(booking.id, 'confirmed'));
      expect(terminal.code).toBe('INVALID_TRANSITION');

      const events = store.listActivity(100).filter((entry) => entry.entityId === booking.id);
      expect(events.length).toBeGreaterThanOrEqual(4);
      expect(events.some((entry) => /complet/i.test(`${entry.action} ${entry.detail}`))).toBe(true);
    });
  });

  it('releases reserved stock when a booking is cancelled', () => {
    withStore('store-cancel', (store) => {
      const before = findById(store.listMaterials(), 'material-plywood');
      const booking = store.createBooking(storeBookingInput());

      store.transitionBooking(booking.id, 'cancelled');

      const after = findById(store.listMaterials(), 'material-plywood');
      expect(after.onHand).toBe(before.onHand);
      expect(after.reserved).toBe(before.reserved);
      expect(after.available).toBe(before.available);
    });
  });

  it('rejects overlapping maintenance and blocks bookings inside a blackout', () => {
    withStore('store-maintenance', (store) => {
      const block = store.scheduleMaintenance('machine-saw-01', {
        startsAt: '2026-11-20T13:00:00.000Z',
        endsAt: '2026-11-20T15:00:00.000Z',
        reason: 'Blade replacement',
      });
      expect(block.status).toBe('scheduled');

      const overlapping = captureDomainError(() =>
        store.scheduleMaintenance('machine-saw-01', {
          startsAt: '2026-11-20T14:00:00.000Z',
          endsAt: '2026-11-20T16:00:00.000Z',
          reason: 'Second pass',
        }),
      );
      expect(overlapping.code).toBe('CONFLICT');

      // The seeded confirmed booking on the CNC runs 2026-10-15T09:00-10:30.
      const bookingClash = captureDomainError(() =>
        store.scheduleMaintenance('machine-cnc-01', {
          startsAt: '2026-10-15T09:30:00.000Z',
          endsAt: '2026-10-15T10:00:00.000Z',
          reason: 'Belt tension check',
        }),
      );
      expect(bookingClash.code).toBe('CONFLICT');

      const blackoutClash = captureDomainError(() =>
        store.createBooking(
          storeBookingInput({
            machineId: 'machine-saw-01',
            startsAt: '2026-11-20T14:00:00.000Z',
            endsAt: '2026-11-20T14:30:00.000Z',
            materials: [],
          }),
        ),
      );
      expect(blackoutClash.code).toBe('CONFLICT');
    });
  });

  it('rejects an adjustment below reserved stock and applies a valid adjustment', () => {
    withStore('store-adjust', (store) => {
      const plywood = findById(store.listMaterials(), 'material-plywood');

      const belowReserved = captureDomainError(() =>
        store.adjustMaterial('material-plywood', {
          delta: -(plywood.onHand - plywood.reserved + 1),
          reason: 'Stocktake correction',
        }),
      );
      expect(belowReserved.code).toBe('CONFLICT');
      expect(findById(store.listMaterials(), 'material-plywood').onHand).toBe(plywood.onHand);

      const increased = store.adjustMaterial('material-plywood', {
        delta: 4,
        reason: 'Restock delivery',
      });
      expect(increased.onHand).toBe(plywood.onHand + 4);
      expect(increased.reserved).toBe(plywood.reserved);
      expect(increased.available).toBe(plywood.available + 4);
      expect(
        store
          .listActivity(100)
          .some((entry) => entry.entityId === 'material-plywood' && /restock/i.test(entry.detail)),
      ).toBe(true);
    });
  });

  it('persists members across close and reopen without reseeding', () => {
    const file = uniqueDatabasePath('store-persistence');
    try {
      const first = openDatabase(file);
      const store = new BenchflowStore(first);
      const member = store.createMember({ name: 'Unit Maker', email: 'unit.maker@example.com' });
      first.close();

      const second = openDatabase(file);
      const reopened = new BenchflowStore(second);
      const members = reopened.listMembers();
      expect(members).toHaveLength(6);
      expect(members.filter((entry) => entry.email === 'unit.maker@example.com')).toHaveLength(1);
      expect(members.map((entry) => entry.id)).toContain(member.id);
      second.close();
    } finally {
      removeDatabaseFile(file);
    }
  });
});
