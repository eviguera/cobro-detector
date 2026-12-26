import type { DashboardMetrics, SystemHealth, MetricsRepository } from '../../domain/ports/metrics.repository.port.js'
import {
  NORTH_STAR_ACTION_EVENT_TYPES,
  NORTH_STAR_ELIGIBLE_STATUSES,
  computeNorthStarMetrics,
  type NorthStarAnalysisInput,
  type NorthStarEventInput,
} from '../../domain/north-star.js'
import type { SupabaseClient } from '@supabase/supabase-js'

function assertNoQueryError(source: string, error: { message: string } | null): void {
  if (error) throw new Error(`metrics query failed (${source}): ${error.message}`)
}

interface PageResult<T> {
  data: T[] | null
  error: { message: string } | null
  count?: number | null
}

/**
 * Pagina con .range() para no truncar en max-rows de PostgREST (1000 por defecto)
 * ni agotar memoria con una sola respuesta. Avanza por filas efectivamente
 * devueltas y corta con count exacto (o lote vacío/corto) para no perder filas
 * aunque el servidor recorte el tamaño de página por debajo de PAGE_SIZE.
 */
const PAGE_SIZE = 1000

async function fetchAllPages<T>(
  source: string,
  queryPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = []
  let from = 0
  for (;;) {
    const { data, error, count } = await queryPage(from, from + PAGE_SIZE - 1)
    assertNoQueryError(source, error ?? null)
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length === 0) break
    if (typeof count === 'number') {
      if (rows.length >= count) break
    } else if (batch.length < PAGE_SIZE) {
      break
    }
    from += batch.length
  }
  return rows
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
    // North-star (Item 27): se calcula en TS puro con columnas livianas de
    // analyses (status, bank, recoverable_amount — nunca raw_data/anomalies) y
    // events (solo los 3 tipos de acción, usando idx events_type_created_idx).
    const { data, error } = await this.supabase.rpc('get_admin_dashboard_metrics')
    assertNoQueryError('get_admin_dashboard_metrics', error)

    const [analysisRows, eventRows] = await Promise.all([
      fetchAllPages<NorthStarAnalysisInput>('analyses', (from, to) =>
        this.supabase
          .from('analyses')
          .select('id, user_id, status, bank, recoverable_amount', { count: 'exact' })
          .in('status', [...NORTH_STAR_ELIGIBLE_STATUSES])
          .order('id', { ascending: true })
          .range(from, to),
      ),
      fetchAllPages<NorthStarEventInput>('events', (from, to) =>
        this.supabase
          .from('events')
          .select('user_id, event_type, metadata, created_at', { count: 'exact' })
          .in('event_type', [...NORTH_STAR_ACTION_EVENT_TYPES])
          .order('id', { ascending: true })
          .range(from, to),
      ),
    ])

    const m = (data ?? {}) as Record<string, unknown>
    return {
      // La migración 20261213000000 devuelve snake_case (total_users, etc.);
      // se acepta también camelCase por compatibilidad con entornos/mocks previos.
      totalUsers: Number(m.totalUsers ?? m.total_users ?? 0),
      totalAnalyses: Number(m.totalAnalyses ?? m.total_analyses ?? 0),
      totalAnomalies: Number(m.totalAnomalies ?? m.total_anomalies ?? 0),
      totalRecovered: Number(m.totalRecovered ?? m.total_recovered ?? 0),
      revenue: Number(m.revenue ?? 0),
      activeUsers: Number(m.activeUsers ?? m.active_users ?? 0),
      northStar: computeNorthStarMetrics(analysisRows, eventRows),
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
