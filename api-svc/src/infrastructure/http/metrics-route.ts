import { timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { ProcessMetrics } from './metrics.js'

export interface MetricsRouteOptions {
  service: string
  version?: string
  metrics: ProcessMetrics
}

function safeEqual(a: string, b: string): boolean {
  const first = Buffer.from(a)
  const second = Buffer.from(b)
  if (first.length !== second.length) return false
  return timingSafeEqual(first, second)
}

/**
 * GET /metrics protegido por METRICS_TOKEN vía Authorization: Bearer <token>.
 * - Sin METRICS_TOKEN configurado: 404 (el endpoint no está expuesto).
 * - Token faltante o incorrecto: 401.
 * - Token correcto: snapshot JSON con contadores y uptime/versión.
 * Nunca se loguea ni devuelve el token configurado.
 */
export async function metricsRoutes(app: FastifyInstance, options: MetricsRouteOptions): Promise<void> {
  const version = options.version ?? process.env.npm_package_version ?? '1.0.0'

  app.get('/metrics', async (request, reply) => {
    const expected = (process.env.METRICS_TOKEN ?? '').trim()
    if (!expected) {
      return reply.status(404).send({ error: 'Not Found', requestId: request.id })
    }

    const authHeader = request.headers.authorization
    const provided =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : ''

    if (!provided || !safeEqual(expected, provided)) {
      return reply.status(401).send({ error: 'Unauthorized', requestId: request.id })
    }

    return reply.send({
      service: options.service,
      version,
      uptimeSeconds: Math.round(process.uptime() * 100) / 100,
      metrics: options.metrics.snapshot(),
    })
  })
}
