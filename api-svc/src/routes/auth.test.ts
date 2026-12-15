import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { genReqId } from '../infrastructure/http/request-id.js'
import { registerErrorHandling } from '../infrastructure/http/error-handler.js'

const mocks = vi.hoisted(() => ({
  findPageByUserId: vi.fn(),
  requireSelfOr403: vi.fn(),
}))

vi.mock('../infrastructure/supabase-client.js', () => ({
  createServiceClient: vi.fn(() => ({})),
}))

vi.mock('../infrastructure/supabase-api-key-repository.js', () => ({
  SupabaseApiKeyRepository: vi.fn(function () {
    return {
      findPageByUserId: mocks.findPageByUserId,
      findByUserId: vi.fn(),
      verifyKey: vi.fn(),
    }
  }),
}))

vi.mock('../security/supabase-jwt.js', () => ({
  requireSelfOr403: mocks.requireSelfOr403,
}))

const { authRoutes } = await import('./auth.js')

function keyRow(index: number) {
  return {
    id: `key-${index}`,
    user_id: 'user-1',
    name: `key ${index}`,
    key_hash: 'SECRET_HASH_SHOULD_NOT_BE_RETURNED',
    key_prefix: `cd_${index}`,
    permissions: ['read'],
    is_active: true,
    last_used_at: null,
    expires_at: null,
    created_at: `2026-12-0${index}T00:00:00.000Z`,
    updated_at: null,
  }
}

describe('GET /v1/keys/:userId (paginación en DB)', () => {
  let app: ReturnType<typeof Fastify>

  beforeEach(async () => {
    mocks.findPageByUserId.mockReset()
    mocks.findPageByUserId.mockResolvedValue({ items: [keyRow(1), keyRow(2)], total: 7 })
    mocks.requireSelfOr403.mockReset()
    mocks.requireSelfOr403.mockResolvedValue(true)
    app = Fastify({ logger: false, genReqId })
    registerErrorHandling(app, { service: 'api-svc' })
    await app.register(authRoutes)
    await app.ready()
  })

  it('pide la página a la DB con limit/offset y devuelve X-Total-Count real', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/keys/user-1?limit=2&offset=4',
      headers: { 'x-request-id': 'req-paginado' },
    })

    expect(res.statusCode).toBe(200)
    expect(mocks.findPageByUserId).toHaveBeenCalledWith('user-1', { limit: 2, offset: 4 })
    expect(res.headers['x-total-count']).toBe('7')
    expect(res.headers['x-request-id']).toBe('req-paginado')
    const body = res.json()
    expect(body).toHaveLength(2)
    expect(body[0]).toEqual({
      id: 'key-1',
      name: 'key 1',
      key_prefix: 'cd_1',
      permissions: ['read'],
      is_active: true,
      expires_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
    })
    expect(res.body).not.toContain('SECRET_HASH_SHOULD_NOT_BE_RETURNED')
  })

  it('aplica defaults limit=50 offset=0', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/keys/user-1' })
    expect(res.statusCode).toBe(200)
    expect(mocks.findPageByUserId).toHaveBeenCalledWith('user-1', { limit: 50, offset: 0 })
    await app.close()
  })

  it.each([
    'limit=0',
    'limit=101',
    'limit=abc',
    'offset=-1',
    'offset=1.5',
  ])('rechaza query inválida (%s) con 400 sin tocar la DB', async (query) => {
    const res = await app.inject({ method: 'GET', url: `/v1/keys/user-1?${query}` })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toHaveProperty('error')
    expect(mocks.findPageByUserId).not.toHaveBeenCalled()
    await app.close()
  })

  it('devuelve 500 genérico con requestId si el repo falla', async () => {
    mocks.findPageByUserId.mockRejectedValue(new Error('permission denied for table api_keys'))
    const res = await app.inject({
      method: 'GET',
      url: '/v1/keys/user-1',
      headers: { 'x-request-id': 'req-fallo' },
    })
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: 'Internal Server Error', requestId: 'req-fallo' })
    expect(res.body).not.toContain('permission denied')
    await app.close()
  })
})
