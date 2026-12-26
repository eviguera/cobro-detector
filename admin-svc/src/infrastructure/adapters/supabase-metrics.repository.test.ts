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
  eventsData?: Array<Record<string, unknown>> | null
  eventsError?: { message: string } | null
  ordersData?: Array<Record<string, unknown>> | null
  ordersError?: { message: string } | null
  /** Payload exacto devuelto por la RPC (por defecto snake_case como la migración 20261213000000). */
  rpcData?: Record<string, unknown> | null
  rpcError?: { message: string } | null
  /** Simula un max-rows de PostgREST menor al PAGE_SIZE solicitado. */
  serverMaxRows?: number
}

const emptyNorthStar = {
  currency: 'CLP',
  monthBasis: 'first_action_at_utc',
  totalAmount: 0,
  totalAnalyses: 0,
  byMonth: [],
  byMonthAndBank: [],
}

function makeClient(overrides: Overrides = {}): {
  client: SupabaseClient
  selectCalls: Array<{ table: string; columns: string }>
  rangeCalls: Array<{ table: string; from: number; to: number }>
} {
  const o = overrides
  const selectCalls: Array<{ table: string; columns: string }> = []
  const rangeCalls: Array<{ table: string; from: number; to: number }> = []

  function buildTableQuery(table: string, columns: string) {
    selectCalls.push({ table, columns })
    const inFilters: Array<{ col: string; values: unknown[] }> = []
    let orderCol: string | null = null
    let rangeFrom = 0
    let rangeTo: number | null = null

    const resolveResult = () => {
      if (table === 'profiles') {
        if (o.throwOnProfiles) throw new Error('db down')
        return { count: o.profilesCount ?? 0, data: null, error: o.profilesError ?? null }
      }

      let rows: Array<Record<string, unknown>> = []
      let error: { message: string } | null = null
      if (table === 'anomalies') {
        return { count: o.anomaliesCount ?? 0, data: null, error: o.anomaliesError ?? null }
      } else if (table === 'analyses') {
        rows = [...(o.analysesData ?? [])]
        error = o.analysesError ?? null
      } else if (table === 'events') {
        rows = [...(o.eventsData ?? [])]
        error = o.eventsError ?? null
      } else if (table === 'orders') {
        rows = [...(o.ordersData ?? [])]
        error = o.ordersError ?? null
      }

      if (error) return { data: null, error, count: null }

      for (const f of inFilters) {
        rows = rows.filter((r) => f.values.includes(r[f.col]))
      }
      if (orderCol) {
        const col = orderCol
        rows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')))
      }
      const count = rows.length
      if (rangeTo !== null) {
        const upper = rangeTo + 1
        const cappedUpper = o.serverMaxRows ? Math.min(upper, rangeFrom + o.serverMaxRows) : upper
        rows = rows.slice(rangeFrom, cappedUpper)
      }
      return { data: rows, error: null, count }
    }

    const builder: Record<string, unknown> = {
      in: vi.fn((col: string, values: unknown[]) => {
        inFilters.push({ col, values })
        return builder
      }),
      eq: vi.fn(() => builder),
      order: vi.fn((col: string) => {
        orderCol = col
        return builder
      }),
      range: vi.fn((from: number, to: number) => {
        rangeFrom = from
        rangeTo = to
        rangeCalls.push({ table, from, to })
        return builder
      }),
      limit: vi.fn(() => builder),
      abortSignal: vi.fn(() => builder),
      retry: vi.fn(() => builder),
      maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      then: (
        onFulfilled?: ((value: unknown) => unknown) | null,
        onRejected?: ((reason: unknown) => unknown) | null,
      ) => Promise.resolve().then(resolveResult).then(onFulfilled, onRejected),
    }
    return builder
  }

  const from = vi.fn((table: string) => ({
    select: vi.fn((columns: string) => buildTableQuery(table, columns)),
  }))

  const rpc = vi.fn((_name: string) => {
    if (o.rpcData !== undefined || o.rpcError !== undefined) {
      return Promise.resolve({ data: o.rpcData ?? null, error: o.rpcError ?? null })
    }
    const firstError = o.profilesError || o.anomaliesError || o.analysesError || o.ordersError || null
    if (firstError) return Promise.resolve({ data: null, error: firstError })
    const analyses = o.analysesData ?? []
    // Payload real de public.get_admin_dashboard_metrics (migración 20261213000000):
    // jsonb con claves snake_case.
    return Promise.resolve({
      data: {
        total_users: o.profilesCount ?? 0,
        total_analyses: analyses.length,
        total_anomalies: o.anomaliesCount ?? 0,
        total_recovered: analyses.reduce((sum: number, a: any) => sum + (a.recoverable_amount || 0), 0),
        revenue: (o.ordersData ?? []).reduce((sum: number, o2: any) => sum + (o2.amount_clp || 0), 0),
        active_users: new Set(analyses.map((a: any) => a.user_id)).size,
      },
      error: null,
    })
  })

  const client = { from, rpc } as unknown as SupabaseClient
  if (o.throwOnProfiles) {
    client.rpc = vi.fn(() => {
      throw new Error('db down')
    })
  }
  return { client, selectCalls, rangeCalls }
}

