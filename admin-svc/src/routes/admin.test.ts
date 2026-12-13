import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest'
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

  return { state, defaultMockData }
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
          return Object.assign(promise, {
            eq: vi.fn(() => promise),
            // /health usa query -> select -> limit antes de resolver.
            limit: vi.fn(() => promise),
            maybeSingle: vi.fn(() => Promise.resolve({ data: { is_admin: true }, error: null })),
          })
        }),
      })),
      rpc: vi.fn((fn: string) => {
        const data = mockState.state.current!
        if (data.failingTable === 'rpc' || data.failingTable === 'analyses') {
          return Promise.resolve({ data: null, error: { message: 'permission denied for table analyses' } })
        }
        if (fn === 'get_admin_dashboard_metrics') {
          return Promise.resolve({
            data: {
              totalUsers: data.profilesCount,
              totalAnalyses: data.analyses.length,
              totalAnomalies: data.anomalies.length,
              totalRecovered: data.analyses.reduce((s, a) => s + Number((a as any).recoverable_amount ?? 0), 0),
              revenue: data.orders.reduce((s, o) => s + Number((o as any).amount_clp ?? 0), 0),
              activeUsers: new Set(data.analyses.map(a => (a as any).user_id)).size,
            },
            error: null,
          })
        }
        if (fn === 'get_admin_intelligence_metrics') {
          const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
          const recent = data.profiles.filter(p => new Date((p as any).created_at).getTime() > thirtyDaysAgo).length
          return Promise.resolve({
            data: {
              totalUsers: data.profilesCount,
              usersWithAnalyses: new Set(data.analyses.map(a => (a as any).user_id)).size,
              usersWithAnomalies: new Set(data.anomalies.map(a => (a as any).user_id)).size,
              recentUsers: recent,
            },
            error: null,
          })
        }
        return Promise.resolve({ data: null, error: null })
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

  beforeAll(async () => {
    app = Fastify()
    await app.register(healthRoutes)
    await app.register(adminRoutes)
    await app.ready()
  })

  beforeEach(() => {
    mockState.state.current = mockState.defaultMockData()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('GET /health', () => {
    it('returns 200 with service status', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' })

      expect(res.statusCode).toBe(200)
      const body = JSON.parse(res.body)
      expect(body).toMatchObject({ status: 'ok', service: 'admin-svc' })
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
})
