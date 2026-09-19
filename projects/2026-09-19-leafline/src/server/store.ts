import type {
  Activity,
  CareInput,
  CareState,
  CareType,
  CreatePlantInput,
  HealthStatus,
  LightLevel,
  Overview,
  Plant,
  PlantStatusFilter,
  PlantView,
  UpdatePlantInput,
} from '../shared/types.js';

const HEALTH_STATUSES: readonly HealthStatus[] = ['thriving', 'watch', 'needs-care'];
const CARE_TYPES: readonly CareType[] = ['water', 'mist', 'fertilize', 'prune'];
const LIGHT_LEVELS: readonly LightLevel[] = [
  'Low light',
  'Medium light',
  'Bright indirect',
  'Bright direct',
  'Full sun',
];
const STATUS_FILTERS: readonly PlantStatusFilter[] = ['all', 'thriving', 'watch', 'needs-care'];

const NAME_MAX_LENGTH = 80;
const SPECIES_MAX_LENGTH = 80;
const LOCATION_MAX_LENGTH = 60;
const NOTES_MAX_LENGTH = 500;
const RECENT_ACTIVITY_LIMIT = 8;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const LIGHT_ALIASES: Record<string, LightLevel> = {
  low: 'Low light',
  'low light': 'Low light',
  shade: 'Low light',
  'full shade': 'Low light',
  medium: 'Medium light',
  'medium light': 'Medium light',
  moderate: 'Medium light',
  'moderate light': 'Medium light',
  'partial shade': 'Medium light',
  'partial sun': 'Medium light',
  bright: 'Bright indirect',
  indirect: 'Bright indirect',
  'indirect light': 'Bright indirect',
  'bright indirect': 'Bright indirect',
  'bright indirect light': 'Bright indirect',
  filtered: 'Bright indirect',
  'bright filtered': 'Bright indirect',
  direct: 'Bright direct',
  'direct light': 'Bright direct',
  'bright direct': 'Bright direct',
  'bright direct light': 'Bright direct',
  sun: 'Full sun',
  'full sun': 'Full sun',
};

const CARE_STATE_ORDER: Record<CareState, number> = { due: 0, soon: 1, 'on-track': 2 };

export class StoreError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
  }
}

