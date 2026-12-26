import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SupabasePaymentEventRepositoryAdapter } from './supabase-payment-event-repository.adapter.js'

function adapterWithRpcQueue(results: Array<{ data: unknown; error: { code?: string; message: string } | null }>) {
  const rpc = vi.fn()
  for (const r of results) rpc.mockResolvedValueOnce(r)
  return { adapter: new SupabasePaymentEventRepositoryAdapter({ rpc } as never), rpc }
}

describe('SupabasePaymentEventRepositoryAdapter — compatibilidad pre/post 20261113100000', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  // Pre-paywall real: 20261113100000 es POSTERIOR a 20261110000200. Un entorno
  // detenido antes del paywall tampoco tiene payment_events ni sus RPCs.
  it.each([
    ['PGRST202', 'Could not find the function public.is_payment_event_processed in the schema cache'],
    ['PGRST205', "Could not find the table 'public.payment_events' in the schema cache"],
    ['42883', 'function public.is_payment_event_processed(text) does not exist'],
    ['42P01', 'relation "public.payment_events" does not exist'],
  ])('isProcessed devuelve false sin lanzar cuando falta la RPC/tabla (%s)', async (code, message) => {
    const { adapter } = adapterWithRpcQueue([{ data: null, error: { code, message } }])

    await expect(adapter.isProcessed('pay-1')).resolves.toBe(false)
  })

  it.each([
    ['PGRST202', 'Could not find the function public.record_payment_event in the schema cache'],
    ['PGRST205', "Could not find the table 'public.payment_events' in the schema cache"],
    ['42883', 'function public.record_payment_event does not exist'],
    ['42P01', 'relation "public.payment_events" does not exist'],
  ])('record devuelve false sin lanzar cuando falta la RPC/tabla (%s)', async (code, message) => {
    const { adapter } = adapterWithRpcQueue([{ data: null, error: { code, message } }])

    await expect(adapter.record('pay-1', 'payment', '550e8400-e29b-41d4-a716-446655440000'))
      .resolves.toBe(false)
  })

  // Seguridad de dinero: errores transitorios (red, timeout, 5xx) y de permisos
  // NO son "migración pendiente": deben lanzar para que MP reintente el webhook.
  it.each([
    ['57014', 'canceling statement due to statement timeout'],
    ['PGRST000', 'database connection failed'],
    ['ECONNRESET', 'socket hang up'],
    ['42501', 'permission denied for function is_payment_event_processed'],
  ])('isProcessed SÍ lanza en errores transitorios/permisos (%s) para provocar retry de MP', async (code, message) => {
    const { adapter } = adapterWithRpcQueue([{ data: null, error: { code, message } }])

    await expect(adapter.isProcessed('pay-1')).rejects.toThrow(`Error checking payment event: ${message}`)
  })

  it.each([
    ['57014', 'canceling statement due to statement timeout'],
    ['ECONNRESET', 'socket hang up'],
    ['42501', 'permission denied for table payment_events'],
  ])('record SÍ lanza en errores transitorios/permisos (%s)', async (code, message) => {
    const { adapter } = adapterWithRpcQueue([{ data: null, error: { code, message } }])

    await expect(adapter.record('pay-1', 'payment')).rejects.toThrow(`Error recording payment event: ${message}`)
  })

  it('post-migración (RPCs presentes): conserva dedup exacto con isProcessed/record', async () => {
    const { adapter, rpc } = adapterWithRpcQueue([
      { data: false, error: null },
      { data: true, error: null },
      { data: true, error: null },
    ])

    await expect(adapter.isProcessed('pay-ok')).resolves.toBe(false)
    await expect(adapter.record('pay-ok', 'payment', '550e8400-e29b-41d4-a716-446655440000')).resolves.toBe(true)
    await expect(adapter.isProcessed('pay-ok')).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledTimes(3)
  })
})
