import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import { routes } from './routes'
import { KilnStore } from './storage'

export interface CreateAppOptions {
  logger?: boolean
  store?: KilnStore
}

export async function createApp(options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500

    if (statusCode >= 400 && statusCode < 500) {
      return reply
        .code(statusCode)
        .send({ error: statusCode === 404 ? 'not_found' : 'bad_request', message: error.message })
    }

    request.log.error(error)
    return reply.code(500).send({ error: 'internal_error', message: 'Internal server error' })
  })

  await app.register(cors, { origin: true })
  await app.register(routes, { prefix: '/api', store: options.store ?? new KilnStore() })

  return app
}