export class ValidationError extends StoreError {
  constructor(message: string) {
    super(message, 400);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends StoreError {
  constructor(message: string) {
    super(message, 404);
    this.name = 'NotFoundError';
  }
}

export interface PlantStoreOptions {
  seed?: boolean;
  now?: () => Date;
}

export interface ListPlantsOptions {
  status?: PlantStatusFilter;
  search?: string;
}

export interface CareLog {
  plant: PlantView;
  activity: Activity;
}

interface SeedPlant {
  name: string;
  species: string;
  location: string;
  light: LightLevel;
  waterEvery: number;
  wateredDaysAgo: number | null;
  health: HealthStatus;
  notes: string;
  createdDaysAgo: number;
}

interface SeedActivity {
  plantName: string;
  type: CareType;
  note: string;
  hoursAgo: number;
}

const SEED_PLANTS: readonly SeedPlant[] = [
  {
    name: 'Monstera Deliciosa',
    species: 'Monstera deliciosa',
    location: 'Living room',
    light: 'Bright indirect',
    waterEvery: 7,
    wateredDaysAgo: 9,
    health: 'thriving',
    notes: 'Rotate a quarter turn each week so it grows evenly.',
    createdDaysAgo: 120,
  },
  {
    name: 'Snake Plant',
    species: 'Dracaena trifasciata',
    location: 'Bedroom',
    light: 'Low light',
    waterEvery: 14,
    wateredDaysAgo: 12,
    health: 'thriving',
    notes: 'Let the soil dry out completely between waterings.',
    createdDaysAgo: 210,
  },
  {
    name: 'Pilea',
    species: 'Pilea peperomioides',
    location: 'Home office',
    light: 'Medium light',
    waterEvery: 5,
    wateredDaysAgo: 4,
    health: 'needs-care',
    notes: 'Leaves curl inward when it is thirsty.',
    createdDaysAgo: 95,
  },
  {
    name: 'Boston Fern',
    species: 'Nephrolepis exaltata',
    location: 'Bathroom',
    light: 'Bright indirect',
    waterEvery: 3,
    wateredDaysAgo: 6,
    health: 'needs-care',
    notes: 'Loves humidity; mist the fronds on dry mornings.',
    createdDaysAgo: 60,
  },
  {
    name: 'Rubber Plant',
    species: 'Ficus elastica',
    location: 'Living room',
    light: 'Bright indirect',
    waterEvery: 10,
    wateredDaysAgo: 2,
    health: 'thriving',
    notes: 'Wipe the leaves monthly so they can breathe.',
    createdDaysAgo: 150,
  },
  {
    name: 'Calathea Orbifolia',
    species: 'Goeppertia orbifolia',
    location: 'Bedroom',
    light: 'Medium light',
    waterEvery: 4,
    wateredDaysAgo: 5,
    health: 'watch',
    notes: 'Use filtered water; brown edges mean tap water salts.',
    createdDaysAgo: 80,
  },
  {
    name: 'ZZ Plant',
    species: 'Zamioculcas zamiifolia',
    location: 'Hallway',
    light: 'Low light',
    waterEvery: 21,
    wateredDaysAgo: 19,
    health: 'thriving',
    notes: 'Forgiving of missed waterings.',
    createdDaysAgo: 240,
  },
  {
    name: 'Peace Lily',
    species: 'Spathiphyllum wallisii',
    location: 'Bathroom',
    light: 'Medium light',
    waterEvery: 6,
    wateredDaysAgo: null,
    health: 'watch',
    notes: 'Droops dramatically when it needs a drink.',
    createdDaysAgo: 45,
  },
];

const SEED_ACTIVITIES: readonly SeedActivity[] = [
  {
    plantName: 'Peace Lily',
    type: 'mist',
    note: 'Misted the leaves after a dry afternoon.',
    hoursAgo: 5,
  },
  { plantName: 'Peace Lily', type: 'prune', note: 'Trimmed two yellow leaves.', hoursAgo: 26 },
  {
    plantName: 'Calathea Orbifolia',
    type: 'fertilize',
    note: 'Half-strength liquid fertilizer.',
    hoursAgo: 36,
  },
  {
    plantName: 'Rubber Plant',
    type: 'water',
    note: 'Watered and rotated toward the window.',
    hoursAgo: 48,
  },
  { plantName: 'Boston Fern', type: 'mist', note: 'Misted the fronds.', hoursAgo: 72 },
  { plantName: 'Pilea', type: 'water', note: 'Watered until it drained through.', hoursAgo: 96 },
  {
    plantName: 'Boston Fern',
    type: 'water',
    note: 'Soaked the root ball in the sink.',
    hoursAgo: 144,
  },
  {
    plantName: 'Monstera Deliciosa',
    type: 'mist',
    note: 'Misted the aerial roots.',
    hoursAgo: 192,
  },
  {
    plantName: 'Monstera Deliciosa',
    type: 'water',
    note: 'Watered until it drained through.',
    hoursAgo: 216,
  },
  {
    plantName: 'Snake Plant',
    type: 'water',
    note: 'Light watering after two dry weeks.',
    hoursAgo: 288,
  },
  { plantName: 'ZZ Plant', type: 'water', note: 'Watered sparingly.', hoursAgo: 456 },
];

export class PlantStore {
  private readonly plants: Plant[] = [];
  private readonly activityLog: Activity[] = [];
  private readonly now: () => Date;
  private plantSequence = 1;
  private activitySequence = 1;

  constructor(options: PlantStoreOptions = {}) {
    this.now = options.now ?? ((): Date => new Date());
    if (options.seed !== false) {
      this.seed();
    }
  }

  list(options: ListPlantsOptions = {}): PlantView[] {
    const status = parseStatusFilter(options.status);
    const search = typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
    const today = dateKey(this.now());

    return this.plants
      .filter((plant) => status === 'all' || plant.health === status)
      .filter((plant) => search === '' || matchesSearch(plant, search))
      .map((plant) => this.toView(plant, today))
      .sort(comparePlantViews);
  }

  get(id: string): PlantView | undefined {
    const plant = this.findPlant(id);
    if (!plant) return undefined;
    return this.toView(plant, dateKey(this.now()));
  }

  create(input: CreatePlantInput): PlantView {
    const fields = requireFields(input, 'plant input');
    const plant: Plant = {
      id: this.nextPlantId(),
      name: parseRequiredString(fields.name, 'name', NAME_MAX_LENGTH),
      species: parseRequiredString(fields.species, 'species', SPECIES_MAX_LENGTH),
      location: parseRequiredString(fields.location, 'location', LOCATION_MAX_LENGTH),
      light: parseLight(fields.light),
      waterEvery: parseWaterEvery(fields.waterEvery),
      lastWatered: null,
      notes: parseOptionalString(fields.notes, 'notes', NOTES_MAX_LENGTH),
      health:
        fields.health === undefined || fields.health === null
          ? 'thriving'
          : parseHealth(fields.health),
      createdAt: this.now().toISOString(),
    };

    this.plants.push(plant);
    return this.toView(plant, dateKey(this.now()));
  }

  update(id: string, input: UpdatePlantInput): PlantView {
    const plant = this.requirePlant(id);
    const patch = parseUpdateInput(input);

    if (patch.name !== undefined) plant.name = patch.name;
    if (patch.species !== undefined) plant.species = patch.species;
    if (patch.location !== undefined) plant.location = patch.location;
    if (patch.light !== undefined) plant.light = patch.light;
    if (patch.waterEvery !== undefined) plant.waterEvery = patch.waterEvery;
    if (patch.notes !== undefined) plant.notes = patch.notes;
    if (patch.health !== undefined) plant.health = patch.health;
    if (patch.lastWatered !== undefined) plant.lastWatered = patch.lastWatered;

    return this.toView(plant, dateKey(this.now()));
  }

  remove(id: string): void {
    const plant = this.requirePlant(id);
    const index = this.plants.indexOf(plant);
    this.plants.splice(index, 1);
  }

  logCare(id: string, input: CareInput): CareLog {
    const plant = this.requirePlant(id);
    const fields = requireFields(input, 'care input');
    const type = parseCareType(fields.type);
    const note = parseOptionalString(fields.note, 'note', NOTES_MAX_LENGTH);
    const now = this.now();

    if (type === 'water') {
      plant.lastWatered = dateKey(now);
    }

    const activity: Activity = {
      id: this.nextActivityId(),
      plantId: plant.id,
      plantName: plant.name,
      type,
      note,
      occurredAt: now.toISOString(),
    };
    this.activityLog.push(activity);

    return { plant: this.toView(plant, dateKey(now)), activity: { ...activity } };
  }

  activities(limit?: number): Activity[] {
    const sorted = [...this.activityLog]
      .sort(compareActivities)
      .map((activity) => ({ ...activity }));

    if (limit === undefined) {
      return sorted;
    }
    if (!Number.isInteger(limit) || limit < 1) {
      throw new ValidationError('limit must be a positive whole number');
    }
    return sorted.slice(0, limit);
  }

  overview(): Overview {
    const plants = this.list();

    return {
      total: plants.length,
      thriving: plants.filter((plant) => plant.health === 'thriving').length,
      needsCare: plants.filter(
        (plant) => plant.careState === 'due' || plant.health === 'needs-care',
      ).length,
      dueSoon: plants.filter((plant) => plant.careState !== 'on-track').length,
      careToday: plants.filter((plant) => plant.daysUntilWatering <= 0).length,
      plants,
      recentActivity: this.activities(RECENT_ACTIVITY_LIMIT),
    };
  }

  private seed(): void {
    const now = this.now();
    const today = dateKey(now);

    for (const spec of SEED_PLANTS) {
      this.plants.push({
        id: this.nextPlantId(),
        name: spec.name,
        species: spec.species,
        location: spec.location,
        light: spec.light,
        waterEvery: spec.waterEvery,
        lastWatered:
          spec.wateredDaysAgo === null ? null : shiftDateKey(today, -spec.wateredDaysAgo),
        notes: spec.notes,
        health: spec.health,
        createdAt: new Date(now.getTime() - spec.createdDaysAgo * DAY_MS).toISOString(),
      });
    }

    const plantsByName = new Map(this.plants.map((plant) => [plant.name, plant]));
    for (const spec of SEED_ACTIVITIES) {
      const plant = plantsByName.get(spec.plantName);
      if (!plant) continue;
      this.activityLog.push({
        id: this.nextActivityId(),
        plantId: plant.id,
        plantName: plant.name,
        type: spec.type,
        note: spec.note,
        occurredAt: new Date(now.getTime() - spec.hoursAgo * HOUR_MS).toISOString(),
      });
    }
  }

  private toView(plant: Plant, today: string): PlantView {
    const nextWatering = nextWateringFor(plant, today);
    const daysUntilWatering = daysBetweenKeys(today, nextWatering);

    return {
      ...plant,
      nextWatering,
      daysUntilWatering,
      careState: careStateFor(daysUntilWatering),
    };
  }

  private findPlant(id: string): Plant | undefined {
    if (typeof id !== 'string' || id.trim() === '') return undefined;
    return this.plants.find((plant) => plant.id === id);
  }

  private requirePlant(id: string): Plant {
    const plant = this.findPlant(id);
    if (!plant) {
      throw new NotFoundError(`Plant with id "${id}" was not found`);
    }
    return plant;
  }

  private nextPlantId(): string {
    const id = `plant-${this.plantSequence}`;
    this.plantSequence += 1;
    return id;
  }

  private nextActivityId(): string {
    const id = `activity-${this.activitySequence}`;
    this.activitySequence += 1;
    return id;
  }
}

function requireFields(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function parseRequiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be ${maxLength} characters or fewer`);
  }
  return trimmed;
}

function parseOptionalString(value: unknown, field: string, maxLength: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be ${maxLength} characters or fewer`);
  }
  return trimmed;
}

