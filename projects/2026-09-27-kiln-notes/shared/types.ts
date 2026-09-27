export const FIRING_STATUSES = [
  'planned',
  'loading',
  'firing',
  'cooling',
  'complete',
  'cancelled'
] as const

export type FiringStatus = (typeof FIRING_STATUSES)[number]

export const ACTIVITY_KINDS = ['created', 'status', 'updated', 'deleted'] as const

export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export interface Firing {
  id: string
  name: string
  kiln: string
  status: FiringStatus
  /** Pyrometric cone target, for example 6 for cone 6. */
  cone: number
  /** Peak temperature in degrees Celsius. */
  peakTemperature: number
  /** Number of pieces loaded into the kiln. */
  pieces: number
  /** ISO 8601 timestamp for when the firing started. */
  startedAt: string
  /** ISO 8601 timestamp, or null while the firing is still running. */
  completedAt: string | null
  notes: string
  clayBody: string
  glazes: string[]
  /** ISO 8601 timestamp for when the record was created. */
  createdAt: string
}

export type CreateFiring = {
  name: string
  kiln: string
  status: FiringStatus
  cone: number
  peakTemperature: number
  pieces: number
  startedAt: string
  notes: string
  clayBody: string
  glazes: string[]
}

export type UpdateFiring = Partial<CreateFiring>

export interface Activity {
  id: string
  kind: ActivityKind
  message: string
  /** ISO 8601 timestamp. */
  createdAt: string
  firingId: string
}

export interface FiringStats {
  monthFirings: number
  /** Share of firings completed in the current month, between 0 and 100. */
  completionRate: number
  piecesFired: number
  /** Average peak temperature in degrees Celsius. */
  averagePeakTemperature: number
}

export interface Overview {
  stats: FiringStats
  upcoming: Firing[]
  recentActivity: Activity[]
}

export interface FiringListResponse {
  firings: Firing[]
  total: number
}

export interface HealthResponse {
  status: string
  service: string
}

export type FiringResponse = Firing

export type ActivityListResponse = {
  activity: Activity[]
  total: number
}

export type ApiErrorResponse = {
  error: string
  message: string
}
