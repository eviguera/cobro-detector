import type { PaymentGateway } from '../domain/ports/payment-gateway.port'
import type { OrderRepository } from '../domain/ports/order-repository.port'
import type { CreditRepository } from '../domain/ports/credit.repository.port'
import type { AnalysisRepository } from '../domain/ports/analysis-repository.port'
import type { PaymentEventRepository } from '../domain/ports/payment-event-repository.port'
import type { EventRepository } from '../domain/ports/event-repository.port'

interface OrderOutcome {
  /**
   * true cuando el camino terminó de forma consistente (acreditó, o la orden
   * ya estaba pagada por otro pago): se registra `payment_events` para cortar
   * reintentos de MercadoPago.
   */
  handled: boolean
  /** true solo cuando ESTE webhook confirmó la orden y acreditó los créditos. */
  credited: boolean
}

export class ProcessWebhookUseCase {
  private uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  constructor(
    private paymentGateway: PaymentGateway,
    private orderRepo: OrderRepository,
    private creditRepo: CreditRepository,
    private analysisRepo: AnalysisRepository,
    private paymentEventRepo: PaymentEventRepository,
    // Opcional para no romper callers/tests existentes; la ruta /v1/webhook
    // siempre inyecta el adapter real que escribe en `events`.
    private eventRepo?: EventRepository
  ) {}

  async execute(rawBody: string, signature: string | null, requestId?: string) {
    if (!signature) throw new Error('Falta firma')

    const isValid = this.paymentGateway.verifyWebhook(signature, rawBody, requestId)
    if (!isValid) throw new Error('Firma inválida')

    const body = JSON.parse(rawBody)
    const { type, data } = body

    // MercadoPago también notifica otros topics (merchant_order, plan, etc.):
    // solo `payment` puede acreditar créditos o desbloquear reportes.
    if (type !== 'payment') return { received: true }

    const paymentId = data?.id
    if (!paymentId) throw new Error('Payment ID faltante')

    // HARDENED (2026-11): dedup durable por mp_payment_id. Si este pago ya
    // aplicó su efecto (orden acreditada o reporte liberado), respondemos
    // duplicado sin gastar la llamada a getPaymentStatus ni re-correr la
    // lógica de negocio. La tabla payment_events solo se escribe tras el
    // efecto aplicado, así que un pago en curso nunca aparece acá.
    if (await this.paymentEventRepo.isProcessed(String(paymentId))) {
      return { received: true, duplicate: true }
    }

    const paymentStatus = await this.paymentGateway.getPaymentStatus(paymentId)
    const externalRef = paymentStatus.externalRef
    if (!externalRef) throw new Error('Sin referencia externa')

    if (externalRef.startsWith('unlock_')) {
      // Solo un pago APROBADO libera el reporte: MercadoPago también notifica
      // pending/rejected, y antes cualquiera de esos eventos desbloqueaba.
      if (paymentStatus.status !== 'approved') {
        return { received: true, unlock: false, status: paymentStatus.status }
      }
      const analysisId = externalRef.slice('unlock_'.length)
      if (!this.uuidRegex.test(analysisId)) throw new Error('externalRef inválido')
      // HARDENED (2026-11): markCompleted es un CAS sobre 'awaiting_payment'.
      // Si no aplicó, el análisis ya cambió de estado (otro webhook lo
      // completó o nunca estuvo pendiente de pago) y este pago no libera
      // nada: no se registra el evento y respondemos 200 (reintentar no
      // cambiaría el resultado).
      const applied = await this.analysisRepo.markCompleted(analysisId)
      if (!applied) {
        return { received: true, unlock: false, analysisId }
      }
      // El evento se registra SOLO tras el efecto aplicado. Si este insert
      // falla, la excepción sube (5xx) y MercadoPago reintenta: el CAS del
      // reintento devolverá false y no habrá doble desbloqueo.
      await this.paymentEventRepo.record(String(paymentId), 'unlock', undefined, analysisId)
      return { received: true, unlock: true, analysisId }
    }

    if (!this.uuidRegex.test(externalRef)) throw new Error('externalRef inválido')

    const order = await this.orderRepo.findByExternalRef(externalRef)
    if (order) {
      if (paymentStatus.status === 'approved') {
        // El monto/moneda se contrastan contra la orden guardada y el pago
        // consultado a MercadoPago; nunca contra datos del request.
        this.assertPaymentMatchesOrder(order, paymentStatus)
      }

      const outcome = await this.handleOrder(order, paymentId, paymentStatus.status, paymentStatus.statusDetail)
      if (outcome.handled) {
        // Eventos de conversión SOLO si esta entrega acreditó de verdad (la
        // RPC devolvió true). Un replay, un pago concurrente que perdió el CAS
        // o una orden ya pagada no reemiten: 0 eventos duplicados.
        if (outcome.credited) {
          await this.emitPurchaseEvents(order, String(paymentId))
        }
        // Camino exitoso de orden pagada (la RPC no lanzó): registramos el
        // pago para que los reenvíos de MercadoPago se corten arriba. Si la
        // acreditación lanzó, nunca llegamos acá y MercadoPago reintenta.
        await this.paymentEventRepo.record(String(paymentId), 'payment', order.id, undefined)
      }
    }

    return { received: true, status: paymentStatus.status }
  }

