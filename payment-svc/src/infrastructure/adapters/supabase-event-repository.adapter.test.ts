import { describe, it, expect, vi } from 'vitest'
import { SupabaseEventRepositoryAdapter } from './supabase-event-repository.adapter.js'

function supabaseStub(result: { error: { message: string } | null } | Error) {
  const insert = vi.fn(async () => {
    if (result instanceof Error) throw result
    return result
  })
  const from = vi.fn(() => ({ insert }))
  return { client: { from } as never, from, insert }
}

describe('SupabaseEventRepositoryAdapter', () => {
  it('inserta el evento en la tabla canónica events', async () => {
    const stub = supabaseStub({ error: null })
    const adapter = new SupabaseEventRepositoryAdapter(stub.client)

    await adapter.track({
      user_id: 'user-1',
      event_type: 'payment_succeeded',
      metadata: { order_id: 'order-1', credits: 5 },
    })

    expect(stub.from).toHaveBeenCalledWith('events')
    expect(stub.insert).toHaveBeenCalledWith({
      user_id: 'user-1',
      event_type: 'payment_succeeded',
      metadata: { order_id: 'order-1', credits: 5 },
    })
  })

  it('loguea y no propaga cuando Supabase devuelve error (no rompe el cobro)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stub = supabaseStub({ error: { message: 'permission denied' } })
    const adapter = new SupabaseEventRepositoryAdapter(stub.client)

    await expect(adapter.track({
      user_id: 'user-1',
      event_type: 'credits_purchased',
      metadata: {},
    })).resolves.toBeUndefined()

    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('loguea y no propaga cuando la inserción lanza una excepción', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stub = supabaseStub(new Error('network down'))
    const adapter = new SupabaseEventRepositoryAdapter(stub.client)

    await expect(adapter.track({
      user_id: 'user-1',
      event_type: 'payment_succeeded',
      metadata: {},
    })).resolves.toBeUndefined()

    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
