import type {
  Activity,
  ActivityKind,
  CreateFiring,
  Firing,
  FiringStatus,
  Overview
} from '../shared/types'

export interface FiringFilters {
  status?: FiringStatus | 'all'
  search?: string
}

export interface FiringPatch {
  name?: string
  kiln?: string
  clayBody?: string
  status?: FiringStatus
  cone?: number
  peakTemperature?: number
  pieces?: number
  startedAt?: string
  completedAt?: string | null
  notes?: string
  glazes?: string[]
}

export interface KilnStoreOptions {
  /** Injectable clock so tests can pin "now" to a deterministic instant. */
  now?: () => Date
}

const UPCOMING_STATUSES: readonly FiringStatus[] = ['planned', 'loading']
const FIRED_STATUSES: readonly FiringStatus[] = ['complete', 'cooling', 'firing']
const OVERVIEW_UPCOMING_LIMIT = 5
const OVERVIEW_ACTIVITY_LIMIT = 8

const SEED_FIRINGS: Firing[] = [
  {
    id: 'fire-001',
    name: 'Autumn Glaze Test',
    kiln: 'Skutt KM-1027',
    status: 'complete',
    cone: 6,
    peakTemperature: 2232,
    pieces: 24,
    startedAt: '2026-09-03T09:00:00.000Z',
    completedAt: '2026-09-04T14:30:00.000Z',
    notes: 'Even reduction, no pinholing on the test tiles.',
    clayBody: 'Speckled Buff',
    glazes: ['Amber Celadon', 'Floating Blue'],
    createdAt: '2026-08-30T10:15:00.000Z'
  },
  {
    id: 'fire-002',
    name: 'Studio Mug Batch',
    kiln: 'Olympic Medalist 2327',
    status: 'complete',
    cone: 5,
    peakTemperature: 2167,
    pieces: 36,
    startedAt: '2026-09-10T08:00:00.000Z',
    completedAt: '2026-09-11T12:00:00.000Z',
    notes: 'Two shelves of mugs, glaze fit looks good.',
    clayBody: 'B-Mix',
    glazes: ['Shino', 'Tenmoku'],
    createdAt: '2026-09-06T16:45:00.000Z'
  },
  {
    id: 'fire-003',
    name: 'Sculpture Bisque',
    kiln: 'Skutt KM-1027',
    status: 'cooling',
    cone: 4,
    peakTemperature: 1945,
    pieces: 12,
    startedAt: '2026-09-22T07:30:00.000Z',
    completedAt: null,
    notes: 'Bisque load for the garden sculpture commission.',
    clayBody: "Rod's Bod",
    glazes: [],
    createdAt: '2026-09-19T09:10:00.000Z'
  },
  {
    id: 'fire-004',
    name: 'Bowl Load Twelve',
    kiln: 'L&L Easy-Fire e23T',
    status: 'firing',
    cone: 6,
    peakTemperature: 2210,
    pieces: 18,
    startedAt: '2026-09-27T06:00:00.000Z',
    completedAt: null,
    notes: 'Holding at cone 6 for a slow cool ramp.',
    clayBody: 'Porcelain',
    glazes: ['Floating Blue'],
    createdAt: '2026-09-25T18:20:00.000Z'
  },
  {
    id: 'fire-005',
    name: 'Weekend Raku',
    kiln: 'Raku Kiln',
    status: 'planned',
    cone: 6,
    peakTemperature: 1830,
    pieces: 10,
    startedAt: '2026-09-30T15:00:00.000Z',
    completedAt: null,
    notes: 'Outdoor raku session with the Saturday class.',
    clayBody: 'Raku Stoneware',
    glazes: ['Copper Sand'],
    createdAt: '2026-09-24T11:00:00.000Z'
  },
  {
    id: 'fire-006',
    name: 'Kiln Shelf Test',
    kiln: 'Olympic Medalist 2327',
    status: 'loading',
    cone: 5,
    peakTemperature: 2110,
    pieces: 8,
    startedAt: '2026-09-28T10:00:00.000Z',
    completedAt: null,
    notes: 'Checking the new cordierite shelves for warp.',
    clayBody: 'Stoneware',
    glazes: ['Clear Base'],
    createdAt: '2026-09-26T09:40:00.000Z'
  },
  {
    id: 'fire-007',
    name: 'Crystalline Trial',
    kiln: 'Paragon TnF-27',
    status: 'cancelled',
    cone: 9,
    peakTemperature: 2350,
    pieces: 6,
    startedAt: '2026-09-18T11:00:00.000Z',
    completedAt: null,
    notes: 'Element fault mid-ramp; will re-fire after repairs.',
    clayBody: 'Porcelain',
    glazes: ['Zinc Crystal'],
    createdAt: '2026-09-15T14:25:00.000Z'
  }
]