  /**
   * Aplica la transición de la orden según el estado del pago. Devuelve
   * `handled: true` cuando la orden quedó pagada de forma terminal (por este
   * webhook o porque otro pago ya la había acreditado) y `credited: true`
   * solo si esta llamada efectivamente acreditó los créditos.
   * Si el CAS de confirmación falla y la orden NO quedó pagada (p. ej. otro
   * webhook la pasó a 'failed' en la carrera), lanza para responder 5xx y
   * que MercadoPago reintente: nunca se pierde un pago aprobado.
   */
  private async handleOrder(
    order: { id: string; user_id: string; credits_purchased: number; status: string; plan: string; amount_clp: number },
    paymentId: string,
    status: string | undefined,
    statusDetail: string | undefined
  ): Promise<OrderOutcome> {
    const orderStatus = status === 'approved' ? 'paid' : status === 'rejected' ? 'failed' : 'pending'

    // Solo 'paid' es terminal. Antes también se descartaba 'failed', así que un
    // segundo intento aprobado sobre la misma preferencia cobraba sin acreditar.
    if (order.status === 'paid') {
      // Un pago aprobado adicional sobre una orden ya pagada queda auditado
      // en payment_events pero no reacredita ni reemite eventos de conversión.
      return { handled: status === 'approved', credited: false }
    }

    if (status === 'approved') {
      // Cas atómico: la orden pasa a 'paid' y los créditos se acreditan en la
      // misma transacción. Si la acreditación falla, la excepción sube y la
      // orden NO queda 'paid' (MercadoPago reintenta).
      const applied = await this.orderRepo.confirmPaid(order.id, {
        mpPaymentId: String(paymentId),
        mpStatus: status,
        mpDetail: statusDetail ?? null,
      }, order.status)
      if (applied) {
        return { handled: true, credited: true }
      }

      // Perdimos el CAS. Si otro webhook ya dejó la orden 'paid', los créditos
      // se acreditaron ahí y este pago solo se registra. Si la orden quedó en
      // otro estado (p. ej. 'failed' por una notificación rechazada paralela),
      // NO se acreditó nada: lanzar para que MercadoPago reintente.
      const current = await this.orderRepo.findByExternalRef(order.id)
      if (current?.status === 'paid') {
        return { handled: true, credited: false }
      }
      throw new Error('La orden cambió de estado durante la confirmación del pago')
    }

    // Estados no aprobados: no hay créditos que acreditar, basta el CAS.
    await this.orderRepo.updateStatus(order.id, {
      status: orderStatus,
      mp_payment_id: String(paymentId),
      mp_status: status ?? null,
      mp_detail: statusDetail ?? null,
    }, order.status)
    return { handled: false, credited: false }
  }

  private assertPaymentMatchesOrder(
    order: { amount_clp?: number },
    payment: { transactionAmount?: number; currencyId?: string }
  ): void {
    if (payment.currencyId !== undefined && payment.currencyId !== 'CLP') {
      throw new Error('Moneda del pago inválida')
    }
    if (
      payment.transactionAmount !== undefined &&
      typeof order.amount_clp === 'number' &&
      order.amount_clp > 0
    ) {
      const paidAmount = Math.round(Number(payment.transactionAmount))
      if (!Number.isFinite(paidAmount) || paidAmount !== order.amount_clp) {
        throw new Error('Monto del pago no coincide con la orden')
      }
    }
  }

  private async emitPurchaseEvents(
    order: { id: string; user_id: string; credits_purchased: number; plan: string; amount_clp: number },
    paymentId: string
  ): Promise<void> {
    if (!this.eventRepo) return
    const metadata = {
      order_id: order.id,
      plan: order.plan,
      credits: order.credits_purchased,
      amount_clp: order.amount_clp,
      mp_payment_id: paymentId,
      source: 'payment-svc',
    }

    try {
      await this.eventRepo.track({
        user_id: order.user_id,
        event_type: 'payment_succeeded',
        metadata,
      })
      if (order.credits_purchased > 0) {
        await this.eventRepo.track({
          user_id: order.user_id,
          event_type: 'credits_purchased',
          metadata,
        })
      }
    } catch (err) {
      // Nunca romper el cobro por un fallo de telemetría.
      console.warn('Failed to emit purchase events', {
        error: err instanceof Error ? err.message : String(err),
        orderId: order.id,
        paymentId,
      })
    }
  }
}
