import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProcessMetrics, registerProcessMetrics } from './metrics.js'
import { metricsRoutes } from './metrics-route.js'
import { genReqId } from './request-id.js'
import { registerErrorHandling } from './error-handler.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('ProcessMetrics', () => {
  it('cuenta total, clases de status y duración (suma y última)', () => {
    const metrics = new ProcessMetrics()
    metrics.record(200, 10.123)
    metrics.record(204, 5.5)
    metrics.record(404, 2)
    metrics.record(500, 20)
    metrics.record(503, 1.5)

    expect(metrics.snapshot()).toEqual({
      totalRequests: 5,
      statusClasses: { '2xx': 2, '4xx': 1, '5xx': 2 },
      totalDurationMs: 39.12,
      lastDurationMs: 1.5,
    })
  })

  it('reset limpia los contadores', () => {
    const metrics = new ProcessMetrics()
    metrics.record(200, 1)
    metrics.reset()
    expect(metrics.snapshot()).toEqual({
      totalRequests: 0,
      statusClasses: { '2xx': 0, '4xx': 0, '5xx': 0 },
      totalDurationMs: 0,
      lastDurationMs: 0,
    })
  })
})

describe('GET /metrics', () => {
  async function buildApp(metrics: ProcessMetrics) {
    const app = Fastify({ logger: false, genReqId })
    registerErrorHandling(app, { service: 'test-svc' })
    registerProcessMetrics(app, metrics)
    app.get('/ping', async () => ({ ok: true }))
    await app.register(metricsRoutes, { service: 'test-svc', version: '1.2.3', metrics })
    await app.ready()
    return app
  }

  it('devuelve 404 si METRICS_TOKEN no está configurado (no público)', async () => {
    vi.stubEnv('METRICS_TOKEN', '')
    const app = await buildApp(new ProcessMetrics())
    const res = await app.inject({ method: 'GET', url: '/metrics' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: 'Not Found' })
    await app.close()
  })

  it('devuelve 401 sin token o con token incorrecto', async () => {
    vi.stubEnv('METRICS_TOKEN', 'super-secret-metrics-token')
    const app = await buildApp(new ProcessMetrics())

    const missing = await app.inject({ method: 'GET', url: '/metrics' })
    expect(missing.statusCode).toBe(401)

    const wrong = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer otro-token' },
    })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.body).not.toContain('super-secret-metrics-token')
    await app.close()
  })

  it('devuelve 200 con contadores, uptime y versión si el token coincide', async () => {
    vi.stubEnv('METRICS_TOKEN', 'super-secret-metrics-token')
    const metrics = new ProcessMetrics()
    const app = await buildApp(metrics)

    await app.inject({ method: 'GET', url: '/ping' })
    const res = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer super-secret-metrics-token', 'x-request-id': 'req-metrics' },
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['x-request-id']).toBe('req-metrics')
    const body = res.json()
    expect(body).toMatchObject({
      service: 'test-svc',
      version: '1.2.3',
      metrics: {
        totalRequests: 1,
        statusClasses: { '2xx': 1, '4xx': 0, '5xx': 0 },
      },
    })
    expect(typeof body.uptimeSeconds).toBe('number')
    expect(body.metrics.totalDurationMs).toBeGreaterThanOrEqual(0)
    expect(typeof body.metrics.lastDurationMs).toBe('number')
    expect(res.body).not.toContain('super-secret-metrics-token')
    await app.close()
  })
})
