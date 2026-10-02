import { beforeEach, describe, expect, it } from 'vitest';
import { MealStore } from './store';
import type { CreateMealInput, PrepStatus } from '../src/shared/types';

const FIXED_NOW = '2026-10-02T09:00:00.000Z';

function createStore(): MealStore {
  return new MealStore({ now: () => new Date(FIXED_NOW) });
}

const validMeal: CreateMealInput = {
  title: '  Test Meal  ',
  emoji: '🍲',
  day: 'wed',
  slot: 'dinner',
  servings: 4,
  prepMinutes: 30,
  tags: ['leftovers'],
  ingredients: ['rice', 'beans'],
  notes: '   ',
};

describe('MealStore seed data', () => {
  let store: MealStore;

  beforeEach(() => {
    store = createStore();
  });

  it('seeds meals, shopping items and activities deterministically', () => {
    const overview = store.getOverview();

    expect(overview.meals).toHaveLength(8);
    expect(overview.shopping).toHaveLength(7);
    expect(overview.activities).toHaveLength(6);
    expect(overview.meals.map((meal) => meal.id)).toEqual([
      'meal-1',
      'meal-2',
      'meal-3',
      'meal-4',
      'meal-5',
      'meal-6',
      'meal-7',
      'meal-8',
    ]);
    expect(overview.meals.map((meal) => meal.status)).toEqual([
      'served',
      'served',
      'ready',
      'prepping',
      'planned',
      'planned',
      'planned',
      'planned',
    ]);
    expect(new MealStore().getOverview()).toEqual(new MealStore().getOverview());
  });

  it('derives stats from current seed data', () => {
    expect(store.getOverview().stats).toEqual({
      plannedMeals: 4,
      preppingMeals: 1,
      readyMeals: 1,
      servedMeals: 2,
      totalServings: 30,
      prepMinutes: 240,
      shoppingRemaining: 5,
    });
  });

  it('keeps activities newest first', () => {
    const timestamps = store.getOverview().activities.map((activity) => activity.createdAt);
    const sorted = [...timestamps].sort().reverse();
    expect(timestamps).toEqual(sorted);
  });

  it('returns safe copies instead of internal references', () => {
    const [meal] = store.listMeals();
    meal.title = 'Hacked title';
    meal.tags.push('hacked');
    expect(store.listMeals()[0]?.title).toBe('Overnight Oats');
    expect(store.listMeals()[0]?.tags).toEqual(['breakfast', 'make-ahead']);

    const overview = store.getOverview();
    overview.shopping[2]!.checked = true;
    overview.stats.plannedMeals = 999;
    expect(store.listShopping()[2]?.checked).toBe(false);
    expect(store.getOverview().stats.plannedMeals).toBe(4);
  });
});

