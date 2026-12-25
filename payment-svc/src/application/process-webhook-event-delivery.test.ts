import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProcessWebhookUseCase } from './process-webhook.use-case.js'
import type { PaymentGateway } from '../domain/ports/payment-gateway.port.js'
import type { OrderRepository } from '../domain/ports/order-repository.port.js'
import type { CreditRepository } from '../domain/ports/credit.repository.port.js'
import type { AnalysisRepository } from '../domain/ports/analysis-repository.port.js'
import type { PaymentEventRepository } from '../domain/ports/payment-event-repository.port.js'
import { ResilientEventRepositoryAdapter } from '../infrastructure/adapters/resilient-event-repository.adapter.js'
import { SupabaseStrictEventRepositoryAdapter } from '../infrastructure/adapters/supabase-strict-event-repository.adapter.js'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'
const PAYMENT_ID = 'pay-delivery-1'

function webhookBody(): string {
  return JSON.stringify({ type: 'payment', data: { id: PAYMENT_ID } })
}

function buildHarness(insertImpl: (row: Record<string, unknown>) => Promise<{ error: { message: string; code?: string } | null }>) {
  const insert = vi.fn(insertImpl)
  const client = { from: vi.fn(() => ({ insert })) } as never

  const gateway: PaymentGateway = {
    createPreference: vi.fn(),
    verifyWebhook: vi.fn(() => true),
    getPaymentStatus: vi.fn(async () => ({
      status: 'approved',
      statusDetail: 'accredited',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })),
  }

  const orderRepo: OrderRepository = {
    create: vi.fn(),
    findById: vi.fn(),
    findByExternalRef: vi.fn(async () => ({
      id: ORDER_ID,
      user_id: 'user-1',
      credits_purchased: 5,
      status: 'pending',
      plan: 'plus',
      amount_clp: 30000,
    })),
    updateStatus: vi.fn(async () => true),
    confirmPaid: vi.fn(async () => true),
  }

  const creditRepo: CreditRepository = {
    getCredits: vi.fn(),
    addCredits: vi.fn(),
  }
  const analysisRepo: AnalysisRepository = {
    markCompleted: vi.fn(async () => true),
  }
  const paymentEventRepo: PaymentEventRepository = {
    record: vi.fn(async () => true),
    isProcessed: vi.fn(async () => false),
  }

  const eventRepo = new ResilientEventRepositoryAdapter(
    new SupabaseStrictEventRepositoryAdapter(client),
    { maxAttempts: 3, baseDelayMs: 100, sleep: vi.fn(async () => {}) },
  )

  const useCase = new ProcessWebhookUseCase(
    gateway,
    orderRepo,
    creditRepo,
    analysisRepo,
    paymentEventRepo,
    eventRepo,
  )

  return { useCase, insert, orderRepo, paymentEventRepo }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ProcessWebhookUseCase + ResilientEventRepositoryAdapter', () => {
  it('emite payment_succeeded y credits_purchased con idempotency_key y reintenta fallos transitorios', async () => {
    let failures = 1
    const harness = buildHarness(async () => {
      if (failures > 0) {
        failures -= 1
        return { error: { message: 'timeout' } }
      }
      return { error: null }
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledTimes(1)
    // payment_succeeded: falla 1 vez y se reintenta; credits_purchased: ok directo.
    expect(harness.insert).toHaveBeenCalledTimes(3)

    const rows = harness.insert.mock.calls.map(([row]) => row as Record<string, unknown>)
    expect(rows.map((r) => r.event_type)).toEqual([
      'payment_succeeded',
      'payment_succeeded',
      'credits_purchased',
    ])
    expect(rows[0]).toEqual(rows[1])
    for (const row of rows) {
      const metadata = row.metadata as Record<string, unknown>
      expect(metadata).toMatchObject({
        order_id: ORDER_ID,
        mp_payment_id: PAYMENT_ID,
        source: 'payment-svc',
      })
      expect(metadata.idempotency_key).toBe(`payment:${PAYMENT_ID}:${row.event_type}`)
    }
    expect(harness.paymentEventRepo.record).toHaveBeenCalledWith(PAYMENT_ID, 'payment', ORDER_ID, undefined)
  })

  it('si la emisión agota reintentos no rompe el cobro y registra el payment_event', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const harness = buildHarness(async () => ({ error: { message: 'db down' } }))

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    // 3 intentos por cada uno de los 2 eventos.
    expect(harness.insert).toHaveBeenCalledTimes(6)
    expect(harness.paymentEventRepo.record).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      'Failed to emit product event after retries',
      expect.objectContaining({ attempts: 3 }),
    )
  })

  it('un pago ya procesado no emite ni reintenta eventos', async () => {
    const harness = buildHarness(async () => ({ error: null }))
    vi.mocked(harness.paymentEventRepo.isProcessed).mockResolvedValue(true)

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      duplicate: true,
    })

    expect(harness.insert).not.toHaveBeenCalled()
    expect(harness.orderRepo.confirmPaid).not.toHaveBeenCalled()
    expect(harness.paymentEventRepo.record).not.toHaveBeenCalled()
  })

  it('23505 en events cuenta como evento ya emitido y no agota reintentos', async () => {
    const harness = buildHarness(async () => ({ error: { message: 'duplicate key', code: '23505' } }))

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    expect(harness.insert).toHaveBeenCalledTimes(2)
  })
})