function parseWaterEvery(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 60) {
    throw new ValidationError('waterEvery must be a whole number between 1 and 60');
  }
  return value;
}

function parseHealth(value: unknown): HealthStatus {
  if (typeof value !== 'string' || !HEALTH_STATUSES.includes(value as HealthStatus)) {
    throw new ValidationError(`health must be one of: ${HEALTH_STATUSES.join(', ')}`);
  }
  return value as HealthStatus;
}

function parseCareType(value: unknown): CareType {
  if (typeof value !== 'string' || !CARE_TYPES.includes(value as CareType)) {
    throw new ValidationError(`type must be one of: ${CARE_TYPES.join(', ')}`);
  }
  return value as CareType;
}

function parseStatusFilter(value: unknown): PlantStatusFilter {
  if (value === undefined || value === null || value === '') return 'all';
  if (typeof value !== 'string' || !STATUS_FILTERS.includes(value as PlantStatusFilter)) {
    throw new ValidationError(`status must be one of: ${STATUS_FILTERS.join(', ')}`);
  }
  return value as PlantStatusFilter;
}

function parseLight(value: unknown): LightLevel {
  if (typeof value === 'string') {
    const normalized = value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const alias = LIGHT_ALIASES[normalized];
    if (alias) return alias;
    if (normalized.includes('indirect') || normalized.includes('filtered'))
      return 'Bright indirect';
    if (normalized.includes('direct')) return 'Bright direct';
    if (normalized.includes('full sun')) return 'Full sun';
    if (normalized.includes('shade') || normalized.includes('low')) return 'Low light';
    if (normalized.includes('medium') || normalized.includes('moderate')) return 'Medium light';
  }
  throw new ValidationError(`light must be one of: ${LIGHT_LEVELS.join(', ')}`);
}

