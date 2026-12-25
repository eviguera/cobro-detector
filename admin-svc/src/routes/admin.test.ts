import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import { healthRoutes } from './health.js'
import { adminRoutes } from './admin.js'

interface DbMockData {
  profilesCount: number
  analyses: Array<Record<string, unknown>>
  orders: Array<Record<string, unknown>>
  anomalies: Array<Record<string, unknown>>
  profiles: Array<Record<string, unknown>>
  failingTable?: string
}

const mockState = vi.hoisted(() => {
  const state: { current: DbMockData | null } = { current: null }

  function defaultMockData(): DbMockData {
    const now = new Date()
    return {
      profilesCount: 150,
      analyses: [
        { id: 'a1', status: 'completed', user_id: 'user-1', recoverable_amount: 15000 },
        { id: 'a2', status: 'completed', user_id: 'user-2', recoverable_amount: 25000 },
      ],
      orders: [
        { amount_clp: 19900, status: 'paid' },
        { amount_clp: 29900, status: 'paid' },
      ],
      anomalies: [
        { user_id: 'user-1' },
        { user_id: 'user-2' },
      ],
      profiles: [
        { id: 'user-1', created_at: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString() },
        { id: 'user-2', created_at: now.toISOString() },
      ],
    }
  }

  state.current = defaultMockData()

  return { state, defaultMockData, rpcCalls: 0 }
})

vi.mock('../infrastructure/adapters/supabase-client.js', () => {
  function resultForTable(table: string) {
    const data = mockState.state.current!
    if (table === data.failingTable) {
      return { data: null, count: null, error: { message: 'permission denied for table ' + table } }
    }
    switch (table) {
      case 'profiles':
        return { count: data.profilesCount, data: data.profiles, error: null }
      case 'analyses':
        return { data: data.analyses, error: null }
      case 'orders':
        return { data: data.orders, error: null }
      case 'anomalies':
        return { data: data.anomalies, error: null }
      default:
        return { data: [], error: null }
    }
  }

  return {
    createServiceClient: vi.fn(() => ({
      from: vi.fn((table: string) => ({
        select: vi.fn((_columns: string, _options?: any) => {
          const res = resultForTable(table)
          const promise = Promise.resolve(res)
          const query = Object.assign(promise, {
            eq: vi.fn(() => query),
            // /health acota el chequeo (timeout + sin retries) antes de limit.
            abortSignal: vi.fn(() => query),
            retry: vi.fn(() => query),
            // /health usa query -> select -> limit antes de resolver.
            limit: vi.fn(() => query),
            maybeSingle: vi.fn(() => Promise.resolve({ data: { is_admin: true }, error: null })),
          })
          return query
        }),
      })),
      rpc: vi.fn((name: string) => {
        mockState.rpcCalls += 1
        const data = mockState.state.current!
        if (data.failingTable) {
          return Promise.resolve({ data: null, error: { message: 'permission denied for table ' + data.failingTable } })
        }
        const analyses = data.analyses
        if (name === 'get_admin_intelligence_metrics' || name?.includes('intelligence')) {
          const activeUsers = new Set(analyses.map(a => a.user_id as string)).size
          const recentUsers = data.profiles.filter((p: any) => {
            const createdAt = p.created_at ? new Date(p.created_at as string) : null
            if (!createdAt) return false
            return Date.now() - createdAt.getTime() <= 30 * 24 * 60 * 60 * 1000
          }).length
          return Promise.resolve({
            data: {
              totalUsers: data.profilesCount,
              usersWithAnalyses: activeUsers,
              usersWithAnomalies: data.anomalies.length,
              recentUsers,
              total_users: data.profilesCount,
              users_with_analyses: activeUsers,
              total_anomalies: data.anomalies.length,
              recent_users: recentUsers,

            },
            error: null,
          })
        }
        const totalRecovered = analyses.reduce((sum, a) => sum + ((a.recoverable_amount as number) || 0), 0)
        const revenue = data.orders.reduce((sum, o) => sum + ((o.amount_clp as number) || 0), 0)
        const activeUsers = new Set(analyses.map(a => a.user_id as string)).size
        if (name === 'get_admin_intelligence_metrics') {
          const recentUsers = data.profiles.filter((p: any) => new Date(p.created_at) > new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)).length
          return Promise.resolve({
            data: {
              totalUsers: data.profilesCount,
              usersWithAnalyses: activeUsers,
              usersWithAnomalies: data.anomalies.length,
              recentUsers,
            },
            error: null,
          })
        }
        return Promise.resolve({
          data: {
            totalUsers: data.profilesCount,
            totalAnalyses: analyses.length,
            totalAnomalies: data.anomalies.length,
            totalRecovered,
            revenue,
            activeUsers,
          },
          error: null,
        })
      }),
    })),
  }
})

// HARDENED (2026-11): /v1/metrics y /v1/intelligence exigen JWT de admin.
// El helper se testea en runtime con token real; acá se mockea como admin.
vi.mock('../security/supabase-jwt.js', () => {
  const authUser = { id: 'user-1', email: 'admin@cobrodetector.com', role: 'authenticated' }
  return {
    requireAuth: vi.fn().mockImplementation(async (request: { authUser: unknown }) => {
      request.authUser = authUser
      return true
    }),
  }
})

