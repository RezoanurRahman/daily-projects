import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../backend/app'
import { KilnStore } from '../backend/storage'

const FIXED_NOW = new Date('2026-09-27T12:00:00.000Z')
const NOW_ISO = FIXED_NOW.toISOString()

const openApps: FastifyInstance[] = []

async function buildApp(): Promise<{ app: FastifyInstance; store: KilnStore }> {
  const store = new KilnStore({ now: () => new Date(FIXED_NOW) })
  const app = await createApp({ store })
  openApps.push(app)
  await app.ready()
  return { app, store }
}

afterEach(async () => {
  await Promise.all(openApps.splice(0).map((app) => app.close()))
})

describe('GET /api/health', () => {
  it('reports the service as healthy', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/api/health' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok', service: 'kiln-notes' })
  })
})

describe('GET /api/overview', () => {
  it('summarises the seeded September 2026 month deterministically', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/api/overview' })

    expect(response.statusCode).toBe(200)
    const overview = response.json()

    expect(overview.stats).toEqual({
      monthFirings: 6,
      completionRate: 33,
      piecesFired: 90,
      averagePeakTemperature: 2082
    })

    expect(overview.upcoming.map((firing: { id: string }) => firing.id)).toEqual([
      'fire-006',
      'fire-005'
    ])
    expect(
      overview.upcoming.every((firing: { status: string }) =>
        ['planned', 'loading'].includes(firing.status)
      )
    ).toBe(true)

    const timestamps = overview.recentActivity.map(
      (entry: { createdAt: string }) => entry.createdAt
    )
    expect(timestamps).toHaveLength(8)
    expect([...timestamps].sort().reverse()).toEqual(timestamps)
    expect(
      overview.recentActivity.every(
        (entry: { kind?: string; firingId?: string; message?: string }) =>
          typeof entry.kind === 'string' &&
          typeof entry.firingId === 'string' &&
          typeof entry.message === 'string'
      )
    ).toBe(true)
  })
})

