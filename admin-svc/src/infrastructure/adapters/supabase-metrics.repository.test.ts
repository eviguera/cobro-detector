import { describe, it, expect, vi } from 'vitest'
import { SupabaseMetricsRepository } from './supabase-metrics.repository.js'
import type { SupabaseClient } from '@supabase/supabase-js'

interface Overrides {
  rpcData?: Record<string, unknown> | null
  rpcError?: { message: string } | null
  throwOnRpc?: boolean
  profilesCount?: number | null
  profilesError?: { message: string } | null
  throwOnProfiles?: boolean
}

function makeClient(overrides: Overrides = {}): SupabaseClient {
  const o = overrides
  const from = vi.fn((table: string) => ({
    select: vi.fn((_cols?: string, _opts?: any) => {
      let res: Record<string, unknown>
      if (table === 'profiles') {
        if (o.throwOnProfiles) throw new Error('db down')
        res = { count: o.profilesCount ?? 0, data: null, error: o.profilesError ?? null }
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
  const rpc = vi.fn((_fn: string) => {
    if (o.throwOnRpc) throw new Error('db down')
    return Promise.resolve({ data: o.rpcData === undefined ? {
      totalUsers: 150,
      totalAnalyses: 3,
      totalAnomalies: 7,
      totalRecovered: 40000,
      revenue: 49800,
      activeUsers: 2,
    } : o.rpcData, error: o.rpcError ?? null })
  })
  return { from, rpc } as unknown as SupabaseClient
}

describe('SupabaseMetricsRepository', () => {
  describe('getDashboardMetrics', () => {
    it('aggregates counts, revenue, recovered and active users', async () => {
      const client = makeClient({})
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
        rpcData: {
          totalUsers: 0,
          totalAnalyses: 0,
          totalAnomalies: 0,
          totalRecovered: 0,
          revenue: 0,
          activeUsers: 0,
        },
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
        rpcError: { message: 'permission denied' },
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(
        'metrics query failed (dashboard_metrics): permission denied',
      )
    })

    it('coerces missing recoverable_amount / amount_clp to 0', async () => {
      const client = makeClient({
        rpcData: {
          totalUsers: 1,
          totalAnalyses: 1,
          totalAnomalies: 0,
          totalRecovered: 0,
          revenue: 0,
          activeUsers: 1,
        },
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result.totalRecovered).toBe(0)
      expect(result.revenue).toBe(0)
      expect(result.activeUsers).toBe(1)
    })

    it('calls the rollup rpc', async () => {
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