describe('admin routes', () => {
  let app: ReturnType<typeof Fastify>

  beforeEach(async () => {
    mockState.state.current = mockState.defaultMockData()
    mockState.rpcCalls = 0
    app = Fastify({ logger: false })
    await app.register(healthRoutes)
    await app.register(adminRoutes)
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  describe('GET /health', () => {
    it('returns 200 with service status', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' })

      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body).toMatchObject({ status: 'ok', service: 'admin-svc', checks: { supabase: 'ok' } })
      expect(body).toHaveProperty('timestamp')
    })

    // Regresión: un error de PostgREST devolvía 'degraded' + HTTP 200 (falso
    // positivo de salud). Debe ser 'down' + 503, igual que el resto de servicios.
    it('returns 503 when Supabase responds with an error', async () => {
      mockState.state.current!.failingTable = 'profiles'

      const res = await app.inject({ method: 'GET', url: '/health' })

      expect(res.statusCode).toBe(503)
      const body = JSON.parse(res.body)
      expect(body).toMatchObject({ status: 'down', service: 'admin-svc', checks: { supabase: 'down' } })
      expect(body).toHaveProperty('timestamp')
    })
  })

  describe('GET /v1/metrics', () => {
    it('returns 200 with dashboard metrics', async () => {
      const res = await app.inject({ method: 'GET', url: '/v1/metrics' })

      expect(res.statusCode).toBe(200)
      expect(JSON.parse(res.body)).toEqual({
        totalUsers: 150,
        totalAnalyses: 2,
        totalAnomalies: 2,
        totalRecovered: 40000,
        revenue: 49800,
        activeUsers: 2,
      })
    })
  })

  describe('GET /v1/health', () => {
    it('returns 200 with system health', async () => {
      const res = await app.inject({ method: 'GET', url: '/v1/health' })

      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body).toMatchObject({
        status: 'healthy',
        groqStatus: 'operational',
        databaseSize: '150 users',
      })
      expect(body).toHaveProperty('lastQueueCheck')
    })
  })

  describe('GET /v1/metrics con error de BD', () => {
    it('responde 500 en vez de ceros silenciosos', async () => {
      mockState.state.current!.failingTable = 'analyses'

      const res = await app.inject({ method: 'GET', url: '/v1/metrics' })

      expect(res.statusCode).toBe(500)
      const body = JSON.parse(res.body)
      expect(body).toEqual({ error: 'Internal Server Error: metrics unavailable' })
      expect(res.body).not.toContain('permission denied')
    })
  })

  describe('GET /v1/health con error de BD', () => {
    it('responde 200 con status degraded, nunca healthy', async () => {
      mockState.state.current!.failingTable = 'profiles'

      const res = await app.inject({ method: 'GET', url: '/v1/health' })

      expect(res.statusCode).toBe(200)
      expect(JSON.parse(res.body)).toMatchObject({
        status: 'degraded',
        groqStatus: 'down',
        databaseSize: 'unknown',
        lastQueueCheck: null,
      })
    })
  })

  describe('GET /v1/intelligence', () => {
    it('returns 200 with intelligence data', async () => {
      const res = await app.inject({ method: 'GET', url: '/v1/intelligence' })

      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body).toMatchObject({
        totalUsers: 150,
        usersWithAnalyses: 2,
        usersWithAnomalies: 2,
        conversionRate: '1.3%',
        churnRisk: {
          threshold: '30 days without activity',
        },
      })
      expect(body.churnRisk.usersAtRisk).toBeGreaterThanOrEqual(1)
    })
  })

  describe('caché en memoria de lecturas agregadas', () => {
    it('cachea /v1/metrics dentro del TTL y recalcula al expirar', async () => {
      let now = 1_000_000
      const cachedApp = Fastify({ logger: false })
      await cachedApp.register(adminRoutes, { cacheTtlMs: 30_000, now: () => now })
      await cachedApp.ready()

      const first = await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      const second = await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      expect(first.statusCode).toBe(200)
      expect(second.statusCode).toBe(200)
      expect(second.json()).toEqual(first.json())
      expect(mockState.rpcCalls).toBe(1)

      now += 30_001
      const third = await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      expect(third.statusCode).toBe(200)
      expect(third.json()).toEqual(first.json())
      expect(mockState.rpcCalls).toBe(2)
      await cachedApp.close()
    })

    it('cachea /v1/intelligence con el mismo shape', async () => {
      const cachedApp = Fastify({ logger: false })
      await cachedApp.register(adminRoutes, { cacheTtlMs: 30_000 })
      await cachedApp.ready()

      const first = await cachedApp.inject({ method: 'GET', url: '/v1/intelligence' })
      const second = await cachedApp.inject({ method: 'GET', url: '/v1/intelligence' })
      expect(first.statusCode).toBe(200)
      expect(second.json()).toEqual(first.json())
      expect(mockState.rpcCalls).toBe(1)
      await cachedApp.close()
    })

    it('no cachea errores en /v1/metrics ni en /v1/intelligence', async () => {
      const cachedApp = Fastify({ logger: false })
      await cachedApp.register(adminRoutes, { cacheTtlMs: 30_000 })
      await cachedApp.ready()

      mockState.state.current!.failingTable = 'analyses'
      const failedMetrics = await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      expect(failedMetrics.statusCode).toBe(500)
      const failedIntelligence = await cachedApp.inject({ method: 'GET', url: '/v1/intelligence' })
      expect(failedIntelligence.statusCode).toBe(500)
      expect(mockState.rpcCalls).toBe(2)

      mockState.state.current = mockState.defaultMockData()
      const okMetrics = await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      const okIntelligence = await cachedApp.inject({ method: 'GET', url: '/v1/intelligence' })
      expect(okMetrics.statusCode).toBe(200)
      expect(okIntelligence.statusCode).toBe(200)
      expect(mockState.rpcCalls).toBe(4)

      // Ahora sí quedan cacheados.
      await cachedApp.inject({ method: 'GET', url: '/v1/metrics' })
      await cachedApp.inject({ method: 'GET', url: '/v1/intelligence' })
      expect(mockState.rpcCalls).toBe(4)
      await cachedApp.close()
    })
  })
})
