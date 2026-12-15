import type { FastifyInstance } from 'fastify'

/**
 * Headers de seguridad para todas las respuestas de API, sin dependencias
 * nuevas. No pisa headers ya definidos por rutas/CORS.
 */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('x-content-type-options')) {
      reply.header('X-Content-Type-Options', 'nosniff')
    }
    if (!reply.hasHeader('x-frame-options')) {
      reply.header('X-Frame-Options', 'DENY')
    }
    if (!reply.hasHeader('referrer-policy')) {
      reply.header('Referrer-Policy', 'no-referrer')
    }
    if (!reply.hasHeader('cache-control')) {
      reply.header('Cache-Control', 'no-store')
    }
    // HSTS solo tiene sentido (y no rompe dev local) en producción.
    if (process.env.NODE_ENV === 'production' && !reply.hasHeader('strict-transport-security')) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
    return payload
  })
}
