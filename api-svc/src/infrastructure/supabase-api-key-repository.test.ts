import { describe, expect, it, vi } from 'vitest'
import { SupabaseApiKeyRepository } from './supabase-api-key-repository.js'

function createMockSupabase(result: { data: unknown; error: unknown; count: number | null }) {
  const range = vi.fn().mockResolvedValue(result)
  const order = vi.fn().mockReturnValue({ range })
  const eq = vi.fn().mockReturnValue({ order })
  const select = vi.fn().mockReturnValue({ eq })
  const from = vi.fn().mockReturnValue({ select })
  return { supabase: { from } as never, from, select, eq, order, range }
}

describe('SupabaseApiKeyRepository.findPageByUserId', () => {
  it('usa proyección explícita, count exact y range(offset, offset+limit-1)', async () => {
    const rows = [
      {
        id: 'k1',
        name: 'prod',
        key_prefix: 'cd_abc',
        permissions: ['read'],
        is_active: true,
        expires_at: null,
        created_at: '2026-12-01T00:00:00.000Z',
      },
    ]
    const mock = createMockSupabase({ data: rows, error: null, count: 7 })
    const repo = new SupabaseApiKeyRepository(mock.supabase)

    const page = await repo.findPageByUserId('user-1', { limit: 2, offset: 4 })

    expect(mock.from).toHaveBeenCalledWith('api_keys')
    expect(mock.select).toHaveBeenCalledWith(
      'id, name, key_prefix, permissions, is_active, expires_at, created_at',
      { count: 'exact' },
    )
    expect(mock.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(mock.order).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(mock.range).toHaveBeenCalledWith(4, 5)
    expect(page).toEqual({ items: rows, total: 7 })
  })

  it('soporta offset 0 y limit 1', async () => {
    const mock = createMockSupabase({ data: [], error: null, count: 0 })
    const repo = new SupabaseApiKeyRepository(mock.supabase)

    const page = await repo.findPageByUserId('user-2', { limit: 1, offset: 0 })

    expect(mock.range).toHaveBeenCalledWith(0, 0)
    expect(page).toEqual({ items: [], total: 0 })
  })

  it('propaga errores de BD en lugar de devolver una lista vacía silenciosa', async () => {
    const mock = createMockSupabase({
      data: null,
      error: { message: 'permission denied for table api_keys' },
      count: null,
    })
    const repo = new SupabaseApiKeyRepository(mock.supabase)

    await expect(repo.findPageByUserId('user-1', { limit: 10, offset: 0 })).rejects.toThrow(
      /Error listing API keys/,
    )
  })
})
