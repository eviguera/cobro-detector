import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppEvent, EventRepository } from '../../domain/ports/event-repository.port.js'
import {
  ResilientEventRepositoryAdapter,
  buildEventIdempotencyKey,
  withEventIdempotencyKey,
} from './resilient-event-repository.adapter.js'
import { SupabaseStrictEventRepositoryAdapter } from './supabase-strict-event-repository.adapter.js'
import { SupabaseEventRepositoryAdapter } from './supabase-event-repository.adapter.js'

function paymentEvent(eventType = 'payment_succeeded'): AppEvent {
  return {
    user_id: 'user-1',
    event_type: eventType,
    metadata: {
      order_id: 'order-1',
      plan: 'plus',
      credits: 5,
      amount_clp: 30000,
      mp_payment_id: 'pay-123',
      source: 'payment-svc',
    },
  }
}

function supabaseStub(result: { error: { message: string; code?: string } | null } | Error) {
  const insert = vi.fn(async () => {
    if (result instanceof Error) throw result
    return result
  })
  const from = vi.fn(() => ({ insert }))
  return { client: { from } as never, from, insert }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('idempotency key de eventos de pago', () => {
  it('deriva payment:<mp_payment_id>:<event_type> de forma determinística', () => {
    expect(buildEventIdempotencyKey(paymentEvent('payment_succeeded'))).toBe(
      'payment:pay-123:payment_succeeded',
    )
    expect(buildEventIdempotencyKey(paymentEvent('credits_purchased'))).toBe(
      'payment:pay-123:credits_purchased',
    )
    expect(buildEventIdempotencyKey(paymentEvent('payment_succeeded'))).toBe(
      buildEventIdempotencyKey(paymentEvent('payment_succeeded')),
    )
  })

  it('no inventa clave para eventos sin mp_payment_id (p. ej. unlock)', () => {
    expect(
      buildEventIdempotencyKey({
        event_type: 'unlock',
        metadata: { analysis_id: 'a-1' },
      }),
    ).toBeUndefined()
  })

  it('inyecta la clave en metadata sin mutar el evento original', () => {
    const original = paymentEvent()
    const { event, idempotencyKey } = withEventIdempotencyKey(original)

    expect(idempotencyKey).toBe('payment:pay-123:payment_succeeded')
    expect(event.metadata.idempotency_key).toBe('payment:pay-123:payment_succeeded')
    expect(original.metadata.idempotency_key).toBeUndefined()
    expect(event.metadata.mp_payment_id).toBe('pay-123')
  })

  it('respeta una idempotency_key explícita no vacía', () => {
    const original = paymentEvent()
    original.metadata.idempotency_key = 'custom-key-1'
    const { event, idempotencyKey } = withEventIdempotencyKey(original)

    expect(idempotencyKey).toBe('custom-key-1')
    expect(event).toBe(original)
  })

  it('ignora una idempotency_key en blanco y deriva la de pago', () => {
    const original = paymentEvent()
    original.metadata.idempotency_key = '   '
    const { idempotencyKey } = withEventIdempotencyKey(original)

    expect(idempotencyKey).toBe('payment:pay-123:payment_succeeded')
  })
})

describe('ResilientEventRepositoryAdapter — retry con backoff exponencial', () => {
  it('reintenta y termina bien si el segundo intento funciona', async () => {
    const track = vi
      .fn<EventRepository['track']>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(undefined)
    const sleep = vi.fn(async () => {})
    const adapter = new ResilientEventRepositoryAdapter(
      { track },
      { maxAttempts: 3, baseDelayMs: 100, sleep },
    )

    await expect(adapter.track(paymentEvent())).resolves.toBeUndefined()

    expect(track).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(sleep).toHaveBeenCalledWith(100)
    expect(track).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        metadata: expect.objectContaining({
          idempotency_key: 'payment:pay-123:payment_succeeded',
        }),
      }),
    )
    // La misma clave en cada intento (idempotencia ante escritura parcial).
    expect(track.mock.calls[0][0]).toEqual(track.mock.calls[1][0])
  })

  it('aplica backoff exponencial con tope entre intentos', async () => {
    const track = vi.fn<EventRepository['track']>().mockRejectedValue(new Error('db down'))
    const sleep = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const adapter = new ResilientEventRepositoryAdapter(
      { track },
      { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 250, sleep },
    )

    await adapter.track(paymentEvent('credits_purchased'))

    expect(track).toHaveBeenCalledTimes(5)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 250, 250])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('al agotar intentos loguea y NO lanza (best-effort: no rompe el cobro)', async () => {
    const track = vi.fn<EventRepository['track']>().mockRejectedValue(new Error('boom'))
    const sleep = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const adapter = new ResilientEventRepositoryAdapter(
      { track },
      { maxAttempts: 3, baseDelayMs: 10, sleep },
    )

    await expect(adapter.track(paymentEvent())).resolves.toBeUndefined()

    expect(track).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(
      'Failed to emit product event after retries',
      expect.objectContaining({
        eventType: 'payment_succeeded',
        attempts: 3,
        idempotencyKey: 'payment:pay-123:payment_succeeded',
        error: 'boom',
      }),
    )
  })

  it('con throwOnExhausted relanza el último error', async () => {
    const track = vi.fn<EventRepository['track']>().mockRejectedValue(new Error('último'))
    const sleep = vi.fn(async () => {})
    const adapter = new ResilientEventRepositoryAdapter(
      { track },
      { maxAttempts: 2, baseDelayMs: 10, sleep, throwOnExhausted: true },
    )

    await expect(adapter.track(paymentEvent())).rejects.toThrow('último')
    expect(track).toHaveBeenCalledTimes(2)
  })

  it('invoca onExhausted con el evento enriquecido y la clave', async () => {
    const track = vi.fn<EventRepository['track']>().mockRejectedValue(new Error('sin red'))
    const sleep = vi.fn(async () => {})
    const onExhausted = vi.fn()
    const adapter = new ResilientEventRepositoryAdapter(
      { track },
      { maxAttempts: 2, baseDelayMs: 5, sleep, onExhausted },
    )

    await adapter.track(paymentEvent('credits_purchased'))

    expect(onExhausted).toHaveBeenCalledTimes(1)
    expect(onExhausted).toHaveBeenCalledWith(
      expect.objectContaining({
        attempts: 2,
        idempotencyKey: 'payment:pay-123:credits_purchased',
        event: expect.objectContaining({
          event_type: 'credits_purchased',
          metadata: expect.objectContaining({
            idempotency_key: 'payment:pay-123:credits_purchased',
          }),
        }),
      }),
    )
  })

  it('por defecto usa 3 intentos', async () => {
    const track = vi.fn<EventRepository['track']>().mockRejectedValue(new Error('x'))
    const sleep = vi.fn(async () => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const adapter = new ResilientEventRepositoryAdapter({ track }, { sleep })

    await adapter.track(paymentEvent())

    expect(track).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200])
  })
})

