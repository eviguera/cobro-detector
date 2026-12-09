import { describe, it, expect, vi } from 'vitest'
import { SupabaseCreditRepositoryAdapter } from './supabase-credit-repository.adapter.js'

function adapterWithRpc(result: { data?: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result)
  return { adapter: new SupabaseCreditRepositoryAdapter({ rpc } as never), rpc }
}

describe('SupabaseCreditRepositoryAdapter.addCredits', () => {
  it('acredita vía RPC atómica (no lee y reescribe en el cliente)', async () => {
    const { adapter, rpc } = adapterWithRpc({ data: null, error: null })

    await adapter.addCredits('user-1', 5)

    expect(rpc).toHaveBeenCalledWith('add_credits', { p_user_id: 'user-1', p_amount: 5 })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  // Regresión: el adapter anterior ignoraba los errores y devolvía éxito
  // aunque la acreditación no se hubiera aplicado.
  it('lanza si la acreditación falla', async () => {
    const { adapter } = adapterWithRpc({ data: null, error: { message: 'boom' } })

    await expect(adapter.addCredits('user-1', 5)).rejects.toThrow('Error adding credits: boom')
  })
})

/**
 * Stub para getCredits: from('credits').select('*').eq(...).single()
 */
function adapterWithFind(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const single = vi.fn().mockResolvedValue(result)
  const query: Record<string, unknown> = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    single,
  }
  const client = { from: vi.fn(() => query) } as never
  return new SupabaseCreditRepositoryAdapter(client)
}

describe('SupabaseCreditRepositoryAdapter.getCredits', () => {
  const NOT_FOUND = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }

  it('devuelve los créditos cuando existen', async () => {
    const adapter = adapterWithFind({ data: { user_id: 'user-1', total: 3, used: 1 }, error: null })

    await expect(adapter.getCredits('user-1')).resolves.toMatchObject({ total: 3 })
  })

  it('devuelve null solo ante PGRST116 (ninguna fila)', async () => {
    const adapter = adapterWithFind({ data: null, error: NOT_FOUND })

    await expect(adapter.getCredits('user-1')).resolves.toBeNull()
  })

  // Mismo patrón que findById/findByExternalRef en orders: un error real
  // no es "sin créditos"; debe lanzar para que el webhook reintente.
  it('lanza ante un error distinto de PGRST116', async () => {
    const adapter = adapterWithFind({ data: null, error: { code: '500', message: 'connection reset' } })

    await expect(adapter.getCredits('user-1')).rejects.toThrow('Error fetching credits: connection reset')
  })
})
