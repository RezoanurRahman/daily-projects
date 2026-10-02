export const MEAL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type MealDay = (typeof MEAL_DAYS)[number];

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const MEAL_STATUSES = ['planned', 'prepping', 'ready', 'served'] as const;
export type PrepStatus = (typeof MEAL_STATUSES)[number];

export const ACTIVITY_TONES = ['positive', 'neutral', 'warning'] as const;
export type ActivityTone = (typeof ACTIVITY_TONES)[number];

export interface Meal {
  id: string;
  title: string;
  emoji: string;
  day: MealDay;
  slot: MealSlot;
  status: PrepStatus;
  servings: number;
  prepMinutes: number;
  tags: string[];
  ingredients: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  category: string;
  checked: boolean;
  createdAt: string;
}

export interface Activity {
  id: string;
  action: string;
  detail: string;
  createdAt: string;
  tone: ActivityTone;
}

export interface OverviewStats {
  plannedMeals: number;
  preppingMeals: number;
  readyMeals: number;
  servedMeals: number;
  totalServings: number;
  prepMinutes: number;
  shoppingRemaining: number;
}

export interface Overview {
  meals: Meal[];
  shopping: ShoppingItem[];
  activities: Activity[];
  stats: OverviewStats;
}

export interface CreateMealInput {
  title: string;
  emoji: string;
  day: MealDay;
  slot: MealSlot;
  servings: number;
  prepMinutes: number;
  tags?: string[];
  ingredients?: string[];
  notes?: string;
}

export interface CreateShoppingItemInput {
  name: string;
  quantity: number;
  unit: string;
  category: string;
}

export type UpdateMealInput = Partial<CreateMealInput>;

export interface UpdateMealStatusInput {
  status: PrepStatus;
}

export type UpdateShoppingItemInput = Partial<CreateShoppingItemInput>;

export interface UpdateShoppingCheckedInput {
  checked: boolean;
}
