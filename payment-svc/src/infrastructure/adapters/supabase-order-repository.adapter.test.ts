import { describe, it, expect, vi } from 'vitest'
import { SupabaseOrderRepositoryAdapter } from './supabase-order-repository.adapter.js'

interface QueryResult {
  data: unknown
  error: { message: string } | null
}

/**
 * Stub mínimo del query builder de supabase-js:
 *   from(...).update(...).eq(...)[.eq(...)].select(...)
 * Registra los `.eq()` para poder verificar el filtro de compare-and-swap.
 */
function supabaseStub(result: QueryResult) {
  const eqCalls: Array<{ column: string; value: unknown }> = []
  const select = vi.fn().mockResolvedValue(result)
  const query: Record<string, unknown> = {}
  query.update = vi.fn(() => query)
  query.eq = vi.fn((column: string, value: unknown) => {
    eqCalls.push({ column, value })
    return query
  })
  query.select = select

  const from = vi.fn(() => query)
  return {
    client: { from } as never,
    from,
    select,
    eqCalls,
    updatePayload: () => (query.update as ReturnType<typeof vi.fn>).mock.calls[0]?.[0],
  }
}

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'

describe('SupabaseOrderRepositoryAdapter.updateStatus (compare-and-swap)', () => {
  it('filtra por el estado esperado y devuelve true cuando actualizó una fila', async () => {
    const stub = supabaseStub({ data: [{ id: ORDER_ID }], error: null })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    const applied = await adapter.updateStatus(ORDER_ID, { status: 'paid' }, 'pending')

    expect(applied).toBe(true)
    expect(stub.eqCalls).toEqual([
      { column: 'id', value: ORDER_ID },
      { column: 'status', value: 'pending' },
    ])
  })

  // Regresión: sin el filtro `.eq('status', expectedStatus)` el UPDATE pisa
  // siempre la fila, dos webhooks concurrentes devuelven "aplicado" y se
  // acreditan los créditos dos veces.
  it('devuelve false cuando ninguna fila coincide con el estado esperado', async () => {
    const stub = supabaseStub({ data: [], error: null })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    const applied = await adapter.updateStatus(ORDER_ID, { status: 'paid' }, 'pending')

    expect(applied).toBe(false)
  })

  // Si el update falla, el webhook debe fallar (MercadoPago reintenta) en vez
  // de responder 200 y perder la acreditación.
  it('lanza cuando Supabase devuelve error', async () => {
    const stub = supabaseStub({ data: null, error: { message: 'connection reset' } })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.updateStatus(ORDER_ID, { status: 'paid' }, 'pending'))
      .rejects.toThrow('Error updating order: connection reset')
  })

  it('no filtra por status cuando no se pide compare-and-swap', async () => {
    const stub = supabaseStub({ data: null, error: null })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    const applied = await adapter.updateStatus(ORDER_ID, { mp_preference_id: 'pref-1' })

    expect(applied).toBe(true)
    expect(stub.eqCalls).toEqual([{ column: 'id', value: ORDER_ID }])
  })

  it('envía el payload completo del webhook al update', async () => {
    const stub = supabaseStub({ data: [{ id: ORDER_ID }], error: null })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await adapter.updateStatus(ORDER_ID, {
      status: 'paid',
      mp_payment_id: 'pay-12345',
      mp_status: 'approved',
      mp_detail: 'accredited',
    }, 'pending')

    expect(stub.updatePayload()).toEqual({
      status: 'paid',
      mp_payment_id: 'pay-12345',
      mp_status: 'approved',
      mp_detail: 'accredited',
    })
  })
})

/**
 * Stub para lecturas simples: from(...).select(...).eq(...).single()
 */
function findStub(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const single = vi.fn().mockResolvedValue(result)
  const query: Record<string, unknown> = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    single,
  }
  const from = vi.fn(() => query)
  return { client: { from } as never, single }
}

describe('SupabaseOrderRepositoryAdapter.findById / findByExternalRef', () => {
  const NOT_FOUND = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }

  it('findById devuelve la orden cuando existe', async () => {
    const stub = findStub({ data: { id: ORDER_ID, status: 'pending' }, error: null })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.findById(ORDER_ID)).resolves.toMatchObject({ id: ORDER_ID })
  })

  it('findById devuelve null solo ante PGRST116 (ninguna fila)', async () => {
    const stub = findStub({ data: null, error: NOT_FOUND })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.findById(ORDER_ID)).resolves.toBeNull()
  })

  // Regresión: antes cualquier error devolvía null y el webhook respondía
  // 200 ante un pago aprobado sin acreditar (error != "no existe").
  it('findById lanza ante un error distinto de PGRST116', async () => {
    const stub = findStub({ data: null, error: { code: '500', message: 'connection reset' } })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.findById(ORDER_ID)).rejects.toThrow('Error fetching order: connection reset')
  })

  it('findByExternalRef devuelve null solo ante PGRST116', async () => {
    const stub = findStub({ data: null, error: NOT_FOUND })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.findByExternalRef(ORDER_ID)).resolves.toBeNull()
  })

  it('findByExternalRef lanza ante un error distinto de PGRST116 (el webhook debe reintentar)', async () => {
    const stub = findStub({ data: null, error: { code: 'ECONNRESET', message: 'socket hang up' } })
    const adapter = new SupabaseOrderRepositoryAdapter(stub.client)

    await expect(adapter.findByExternalRef(ORDER_ID)).rejects.toThrow('Error fetching order: socket hang up')
  })
})
