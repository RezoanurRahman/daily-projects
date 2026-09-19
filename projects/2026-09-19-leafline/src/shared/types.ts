export const HEALTH_STATUSES = ['thriving', 'watch', 'needs-care'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export const CARE_TYPES = ['water', 'mist', 'fertilize', 'prune'] as const;
export type CareType = (typeof CARE_TYPES)[number];

export const CARE_STATES = ['due', 'soon', 'on-track'] as const;
export type CareState = (typeof CARE_STATES)[number];

export const LIGHT_LEVELS = [
  'Low light',
  'Medium light',
  'Bright indirect',
  'Bright direct',
  'Full sun',
] as const;
export type LightLevel = (typeof LIGHT_LEVELS)[number];

export const PLANT_STATUS_FILTERS = ['all', 'thriving', 'watch', 'needs-care'] as const;
export type PlantStatusFilter = (typeof PLANT_STATUS_FILTERS)[number];

export interface Plant {
  id: string;
  name: string;
  species: string;
  location: string;
  light: string;
  waterEvery: number;
  lastWatered: string | null;
  notes: string;
  health: HealthStatus;
  createdAt: string;
}

export interface PlantView extends Plant {
  nextWatering: string;
  daysUntilWatering: number;
  careState: CareState;
}

export interface Activity {
  id: string;
  plantId: string;
  plantName: string;
  type: CareType;
  note: string;
  occurredAt: string;
}

export interface Overview {
  total: number;
  thriving: number;
  needsCare: number;
  dueSoon: number;
  careToday: number;
  plants: PlantView[];
  recentActivity: Activity[];
}

export interface CreatePlantInput {
  name: string;
  species: string;
  location: string;
  light: string;
  waterEvery: number;
  notes?: string;
  health?: HealthStatus;
}

export interface UpdatePlantInput {
  name?: string;
  species?: string;
  location?: string;
  light?: string;
  waterEvery?: number;
  notes?: string;
  health?: HealthStatus;
  lastWatered?: string | null;
}

export interface CareInput {
  type: CareType;
  note?: string;
}

export interface HealthResponse {
  status: 'ok';
  service: 'leafline';
}

export interface PlantsResponse {
  plants: PlantView[];
}

export interface ActivityResponse {
  activity: Activity[];
}

export interface CareLogResponse {
  plant: PlantView;
  activity: Activity;
}

export interface ApiError {
  error: string;
}
