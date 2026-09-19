import { describe, expect, it } from 'vitest';

import type { CreatePlantInput, PlantView } from '../shared/types.js';
import { NotFoundError, PlantStore, ValidationError } from './store.js';

const FIXED_NOW = new Date('2026-03-15T09:30:00.000Z');
const TODAY = '2026-03-15';
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SEED_NAMES = [
  'Monstera Deliciosa',
  'Snake Plant',
  'Pilea',
  'Boston Fern',
  'Rubber Plant',
  'Calathea Orbifolia',
  'ZZ Plant',
  'Peace Lily',
];

function fixedNow(): Date {
  return new Date(FIXED_NOW.getTime());
}

function seededStore(): PlantStore {
  return new PlantStore({ now: fixedNow });
}

function emptyStore(): PlantStore {
  return new PlantStore({ seed: false, now: fixedNow });
}

function viewFor(store: PlantStore, name: string): PlantView {
  const plant = store.list().find((candidate) => candidate.name === name);
  if (!plant) {
    throw new Error(`Expected a plant named "${name}"`);
  }
  return plant;
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`Expected an item at index ${index}`);
  }
  return item;
}

const CREATE_INPUT: CreatePlantInput = {
  name: 'Philodendron',
  species: 'Philodendron hederaceum',
  location: 'Kitchen shelf',
  light: 'Bright indirect',
  waterEvery: 7,
  notes: 'Pinch back long vines to keep it bushy.',
  health: 'watch',
};

describe('seed data', () => {
  it('creates a varied, well-shaped collection of plants', () => {
    const store = seededStore();
    const plants = store.list();

    expect(plants).toHaveLength(8);
    expect(plants.map((plant) => plant.name)).toEqual(expect.arrayContaining(SEED_NAMES));
    expect(new Set(plants.map((plant) => plant.id)).size).toBe(plants.length);

    for (const plant of plants) {
      expect(plant.id).toMatch(/^plant-\d+$/);
      expect(plant.name.length).toBeGreaterThan(0);
      expect(plant.species.length).toBeGreaterThan(0);
      expect(plant.location.length).toBeGreaterThan(0);
      expect(plant.light.length).toBeGreaterThan(0);
      expect(Number.isInteger(plant.waterEvery)).toBe(true);
      expect(plant.waterEvery).toBeGreaterThanOrEqual(1);
      expect(plant.waterEvery).toBeLessThanOrEqual(60);
      expect(plant.lastWatered === null || DATE_KEY_PATTERN.test(plant.lastWatered)).toBe(true);
      expect(Number.isFinite(Date.parse(plant.createdAt))).toBe(true);
      expect(['thriving', 'watch', 'needs-care']).toContain(plant.health);
      expect(DATE_KEY_PATTERN.test(plant.nextWatering)).toBe(true);
      expect(Number.isInteger(plant.daysUntilWatering)).toBe(true);
      expect(['due', 'soon', 'on-track']).toContain(plant.careState);
    }
  });

  it('anchors seed dates to the injected clock', () => {
    const store = seededStore();

    const monstera = viewFor(store, 'Monstera Deliciosa');
    expect(monstera.lastWatered).toBe('2026-03-06');
    expect(monstera.nextWatering).toBe('2026-03-13');
    expect(monstera.daysUntilWatering).toBe(-2);
    expect(monstera.careState).toBe('due');

    const snakePlant = viewFor(store, 'Snake Plant');
    expect(snakePlant.nextWatering).toBe('2026-03-17');
    expect(snakePlant.daysUntilWatering).toBe(2);
    expect(snakePlant.careState).toBe('soon');

    const rubberPlant = viewFor(store, 'Rubber Plant');
    expect(rubberPlant.daysUntilWatering).toBe(8);
    expect(rubberPlant.careState).toBe('on-track');

    const peaceLily = viewFor(store, 'Peace Lily');
    expect(peaceLily.lastWatered).toBeNull();
    expect(peaceLily.nextWatering).toBe(TODAY);
    expect(peaceLily.daysUntilWatering).toBe(0);
    expect(peaceLily.careState).toBe('due');
  });

  it('seeds newest-first activity history linked to the plants', () => {
    const store = seededStore();
    const activities = store.activities();

    expect(activities).toHaveLength(11);
    expect(new Set(activities.map((activity) => activity.id)).size).toBe(activities.length);

    const timestamps = activities.map((activity) => Date.parse(activity.occurredAt));
    for (let index = 1; index < timestamps.length; index += 1) {
      expect(timestamps[index - 1]).toBeGreaterThanOrEqual(timestamps[index]);
    }

    for (const activity of activities) {
      expect(activity.id).toMatch(/^activity-\d+$/);
      expect(store.get(activity.plantId)?.name).toBe(activity.plantName);
      expect(['water', 'mist', 'fertilize', 'prune']).toContain(activity.type);
      expect(typeof activity.note).toBe('string');
    }

    expect(activities[0]?.plantName).toBe('Peace Lily');
    expect(activities[0]?.type).toBe('mist');
    expect(store.activities(3)).toHaveLength(3);
    expect(store.activities(3)[0]?.id).toBe(activities[0]?.id);
  });

  it('sorts care-relevant plants first', () => {
    const store = seededStore();
    const plants = store.list();
    const rank = { due: 0, soon: 1, 'on-track': 2 };

    for (let index = 1; index < plants.length; index += 1) {
      expect(rank[at(plants, index - 1).careState]).toBeLessThanOrEqual(
        rank[at(plants, index).careState],
      );
    }

    expect(at(plants, 0).careState).toBe('due');
    expect(at(plants, plants.length - 1).name).toBe('Rubber Plant');
  });

  it('returns copies so callers cannot mutate stored plants', () => {
    const store = seededStore();
    const first = at(store.list(), 0);
    const originalName = first.name;

    first.name = 'Mutated';
    expect(store.get(first.id)?.name).toBe(originalName);
  });
});