describe('SupabaseStrictEventRepositoryAdapter', () => {
  it('inserta en events y propaga errores para habilitar el retry', async () => {
    const stub = supabaseStub({ error: { message: 'timeout' } })
    const adapter = new SupabaseStrictEventRepositoryAdapter(stub.client)

    await expect(
      adapter.track({
        user_id: 'user-1',
        event_type: 'payment_succeeded',
        metadata: { order_id: 'order-1' },
      }),
    ).rejects.toThrow('Error tracking product event: timeout')

    expect(stub.from).toHaveBeenCalledWith('events')
    expect(stub.insert).toHaveBeenCalledWith({
      user_id: 'user-1',
      event_type: 'payment_succeeded',
      metadata: { order_id: 'order-1' },
    })
  })

  it('trata 23505 (evento idempotente ya insertado) como éxito', async () => {
    const stub = supabaseStub({ error: { message: 'duplicate key', code: '23505' } })
    const adapter = new SupabaseStrictEventRepositoryAdapter(stub.client)

    await expect(
      adapter.track({
        user_id: 'user-1',
        event_type: 'payment_succeeded',
        metadata: { idempotency_key: 'payment:pay-1:payment_succeeded' },
      }),
    ).resolves.toBeUndefined()
  })

  it('propaga excepciones lanzadas por el cliente Supabase', async () => {
    const stub = supabaseStub(new Error('network down'))
    const adapter = new SupabaseStrictEventRepositoryAdapter(stub.client)

    await expect(adapter.track(paymentEvent())).rejects.toThrow('network down')
  })

  it('wrapper + strict reintenta errores transitorios y preserva la misma fila/clave', async () => {
    const insert = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: 'timeout' } })
      .mockResolvedValueOnce({ error: null })
    const client = { from: vi.fn(() => ({ insert })) } as never
    const sleep = vi.fn(async () => {})
    const adapter = new ResilientEventRepositoryAdapter(
      new SupabaseStrictEventRepositoryAdapter(client),
      { sleep },
    )

    await adapter.track(paymentEvent())

    expect(insert).toHaveBeenCalledTimes(2)
    expect(insert.mock.calls[0][0]).toEqual(insert.mock.calls[1][0])
    expect(insert.mock.calls[0][0].metadata.idempotency_key).toBe(
      'payment:pay-123:payment_succeeded',
    )
  })

  it('documenta por qué NO se debe envolver al adapter histórico: traga el error y no reintenta', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stub = supabaseStub({ error: { message: 'permission denied' } })
    const sleep = vi.fn(async () => {})
    const adapter = new ResilientEventRepositoryAdapter(
      new SupabaseEventRepositoryAdapter(stub.client),
      { maxAttempts: 3, sleep },
    )

    await expect(adapter.track(paymentEvent())).resolves.toBeUndefined()

    expect(stub.insert).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })
})
