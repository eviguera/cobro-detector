import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ProcessWebhookUseCase } from './process-webhook.use-case.js'
import type { PaymentGateway } from '../domain/ports/payment-gateway.port'
import type { OrderRepository } from '../domain/ports/order-repository.port'
import type { CreditRepository } from '../domain/ports/credit.repository.port'
import type { AnalysisRepository } from '../domain/ports/analysis-repository.port'
import type { PaymentEventRepository } from '../domain/ports/payment-event-repository.port'
import type { AppEvent, EventRepository } from '../domain/ports/event-repository.port'
import type { Order } from '../domain/order.entity'

const ORDER_ID = '550e8400-e29b-41d4-a716-446655440000'
const ANALYSIS_ID = '123e4567-e89b-12d3-a456-426614174000'

type PaymentInfo = {
  status: string
  statusDetail?: string
  externalRef?: string
  transactionAmount?: number
  currencyId?: string
}

function webhookBody(paymentId: string, type = 'payment'): string {
  return JSON.stringify({ type, data: { id: paymentId } })
}

class InMemoryOrderRepository implements OrderRepository {
  orders = new Map<string, Order>()
  confirmPaidCalls = 0
  confirmApplied = 0
  creditsGranted = 0
  updateStatusCalls = 0
  confirmPaidOverride: ((orderId: string, expected: string) => Promise<boolean>) | null = null

  constructor(order: Order) {
    this.orders.set(order.id, { ...order })
  }

  create = vi.fn(async () => {
    throw new Error('not used')
  })

  findById = vi.fn(async (id: string) => this.orders.get(id) ?? null)

  findByExternalRef = vi.fn(async (id: string) => {
    const order = this.orders.get(id)
    if (!order) return null
    return {
      id: order.id,
      user_id: order.user_id,
      credits_purchased: order.credits_purchased,
      status: order.status,
      plan: order.plan,
      amount_clp: order.amount_clp,
    }
  })

  updateStatus = vi.fn(async (id: string, data: Record<string, unknown>, expectedStatus?: string) => {
    this.updateStatusCalls++
    const order = this.orders.get(id)
    if (!order) return false
    if (expectedStatus !== undefined && order.status !== expectedStatus) return false
    Object.assign(order, data)
    return true
  })

  confirmPaid = vi.fn(async (orderId: string, data: { mpPaymentId: string }, expectedStatus: string) => {
    this.confirmPaidCalls++
    if (this.confirmPaidOverride) {
      return this.confirmPaidOverride(orderId, expectedStatus)
    }
    // Simula la RPC atómica confirm_order_paid: UPDATE .. WHERE status <> 'paid' AND status = expected.
    const order = this.orders.get(orderId)
    if (!order || order.status === 'paid' || order.status !== expectedStatus) return false
    order.status = 'paid'
    order.mp_payment_id = data.mpPaymentId
    this.confirmApplied++
    this.creditsGranted += order.credits_purchased
    return true
  })
}

class InMemoryPaymentEventRepository implements PaymentEventRepository {
  processed = new Set<string>()
  recordCalls: Array<{ paymentId: string; eventType: string; orderId?: string; analysisId?: string }> = []
  failNextRecord = false
  recordOverride: ((paymentId: string) => Promise<boolean>) | null = null

  isProcessed = vi.fn(async (paymentId: string) => this.processed.has(paymentId))

  record = vi.fn(async (paymentId: string, eventType: string, orderId?: string, analysisId?: string) => {
    this.recordCalls.push({ paymentId, eventType, orderId, analysisId })
    if (this.recordOverride) return this.recordOverride(paymentId)
    if (this.failNextRecord) {
      this.failNextRecord = false
      throw new Error('record_payment_event caído')
    }
    if (this.processed.has(paymentId)) return false
    this.processed.add(paymentId)
    return true
  })
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    user_id: 'user-1',
    plan: 'plus',
    credits_purchased: 5,
    amount_clp: 30000,
    status: 'pending',
    mp_preference_id: null,
    mp_payment_id: null,
    created_at: '2026-12-25T00:00:00.000Z',
    ...overrides,
  }
}

