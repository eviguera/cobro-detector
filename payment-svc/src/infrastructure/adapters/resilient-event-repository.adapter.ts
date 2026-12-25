import type { AppEvent, EventRepository } from '../../domain/ports/event-repository.port.js'

export interface EventEmissionFailure {
  event: AppEvent
  idempotencyKey?: string
  attempts: number
  error: unknown
}

export interface ResilientEventRepositoryOptions {
  /** Intentos totales, incluido el primero. Mínimo 1. Default 3. */
  maxAttempts?: number
  /** Espera base en ms; cada reintento la duplica (backoff exponencial). Default 100. */
  baseDelayMs?: number
  /** Tope de espera en ms. Default 2000. */
  maxDelayMs?: number
  /** Inyectable para tests; por defecto setTimeout. */
  sleep?: (ms: number) => Promise<void>
  /** Si es true relanza el último error tras agotar intentos. Default false (best-effort). */
  throwOnExhausted?: boolean
  /** Sink del fallo final; por defecto console.warn. */
  onExhausted?: (failure: EventEmissionFailure) => void
}

const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_BASE_DELAY_MS = 100
const DEFAULT_MAX_DELAY_MS = 2000

/**
 * Clave de idempotencia determinística para eventos de conversión de pago:
 * `payment:<mp_payment_id>:<event_type>`. Así `payment_succeeded` y
 * `credits_purchased` de un mismo pago tienen claves distintas y un replay
 * (webhook duplicado, retry o reemisión desde SQL) no duplica filas.
 */
export function buildEventIdempotencyKey(
  event: Pick<AppEvent, 'event_type' | 'metadata'>,
): string | undefined {
  const rawPaymentId = event.metadata?.mp_payment_id
  if (typeof rawPaymentId !== 'string' && typeof rawPaymentId !== 'number') return undefined
  const paymentId = String(rawPaymentId).trim()
  if (!paymentId) return undefined
  return `payment:${paymentId}:${event.event_type}`
}

/**
 * Devuelve una copia del evento con `metadata.idempotency_key`:
 * - Respeta una clave explícita no vacía si el caller ya la envió.
 * - Si falta, la deriva de `metadata.mp_payment_id` + `event_type`.
 * - Si el evento no tiene `mp_payment_id` (p. ej. `unlock`), lo deja intacto.
 */
export function withEventIdempotencyKey(event: AppEvent): {
  event: AppEvent
  idempotencyKey?: string
} {
  const explicit = event.metadata?.idempotency_key
  const explicitKey =
    typeof explicit === 'string' && explicit.trim() !== '' ? explicit.trim() : undefined
  const idempotencyKey = explicitKey ?? buildEventIdempotencyKey(event)

  if (!idempotencyKey || explicitKey === idempotencyKey) {
    return { event, idempotencyKey }
  }

  return {
    event: {
      ...event,
      metadata: { ...event.metadata, idempotency_key: idempotencyKey },
    },
    idempotencyKey,
  }
}

/**
 * Wrapper de `EventRepository` con:
 * 1. Retry con backoff exponencial y tope (`baseDelayMs * 2^(intento-1)`).
 * 2. `idempotency_key` determinística en `metadata` para deduplicar en la
 *    tabla canónica `events` (ver índice único propuesto en docs).
 * 3. Contrato best-effort: por defecto loguea y NO lanza al agotar intentos,
 *    para no tumbar el cobro por telemetría (comportamiento actual).
 *
 * IMPORTANTE: envolver un `EventRepository` que propague errores (p. ej.
 * `SupabaseStrictEventRepositoryAdapter`). El adapter histórico
 * `SupabaseEventRepositoryAdapter` traga los errores y nunca dispararía retries.
 */
export class ResilientEventRepositoryAdapter implements EventRepository {
  private readonly maxAttempts: number
  private readonly baseDelayMs: number
  private readonly maxDelayMs: number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly delegate: EventRepository,
    private readonly options: ResilientEventRepositoryOptions = {},
  ) {
    this.maxAttempts = Math.max(1, Math.trunc(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS))
    this.baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS)
    this.maxDelayMs = Math.max(this.baseDelayMs, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS)
    this.sleep =
      options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  async track(rawEvent: AppEvent): Promise<void> {
    const { event, idempotencyKey } = withEventIdempotencyKey(rawEvent)
    let lastError: unknown

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        await this.delegate.track(event)
        return
      } catch (error) {
        lastError = error
        if (attempt < this.maxAttempts) {
          const delayMs = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (attempt - 1))
          await this.sleep(delayMs)
        }
      }
    }

    const failure: EventEmissionFailure = {
      event,
      idempotencyKey,
      attempts: this.maxAttempts,
      error: lastError,
    }

    if (this.options.onExhausted) {
      this.options.onExhausted(failure)
    } else {
      console.warn('Failed to emit product event after retries', {
        error: lastError instanceof Error ? lastError.message : String(lastError),
        eventType: event.event_type,
        attempts: this.maxAttempts,
        idempotencyKey,
      })
    }

    if (this.options.throwOnExhausted) {
      throw lastError instanceof Error ? lastError : new Error(String(lastError))
    }
  }
}
