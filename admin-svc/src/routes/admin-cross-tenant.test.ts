import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import Fastify from 'fastify'
import crypto from 'node:crypto'
import { adminRoutes } from './admin.js'

/**
 * Tests de aislamiento cross-tenant y autorización para métricas admin (Item 27).
 * Usa requireAuth REAL (verifica JWT HS256 con firma, exp y secreto) y solo mockea
 * el cliente de red de Supabase con una DB en memoria que respeta .eq('id', ...).
 */

interface Row {
  [key: string]: unknown
}

const JWT_SECRET = 'item27-test-jwt-secret-only-for-vitest'
const ADMIN_A_ID = '11111111-1111-4111-8111-111111111111'
const USER_B_ID = '22222222-2222-4222-8222-222222222222'
const USER_C_ID = '33333333-3333-4333-8333-333333333333'

const fakeDb = vi.hoisted(() => {
  const state = {
    tables: {
      profiles: [] as Row[],
      analyses: [] as Row[],
      events: [] as Row[],
      anomalies: [] as Row[],
      orders: [] as Row[],
    },
    failProfiles: false,
    reset() {
      this.tables = {
        profiles: [
          { id: '11111111-1111-4111-8111-111111111111', is_admin: true, email: 'admin-a@example.com' },
          { id: '22222222-2222-4222-8222-222222222222', is_admin: false, email: 'user-b@example.com' },
          { id: '33333333-3333-4333-8333-333333333333', is_admin: false, email: 'user-c@example.com' },
        ],
        analyses: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            user_id: '11111111-1111-4111-8111-111111111111',
            status: 'completed',
            bank: 'BCI',
            recoverable_amount: 50000,
            raw_data: 'SECRET_RAW_DATA_A',
          },
          {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            user_id: '22222222-2222-4222-8222-222222222222',
            status: 'awaiting_payment',
            bank: 'Santander',
            recoverable_amount: 30000,
            raw_data: 'SECRET_RAW_DATA_B',
          },
          {
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            user_id: '33333333-3333-4333-8333-333333333333',
            status: 'processing',
            bank: 'BCI',
            recoverable_amount: 777777,
            raw_data: 'SECRET_RAW_DATA_C',
          },
        ],
        events: [
          {
            id: 'e-1',
            user_id: '11111111-1111-4111-8111-111111111111',
            event_type: 'report_downloaded',
            metadata: { analysis_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format: 'pdf' },
            created_at: '2026-05-10T12:00:00Z',
          },
          {
            id: 'e-2',
            user_id: '22222222-2222-4222-8222-222222222222',
            event_type: 'claim_marked',
            metadata: { analysis_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'sent' },
            created_at: '2026-06-11T12:00:00Z',
          },
          // Intento de spoof: usuario B emite evento apuntando a análisis de C
          // (además C está en processing, tampoco elegible).
          {
            id: 'e-3',
            user_id: '22222222-2222-4222-8222-222222222222',
            event_type: 'claim_letter_generated',
            metadata: { analysis_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', format: 'docx' },
            created_at: '2026-06-12T12:00:00Z',
          },
        ],
        anomalies: [],
        orders: [{ amount_clp: 19900, status: 'paid' }],
      }
      this.failProfiles = false
    },
  }
  state.reset()

  function buildFrom(table: string) {
    return {
      select(_cols?: string, _opts?: unknown) {
        const eqFilters: Array<{ col: string; val: unknown }> = []
        const inFilters: Array<{ col: string; vals: unknown[] }> = []
        let orderCol: string | null = null
        let range: [number, number] | null = null

        const run = () => {
          if (table === 'profiles' && state.failProfiles) {
            return { data: null, error: { message: 'db connection failed' }, count: null }
          }
          const source = (state.tables as Record<string, Row[]>)[table] ?? []
          let rows = source.map((r) => ({ ...r }))
          for (const f of eqFilters) rows = rows.filter((r) => r[f.col] === f.val)
          for (const f of inFilters) rows = rows.filter((r) => f.vals.includes(r[f.col]))
          if (orderCol) {
            const col = orderCol
            rows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')))
          }
          const count = rows.length
          if (range) rows = rows.slice(range[0], range[1] + 1)
          return { data: rows, error: null, count }
        }

        const q: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            eqFilters.push({ col, val })
            return q
          },
          in: (col: string, vals: unknown[]) => {
            inFilters.push({ col, vals })
            return q
          },
          order: (col: string) => {
            orderCol = col
            return q
          },
          range: (from: number, to: number) => {
            range = [from, to]
            return q
          },
          limit: () => q,
          abortSignal: () => q,
          retry: () => q,
          maybeSingle: async () => {
            const res = run()
            if (res.error) return { data: null, error: res.error }
            return { data: res.data?.[0] ?? null, error: null }
          },
          then: (
            onFulfilled?: ((value: unknown) => unknown) | null,
            onRejected?: ((reason: unknown) => unknown) | null,
          ) => Promise.resolve().then(run).then(onFulfilled, onRejected),
        }
        return q
      },
    }
  }

  const rpc = async (name: string) => {
    if (name === 'get_admin_dashboard_metrics') {
      const a = state.tables.analyses
      return {
        data: {
          total_users: state.tables.profiles.length,
          total_analyses: a.length,
          total_anomalies: state.tables.anomalies.length,
          total_recovered: a.reduce((s, r) => s + Number(r.recoverable_amount ?? 0), 0),
          revenue: state.tables.orders
            .filter((o) => o.status === 'paid')
            .reduce((s, o) => s + Number(o.amount_clp ?? 0), 0),
          active_users: new Set(a.map((r) => r.user_id)).size,
        },
        error: null,
      }
    }
    return {
      data: {
        total_users: state.tables.profiles.length,
        users_with_analyses: new Set(state.tables.analyses.map((r) => r.user_id)).size,
        users_with_anomalies: 0,
        recent_users: state.tables.profiles.length,
      },
      error: null,
    }
  }

  return {
    state,
    client: {
      from: vi.fn((table: string) => buildFrom(table)),
      rpc: vi.fn(rpc),
    },
  }
})