describe('list', () => {
  it('filters by health status', () => {
    const store = seededStore();

    expect(store.list({ status: 'all' })).toHaveLength(8);
    expect(store.list({ status: 'thriving' })).toHaveLength(4);
    expect(store.list({ status: 'watch' })).toHaveLength(2);
    expect(store.list({ status: 'needs-care' })).toHaveLength(2);

    for (const plant of store.list({ status: 'thriving' })) {
      expect(plant.health).toBe('thriving');
    }
    for (const plant of store.list({ status: 'needs-care' })) {
      expect(plant.health).toBe('needs-care');
    }
  });

  it('filters by case-insensitive search across name, species, location and notes', () => {
    const store = seededStore();

    expect(store.list({ search: 'monstera' })).toHaveLength(1);
    expect(store.list({ search: 'MONSTERA' })[0]?.name).toBe('Monstera Deliciosa');
    expect(store.list({ search: 'peperomioides' })).toHaveLength(1);
    expect(store.list({ search: 'bedroom' })).toHaveLength(2);
    expect(store.list({ search: 'humidity' })[0]?.name).toBe('Boston Fern');
    expect(store.list({ search: '  fern  ' })).toHaveLength(1);
    expect(store.list({ search: 'no-such-plant' })).toHaveLength(0);
  });

  it('combines status and search filters', () => {
    const store = seededStore();
    const plants = store.list({ status: 'thriving', search: 'living' });

    expect(plants.map((plant) => plant.name)).toEqual(['Monstera Deliciosa', 'Rubber Plant']);
  });

  it('rejects unknown status filters', () => {
    const store = seededStore();
    expect(() => store.list({ status: 'sleepy' as never })).toThrow(ValidationError);
  });

  it('returns undefined for unknown ids', () => {
    expect(seededStore().get('plant-404')).toBeUndefined();
  });
});

describe('overview', () => {
  it('counts plants, care needs and recent activity', () => {
    const overview = seededStore().overview();

    expect(overview.total).toBe(8);
    expect(overview.thriving).toBe(4);
    expect(overview.needsCare).toBe(5);
    expect(overview.dueSoon).toBe(7);
    expect(overview.careToday).toBe(4);
    expect(overview.plants).toHaveLength(8);
    expect(overview.recentActivity).toHaveLength(8);
    expect(at(overview.plants, 0).careState).toBe('due');
  });

  it('counts due and soon plants from the computed schedule', () => {
    const store = seededStore();
    const plants = store.list();
    const due = plants.filter((plant) => plant.daysUntilWatering <= 0);
    const soon = plants.filter(
      (plant) => plant.daysUntilWatering > 0 && plant.daysUntilWatering <= 3,
    );

    expect(due.map((plant) => plant.name)).toEqual([
      'Boston Fern',
      'Monstera Deliciosa',
      'Calathea Orbifolia',
      'Peace Lily',
    ]);
    expect(soon.map((plant) => plant.name)).toEqual(['Pilea', 'Snake Plant', 'ZZ Plant']);
  });
});