function setup(orderOverrides: Partial<Order> = {}) {
  const payments = new Map<string, PaymentInfo>()
  const gateway: PaymentGateway = {
    createPreference: vi.fn(),
    verifyWebhook: vi.fn(() => true),
    getPaymentStatus: vi.fn(async (paymentId: string) => {
      const info = payments.get(String(paymentId))
      if (!info) throw new Error(`payment ${paymentId} not mocked`)
      return info
    }),
  }
  const orderRepo = new InMemoryOrderRepository(makeOrder(orderOverrides))
  const creditRepo: CreditRepository = {
    getCredits: vi.fn(),
    addCredits: vi.fn(),
  }
  const analysisState = { completed: false }
  const analysisRepo: AnalysisRepository = {
    markCompleted: vi.fn(async () => {
      if (analysisState.completed) return false
      analysisState.completed = true
      return true
    }),
  }
  const paymentEventRepo = new InMemoryPaymentEventRepository()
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

  payments.set('pay-1', {
    status: 'approved',
    statusDetail: 'accredited',
    externalRef: ORDER_ID,
    transactionAmount: 30000,
    currencyId: 'CLP',
  })

  return { useCase, gateway, orderRepo, creditRepo, analysisRepo, paymentEventRepo, eventRepo, events, payments, analysisState }
}