describe('SupabaseMetricsRepository', () => {
  describe('getDashboardMetrics', () => {
    it('aggregates counts, revenue, recovered and active users (RPC real en snake_case)', async () => {
      const { client } = makeClient({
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
        // Los análisis de prueba no tienen eventos de acción en `events`:
        northStar: emptyNorthStar,
      })
    })

    it('también acepta payload camelCase del RPC por compatibilidad', async () => {
      const { client } = makeClient({
        rpcData: {
          totalUsers: 10,
          totalAnalyses: 20,
          totalAnomalies: 3,
          totalRecovered: 5000,
          revenue: 9900,
          activeUsers: 4,
        },
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result.totalUsers).toBe(10)
      expect(result.totalAnalyses).toBe(20)
      expect(result.totalAnomalies).toBe(3)
      expect(result.totalRecovered).toBe(5000)
      expect(result.revenue).toBe(9900)
      expect(result.activeUsers).toBe(4)
    })

    it('returns zeros when there is no data', async () => {
      const { client } = makeClient({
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
        northStar: emptyNorthStar,
      })
    })

    it('throws instead of returning zeros when PostgREST reports an error', async () => {
      const { client } = makeClient({
        rpcError: { message: 'permission denied' },
        rpcData: null,
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(
        'metrics query failed (get_admin_dashboard_metrics): permission denied',
      )
    })

    it.each([
      ['anomalies', { anomaliesError: { message: 'relation does not exist' } }],
      ['orders', { ordersError: { message: 'permission denied' } }],
    ])('throws when the rollup rpc fails for %s data', async (_source, overrides) => {
      const { client } = makeClient({
        profilesCount: 150,
        anomaliesCount: 7,
        analysesData: [{ id: 'a1', status: 'completed', user_id: 'u1', recoverable_amount: 15000 }],
        ordersData: [{ amount_clp: 19900, status: 'paid' }],
        ...overrides,
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(`metrics query failed (get_admin_dashboard_metrics)`)
    })

    it('throws cuando falla el query de analyses para North-star aunque el RPC tenga éxito', async () => {
      const { client } = makeClient({
        rpcData: { total_users: 1 },
        analysesError: { message: 'analyses timeout' },
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(
        'metrics query failed (analyses): analyses timeout',
      )
    })

    it('throws cuando falla el query de events (nunca devuelve North-star 0 silencioso)', async () => {
      const { client } = makeClient({
        rpcData: { total_users: 1 },
        eventsError: { message: 'events permission denied' },
      })
      const repo = new SupabaseMetricsRepository(client)

      await expect(repo.getDashboardMetrics()).rejects.toThrow(
        'metrics query failed (events): events permission denied',
      )
    })

    it('coerces missing recoverable_amount / amount_clp to 0', async () => {
      const { client } = makeClient({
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
      const { client } = makeClient({})
      const repo = new SupabaseMetricsRepository(client)

      await repo.getDashboardMetrics()

      const rpc = client.rpc as unknown as ReturnType<typeof vi.fn>
      expect(rpc).toHaveBeenCalledWith('get_admin_dashboard_metrics')
    })
  })

  describe('getDashboardMetrics — North-star (Item 27)', () => {
    it('consulta solo columnas livianas y filtra en DB por status y event_type', async () => {
      const { client, selectCalls } = makeClient({
        analysesData: [
          { id: 'a1', user_id: 'u1', status: 'completed', bank: 'BCI', recoverable_amount: 12000 },
        ],
        eventsData: [
          {
            id: 'e1',
            user_id: 'u1',
            event_type: 'report_downloaded',
            metadata: { analysis_id: 'a1', format: 'pdf' },
            created_at: '2026-06-10T10:00:00Z',
          },
        ],
      })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getDashboardMetrics()

      expect(result.northStar.totalAmount).toBe(12000)
      expect(result.northStar.totalAnalyses).toBe(1)
      expect(result.northStar.byMonth).toEqual([{ month: '2026-06', amount: 12000, analysesCount: 1 }])
      expect(result.northStar.byMonthAndBank).toEqual([
        { month: '2026-06', bank: 'BCI', amount: 12000, analysesCount: 1 },
      ])

      const analysisSelect = selectCalls.find((c) => c.table === 'analyses')
      expect(analysisSelect).toBeDefined()
      expect(analysisSelect!.columns).not.toContain('raw_data')
      expect(analysisSelect!.columns).not.toContain('anomalies')
      expect(analysisSelect!.columns).not.toContain('encryption_key')

      // Verifica que el filtro .in en DB descartó no elegibles antes de agregar:
      const { client: c2 } = makeClient({
        analysesData: [
          { id: 'a1', user_id: 'u1', status: 'error', bank: 'BCI', recoverable_amount: 12000 },
          { id: 'a2', user_id: 'u1', status: 'completed', bank: 'BCI', recoverable_amount: 300 },
        ],
        eventsData: [
          {
            id: 'e1',
            user_id: 'u1',
            event_type: 'signup',
            metadata: { analysis_id: 'a2' },
            created_at: '2026-06-10T10:00:00Z',
          },
        ],
      })
      expect((await new SupabaseMetricsRepository(c2).getDashboardMetrics()).northStar.totalAmount).toBe(0)
    })

    it('pagina más de 1000 filas sin truncar (PostgREST max-rows)', async () => {
      const analysesData = Array.from({ length: 2050 }, (_, i) => ({
        id: `a-${String(i).padStart(5, '0')}`,
        user_id: `u-${i}`,
        status: 'completed',
        bank: 'BCI',
        recoverable_amount: 100,
      }))
      const eventsData = analysesData.map((a, i) => ({
        id: `e-${String(i).padStart(5, '0')}`,
        user_id: a.user_id,
        event_type: 'report_downloaded',
        metadata: { analysis_id: a.id },
        created_at: '2026-07-01T00:00:00Z',
      }))

      const { client, rangeCalls } = makeClient({ analysesData, eventsData })
      const result = await new SupabaseMetricsRepository(client).getDashboardMetrics()

      expect(result.northStar.totalAnalyses).toBe(2050)
      expect(result.northStar.totalAmount).toBe(205000)
      expect(result.northStar.byMonth).toEqual([
        { month: '2026-07', amount: 205000, analysesCount: 2050 },
      ])
      expect(rangeCalls.filter((r) => r.table === 'analyses').length).toBeGreaterThanOrEqual(3)
      expect(rangeCalls.filter((r) => r.table === 'events').length).toBeGreaterThanOrEqual(3)
    })

    it('pagina correctamente aunque el servidor recorte por debajo de PAGE_SIZE (max-rows=300)', async () => {
      const analysesData = Array.from({ length: 725 }, (_, i) => ({
        id: `a-${String(i).padStart(5, '0')}`,
        user_id: `u-${i}`,
        status: 'completed',
        bank: 'BCI',
        recoverable_amount: 200,
      }))
      const eventsData = analysesData.map((a, i) => ({
        id: `e-${String(i).padStart(5, '0')}`,
        user_id: a.user_id,
        event_type: 'claim_marked',
        metadata: { analysis_id: a.id },
        created_at: '2026-08-01T00:00:00Z',
      }))

      const { client } = makeClient({ analysesData, eventsData, serverMaxRows: 300 })
      const result = await new SupabaseMetricsRepository(client).getDashboardMetrics()

      expect(result.northStar.totalAnalyses).toBe(725)
      expect(result.northStar.totalAmount).toBe(145000)
    })

    it('excluye eventos de usuario B sobre análisis de usuario A también a nivel repositorio', async () => {
      const { client } = makeClient({
        analysesData: [
          { id: 'a-de-A', user_id: 'user-A', status: 'completed', bank: 'BCI', recoverable_amount: 50000 },
          { id: 'a-de-B', user_id: 'user-B', status: 'completed', bank: 'BCI', recoverable_amount: 7000 },
        ],
        eventsData: [
          {
            id: 'e-spoof',
            user_id: 'user-B',
            event_type: 'claim_letter_generated',
            metadata: { analysis_id: 'a-de-A', format: 'docx', findings: 1 },
            created_at: '2026-09-01T10:00:00Z',
          },
          {
            id: 'e-ok',
            user_id: 'user-B',
            event_type: 'claim_letter_generated',
            metadata: { analysis_id: 'a-de-B', format: 'docx', findings: 1 },
            created_at: '2026-09-02T10:00:00Z',
          },
        ],
      })

      const result = await new SupabaseMetricsRepository(client).getDashboardMetrics()

      expect(result.northStar.totalAmount).toBe(7000)
      expect(result.northStar.totalAnalyses).toBe(1)
    })
  })

  describe('getSystemHealth', () => {
    it('reports healthy when the database responds', async () => {
      const { client } = makeClient({ profilesCount: 42 })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('healthy')
      expect(result.groqStatus).toBe('operational')
      expect(result.databaseSize).toBe('42 users')
      expect(result.lastQueueCheck).toBeTruthy()
    })

    it('reports degraded when the database throws', async () => {
      const { client } = makeClient({ throwOnProfiles: true })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.groqStatus).toBe('down')
      expect(result.databaseSize).toBe('unknown')
      expect(result.lastQueueCheck).toBeNull()
    })

    it('reports degraded when PostgREST returns an error (no lanza, pero el error es real)', async () => {
      const { client } = makeClient({ profilesCount: null, profilesError: { message: 'down' } })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.groqStatus).toBe('down')
      expect(result.databaseSize).toBe('unknown')
      expect(result.lastQueueCheck).toBeNull()
    })

    it('never reports healthy when the error response carries a count', async () => {
      const { client } = makeClient({ profilesCount: 42, profilesError: { message: 'connection reset' } })
      const repo = new SupabaseMetricsRepository(client)

      const result = await repo.getSystemHealth()

      expect(result.status).toBe('degraded')
      expect(result.databaseSize).toBe('unknown')
    })
  })
})
