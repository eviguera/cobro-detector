import { describe, it, expect, vi } from 'vitest'
import { SupabaseMetricsRepository } from './supabase-metrics.repository.js'
import type { SupabaseClient } from '@supabase/supabase-js'

interface Overrides {
  profilesCount?: number | null
  profilesError?: { message: string } | null
  throwOnProfiles?: boolean
  anomaliesCount?: number | null
  anomaliesError?: { message: string } | null
  analysesData?: Array<Record<string, unknown>> | null
  analysesError?: { message: string } | null
  ordersData?: Array<Record<string, unknown>> | null
  ordersError?: { message: string } | null
}

function makeClient(overrides: Overrides = {}): SupabaseClient {
  const o = overrides
  const from = vi.fn((table: string) => ({
    select: vi.fn((_cols?: string, _opts?: any) => {
      let res: Record<string, unknown>
      if (table === 'profiles') {
        if (o.throwOnProfiles) throw new Error('db down')
        res = { count: o.profilesCount ?? 0, data: null, error: o.profilesError ?? null }
      } else if (table === 'anomalies') {
        res = { count: o.anomaliesCount ?? 0, data: null, error: o.anomaliesError ?? null }
      } else if (table === 'analyses') {
        res = { data: o.analysesData ?? [], error: o.analysesError ?? null, count: null }
      } else if (table === 'orders') {
        res = { data: o.ordersData ?? [], error: o.ordersError ?? null, count: null }
      } else {
        res = { data: [], error: null, count: 0 }
      }
      const promise = Promise.resolve(res)
      return Object.assign(promise, {
        eq: vi.fn(() => promise),
        limit: vi.fn(() => promise),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      })
    }),
  }))
  const rpcResult = (() => {
    const firstError =
      o.profilesError || o.anomaliesError || o.analysesError || o.ordersError || null
    if (firstError) return { data: null, error: firstError }
    const analyses = o.analysesData ?? []
    return {
      data: {
        total_users: o.profilesCount ?? 0,
        total_analyses: analyses.length,
        total_anomalies: o.anomaliesCount ?? 0,
        total_recovered: analyses.reduce((sum: number, a: any) => sum + (a.recoverable_amount || 0), 0),
        revenue: (o.ordersData ?? []).reduce((sum: number, o2: any) => sum + (o2.amount_clp || 0), 0),
        active_users: new Set(analyses.map((a: any) => a.user_id)).size,
      },
      error: null,
    }
  })()

  const client = { from, rpc: vi.fn(() => Promise.resolve(rpcResult)) } as unknown as SupabaseClient
  // preserve throwOnProfiles
  if (o.throwOnProfiles) {
    client.rpc = vi.fn(() => { throw new Error('db down') })
  }
  return client
}

describe('SupabaseMetricsRepository', () => {
  describe('getDashboardMetrics', () => {
    it('aggregates counts, revenue, recovered and active users', async () => {
      const client = makeClient({
        profilesCount: 150,
        anomaliesCount: 7,
        analysesData: [
          { id: 'a1', status: 'completed', user_id: 'u1', recoverable_amount: 15000 },
          { id: 'a2', status: 'completed', user_id: 'u2', recoverable_amount: 25000 },
          { id: 'a3', status: 'completed', user_id: 'u1', recoverable_amount: 0 },
        ],
        ordersData: [
          { amount_clp: 19900, status: 'paid' },
          { amount_clp: 29900, status: 'paid' },
        ],
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result).toEqual({
        totalUsers: 150,
        totalAnalyses: 3,
        totalAnomalies: 7,
        totalRecovered: 40000,
        revenue: 49800,
        activeUsers: 2,
      })
    })

    it('returns zeros when there is no data', async () => {
      const client = makeClient({
        profilesCount: 0,
        anomaliesCount: 0,
        analysesData: [],
        ordersData: [],
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result).toEqual({
        totalUsers: 0,
        totalAnalyses: 0,
        totalAnomalies: 0,
        totalRecovered: 0,
        revenue: 0,
        activeUsers: 0,
      })
    })

    it('throws instead of returning zeros when PostgREST reports an error', async () => {
      const client = makeClient({
        profilesCount: null,
        anomaliesCount: null,
        analysesData: null,
        ordersData: null,
        profilesError: { message: 'permission denied' },
        analysesError: { message: 'permission denied' },
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(
        'metrics query failed (get_admin_dashboard_metrics): permission denied',
      )
    })

    it.each([
      ['anomalies', { anomaliesError: { message: 'relation does not exist' } }],
      ['analyses', { analysesError: { message: 'statement timeout' } }],
      ['orders', { ordersError: { message: 'permission denied' } }],
    ])('throws when only the %s query fails', async (source, overrides) => {
      const client = makeClient({
        profilesCount: 150,
        anomaliesCount: 7,
        analysesData: [{ id: 'a1', status: 'completed', user_id: 'u1', recoverable_amount: 15000 }],
        ordersData: [{ amount_clp: 19900, status: 'paid' }],
        ...overrides,
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(`metrics query failed (get_admin_dashboard_metrics)`)
    })

    it('coerces missing recoverable_amount / amount_clp to 0', async () => {
      const client = makeClient({
        profilesCount: 1,
        anomaliesCount: 0,
        analysesData: [{ id: 'a1', user_id: 'u1' }],
        ordersData: [{ status: 'paid' }],
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result.totalRecovered).toBe(0)
      expect(result.revenue).toBe(0)
      expect(result.activeUsers).toBe(1)
    })

    it('calls the admin rollup rpc', async () => {
      const client = makeClient({})
      const repo = new SupabaseMetricsRepository(client)

      await repo.getDashboardMetrics()

      const rpc = client.rpc as unknown as ReturnType<typeof vi.fn>
      expect(rpc).toHaveBeenCalledWith('get_admin_dashboard_metrics')
    })
  })

  describe('getSystemHealth', () => {
    it('reports healthy when the database responds', async () => {
      const client = makeClient({ profilesCount: 42 })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('healthy')
      expect(result.groqStatus).toBe('operational')
      expect(result.databaseSize).toBe('42 users')
      expect(result.lastQueueCheck).toBeTruthy()
    })

    it('reports degraded when the database throws', async () => {
      const client = makeClient({ throwOnProfiles: true })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.groqStatus).toBe('down')
      expect(result.databaseSize).toBe('unknown')
      expect(result.lastQueueCheck).toBeNull()
    })

    it('reports degraded when PostgREST returns an error (no lanza, pero el error es real)', async () => {
      const client = makeClient({ profilesCount: null, profilesError: { message: 'down' } })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.groqStatus).toBe('down')
      expect(result.databaseSize).toBe('unknown')
      expect(result.lastQueueCheck).toBeNull()
    })

    it('never reports healthy when the error response carries a count', async () => {
      const client = makeClient({ profilesCount: 42, profilesError: { message: 'connection reset' } })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.databaseSize).toBe('unknown')
    })
  })
})