const SEED_ACTIVITY: Activity[] = [
  {
    id: 'act-010',
    kind: 'updated',
    message: 'Loading Kiln Shelf Test (8 pieces) into Olympic Medalist 2327',
    createdAt: '2026-09-27T09:15:00.000Z',
    firingId: 'fire-006'
  },
  {
    id: 'act-001',
    kind: 'status',
    message: 'Bowl Load Twelve started firing in L&L Easy-Fire e23T',
    createdAt: '2026-09-27T06:05:00.000Z',
    firingId: 'fire-004'
  },
  {
    id: 'act-002',
    kind: 'updated',
    message: 'Loaded 18 pieces for Bowl Load Twelve into L&L Easy-Fire e23T',
    createdAt: '2026-09-26T17:30:00.000Z',
    firingId: 'fire-004'
  },
  {
    id: 'act-011',
    kind: 'created',
    message: 'Planned Weekend Raku for 30 September 2026',
    createdAt: '2026-09-24T11:05:00.000Z',
    firingId: 'fire-005'
  },
  {
    id: 'act-003',
    kind: 'status',
    message: 'Sculpture Bisque reached cone 4 (1945 F) and began cooling',
    createdAt: '2026-09-22T07:35:00.000Z',
    firingId: 'fire-003'
  },
  {
    id: 'act-004',
    kind: 'status',
    message: 'Started firing Sculpture Bisque to cone 4 in Skutt KM-1027',
    createdAt: '2026-09-22T07:30:00.000Z',
    firingId: 'fire-003'
  },
  {
    id: 'act-005',
    kind: 'status',
    message: 'Cancelled Crystalline Trial after a kiln element fault',
    createdAt: '2026-09-18T11:15:00.000Z',
    firingId: 'fire-007'
  },
  {
    id: 'act-006',
    kind: 'status',
    message: 'Completed Studio Mug Batch: 36 pieces at cone 5',
    createdAt: '2026-09-11T12:00:00.000Z',
    firingId: 'fire-002'
  },
  {
    id: 'act-007',
    kind: 'updated',
    message: 'Loaded Studio Mug Batch (36 pieces) into Olympic Medalist 2327',
    createdAt: '2026-09-10T08:05:00.000Z',
    firingId: 'fire-002'
  },
  {
    id: 'act-008',
    kind: 'status',
    message: 'Completed Autumn Glaze Test with 24 pieces at cone 6',
    createdAt: '2026-09-04T14:30:00.000Z',
    firingId: 'fire-001'
  },
  {
    id: 'act-009',
    kind: 'status',
    message: 'Started firing Autumn Glaze Test in Skutt KM-1027',
    createdAt: '2026-09-03T09:05:00.000Z',
    firingId: 'fire-001'
  }
]

function cloneFiring(firing: Firing): Firing {
  return { ...firing, glazes: [...firing.glazes] }
}

function cloneActivity(activity: Activity): Activity {
  return { ...activity }
}

function timeOf(value: string): number {
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

function searchableText(firing: Firing): string {
  return [firing.name, firing.kiln, firing.clayBody, firing.notes, ...firing.glazes]
    .join(' ')
    .toLowerCase()
}

function compareStartedAtDescending(left: Firing, right: Firing): number {
  const delta = timeOf(right.startedAt) - timeOf(left.startedAt)
  return delta !== 0 ? delta : right.id.localeCompare(left.id)
}

function compareCreatedAtDescending(left: Activity, right: Activity): number {
  const delta = timeOf(right.createdAt) - timeOf(left.createdAt)
  return delta !== 0 ? delta : right.id.localeCompare(left.id)
}

function monthBounds(now: Date): { start: number; end: number } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  return { start, end }
}

export class KilnStore {
  private readonly firings: Firing[]
  private readonly activity: Activity[]
  private readonly clock: () => Date
  private firingSequence: number
  private activitySequence: number

  constructor(options: KilnStoreOptions = {}) {
    this.firings = SEED_FIRINGS.map(cloneFiring)
    this.activity = SEED_ACTIVITY.map(cloneActivity)
    this.clock = options.now ?? (() => new Date())
    this.firingSequence = SEED_FIRINGS.length
    this.activitySequence = SEED_ACTIVITY.length
  }

  listFirings(filters: FiringFilters = {}): Firing[] {
    const status = filters.status && filters.status !== 'all' ? filters.status : undefined
    const needle = filters.search?.trim().toLowerCase() ?? ''

    return this.firings
      .filter((firing) => status === undefined || firing.status === status)
      .filter((firing) => needle.length === 0 || searchableText(firing).includes(needle))
      .sort(compareStartedAtDescending)
      .map(cloneFiring)
  }

  getFiring(id: string): Firing | undefined {
    const firing = this.firings.find((item) => item.id === id)
    return firing ? cloneFiring(firing) : undefined
  }

