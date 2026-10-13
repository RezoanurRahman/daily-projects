import { z } from 'zod';

export type MemberRole = 'member' | 'manager';
export type MemberStatus = 'active' | 'suspended';
export type MachineStatus = 'available' | 'maintenance' | 'retired';
export type BookingStatus =
  'requested' | 'confirmed' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
export type MaintenanceStatus = 'scheduled' | 'completed' | 'cancelled';
export type ActivityEntityType = 'booking' | 'member' | 'machine' | 'material' | 'maintenance';

export const memberRoles = ['member', 'manager'] as const satisfies readonly MemberRole[];
export const memberStatuses = ['active', 'suspended'] as const satisfies readonly MemberStatus[];
export const machineStatuses = [
  'available',
  'maintenance',
  'retired',
] as const satisfies readonly MachineStatus[];
export const bookingStatuses = [
  'requested',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
] as const satisfies readonly BookingStatus[];
export const maintenanceStatuses = [
  'scheduled',
  'completed',
  'cancelled',
] as const satisfies readonly MaintenanceStatus[];

export interface Certification {
  id: string;
  name: string;
  description: string;
}

export interface MemberCertification {
  certificationId: string;
  name: string;
  expiresOn: string | null;
  valid: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: string;
  certifications: MemberCertification[];
  bookingCount: number;
}

export interface Machine {
  id: string;
  name: string;
  category: string;
  location: string;
  status: MachineStatus;
  requiresCertificationId: string | null;
  requiresCertificationName: string | null;
  description: string;
  hourlyRate: number;
  nextBookingAt: string | null;
}

export interface Material {
  id: string;
  name: string;
  unit: string;
  onHand: number;
  reserved: number;
  available: number;
  reorderPoint: number;
  location: string;
}

export interface BookingMaterial {
  materialId: string;
  name: string;
  unit: string;
  quantity: number;
}

export interface Booking {
  id: string;
  memberId: string;
  memberName: string;
  machineId: string;
  machineName: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  purpose: string;
  estimatedCost: number;
  materials: BookingMaterial[];
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceBlock {
  id: string;
  machineId: string;
  machineName: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  status: MaintenanceStatus;
  createdAt: string;
}

export interface Activity {
  id: string;
  entityType: ActivityEntityType;
  entityId: string;
  action: string;
  detail: string;
  createdAt: string;
}

export interface Analytics {
  bookingCount: number;
  completedHours: number;
  utilizationPercent: number;
  statusBreakdown: Record<BookingStatus, number>;
  topMachines: Array<{ machineId: string; machineName: string; hours: number }>;
  lowStockMaterials: number;
}

export interface DashboardData {
  metrics: {
    activeMembers: number;
    availableMachines: number;
    upcomingBookings: number;
    lowStockMaterials: number;
    utilizationPercent: number;
  };
  upcomingBookings: Booking[];
  alerts: Array<{ type: 'warning' | 'info'; message: string }>;
  analytics: Analytics;
}

const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_CERTIFICATION_IDS = 5;
const MAX_BOOKING_MATERIALS = 10;
const MAX_MATERIAL_QUANTITY = 10000;
const MAX_ADJUSTMENT_MAGNITUDE = 100000;

export const isoDateTimeSchema = z
  .string()
  .trim()
  .regex(ISO_DATE_TIME_PATTERN, 'Must be an ISO 8601 date-time string such as 2026-10-13T09:30:00Z')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Must be a valid calendar date-time');

export const isoDateSchema = z
  .string()
  .trim()
  .regex(ISO_DATE_PATTERN, 'Must be an ISO 8601 date string such as 2026-10-13')
  .refine(
    (value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)),
    'Must be a valid calendar date',
  );

function startsBeforeEnds(value: { startsAt: string; endsAt: string }): boolean {
  return new Date(value.startsAt).getTime() < new Date(value.endsAt).getTime();
}

export const createMemberSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  email: z
    .string()
    .trim()
    .min(3, 'Email must be at least 3 characters')
    .max(254, 'Email must be at most 254 characters')
    .regex(EMAIL_PATTERN, 'Must be a valid email address'),
  role: z.enum(memberRoles).default('member'),
  certificationIds: z
    .array(z.string().trim().min(1, 'certificationId must not be empty'))
    .max(MAX_CERTIFICATION_IDS, `At most ${MAX_CERTIFICATION_IDS} certifications per member`)
    .refine((ids) => new Set(ids).size === ids.length, 'Certification ids must be unique')
    .default([]),
});

export const bookingMaterialInputSchema = z.object({
  materialId: z.string().trim().min(1, 'materialId must not be empty'),
  quantity: z
    .number()
    .positive('Quantity must be greater than zero')
    .max(MAX_MATERIAL_QUANTITY, `Quantity must be at most ${MAX_MATERIAL_QUANTITY}`)
    .refine((value) => Number.isFinite(value), 'Quantity must be a finite number'),
});

export const createBookingSchema = z
  .object({
    memberId: z.string().trim().min(1, 'memberId must not be empty'),
    machineId: z.string().trim().min(1, 'machineId must not be empty'),
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    purpose: z
      .string()
      .trim()
      .min(3, 'Purpose must be at least 3 characters')
      .max(160, 'Purpose must be at most 160 characters'),
    materials: z
      .array(bookingMaterialInputSchema)
      .max(MAX_BOOKING_MATERIALS, `At most ${MAX_BOOKING_MATERIALS} materials per booking`)
      .refine((lines) => new Set(lines.map((line) => line.materialId)).size === lines.length, {
        message: 'Each material may only appear once per booking',
      })
      .default([]),
  })
  .refine(startsBeforeEnds, {
    message: 'startsAt must be before endsAt',
    path: ['endsAt'],
  });

export const transitionBookingSchema = z.object({
  status: z.enum(bookingStatuses),
});

export const memberStatusSchema = z.object({
  status: z.enum(memberStatuses),
});

export const machineStatusSchema = z.object({
  status: z.enum(machineStatuses),
});

export const maintenanceSchema = z
  .object({
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    reason: z
      .string()
      .trim()
      .min(2, 'Reason must be at least 2 characters')
      .max(160, 'Reason must be at most 160 characters'),
  })
  .refine(startsBeforeEnds, {
    message: 'startsAt must be before endsAt',
    path: ['endsAt'],
  });

export const materialAdjustmentSchema = z.object({
  delta: z
    .number()
    .refine((value) => Number.isFinite(value), 'delta must be a finite number')
    .refine((value) => value !== 0, 'delta must not be zero')
    .refine(
      (value) => Math.abs(value) <= MAX_ADJUSTMENT_MAGNITUDE,
      `delta magnitude must be at most ${MAX_ADJUSTMENT_MAGNITUDE}`,
    ),
  reason: z
    .string()
    .trim()
    .min(2, 'Reason must be at least 2 characters')
    .max(160, 'Reason must be at most 160 characters'),
});

export type CreateMemberInput = z.input<typeof createMemberSchema>;
export type CreateBookingInput = z.input<typeof createBookingSchema>;
export type TransitionBookingInput = z.input<typeof transitionBookingSchema>;
export type MaintenanceInput = z.input<typeof maintenanceSchema>;
export type MaterialAdjustmentInput = z.input<typeof materialAdjustmentSchema>;
