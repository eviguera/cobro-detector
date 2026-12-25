import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ProcessWebhookUseCase } from './process-webhook.use-case.js'
import type { PaymentGateway } from '../domain/ports/payment-gateway.port'
import type { OrderRepository } from '../domain/ports/order-repository.port'
import type { CreditRepository } from '../domain/ports/credit.repository.port'
import type { AnalysisRepository } from '../domain/ports/analysis-repository.port'
import type { PaymentEventRepository } from '../domain/ports/payment-event-repository.port'
import type { AppEvent, EventRepository } from '../domain/ports/event-repository.port'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'
const PAYMENT_ID = 'pay-edge-1'

function webhookBody(paymentId = PAYMENT_ID): string {
  return JSON.stringify({ type: 'payment', data: { id: paymentId } })
}

interface HarnessOptions {
  initialStatus: 'pending' | 'failed' | 'paid'
  confirmPaid: (expectedStatus: string) => Promise<boolean>
}

function buildHarness({ initialStatus, confirmPaid }: HarnessOptions) {
  let dbStatus = initialStatus
  const order = {
    id: ORDER_ID,
    user_id: 'user-1',
    credits_purchased: 5,
    status: dbStatus,
    plan: 'plus',
    amount_clp: 30000,
  }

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
      id: order.id,
      user_id: order.user_id,
      credits_purchased: order.credits_purchased,
      status: dbStatus,
      plan: order.plan,
      amount_clp: order.amount_clp,
    })),
    updateStatus: vi.fn(async () => true),
    confirmPaid: vi.fn(async (_orderId: string, _data: unknown, expectedStatus: string) => {
      return confirmPaid(expectedStatus)
    }),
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
  const events: AppEvent[] = []
  const eventRepo: EventRepository = {
    track: vi.fn(async (event: AppEvent) => {
      events.push(event)
    }),
  }

  const useCase = new ProcessWebhookUseCase(
    gateway,
    orderRepo,
    creditRepo,
    analysisRepo,
    paymentEventRepo,
    eventRepo,
  )

  return {
    useCase,
    gateway,
    orderRepo,
    paymentEventRepo,
    eventRepo,
    events,
    setDbStatus(status: typeof dbStatus) {
      dbStatus = status
    },
    getDbStatus() {
      return dbStatus
    },
  }
}

describe('ProcessWebhookUseCase — edge cases de confirmPaid / expectedStatus', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('confirmPaid devuelve false y la orden ya está paid (otro webhook ganó): no lanza, no reemite eventos y registra el pago', async () => {
    const harness = buildHarness({
      initialStatus: 'pending',
      confirmPaid: async () => {
        // Simula al webhook concurrente que ganó el CAS y dejó la orden pagada.
        harness.setDbStatus('paid')
        return false
      },
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledTimes(1)
    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledWith(
      ORDER_ID,
      expect.objectContaining({ mpPaymentId: PAYMENT_ID, mpStatus: 'approved' }),
      'pending',
    )
    expect(harness.orderRepo.findByExternalRef).toHaveBeenLastCalledWith(ORDER_ID)
    expect(harness.events).toHaveLength(0)
    expect(harness.paymentEventRepo.record).toHaveBeenCalledTimes(1)
    expect(harness.paymentEventRepo.record).toHaveBeenCalledWith(PAYMENT_ID, 'payment', ORDER_ID, undefined)
  })

  it('confirmPaid con expectedStatus que no coincide (orden pasó a failed): false → lanza para reintento sin registrar pago ni eventos', async () => {
    const harness = buildHarness({
      initialStatus: 'pending',
      confirmPaid: async () => {
        // El snapshot de la orden decía 'pending' (expectedStatus), pero en la
        // carrera otra notificación la dejó 'failed': el CAS no aplica.
        harness.setDbStatus('failed')
        return false
      },
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).rejects.toThrow(
      'La orden cambió de estado durante la confirmación del pago',
    )

    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledTimes(1)
    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledWith(
      ORDER_ID,
      expect.objectContaining({ mpPaymentId: PAYMENT_ID }),
      'pending',
    )
    expect(harness.orderRepo.findByExternalRef).toHaveBeenLastCalledWith(ORDER_ID)
    expect(harness.orderRepo.updateStatus).not.toHaveBeenCalled()
    expect(harness.events).toHaveLength(0)
    expect(harness.paymentEventRepo.record).not.toHaveBeenCalled()
  })

  it('approved sobre orden failed: confirmPaid recibe expectedStatus failed, acredita y emite eventos una vez', async () => {
    const harness = buildHarness({
      initialStatus: 'failed',
      confirmPaid: async (expectedStatus) => {
        if (expectedStatus !== 'failed') return false
        harness.setDbStatus('paid')
        return true
      },
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    expect(harness.orderRepo.confirmPaid).toHaveBeenCalledWith(
      ORDER_ID,
      expect.objectContaining({ mpPaymentId: PAYMENT_ID, mpStatus: 'approved' }),
      'failed',
    )
    expect(harness.events.map((e) => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(harness.paymentEventRepo.record).toHaveBeenCalledWith(PAYMENT_ID, 'payment', ORDER_ID, undefined)
  })

  it('replay de una orden ya paid sin payment_event previo: no llama confirmPaid, no reemite eventos y completa el registro', async () => {
    const harness = buildHarness({
      initialStatus: 'paid',
      confirmPaid: async () => {
        throw new Error('confirmPaid no debe llamarse si la orden ya está paid')
      },
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).resolves.toEqual({
      received: true,
      status: 'approved',
    })

    expect(harness.orderRepo.confirmPaid).not.toHaveBeenCalled()
    expect(harness.events).toHaveLength(0)
    expect(harness.paymentEventRepo.record).toHaveBeenCalledTimes(1)
  })

  it('si confirmPaid lanza (fallo de la RPC), no emite eventos ni registra payment_event', async () => {
    const harness = buildHarness({
      initialStatus: 'pending',
      confirmPaid: async () => {
        throw new Error('Error confirming payment: boom')
      },
    })

    await expect(harness.useCase.execute(webhookBody(), 'valid')).rejects.toThrow(
      'Error confirming payment: boom',
    )

    expect(harness.eventRepo.track).not.toHaveBeenCalled()
    expect(harness.paymentEventRepo.record).not.toHaveBeenCalled()
  })
})