describe('ProcessWebhookUseCase — idempotencia, orden y eventos de compra', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('replay secuencial (5 entregas del mismo pago) acredita exactamente una vez y emite eventos una sola vez', async () => {
    const { useCase, gateway, orderRepo, creditRepo, paymentEventRepo, events } = setup()

    const first = await useCase.execute(webhookBody('pay-1'), 'valid')
    expect(first).toEqual({ received: true, status: 'approved' })

    for (let i = 0; i < 4; i++) {
      await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, duplicate: true })
    }

    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('paid')
    expect(creditRepo.addCredits).not.toHaveBeenCalled()
    expect(gateway.getPaymentStatus).toHaveBeenCalledTimes(1)
    expect(paymentEventRepo.recordCalls).toHaveLength(1)
    expect(events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(events.every(e => e.user_id === 'user-1')).toBe(true)
    expect(events[0].metadata).toMatchObject({
      order_id: ORDER_ID,
      plan: 'plus',
      credits: 5,
      amount_clp: 30000,
      mp_payment_id: 'pay-1',
    })
  })

  it('20 entregas concurrentes del mismo pago acreditan exactamente una vez y no duplican eventos', async () => {
    const { useCase, orderRepo, paymentEventRepo, events } = setup()

    const results = await Promise.all(
      Array.from({ length: 20 }, () => useCase.execute(webhookBody('pay-1'), 'valid'))
    )

    expect(results.every(r => r.received === true)).toBe(true)
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('paid')
    expect(paymentEventRepo.processed.size).toBe(1)
    expect(paymentEventRepo.recordCalls).toHaveLength(20)
    expect(events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
  })

  it('approved y luego pending/in_process/rejected del mismo pago: no revierte ni reacredita', async () => {
    const { useCase, payments, orderRepo, events } = setup()

    await useCase.execute(webhookBody('pay-1'), 'valid')

    for (const status of ['pending', 'in_process', 'rejected', 'cancelled']) {
      payments.set('pay-1', {
        status,
        statusDetail: `detail-${status}`,
        externalRef: ORDER_ID,
        transactionAmount: 30000,
        currencyId: 'CLP',
      })
      const res = await useCase.execute(webhookBody('pay-1'), 'valid')
      expect(res).toEqual({ received: true, duplicate: true })
    }

    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('paid')
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(orderRepo.updateStatusCalls).toBe(0)
    expect(events).toHaveLength(2)
  })

  it('pending primero (0 créditos, sin eventos) y luego approved: acredita exactamente una vez', async () => {
    const { useCase, payments, orderRepo, paymentEventRepo, events } = setup()
    payments.set('pay-1', {
      status: 'pending',
      statusDetail: 'pending_contingency',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })

    const pending = await useCase.execute(webhookBody('pay-1'), 'valid')
    expect(pending).toEqual({ received: true, status: 'pending' })
    expect(orderRepo.confirmApplied).toBe(0)
    expect(orderRepo.creditsGranted).toBe(0)
    expect(events).toHaveLength(0)
    expect(paymentEventRepo.recordCalls).toHaveLength(0)
    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('pending')

    payments.set('pay-1', {
      status: 'approved',
      statusDetail: 'accredited',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })
    const approved = await useCase.execute(webhookBody('pay-1'), 'valid')
    expect(approved).toEqual({ received: true, status: 'approved' })
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])

    // Replay posterior a approved: sigue sin duplicar.
    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, duplicate: true })
    expect(orderRepo.confirmApplied).toBe(1)
    expect(events).toHaveLength(2)
  })

  it('rejected primero (orden failed) y luego approved: acredita una sola vez y no retrocede', async () => {
    const { useCase, payments, orderRepo, events } = setup()
    payments.set('pay-1', {
      status: 'rejected',
      statusDetail: 'cc_rejected_other_reason',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })

    const rejected = await useCase.execute(webhookBody('pay-1'), 'valid')
    expect(rejected).toEqual({ received: true, status: 'rejected' })
    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('failed')
    expect(orderRepo.creditsGranted).toBe(0)
    expect(events).toHaveLength(0)

    payments.set('pay-1', {
      status: 'approved',
      statusDetail: 'accredited',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })
    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })
    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('paid')
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events).toHaveLength(2)
  })

  it('un pago rechazado distinto tras aprobado no revierte la orden ni emite eventos nuevos', async () => {
    const { useCase, payments, orderRepo, paymentEventRepo, events } = setup()
    await useCase.execute(webhookBody('pay-1'), 'valid')

    payments.set('pay-2', {
      status: 'rejected',
      statusDetail: 'cc_rejected_other_reason',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })
    await expect(useCase.execute(webhookBody('pay-2'), 'valid')).resolves.toEqual({ received: true, status: 'rejected' })

    expect(orderRepo.orders.get(ORDER_ID)?.status).toBe('paid')
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events).toHaveLength(2)
    // Un no-aprobado nunca registra payment_events.
    expect(paymentEventRepo.recordCalls.map(c => c.paymentId)).toEqual(['pay-1'])
  })

  it('un pago aprobado adicional sobre una orden ya pagada no reacredita ni reemite eventos', async () => {
    const { useCase, payments, orderRepo, paymentEventRepo, events } = setup()
    await useCase.execute(webhookBody('pay-1'), 'valid')

    payments.set('pay-2', {
      status: 'approved',
      statusDetail: 'accredited',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'CLP',
    })
    await expect(useCase.execute(webhookBody('pay-2'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })

    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events).toHaveLength(2)
    // El segundo pago aprobado queda auditado en payment_events.
    expect(paymentEventRepo.recordCalls.map(c => c.paymentId)).toEqual(['pay-1', 'pay-2'])
  })

  it('si el CAS falla y la orden NO quedó paid (p. ej. failed), lanza para reintentar y no emite eventos', async () => {
    const { useCase, orderRepo, paymentEventRepo, events } = setup()
    let first = true
    orderRepo.confirmPaidOverride = async () => {
      if (first) {
        first = false
        // Simula una notificación rechazada paralela que dejó la orden en 'failed'
        // justo antes de que el pago aprobado intentara el CAS.
        orderRepo.orders.get(ORDER_ID)!.status = 'failed'
        return false
      }
      const order = orderRepo.orders.get(ORDER_ID)!
      order.status = 'paid'
      orderRepo.confirmApplied++
      orderRepo.creditsGranted += order.credits_purchased
      return true
    }

    await expect(useCase.execute(webhookBody('pay-1'), 'valid'))
      .rejects.toThrow('La orden cambió de estado durante la confirmación del pago')

    expect(orderRepo.confirmApplied).toBe(0)
    expect(events).toHaveLength(0)
    expect(paymentEventRepo.recordCalls).toHaveLength(0)

    // MercadoPago reintenta: ahora la orden está 'failed' y el CAS aprobado sí aplica.
    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
  })

  it.each(['merchant_order', 'plan', 'subscription_preapproval'])('type no-payment (%s) no consulta MP, no acredita y no emite eventos', async (type) => {
    const { useCase, gateway, orderRepo, paymentEventRepo, events } = setup()

    const result = await useCase.execute(webhookBody('pay-1', type), 'valid')

    expect(result).toEqual({ received: true })
    expect(gateway.getPaymentStatus).not.toHaveBeenCalled()
    expect(orderRepo.confirmApplied).toBe(0)
    expect(orderRepo.updateStatusCalls).toBe(0)
    expect(paymentEventRepo.recordCalls).toHaveLength(0)
    expect(events).toHaveLength(0)
  })

  it('rechaza y no acredita si la moneda del pago no es CLP', async () => {
    const { useCase, payments, orderRepo, events } = setup()
    payments.set('pay-1', {
      status: 'approved',
      externalRef: ORDER_ID,
      transactionAmount: 30000,
      currencyId: 'USD',
    })

    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).rejects.toThrow('Moneda del pago inválida')
    expect(orderRepo.confirmApplied).toBe(0)
    expect(orderRepo.creditsGranted).toBe(0)
    expect(events).toHaveLength(0)
  })

  it('rechaza y no acredita si el monto pagado no coincide con orders.amount_clp', async () => {
    const { useCase, payments, orderRepo, events } = setup()
    payments.set('pay-1', {
      status: 'approved',
      externalRef: ORDER_ID,
      transactionAmount: 19999,
      currencyId: 'CLP',
    })

    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).rejects.toThrow('Monto del pago no coincide con la orden')
    expect(orderRepo.confirmApplied).toBe(0)
    expect(orderRepo.creditsGranted).toBe(0)
    expect(events).toHaveLength(0)
  })

  it('no bloquea una orden legada sin monto guardado (amount_clp = 0) si MP informa monto', async () => {
    const { useCase, orderRepo, events } = setup({ amount_clp: 0 })

    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events).toHaveLength(2)
  })

  it('un fallo del repositorio de eventos no impide acreditar ni registrar el pago', async () => {
    const { useCase, eventRepo, orderRepo, paymentEventRepo } = setup()
    eventRepo.track = vi.fn().mockRejectedValue(new Error('events down'))

    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })

    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(paymentEventRepo.recordCalls).toHaveLength(1)
    expect(paymentEventRepo.processed.has('pay-1')).toBe(true)
  })

  it('si falla record_payment_event tras acreditar, el reintento no duplica créditos ni eventos', async () => {
    const { useCase, orderRepo, paymentEventRepo, events } = setup()
    paymentEventRepo.failNextRecord = true

    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).rejects.toThrow('record_payment_event caído')
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events.map(e => e.event_type)).toEqual(['payment_succeeded', 'credits_purchased'])
    expect(paymentEventRepo.processed.size).toBe(0)

    // Reintento de MercadoPago: la orden ya está paid, así que no reacredita
    // ni reemite, pero sí completa el registro de payment_events.
    await expect(useCase.execute(webhookBody('pay-1'), 'valid')).resolves.toEqual({ received: true, status: 'approved' })
    expect(orderRepo.confirmApplied).toBe(1)
    expect(orderRepo.creditsGranted).toBe(5)
    expect(events).toHaveLength(2)
    expect(paymentEventRepo.processed.has('pay-1')).toBe(true)
  })

  it('unlock aprobado marca completed, registra el pago una vez y no emite eventos de compra', async () => {
    const { useCase, payments, analysisRepo, paymentEventRepo, events } = setup()
    payments.set('pay-unlock', {
      status: 'approved',
      externalRef: `unlock_${ANALYSIS_ID}`,
    })

    const first = await useCase.execute(webhookBody('pay-unlock'), 'valid')
    expect(first).toEqual({ received: true, unlock: true, analysisId: ANALYSIS_ID })
    expect(analysisRepo.markCompleted).toHaveBeenCalledTimes(1)
    expect(paymentEventRepo.recordCalls).toEqual([
      { paymentId: 'pay-unlock', eventType: 'unlock', orderId: undefined, analysisId: ANALYSIS_ID },
    ])
    expect(events).toHaveLength(0)

    await expect(useCase.execute(webhookBody('pay-unlock'), 'valid')).resolves.toEqual({ received: true, duplicate: true })
    expect(analysisRepo.markCompleted).toHaveBeenCalledTimes(1)
  })

  it('unlock pendiente no marca el análisis ni registra el pago', async () => {
    const { useCase, payments, analysisRepo, paymentEventRepo, events } = setup()
    payments.set('pay-unlock', {
      status: 'pending',
      externalRef: `unlock_${ANALYSIS_ID}`,
    })

    const result = await useCase.execute(webhookBody('pay-unlock'), 'valid')
    expect(result).toEqual({ received: true, unlock: false, status: 'pending' })
    expect(analysisRepo.markCompleted).not.toHaveBeenCalled()
    expect(paymentEventRepo.recordCalls).toHaveLength(0)
    expect(events).toHaveLength(0)
  })

  it('dos pagos concurrentes de unlock para el mismo análisis no duplican el desbloqueo ni el evento', async () => {
    const { useCase, payments, analysisRepo, paymentEventRepo, events } = setup()
    payments.set('pay-u1', { status: 'approved', externalRef: `unlock_${ANALYSIS_ID}` })
    payments.set('pay-u2', { status: 'approved', externalRef: `unlock_${ANALYSIS_ID}` })

    const [r1, r2] = await Promise.all([
      useCase.execute(webhookBody('pay-u1'), 'valid'),
      useCase.execute(webhookBody('pay-u2'), 'valid'),
    ])

    expect(r1).toMatchObject({ received: true })
    expect(r2).toMatchObject({ received: true })
    expect(analysisRepo.markCompleted).toHaveBeenCalledTimes(2)
    // Solo el ganador del CAS registra su pago; el perdedor no escribe payment_events.
    expect(paymentEventRepo.recordCalls).toHaveLength(1)
    expect(events).toHaveLength(0)
  })
})