function parseDateKey(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !DATE_KEY_PATTERN.test(value.trim())) {
    throw new ValidationError(`${field} must be a date in YYYY-MM-DD format or null`);
  }
  const key = value.trim();
  if (!parseDate(key)) {
    throw new ValidationError(`${field} must be a real calendar date in YYYY-MM-DD format`);
  }
  return key;
}

interface PlantPatch {
  name?: string;
  species?: string;
  location?: string;
  light?: LightLevel;
  waterEvery?: number;
  notes?: string;
  health?: HealthStatus;
  lastWatered?: string | null;
}

function parseUpdateInput(input: UpdatePlantInput): PlantPatch {
  const fields = requireFields(input, 'plant update');
  const patch: PlantPatch = {};

  if (fields.name !== undefined)
    patch.name = parseRequiredString(fields.name, 'name', NAME_MAX_LENGTH);
  if (fields.species !== undefined) {
    patch.species = parseRequiredString(fields.species, 'species', SPECIES_MAX_LENGTH);
  }
  if (fields.location !== undefined) {
    patch.location = parseRequiredString(fields.location, 'location', LOCATION_MAX_LENGTH);
  }
  if (fields.light !== undefined) patch.light = parseLight(fields.light);
  if (fields.waterEvery !== undefined) patch.waterEvery = parseWaterEvery(fields.waterEvery);
  if (fields.notes !== undefined)
    patch.notes = parseOptionalString(fields.notes, 'notes', NOTES_MAX_LENGTH);
  if (fields.health !== undefined) patch.health = parseHealth(fields.health);
  if (fields.lastWatered !== undefined)
    patch.lastWatered = parseDateKey(fields.lastWatered, 'lastWatered');

  return patch;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDate(key: string): Date | null {
  if (!DATE_KEY_PATTERN.test(key)) return null;
  const year = Number.parseInt(key.slice(0, 4), 10);
  const month = Number.parseInt(key.slice(5, 7), 10);
  const day = Number.parseInt(key.slice(8, 10), 10);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime()) || dateKey(date) !== key) return null;
  return date;
}