vi.mock('../infrastructure/adapters/supabase-client.js', () => ({
  createServiceClient: vi.fn(() => fakeDb.client),
}))

function signToken(userId: string, email: string, secret = JWT_SECRET, expOffsetSec = 3600): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + expOffsetSec,
    }),
  ).toString('base64url')
  const signature = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${signature}`
}

const adminAToken = signToken(ADMIN_A_ID, 'admin-a@example.com')
const userBToken = signToken(USER_B_ID, 'user-b@example.com')
const userCToken = signToken(USER_C_ID, 'user-c@example.com')

const originalSecret = process.env.SUPABASE_JWT_SECRET

afterAll(() => {
  if (originalSecret === undefined) delete process.env.SUPABASE_JWT_SECRET
  else process.env.SUPABASE_JWT_SECRET = originalSecret
})

describe('admin routes — aislamiento cross-tenant y North-star (JWT real)', () => {
  let app: ReturnType<typeof Fastify>

  beforeEach(async () => {
    process.env.SUPABASE_JWT_SECRET = JWT_SECRET
    fakeDb.state.reset()
    app = Fastify({ logger: false })
    // TTL largo a propósito: verifica que la caché NUNCA sirve datos admin a un no-admin.
    await app.register(adminRoutes, { cacheTtlMs: 60_000 })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it('sin token o con token inválido/expirado devuelve 401 y cero métricas', async () => {
    const noToken = await app.inject({ method: 'GET', url: '/v1/metrics' })
    expect(noToken.statusCode).toBe(401)
    expect(noToken.json()).not.toHaveProperty('northStar')

    const badSecret = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${signToken(ADMIN_A_ID, 'admin-a@example.com', 'wrong-secret')}` },
    })
    expect(badSecret.statusCode).toBe(401)

    const expired = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${signToken(ADMIN_A_ID, 'admin-a@example.com', JWT_SECRET, -60)}` },
    })
    expect(expired.statusCode).toBe(401)

    const intelligenceNoAuth = await app.inject({ method: 'GET', url: '/v1/intelligence' })
    expect(intelligenceNoAuth.statusCode).toBe(401)
  })

  it('usuario autenticado NO admin (B) recibe 403 en /v1/metrics y /v1/intelligence aunque la caché esté caliente por admin A', async () => {
    // Calienta la caché con un admin legítimo.
    const warm = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${adminAToken}` },
    })
    expect(warm.statusCode).toBe(200)

    for (const token of [userBToken, userCToken]) {
      const metrics = await app.inject({
        method: 'GET',
        url: '/v1/metrics',
        headers: { authorization: `Bearer ${token}` },
      })
      expect(metrics.statusCode).toBe(403)
      expect(metrics.json()).toEqual({ error: 'Forbidden: admin access required' })
      expect(metrics.json()).not.toHaveProperty('northStar')
      expect(metrics.json()).not.toHaveProperty('revenue')

      const intelligence = await app.inject({
        method: 'GET',
        url: '/v1/intelligence',
        headers: { authorization: `Bearer ${token}` },
      })
      expect(intelligence.statusCode).toBe(403)
      expect(intelligence.json()).not.toHaveProperty('totalUsers')
    }
  })

  it('verifica is_admin consultando profiles por el authUser.id del token (no por otro usuario)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${userBToken}` },
    })
    expect(res.statusCode).toBe(403)
    const calls = (fakeDb.client.from as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])
    expect(calls).toContain('profiles')

    // Si B se vuelve admin en DB, su MISMO token ahora sí obtiene 200 (autorización server-side por request).
    fakeDb.state.tables.profiles = fakeDb.state.tables.profiles.map((p) =>
      p.id === USER_B_ID ? { ...p, is_admin: true } : p,
    )
    const nowAdmin = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${userBToken}` },
    })
    expect(nowAdmin.statusCode).toBe(200)
    expect(nowAdmin.json()).toHaveProperty('northStar')
  })

  it('fail-closed: si profiles falla o no existe fila para el usuario, responde 403 (nunca deja pasar)', async () => {
    fakeDb.state.failProfiles = true
    const dbErr = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${adminAToken}` },
    })
    expect(dbErr.statusCode).toBe(403)

    fakeDb.state.failProfiles = false
    fakeDb.state.tables.profiles = fakeDb.state.tables.profiles.filter((p) => p.id !== ADMIN_A_ID)
    const missingProfile = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${adminAToken}` },
    })
    expect(missingProfile.statusCode).toBe(403)
  })

  it('admin recibe SOLO agregados North-star por mes/banco: cero user_id, analysis_id, raw_data ni PII cross-tenant', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/metrics',
      headers: { authorization: `Bearer ${adminAToken}` },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()

    // Totales snake_case del RPC ya mapeados correctamente.
    expect(body.totalUsers).toBe(3)
    expect(body.totalAnalyses).toBe(3)

    // North-star: solo a-de-A (mayo, BCI, 50000) y a-de-B (junio, Santander, 30000).
    // c-de-C está processing y solo tiene evento spoof de B -> fuera.
    expect(body.northStar).toEqual({
      currency: 'CLP',
      monthBasis: 'first_action_at_utc',
      totalAmount: 80000,
      totalAnalyses: 2,
      byMonth: [
        { month: '2026-05', amount: 50000, analysesCount: 1 },
        { month: '2026-06', amount: 30000, analysesCount: 1 },
      ],
      byMonthAndBank: [
        { month: '2026-05', bank: 'BCI', amount: 50000, analysesCount: 1 },
        { month: '2026-06', bank: 'Santander', amount: 30000, analysesCount: 1 },
      ],
    })

    const raw = JSON.stringify(body)
    expect(raw).not.toContain(ADMIN_A_ID)
    expect(raw).not.toContain(USER_B_ID)
    expect(raw).not.toContain(USER_C_ID)
    expect(raw).not.toContain('user_id')
    expect(raw).not.toContain('analysis_id')
    expect(raw).not.toContain('raw_data')
    expect(raw).not.toContain('SECRET_RAW_DATA')
    expect(raw).not.toContain('@example.com')
  })
})
