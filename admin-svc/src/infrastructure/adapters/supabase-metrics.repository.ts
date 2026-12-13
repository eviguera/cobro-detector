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

export class SupabaseMetricsRepository implements MetricsRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    // Rollup SQL (get_admin_dashboard_metrics) evita full scan de analyses/orders
    // en cada render del dashboard (ver migración 20261213000000).
    const { data, error } = await this.supabase.rpc('get_admin_dashboard_metrics')

    assertNoQueryError('get_admin_dashboard_metrics', error)

    const m = (data ?? {}) as Record<string, unknown>
    return {
      totalUsers: Number(m.total_users ?? 0),
      totalAnalyses: Number(m.total_analyses ?? 0),
      totalAnomalies: Number(m.total_anomalies ?? 0),
      totalRecovered: Number(m.total_recovered ?? 0),
      revenue: Number(m.revenue ?? 0),
      activeUsers: Number(m.active_users ?? 0),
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
