import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'
const SECRET = 'route-test-webhook-secret'
const freshTs = () => String(Math.floor(Date.now() / 1000))

const state = vi.hoisted(() => ({
  processed: new Set<string>(),
  confirmPaidCalls: 0,
  orderStatus: 'pending',
  credits: 100,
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
  // Controls Supabase events.insert behavior for the behavioral wiring tests.
  eventInsertResults: [] as Array<{ error: { message: string; code?: string } | null }>,
  eventInsertCalls: [] as Array<Record<string, unknown>>,
}))

vi.mock('mercadopago', () => ({
  MercadoPagoConfig: vi.fn(function () {}),
  Preference: vi.fn(function () {
    return { create: vi.fn() }
  }),
  Payment: vi.fn(function () {
    return {
      get: vi.fn(async () => ({
        status: state.mpPayment.status,
        status_detail: state.mpPayment.statusDetail,
        external_reference: state.mpPayment.externalRef,
        transaction_amount: state.mpPayment.transactionAmount,
        currency_id: state.mpPayment.currencyId,
      })),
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
      confirmPaid: vi.fn(async (_orderId: string, _data: { mpPaymentId: string }, expected: string) => {
        state.confirmPaidCalls++
        if (state.orderStatus === 'paid' || state.orderStatus !== expected) return false
        state.orderStatus = 'paid'
        state.credits += 2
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
      isProcessed: vi.fn(async (paymentId: string) => state.processed.has(paymentId)),
      record: vi.fn(async (paymentId: string) => {
        if (state.processed.has(paymentId)) return false
        state.processed.add(paymentId)
        return true
      }),
    }
  }),
}))

vi.mock('../infrastructure/adapters/supabase-client.js', () => ({
  createServiceClient: vi.fn(function () {
    return {
      from: vi.fn((table: string) => {
        if (table === 'events') {
          return {
            insert: vi.fn(async (row: Record<string, unknown>) => {
              state.eventInsertCalls.push(row)
              const next = state.eventInsertResults.shift()
              return next ?? { error: null }
            }),
          }
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }),
    }
  }),
}))

vi.mock('../security/supabase-jwt.js', () => {
  const authUser = { id: 'user-1', email: 'test@test.com', role: 'authenticated' }
  return {
    requireAuth: vi.fn().mockImplementation(async (request: { authUser: unknown }) => {
      request.authUser = authUser
      return true
    }),
    requireSelfOr403: vi.fn().mockResolvedValue(true),
  }
})

function signHeaders(dataId: string, requestId: string, ts = freshTs()): Record<string, string> {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  const digest = crypto.createHmac('sha256', SECRET).update(manifest).digest('hex')
  return {
    'x-signature': `ts=${ts},v1=${digest}`,
    'x-request-id': requestId,
    'content-type': 'application/json',
  }
}

function webhookPayload(mpPaymentId = 'mp-wire-1') {
  const body = JSON.stringify({ type: 'payment', data: { id: mpPaymentId } })
  return { body, dataId: mpPaymentId }
}

describe('Cableado ResilientEventRepositoryAdapter en routes/payments.ts', () => {
  it('el source de routes/payments.ts instancia ResilientEventRepositoryAdapter envolviendo SupabaseStrictEventRepositoryAdapter con maxAttempts=3, baseDelayMs=100, maxDelayMs=2000', () => {
    const routesPath = path.resolve(import.meta.dirname, './payments.ts')
    const source = fs.readFileSync(routesPath, 'utf8')

    expect(source).toContain("import { ResilientEventRepositoryAdapter } from '../infrastructure/adapters/resilient-event-repository.adapter.js'")
    expect(source).toContain("import { SupabaseStrictEventRepositoryAdapter } from '../infrastructure/adapters/supabase-strict-event-repository.adapter.js'")
    expect(source).not.toContain("new SupabaseEventRepositoryAdapter(supabase)")
    expect(source).toContain('new ResilientEventRepositoryAdapter(')
    expect(source).toContain('new SupabaseStrictEventRepositoryAdapter(supabase)')
    expect(source).toContain('maxAttempts: 3')
    expect(source).toContain('baseDelayMs: 100')
    expect(source).toContain('maxDelayMs: 2000')
    // Sigue inyectando eventRepo en el use case de webhook.
    expect(source).toContain('new ProcessWebhookUseCase(paymentGateway, orderRepo, creditRepo, analysisRepo, paymentEventRepo, eventRepo)')
  })

  describe('comportamiento end-to-end a través de la ruta /v1/webhook (adapter real + supabase mockeado)', () => {
    let app: ReturnType<typeof Fastify>

    beforeEach(async () => {
      vi.resetModules()
      state.processed.clear()
      state.confirmPaidCalls = 0
      state.orderStatus = 'pending'
      state.credits = 100
      state.eventInsertResults = []
      state.eventInsertCalls = []
      state.mpPayment = {
        status: 'approved',
        statusDetail: 'accredited',
        externalRef: ORDER_ID,
        transactionAmount: 30000,
        currencyId: 'CLP',
      }

      process.env.MERCADOPAGO_ACCESS_TOKEN = 'test-token'
      process.env.MERCADOPAGO_WEBHOOK_SECRET = SECRET
      process.env.MERCADOPAGO_WEBHOOK_STRICT = 'true'

      const { paymentRoutes } = await import('./payments.js')
      app = Fastify()
      await app.register(paymentRoutes)
      await app.ready()
    })

    afterEach(async () => {
      await app.close()
      vi.unstubAllEnvs()
    })

    it('reintenta ante fallo transitorio de events y el webhook aprobado termina 200 (cobro aplicado)', async () => {
      // Primer intento de insert en events falla (transitorio), segundo funciona.
      // Luego el segundo evento (credits_purchased) entra directo.
      state.eventInsertResults = [
        { error: { message: 'timeout', code: 'ETIMEDOUT' } },
        { error: null },
        { error: null },
      ]

      const requestId = 'req-wire-retry'
      const { body, dataId } = webhookPayload('mp-wire-retry')
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhook',
        headers: signHeaders(dataId, requestId),
        payload: body,
      })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ received: true })
      // El cobro se aplicó (confirmPaid se ejecutó) pese al fallo transitorio de eventos.
      expect(state.confirmPaidCalls).toBe(1)
      // Hubo reintento: 1 fallo + 1 éxito de payment_succeeded + 1 de credits_purchased = 3 inserts.
      expect(state.eventInsertCalls.length).toBeGreaterThanOrEqual(3)
      // La clave de idempotencia determinística viajó en los inserts.
      const keys = state.eventInsertCalls.map((row) => (row.metadata as Record<string, unknown>)?.idempotency_key)
      expect(keys).toContain('payment:mp-wire-retry:payment_succeeded')
      expect(keys).toContain('payment:mp-wire-retry:credits_purchased')
    })

    it('trata 23505 (evento ya insertado) como éxito idempotente y no rompe el webhook', async () => {
      // Ambos eventos devuelven unique violation: ya estaban insertados.
      state.eventInsertResults = [
        { error: { message: 'duplicate key value violates unique constraint', code: '23505' } },
        { error: { message: 'duplicate key value violates unique constraint', code: '23505' } },
      ]

      const requestId = 'req-wire-23505'
      const { body, dataId } = webhookPayload('mp-wire-23505')
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhook',
        headers: signHeaders(dataId, requestId),
        payload: body,
      })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ received: true })
      expect(state.confirmPaidCalls).toBe(1)
      // No hubo reintentos extra: 23505 es éxito, así que 1 intento por evento = 2 inserts.
      expect(state.eventInsertCalls).toHaveLength(2)
    })

    it('si la emisión de eventos falla definitivamente, no rompe el flujo de cobro (best-effort)', async () => {
      // Falla permanente de events (más intentos que maxAttempts=3 por evento).
      state.eventInsertResults = Array.from({ length: 20 }, () => ({
        error: { message: 'db down', code: 'XX000' },
      }))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const requestId = 'req-wire-best-effort'
      const { body, dataId } = webhookPayload('mp-wire-best-effort')
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhook',
        headers: signHeaders(dataId, requestId),
        payload: body,
      })

      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ received: true })
      // El cobro se aplicó igual: la telemetría es best-effort.
      expect(state.confirmPaidCalls).toBe(1)
      expect(state.orderStatus).toBe('paid')
      // Hubo reintentos (3 por evento x 2 eventos = 6 inserts).
      expect(state.eventInsertCalls.length).toBe(6)
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })
  })
})
