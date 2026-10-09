const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDateTime(value: string | null | undefined): string {
  const date = parseDate(value);
  return date ? dateTimeFormat.format(date) : 'Time to be confirmed';
}

export function formatDate(value: string | null | undefined): string {
  const date = parseDate(value);
  return date ? dateFormat.format(date) : 'Date to be confirmed';
}

/** "Sat, Oct 17 · 9:00 PM – 1:00 AM" for a single night, falling back to full dates. */
export function formatWindow(
  start: string | null | undefined,
  end: string | null | undefined,
): string {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  if (!startDate) return 'Date to be confirmed';
  const day = dateFormat.format(startDate);
  if (!endDate) return `${day} · ${timeFormat.format(startDate)}`;
  const sameDay = startDate.toDateString() === endDate.toDateString();
  if (sameDay) return `${day} · ${timeFormat.format(startDate)} – ${timeFormat.format(endDate)}`;
  return `${dateTimeFormat.format(startDate)} – ${dateTimeFormat.format(endDate)}`;
}

export function formatDuration(
  start: string | null | undefined,
  end: string | null | undefined,
): string {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  if (!startDate || !endDate) return '';
  const minutes = Math.round((endDate.getTime() - startDate.getTime()) / 60000);
  if (minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

function dayDifference(from: Date, to: Date): number {
  const fromMidnight = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const toMidnight = new Date(to.getFullYear(), to.getMonth(), to.getDate()).getTime();
  return Math.round((toMidnight - fromMidnight) / 86400000);
}

export function relativeDayLabel(value: string | null | undefined, now: Date = new Date()): string {
  const date = parseDate(value);
  if (!date) return 'Unscheduled';
  const difference = dayDifference(now, date);
  if (difference === 0) return date.getHours() >= 17 ? 'Tonight' : 'Today';
  if (difference === 1) return 'Tomorrow';
  if (difference === -1) return 'Yesterday';
  if (difference > 1 && difference < 7) return `In ${difference} days`;
  if (difference < -1 && difference > -7) return `${Math.abs(difference)} days ago`;
  return formatDate(value);
}

export function formatRelative(value: string | null | undefined, now: Date = new Date()): string {
  const date = parseDate(value);
  if (!date) return 'Unknown time';
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const future = seconds > 0;
  const magnitude = Math.abs(seconds);
  if (magnitude < 60) return future ? 'In a moment' : 'Just now';
  const minutes = Math.round(magnitude / 60);
  if (minutes < 60) return future ? `In ${minutes} min` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return future ? `In ${hours} h` : `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return future ? `In ${days} d` : `${days} d ago`;
  return formatDate(value);
}

/** ISO timestamp -> value for `<input type="datetime-local">`, in local time. */
export function toDateTimeLocal(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `<input type="datetime-local">` value -> ISO timestamp, or null when the input is unusable. */
export function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function addMinutesToLocal(isoValue: string | null | undefined, minutes: number): string {
  const date = parseDate(isoValue);
  if (!date) return '';
  return toDateTimeLocal(new Date(date.getTime() + minutes * 60000).toISOString());
}

export function formatMagnitude(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

export function clampPercent(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function formatPercent(value: number | null | undefined): string {
  return `${clampPercent(value)}%`;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
