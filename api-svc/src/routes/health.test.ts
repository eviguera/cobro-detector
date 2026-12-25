import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { healthState, abortSignalMock, retryMock } = vi.hoisted(() => ({
  healthState: { throwOnCreate: false, dbError: null as null | { message: string } },
  abortSignalMock: vi.fn(),
  retryMock: vi.fn(),
}))

vi.mock('../infrastructure/supabase-client.js', () => ({
  createServiceClient: vi.fn(() => {
    if (healthState.throwOnCreate) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    return {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          abortSignal: abortSignalMock.mockReturnThis(),
          retry: retryMock.mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ error: healthState.dbError }),
        })),
      })),
    }
  }),
}))

import { healthRoutes } from './health.js'

describe('healthRoutes', () => {
  beforeEach(() => {
    healthState.throwOnCreate = false
    healthState.dbError = null
    abortSignalMock.mockClear()
    retryMock.mockClear()
  })

  it('GET / expone metadata del servicio sin tocar dependencias externas', async () => {
    const app = Fastify()
    await app.register(healthRoutes)

    const res = await app.inject({ method: 'GET', url: '/' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      service: 'api-svc',
      version: '1.0.0',
      endpoints: ['/health', '/v1/verify', '/v1/keys/:userId'],
    })

    await app.close()
  })

  it('GET /health devuelve 200 con status ok cuando Supabase responde', async () => {
    const app = Fastify()
    await app.register(healthRoutes)

    const res = await app.inject({ method: 'GET', url: '/health' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      status: 'ok',
      service: 'api-svc',
      checks: { supabase: 'ok' },
    })
    expect(res.json()).toHaveProperty('timestamp')
    // Chequeo acotado: timeout por AbortSignal y sin retries del SDK.
    expect(abortSignalMock).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(retryMock).toHaveBeenCalledWith(false)

    await app.close()
  })

  // Regresión: un error de PostgREST devolvía 'degraded' + HTTP 200 (falso
  // positivo de salud). Debe ser 'down' + 503.
  it('GET /health devuelve 503 si Supabase responde con error', async () => {
    healthState.dbError = { message: 'permission denied' }
    const app = Fastify()
    await app.register(healthRoutes)

    const res = await app.inject({ method: 'GET', url: '/health' })

    expect(res.statusCode).toBe(503)
    expect(res.json()).toMatchObject({
      status: 'down',
      service: 'api-svc',
      checks: { supabase: 'down' },
    })

    await app.close()
  })

  it('GET /health devuelve 503 si falta configuración de Supabase', async () => {
    healthState.throwOnCreate = true
    const app = Fastify()
    await app.register(healthRoutes)

    const res = await app.inject({ method: 'GET', url: '/health' })

    expect(res.statusCode).toBe(503)
    expect(res.json()).toMatchObject({
      status: 'down',
      service: 'api-svc',
      checks: { supabase: 'down' },
    })

    await app.close()
  })
})
