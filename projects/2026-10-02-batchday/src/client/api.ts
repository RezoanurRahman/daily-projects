/**
 * Batchday API client.
 *
 * All requests use relative `/api` paths so the Vite dev proxy and the
 * production Node server can both serve the app from the same origin.
 *
 * The domain types below mirror the shared contract in `src/shared/types.ts`
 * (Meal, ShoppingItem, ActivityEntry, Overview, MealStatus, day keys). They are
 * declared here so this module is the single typed boundary of the client, and
 * the normalisers below keep the interface calm if the server ever sends a
 * partial payload or renames a field: every reader falls back to a safe value.
 */

/* -------------------------------------------------------------------------- */
/* Domain types                                                               */
/* -------------------------------------------------------------------------- */

export const MEAL_STATUSES = ['planned', 'prepping', 'ready', 'served'] as const;

export type MealStatus = (typeof MEAL_STATUSES)[number];

export const DAYS = [
  { key: 'monday', label: 'Monday', short: 'Mon' },
  { key: 'tuesday', label: 'Tuesday', short: 'Tue' },
  { key: 'wednesday', label: 'Wednesday', short: 'Wed' },
  { key: 'thursday', label: 'Thursday', short: 'Thu' },
  { key: 'friday', label: 'Friday', short: 'Fri' },
  { key: 'saturday', label: 'Saturday', short: 'Sat' },
  { key: 'sunday', label: 'Sunday', short: 'Sun' },
] as const;

export type DayKey = (typeof DAYS)[number]['key'];

/** Server-side day keys (`mon`…`sun`). */
export type MealDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner'] as const;

export type MealSlot = (typeof MEAL_SLOTS)[number];

const MEAL_DAY_BY_DAY_KEY: Record<DayKey, MealDay> = {
  monday: 'mon',
  tuesday: 'tue',
  wednesday: 'wed',
  thursday: 'thu',
  friday: 'fri',
  saturday: 'sat',
  sunday: 'sun',
};

export interface Meal {
  id: string;
  title: string;
  emoji: string;
  day: DayKey;
  slot: string;
  status: MealStatus;
  servings: number;
  prepMinutes: number;
  tags: string[];
  ingredients: string[];
  notes: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  category: string;
  quantity: string;
  checked: boolean;
}

export interface ActivityEntry {
  id: string;
  message: string;
  kind: string;
  at: string;
}

export interface Overview {
  weekLabel: string | null;
  meals: Meal[];
  shopping: ShoppingItem[];
  activity: ActivityEntry[];
}

export interface MealDraft {
  title: string;
  emoji: string;
  day: DayKey;
  slot: string;
  servings: number;
  prepMinutes: number;
  tags: string[];
  ingredients: string[];
  notes: string;
}

export interface ShoppingDraft {
  name: string;
  category: string;
  quantity: string;
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Low-level helpers                                                          */
/* -------------------------------------------------------------------------- */

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return fallback;
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter((entry) => entry.length > 0);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,\n]/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  return [];
}

function asDayKey(value: unknown, fallback: DayKey = 'monday'): DayKey {
  const raw = asString(value).toLowerCase();
  const direct = DAYS.find((day) => day.key === raw || day.short.toLowerCase() === raw);
  if (direct) return direct.key;
  const mondayFirst = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
  ];
  const index = Number.parseInt(raw, 10);
  if (Number.isInteger(index) && index >= 0 && index < mondayFirst.length) {
    return mondayFirst[index] as DayKey;
  }
  return fallback;
}

function asStatus(value: unknown, fallback: MealStatus = 'planned'): MealStatus {
  const raw = asString(value).toLowerCase();
  const match = MEAL_STATUSES.find((status) => status === raw);
  return match ?? fallback;
}

/** Translates the UI's full day key to the server's three-letter `MealDay`. */
function toMealDay(day: DayKey): MealDay {
  return MEAL_DAY_BY_DAY_KEY[day];
}

/** Lower-cases the UI's selected slot, rejecting anything the server does not accept. */
function toMealSlot(slot: string): MealSlot {
  const normalized = slot.trim().toLowerCase();
  const match = MEAL_SLOTS.find((option) => option === normalized);
  if (!match) {
    throw new ApiError(
      `"${slot.trim() || slot}" is not a supported meal slot. Choose Breakfast, Lunch, or Dinner.`,
    );
  }
  return match;
}

/** Blank optional input defaults to 1; anything else must be a finite positive number. */
function toShoppingQuantity(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 1;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ApiError('Quantity must be a positive number, for example 2 or 1.5.');
  }
  return parsed;
}

/** Joins a quantity string and unit for display without duplicating an existing unit. */
function withUnit(quantity: string, unit: string): string {
  const trimmedQuantity = quantity.trim();
  const trimmedUnit = unit.trim();
  if (!trimmedUnit) return trimmedQuantity;
  if (!trimmedQuantity) return trimmedUnit;
  const lowerQuantity = trimmedQuantity.toLowerCase();
  const lowerUnit = trimmedUnit.toLowerCase();
  if (lowerQuantity === lowerUnit || lowerQuantity.endsWith(` ${lowerUnit}`)) {
    return trimmedQuantity;
  }
  return `${trimmedQuantity} ${trimmedUnit}`;
}

