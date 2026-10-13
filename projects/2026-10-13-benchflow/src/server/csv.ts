/**
 * RFC 4180 style CSV encoding for the bookings export.
 *
 * The module is intentionally free of framework code so it can be exercised
 * directly by unit tests: `bookingsToCsv([])` produces the header row and
 * `bookingsToCsv(bookings)` produces one escaped row per booking.
 */
import type { Booking, BookingMaterial } from '../shared/contracts';

/** Column order of the bookings export. */
export const BOOKING_CSV_COLUMNS = [
  'id',
  'member',
  'machine',
  'startsAt',
  'endsAt',
  'status',
  'purpose',
  'estimatedCost',
  'materials',
] as const;

/** Header row of the bookings export, terminated with a line feed. */
export const BOOKING_CSV_HEADER = `${BOOKING_CSV_COLUMNS.join(',')}\n`;

/** End-of-line sequence used between CSV records. */
const EOL = '\n';

/**
 * Escape a single CSV field. Fields containing a comma, a double quote, or a
 * line break are wrapped in double quotes and inner quotes are doubled.
 */
export function escapeCsvField(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Render a number without floating point noise (at most four decimals). */
export function formatCsvNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  return String(Number(value.toFixed(4)));
}

/** Render the reservation list as a single human readable cell. */
export function formatReservations(materials: readonly BookingMaterial[]): string {
  if (!materials || materials.length === 0) {
    return '';
  }
  return materials
    .map((material) => {
      const quantity = formatCsvNumber(material.quantity);
      const unit = material.unit ? ` ${material.unit}` : '';
      return `${material.name} x${quantity}${unit}`;
    })
    .join('; ');
}

/** Map a booking to the export columns, in `BOOKING_CSV_COLUMNS` order. */
export function bookingToCsvFields(booking: Booking): string[] {
  return [
    booking.id,
    booking.memberName,
    booking.machineName,
    booking.startsAt,
    booking.endsAt,
    booking.status,
    booking.purpose,
    formatCsvNumber(booking.estimatedCost),
    formatReservations(booking.materials),
  ];
}

/**
 * Serialize bookings to CSV text. The result always starts with the header
 * row, even when there are no bookings, and always ends with a line feed.
 */
export function bookingsToCsv(bookings: readonly Booking[]): string {
  const lines = [BOOKING_CSV_COLUMNS.join(',')];
  for (const booking of bookings) {
    lines.push(bookingToCsvFields(booking).map(escapeCsvField).join(','));
  }
  return `${lines.join(EOL)}${EOL}`;
}

/** Download file name offered to the browser. */
export const BOOKING_CSV_FILENAME = 'benchflow-bookings.csv';