  createFiring(input: CreateFiring): Firing {
    const timestamp = this.nowIso()
    const fields = {
      id: this.nextFiringId(),
      name: input.name,
      kiln: input.kiln,
      status: input.status,
      cone: input.cone,
      peakTemperature: input.peakTemperature,
      pieces: input.pieces,
      startedAt: input.startedAt,
      completedAt: null,
      notes: input.notes,
      clayBody: input.clayBody,
      glazes: [...input.glazes]
    }
    const firing: Firing = { ...fields, createdAt: timestamp }

    this.firings.push(firing)
    this.recordActivity(
      firing.id,
      'created',
      `Added "${firing.name}" (${firing.pieces} pieces) to ${firing.kiln}`
    )

    return cloneFiring(firing)
  }

  updateFiring(id: string, patch: FiringPatch): Firing | undefined {
    const index = this.firings.findIndex((item) => item.id === id)
    const current = index === -1 ? undefined : this.firings[index]
    if (!current) {
      return undefined
    }

    const timestamp = this.nowIso()
    const next = cloneFiring(current)
    const statusChanged = patch.status !== undefined && patch.status !== current.status
    let changed = false

    if (patch.name !== undefined) {
      next.name = patch.name
      changed = true
    }
    if (patch.kiln !== undefined) {
      next.kiln = patch.kiln
      changed = true
    }
    if (patch.clayBody !== undefined) {
      next.clayBody = patch.clayBody
      changed = true
    }
    if (patch.status !== undefined) {
      next.status = patch.status
      changed = true
    }
    if (patch.cone !== undefined) {
      next.cone = patch.cone
      changed = true
    }
    if (patch.peakTemperature !== undefined) {
      next.peakTemperature = patch.peakTemperature
      changed = true
    }
    if (patch.pieces !== undefined) {
      next.pieces = patch.pieces
      changed = true
    }
    if (patch.startedAt !== undefined) {
      next.startedAt = patch.startedAt
      changed = true
    }
    if (patch.notes !== undefined) {
      next.notes = patch.notes
      changed = true
    }
    if (patch.glazes !== undefined) {
      next.glazes = [...patch.glazes]
      changed = true
    }
    if (patch.completedAt !== undefined) {
      next.completedAt = patch.completedAt
      changed = true
    }

    if (statusChanged && next.status === 'complete' && patch.completedAt === undefined) {
      if (next.completedAt === null) {
        next.completedAt = timestamp
      }
    }

    if (!changed) {
      return cloneFiring(current)
    }

    this.firings[index] = next
    this.recordActivity(
      next.id,
      statusChanged ? 'status' : 'updated',
      statusChanged
        ? `Moved "${next.name}" from ${current.status} to ${next.status}`
        : `Updated "${next.name}"`
    )

    return cloneFiring(next)
  }

  deleteFiring(id: string): boolean {
    const index = this.firings.findIndex((item) => item.id === id)
    const current = index === -1 ? undefined : this.firings[index]
    if (!current) {
      return false
    }

    this.firings.splice(index, 1)
    this.recordActivity(current.id, 'deleted', `Deleted "${current.name}"`)
    return true
  }

  listActivity(): Activity[] {
    return [...this.activity].sort(compareCreatedAtDescending).map(cloneActivity)
  }

  recordActivity(firingId: string, kind: ActivityKind, message: string): Activity {
    const fields = { id: this.nextActivityId(), kind, message, firingId }
    const activity: Activity = { ...fields, createdAt: this.nowIso() }

    this.activity.push(activity)
    return cloneActivity(activity)
  }

  getOverview(): Overview {
    const { start, end } = monthBounds(this.clock())
    const monthFirings = this.firings.filter((firing) => {
      const started = timeOf(firing.startedAt)
      return firing.status !== 'cancelled' && started >= start && started < end
    })

    const completed = monthFirings.filter((firing) => firing.status === 'complete')
    const completionRate =
      monthFirings.length === 0 ? 0 : Math.round((completed.length / monthFirings.length) * 100)

    const piecesFired = monthFirings
      .filter((firing) => FIRED_STATUSES.includes(firing.status))
      .reduce((total, firing) => total + firing.pieces, 0)

    const averagePeakTemperature =
      monthFirings.length === 0
        ? 0
        : Math.round(
            monthFirings.reduce((total, firing) => total + firing.peakTemperature, 0) /
              monthFirings.length
          )

    const upcoming = this.firings
      .filter((firing) => UPCOMING_STATUSES.includes(firing.status))
      .sort((left, right) => timeOf(left.startedAt) - timeOf(right.startedAt))
      .slice(0, OVERVIEW_UPCOMING_LIMIT)
      .map(cloneFiring)

    return {
      stats: {
        monthFirings: monthFirings.length,
        completionRate,
        piecesFired,
        averagePeakTemperature
      },
      upcoming,
      recentActivity: this.listActivity().slice(0, OVERVIEW_ACTIVITY_LIMIT)
    }
  }

  private nowIso(): string {
    return this.clock().toISOString()
  }

  private nextFiringId(): string {
    this.firingSequence += 1
    return `fire-${String(this.firingSequence).padStart(3, '0')}`
  }

  private nextActivityId(): string {
    this.activitySequence += 1
    return `act-${String(this.activitySequence).padStart(3, '0')}`
  }
}