function shiftDateKey(key: string, days: number): string {
  const date = parseDate(key);
  if (!date) {
    throw new ValidationError(`${key} is not a valid YYYY-MM-DD date`);
  }
  return dateKey(new Date(date.getTime() + days * DAY_MS));
}

function daysBetweenKeys(from: string, to: string): number {
  const start = parseDate(from);
  const end = parseDate(to);
  if (!start || !end) {
    throw new ValidationError(`Cannot compare ${from} with ${to}`);
  }
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

function nextWateringFor(plant: Plant, today: string): string {
  if (!plant.lastWatered) return today;
  return shiftDateKey(plant.lastWatered, plant.waterEvery);
}

function careStateFor(daysUntilWatering: number): CareState {
  if (daysUntilWatering <= 0) return 'due';
  if (daysUntilWatering <= 3) return 'soon';
  return 'on-track';
}

function matchesSearch(plant: Plant, needle: string): boolean {
  return [plant.name, plant.species, plant.location, plant.notes].some((value) =>
    value.toLowerCase().includes(needle),
  );
}

function comparePlantViews(a: PlantView, b: PlantView): number {
  return (
    CARE_STATE_ORDER[a.careState] - CARE_STATE_ORDER[b.careState] ||
    a.daysUntilWatering - b.daysUntilWatering ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  );
}

function compareActivities(a: Activity, b: Activity): number {
  if (a.occurredAt !== b.occurredAt) {
    return a.occurredAt < b.occurredAt ? 1 : -1;
  }
  return sequenceOf(b.id) - sequenceOf(a.id);
}

function sequenceOf(id: string): number {
  const match = /(\d+)$/.exec(id);
  return match ? Number.parseInt(match[1] ?? '0', 10) : 0;
}
