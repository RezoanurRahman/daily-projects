/**
 * Benchflow SQLite store.
 *
 * The single gateway to persisted data. It maps snake_case rows onto the
 * camelCase shapes in `../shared/contracts`, validates every input, enforces
 * the scheduling, certification and stock rules from `domain.ts`, and writes a
 * human-readable activity row for every mutation.
 *
 * Every write runs inside a better-sqlite3 transaction, so a booking either
 * reserves its materials, writes its activity row and appears on the schedule,
 * or nothing happens at all. All SQL is parameterized; statement objects are
 * cached because better-sqlite3 prepares them synchronously.
 */

import Database from 'better-sqlite3';

import { randomUUID } from 'node:crypto';

import { bookingsToCsv } from './csv';
import { nowIso } from './db';
import {
  BOOKING_STATUSES,
  DomainError,
  MACHINE_STATUSES,
  MEMBER_STATUSES,
  assertValidTimeRange,
  calculateAvailable,
  calculateBookingCost,
  isAllowedBookingTransition,
  isCertificationValid,
  isIsoDate,
  isIsoTimestamp,
  normalizeQuantity,
} from './domain';
import type {
  Activity,
  ActivityEntityType,
  Analytics,
  Booking,
  BookingMaterial,
  BookingStatus,
  Certification,
  CreateBookingInput,
  CreateMemberInput,
  DashboardData,
  Machine,
  MachineStatus,
  MaintenanceBlock,
  MaintenanceInput,
  Material,
  MaterialAdjustmentInput,
  Member,
  MemberCertification,
  MemberRole,
  MemberStatus,
} from '../shared/contracts';

/* -------------------------------------------------------------------------- */
/* Database row shapes                                                         */
/* -------------------------------------------------------------------------- */

interface CertificationRow {
  id: string;
  name: string;
  description: string;
}

interface MemberRow {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  joined_at: string;
}

interface MemberCertificationRow {
  member_id: string;
  certification_id: string;
  name: string;
  expires_on: string | null;
}

interface MachineRow {
  id: string;
  name: string;
  category: string;
  location: string;
  status: MachineStatus;
  requires_certification_id: string | null;
  requires_certification_name: string | null;
  description: string;
  hourly_rate: number;
  next_booking_at: string | null;
}

interface MaterialRow {
  id: string;
  name: string;
  unit: string;
  location: string;
  on_hand: number;
  reserved: number;
  reorder_point: number;
}

interface BookingRow {
  id: string;
  member_id: string;
  member_name: string;
  machine_id: string;
  machine_name: string;
  starts_at: string;
  ends_at: string;
  status: BookingStatus;
  purpose: string;
  estimated_cost: number;
  created_at: string;
  updated_at: string;
}

interface BookingMaterialRow {
  booking_id: string;
  material_id: string;
  name: string;
  unit: string;
  quantity: number;
}

interface MaintenanceRow {
  id: string;
  machine_id: string;
  machine_name: string;
  starts_at: string;
  ends_at: string;
  reason: string;
  status: MaintenanceBlock['status'];
  created_at: string;
}

interface ActivityRow {
  id: string;
  entity_type: ActivityEntityType;
  entity_id: string;
  action: string;
  detail: string;
  created_at: string;
}

interface StatusCountRow {
  status: BookingStatus;
  count: number;
}

interface TimeRow {
  starts_at: string;
  ends_at: string;
}

interface IdRow {
  id: string;
}

interface CountRow {
  count: number;
}

interface TopMachineRow {
  machine_id: string;
  machine_name: string;
  hours: number;
}

/* -------------------------------------------------------------------------- */
/* Shared SQL and small helpers                                                */
/* -------------------------------------------------------------------------- */

const BOOKING_SELECT = `
SELECT b.id, b.member_id, m.name AS member_name, b.machine_id, mc.name AS machine_name,
       b.starts_at, b.ends_at, b.status, b.purpose, b.estimated_cost, b.created_at, b.updated_at
  FROM bookings b
  JOIN members m ON m.id = b.member_id
  JOIN machines mc ON mc.id = b.machine_id`;

const HOURS_PER_DAY = 24;
const UTILIZATION_WINDOW_DAYS = 30;
const DEFAULT_ACTIVITY_LIMIT = 50;
const MAX_ACTIVITY_LIMIT = 200;
const ACTIVE_BOOKING_SQL = `('requested', 'confirmed', 'checked_in')`;

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** `2026-10-15 from 09:00 to 10:30` for activity details and alerts. */
function formatWindow(startsAt: string, endsAt: string): string {
  return `${startsAt.slice(0, 10)} from ${startsAt.slice(11, 16)} to ${endsAt.slice(11, 16)}`;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'entry' : slug;
}

function shortId(id: string, prefix: string): string {
  return id.startsWith(prefix) ? id.slice(prefix.length) : slugify(id);
}

function uniqueId(base: string, exists: (candidate: string) => boolean): string {
  if (!exists(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!exists(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

function assertOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): asserts value is T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new DomainError('VALIDATION_ERROR', `Invalid ${field}: ${String(value)}.`, {
      fields: { [field]: String(value) },
    });
  }
}

function assertText(
  value: unknown,
  field: string,
  min: number,
  max: number,
): asserts value is string {
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION_ERROR', `${field} is required.`, {
      fields: { [field]: '' },
    });
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `${field} must be between ${min} and ${max} characters.`,
      { fields: { [field]: trimmed } },
    );
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * `from`/`to` booking filters accept an ISO 8601 date-time or a `YYYY-MM-DD`
 * calendar date. Date-only values are validated as real calendar dates, so
 * malformed ones (for example `2026-02-30`) are rejected instead of being
 * rolled over by `Date.parse`.
 */
