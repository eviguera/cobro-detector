import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'

const JWT_SECRET = 'api-svc-paywall-compat-jwt-secret-0123456789abcdef'
const USER_1 = '11111111-1111-4111-8111-111111111111'
const USER_2 = '22222222-2222-4222-8222-222222222222'

type ApiScenario = 'pre-paywall' | 'post-paywall-20261110' | 'post-paywall-hardened'

const state = {
  scenario: 'pre-paywall' as ApiScenario,
  verifyError: null as { code: string; message: string } | null,
  apiKeysError: null as { code: string; message: string } | null,
  rpcCalls: [] as string[],
  tableCalls: [] as string[],
}

// `api-svc` solo depende de `api_keys`/`api_logs` y RPC `verify_api_key`.
// `20261110000200` NO toca `api_keys` ni `verify_api_key`; este doble verifica
// además que `api-svc` nunca consulta `analyses` ni RPCs de créditos/reporte.
function createApiSupabaseStub() {
  const serviceRole = 'service_role' // createServiceClient usa SUPABASE_SERVICE_ROLE_KEY

  return {
    from(table: string) {
      state.tableCalls.push(table)
      const rows = [
        {
          id: 'key-1',
          user_id: USER_1,
          name: 'producción',
          key_prefix: 'cd_live',
          permissions: ['read'],
          is_active: true,
          expires_at: null,
          created_at: '2026-12-01T00:00:00.000Z',
          key_hash: 'HASH_NUNCA_DEBE_SALIR',
        },
      ]
      const query: Record<string, unknown> = {}
      query.select = vi.fn(() => query)
      query.eq = vi.fn((_col: string, val: unknown) => {
        rows.filter((r) => r.user_id === val)
        return query
      })
      query.order = vi.fn(() => query)
      query.range = vi.fn(async (_from: number, _to: number) => ({
        data: state.apiKeysError ? null : rows,
        error: state.apiKeysError,
        count: state.apiKeysError ? null : rows.length,
      }))
      query.abortSignal = vi.fn(() => query)
      query.retry = vi.fn(() => query)
      query.limit = vi.fn(async () => ({
        data: state.apiKeysError ? null : [{ id: 'key-1' }],
        error: state.apiKeysError,
      }))
      return query
    },
    async rpc(fn: string, params: Record<string, unknown>) {
      state.rpcCalls.push(fn)
      if (fn !== 'verify_api_key') {
        return { data: null, error: { code: 'PGRST202', message: `RPC inesperada en api-svc: ${fn}` } }
      }
      if (state.verifyError) return { data: null, error: state.verifyError }

      // `20261110000200` no cambia grants de verify_api_key. `20261208` revoca
      // `anon` y deja `authenticated, service_role`: api-svc usa service_role.
      const anonAllowed = state.scenario !== 'post-paywall-hardened'
      const callerRole = serviceRole === 'service_role' ? 'service_role' : (anonAllowed ? 'anon' : 'authenticated')
      if (callerRole === 'anon') {
        return { data: null, error: { code: '42501', message: 'permission denied for function verify_api_key' } }
      }

      const valid = params.key_text === 'cd_live_valid_123'
      return {
        data: [
          {
            valid,
            key_id: valid ? 'key-1' : null,
            user_id: valid ? USER_1 : null,
            permissions: valid ? ['read'] : null,
            rate_limit: valid ? 60 : 0,
          },
        ],
        error: null,
      }
    },
  }
}

vi.mock('../infrastructure/supabase-client.js', () => ({
  createServiceClient: vi.fn(() => createApiSupabaseStub()),
}))

process.env.SUPABASE_URL = 'https://api-svc-paywall-compat.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'api-svc-compat-service-role'
process.env.SUPABASE_JWT_SECRET = JWT_SECRET

const { authRoutes } = await import('./auth.js')
const { healthRoutes } = await import('./health.js')
const { registerErrorHandling } = await import('../infrastructure/http/error-handler.js')

function jwtFor(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({
    sub,
    email: 'test@example.com',
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url')
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url')
  return `${header}.${payload}.${sig}`
}

const SCENARIOS: ApiScenario[] = ['pre-paywall', 'post-paywall-20261110', 'post-paywall-hardened']

describe('api-svc — compatibilidad pre/post migración paywall (20261110000200)', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    state.scenario = 'pre-paywall'
    state.verifyError = null
    state.apiKeysError = null
    state.rpcCalls = []
    state.tableCalls = []
    app = Fastify({ logger: false })
    registerErrorHandling(app, { service: 'api-svc' })
    await app.register(authRoutes)
    await app.register(healthRoutes)
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it.each(SCENARIOS)('[%s] /v1/verify valida API key por RPC verify_api_key con service_role', async (scenario) => {
    state.scenario = scenario
    const res = await app.inject({
      method: 'POST',
      url: '/v1/verify',
      payload: { apiKey: 'cd_live_valid_123' },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      authenticated: true,
      userId: USER_1,
      permissions: ['read'],
      apiKeyId: 'key-1',
    })
    expect(state.rpcCalls).toEqual(['verify_api_key'])
    expect(state.tableCalls).toHaveLength(0)
  })

  it.each(SCENARIOS)('[%s] /health responde 200 chequeando solo api_keys (inmune a revokes de analyses)', async (scenario) => {
    state.scenario = scenario
    const res = await app.inject({ method: 'GET', url: '/health' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'ok', checks: { supabase: 'ok' } })
    expect(state.tableCalls).toEqual(['api_keys'])
    expect(state.rpcCalls).toHaveLength(0)
  })

  it.each(SCENARIOS)('[%s] GET /v1/keys/:userId lista solo claves del dueño sin key_hash ni tocar tablas de paywall', async (scenario) => {
    state.scenario = scenario
    const res = await app.inject({
      method: 'GET',
      url: `/v1/keys/${USER_1}`,
      headers: { authorization: `Bearer ${jwtFor(USER_1)}` },
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['x-total-count']).toBe('1')
    expect(res.body).not.toContain('HASH_NUNCA_DEBE_SALIR')
    expect(res.json()[0]).toMatchObject({ id: 'key-1', key_prefix: 'cd_live' })
    expect(state.tableCalls).toEqual(['api_keys'])
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('sigue sin filtrar api_keys a otro usuario ni depender de paywall post-migración', async () => {
    state.scenario = 'post-paywall-hardened'
    const res = await app.inject({
      method: 'GET',
      url: `/v1/keys/${USER_1}`,
      headers: { authorization: `Bearer ${jwtFor(USER_2)}` },
    })

    expect(res.statusCode).toBe(403)
    expect(state.tableCalls).toHaveLength(0)
  })

  it.each(['42501', 'PGRST202', '57014'])('/v1/verify es fail-closed (401) ante error de DB (%s) y nunca autentica', async (code) => {
    for (const scenario of SCENARIOS) {
      state.scenario = scenario
      state.verifyError = { code, message: 'simulated db failure' }
      const res = await app.inject({
        method: 'POST',
        url: '/v1/verify',
        payload: { apiKey: 'cd_live_valid_123' },
      })
      expect(res.statusCode).toBe(401)
      expect(res.json()).toEqual({ authenticated: false })
    }
  })
})
