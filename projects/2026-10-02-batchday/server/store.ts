import {
  MEAL_DAYS,
  MEAL_SLOTS,
  MEAL_STATUSES,
  type Activity,
  type ActivityTone,
  type CreateMealInput,
  type CreateShoppingItemInput,
  type Meal,
  type Overview,
  type OverviewStats,
  type PrepStatus,
  type ShoppingItem,
} from '../src/shared/types';

export interface MealStoreOptions {
  now?: () => Date;
}

const STATUS_ACTIVITY: Record<
  PrepStatus,
  { action: string; tone: ActivityTone; describe: (title: string) => string }
> = {
  planned: {
    action: 'Status updated',
    tone: 'neutral',
    describe: (title) => `${title} moved back to planned`,
  },
  prepping: {
    action: 'Prep started',
    tone: 'neutral',
    describe: (title) => `${title} is now prepping`,
  },
  ready: {
    action: 'Meal ready',
    tone: 'positive',
    describe: (title) => `${title} is ready to eat`,
  },
  served: { action: 'Meal served', tone: 'positive', describe: (title) => `${title} was served` },
};

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array of strings`);
  const normalized = value
    .map((entry) => normalizeText(entry as unknown))
    .filter((entry) => entry.length > 0);
  return normalized.filter((entry, index) => normalized.indexOf(entry) === index);
}

function normalizeCount(value: unknown, label: string, minimum: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) {
    throw new Error(
      minimum > 0 ? `${label} must be a positive number` : `${label} cannot be negative`,
    );
  }
  return Math.round(parsed);
}

function normalizeQuantity(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0)
    throw new Error('Quantity must be a positive number');
  return Math.round(parsed * 100) / 100;
}

function cloneMeal(meal: Meal): Meal {
  return { ...meal, tags: [...meal.tags], ingredients: [...meal.ingredients] };
}

function cloneShoppingItem(item: ShoppingItem): ShoppingItem {
  return { ...item };
}

function cloneActivity(activity: Activity): Activity {
  return { ...activity };
}

function compareMeals(a: Meal, b: Meal): number {
  const dayDelta = MEAL_DAYS.indexOf(a.day) - MEAL_DAYS.indexOf(b.day);
  if (dayDelta !== 0) return dayDelta;
  const slotDelta = MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot);
  if (slotDelta !== 0) return slotDelta;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id.localeCompare(b.id);
}

export class MealStore {
  private meals: Meal[] = [];
  private shoppingItems: ShoppingItem[] = [];
  private activities: Activity[] = [];
  private mealSequence = 0;
  private shoppingSequence = 0;
  private activitySequence = 0;
  private readonly now: () => Date;

  constructor(options: MealStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.seed();
  }

  getOverview(): Overview {
    return {
      meals: this.listMeals(),
      shopping: this.listShopping(),
      activities: this.activities.map(cloneActivity),
      stats: this.deriveStats(),
    };
  }

  listMeals(): Meal[] {
    return [...this.meals].sort(compareMeals).map(cloneMeal);
  }

  createMeal(input: CreateMealInput): Meal {
    if (!input || typeof input !== 'object') throw new Error('Meal input is required');
    const title = normalizeText(input.title);
    if (!title) throw new Error('Meal title is required');
    if (!MEAL_DAYS.includes(input.day)) throw new Error(`Unknown meal day: ${String(input.day)}`);
    if (!MEAL_SLOTS.includes(input.slot))
      throw new Error(`Unknown meal slot: ${String(input.slot)}`);
    const servings = normalizeCount(input.servings, 'Servings', 1);
    const prepMinutes = normalizeCount(input.prepMinutes, 'Prep minutes', 0);
    const timestamp = this.timestamp();
    const meal: Meal = {
      id: `meal-${++this.mealSequence}`,
      title,
      emoji: normalizeText(input.emoji) || '🍽️',
      day: input.day,
      slot: input.slot,
      status: 'planned',
      servings,
      prepMinutes,
      tags: normalizeList(input.tags, 'Tags'),
      ingredients: normalizeList(input.ingredients, 'Ingredients'),
      notes: normalizeText(input.notes),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.meals.push(meal);
    this.recordActivity(
      'Meal planned',
      `${meal.title} added to ${meal.day} ${meal.slot}`,
      'neutral',
    );
    return cloneMeal(meal);
  }

  updateMealStatus(id: string, status: PrepStatus): Meal {
    if (!MEAL_STATUSES.includes(status)) throw new Error(`Unknown meal status: ${String(status)}`);
    const meal = this.meals.find((entry) => entry.id === id);
    if (!meal) throw new Error(`Meal not found: ${id}`);
    if (meal.status === status) return cloneMeal(meal);
    meal.status = status;
    meal.updatedAt = this.timestamp();
    const activity = STATUS_ACTIVITY[status];
    this.recordActivity(activity.action, activity.describe(meal.title), activity.tone);
    return cloneMeal(meal);
  }

  deleteMeal(id: string): Meal {
    const index = this.meals.findIndex((entry) => entry.id === id);
    if (index === -1) throw new Error(`Meal not found: ${id}`);
    const removed = this.meals[index];
    if (!removed) throw new Error(`Meal not found: ${id}`);
    this.meals.splice(index, 1);
    this.recordActivity(
      'Meal removed',
      `${removed.title} removed from ${removed.day} ${removed.slot}`,
      'warning',
    );
    return cloneMeal(removed);
  }

  listShopping(): ShoppingItem[] {
    return this.shoppingItems.map(cloneShoppingItem);
  }

  createShoppingItem(input: CreateShoppingItemInput): ShoppingItem {
    if (!input || typeof input !== 'object') throw new Error('Shopping item input is required');
    const name = normalizeText(input.name);
    if (!name) throw new Error('Shopping item name is required');
    const quantity = normalizeQuantity(input.quantity);
    const item: ShoppingItem = {
      id: `shop-${++this.shoppingSequence}`,
      name,
      quantity,
      unit: normalizeText(input.unit) || 'item',
      category: normalizeText(input.category) || 'other',
      checked: false,
      createdAt: this.timestamp(),
    };
    this.shoppingItems.push(item);
    this.recordActivity('Shopping added', `${item.name} added to the shopping list`, 'neutral');
    return cloneShoppingItem(item);
  }

  updateShoppingChecked(id: string, checked: boolean): ShoppingItem {
    const item = this.shoppingItems.find((entry) => entry.id === id);
    if (!item) throw new Error(`Shopping item not found: ${id}`);
    const nextChecked = Boolean(checked);
    if (item.checked === nextChecked) return cloneShoppingItem(item);
    item.checked = nextChecked;
    if (nextChecked) this.recordActivity('Shopping checked', `${item.name} picked up`, 'positive');
    else this.recordActivity('Shopping unchecked', `${item.name} back on the list`, 'neutral');
    return cloneShoppingItem(item);
  }

  deleteShoppingItem(id: string): ShoppingItem {
    const index = this.shoppingItems.findIndex((entry) => entry.id === id);
    if (index === -1) throw new Error(`Shopping item not found: ${id}`);
    const removed = this.shoppingItems[index];
    if (!removed) throw new Error(`Shopping item not found: ${id}`);
    this.shoppingItems.splice(index, 1);
    this.recordActivity(
      'Shopping removed',
      `${removed.name} removed from the shopping list`,
      'warning',
    );
    return cloneShoppingItem(removed);
  }

  private deriveStats(): OverviewStats {
    const stats: OverviewStats = {
      plannedMeals: 0,
      preppingMeals: 0,
      readyMeals: 0,
      servedMeals: 0,
      totalServings: 0,
      prepMinutes: 0,
      shoppingRemaining: 0,
    };
    for (const meal of this.meals) {
      if (meal.status === 'planned') stats.plannedMeals += 1;
      else if (meal.status === 'prepping') stats.preppingMeals += 1;
      else if (meal.status === 'ready') stats.readyMeals += 1;
      else stats.servedMeals += 1;
      stats.totalServings += meal.servings;
      stats.prepMinutes += meal.prepMinutes;
    }
    for (const item of this.shoppingItems) {
      if (!item.checked) stats.shoppingRemaining += 1;
    }
    return stats;
  }

  private recordActivity(action: string, detail: string, tone: ActivityTone): Activity {
    const activity: Activity = {
      id: `act-${++this.activitySequence}`,
      action,
      detail,
      createdAt: this.timestamp(),
      tone,
    };
    this.activities.unshift(activity);
    return cloneActivity(activity);
  }

  private timestamp(): string {
    return this.now().toISOString();
  }

  private seed(): void {
    this.meals = [
      {
        id: 'meal-1',
        title: 'Overnight Oats',
        emoji: '🥣',
        day: 'mon',
        slot: 'breakfast',
        status: 'served',
        servings: 2,
        prepMinutes: 10,
        tags: ['breakfast', 'make-ahead'],
        ingredients: ['rolled oats', 'milk', 'chia seeds', 'berries'],
        notes: 'Soak Sunday night.',
        createdAt: '2026-09-27T18:00:00.000Z',
        updatedAt: '2026-09-29T07:05:00.000Z',
      },
      {
        id: 'meal-2',
        title: 'Lemon Herb Chicken Bowls',
        emoji: '🍗',
        day: 'mon',
        slot: 'dinner',
        status: 'served',
        servings: 4,
        prepMinutes: 45,
        tags: ['high-protein', 'batch-cook'],
        ingredients: ['chicken thighs', 'lemon', 'rice', 'broccoli'],
        notes: 'Double the chicken for Thursday.',
        createdAt: '2026-09-27T18:10:00.000Z',
        updatedAt: '2026-09-29T18:40:00.000Z',
      },
      {
        id: 'meal-3',
        title: 'Roasted Veg Couscous',
        emoji: '🥗',
        day: 'tue',
        slot: 'lunch',
        status: 'ready',
        servings: 2,
        prepMinutes: 20,
        tags: ['vegetarian', 'quick'],
        ingredients: ['couscous', 'zucchini', 'peppers', 'feta'],
        notes: 'Feta on the side.',
        createdAt: '2026-09-28T08:00:00.000Z',
        updatedAt: '2026-09-30T12:10:00.000Z',
      },
      {
        id: 'meal-4',
        title: 'Miso Salmon Traybake',
        emoji: '🐟',
        day: 'wed',
        slot: 'dinner',
        status: 'prepping',
        servings: 4,
        prepMinutes: 35,
        tags: ['fish', 'sheet-pan'],
        ingredients: ['salmon', 'miso', 'sweet potato', 'pak choi'],
        notes: 'Marinate before the school run.',
        createdAt: '2026-09-28T08:30:00.000Z',
        updatedAt: '2026-10-01T17:20:00.000Z',
      },
      {
        id: 'meal-5',
        title: 'Chickpea Smash Wraps',
        emoji: '🌯',
        day: 'thu',
        slot: 'lunch',
        status: 'planned',
        servings: 2,
        prepMinutes: 15,
        tags: ['vegetarian', 'no-cook'],
        ingredients: ['chickpeas', 'greek yogurt', 'tortillas', 'spinach'],
        notes: '',
        createdAt: '2026-09-29T07:00:00.000Z',
        updatedAt: '2026-09-29T07:00:00.000Z',
      },
      {
        id: 'meal-6',
        title: 'Sheet-Pan Fajitas',
        emoji: '🌶️',
        day: 'fri',
        slot: 'dinner',
        status: 'planned',
        servings: 4,
        prepMinutes: 30,
        tags: ['family', 'sheet-pan'],
        ingredients: ['chicken breast', 'peppers', 'onions', 'tortillas'],
        notes: 'Warm tortillas at the table.',
        createdAt: '2026-09-29T07:05:00.000Z',
        updatedAt: '2026-09-29T07:05:00.000Z',
      },
      {
        id: 'meal-7',
        title: 'Farmers Market Frittata',
        emoji: '🍳',
        day: 'sat',
        slot: 'lunch',
        status: 'planned',
        servings: 6,
        prepMinutes: 25,
        tags: ['brunch', 'vegetarian'],
        ingredients: ['eggs', 'potatoes', 'kale', 'cheddar'],
        notes: '',
        createdAt: '2026-09-30T09:00:00.000Z',
        updatedAt: '2026-09-30T09:00:00.000Z',
      },
      {
        id: 'meal-8',
        title: 'Sunday Batch Chili',
        emoji: '🫘',
        day: 'sun',
        slot: 'dinner',
        status: 'planned',
        servings: 6,
        prepMinutes: 60,
        tags: ['batch-cook', 'freezer'],
        ingredients: ['black beans', 'tomato', 'beef mince', 'cumin'],
        notes: 'Freeze two portions.',
        createdAt: '2026-10-01T08:00:00.000Z',
        updatedAt: '2026-10-01T08:00:00.000Z',
      },
    ];
    this.shoppingItems = [
      {
        id: 'shop-1',
        name: 'Chicken thighs',
        quantity: 1.5,
        unit: 'kg',
        category: 'protein',
        checked: true,
        createdAt: '2026-09-27T18:05:00.000Z',
      },
      {
        id: 'shop-2',
        name: 'Rolled oats',
        quantity: 500,
        unit: 'g',
        category: 'pantry',
        checked: true,
        createdAt: '2026-09-27T18:06:00.000Z',
      },
      {
        id: 'shop-3',
        name: 'Black beans',
        quantity: 3,
        unit: 'cans',
        category: 'pantry',
        checked: false,
        createdAt: '2026-09-27T18:07:00.000Z',
      },
      {
        id: 'shop-4',
        name: 'Greek yogurt',
        quantity: 2,
        unit: 'tubs',
        category: 'dairy',
        checked: false,
        createdAt: '2026-09-27T18:08:00.000Z',
      },
      {
        id: 'shop-5',
        name: 'Baby spinach',
        quantity: 200,
        unit: 'g',
        category: 'produce',
        checked: false,
        createdAt: '2026-09-28T08:15:00.000Z',
      },
      {
        id: 'shop-6',
        name: 'Sweet potatoes',
        quantity: 4,
        unit: 'count',
        category: 'produce',
        checked: false,
        createdAt: '2026-09-28T08:18:00.000Z',
      },
      {
        id: 'shop-7',
        name: 'Tortillas',
        quantity: 12,
        unit: 'count',
        category: 'bakery',
        checked: false,
        createdAt: '2026-09-28T08:20:00.000Z',
      },
    ];
    this.activities = [
      {
        id: 'act-1',
        action: 'Prep started',
        detail: 'Miso Salmon Traybake is now prepping',
        createdAt: '2026-10-01T17:20:00.000Z',
        tone: 'neutral',
      },
      {
        id: 'act-2',
        action: 'Meal planned',
        detail: 'Sunday Batch Chili added to sun dinner',
        createdAt: '2026-10-01T08:00:00.000Z',
        tone: 'neutral',
      },
      {
        id: 'act-3',
        action: 'Shopping checked',
        detail: 'Chicken thighs picked up',
        createdAt: '2026-09-30T17:00:00.000Z',
        tone: 'positive',
      },
      {
        id: 'act-4',
        action: 'Meal ready',
        detail: 'Roasted Veg Couscous is ready to eat',
        createdAt: '2026-09-30T12:10:00.000Z',
        tone: 'positive',
      },
      {
        id: 'act-5',
        action: 'Meal served',
        detail: 'Lemon Herb Chicken Bowls was served',
        createdAt: '2026-09-29T18:40:00.000Z',
        tone: 'positive',
      },
      {
        id: 'act-6',
        action: 'Shopping added',
        detail: 'Tortillas added to the shopping list',
        createdAt: '2026-09-28T08:20:00.000Z',
        tone: 'neutral',
      },
    ];
    this.mealSequence = this.meals.length;
    this.shoppingSequence = this.shoppingItems.length;
    this.activitySequence = this.activities.length;
  }
}