describe('create', () => {
  it('adds a validated plant with sensible defaults', () => {
    const store = emptyStore();
    const plant = store.create(CREATE_INPUT);

    expect(plant.id).toBe('plant-1');
    expect(plant.name).toBe('Philodendron');
    expect(plant.health).toBe('watch');
    expect(plant.lastWatered).toBeNull();
    expect(plant.createdAt).toBe(FIXED_NOW.toISOString());
    expect(plant.nextWatering).toBe(TODAY);
    expect(plant.daysUntilWatering).toBe(0);
    expect(plant.careState).toBe('due');
    expect(store.list()).toHaveLength(1);
  });

  it('defaults notes and health when they are omitted', () => {
    const store = emptyStore();
    const plant = store.create({
      name: 'Aloe',
      species: 'Aloe vera',
      location: 'Windowsill',
      light: 'Bright direct',
      waterEvery: 21,
    });

    expect(plant.notes).toBe('');
    expect(plant.health).toBe('thriving');
  });

  it('trims text fields and normalises light values', () => {
    const store = emptyStore();
    const plant = store.create({
      ...CREATE_INPUT,
      name: '  Bird of Paradise  ',
      light: 'bright, indirect light',
    });

    expect(plant.name).toBe('Bird of Paradise');
    expect(plant.light).toBe('Bright indirect');
  });

  it('keeps assigning unique ids after the seed collection', () => {
    const store = seededStore();
    const created = store.create(CREATE_INPUT);

    expect(created.id).toBe('plant-9');
    expect(store.list()).toHaveLength(9);
  });

  it('does not mutate the caller input', () => {
    const store = emptyStore();
    const input = Object.freeze({ ...CREATE_INPUT, name: '  Frozen Fern  ' }) as CreatePlantInput;

    expect(() => store.create(input)).not.toThrow();
    expect(input.name).toBe('  Frozen Fern  ');
  });

  it('rejects invalid plant input', () => {
    const store = emptyStore();

    expect(() => store.create({ ...CREATE_INPUT, name: '   ' })).toThrow(/name is required/);
    expect(() => store.create({ ...CREATE_INPUT, species: '' })).toThrow(/species is required/);
    expect(() => store.create({ ...CREATE_INPUT, location: '' })).toThrow(/location is required/);
    expect(() => store.create({ ...CREATE_INPUT, waterEvery: 0 })).toThrow(ValidationError);
    expect(() => store.create({ ...CREATE_INPUT, waterEvery: 61 })).toThrow(/between 1 and 60/);
    expect(() => store.create({ ...CREATE_INPUT, waterEvery: 2.5 })).toThrow(ValidationError);
    expect(() => store.create({ ...CREATE_INPUT, waterEvery: '7' as never })).toThrow(
      ValidationError,
    );
    expect(() => store.create({ ...CREATE_INPUT, light: 'Cave darkness' })).toThrow(/light/);
    expect(() => store.create({ ...CREATE_INPUT, health: 'sleepy' as never })).toThrow(/health/);
    expect(() => store.create('nope' as never)).toThrow(/JSON object/);
    expect(store.list()).toHaveLength(0);
  });
});

