import type { DashboardMetrics, SystemHealth, MetricsRepository } from '../../domain/ports/metrics.repository.port.js'
import type { SupabaseClient } from '@supabase/supabase-js'

function assertNoQueryError(source: string, error: { message: string } | null): void {
  if (error) throw new Error(`metrics query failed (${source}): ${error.message}`)
}

const DEGRADED_HEALTH: SystemHealth = {
  status: 'degraded',
  lastQueueCheck: null,
  groqStatus: 'down',
  databaseSize: 'unknown',
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value) || 0
  if (typeof value === 'bigint') return Number(value)
  return 0
}

export class SupabaseMetricsRepository implements MetricsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    const { data, error } = await this.supabase.rpc('get_admin_dashboard_metrics')

    assertNoQueryError('dashboard_metrics', error)

    const row = (data ?? {}) as Record<string, unknown>

    return {
      totalUsers: toNumber(row.totalUsers),
      totalAnalyses: toNumber(row.totalAnalyses),
      totalAnomalies: toNumber(row.totalAnomalies),
      totalRecovered: toNumber(row.totalRecovered),
      revenue: toNumber(row.revenue),
      activeUsers: toNumber(row.activeUsers),
    }
  }

  async getSystemHealth(): Promise<SystemHealth> {
    try {
      const dbResult = await this.supabase.from('profiles').select('id', { count: 'exact', head: true })

      if (dbResult.error) return { ...DEGRADED_HEALTH }

      return {
        status: 'healthy',
        lastQueueCheck: new Date().toISOString(),
        groqStatus: 'operational',
        databaseSize: `${dbResult.count ?? 0} users`,
      }
    } catch {
      return { ...DEGRADED_HEALTH }
    }
  }
}
