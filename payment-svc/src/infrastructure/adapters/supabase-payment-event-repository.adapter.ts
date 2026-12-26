import type { SupabaseClient } from '@supabase/supabase-js'
import type { PaymentEventRepository } from '../../domain/ports/payment-event-repository.port'

// Códigos PostgREST/Postgres de objeto inexistente cuando el entorno todavía no
// aplicó `20261113100000_payment_webhook_idempotency.sql` (posterior al paywall
// 20261110000200):
// - PGRST202 / 42883: RPC no encontrada en schema cache / Postgres.
// - PGRST205 / 42P01: tabla `payment_events` inexistente en schema cache / Postgres.
// No incluye errores transitorios (timeouts, 5xx, red) ni de permisos (42501),
// que deben seguir lanzando para que MercadoPago reintente.
const MISSING_PAYMENT_EVENTS_CODES = new Set(['PGRST202', 'PGRST205', '42883', '42P01'])

function isMissingPaymentEventsSchema(error: { code?: string }): boolean {
  return typeof error.code === 'string' && MISSING_PAYMENT_EVENTS_CODES.has(error.code)
}

let warnedMissingSchema = false

function warnMissingSchemaOnce(): void {
  if (warnedMissingSchema) return
  warnedMissingSchema = true
  console.warn(
    'payment_events RPCs no disponibles (pre-migración 20261113100000): ' +
    'la deduplicación continúa protegida por el CAS atómico de orders/analyses',
  )
}

export class SupabasePaymentEventRepositoryAdapter implements PaymentEventRepository {
  constructor(private readonly supabase: SupabaseClient) {}

  async record(
    mpPaymentId: string,
    eventType: string,
    orderId?: string,
    analysisId?: string,
    payload?: Record<string, unknown>
  ): Promise<boolean> {
    // INSERT ... ON CONFLICT (mp_payment_id) DO NOTHING en la base: dos
    // webhooks concurrentes del mismo pago insertan a lo sumo un evento.
    const { data: inserted, error } = await this.supabase.rpc('record_payment_event', {
      p_mp_payment_id: mpPaymentId,
      p_event_type: eventType,
      p_order_id: orderId ?? null,
      p_analysis_id: analysisId ?? null,
      p_payload: payload ?? null,
    })

    if (error) {
      // Pre-20261113100000: `payment_events` aún no existe. La acreditación ya la
      // protegió `confirm_order_paid` (CAS en transacción) y el unlock el CAS de
      // `analyses.status='awaiting_payment'`, así que no bloqueamos el cobro con
      // un 5xx eterno tras haber aplicado el efecto de dinero.
      if (isMissingPaymentEventsSchema(error)) {
        warnMissingSchemaOnce()
        return false
      }
      throw new Error(`Error recording payment event: ${error.message}`)
    }
    return inserted === true
  }

  async isProcessed(mpPaymentId: string): Promise<boolean> {
    const { data: processed, error } = await this.supabase.rpc('is_payment_event_processed', {
      p_mp_payment_id: mpPaymentId,
    })

    if (error) {
      // Pre-20261113100000: se omite el pre-chequeo de dedup (puede repetirse la
      // llamada getPaymentStatus a MP), pero el CAS de `confirm_order_paid` y de
      // `markCompleted` impiden doble acreditación y doble desbloqueo.
      if (isMissingPaymentEventsSchema(error)) {
        warnMissingSchemaOnce()
        return false
      }
      throw new Error(`Error checking payment event: ${error.message}`)
    }
    return processed === true
  }
}
