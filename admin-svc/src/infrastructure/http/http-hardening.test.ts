import Fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { genReqId } from './request-id.js'
import { registerErrorHandling } from './error-handler.js'
import { registerSecurityHeaders } from './security-headers.js'
import { BODY_LIMIT_BYTES } from './limits.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

function buildHardenedApp() {
  const app = Fastify({ logger: false, genReqId, bodyLimit: BODY_LIMIT_BYTES })
  registerErrorHandling(app, { service: 'test-svc' })
  registerSecurityHeaders(app)
  app.get('/ok', async () => ({ ok: true }))
  app.post('/echo', async (request) => ({ received: request.body !== undefined }))
  return app
}

describe('security headers', () => {
  it('agrega headers de seguridad y Cache-Control no-store en respuestas de API', async () => {
    const app = buildHardenedApp()
    const res = await app.inject({ method: 'GET', url: '/ok', headers: { 'x-request-id': 'req-hdr' } })

    expect(res.statusCode).toBe(200)
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['x-request-id']).toBe('req-hdr')
    expect(res.headers['strict-transport-security']).toBeUndefined()
    await app.close()
  })

  it('agrega HSTS solo en producción', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const app = buildHardenedApp()
    const res = await app.inject({ method: 'GET', url: '/ok' })

    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains')
    await app.close()
  })

  it('también aplica headers y JSON en 404', async () => {
    const app = buildHardenedApp()
    const res = await app.inject({ method: 'GET', url: '/missing' })

    expect(res.statusCode).toBe(404)
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({ error: 'Not Found' })
    await app.close()
  })
})

describe('bodyLimit explícito', () => {
  it('rechaza bodies mayores al límite con 413 JSON controlado', async () => {
    const app = buildHardenedApp()
    const res = await app.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ data: 'x'.repeat(BODY_LIMIT_BYTES) }),
    })

    expect(res.statusCode).toBe(413)
    expect(res.json()).toMatchObject({ error: 'Request body is too large' })
    expect(res.body).not.toContain('stack')
    await app.close()
  })
})

describe('rate-limit por ruta y global', () => {
  it('aplica el límite reducido por ruta y responde 429 al excederlo', async () => {
    const app = Fastify({ logger: false })
    await app.register(rateLimit, { global: true, max: 100, timeWindow: '1 minute' })
    app.get('/sensitive', { config: { rateLimit: { max: 2, timeWindow: '1 minute' } } }, async () => ({ ok: true }))
    app.get('/normal', async () => ({ ok: true }))

    expect((await app.inject({ method: 'GET', url: '/sensitive' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/sensitive' })).statusCode).toBe(200)
    const limited = await app.inject({ method: 'GET', url: '/sensitive' })
    expect(limited.statusCode).toBe(429)

    // El límite global sigue activo para el resto de rutas (no se desactiva al
    // configurar límites por ruta).
    const normal = await app.inject({ method: 'GET', url: '/normal' })
    expect(normal.statusCode).toBe(200)
    expect(normal.headers['x-ratelimit-limit']).toBe('100')
    await app.close()
  })

  it('el límite global responde 429 cuando se configura para el servidor', async () => {
    const app = Fastify({ logger: false })
    await app.register(rateLimit, { global: true, max: 1, timeWindow: '1 minute' })
    app.get('/global', async () => ({ ok: true }))

    expect((await app.inject({ method: 'GET', url: '/global' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/global' })).statusCode).toBe(429)
    await app.close()
  })
})
