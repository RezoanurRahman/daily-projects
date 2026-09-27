import type { Activity, CreateFiring, Firing, FiringStatus } from '~/shared/types'

const REQUEST_TIMEOUT_MS = 12_000

export const FIRING_STATUSES: FiringStatus[] = [
  'planned',
  'loading',
  'firing',
  'cooling',
  'complete',
  'cancelled'
]

export const STATUS_LABELS: Record<FiringStatus, string> = {
  planned: 'Planned',
  loading: 'Loading',
  firing: 'Firing',
  cooling: 'Cooling',
  complete: 'Complete',
  cancelled: 'Cancelled'
}

const STATUS_FLOW: FiringStatus[] = ['planned', 'loading', 'firing', 'cooling', 'complete']

export interface OverviewStats {
  monthFirings: number
  completionRate: number
  piecesFired: number
  averagePeakTemperature: number
}

export interface Overview {
  stats: OverviewStats
  upcoming: Firing[]
  recentActivity: Activity[]
}

export interface FiringListFilters {
  status?: FiringStatus | ''
  search?: string
}

export interface FiringListResult {
  firings: Firing[]
  total: number
}

/** Form payload: the two identifying fields plus anything else the maker filled in. */
export type FiringDraft = Partial<CreateFiring> & {
  name: string
  kiln: string
  status: FiringStatus
}

export function nextFiringStatus(status: FiringStatus): FiringStatus | null {
  const index = STATUS_FLOW.indexOf(status)
  if (index < 0 || index >= STATUS_FLOW.length - 1) return null
  return STATUS_FLOW[index + 1] ?? null
}

export function isFiringStatus(value: unknown): value is FiringStatus {
  return typeof value === 'string' && (FIRING_STATUSES as string[]).includes(value)
}

/** Turns a thrown $fetch/ofetch error into a sentence that is safe to show in the UI. */
export function describeApiError(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as {
      data?: { message?: unknown } | string
      statusMessage?: unknown
      message?: unknown
    }
    const dataMessage =
      candidate.data && typeof candidate.data === 'object' ? candidate.data.message : undefined
    if (typeof dataMessage === 'string' && dataMessage.trim()) return dataMessage.trim()
    if (typeof candidate.statusMessage === 'string' && candidate.statusMessage.trim()) {
      return candidate.statusMessage.trim()
    }
    if (typeof candidate.message === 'string' && candidate.message.trim()) {
      return candidate.message.trim()
    }
  }
  return 'The studio server did not answer. Check that the API is running and try again.'
}

export function useKilnApi() {
  const runtimeConfig = useRuntimeConfig()
  const configuredBase =
    typeof runtimeConfig.public.apiBase === 'string' ? runtimeConfig.public.apiBase.trim() : ''

  // An empty base keeps requests relative: the Nuxt dev proxy and Fastify both expose /api on
  // the same origin. A nonempty NUXT_PUBLIC_API_BASE overrides the host.
  const base = configuredBase.replace(/\/+$/, '')

  const endpoint = (path: string) => `${base}${path}`

  const getOverview = async (): Promise<Overview> =>
    await $fetch<Overview>(endpoint('/api/overview'), { timeout: REQUEST_TIMEOUT_MS })

  const listFirings = async (filters: FiringListFilters = {}): Promise<FiringListResult> => {
    const query: Record<string, string> = {}
    if (filters.status) query.status = filters.status
    const search = filters.search?.trim()
    if (search) query.search = search
    return await $fetch<FiringListResult>(endpoint('/api/firings'), {
      query,
      timeout: REQUEST_TIMEOUT_MS
    })
  }

  const createFiring = async (draft: FiringDraft): Promise<Firing> => {
    const result = await $fetch<Firing | { firing: Firing }>(endpoint('/api/firings'), {
      method: 'POST',
      body: draft,
      timeout: REQUEST_TIMEOUT_MS
    })
    return unwrapFiring(result)
  }

  const updateFiring = async (id: Firing['id'], patch: Partial<Firing>): Promise<Firing> => {
    const result = await $fetch<Firing | { firing: Firing }>(
      endpoint(`/api/firings/${encodeURIComponent(String(id))}`),
      { method: 'PATCH', body: patch, timeout: REQUEST_TIMEOUT_MS }
    )
    return unwrapFiring(result)
  }

  const deleteFiring = async (id: Firing['id']): Promise<void> => {
    await $fetch(endpoint(`/api/firings/${encodeURIComponent(String(id))}`), {
      method: 'DELETE',
      timeout: REQUEST_TIMEOUT_MS
    })
  }

  return { getOverview, listFirings, createFiring, updateFiring, deleteFiring }
}

function unwrapFiring(result: Firing | { firing: Firing }): Firing {
  if (result && typeof result === 'object' && 'firing' in result) return result.firing
  return result
}