function isBookingFilterBound(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? isIsoDate(value) : isIsoTimestamp(value);
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

export class BenchflowStore {
  private readonly db: Database.Database;

  private readonly statements = new Map<string, Database.Statement>();

  constructor(db: Database.Database) {
    this.db = db;
  }

  /* ---------------------------------------------------------------------- */
  /* Certifications                                                          */
  /* ---------------------------------------------------------------------- */

  listCertifications(): Certification[] {
    const rows = this.stmt(
      `SELECT id, name, description
         FROM certifications
        ORDER BY name COLLATE NOCASE, id`,
    ).all() as CertificationRow[];
    return rows.map((row) => ({ id: row.id, name: row.name, description: row.description }));
  }

  /* ---------------------------------------------------------------------- */
  /* Members                                                                 */
  /* ---------------------------------------------------------------------- */

  listMembers(filters: { q?: string; status?: MemberStatus } = {}): Member[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters.status !== undefined) {
      assertOneOf(filters.status, MEMBER_STATUSES, 'status');
      clauses.push('status = ?');
      params.push(filters.status);
    }
    const query = filters.q?.trim() ?? '';
    if (query !== '') {
      clauses.push('(lower(name) LIKE ? OR lower(email) LIKE ?)');
      const like = `%${query.toLowerCase()}%`;
      params.push(like, like);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT id, name, email, role, status, joined_at
           FROM members${where}
          ORDER BY name COLLATE NOCASE, id`,
      )
      .all(...params) as MemberRow[];
    return this.assembleMembers(rows);
  }

  createMember(input: CreateMemberInput): Member {
    assertText(input.name, 'name', 2, 80);
    assertText(input.email, 'email', 3, 254);
    const email = input.email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      throw new DomainError('VALIDATION_ERROR', 'email must be a valid email address.', {
        fields: { email },
      });
    }
    const role = input.role ?? 'member';
    assertOneOf(role, ['member', 'manager'] as const, 'role');
    const certificationIds = [...new Set(input.certificationIds ?? [])];
    if (certificationIds.length > 5) {
      throw new DomainError('VALIDATION_ERROR', 'At most 5 certifications per member.', {
        fields: { certificationIds: String(certificationIds.length) },
      });
    }
    for (const certificationId of certificationIds) {
      const certification = this.stmt('SELECT id FROM certifications WHERE id = ?').get(
        certificationId,
      ) as IdRow | undefined;
      if (!certification) {
        throw new DomainError('VALIDATION_ERROR', `Unknown certification ${certificationId}.`, {
          fields: { certificationIds: certificationId },
        });
      }
    }
    const existing = this.stmt('SELECT id FROM members WHERE email = ? COLLATE NOCASE').get(
      email,
    ) as IdRow | undefined;
    if (existing) {
      throw new DomainError('CONFLICT', `A member with the email ${email} already exists.`, {
        fields: { email },
      });
    }

    const name = input.name.trim();
    const now = nowIso();
    const today = now.slice(0, 10);
    const expiresOn = addDays(today, 365);
    const memberId = uniqueId(`member-${slugify(name)}`, (candidate) =>
      this.memberExists(candidate),
    );

    this.transaction(() => {
      this.stmt(
        `INSERT INTO members (id, name, email, role, status, joined_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      ).run(memberId, name, email, role, today, now);
      for (const certificationId of certificationIds) {
        this.stmt(
          `INSERT INTO member_certifications (member_id, certification_id, expires_on, issued_on)
           VALUES (?, ?, ?, ?)`,
        ).run(memberId, certificationId, expiresOn, today);
      }
      this.insertActivity(
        'member',
        memberId,
        'created',
        `Added ${name} (${email}) as ${role} with ${certificationIds.length} certification${
          certificationIds.length === 1 ? '' : 's'
        }.`,
      );
    });

    return this.viewMember(this.requireMemberRow(memberId));
  }

  updateMemberStatus(id: string, status: MemberStatus): Member {
    assertOneOf(status, MEMBER_STATUSES, 'status');
    const member = this.requireMemberRow(id);
    if (member.status === status) return this.viewMember(member);

    if (status === 'suspended') {
      const conflict = this.findActiveBookingForMember(id);
      if (conflict) {
        throw new DomainError(
          'ACTIVE_BOOKING',
          `Cannot suspend ${member.name} while ${conflict.id} is still on the schedule.`,
          {
            fields: {
              bookingId: conflict.id,
              startsAt: conflict.starts_at,
              endsAt: conflict.ends_at,
            },
          },
        );
      }
    }

    this.transaction(() => {
      this.stmt('UPDATE members SET status = ?, updated_at = ? WHERE id = ?').run(
        status,
        nowIso(),
        id,
      );
      this.insertActivity(
        'member',
        id,
        'status_changed',
        status === 'suspended'
          ? `${member.name} suspended (was ${member.status}).`
          : `${member.name} reactivated (was ${member.status}).`,
      );
    });

    return this.viewMember(this.requireMemberRow(id));
  }

  /* ---------------------------------------------------------------------- */
  /* Machines                                                                */
  /* ---------------------------------------------------------------------- */

  listMachines(): Machine[] {
    const rows = this.stmt(
      `SELECT m.id, m.name, m.category, m.location, m.status,
              m.requires_certification_id, c.name AS requires_certification_name,
              m.description, m.hourly_rate,
              (SELECT MIN(b.starts_at)
                 FROM bookings b
                WHERE b.machine_id = m.id
                  AND b.status IN ('requested', 'confirmed', 'checked_in')
                  AND b.ends_at >= ?) AS next_booking_at
         FROM machines m
         LEFT JOIN certifications c ON c.id = m.requires_certification_id
        ORDER BY m.name COLLATE NOCASE, m.id`,
    ).all(nowIso()) as MachineRow[];
    return rows.map((row) => this.viewMachine(row));
  }

  updateMachineStatus(id: string, status: MachineStatus): Machine {
    assertOneOf(status, MACHINE_STATUSES, 'status');
    const machine = this.requireMachineRow(id);
    if (machine.status === status) return this.viewMachine(machine);

    if (status !== 'available') {
      const conflict = this.findActiveBookingForMachine(id);
      if (conflict) {
        throw new DomainError(
          'ACTIVE_BOOKING',
          `Cannot set ${machine.name} to ${status} while ${conflict.id} is still on the schedule.`,
          {
            fields: {
              bookingId: conflict.id,
              startsAt: conflict.starts_at,
              endsAt: conflict.ends_at,
            },
          },
        );
      }
    }

    this.transaction(() => {
      this.stmt('UPDATE machines SET status = ?, updated_at = ? WHERE id = ?').run(
        status,
        nowIso(),
        id,
      );
      this.insertActivity(
        'machine',
        id,
        'status_changed',
        `${machine.name} status changed from ${machine.status} to ${status}.`,
      );
    });

    return this.viewMachine(this.requireMachineRow(id));
  }

  /* ---------------------------------------------------------------------- */
  /* Materials                                                               */
  /* ---------------------------------------------------------------------- */

  listMaterials(): Material[] {
    const rows = this.stmt(
      `SELECT id, name, unit, location, on_hand, reserved, reorder_point
         FROM materials
        ORDER BY name COLLATE NOCASE, id`,
    ).all() as MaterialRow[];
    return rows.map((row) => this.viewMaterial(row));
  }

  adjustMaterial(id: string, input: MaterialAdjustmentInput): Material {
    const material = this.requireMaterialRow(id);
    const delta = input?.delta;
    if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) {
      throw new DomainError('VALIDATION_ERROR', 'delta must be a non-zero finite number.', {
        fields: { delta: String(delta) },
      });
    }
    assertText(input?.reason, 'reason', 2, 160);
    const reason = input.reason.trim();

    const onHand = normalizeQuantity(material.on_hand + delta);
    if (onHand < 0) {
      throw new DomainError(
        'CONFLICT',
        `Adjustment of ${delta} ${material.unit} would drive ${material.name} below zero on hand.`,
        { fields: { onHand, reserved: material.reserved, delta } },
      );
    }
    if (onHand < material.reserved) {
      throw new DomainError(
        'CONFLICT',
        `Adjustment of ${delta} ${material.unit} would leave ${onHand} ${material.unit} on hand but ${material.reserved} ${material.unit} is reserved for active bookings.`,
        { fields: { onHand, reserved: material.reserved, delta } },
      );
    }

    this.transaction(() => {
      this.stmt('UPDATE materials SET on_hand = ?, updated_at = ? WHERE id = ?').run(
        onHand,
        nowIso(),
        id,
      );
      this.insertActivity(
        'material',
        id,
        'adjusted',
        `Adjusted ${material.name} by ${delta > 0 ? '+' : ''}${delta} ${material.unit} (${reason}). On hand is now ${onHand} ${material.unit}.`,
      );
    });

    return this.viewMaterial(this.requireMaterialRow(id));
  }

  /* ---------------------------------------------------------------------- */
  /* Bookings                                                                */
  /* ---------------------------------------------------------------------- */

  listBookings(filters: { status?: BookingStatus; from?: string; to?: string } = {}): Booking[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters.status !== undefined) {
      assertOneOf(filters.status, BOOKING_STATUSES, 'status');
      clauses.push('b.status = ?');
      params.push(filters.status);
    }
    if (filters.from !== undefined && filters.from !== '') {
      if (!isBookingFilterBound(filters.from)) {
        throw new DomainError('VALIDATION_ERROR', 'from must be an ISO 8601 date or date-time.', {
          fields: { from: String(filters.from) },
        });
      }
      clauses.push('b.ends_at > ?');
      params.push(filters.from);
    }
    if (filters.to !== undefined && filters.to !== '') {
      if (!isBookingFilterBound(filters.to)) {
        throw new DomainError('VALIDATION_ERROR', 'to must be an ISO 8601 date or date-time.', {
          fields: { to: String(filters.to) },
        });
      }
      clauses.push('b.starts_at < ?');
      params.push(filters.to);
    }
    const where = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`${BOOKING_SELECT}${where} ORDER BY b.starts_at, b.id`)
      .all(...params) as BookingRow[];
    return this.assembleBookings(rows);
  }

  createBooking(input: CreateBookingInput): Booking {
    assertText(input?.memberId, 'memberId', 1, 200);
    assertText(input?.machineId, 'machineId', 1, 200);
    assertText(input?.purpose, 'purpose', 3, 160);
    assertValidTimeRange(input?.startsAt, input?.endsAt);
    const startsAt = input.startsAt;
    const endsAt = input.endsAt;
    const purpose = input.purpose.trim();

    const member = this.requireMemberRow(input.memberId);
    if (member.status !== 'active') {
      throw new DomainError(
        'MEMBER_SUSPENDED',
        `${member.name} is ${member.status} and cannot book machines.`,
        { fields: { memberId: member.id, status: member.status } },
      );
    }
    const machine = this.requireMachineRow(input.machineId);
    if (machine.status !== 'available') {
      throw new DomainError(
        'MACHINE_UNAVAILABLE',
        `${machine.name} is ${machine.status} and cannot be booked.`,
        { fields: { machineId: machine.id, status: machine.status } },
      );
    }
    this.assertCertification(member, machine, endsAt);
    this.assertNoMemberOverlap(member, startsAt, endsAt);
    this.assertNoMachineOverlap(machine, startsAt, endsAt);
    this.assertNoMaintenanceOverlap(machine, startsAt, endsAt);
    const materials = this.normalizeMaterials(input);

    const now = nowIso();
    const estimatedCost = calculateBookingCost(startsAt, endsAt, machine.hourly_rate);
    const bookingId = uniqueId(
      `booking-${shortId(member.id, 'member-')}-${shortId(machine.id, 'machine-')}`,
      (candidate) => this.bookingExists(candidate),
    );

    this.transaction(() => {
      this.stmt(
        `INSERT INTO bookings
           (id, member_id, machine_id, starts_at, ends_at, status, purpose, estimated_cost, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)`,
      ).run(bookingId, member.id, machine.id, startsAt, endsAt, purpose, estimatedCost, now, now);
      for (const line of materials) {
        this.stmt(
          `INSERT INTO booking_materials (booking_id, material_id, quantity)
           VALUES (?, ?, ?)`,
        ).run(bookingId, line.material.id, line.quantity);
        this.stmt('UPDATE materials SET reserved = ?, updated_at = ? WHERE id = ?').run(
          normalizeQuantity(line.material.reserved + line.quantity),
          now,
          line.material.id,
        );
      }
      this.insertActivity(
        'booking',
        bookingId,
        'created',
        `${member.name} booked ${machine.name} on ${formatWindow(startsAt, endsAt)}.`,
      );
    });

    return this.viewBooking(this.requireBookingRow(bookingId));
  }

  transitionBooking(id: string, status: BookingStatus): Booking {
    assertOneOf(status, BOOKING_STATUSES, 'status');
    const booking = this.requireBookingRow(id);
    if (!isAllowedBookingTransition(booking.status, status)) {
      throw new DomainError(
        'INVALID_TRANSITION',
        `Cannot move booking from ${booking.status} to ${status}.`,
        { fields: { from: booking.status, to: status } },
      );
    }

    const lines = this.stmt(
      `SELECT bm.booking_id, bm.material_id, m.name, m.unit, bm.quantity
         FROM booking_materials bm
         JOIN materials m ON m.id = bm.material_id
        WHERE bm.booking_id = ?
        ORDER BY m.name COLLATE NOCASE`,
    ).all(id) as BookingMaterialRow[];
    const now = nowIso();

    this.transaction(() => {
      if (status === 'completed') {
        for (const line of lines) {
          const material = this.requireMaterialRow(line.material_id);
          const onHand = normalizeQuantity(material.on_hand - line.quantity);
          const reserved = normalizeQuantity(material.reserved - line.quantity);
          if (onHand < 0 || reserved < 0) {
            throw new DomainError(
              'CONFLICT',
              `Cannot complete ${id}: ${material.name} does not have ${line.quantity} ${material.unit} available to consume.`,
              { fields: { materialId: material.id, quantity: line.quantity } },
            );
          }
          this.stmt(
            'UPDATE materials SET on_hand = ?, reserved = ?, updated_at = ? WHERE id = ?',
          ).run(onHand, reserved, now, material.id);
        }
      } else if (status === 'cancelled' || status === 'no_show') {
        for (const line of lines) {
          const material = this.requireMaterialRow(line.material_id);
          const reserved = normalizeQuantity(material.reserved - line.quantity);
          if (reserved < 0) {
            throw new DomainError(
              'CONFLICT',
              `Cannot release ${line.quantity} ${material.unit} of ${material.name}: only ${material.reserved} is reserved.`,
              { fields: { materialId: material.id, quantity: line.quantity } },
            );
          }
          this.stmt('UPDATE materials SET reserved = ?, updated_at = ? WHERE id = ?').run(
            reserved,
            now,
            material.id,
          );
        }
      }
      this.stmt('UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
      this.insertActivity(
        'booking',
        id,
        'status_changed',
        `${booking.machine_name} booking for ${booking.member_name} moved from ${booking.status} to ${status}.`,
      );
    });

    return this.viewBooking(this.requireBookingRow(id));
  }

  /* ---------------------------------------------------------------------- */
  /* Maintenance                                                             */
  /* ---------------------------------------------------------------------- */

  scheduleMaintenance(machineId: string, input: MaintenanceInput): MaintenanceBlock {
    const machine = this.requireMachineRow(machineId);
    assertValidTimeRange(input?.startsAt, input?.endsAt);
    assertText(input?.reason, 'reason', 2, 160);
    if (machine.status === 'retired') {
      throw new DomainError(
        'MACHINE_UNAVAILABLE',
        `${machine.name} is retired and cannot be scheduled for maintenance.`,
        { fields: { machineId: machine.id, status: machine.status } },
      );
    }
    const startsAt = input.startsAt;
    const endsAt = input.endsAt;
    const reason = input.reason.trim();

    this.assertNoMachineOverlap(machine, startsAt, endsAt);
    this.assertNoMaintenanceOverlap(machine, startsAt, endsAt);

    const now = nowIso();
    const blockId = uniqueId(`block-${shortId(machine.id, 'machine-')}`, (candidate) =>
      this.maintenanceExists(candidate),
    );

    this.transaction(() => {
      this.stmt(
        `INSERT INTO maintenance_blocks
           (id, machine_id, starts_at, ends_at, reason, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?)`,
      ).run(blockId, machine.id, startsAt, endsAt, reason, now, now);
      this.insertActivity(
        'maintenance',
        blockId,
        'scheduled',
        `Maintenance scheduled for ${machine.name} on ${formatWindow(startsAt, endsAt)} (${reason}).`,
      );
    });

    return this.viewMaintenance(this.requireMaintenanceRow(blockId));
  }

  listMaintenance(): MaintenanceBlock[] {
    const rows = this.stmt(
      `SELECT mb.id, mb.machine_id, m.name AS machine_name, mb.starts_at, mb.ends_at,
              mb.reason, mb.status, mb.created_at
         FROM maintenance_blocks mb
         JOIN machines m ON m.id = mb.machine_id
        ORDER BY mb.starts_at, mb.id`,
    ).all() as MaintenanceRow[];
    return rows.map((row) => this.viewMaintenance(row));
  }

  /* ---------------------------------------------------------------------- */
  /* Activity                                                                */
  /* ---------------------------------------------------------------------- */

  listActivity(limit: number = DEFAULT_ACTIVITY_LIMIT): Activity[] {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new DomainError('VALIDATION_ERROR', 'limit must be a positive integer.', {
        fields: { limit: String(limit) },
      });
    }
    const bounded = Math.min(limit, MAX_ACTIVITY_LIMIT);
    const rows = this.stmt(
      `SELECT id, entity_type, entity_id, action, detail, created_at
         FROM activity
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
    ).all(bounded) as ActivityRow[];
    return rows.map((row) => ({
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      action: row.action,
      detail: row.detail,
      createdAt: row.created_at,
    }));
  }

  /* ---------------------------------------------------------------------- */
  /* Analytics and dashboard                                                 */
  /* ---------------------------------------------------------------------- */

  getAnalytics(): Analytics {
    const statusBreakdown = this.blankStatusBreakdown();
    const counts = this.stmt(
      'SELECT status, COUNT(*) AS count FROM bookings GROUP BY status',
    ).all() as StatusCountRow[];
    for (const row of counts) {
      if (row.status in statusBreakdown) statusBreakdown[row.status] = row.count;
    }
    const bookingCount = counts.reduce((total, row) => total + row.count, 0);

    let completedHours = 0;
    for (const row of this.stmt(
      `SELECT starts_at, ends_at FROM bookings WHERE status = 'completed'`,
    ).all() as TimeRow[]) {
      completedHours += (Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 3_600_000;
    }

    const now = Date.now();
    const windowStart = now - UTILIZATION_WINDOW_DAYS * HOURS_PER_DAY * 3_600_000;
    let bookedHours = 0;
    for (const row of this.stmt(
      `SELECT starts_at, ends_at
         FROM bookings
        WHERE status IN ('requested', 'confirmed', 'checked_in', 'completed')
          AND ends_at > ?
          AND starts_at < ?`,
    ).all(new Date(windowStart).toISOString(), new Date(now).toISOString()) as TimeRow[]) {
      const overlapStart = Math.max(windowStart, Date.parse(row.starts_at));
      const overlapEnd = Math.min(now, Date.parse(row.ends_at));
      if (overlapEnd > overlapStart) bookedHours += (overlapEnd - overlapStart) / 3_600_000;
    }
    const activeMachineCount = (
      this.stmt(
        `SELECT COUNT(*) AS count FROM machines WHERE status != 'retired'`,
      ).get() as CountRow
    ).count;
    const capacityHours = activeMachineCount * UTILIZATION_WINDOW_DAYS * 8;
    const utilizationPercent =
      capacityHours > 0 ? Math.min(100, round((bookedHours / capacityHours) * 100, 1)) : 0;

    const topMachines = (
      this.stmt(
        `SELECT m.id AS machine_id,
                m.name AS machine_name,
                SUM((julianday(b.ends_at) - julianday(b.starts_at)) * 24) AS hours
           FROM machines m
           JOIN bookings b ON b.machine_id = m.id
          WHERE b.status IN ('requested', 'confirmed', 'checked_in', 'completed')
          GROUP BY m.id, m.name
         HAVING hours > 0
          ORDER BY hours DESC, m.name COLLATE NOCASE
          LIMIT 5`,
      ).all() as TopMachineRow[]
    ).map((row) => ({
      machineId: row.machine_id,
      machineName: row.machine_name,
      hours: round(row.hours, 2),
    }));

    const lowStockMaterials = (
      this.stmt(
        `SELECT COUNT(*) AS count FROM materials WHERE (on_hand - reserved) <= reorder_point`,
      ).get() as CountRow
    ).count;

    return {
      bookingCount,
      completedHours: round(completedHours, 2),
      utilizationPercent,
      statusBreakdown,
      topMachines,
      lowStockMaterials,
    };
  }

  getDashboard(): DashboardData {
    const analytics = this.getAnalytics();
    const now = nowIso();
    const activeMembers = (
      this.stmt(`SELECT COUNT(*) AS count FROM members WHERE status = 'active'`).get() as CountRow
    ).count;
    const availableMachines = (
      this.stmt(
        `SELECT COUNT(*) AS count FROM machines WHERE status = 'available'`,
      ).get() as CountRow
    ).count;
    const lowStockMaterials = this.listMaterials().filter(
      (material) => material.available <= material.reorderPoint,
    );
    const upcomingRows = this.stmt(
      `${BOOKING_SELECT}
        WHERE b.status IN ${ACTIVE_BOOKING_SQL}
          AND b.ends_at >= ?
        ORDER BY b.starts_at, b.id
        LIMIT 5`,
    ).all(now) as BookingRow[];
    const upcomingBookings = this.assembleBookings(upcomingRows);
    const upcomingCount = (
      this.stmt(
        `SELECT COUNT(*) AS count
           FROM bookings
          WHERE status IN ${ACTIVE_BOOKING_SQL}
            AND ends_at >= ?`,
      ).get(now) as CountRow
    ).count;

    const alertWindowEnd = new Date(Date.now() + 7 * 24 * 3_600_000).toISOString();
    const alerts: DashboardData['alerts'] = [];
    for (const material of lowStockMaterials) {
      alerts.push({
        type: 'warning',
        message: `Low stock: ${material.name} has ${material.available} ${material.unit} available (reorder point ${material.reorderPoint} ${material.unit}).`,
      });
    }
    for (const block of this.listMaintenance()) {
      if (block.status === 'scheduled' && block.endsAt >= now && block.startsAt <= alertWindowEnd) {
        alerts.push({
          type: 'info',
          message: `Maintenance: ${block.machineName} on ${formatWindow(block.startsAt, block.endsAt)} (${block.reason}).`,
        });
      }
    }
    for (const member of this.listMembers()) {
      for (const certification of member.certifications) {
        if (certification.expiresOn !== null && !certification.valid) {
          alerts.push({
            type: 'warning',
            message: `Expired certification: ${member.name}'s ${certification.name} expired ${certification.expiresOn}.`,
          });
        }
      }
    }
    for (const member of this.listMembers({ status: 'suspended' })) {
      alerts.push({
        type: 'warning',
        message: `Suspended member: ${member.name} cannot book machines until reactivated.`,
      });
    }

    return {
      metrics: {
        activeMembers,
        availableMachines,
        upcomingBookings: upcomingCount,
        lowStockMaterials: lowStockMaterials.length,
        utilizationPercent: analytics.utilizationPercent,
      },
      upcomingBookings,
      alerts,
      analytics,
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Export                                                                  */
  /* ---------------------------------------------------------------------- */

  /** RFC 4180 CSV with the same columns as `/api/export/bookings.csv`. */
  exportBookings(): string {
    return bookingsToCsv(this.listBookings());
  }

  /* ---------------------------------------------------------------------- */
  /* Internals                                                               */
  /* ---------------------------------------------------------------------- */

  private stmt(sql: string): Database.Statement {
    const cached = this.statements.get(sql);
    if (cached) return cached;
    const statement = this.db.prepare(sql);
    this.statements.set(sql, statement);
    return statement;
  }

  private transaction(run: () => void): void {
    this.db.transaction(run)();
  }

  private insertActivity(
    entityType: ActivityEntityType,
    entityId: string,
    action: string,
    detail: string,
  ): void {
    this.stmt(
      `INSERT INTO activity (id, entity_type, entity_id, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), entityType, entityId, action, detail, nowIso());
  }

  private blankStatusBreakdown(): Record<BookingStatus, number> {
    return { requested: 0, confirmed: 0, checked_in: 0, completed: 0, cancelled: 0, no_show: 0 };
  }

  private memberExists(id: string): boolean {
    return (
      (this.stmt('SELECT id FROM members WHERE id = ?').get(id) as IdRow | undefined) !== undefined
    );
  }

  private bookingExists(id: string): boolean {
    return (
      (this.stmt('SELECT id FROM bookings WHERE id = ?').get(id) as IdRow | undefined) !== undefined
    );
  }

  private maintenanceExists(id: string): boolean {
    return (
      (this.stmt('SELECT id FROM maintenance_blocks WHERE id = ?').get(id) as IdRow | undefined) !==
      undefined
    );
  }

  private requireMemberRow(id: string): MemberRow {
    const row = this.stmt(
      'SELECT id, name, email, role, status, joined_at FROM members WHERE id = ?',
    ).get(id) as MemberRow | undefined;
    if (!row) {
      throw new DomainError('NOT_FOUND', `Member ${id} was not found.`, {
        fields: { memberId: id },
      });
    }
    return row;
  }

  private requireMachineRow(id: string): MachineRow {
    const row = this.stmt(
      `SELECT m.id, m.name, m.category, m.location, m.status,
              m.requires_certification_id, c.name AS requires_certification_name,
              m.description, m.hourly_rate,
              (SELECT MIN(b.starts_at)
                 FROM bookings b
                WHERE b.machine_id = m.id
                  AND b.status IN ${ACTIVE_BOOKING_SQL}
                  AND b.ends_at >= ?) AS next_booking_at
         FROM machines m
         LEFT JOIN certifications c ON c.id = m.requires_certification_id
        WHERE m.id = ?`,
    ).get(nowIso(), id) as MachineRow | undefined;
    if (!row) {
      throw new DomainError('NOT_FOUND', `Machine ${id} was not found.`, {
        fields: { machineId: id },
      });
    }
    return row;
  }

  private requireMaterialRow(id: string): MaterialRow {
    const row = this.stmt(
      'SELECT id, name, unit, location, on_hand, reserved, reorder_point FROM materials WHERE id = ?',
    ).get(id) as MaterialRow | undefined;
    if (!row) {
      throw new DomainError('NOT_FOUND', `Material ${id} was not found.`, {
        fields: { materialId: id },
      });
    }
    return row;
  }

  private requireBookingRow(id: string): BookingRow {
    const row = this.stmt(`${BOOKING_SELECT} WHERE b.id = ?`).get(id) as BookingRow | undefined;
    if (!row) {
      throw new DomainError('NOT_FOUND', `Booking ${id} was not found.`, {
        fields: { bookingId: id },
      });
    }
    return row;
  }

  private requireMaintenanceRow(id: string): MaintenanceRow {
    const row = this.stmt(
      `SELECT mb.id, mb.machine_id, m.name AS machine_name, mb.starts_at, mb.ends_at,
              mb.reason, mb.status, mb.created_at
         FROM maintenance_blocks mb
         JOIN machines m ON m.id = mb.machine_id
        WHERE mb.id = ?`,
    ).get(id) as MaintenanceRow | undefined;
    if (!row) {
      throw new DomainError('NOT_FOUND', `Maintenance block ${id} was not found.`, {
        fields: { maintenanceId: id },
      });
    }
    return row;
  }

  private assembleMembers(rows: MemberRow[]): Member[] {
    if (rows.length === 0) return [];
    const byMember = new Map<string, MemberCertification[]>();
    for (const row of this.stmt(
      `SELECT mc.member_id, mc.certification_id, c.name, mc.expires_on
         FROM member_certifications mc
         JOIN certifications c ON c.id = mc.certification_id
        ORDER BY c.name COLLATE NOCASE, c.id`,
    ).all() as MemberCertificationRow[]) {
      const list = byMember.get(row.member_id) ?? [];
      list.push({
        certificationId: row.certification_id,
        name: row.name,
        expiresOn: row.expires_on,
        valid: isCertificationValid(row.expires_on, nowIso()),
      });
      byMember.set(row.member_id, list);
    }
    const bookingCounts = new Map<string, number>();
    for (const row of this.stmt(
      'SELECT member_id, COUNT(*) AS count FROM bookings GROUP BY member_id',
    ).all() as Array<{ member_id: string; count: number }>) {
      bookingCounts.set(row.member_id, row.count);
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      status: row.status,
      joinedAt: row.joined_at,
      certifications: byMember.get(row.id) ?? [],
      bookingCount: bookingCounts.get(row.id) ?? 0,
    }));
  }

  private viewMember(row: MemberRow): Member {
    const [member] = this.assembleMembers([row]);
    return member;
  }

  private viewMachine(row: MachineRow): Machine {
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      location: row.location,
      status: row.status,
      requiresCertificationId: row.requires_certification_id,
      requiresCertificationName: row.requires_certification_name,
      description: row.description,
      hourlyRate: row.hourly_rate,
      nextBookingAt: row.next_booking_at,
    };
  }

  private viewMaterial(row: MaterialRow): Material {
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      onHand: row.on_hand,
      reserved: row.reserved,
      available: calculateAvailable(row.on_hand, row.reserved),
      reorderPoint: row.reorder_point,
      location: row.location,
    };
  }

  private assembleBookings(rows: BookingRow[]): Booking[] {
    if (rows.length === 0) return [];
    const wanted = new Set(rows.map((row) => row.id));
    const materialsByBooking = new Map<string, BookingMaterial[]>();
    for (const row of this.stmt(
      `SELECT bm.booking_id, bm.material_id, m.name, m.unit, bm.quantity
         FROM booking_materials bm
         JOIN materials m ON m.id = bm.material_id
        ORDER BY m.name COLLATE NOCASE, bm.material_id`,
    ).all() as BookingMaterialRow[]) {
      if (!wanted.has(row.booking_id)) continue;
      const list = materialsByBooking.get(row.booking_id) ?? [];
      list.push({
        materialId: row.material_id,
        name: row.name,
        unit: row.unit,
        quantity: row.quantity,
      });
      materialsByBooking.set(row.booking_id, list);
    }
    return rows.map((row) => this.viewBooking(row, materialsByBooking.get(row.id) ?? []));
  }

  private viewBooking(row: BookingRow, materials?: BookingMaterial[]): Booking {
    return {
      id: row.id,
      memberId: row.member_id,
      memberName: row.member_name,
      machineId: row.machine_id,
      machineName: row.machine_name,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      status: row.status,
      purpose: row.purpose,
      estimatedCost: row.estimated_cost,
      materials: materials ?? this.rowsForBooking(row.id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private rowsForBooking(bookingId: string): BookingMaterial[] {
    return (
      this.stmt(
        `SELECT bm.booking_id, bm.material_id, m.name, m.unit, bm.quantity
           FROM booking_materials bm
           JOIN materials m ON m.id = bm.material_id
          WHERE bm.booking_id = ?
          ORDER BY m.name COLLATE NOCASE, bm.material_id`,
      ).all(bookingId) as BookingMaterialRow[]
    ).map((row) => ({
      materialId: row.material_id,
      name: row.name,
      unit: row.unit,
      quantity: row.quantity,
    }));
  }

  private viewMaintenance(row: MaintenanceRow): MaintenanceBlock {
    return {
      id: row.id,
      machineId: row.machine_id,
      machineName: row.machine_name,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  private findActiveBookingForMember(memberId: string): BookingRow | undefined {
    return this.stmt(
      `${BOOKING_SELECT}
        WHERE b.member_id = ?
          AND b.status IN ${ACTIVE_BOOKING_SQL}
          AND b.ends_at >= ?
        ORDER BY b.starts_at
        LIMIT 1`,
    ).get(memberId, nowIso()) as BookingRow | undefined;
  }

  private findActiveBookingForMachine(machineId: string): BookingRow | undefined {
    return this.stmt(
      `${BOOKING_SELECT}
        WHERE b.machine_id = ?
          AND b.status IN ${ACTIVE_BOOKING_SQL}
          AND b.ends_at >= ?
        ORDER BY b.starts_at
        LIMIT 1`,
    ).get(machineId, nowIso()) as BookingRow | undefined;
  }

  private assertCertification(member: MemberRow, machine: MachineRow, endsAt: string): void {
    if (!machine.requires_certification_id) return;
    const row = this.stmt(
      'SELECT expires_on FROM member_certifications WHERE member_id = ? AND certification_id = ?',
    ).get(member.id, machine.requires_certification_id) as
      { expires_on: string | null } | undefined;
    const certificationName =
      machine.requires_certification_name ?? machine.requires_certification_id;
    if (!row) {
      throw new DomainError(
        'CERTIFICATION_REQUIRED',
        `${member.name} does not hold the ${certificationName} certification required by ${machine.name}.`,
        { fields: { memberId: member.id, certificationId: machine.requires_certification_id } },
      );
    }
    if (!isCertificationValid(row.expires_on, endsAt)) {
      throw new DomainError(
        'CERTIFICATION_REQUIRED',
        `${member.name}'s ${certificationName} certification ${
          row.expires_on ? `expires ${row.expires_on}` : 'has no expiry date'
        } and does not cover the end of this booking.`,
        {
          fields: {
            memberId: member.id,
            certificationId: machine.requires_certification_id,
            expiresOn: row.expires_on ?? '',
          },
        },
      );
    }
  }

  private assertNoMemberOverlap(member: MemberRow, startsAt: string, endsAt: string): void {
    const conflict = this.stmt(
      `SELECT id, starts_at, ends_at FROM bookings
        WHERE member_id = ?
          AND status IN ${ACTIVE_BOOKING_SQL}
          AND starts_at < ?
          AND ends_at > ?
        LIMIT 1`,
    ).get(member.id, endsAt, startsAt) as
      { id: string; starts_at: string; ends_at: string } | undefined;
    if (conflict) {
      throw new DomainError(
        'CONFLICT',
        `${member.name} already has booking ${conflict.id} overlapping ${formatWindow(startsAt, endsAt)}.`,
        {
          fields: {
            bookingId: conflict.id,
            startsAt: conflict.starts_at,
            endsAt: conflict.ends_at,
          },
        },
      );
    }
  }

  private assertNoMachineOverlap(machine: MachineRow, startsAt: string, endsAt: string): void {
    const conflict = this.stmt(
      `SELECT id, starts_at, ends_at FROM bookings
        WHERE machine_id = ?
          AND status IN ${ACTIVE_BOOKING_SQL}
          AND starts_at < ?
          AND ends_at > ?
        LIMIT 1`,
    ).get(machine.id, endsAt, startsAt) as
      { id: string; starts_at: string; ends_at: string } | undefined;
    if (conflict) {
      throw new DomainError(
        'CONFLICT',
        `${machine.name} is already booked by ${conflict.id} overlapping ${formatWindow(startsAt, endsAt)}.`,
        {
          fields: {
            bookingId: conflict.id,
            startsAt: conflict.starts_at,
            endsAt: conflict.ends_at,
          },
        },
      );
    }
  }

  private assertNoMaintenanceOverlap(machine: MachineRow, startsAt: string, endsAt: string): void {
    const conflict = this.stmt(
      `SELECT id, starts_at, ends_at, reason FROM maintenance_blocks
        WHERE machine_id = ?
          AND status = 'scheduled'
          AND starts_at < ?
          AND ends_at > ?
        LIMIT 1`,
    ).get(machine.id, endsAt, startsAt) as
      { id: string; starts_at: string; ends_at: string; reason: string } | undefined;
    if (conflict) {
      throw new DomainError(
        'CONFLICT',
        `${machine.name} is blocked by maintenance ${conflict.id} (${conflict.reason}) overlapping ${formatWindow(startsAt, endsAt)}.`,
        {
          fields: {
            maintenanceId: conflict.id,
            startsAt: conflict.starts_at,
            endsAt: conflict.ends_at,
          },
        },
      );
    }
  }

  private normalizeMaterials(
    input: CreateBookingInput,
  ): Array<{ material: MaterialRow; quantity: number }> {
    const lines = input?.materials ?? [];
    if (lines.length > 10) {
      throw new DomainError('VALIDATION_ERROR', 'At most 10 materials per booking.', {
        fields: { materials: String(lines.length) },
      });
    }
    const aggregated = new Map<string, number>();
    for (const line of lines) {
      const materialId = line?.materialId;
      if (typeof materialId !== 'string' || materialId.trim() === '') {
        throw new DomainError('VALIDATION_ERROR', 'materialId is required.', {
          fields: { materialId: '' },
        });
      }
      const quantity = line.quantity;
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
        throw new DomainError('VALIDATION_ERROR', 'Material quantity must be greater than zero.', {
          fields: { quantity: String(quantity) },
        });
      }
      aggregated.set(materialId, (aggregated.get(materialId) ?? 0) + quantity);
    }

    const result: Array<{ material: MaterialRow; quantity: number }> = [];
    for (const [materialId, quantity] of aggregated) {
      const material = this.requireMaterialRow(materialId);
      const available = calculateAvailable(material.on_hand, material.reserved);
      if (quantity > available) {
        throw new DomainError(
          'INSUFFICIENT_STOCK',
          `Only ${available} ${material.unit} of ${material.name} is available; ${quantity} ${material.unit} was requested.`,
          { fields: { materialId, requested: quantity, available } },
        );
      }
      result.push({ material, quantity: normalizeQuantity(quantity) });
    }
    return result;
  }
}