describe('MealStore meals', () => {
  let store: MealStore;

  beforeEach(() => {
    store = createStore();
  });

  it('creates a planned meal, normalizes input and records activity', () => {
    const meal = store.createMeal(validMeal);

    expect(meal).toMatchObject({
      id: 'meal-9',
      title: 'Test Meal',
      emoji: '🍲',
      day: 'wed',
      slot: 'dinner',
      status: 'planned',
      servings: 4,
      prepMinutes: 30,
      tags: ['leftovers'],
      ingredients: ['rice', 'beans'],
      notes: '',
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    expect(store.listMeals()).toHaveLength(9);
    expect(store.getOverview().stats).toMatchObject({
      plannedMeals: 5,
      totalServings: 34,
      prepMinutes: 270,
    });
    const [activity] = store.getOverview().activities;
    expect(activity).toMatchObject({ action: 'Meal planned', tone: 'neutral' });
    expect(activity?.detail).toContain('Test Meal');
  });

  it('rejects invalid meal input without adding a meal', () => {
    expect(() => store.createMeal({ ...validMeal, title: '   ' })).toThrow(/title/i);
    expect(() => store.createMeal({ ...validMeal, day: 'funday' as never })).toThrow(/day/i);
    expect(() => store.createMeal({ ...validMeal, slot: 'brunch' as never })).toThrow(/slot/i);
    expect(() => store.createMeal({ ...validMeal, servings: 0 })).toThrow(/servings/i);
    expect(() => store.createMeal({ ...validMeal, prepMinutes: -5 })).toThrow(/prep minutes/i);
    expect(store.listMeals()).toHaveLength(8);
  });

  it('transitions status, updates the timestamp and records activity', () => {
    const prepping = store.updateMealStatus('meal-5', 'prepping');
    expect(prepping.status).toBe('prepping');
    expect(prepping.updatedAt).toBe(FIXED_NOW);
    expect(store.getOverview().stats).toMatchObject({ plannedMeals: 3, preppingMeals: 2 });
    expect(store.getOverview().activities[0]).toMatchObject({
      action: 'Prep started',
      detail: 'Chickpea Smash Wraps is now prepping',
      tone: 'neutral',
    });

    expect(store.updateMealStatus('meal-5', 'ready').status).toBe('ready');
    expect(store.getOverview().activities[0]).toMatchObject({
      action: 'Meal ready',
      tone: 'positive',
    });

    expect(store.updateMealStatus('meal-5', 'served').status).toBe('served');
    expect(store.getOverview().stats).toMatchObject({
      plannedMeals: 3,
      preppingMeals: 1,
      readyMeals: 1,
      servedMeals: 3,
    });
  });

  it('does not record activity for a no-op status update', () => {
    const before = store.getOverview().activities.length;
    const meal = store.updateMealStatus('meal-5', 'planned');
    expect(meal.status).toBe('planned');
    expect(store.getOverview().activities).toHaveLength(before);
  });

  it('throws clear errors for unknown meals and statuses', () => {
    expect(() => store.updateMealStatus('meal-999', 'ready')).toThrow('Meal not found: meal-999');
    expect(() => store.updateMealStatus('meal-5', 'cold' as PrepStatus)).toThrow(
      /unknown meal status/i,
    );
    expect(() => store.deleteMeal('meal-999')).toThrow('Meal not found: meal-999');
  });

  it('deletes a meal and records activity', () => {
    const removed = store.deleteMeal('meal-5');
    expect(removed.id).toBe('meal-5');
    expect(store.listMeals()).toHaveLength(7);
    expect(store.listMeals().some((meal) => meal.id === 'meal-5')).toBe(false);
    expect(store.getOverview().activities[0]).toMatchObject({
      action: 'Meal removed',
      tone: 'warning',
    });
  });
});

describe('MealStore shopping', () => {
  let store: MealStore;

  beforeEach(() => {
    store = createStore();
  });

  it('toggles checked state and keeps shoppingRemaining derived', () => {
    const checked = store.updateShoppingChecked('shop-3', true);
    expect(checked.checked).toBe(true);
    expect(store.getOverview().stats.shoppingRemaining).toBe(4);
    expect(store.getOverview().activities[0]).toMatchObject({
      action: 'Shopping checked',
      detail: 'Black beans picked up',
      tone: 'positive',
    });

    const unchecked = store.updateShoppingChecked('shop-3', false);
    expect(unchecked.checked).toBe(false);
    expect(store.getOverview().stats.shoppingRemaining).toBe(5);
    expect(store.getOverview().activities[0]).toMatchObject({ action: 'Shopping unchecked' });
  });

  it('does not record activity for a no-op toggle', () => {
    const before = store.getOverview().activities.length;
    store.updateShoppingChecked('shop-1', true);
    expect(store.getOverview().activities).toHaveLength(before);
  });

  it('creates, normalizes and removes shopping items with activity', () => {
    const item = store.createShoppingItem({
      name: '  Olive oil ',
      quantity: 2,
      unit: '  btl ',
      category: 'pantry',
    });
    expect(item).toMatchObject({
      id: 'shop-8',
      name: 'Olive oil',
      quantity: 2,
      unit: 'btl',
      category: 'pantry',
      checked: false,
      createdAt: FIXED_NOW,
    });
    expect(store.listShopping()).toHaveLength(8);
    expect(store.getOverview().activities[0]).toMatchObject({ action: 'Shopping added' });

    const removed = store.deleteShoppingItem('shop-8');
    expect(removed.id).toBe('shop-8');
    expect(store.listShopping()).toHaveLength(7);
    expect(store.getOverview().activities[0]).toMatchObject({
      action: 'Shopping removed',
      tone: 'warning',
    });
  });

  it('falls back to sensible defaults for blank unit and category', () => {
    const item = store.createShoppingItem({ name: 'Ice', quantity: 1, unit: ' ', category: '' });
    expect(item.unit).toBe('item');
    expect(item.category).toBe('other');
  });

  it('rejects invalid shopping input and unknown ids', () => {
    expect(() =>
      store.createShoppingItem({ name: '   ', quantity: 1, unit: 'g', category: 'pantry' }),
    ).toThrow(/name/i);
    expect(() =>
      store.createShoppingItem({ name: 'Rice', quantity: 0, unit: 'g', category: 'pantry' }),
    ).toThrow(/quantity/i);
    expect(() => store.updateShoppingChecked('shop-999', true)).toThrow(
      'Shopping item not found: shop-999',
    );
    expect(() => store.deleteShoppingItem('shop-999')).toThrow('Shopping item not found: shop-999');
    expect(store.listShopping()).toHaveLength(7);
  });
});
