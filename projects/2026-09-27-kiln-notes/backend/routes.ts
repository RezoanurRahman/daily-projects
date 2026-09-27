import { FIRING_STATUSES } from '../shared/types'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import type { ApiErrorResponse, CreateFiring, FiringStatus } from '../shared/types'
import type { FiringPatch, KilnStore } from './storage'

export interface RoutesOptions {
  store: KilnStore
}

interface FiringsQuery {
  status?: string
  search?: string
}

interface FiringParams {
  id: string
}

/** Raised when a request body or query fails validation; mapped to a 400 by the routes. */
class ValidationError extends Error {}

function fail(message: string): never {
  throw new ValidationError(message)
}

function errorBody(error: string, message: string): ApiErrorResponse {
  return { error, message }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiringStatus(value: unknown): value is FiringStatus {
  return typeof value === 'string' && FIRING_STATUSES.some((status) => status === value)
}

function requireTrimmedString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    fail(`${field} must be a string`)
  }
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    fail(`${field} must not be empty`)
  }
  return trimmed
}

function optionalTrimmedString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    fail(`${field} must be a string`)
  }
  return value.trim()
}

function requirePositiveNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    fail(`${field} must be a positive number`)
  }
  return value
}

function requireIsoDate(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(`${field} must be a valid ISO date string`)
  }
  const trimmed = value.trim()
  if (Number.isNaN(Date.parse(trimmed))) {
    fail(`${field} must be a valid ISO date string`)
  }
  return trimmed
}

function nullableIsoDate(value: unknown, field: string): string | null {
  if (value === null) {
    return null
  }
  return requireIsoDate(value, field)
}

function requireStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    fail(`${field} must be an array of strings`)
  }
  return value.map((entry, index) => {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      fail(`${field}[${index}] must be a non-empty string`)
    }
    return entry.trim()
  })
}

function parseStatus(value: unknown): FiringStatus {
  if (!isFiringStatus(value)) {
    fail(`status must be one of: ${FIRING_STATUSES.join(', ')}`)
  }
  return value
}

function parseCreateFiring(body: unknown): CreateFiring {
  if (!isPlainObject(body)) {
    fail('Request body must be a JSON object')
  }

  return {
    name: requireTrimmedString(body.name, 'name'),
    kiln: requireTrimmedString(body.kiln, 'kiln'),
    clayBody: requireTrimmedString(body.clayBody, 'clayBody'),
    status: parseStatus(body.status),
    cone: requirePositiveNumber(body.cone, 'cone'),
    peakTemperature: requirePositiveNumber(body.peakTemperature, 'peakTemperature'),
    pieces: requirePositiveNumber(body.pieces, 'pieces'),
    startedAt: requireIsoDate(body.startedAt, 'startedAt'),
    notes: body.notes === undefined ? '' : optionalTrimmedString(body.notes, 'notes'),
    glazes: body.glazes === undefined ? [] : requireStringArray(body.glazes, 'glazes')
  }
}

function parseFiringPatch(body: unknown): FiringPatch {
  if (!isPlainObject(body)) {
    fail('Request body must be a JSON object')
  }

  const patch: FiringPatch = {}
  if (body.name !== undefined) {
    patch.name = requireTrimmedString(body.name, 'name')
  }
  if (body.kiln !== undefined) {
    patch.kiln = requireTrimmedString(body.kiln, 'kiln')
  }
  if (body.clayBody !== undefined) {
    patch.clayBody = requireTrimmedString(body.clayBody, 'clayBody')
  }
  if (body.status !== undefined) {
    patch.status = parseStatus(body.status)
  }
  if (body.cone !== undefined) {
    patch.cone = requirePositiveNumber(body.cone, 'cone')
  }
  if (body.peakTemperature !== undefined) {
    patch.peakTemperature = requirePositiveNumber(body.peakTemperature, 'peakTemperature')
  }
  if (body.pieces !== undefined) {
    patch.pieces = requirePositiveNumber(body.pieces, 'pieces')
  }
  if (body.startedAt !== undefined) {
    patch.startedAt = requireIsoDate(body.startedAt, 'startedAt')
  }
  if (body.completedAt !== undefined) {
    patch.completedAt = nullableIsoDate(body.completedAt, 'completedAt')
  }
  if (body.notes !== undefined) {
    patch.notes = optionalTrimmedString(body.notes, 'notes')
  }
  if (body.glazes !== undefined) {
    patch.glazes = requireStringArray(body.glazes, 'glazes')
  }

  return patch
}

function sendValidationError(reply: FastifyReply, error: unknown): FastifyReply | null {
  if (error instanceof ValidationError) {
    return reply.code(400).send(errorBody('validation_error', error.message))
  }
  return null
}

export const routes: FastifyPluginAsync<RoutesOptions> = async (app, options) => {
  const { store } = options

  app.get('/health', async () => ({ status: 'ok', service: 'kiln-notes' }))

  app.get('/overview', async () => store.getOverview())

  app.get<{ Querystring: FiringsQuery }>('/firings', async (request, reply) => {
    const { status, search } = request.query
    let statusFilter: FiringStatus | 'all' | undefined

    if (status === undefined) {
      statusFilter = undefined
    } else if (status === 'all') {
      statusFilter = 'all'
    } else if (isFiringStatus(status)) {
      statusFilter = status
    } else {
      return reply
        .code(400)
        .send(
          errorBody(
            'validation_error',
            `status must be "all" or one of: ${FIRING_STATUSES.join(', ')}`
          )
        )
    }

    const firings = store.listFirings({ status: statusFilter, search })
    return { firings, total: firings.length }
  })

  app.get<{ Params: FiringParams }>('/firings/:id', async (request, reply) => {
    const firing = store.getFiring(request.params.id)
    if (!firing) {
      return reply
        .code(404)
        .send(errorBody('not_found', `Firing "${request.params.id}" was not found`))
    }
    return firing
  })

  app.post<{ Body: unknown }>('/firings', async (request, reply) => {
    try {
      const firing = store.createFiring(parseCreateFiring(request.body))
      return reply.code(201).send(firing)
    } catch (error) {
      const rejection = sendValidationError(reply, error)
      if (rejection) {
        return rejection
      }
      throw error
    }
  })

  app.patch<{ Params: FiringParams; Body: unknown }>('/firings/:id', async (request, reply) => {
    if (!store.getFiring(request.params.id)) {
      return reply
        .code(404)
        .send(errorBody('not_found', `Firing "${request.params.id}" was not found`))
    }

    try {
      const firing = store.updateFiring(request.params.id, parseFiringPatch(request.body))
      if (!firing) {
        return reply
          .code(404)
          .send(errorBody('not_found', `Firing "${request.params.id}" was not found`))
      }
      return firing
    } catch (error) {
      const rejection = sendValidationError(reply, error)
      if (rejection) {
        return rejection
      }
      throw error
    }
  })

  app.delete<{ Params: FiringParams }>('/firings/:id', async (request, reply) => {
    if (!store.deleteFiring(request.params.id)) {
      return reply
        .code(404)
        .send(errorBody('not_found', `Firing "${request.params.id}" was not found`))
    }
    return { ok: true, id: request.params.id }
  })

  app.get('/activity', async () => ({ activity: store.listActivity() }))
}