function unwrap(payload: unknown, keys: string[]): unknown {
  if (!isRecord(payload)) return payload;
  for (const key of keys) {
    const candidate = payload[key];
    if (candidate !== undefined && candidate !== null) return candidate;
  }
  return payload;
}

function collection(payload: unknown, keys: string[]): unknown[] {
  const value = unwrap(payload, keys);
  if (Array.isArray(value)) return value;
  if (isRecord(value)) {
    for (const key of ['items', 'entries', 'results']) {
      if (Array.isArray(value[key])) return value[key] as unknown[];
    }
  }
  return [];
}

/** Short, human-friendly identifier for locally generated keys. */
function localId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/* -------------------------------------------------------------------------- */
/* Normalisers                                                                */
/* -------------------------------------------------------------------------- */

function normaliseMeal(input: unknown, index: number): Meal | null {
  if (!isRecord(input)) return null;
  const title = asString(input.title ?? input.name).trim();
  if (!title) return null;
  const servings = Math.max(1, Math.round(asNumber(input.servings ?? input.serves, 2)));
  const prepMinutes = Math.max(
    0,
    Math.round(asNumber(input.prepMinutes ?? input.prep ?? input.minutes, 0)),
  );
  return {
    id: asString(input.id ?? input.mealId, localId(`meal-${index}`)),
    title,
    emoji: asString(input.emoji, '🍲') || '🍲',
    day: asDayKey(input.day ?? input.dayOfWeek),
    slot: asString(input.slot ?? input.mealSlot, 'Dinner').trim() || 'Dinner',
    status: asStatus(input.status),
    servings,
    prepMinutes,
    tags: asStringList(input.tags),
    ingredients: asStringList(input.ingredients),
    notes: asString(input.notes ?? input.note),
  };
}

function normaliseShoppingItem(input: unknown, index: number): ShoppingItem | null {
  if (!isRecord(input)) return null;
  const name = asString(input.name ?? input.label ?? input.title).trim();
  if (!name) return null;
  return {
    id: asString(input.id ?? input.itemId, localId(`item-${index}`)),
    name,
    category: asString(input.category ?? input.aisle, 'Other').trim() || 'Other',
    quantity: withUnit(
      asString(input.quantity ?? input.amount ?? input.qty),
      asString(input.unit ?? input.units ?? input.measure),
    ),
    checked: asBoolean(input.checked ?? input.done ?? input.purchased),
  };
}

function normaliseActivity(input: unknown, index: number): ActivityEntry | null {
  if (!isRecord(input)) return null;
  const action = asString(input.action ?? input.title).trim();
  const detail = asString(
    input.detail ?? input.message ?? input.text ?? input.label ?? input.summary,
  ).trim();
  const message = detail || action;
  if (!message) return null;
  return {
    id: asString(input.id ?? input.activityId, localId(`activity-${index}`)),
    message,
    kind:
      asString(input.kind ?? input.type ?? input.tone, 'activity')
        .trim()
        .toLowerCase() || 'activity',
    at: asString(input.createdAt ?? input.at ?? input.timestamp ?? input.time),
  };
}

/* -------------------------------------------------------------------------- */
/* Transport                                                                  */
/* -------------------------------------------------------------------------- */

interface Attempt {
  path: string;
  init: RequestInit;
}

const RETRY_STATUSES = new Set([404, 405]);

