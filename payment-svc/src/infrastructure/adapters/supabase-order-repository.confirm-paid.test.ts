import { describe, it, expect, vi } from 'vitest'
import { SupabaseOrderRepositoryAdapter } from './supabase-order-repository.adapter.js'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'

function adapterWithRpc(result: { data?: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result)
  return { adapter: new SupabaseOrderRepositoryAdapter({ rpc } as never), rpc }
}

describe('SupabaseOrderRepositoryAdapter.confirmPaid', () => {
  it('llama a la RPC atómica confirm_order_paid con el estado esperado y devuelve true si acreditó', async () => {
    const { adapter, rpc } = adapterWithRpc({ data: true, error: null })

    const applied = await adapter.confirmPaid(ORDER_ID, {
      mpPaymentId: 'pay-1',
      mpStatus: 'approved',
      mpDetail: 'accredited',
    }, 'pending')

    expect(applied).toBe(true)
    expect(rpc).toHaveBeenCalledWith('confirm_order_paid', {
      p_order_id: ORDER_ID,
      p_mp_payment_id: 'pay-1',
      p_mp_status: 'approved',
      p_mp_detail: 'accredited',
      p_expected_status: 'pending',
    })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('devuelve false cuando la RPC no aplicó el CAS (orden ya pagada o cambió de estado)', async () => {
    const { adapter } = adapterWithRpc({ data: false, error: null })

    await expect(adapter.confirmPaid(ORDER_ID, {
      mpPaymentId: 'pay-1',
      mpStatus: 'approved',
      mpDetail: 'accredited',
    }, 'pending')).resolves.toBe(false)
  })

  // Si la RPC falla, el webhook debe responder 5xx y MercadoPago reintenta.
  it('lanza si la RPC devuelve error', async () => {
    const { adapter } = adapterWithRpc({ data: null, error: { message: 'boom' } })

    await expect(adapter.confirmPaid(ORDER_ID, {
      mpPaymentId: 'pay-1',
      mpStatus: 'approved',
      mpDetail: 'accredited',
    }, 'pending')).rejects.toThrow('Error confirming payment: boom')
  })
})

describe('SupabaseOrderRepositoryAdapter.findByExternalRef', () => {
  it('selecciona amount_clp y los campos de acreditación de la orden', async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: ORDER_ID,
        user_id: 'user-1',
        credits_purchased: 5,
        status: 'pending',
        plan: 'plus',
        amount_clp: 30000,
      },
      error: null,
    })
    const select = vi.fn(() => ({
      eq: vi.fn(() => ({ single })),
    }))
    const adapter = new SupabaseOrderRepositoryAdapter({ from: vi.fn(() => ({ select })) } as never)

    const order = await adapter.findByExternalRef(ORDER_ID)

    expect(select).toHaveBeenCalledWith('id, user_id, credits_purchased, status, plan, amount_clp')
    expect(order).toMatchObject({ id: ORDER_ID, amount_clp: 30000 })
  })
})
