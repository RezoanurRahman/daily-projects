import { describe, expect, it } from 'vitest';
import {
  addMinutesToLocal,
  clampPercent,
  formatDuration,
  formatMagnitude,
  formatPercent,
  formatRelative,
  formatWindow,
  fromDateTimeLocal,
  parseDate,
  relativeDayLabel,
  toDateTimeLocal,
  truncate,
} from '../format';

describe('datetime-local conversion', () => {
  it('round-trips a local datetime value', () => {
    const iso = fromDateTimeLocal('2026-10-17T21:30');
    expect(iso).not.toBeNull();
    expect(toDateTimeLocal(iso)).toBe('2026-10-17T21:30');
  });

  it('returns null for unusable input instead of throwing', () => {
    expect(fromDateTimeLocal('')).toBeNull();
    expect(fromDateTimeLocal('not-a-date')).toBeNull();
  });

  it('renders an empty string for missing or invalid timestamps', () => {
    expect(toDateTimeLocal('')).toBe('');
    expect(toDateTimeLocal(null)).toBe('');
    expect(toDateTimeLocal('nope')).toBe('');
    expect(parseDate('nope')).toBeNull();
  });

  it('adds minutes across midnight boundaries', () => {
    expect(addMinutesToLocal(fromDateTimeLocal('2026-10-17T23:30'), 45)).toBe('2026-10-18T00:15');
    expect(addMinutesToLocal('', 45)).toBe('');
  });
});

describe('window and duration formatting', () => {
  it('summarises a single night in one line', () => {
    const label = formatWindow('2026-10-17T21:00:00.000Z', '2026-10-17T23:00:00.000Z');
    expect(label).toContain('2026');
    expect(label).toContain('–');
  });

  it('handles a missing end time and a missing start time', () => {
    expect(formatWindow('2026-10-17T21:00:00.000Z', null)).not.toContain('–');
    expect(formatWindow(null, '2026-10-17T21:00:00.000Z')).toBe('Date to be confirmed');
  });

  it('reports durations only when the window makes sense', () => {
    expect(formatDuration('2026-10-17T21:00:00.000Z', '2026-10-18T01:30:00.000Z')).toBe(
      '4 h 30 min',
    );
    expect(formatDuration('2026-10-17T21:00:00.000Z', '2026-10-17T23:00:00.000Z')).toBe('2 h');
    expect(formatDuration('2026-10-17T23:00:00.000Z', '2026-10-17T21:00:00.000Z')).toBe('');
    expect(formatDuration(null, '2026-10-17T21:00:00.000Z')).toBe('');
  });
});

describe('relative labels', () => {
  const now = new Date('2026-10-09T20:00:00.000Z');

  it('names tonight and tomorrow', () => {
    const tonight = new Date('2026-10-09T22:00:00.000Z').toISOString();
    const tomorrow = new Date('2026-10-10T22:00:00.000Z').toISOString();
    expect(relativeDayLabel(tonight, now)).toBe('Tonight');
    expect(relativeDayLabel(tomorrow, now)).toBe('Tomorrow');
  });

  it('counts further days and falls back for a missing timestamp', () => {
    const inFiveDays = new Date('2026-10-14T22:00:00.000Z').toISOString();
    expect(relativeDayLabel(inFiveDays, now)).toBe('In 5 days');
    expect(relativeDayLabel(null, now)).toBe('Unscheduled');
    expect(relativeDayLabel('garbage', now)).toBe('Unscheduled');
  });

  it('describes recent activity in both directions', () => {
    const nowDate = new Date('2026-10-09T21:00:00.000Z');
    expect(formatRelative(new Date('2026-10-09T20:58:00.000Z').toISOString(), nowDate)).toBe(
      '2 min ago',
    );
    expect(formatRelative(new Date('2026-10-09T21:05:00.000Z').toISOString(), nowDate)).toBe(
      'In 5 min',
    );
    expect(formatRelative(null, nowDate)).toBe('Unknown time');
  });
});

describe('magnitude and percentage helpers', () => {
  it('formats magnitudes with an explicit sign and an em dash fallback', () => {
    expect(formatMagnitude(3.44)).toBe('+3.4');
    expect(formatMagnitude(-1.06)).toBe('-1.1');
    expect(formatMagnitude(0)).toBe('0');
    expect(formatMagnitude(null)).toBe('—');
    expect(formatMagnitude(Number.NaN)).toBe('—');
  });

  it('clamps percentages to 0-100', () => {
    expect(clampPercent(-12)).toBe(0);
    expect(clampPercent(37.6)).toBe(38);
    expect(clampPercent(140)).toBe(100);
    expect(clampPercent(null)).toBe(0);
    expect(formatPercent(undefined)).toBe('0%');
  });

  it('truncates long notes without cutting mid-word noise', () => {
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('a much longer note', 10)).toBe('a much lo…');
  });
});
