import { describe, expect, it } from 'vitest';
import type { PackingCategory, StopKind, TripStatus } from './types';
import {
  categoryLabel,
  daysBetween,
  formatDate,
  formatDateRange,
  formatRelativeDate,
  initials,
  kindLabel,
  kindSymbol,
  statusLabel
} from './format';

const REFERENCE = new Date('2026-03-14T12:00:00.000Z');

const asStatus = (value: string): TripStatus => value as TripStatus;
const asKind = (value: string): StopKind => value as StopKind;
const asCategory = (value: string): PackingCategory => value as PackingCategory;

describe('formatDate', () => {
  it('formats a stable ISO date in en-US style', () => {
    expect(formatDate('2026-03-14')).toBe('Mar 14, 2026');
  });

  it('formats explicit UTC timestamps without shifting the day', () => {
    expect(formatDate('2026-01-01T00:00:00.000Z')).toBe('Jan 1, 2026');
    expect(formatDate('2026-12-31T23:59:59.000Z')).toBe('Dec 31, 2026');
  });

  it('returns a placeholder for invalid input', () => {
    expect(formatDate('not-a-date')).toBe('—');
    expect(formatDate('')).toBe('—');
  });
});

describe('formatDateRange', () => {
  it('collapses a single-day range', () => {
    expect(formatDateRange('2026-03-14', '2026-03-14')).toBe('Mar 14, 2026');
  });

  it('collapses the month for ranges inside one month', () => {
    expect(formatDateRange('2026-03-14', '2026-03-18')).toBe('Mar 14 – 18, 2026');
  });

  it('keeps both months for ranges inside one year', () => {
    expect(formatDateRange('2026-03-14', '2026-04-02')).toBe('Mar 14 – Apr 2, 2026');
  });

  it('keeps both years for ranges across a year boundary', () => {
    expect(formatDateRange('2025-12-30', '2026-01-03')).toBe('Dec 30, 2025 – Jan 3, 2026');
  });

  it('orders reversed inputs', () => {
    expect(formatDateRange('2026-03-18', '2026-03-14')).toBe('Mar 14 – 18, 2026');
  });

  it('falls back gracefully when one side is invalid', () => {
    expect(formatDateRange('2026-03-14', 'nope')).toBe('Mar 14, 2026');
    expect(formatDateRange('nope', '2026-03-18')).toBe('Mar 18, 2026');
    expect(formatDateRange('nope', 'also-nope')).toBe('—');
  });
});

describe('formatRelativeDate', () => {
  it('describes the current day and its neighbours', () => {
    expect(formatRelativeDate('2026-03-14T08:00:00.000Z', REFERENCE)).toBe('Today');
    expect(formatRelativeDate('2026-03-15', REFERENCE)).toBe('Tomorrow');
    expect(formatRelativeDate('2026-03-13', REFERENCE)).toBe('Yesterday');
  });

  it('counts forward and backward inside the relative window', () => {
    expect(formatRelativeDate('2026-03-19', REFERENCE)).toBe('In 5 days');
    expect(formatRelativeDate('2026-04-13', REFERENCE)).toBe('In 30 days');
    expect(formatRelativeDate('2026-03-09', REFERENCE)).toBe('5 days ago');
    expect(formatRelativeDate('2026-02-12', REFERENCE)).toBe('30 days ago');
  });

  it('falls back to an absolute date outside the relative window', () => {
    expect(formatRelativeDate('2026-06-01', REFERENCE)).toBe('Jun 1, 2026');
    expect(formatRelativeDate('2025-12-24', REFERENCE)).toBe('Dec 24, 2025');
  });

  it('returns a placeholder for invalid input', () => {
    expect(formatRelativeDate('', REFERENCE)).toBe('—');
  });
});

describe('daysBetween', () => {
  it('returns signed whole days between two dates', () => {
    expect(daysBetween('2026-03-14', '2026-03-18')).toBe(4);
    expect(daysBetween('2026-03-14', '2026-03-14')).toBe(0);
    expect(daysBetween('2026-03-18', '2026-03-14')).toBe(-4);
  });

  it('handles month and year boundaries', () => {
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3);
    expect(daysBetween('2025-12-30', '2026-01-02')).toBe(3);
  });

  it('ignores the time of day', () => {
    expect(daysBetween('2026-03-14T23:30:00.000Z', '2026-03-15T00:30:00.000Z')).toBe(1);
  });

  it('returns zero when either side is invalid', () => {
    expect(daysBetween('nope', '2026-03-14')).toBe(0);
    expect(daysBetween('2026-03-14', 'nope')).toBe(0);
  });
});

describe('statusLabel', () => {
  it('maps known statuses', () => {
    expect(statusLabel(asStatus('planning'))).toBe('Planning');
    expect(statusLabel(asStatus('booked'))).toBe('Booked');
    expect(statusLabel(asStatus('in-progress'))).toBe('In progress');
    expect(statusLabel(asStatus('completed'))).toBe('Completed');
    expect(statusLabel(asStatus('cancelled'))).toBe('Cancelled');
  });

  it('humanizes values outside the known map', () => {
    expect(statusLabel(asStatus('on-hold'))).toBe('On hold');
    expect(statusLabel(asStatus('SNOWED_IN'))).toBe('Snowed In');
  });
});

describe('kindLabel and kindSymbol', () => {
  it('maps known stop kinds to labels', () => {
    expect(kindLabel(asKind('drive'))).toBe('Drive');
    expect(kindLabel(asKind('stay'))).toBe('Stay');
    expect(kindLabel(asKind('food'))).toBe('Food');
    expect(kindLabel(asKind('sight'))).toBe('Sightseeing');
    expect(kindLabel(asKind('fuel'))).toBe('Fuel');
  });

  it('humanizes unknown stop kinds', () => {
    expect(kindLabel(asKind('hot_spring'))).toBe('Hot Spring');
  });

  it('maps stop kinds to single glyph symbols', () => {
    expect(kindSymbol(asKind('drive'))).toBe('→');
    expect(kindSymbol(asKind('stay'))).toBe('⌂');
    expect(kindSymbol(asKind('food'))).toBe('◍');
    expect(kindSymbol(asKind('sight'))).toBe('◇');
  });

  it('falls back to a bullet for unknown kinds', () => {
    expect(kindSymbol(asKind('teleport'))).toBe('•');
  });
});

describe('categoryLabel', () => {
  it('maps known packing categories', () => {
    expect(categoryLabel(asCategory('essentials'))).toBe('Essentials');
    expect(categoryLabel(asCategory('documents'))).toBe('Documents');
    expect(categoryLabel(asCategory('clothing'))).toBe('Clothing');
    expect(categoryLabel(asCategory('snacks'))).toBe('Snacks');
  });

  it('humanizes unknown categories', () => {
    expect(categoryLabel(asCategory('cold_weather'))).toBe('Cold Weather');
  });
});

describe('initials', () => {
  it('uses the first letter of the first two words', () => {
    expect(initials('Cancún Coast Run')).toBe('CC');
    expect(initials('big sur')).toBe('BS');
  });

  it('uses two letters for a single word', () => {
    expect(initials('Waypoint')).toBe('WA');
    expect(initials('alaska')).toBe('AL');
  });

  it('ignores extra whitespace', () => {
    expect(initials('   ')).toBe('');
    expect(initials('')).toBe('');
    expect(initials('  Mojave   Crossing  ')).toBe('MC');
  });
});
