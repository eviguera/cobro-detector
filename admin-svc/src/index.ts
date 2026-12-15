import Fastify from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import * as Sentry from '@sentry/node'
import { adminRoutes } from './routes/admin.js'
import { healthRoutes } from './routes/health.js'
import { genReqId } from './infrastructure/http/request-id.js'
import { registerErrorHandling } from './infrastructure/http/error-handler.js'
import { buildLoggerOptions, registerResponseLogging } from './infrastructure/http/logger.js'
import { registerSecurityHeaders } from './infrastructure/http/security-headers.js'
import { BODY_LIMIT_BYTES } from './infrastructure/http/limits.js'
import { ProcessMetrics, registerProcessMetrics } from './infrastructure/http/metrics.js'
import { metricsRoutes } from './infrastructure/http/metrics-route.js'

function validateStartupEnv(): void {
  const isProd = process.env.NODE_ENV === 'production'
  const missing: string[] = []
  if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL')
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY')

  if (isProd && missing.length > 0) {
     
    console.error(`[admin-svc] Faltan variables críticas en producción: ${missing.join(', ')}`)
    process.exit(1)
  }
  if (!isProd && missing.length > 0) {
     
    console.warn(`[admin-svc] Variables no configuradas (modo dev): ${missing.join(', ')}`)
  }
  if (isProd && !(process.env.CORS_ORIGINS || '').trim()) {
     
    console.error('[admin-svc] CORS_ORIGINS es requerido en producción')
    process.exit(1)
  }
  if (isProd && !process.env.SENTRY_DSN) {
     
    console.warn('[admin-svc] SENTRY_DSN no configurado en producción: sin monitoreo de errores')
  }
}

validateStartupEnv()

// HARDENED (2026-11): Sentry para monitoreo de errores en backend.
// Solo se activa si SENTRY_DSN está configurado (variable de entorno).
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV ?? 'development',
    release: process.env.npm_package_version ?? '1.0.0',
  })
}

const server = Fastify({
  logger: buildLoggerOptions('admin-svc'),
  bodyLimit: BODY_LIMIT_BYTES,
  genReqId,
})
const metrics = new ProcessMetrics()
registerErrorHandling(server, { service: 'admin-svc' })
registerResponseLogging(server)
registerProcessMetrics(server, metrics)
registerSecurityHeaders(server)
// HARDENED (2026-11): CORS estricto + rate limit.
// En producción se define CORS_ORIGINS con el dominio de la app.
const defaultOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000']
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const origins = allowedOrigins.length > 0 ? allowedOrigins : defaultOrigins

await server.register(cors, {
  origin: origins,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
})

await server.register(rateLimit, {
  global: true,
  max: 100,
  timeWindow: '1 minute',
})

await server.register(healthRoutes)
await server.register(adminRoutes)
await server.register(metricsRoutes, { service: 'admin-svc', version: '1.0.0', metrics })

const port = Number(process.env.PORT) || 3005

try {
  await server.listen({ port, host: '0.0.0.0' })
  console.log(`Admin service running on port ${port}`)
} catch (err) {
  server.log.error(err)
  process.exit(1)
}