async function request<T>(attempt: Attempt): Promise<T> {
  let response: Response;
  try {
    response = await fetch(attempt.path, {
      ...attempt.init,
      headers: {
        Accept: 'application/json',
        ...(attempt.init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(attempt.init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('Could not reach the Batchday server. Check the connection and try again.');
  }

  if (!response.ok) {
    let message = `The server could not complete that request (${response.status}).`;
    try {
      const payload: unknown = await response.json();
      if (isRecord(payload)) {
        message = asString(payload.error ?? payload.message, message) || message;
      }
    } catch {
      /* keep the default message */
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (!text.trim()) return undefined as T;

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('The server sent a response Batchday could not read.', response.status);
  }
}

/**
 * Tries each route in order, moving on only when the server reports that the
 * route itself is unknown (404/405). Real failures stop the chain immediately.
 */
async function requestChain<T>(attempts: Attempt[]): Promise<T> {
  let lastError: ApiError | null = null;
  for (const attempt of attempts) {
    try {
      return await request<T>(attempt);
    } catch (error) {
      if (error instanceof ApiError && RETRY_STATUSES.has(error.status)) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new ApiError('The Batchday server did not accept that request.');
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

export async function fetchOverview(signal?: AbortSignal): Promise<Overview> {
  const payload = await request<unknown>({
    path: '/api/overview',
    init: signal ? { signal } : {},
  });
  const source = unwrap(payload, ['overview', 'data']);

  const meals = collection(source, ['meals', 'week', 'plan'])
    .map(normaliseMeal)
    .filter((meal): meal is Meal => meal !== null);

  const shopping = collection(source, ['shopping', 'shoppingList', 'items'])
    .map(normaliseShoppingItem)
    .filter((item): item is ShoppingItem => item !== null);

  const activity = collection(source, ['activity', 'activityFeed', 'activities', 'feed'])
    .map(normaliseActivity)
    .filter((entry): entry is ActivityEntry => entry !== null);

  let weekLabel: string | null = null;
  if (isRecord(source)) {
    const week = source.week;
    if (typeof week === 'string') weekLabel = week;
    else if (isRecord(week))
      weekLabel = asString(week.label ?? week.name ?? week.title).trim() || null;
    if (!weekLabel) weekLabel = asString(source.weekLabel ?? source.weekOf).trim() || null;
  }

  return { weekLabel, meals, shopping, activity };
}

export async function createMeal(draft: MealDraft): Promise<Meal> {
  const body = {
    ...draft,
    day: toMealDay(draft.day),
    slot: toMealSlot(draft.slot),
  };
  const payload = await requestChain<unknown>([
    { path: '/api/meals', init: json(body) },
    { path: '/api/meals', init: { method: 'PUT', body: JSON.stringify(body) } },
  ]);
  const meal = normaliseMeal(unwrap(payload, ['meal', 'data']), 0);
  if (!meal) throw new ApiError('The meal was created but the server response was unreadable.');
  return meal;
}

export function nextStatus(status: MealStatus): MealStatus | null {
  const index = MEAL_STATUSES.indexOf(status);
  if (index < 0 || index >= MEAL_STATUSES.length - 1) return null;
  return MEAL_STATUSES[index + 1] ?? null;
}

export async function updateMealStatus(id: string, status: MealStatus): Promise<Meal | null> {
  const payload = await requestChain<unknown>([
    {
      path: `/api/meals/${encodeURIComponent(id)}`,
      init: { method: 'PATCH', body: JSON.stringify({ status }) },
    },
    { path: `/api/meals/${encodeURIComponent(id)}/status`, init: json({ status }) },
    { path: `/api/meals/${encodeURIComponent(id)}/advance`, init: json({ status }) },
  ]);
  return normaliseMeal(unwrap(payload, ['meal', 'data']), 0);
}

export async function deleteMeal(id: string): Promise<void> {
  await requestChain<void>([
    { path: `/api/meals/${encodeURIComponent(id)}`, init: { method: 'DELETE' } },
  ]);
}

export async function addShoppingItem(draft: ShoppingDraft): Promise<ShoppingItem> {
  const body = {
    name: draft.name,
    category: draft.category,
    quantity: toShoppingQuantity(draft.quantity),
    unit: 'item',
  };
  const payload = await requestChain<unknown>([
    { path: '/api/shopping', init: json(body) },
    { path: '/api/shopping-items', init: json(body) },
  ]);
  const item = normaliseShoppingItem(unwrap(payload, ['item', 'shoppingItem', 'data']), 0);
  if (!item) throw new ApiError('The item was added but the server response was unreadable.');
  return item;
}

export async function setShoppingItemChecked(
  id: string,
  checked: boolean,
): Promise<ShoppingItem | null> {
  const payload = await requestChain<unknown>([
    {
      path: `/api/shopping/${encodeURIComponent(id)}`,
      init: { method: 'PATCH', body: JSON.stringify({ checked }) },
    },
    { path: `/api/shopping/${encodeURIComponent(id)}/checked`, init: json({ checked }) },
    {
      path: `/api/shopping-items/${encodeURIComponent(id)}`,
      init: { method: 'PATCH', body: JSON.stringify({ checked }) },
    },
  ]);
  return normaliseShoppingItem(unwrap(payload, ['item', 'shoppingItem', 'data']), 0);
}

export async function deleteShoppingItem(id: string): Promise<void> {
  await requestChain<void>([
    { path: `/api/shopping/${encodeURIComponent(id)}`, init: { method: 'DELETE' } },
    { path: `/api/shopping-items/${encodeURIComponent(id)}`, init: { method: 'DELETE' } },
  ]);
}

/* -------------------------------------------------------------------------- */
/* Presentation helpers                                                       */
/* -------------------------------------------------------------------------- */

export const STATUS_LABELS: Record<MealStatus, string> = {
  planned: 'Planned',
  prepping: 'Prepping',
  ready: 'Ready',
  served: 'Served',
};

/** Label for the button that moves a meal forward in the prep flow. */
export const STATUS_ACTIONS: Record<MealStatus, string | null> = {
  planned: 'Start prepping',
  prepping: 'Mark ready',
  ready: 'Mark served',
  served: null,
};

export const STATUS_WEIGHT: Record<MealStatus, number> = {
  planned: 0,
  prepping: 0.45,
  ready: 1,
  served: 1,
};

export const DEFAULT_CATEGORIES = [
  'Produce',
  'Protein',
  'Dairy',
  'Pantry',
  'Frozen',
  'Bakery',
  'Other',
] as const;

export function formatRelativeTime(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return 'Just now';
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return 'Just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