describe('GET /api/firings', () => {
  it('returns every seeded firing with a matching total', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/api/firings' })

    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.total).toBe(7)
    expect(body.firings).toHaveLength(7)
    expect(body.firings.map((firing: { id: string }) => firing.id)).toContain('fire-001')
  })

  it('filters by status and treats status=all as no filter', async () => {
    const { app } = await buildApp()

    const complete = await app.inject({ method: 'GET', url: '/api/firings?status=complete' })
    expect(complete.statusCode).toBe(200)
    expect(complete.json().total).toBe(2)
    expect(
      complete.json().firings.every((firing: { status: string }) => firing.status === 'complete')
    ).toBe(true)

    const all = await app.inject({ method: 'GET', url: '/api/firings?status=all' })
    expect(all.statusCode).toBe(200)
    expect(all.json().total).toBe(7)

    const planned = await app.inject({ method: 'GET', url: '/api/firings?status=planned' })
    expect(planned.json().firings.map((firing: { id: string }) => firing.id)).toEqual(['fire-005'])
  })

  it('searches name, kiln, clayBody, notes, and glazes case-insensitively', async () => {
    const { app } = await buildApp()

    const cases: Array<[string, number]> = [
      ['autumn', 1],
      ['SKUTT', 2],
      ['porcelain', 2],
      ['reduction', 1],
      ['floating blue', 2],
      ['nothing matches this', 0]
    ]

    for (const [search, expected] of cases) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/firings?search=${encodeURIComponent(search)}`
      })
      expect(response.statusCode).toBe(200)
      expect(response.json().total, `search "${search}"`).toBe(expected)
      expect(response.json().firings).toHaveLength(expected)
    }
  })

  it('rejects an unknown status value', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/api/firings?status=glazed' })

    expect(response.statusCode).toBe(400)
    expect(response.json().error).toBe('validation_error')
    expect(response.json().message).toContain('status must be')
  })
})

describe('firing lifecycle', () => {
  it('creates, patches, and deletes a firing with matching activity', async () => {
    const { app } = await buildApp()

    const created = await app.inject({
      method: 'POST',
      url: '/api/firings',
      payload: {
        name: '  Test Batch  ',
        kiln: '  Test Kiln  ',
        clayBody: '  Stoneware  ',
        status: 'planned',
        cone: 5,
        peakTemperature: 2100,
        pieces: 4,
        startedAt: '2026-10-05T09:00:00.000Z',
        notes: '  fresh notes  ',
        glazes: [' Blue Ash ', 'Clear']
      }
    })

    expect(created.statusCode).toBe(201)
    const firing = created.json()
    expect(firing).toMatchObject({
      id: 'fire-008',
      name: 'Test Batch',
      kiln: 'Test Kiln',
      clayBody: 'Stoneware',
      status: 'planned',
      cone: 5,
      peakTemperature: 2100,
      pieces: 4,
      startedAt: '2026-10-05T09:00:00.000Z',
      completedAt: null,
      notes: 'fresh notes',
      glazes: ['Blue Ash', 'Clear'],
      createdAt: NOW_ISO
    })

    const createdActivity = await app.inject({ method: 'GET', url: '/api/activity' })
    expect(createdActivity.json().activity[0]).toMatchObject({
      firingId: 'fire-008',
      kind: 'created',
      message: 'Added "Test Batch" (4 pieces) to Test Kiln'
    })

    const completed = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-008',
      payload: { status: 'complete' }
    })
    expect(completed.statusCode).toBe(200)
    expect(completed.json().status).toBe('complete')
    expect(completed.json().completedAt).toBe(NOW_ISO)

    const reopened = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-008',
      payload: { status: 'cooling' }
    })
    expect(reopened.statusCode).toBe(200)
    expect(reopened.json().completedAt).toBe(NOW_ISO)

    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-008',
      payload: { status: 'cooling', completedAt: null }
    })
    expect(cleared.statusCode).toBe(200)
    expect(cleared.json().completedAt).toBeNull()

    const renamed = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-008',
      payload: { name: '  Renamed Batch  ', pieces: 6 }
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json().name).toBe('Renamed Batch')
    expect(renamed.json().pieces).toBe(6)

    const activity = await app.inject({ method: 'GET', url: '/api/activity' })
    expect(activity.statusCode).toBe(200)
    expect(activity.json().activity[0]).toMatchObject({
      firingId: 'fire-008',
      kind: 'updated',
      message: 'Updated "Renamed Batch"'
    })
    expect(activity.json().activity[1].message).toBe('Updated "Test Batch"')
    expect(activity.json().activity[2]).toMatchObject({
      kind: 'status',
      message: 'Moved "Test Batch" from complete to cooling'
    })

    const deleted = await app.inject({ method: 'DELETE', url: '/api/firings/fire-008' })
    expect(deleted.statusCode).toBe(200)
    expect(deleted.json()).toEqual({ ok: true, id: 'fire-008' })

    const missing = await app.inject({ method: 'GET', url: '/api/firings/fire-008' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error).toBe('not_found')
    expect(typeof missing.json().message).toBe('string')

    const afterDelete = await app.inject({ method: 'GET', url: '/api/activity' })
    expect(afterDelete.json().activity[0]).toMatchObject({
      firingId: 'fire-008',
      kind: 'deleted',
      message: 'Deleted "Renamed Batch"'
    })
  })

  it('copies glaze arrays instead of sharing caller state', async () => {
    const { store } = await buildApp()
    const glazes = ['Ash Glaze']

    const created = store.createFiring({
      name: 'Copy Safety',
      kiln: 'Test Kiln',
      clayBody: 'Stoneware',
      status: 'planned',
      cone: 6,
      peakTemperature: 2200,
      pieces: 2,
      startedAt: '2026-10-06T09:00:00.000Z',
      notes: '',
      glazes
    })
    glazes.push('Mutated Later')

    expect(store.getFiring(created.id)?.glazes).toEqual(['Ash Glaze'])

    const list = store.listFirings()
    const first = list[0]
    expect(first?.id).toBe(created.id)
    if (first) {
      first.name = 'Mutated List'
      first.glazes.push('Mutated Glaze')
    }
    const reloaded = store.listFirings()[0]
    expect(reloaded?.name).toBe('Copy Safety')
    expect(reloaded?.glazes).not.toContain('Mutated Glaze')
  })

  it('keeps separate store instances independent', async () => {
    const { store } = await buildApp()
    const other = new KilnStore({ now: () => new Date(FIXED_NOW) })

    store.deleteFiring('fire-001')

    expect(store.getFiring('fire-001')).toBeUndefined()
    expect(other.getFiring('fire-001')).toBeDefined()
  })
})

describe('validation', () => {
  const validPayload = {
    name: 'Valid Batch',
    kiln: 'Test Kiln',
    clayBody: 'Stoneware',
    status: 'planned',
    cone: 6,
    peakTemperature: 2200,
    pieces: 3,
    startedAt: '2026-10-01T09:00:00.000Z'
  }

  const invalidCases: Array<[string, Record<string, unknown>]> = [
    ['missing name', { ...validPayload, name: '   ' }],
    ['missing kiln', { ...validPayload, kiln: undefined }],
    ['missing clayBody', { ...validPayload, clayBody: null }],
    ['invalid status', { ...validPayload, status: 'glazed' }],
    ['non-positive cone', { ...validPayload, cone: 0 }],
    ['negative peakTemperature', { ...validPayload, peakTemperature: -10 }],
    ['non-numeric pieces', { ...validPayload, pieces: 'many' }],
    ['invalid startedAt', { ...validPayload, startedAt: 'sometime last week' }],
    ['non-array glazes', { ...validPayload, glazes: 'Clear' }],
    ['non-string glaze entry', { ...validPayload, glazes: ['Clear', 7] }]
  ]

  it.each(invalidCases)('rejects a create payload with %s', async (_label, payload) => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'POST', url: '/api/firings', payload })

    expect(response.statusCode).toBe(400)
    expect(response.json().error).toBe('validation_error')
    expect(typeof response.json().message).toBe('string')
  })

  it('rejects a non-object create payload', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'POST', url: '/api/firings', payload: [] })

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toBe('Request body must be a JSON object')
  })

  it('rejects malformed JSON with a 400 JSON error', async () => {
    const { app } = await buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/api/firings',
      headers: { 'content-type': 'application/json' },
      payload: '{ "name": "Broken"'
    })

    expect(response.statusCode).toBe(400)
    expect(typeof response.json().error).toBe('string')
    expect(typeof response.json().message).toBe('string')
  })

  it('rejects invalid patch fields', async () => {
    const { app } = await buildApp()

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-001',
      payload: { status: 'nope', pieces: -2 }
    })

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toContain('status must be')
  })
})

describe('unknown ids', () => {
  it('returns 404 JSON errors for missing firings', async () => {
    const { app } = await buildApp()

    const get = await app.inject({ method: 'GET', url: '/api/firings/fire-999' })
    expect(get.statusCode).toBe(404)
    expect(get.json().error).toBe('not_found')
    expect(typeof get.json().message).toBe('string')

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/firings/fire-999',
      payload: { name: 'Nope' }
    })
    expect(patch.statusCode).toBe(404)
    expect(patch.json().error).toBe('not_found')

    const remove = await app.inject({ method: 'DELETE', url: '/api/firings/fire-999' })
    expect(remove.statusCode).toBe(404)
    expect(remove.json().error).toBe('not_found')
  })
})

describe('GET /api/activity', () => {
  it('returns seeded activity newest first', async () => {
    const { app } = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/api/activity' })

    expect(response.statusCode).toBe(200)
    const { activity } = response.json()
    expect(activity).toHaveLength(11)
    const timestamps = activity.map((entry: { createdAt: string }) => entry.createdAt)
    expect([...timestamps].sort().reverse()).toEqual(timestamps)
    expect(
      new Set(activity.map((entry: { firingId: string }) => entry.firingId)).size
    ).toBeGreaterThan(1)
  })
})
