import path from 'node:path'
import { stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import fastifyStatic from '@fastify/static'
import type { FastifyInstance } from 'fastify'
import { createApp } from './app'

export const DEFAULT_HOST = '0.0.0.0'
export const DEFAULT_PORT = 3001

async function registerStaticFrontend(app: FastifyInstance): Promise<void> {
  const publicRoot = path.resolve(process.cwd(), '.output/public')
  const stats = await stat(publicRoot).catch(() => null)

  if (!stats?.isDirectory()) {
    throw new Error(
      `Cannot serve the built frontend: ${publicRoot} is missing. ` +
        'Run "npm run build" to generate .output/public before starting the server.'
    )
  }

  await app.register(fastifyStatic, { root: publicRoot, wildcard: false })

  app.get('/*', async (request, reply) => {
    if (request.url.startsWith('/api')) {
      return reply
        .code(404)
        .send({ error: 'not_found', message: `Route ${request.method} ${request.url} not found` })
    }
    return reply.sendFile('index.html')
  })
}

export async function start(): Promise<FastifyInstance> {
  const app = await createApp({ logger: true })
  await registerStaticFrontend(app)

  const host = process.env.HOST ?? DEFAULT_HOST
  const port = Number.parseInt(process.env.PORT ?? String(DEFAULT_PORT), 10)
  await app.listen({ host, port })

  return app
}

const entryPoint = process.argv[1]
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  start().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[kiln-notes] Failed to start the API: ${message}`)
    process.exitCode = 1
  })
}
