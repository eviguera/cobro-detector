import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Fastify from 'fastify'
import crypto from 'node:crypto'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'
const SECRET = 'route-test-webhook-secret'
const freshTs = () => String(Math.floor(Date.now() / 1000))

const state = vi.hoisted(() => ({
  processed: new Set<string>(),
  processedCalls: [] as string[],
  recordCalls: [] as Array<{ paymentId: string; eventType: string }>,
  recordFailOnce: false,
  confirmPaidCalls: 0,
  confirmPaidApplied: 0,
  orderStatus: 'pending',
  credits: 100,
  events: [] as Array<{ user_id: string; event_type: string; metadata: Record<string, unknown> }>,
  eventError: false,
  mpGetPaymentCalls: [] as string[],
  mpPayment: {
    status: 'approved',
    statusDetail: 'accredited',
    externalRef: '550e8400-e29b-41d4-a716-446655440000',
    transactionAmount: 30000,
    currencyId: 'CLP',
  } as {
    status: string
    statusDetail: string
    externalRef: string
    transactionAmount?: number
    currencyId?: string
  },
  loseCasTo: null as string | null,
  lastPaymentId: '',
}))

// Evita cualquier llamada real a MercadoPago: el SDK devuelve un pago local.
vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(function () {}),
  Preference: vi.fn(function () {
    return { create: vi.fn() }
  }),
  Payment: vi.fn(function () {
    return {
      get: vi.fn(async ({ id }: { id: string }) => {
        state.mpGetPaymentCalls.push(id)
        return {
          status: state.mpPayment.status,
          status_detail: state.mpPayment.statusDetail,
          external_reference: state.mpPayment.externalRef,
          transaction_amount: state.mpPayment.transactionAmount,
          currency_id: state.mpPayment.currencyId,
        }
      }),
    }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-order-repository.adapter.js', () => ({
  SupabaseOrderRepositoryAdapter: vi.fn(function () {
    return {
      create: vi.fn(),
      findById: vi.fn(),
      findByExternalRef: vi.fn(async (id: string) => ({
        id,
        user_id: 'user-1',
        credits_purchased: 2,
        status: state.orderStatus,
        plan: 'plus',
        amount_clp: 30000,
      })),
      updateStatus: vi.fn(async (_id: string, data: { status?: string }, expected?: string) => {
        if (expected !== undefined && state.orderStatus !== expected) return false
        if (data.status) state.orderStatus = data.status
        return true
      }),
      confirmPaid: vi.fn(async (_orderId: string, data: { mpPaymentId: string }, expected: string) => {
        state.confirmPaidCalls++
        if (state.loseCasTo) {
          state.orderStatus = state.loseCasTo
          state.loseCasTo = null
          return false
        }
        if (state.orderStatus === 'paid' || state.orderStatus !== expected) return false
        state.orderStatus = 'paid'
        state.confirmPaidApplied++
        state.credits += 2
        state.lastPaymentId = data.mpPaymentId
        return true
      }),
    }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-analysis-repository.adapter.js', () => ({
  SupabaseAnalysisRepositoryAdapter: vi.fn(function () {
    return { markCompleted: vi.fn().mockResolvedValue(true) }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-credit-repository.adapter.js', () => ({
  SupabaseCreditRepositoryAdapter: vi.fn(function () {
    return { getCredits: vi.fn(), addCredits: vi.fn() }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-payment-event-repository.adapter.js', () => ({
  SupabasePaymentEventRepositoryAdapter: vi.fn(function () {
    return {
      isProcessed: vi.fn(async (paymentId: string) => {
        state.processedCalls.push(paymentId)
        return state.processed.has(paymentId)
      }),
      record: vi.fn(async (paymentId: string, eventType: string) => {
        state.recordCalls.push({ paymentId, eventType })
        if (state.recordFailOnce) {
          state.recordFailOnce = false
          throw new Error('record_payment_event down')
        }
        if (state.processed.has(paymentId)) return false
        state.processed.add(paymentId)
        return true
      }),
    }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-strict-event-repository.adapter.js', () => ({
  SupabaseStrictEventRepositoryAdapter: vi.fn(function () {
    return {
      track: vi.fn(async (event: { user_id: string; event_type: string; metadata: Record<string, unknown> }) => {
        if (state.eventError) throw new Error('events down')
        state.events.push(event)
      }),
    }
  }),
}))

vi.mock('../infrastructure/adapters/resilient-event-repository.adapter.js', () => ({
  ResilientEventRepositoryAdapter: vi.fn(function (delegate: { track: (event: unknown) => Promise<void> }) {
    return {
      track: vi.fn(async (event: unknown) => delegate.track(event)),
    }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-client.js', () => ({
  createServiceClient: vi.fn(function () {
    return {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    }
  }),
}))

vi.mock('../security/supabase-jwt.js', () => ({
  requireAuth: vi.fn(async () => true),
  requireSelfOr403: vi.fn(async () => true),
}))

const { paymentRoutes } = await import('./payments.js')

function signHeaders(
  dataId: string,
  requestId: string,
  opts: { ts?: string; secret?: string } = {}
): Record<string, string> {
  const ts = opts.ts ?? freshTs()
  const secret = opts.secret ?? SECRET
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex')
  return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId }
}

function paymentPayload(paymentId: string, type = 'payment') {
  return { type, data: { id: paymentId } }
}

describe('POST /v1/webhook — firma, fail-closed, idempotencia y eventos', () => {
  let app: ReturnType<typeof Fastify>

  beforeEach(async () => {
    state.processed = new Set()
    state.processedCalls = []
    state.recordCalls = []
    state.recordFailOnce = false
    state.confirmPaidCalls = 0
    state.confirmPaidApplied = 0
    state.orderStatus = 'pending'
    state.credits = 100
    state.events = []
    state.eventError = false
    state.mpGetPaymentCalls = []
    state.mpPayment = {
      status: 'approved',
      statusDetail: 'accredited',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    }
    state.loseCasTo = null
    state.lastPaymentId = ''
    vi.stubEnv('MERCADOPAGO_ACCESS_TOKEN', 'TEST-access-token')
    vi.stubEnv('MERCADOPAGO_WEBHOOK_SECRET', SECRET)

    app = Fastify()
    await app.register(paymentRoutes)
    await app.ready()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await app.close()
  })

  it('webhook firmado approved: 200, acredita una vez y emite payment_succeeded + credits_purchased', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ received: true, status: 'approved' })
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(state.events[0]).toMatchObject({
      user_id: 'user-1',
      metadata: expect.objectContaining({ order_id: ORDER_ID, mp_payment_id: 'pay-1', credits: 2 }),
    })
  })

  it('5 entregas secuenciales del mismo webhook: 200, 0 dobles créditos y 0 eventos duplicados', async () => {
    const headers = signHeaders('pay-1', 'req-1')
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhook',
        headers,
        payload: paymentPayload('pay-1'),
      })
      expect(res.statusCode).toBe(200)
    }

    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(state.mpGetPaymentCalls).toHaveLength(1)
    expect(state.processed.size).toBe(1)
  })

  it('10 entregas concurrentes del mismo webhook: acredita exactamente una vez', async () => {
    const headers = signHeaders('pay-1', 'req-1')
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => app.inject({
        method: 'POST',
        url: '/v1/webhook',
        headers,
        payload: paymentPayload('pay-1'),
      }))
    )

    expect(responses.every(r => r.statusCode === 200)).toBe(true)
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(state.processed.size).toBe(1)
  })

  it('HMAC inválido: 400 y 0 llamadas a acreditación', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1', { secret: 'secreto-equivocado' }),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Firma inválida' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
    expect(state.events).toHaveLength(0)
    expect(state.mpGetPaymentCalls).toHaveLength(0)
  })

  it('x-signature ausente: 400 y 0 llamadas a acreditación', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: { 'x-request-id': 'req-1' },
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Falta firma' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
  })

  it('x-request-id alterado respecto de lo firmado: 400 y 0 acreditación', async () => {
    const headers = { ...signHeaders('pay-1', 'req-1'), 'x-request-id': 'req-alterado' }
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers,
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Firma inválida' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
  })

  it('data.id alterado respecto de lo firmado: 400 y 0 acreditación', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-2'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Firma inválida' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
  })

  it.each([
    ['sin v1', () => `ts=${freshTs()}`],
    ['sin ts', () => `v1=${'a'.repeat(64)}`],
    ['v1 vacío', () => `ts=${freshTs()},v1=`],
    ['formato roto', () => 'malformed'],
  ])('x-signature malformado (%s): 400 y 0 acreditación', async (_label, build) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: { 'x-signature': build(), 'x-request-id': 'req-1' },
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Firma inválida' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
  })

  it('ts antiguo rechazado por anti-replay: 400 y 0 acreditación', async () => {
    const staleTs = String(Math.floor(Date.now() / 1000) - 6 * 60)
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1', { ts: staleTs }),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: 'Firma inválida' })
    expect(state.confirmPaidCalls).toBe(0)
  })

  it('sin MERCADOPAGO_WEBHOOK_SECRET en producción falla cerrado (5xx) y no acredita', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('MERCADOPAGO_WEBHOOK_SECRET', '')
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: 'Internal Server Error' })
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
    expect(state.events).toHaveLength(0)
    expect(state.mpGetPaymentCalls).toHaveLength(0)
  })

  it('type merchant_order firmado: 200 recibido, sin consultar MP ni acreditar', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('mo-1', 'req-1'),
      payload: paymentPayload('mo-1', 'merchant_order'),
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ received: true })
    expect(state.mpGetPaymentCalls).toHaveLength(0)
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.events).toHaveLength(0)
  })

  it('pérdida del CAS frente a orden no pagada: 500 para reintento y 0 eventos; reintento acredita una vez', async () => {
    state.loseCasTo = 'failed'
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(500)
    expect(state.confirmPaidApplied).toBe(0)
    expect(state.credits).toBe(100)
    expect(state.events).toHaveLength(0)
    expect(state.recordCalls).toHaveLength(0)

    const retry = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-2'),
      payload: paymentPayload('pay-1'),
    })
    expect(retry.statusCode).toBe(200)
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
  })

  it('monto del pago distinto al de la orden: 500 sin acreditar', async () => {
    state.mpPayment.transactionAmount = 1
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(500)
    expect(state.confirmPaidCalls).toBe(0)
    expect(state.credits).toBe(100)
    expect(state.events).toHaveLength(0)
  })

  it('fallo al insertar events no rompe el cobro: 200 y créditos acreditados', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.eventError = true
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-1'),
      payload: paymentPayload('pay-1'),
    })

    expect(res.statusCode).toBe(200)
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.recordCalls).toHaveLength(1)
    expect(state.events).toHaveLength(0)
  })

  it('fallo de record_payment_event: 500; el reintento no duplica créditos ni eventos', async () => {
    state.recordFailOnce = true
    const headers = signHeaders('pay-1', 'req-1')
    const failed = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers,
      payload: paymentPayload('pay-1'),
    })

    expect(failed.statusCode).toBe(500)
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(state.processed.size).toBe(0)

    const retry = await app.inject({
      method: 'POST',
      url: '/v1/webhook',
      headers: signHeaders('pay-1', 'req-2'),
      payload: paymentPayload('pay-1'),
    })
    expect(retry.statusCode).toBe(200)
    expect(state.confirmPaidApplied).toBe(1)
    expect(state.credits).toBe(102)
    expect(state.events).toHaveLength(2)
    expect(state.processed.has('pay-1')).toBe(true)
  })
})
