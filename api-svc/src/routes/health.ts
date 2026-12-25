import type { FastifyInstance } from 'fastify'
import { createServiceClient } from '../infrastructure/supabase-client.js'

// Acota el chequeo para que /health responda aunque la dependencia acepte la
// conexión y no conteste (sin esto el healthcheck se cuelga indefinidamente).
export const HEALTH_CHECK_TIMEOUT_MS = 3000

export async function healthRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    return { service: 'api-svc', version: '1.0.0', endpoints: ['/health', '/v1/verify', '/v1/keys/:userId'] }
  })

  app.get('/health', async (request, reply) => {
    const checks: Record<string, string> = {}
    let overall = 'ok'

    try {
      const supabase = createServiceClient()
      const { error } = await supabase
        .from('api_keys')
        .select('id')
        .abortSignal(AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS))
        // Sin retries (1s+2s+4s por defecto) para no demorar el healthcheck.
        .retry(false)
        .limit(1)
      // Un error de PostgREST (credencial inválida, 5xx, permisos) o un
      // timeout/red caída significa que la dependencia no sirve: 'down' y 503.
      checks.supabase = error ? 'down' : 'ok'
      if (error) overall = 'down'
    } catch {
      checks.supabase = 'down'
      overall = 'down'
    }

    const statusCode = overall === 'down' ? 503 : 200

    request.log.warn({ checks, overall }, 'Health check')
    return reply.status(statusCode).send({
      status: overall,
      service: 'api-svc',
      timestamp: new Date().toISOString(),
      checks,
    })
  })
}