describe('update', () => {
  it('patches fields and recomputes the watering schedule', () => {
    const store = seededStore();
    const updated = store.update('plant-1', {
      name: 'Monstera',
      waterEvery: 10,
      lastWatered: TODAY,
      notes: 'Moved next to the window.',
      health: 'watch',
    });

    expect(updated.id).toBe('plant-1');
    expect(updated.name).toBe('Monstera');
    expect(updated.notes).toBe('Moved next to the window.');
    expect(updated.health).toBe('watch');
    expect(updated.lastWatered).toBe(TODAY);
    expect(updated.nextWatering).toBe('2026-03-25');
    expect(updated.daysUntilWatering).toBe(10);
    expect(updated.careState).toBe('on-track');
    expect(updated.species).toBe('Monstera deliciosa');
    expect(store.get('plant-1')?.name).toBe('Monstera');
  });

  it('accepts clearing lastWatered and returns the existing plant for an empty patch', () => {
    const store = seededStore();
    const cleared = store.update('plant-2', { lastWatered: null });

    expect(cleared.lastWatered).toBeNull();
    expect(cleared.nextWatering).toBe(TODAY);
    expect(cleared.careState).toBe('due');

    const untouched = store.update('plant-3', {});
    expect(untouched).toEqual(store.get('plant-3'));
  });

  it('rejects invalid updates and unknown ids', () => {
    const store = seededStore();

    expect(() => store.update('plant-1', { waterEvery: 0 })).toThrow(/between 1 and 60/);
    expect(() => store.update('plant-1', { name: '' })).toThrow(/name is required/);
    expect(() => store.update('plant-1', { health: 'nope' as never })).toThrow(/health/);
    expect(() => store.update('plant-1', { lastWatered: '15-03-2026' })).toThrow(/lastWatered/);
    expect(() => store.update('plant-1', { lastWatered: '2026-02-31' })).toThrow(/lastWatered/);
    expect(() => store.update('plant-404', { name: 'Ghost' })).toThrow(NotFoundError);
  });
});

describe('remove', () => {
  it('removes a plant and rejects a second removal', () => {
    const store = seededStore();
    store.remove('plant-8');

    expect(store.get('plant-8')).toBeUndefined();
    expect(store.list()).toHaveLength(7);
    expect(() => store.remove('plant-8')).toThrow(NotFoundError);
  });
});

describe('logCare', () => {
  it('records watering, resets lastWatered and adds the newest activity', () => {
    const store = seededStore();
    const result = store.logCare('plant-3', { type: 'water', note: '  Gave it a drink.  ' });

    expect(result.plant.id).toBe('plant-3');
    expect(result.plant.lastWatered).toBe(TODAY);
    expect(result.plant.nextWatering).toBe('2026-03-20');
    expect(result.plant.daysUntilWatering).toBe(5);
    expect(result.plant.careState).toBe('on-track');

    expect(result.activity.id).toMatch(/^activity-\d+$/);
    expect(result.activity.plantId).toBe('plant-3');
    expect(result.activity.plantName).toBe('Pilea');
    expect(result.activity.type).toBe('water');
    expect(result.activity.note).toBe('Gave it a drink.');
    expect(result.activity.occurredAt).toBe(FIXED_NOW.toISOString());

    const activities = store.activities();
    expect(activities).toHaveLength(12);
    expect(activities[0]).toEqual(result.activity);
  });

  it('logs non-water care without changing the watering schedule', () => {
    const store = seededStore();
    const before = store.get('plant-1');
    const result = store.logCare('plant-1', { type: 'mist' });

    expect(result.plant.lastWatered).toBe(before?.lastWatered);
    expect(result.plant.nextWatering).toBe(before?.nextWatering);
    expect(result.activity.note).toBe('');
    expect(store.activities(1)[0]?.type).toBe('mist');
  });

  it('waters a plant that has never been watered', () => {
    const store = seededStore();
    const result = store.logCare('plant-8', { type: 'water' });

    expect(result.plant.lastWatered).toBe(TODAY);
    expect(result.plant.nextWatering).toBe('2026-03-21');
    expect(result.plant.careState).toBe('on-track');
  });

  it('rejects invalid care input and unknown ids', () => {
    const store = seededStore();

    expect(() => store.logCare('plant-1', { type: 'sing' as never })).toThrow(
      /type must be one of/,
    );
    expect(() => store.logCare('plant-1', {} as never)).toThrow(/type must be one of/);
    expect(() => store.logCare('plant-1', 'water' as never)).toThrow(/JSON object/);
    expect(() => store.logCare('plant-404', { type: 'water' })).toThrow(NotFoundError);
  });

  it('validates activity limits', () => {
    const store = seededStore();

    expect(store.activities(5)).toHaveLength(5);
    expect(() => store.activities(0)).toThrow(ValidationError);
    expect(() => store.activities(1.5)).toThrow(ValidationError);
  });
});
