import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createServiceClient } from '../infrastructure/adapters/supabase-client.js'
import { SupabaseMetricsRepository } from '../infrastructure/adapters/supabase-metrics.repository.js'
import { GetMetricsUseCase } from '../application/get-metrics.use-case.js'
import { GetSystemHealthUseCase } from '../application/get-system-health.use-case.js'
import { requireAuth } from '../security/supabase-jwt.js'
import { TtlCache, getAdminCacheTtlMs } from '../infrastructure/cache/ttl-cache.js'

const supabase = createServiceClient()
const metricsRepo = new SupabaseMetricsRepository(supabase)
const getMetrics = new GetMetricsUseCase(metricsRepo)
const getSystemHealth = new GetSystemHealthUseCase(metricsRepo)

/**
 * HARDENED (2026-11): metrics/intelligence exponían métricas de toda la
 * plataforma sin auth. Ahora exigen JWT de Supabase + profiles.is_admin = true
 * (verificado server-side con el service role client).
 */
async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireAuth(request, reply)
  if (reply.sent) return
  const { data } = await supabase
    .from('profiles')
    .select('is_admin')
    .eq('id', request.authUser.id)
    .maybeSingle()
  if (!data?.is_admin) {
    await reply.status(403).send({ error: 'Forbidden: admin access required' })
  }
}

export interface AdminRoutesOptions {
  /** TTL de la caché en memoria; por defecto ADMIN_METRICS_CACHE_TTL_MS o 30s. */
  cacheTtlMs?: number
  /** Reloj inyectable para tests. */
  now?: () => number
  /** Caché inyectable para tests. */
  cache?: TtlCache
}

export async function adminRoutes(app: FastifyInstance, options: AdminRoutesOptions = {}) {
  const cache =
    options.cache ??
    new TtlCache({
      ttlMs: options.cacheTtlMs ?? getAdminCacheTtlMs(),
      now: options.now,
    })

  async function loadIntelligence() {
    const { data, error } = await supabase.rpc('get_admin_intelligence_metrics')
    if (error) throw error

    const row = (data ?? {}) as Record<string, unknown>
    const totalUsers = Number(row.totalUsers ?? row.total_users ?? 0)
    const usersWithAnalyses = Number(row.usersWithAnalyses ?? row.users_with_analyses ?? 0)
    const usersWithAnomalies = Number(row.usersWithAnomalies ?? row.users_with_anomalies ?? row.total_anomalies ?? 0)
    const recentUsers = Number(row.recentUsers ?? row.recent_users ?? 0)
    const conversionRate = totalUsers > 0 ? ((usersWithAnalyses / totalUsers) * 100).toFixed(1) : '0.0'
    const churnRiskUsers = Math.max(0, totalUsers - recentUsers)

    return {
      totalUsers,
      usersWithAnalyses,
      usersWithAnomalies,
      conversionRate: `${conversionRate}%`,
      churnRisk: {
        usersAtRisk: churnRiskUsers,
        threshold: '30 days without activity',
      },
    }
  }

  app.get('/v1/metrics', { preHandler: [requireAdmin] }, async (request, reply) => {
    try {
      const metrics = await cache.getOrCompute('dashboard-metrics', () => getMetrics.execute())
      return reply.send(metrics)
    } catch (err) {
      request.log.error(err, 'metrics unavailable')
      return reply.status(500).send({ error: 'Internal Server Error: metrics unavailable' })
    }
  })

  app.get('/v1/health', async (_request, reply) => {
    const health = await getSystemHealth.execute()
    return reply.send(health)
  })

  app.get('/v1/intelligence', { preHandler: [requireAdmin] }, async (request, reply) => {
    try {
      const intelligence = await cache.getOrCompute('intelligence', loadIntelligence)
      return reply.send(intelligence)
    } catch (err) {
      request.log.error(err, 'intelligence unavailable')
      return reply.status(500).send({ error: 'Internal Server Error: intelligence unavailable' })
    }
  })
}
