import type { PackingCategory, StopKind, TripStatus } from './types';

const LOCALE = 'en-US';
const MS_PER_DAY = 86_400_000;
const PLACEHOLDER = '—';
const RELATIVE_WINDOW_DAYS = 30;

const fullDateFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  year: 'numeric'
});

const monthDayFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric'
});

const monthFormatter = new Intl.DateTimeFormat(LOCALE, {
  timeZone: 'UTC',
  month: 'short'
});

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  planning: 'Planning',
  booked: 'Booked',
  confirmed: 'Confirmed',
  ready: 'Ready',
  active: 'Active',
  'in-progress': 'In progress',
  travelling: 'Travelling',
  traveling: 'Traveling',
  completed: 'Completed',
  done: 'Done',
  archived: 'Archived',
  cancelled: 'Cancelled',
  canceled: 'Cancelled',
  'on-hold': 'On hold'
};

const KIND_LABELS: Record<string, string> = {
  drive: 'Drive',
  flight: 'Flight',
  train: 'Train',
  ferry: 'Ferry',
  stay: 'Stay',
  camp: 'Campsite',
  food: 'Food',
  meal: 'Meal',
  coffee: 'Coffee',
  sight: 'Sightseeing',
  hike: 'Hike',
  swim: 'Swim',
  activity: 'Activity',
  fuel: 'Fuel',
  charge: 'Charging',
  shop: 'Supplies',
  rest: 'Rest',
  note: 'Note'
};

const KIND_SYMBOLS: Record<string, string> = {
  drive: '→',
  flight: '✈',
  train: '⇢',
  ferry: '⛴',
  stay: '⌂',
  camp: '△',
  food: '◍',
  meal: '◍',
  coffee: '◌',
  sight: '◇',
  hike: '△',
  swim: '≈',
  activity: '✦',
  fuel: '◈',
  charge: '⊞',
  shop: '▣',
  rest: '○',
  note: '✎'
};

const FALLBACK_SYMBOL = '•';

const CATEGORY_LABELS: Record<string, string> = {
  essentials: 'Essentials',
  documents: 'Documents',
  clothing: 'Clothing',
  toiletries: 'Toiletries',
  gear: 'Gear',
  camping: 'Camping',
  tech: 'Tech',
  health: 'Health',
  food: 'Food',
  snacks: 'Snacks',
  drinks: 'Drinks',
  kids: 'Kids',
  pets: 'Pets',
  misc: 'Misc'
};

function toDate(iso: string): Date | null {
  if (!iso || iso.trim() === '') return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toUtcDayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / MS_PER_DAY
  );
}

function normalize(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

function humanize(value: string): string {
  const words = normalize(value)
    .split('-')
    .filter((word) => word.length > 0);
  if (words.length === 0) return '';
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

function labelFrom(map: Record<string, string>, value: string): string {
  const key = normalize(value);
  return map[key] ?? humanize(key);
}

export function formatDate(iso: string): string {
  const date = toDate(iso);
  return date ? fullDateFormatter.format(date) : PLACEHOLDER;
}

export function formatDateRange(start: string, end: string): string {
  const startDate = toDate(start);
  const endDate = toDate(end);

  if (!startDate) return endDate ? formatDate(end) : PLACEHOLDER;
  if (!endDate) return formatDate(start);

  const startDay = toUtcDayNumber(startDate);
  const endDay = toUtcDayNumber(endDate);

  if (startDay === endDay) return formatDate(start);
  if (endDay < startDay) return formatDateRange(end, start);

  const sameYear = startDate.getUTCFullYear() === endDate.getUTCFullYear();
  const sameMonth = sameYear && startDate.getUTCMonth() === endDate.getUTCMonth();

  if (sameMonth) {
    return `${monthFormatter.format(startDate)} ${startDate.getUTCDate()} – ${endDate.getUTCDate()}, ${endDate.getUTCFullYear()}`;
  }

  if (sameYear) {
    return `${monthDayFormatter.format(startDate)} – ${monthDayFormatter.format(endDate)}, ${endDate.getUTCFullYear()}`;
  }

  return `${fullDateFormatter.format(startDate)} – ${fullDateFormatter.format(endDate)}`;
}

export function formatRelativeDate(iso: string, reference: Date = new Date()): string {
  const date = toDate(iso);
  if (!date) return PLACEHOLDER;

  const offset = toUtcDayNumber(date) - toUtcDayNumber(reference);

  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  if (offset === -1) return 'Yesterday';
  if (offset > 1 && offset <= RELATIVE_WINDOW_DAYS) return `In ${offset} days`;
  if (offset < -1 && offset >= -RELATIVE_WINDOW_DAYS) return `${Math.abs(offset)} days ago`;

  return formatDate(iso);
}

export function daysBetween(start: string, end: string): number {
  const startDate = toDate(start);
  const endDate = toDate(end);
  if (!startDate || !endDate) return 0;
  return toUtcDayNumber(endDate) - toUtcDayNumber(startDate);
}

export function statusLabel(status: TripStatus): string {
  return labelFrom(STATUS_LABELS, status);
}

export function kindLabel(kind: StopKind): string {
  return labelFrom(KIND_LABELS, kind);
}

export function kindSymbol(kind: StopKind): string {
  return KIND_SYMBOLS[normalize(kind)] ?? FALLBACK_SYMBOL;
}

export function categoryLabel(category: PackingCategory): string {
  return labelFrom(CATEGORY_LABELS, category);
}

export function initials(value: string): string {
  if (typeof value !== 'string') return '';

  const tokens = value
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  const first = tokens.shift() ?? '';
  const second = tokens.shift() ?? '';

  if (first === '') return '';
  if (second === '') return first.slice(0, 2).toUpperCase();

  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}
