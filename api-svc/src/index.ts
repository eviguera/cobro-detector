import type { IncomingMessage, ServerResponse } from 'node:http'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import * as Sentry from '@sentry/node'
import { healthRoutes } from './routes/health.js'
import { authRoutes } from './routes/auth.js'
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
     
    console.error(`[api-svc] Faltan variables críticas en producción: ${missing.join(', ')}`)
    // En Vercel preview/build la inyección de env puede no estar disponible;
    // evitamos tumbar el boot para no romper el despliegue de preview.
    if (!process.env.VERCEL) process.exit(1)
  }
  if (!isProd && missing.length > 0) {
     
    console.warn(`[api-svc] Variables no configuradas (modo dev): ${missing.join(', ')}`)
  }
  if (isProd && !(process.env.CORS_ORIGINS || '').trim()) {
     
    console.error('[api-svc] CORS_ORIGINS es requerido en producción')
    if (!process.env.VERCEL) process.exit(1)
  }
  if (isProd && !process.env.SENTRY_DSN) {
     
    console.warn('[api-svc] SENTRY_DSN no configurado en producción: sin monitoreo de errores')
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

const app = Fastify({
  logger: buildLoggerOptions('api-svc'),
  bodyLimit: BODY_LIMIT_BYTES,
  genReqId,
})
const metrics = new ProcessMetrics()
registerErrorHandling(app, { service: 'api-svc' })
registerResponseLogging(app)
registerProcessMetrics(app, metrics)
registerSecurityHeaders(app)
// HARDENED (2026-11): CORS estricto + rate limit.
// En producción se define CORS_ORIGINS con el dominio de la app.
const defaultOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000']
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const origins = allowedOrigins.length > 0 ? allowedOrigins : defaultOrigins

await app.register(cors, {
  origin: origins,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
})

await app.register(rateLimit, {
  global: true,
  max: 100,
  timeWindow: '1 minute',
})

await app.register(healthRoutes)
await app.register(authRoutes)
await app.register(metricsRoutes, { service: 'api-svc', version: '1.0.0', metrics })

// En Vercel (serverless) este handler es el entrypoint de la función:
// nunca se llama a `listen()` (no hay puerto real y Fastify falla al
// resolver `server.address()` sobre el server shim del runtime).
// Patrón oficial de Fastify para serverless: `ready()` + emitir `request`
// sobre `app.server`. Fuera de Vercel (`npm start`, `npm run dev`, Docker)
// se escucha igual que siempre.
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await app.ready()
  app.server.emit('request', req, res)
}

if (!process.env.VERCEL) {
  app.listen({ port: parseInt(process.env.PORT ?? '3004', 10), host: '0.0.0.0' })
}
